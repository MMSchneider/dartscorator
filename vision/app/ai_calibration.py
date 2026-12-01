# Dart Scorator - Your darts night, on the big screen.
# Copyright (C) 2026 Mike Schneider
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation, either version 3 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program.  If not, see <https://www.gnu.org/licenses/>.

"""Fit a scoring projection directly from detected board landmarks."""
from __future__ import annotations

import cv2
import numpy as np

from .calibration import (_refine_seed, alignment_comparison, alignment_quality, auto_calibration,
                          board_positions, center_projected_circle, complete_auto_proposal,
                          landmark_template, refine_proposal)
from .geometry import (DOUBLE_INNER_RADIUS_MM, DOUBLE_OUTER_RADIUS_MM, SECTOR_ANGLE_DEGREES,
                       TRIPLE_INNER_RADIUS_MM, TRIPLE_OUTER_RADIUS_MM,
                       homography_from_normalized_points)

AI_RING_RADIUS = {"cal": DOUBLE_OUTER_RADIUS_MM, "double_outer": DOUBLE_OUTER_RADIUS_MM,
                  "cal1": DOUBLE_INNER_RADIUS_MM, "cal2": TRIPLE_OUTER_RADIUS_MM,
                  "cal3": TRIPLE_INNER_RADIUS_MM}


def _pixels(detections):
    return np.asarray([[item["x"], item["y"]] for item in detections], dtype=np.float64)


def _project(points, matrix):
    return cv2.perspectiveTransform(points[None], matrix)[0]


def _angles(points):
    return np.degrees(np.arctan2(points[:, 0], -points[:, 1]))


def _rotate(matrix, angle):
    cosine, sine = np.cos(np.deg2rad(angle)), np.sin(np.deg2rad(angle))
    return matrix @ np.array([[cosine, -sine, 0], [sine, cosine, 0], [0, 0, 1]])


def _proposal(matrix, width, height):
    labels, source = landmark_template()
    points = _project(np.asarray(source), matrix) / [width, height]
    if not np.isfinite(points).all() or np.any((points < 0) | (points > 1)):
        raise ValueError("AI scoring landmarks extend outside the camera image")
    return {"points": points.tolist(), "source_points_mm": source, "point_labels": labels}


def _landmark_samples(detections):
    rings = [item for item in detections if item["class"] in AI_RING_RADIUS and item["confidence"] >= .45]
    bulls = [item for item in detections if item["class"] in {"bull", "center"}]
    radii = np.array([AI_RING_RADIUS[item["class"]] for item in rings])
    if (radii == DOUBLE_OUTER_RADIUS_MM).sum() < 5 or not bulls:
        raise ValueError("AI needs the bull and at least five outer double-ring landmarks")
    return _pixels(rings), radii, _pixels([max(bulls, key=lambda item: item["confidence"])])


def _ellipse_projection(ring, bull, width, height):
    (cx, cy), (axis_a, axis_b), angle = cv2.fitEllipse(ring.astype(np.float32))
    if min(axis_a, axis_b) < min(width, height) * .16 or max(axis_a, axis_b) > max(width, height) * 1.2:
        raise ValueError("AI double-ring points do not form a plausible board")
    theta = np.deg2rad(angle)
    rotation = np.array([[np.cos(theta), -np.sin(theta)], [np.sin(theta), np.cos(theta)]])
    axes = rotation @ np.diag([axis_a / 2, axis_b / 2]) @ rotation.T
    unit = (ring - [cx, cy]) @ np.linalg.inv(axes)
    residual = np.median(np.abs(np.linalg.norm(unit, axis=1) - 1))
    if residual > .08:
        raise ValueError("AI ring points have too much geometric error")
    matrix = np.eye(3)
    matrix[:2, :2] = axes / DOUBLE_OUTER_RADIUS_MM
    matrix[:2, 2] = [cx, cy]
    bull_board = _project(bull, np.linalg.inv(matrix))[0]
    # The bull is the projected circle's origin, which can be far from its ellipse center.
    if np.linalg.norm(bull_board) > DOUBLE_OUTER_RADIUS_MM * .65:
        raise ValueError("AI bull and double ring disagree")
    return center_projected_circle(matrix, bull_board), float(residual)


def _landmark_error(matrix, pixels, radii, bull, oriented):
    inverse = np.linalg.inv(matrix)
    projected = _project(pixels, inverse)
    if oriented:
        step = SECTOR_ANGLE_DEGREES
        angles = (np.rint(_angles(projected) / step - .5) + .5) * step
        errors = np.linalg.norm(projected - board_positions(radii[:, None], angles), axis=1)
    else:
        errors = np.abs(np.linalg.norm(projected, axis=1) - radii)
    bull_error = np.linalg.norm(_project(bull, inverse)[0])
    return float(np.percentile(errors, 75)), float(bull_error)


def _fit_ring_intersections(matrix, pixels, radii, bull):
    board = _project(pixels, np.linalg.inv(matrix))
    angles = _angles(board)
    step = SECTOR_ANGLE_DEGREES
    close = np.abs(np.linalg.norm(board, axis=1) - radii) < 12
    if close.sum() < 8:
        return matrix, False
    phase = np.exp(2j * np.pi * (angles[close] / step - .5)).mean()
    if abs(phase) < .55:
        return matrix, False
    offset = np.angle(phase) * step / (2 * np.pi)
    oriented = _rotate(matrix, offset)
    index = np.rint((angles - offset) / step - .5)
    targets = board_positions(radii[:, None], (index + .5) * step)
    distance = np.linalg.norm(board - board_positions(radii[:, None], (index + .5) * step + offset), axis=1)
    keep = close & (distance <= 12)
    if len(set(index[keep] % (360 / step))) < 6:
        return matrix, False
    # Solve in approximate board millimeters so RANSAC uses the same threshold on the near and far sides.
    correction, inliers = cv2.findHomography(np.vstack((targets[keep], [0, 0])),
                                           np.vstack((_project(pixels[keep], np.linalg.inv(oriented)), [0, 0])),
                                           cv2.RANSAC, 4.0)
    if correction is not None and inliers is not None and inliers.sum() >= max(6, .6 * len(inliers)):
        candidate = oriented @ correction
        landmark_error, center = _landmark_error(candidate, pixels, radii, bull, True)
        seed_error, _ = _landmark_error(oriented, pixels, radii, bull, True)
        if landmark_error <= max(3.0, seed_error) and center <= 3.0:
            return candidate, True
    return oriented, True


def _orient_from_numbers(matrix, detections):
    markers = [item for item in detections if item["class"] in {"20", "3"} and item["confidence"] >= .45]
    if not markers:
        return matrix
    positions = _project(_pixels(markers), np.linalg.inv(matrix))
    angles = _angles(positions)
    votes = {}
    for item, angle, radius in zip(markers, angles, np.linalg.norm(positions, axis=1)):
        if DOUBLE_OUTER_RADIUS_MM <= radius <= 230:
            offset = angle - (180 if item["class"] == "3" else 0)
            sector = round(offset / SECTOR_ANGLE_DEGREES) % 20
            votes[item["class"]] = max(votes.get(item["class"], (0, sector)), (item["confidence"], sector))
    if not votes or len({sector for _, sector in votes.values()}) != 1:
        return matrix
    return _rotate(matrix, next(iter(votes.values()))[1] * SECTOR_ANGLE_DEGREES)


def _ai_seed(frame, detections, pixels, radii, bull):
    height, width = frame.shape[:2]
    matrix, residual = _ellipse_projection(pixels[radii == DOUBLE_OUTER_RADIUS_MM], bull, width, height)
    matrix, oriented = _fit_ring_intersections(matrix, pixels, radii, bull)
    seed = _proposal(matrix, width, height)
    seed.update({"confidence": round(float(np.mean([item["confidence"] for item in detections])), 3),
                 "ai_landmarks": detections, "ai_residual": round(residual, 4)})
    return seed, matrix, oriented


def ai_seed(frame, detections):
    return _ai_seed(frame, detections, *_landmark_samples(detections))[0]


def propose_ai_calibration(frame, detections, previous=None, *, comparison=False):
    height, width = frame.shape[:2]
    pixels, radii, bull = _landmark_samples(detections)
    seed, matrix, oriented = _ai_seed(frame, detections, pixels, radii, bull)
    if oriented:
        matrix = _orient_from_numbers(matrix, detections)
    proposal = {**seed, **_proposal(matrix, width, height)}
    proposal["quality"] = alignment_quality(frame, proposal)
    try:
        candidate = complete_auto_proposal(frame, proposal) if oriented else _refine_seed(frame, proposal, matrix, True)
        if candidate is not proposal:
            refined, _ = homography_from_normalized_points(candidate["points"], width, height, candidate["source_points_mm"])
            landmark_error, center = _landmark_error(refined, pixels, radii, bull, oriented)
            seed_error, _ = _landmark_error(matrix, pixels, radii, bull, oriented)
            if (landmark_error <= seed_error + 1.5 and center <= 3
                    and alignment_comparison(proposal["quality"], candidate["quality"])["improved"]):
                proposal = candidate
    except (ValueError, cv2.error, np.linalg.LinAlgError):
        pass
    opencv_points = []
    if comparison:
        try:
            opencv_points = refine_proposal(frame, auto_calibration(frame), previous)["points"]
        except (ValueError, cv2.error, np.linalg.LinAlgError):
            pass
    return {**proposal, "ai_predictions": detections, "ai_seed_points": seed["points"],
            "opencv_points": opencv_points, "ai_used": True, "requires_review": True}
