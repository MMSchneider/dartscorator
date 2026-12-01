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

"""Automatic board-boundary proposal for assisted camera calibration."""
from __future__ import annotations

from typing import Any

import cv2
import numpy as np

from .geometry import (
    BOARD_CORNERS_MM,
    DOUBLE_INNER_RADIUS_MM,
    DOUBLE_OUTER_RADIUS_MM,
    OUTER_BULL_RADIUS_MM,
    SECTOR_ORDER,
    SECTOR_ANGLE_DEGREES,
    TRIPLE_OUTER_RADIUS_MM,
    RING_BOUNDARIES_MM,
    BoardProjection,
    board_to_rectified_matrix,
    homography_from_normalized_points,
)

RING_NAMES = (
    "Inner bull wire", "Outer bull wire", "Triple ring inner wire",
    "Triple ring outer wire", "Double ring inner wire", "Double ring outer wire",
)


class AlignmentError(ValueError):
    def __init__(self, quality: dict):
        super().__init__(quality["reason"])
        self.quality = quality


def board_output_matrix(size: int) -> np.ndarray:
    return board_to_rectified_matrix(size)


def board_positions(radius, angles):
    angles = np.deg2rad(angles)
    return np.column_stack((np.sin(angles), -np.cos(angles))) * radius


def board_edges(frame):
    lightness, green_red, blue_yellow = cv2.split(cv2.cvtColor(frame, cv2.COLOR_BGR2LAB))
    edges = cv2.Canny(cv2.GaussianBlur(lightness, (3, 3), 0), 25, 75)
    for channel in (green_red, blue_yellow):
        chroma = cv2.Canny(cv2.GaussianBlur(channel, (3, 3), 0), 20, 60)
        edges = cv2.bitwise_or(edges, chroma)
    return edges


def landmark_template() -> tuple[list, list]:
    labels = ["Bull center", "20/1 outer double", "6/10 outer double", "3/19 outer double",
              "11/14 outer double", "20 outer double center",
              "1/18 outer triple", "6/10 outer triple", "17/3 outer triple", "11/14 outer triple"]
    points = np.concatenate((
        [[0, 0]], board_positions(DOUBLE_OUTER_RADIUS_MM, [9, 99, 189, 279, 0]),
        board_positions(TRIPLE_OUTER_RADIUS_MM, [27, 99, 171, 279]),
    ))
    return labels, points.tolist()


def wire_intersection(radius: float, divider: int) -> dict:
    """Identify an unambiguous ring and sector-divider intersection."""
    index = divider % len(SECTOR_ORDER)
    point = board_positions(radius, [(divider - .5) * SECTOR_ANGLE_DEGREES])[0]
    return {"point_mm": point.tolist(), "label": f"{SECTOR_ORDER[index - 1]}/{SECTOR_ORDER[index]} divider"}


def alignment_quality(frame, calibration: dict) -> dict:
    """Measure visible wire agreement across every quadrant of the scoring area."""
    height, width = frame.shape[:2]
    matrix = BoardProjection.from_calibration(calibration, width, height).board_to_image_matrix
    source = calibration.get("source_points_mm") or BOARD_CORNERS_MM
    projected = cv2.perspectiveTransform(np.float32(source)[None], matrix)[0]
    residual = np.linalg.norm(projected - np.float32(calibration["points"]) * [width, height], axis=1)
    size = 480
    view = rectified_frame(frame, calibration, size, draw_grid=False)
    edges = board_edges(view)
    distance = cv2.distanceTransform(255 - edges, cv2.DIST_L2, 5)
    scale = board_output_matrix(size)[0, 0]

    def distances(points):
        pixels = np.rint(points * scale + size / 2).astype(int)
        return distance[pixels[:, 1], pixels[:, 0]] / scale

    checks = {}
    measurements = []
    wire_limit = 3.0
    angles = np.arange(2, 360, 4)
    for radius, label in zip(RING_BOUNDARIES_MM, RING_NAMES):
        errors = distances(board_positions(radius, angles))
        medians = [float(np.median(quadrant)) for quadrant in np.array_split(errors, 4)]
        quadrant = int(np.argmax(medians))
        value = checks[f"ring_{radius:g}_mm"] = round(medians[quadrant], 2)
        middle = (quadrant + .5) * 90
        divider = round(middle / SECTOR_ANGLE_DEGREES + .5)
        targets = ([{"point_mm": [0, 0], "label": "Bull center"}] if radius <= OUTER_BULL_RADIUS_MM else
                   [wire_intersection(radius, divider + offset) for offset in (0, -1, 1)])
        measurements.append({"label": label, "radius_mm": radius, "value": value, "limit": wire_limit,
                             "unit": "mm", "ok": value <= wire_limit, "adjustments": targets})
    divider_angles = (np.arange(len(SECTOR_ORDER)) - .5) * SECTOR_ANGLE_DEGREES
    wires = np.concatenate([board_positions(radius, divider_angles) for radius in (40, 64, 82, 120, 142, 154)])
    wire_errors = distances(wires)
    checks["sector_wires_mm"] = round(float(np.percentile(wire_errors, 65)), 2)
    sector_error = checks["sector_wires_mm"]
    worst_divider = int(np.argmax(np.median(wire_errors.reshape(-1, len(SECTOR_ORDER)), axis=0)))
    measurements.append({"label": "Sector divider wires", "value": sector_error,
                         "limit": wire_limit, "unit": "mm", "ok": sector_error <= wire_limit,
                         "adjustments": [wire_intersection(TRIPLE_OUTER_RADIUS_MM, worst_divider + offset)
                                         for offset in (0, -1, 1)]})
    point_limit = max(4.0, min(width, height) * 0.008)
    worst_point = float(residual.max())
    measurements.append({"label": "Landmark fit", "value": round(worst_point, 2),
                         "limit": round(point_limit, 2), "unit": "px", "ok": worst_point <= point_limit,
                         "adjustments": [{"landmark_index": int(np.argmax(residual))}]})
    failed = [item["label"].lower() for item in measurements if not item["ok"]]
    return {
        "ok": not failed, "reprojection_rms_px": round(float(np.sqrt(np.mean(residual ** 2))), 2),
        "wire_errors_mm": checks,
        "checks": measurements,
        "reason": "Bull, scoring rings and sector wires align" if not failed else "Check " + ", ".join(failed),
    }


def alignment_cost(quality: dict) -> tuple[int, float]:
    failures = [check for check in quality["checks"] if not check["ok"]]
    return len(failures), sum((check["value"] / check["limit"] - 1) ** 2 for check in failures)


def alignment_comparison(before: dict, after: dict) -> dict:
    passing = {check["label"] for check in before["checks"] if check["ok"]}
    regressions = [check["label"] for check in after["checks"] if not check["ok"] and check["label"] in passing]
    return {"improved": not regressions and alignment_cost(after) < alignment_cost(before), "regressions": regressions}


def _fit_all_wire_edges(frame, seed):
    """Search a small adjustment against all projected wires on one fixed image."""
    size = 640
    output = board_output_matrix(size)
    scale = output[0, 0]
    view = cv2.warpPerspective(frame, output @ np.linalg.inv(seed), (size, size))
    distance = cv2.distanceTransform(255 - board_edges(view), cv2.DIST_L2, 5) / scale
    # Give each ring equal weight, regardless of how many image pixels it spans.
    angles = np.arange(2, 360, 4)
    rings = np.stack([board_positions(radius, angles) for radius in RING_BOUNDARIES_MM])
    dividers = (np.arange(len(SECTOR_ORDER)) - .5) * SECTOR_ANGLE_DEGREES
    spokes = np.concatenate([board_positions(radius, dividers) for radius in (40, 64, 82, 120, 142, 154)])
    samples = np.float32(np.concatenate((rings.reshape(-1, 2), spokes)) * scale + size / 2)
    corners = np.float32(np.asarray([[-125, -125], [125, -125], [125, 125], [-125, 125]]) * scale + size / 2)

    def evaluate(positions):
        correction = cv2.getPerspectiveTransform(corners, positions.astype(np.float32))
        points = cv2.perspectiveTransform(samples[None], correction)[0]
        errors = cv2.remap(distance, points[:, :1].copy(), points[:, 1:].copy(),
                           cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=15).ravel()
        ring_errors = errors[:rings.shape[0] * rings.shape[1]].reshape(rings.shape[:2])
        sector_errors = errors[ring_errors.size:]
        # The clipped term limits the influence of a hidden or washed-out arc.
        medians = np.stack([np.median(arc, axis=1) for arc in np.array_split(ring_errors, 4, axis=1)])
        worst = np.append(medians.max(axis=0), np.percentile(sector_errors, 65))
        cost = float(np.square(np.maximum(worst - 2.5, 0)).mean() + .15 * np.square(np.minimum(errors, 9)).mean())
        return cost, correction

    positions = corners.copy()
    best, correction = evaluate(positions)
    directions = [np.tile(axis, (4, 1)) for axis in np.eye(2, dtype=np.float32)]
    directions.append(np.sign(corners - size / 2))
    directions.extend(np.eye(8, dtype=np.float32).reshape(-1, 4, 2))
    for step in (4, 2, 1, .5):
        for direction in directions:
            for sign in (-1, 1):
                candidate = positions + direction * (sign * step * scale)
                if np.max(np.linalg.norm(candidate - corners, axis=1)) > 17 * scale:
                    continue
                cost, matrix = evaluate(candidate)
                if cost < best - 1e-6:
                    best, correction, positions = cost, matrix, candidate
    return seed @ np.linalg.inv(output) @ correction @ output


def refine_alignment(frame, calibration: dict) -> dict:
    """Fit all wires jointly from the current orientation and protect passing checks."""
    before = alignment_quality(frame, calibration)
    if before["ok"]:
        return {"quality": before, "proposal": None}
    height, width = frame.shape[:2]
    seed, _ = homography_from_normalized_points(calibration["points"], width, height, calibration["source_points_mm"])
    matrices = [_fit_all_wire_edges(frame, seed)]
    for chroma in (False, True):
        try:
            candidate = _refine_seed(frame, {}, seed, chroma, max_orientation_degrees=3)
            matrix, _ = homography_from_normalized_points(candidate["points"], width, height, candidate["source_points_mm"])
            matrices.append(matrix)
        except (ValueError, cv2.error, np.linalg.LinAlgError):
            continue
    proposals = []
    for matrix in matrices:
        # Refit the existing landmark coordinates with the joint solution. Keep
        # their names and board locations, including added manual intersections.
        source = np.float32(calibration["source_points_mm"])
        projected = cv2.perspectiveTransform(source[None], matrix)[0] / [width, height]
        if not np.isfinite(projected).all() or np.any((projected < 0) | (projected > 1)):
            continue
        proposal = {**calibration, "points": projected.tolist()}
        quality = alignment_quality(frame, proposal)
        if alignment_comparison(before, quality)["improved"]:
            proposals.append({"quality": quality, "proposal": proposal})
    return min(proposals, key=lambda result: alignment_cost(result["quality"])) if proposals else {"quality": before, "proposal": None}


def _color_ellipse(frame):
    """Fit the outer scoring band from red and green sector patches."""
    hue, saturation, value = cv2.split(cv2.cvtColor(frame, cv2.COLOR_BGR2HSV))
    color = (((hue < 13) | (hue > 168) | ((hue > 41) & (hue < 100))) & (saturation > 65) & (value > 42))
    mask = cv2.morphologyEx(color.astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    height, width = mask.shape
    components = []
    for contour in contours:
        area = cv2.contourArea(contour)
        if not width * height * .00010 < area < width * height * .013:
            continue
        centre, axes, _ = cv2.minAreaRect(contour)
        if min(axes) > 2 and max(axes) >= min(axes) * 2.3:
            components.append(centre)
    points = np.float32(components)
    if len(points) < 10:
        return None
    random = np.random.default_rng(0)
    strongest = None
    for _ in range(320):
        centre, axes, angle = cv2.fitEllipseDirect(points[random.choice(len(points), 6, replace=False)])
        if min(axes) < min(width, height) * .21 or max(axes) > max(width, height) * .98:
            continue
        theta = np.deg2rad(angle)
        rotation = np.array([[np.cos(theta), -np.sin(theta)], [np.sin(theta), np.cos(theta)]])
        unit = (points - centre) @ rotation / (np.array(axes) / 2)
        inliers = np.abs(np.linalg.norm(unit, axis=1) - 1) < .055
        bins = len(np.unique(np.floor(np.arctan2(unit[inliers, 1], unit[inliers, 0]) / (np.pi / 4))))
        if inliers.sum() < 8 or bins < 6:
            continue
        merit = (inliers.sum() + 2 * bins) * np.sqrt(axes[0] * axes[1])
        if strongest is None or merit > strongest[0]:
            strongest = merit, inliers
    if strongest is None:
        return None
    return cv2.fitEllipseDirect(points[strongest[1]])


def center_projected_circle(matrix, center):
    """Move the board origin to a point in board coordinates, preserving its outer conic."""
    normalized = np.asarray(center) / DOUBLE_OUTER_RADIUS_MM
    radius = np.linalg.norm(normalized)
    if not 0 < radius < 1:
        return matrix
    axis = normalized / radius
    gamma = 1 / np.sqrt(1 - radius ** 2)
    boost = np.eye(3)
    boost[:2, :2] += (gamma - 1) * np.outer(axis, axis)
    boost[:2, 2] = gamma * normalized * DOUBLE_OUTER_RADIUS_MM
    boost[2, :2] = gamma * normalized / DOUBLE_OUTER_RADIUS_MM
    boost[2, 2] = gamma
    return matrix @ boost


def _perspective_seed(frame, ellipse):
    """Recover the projected bull from converging single-sector boundaries."""
    (cx, cy), axes, angle = ellipse
    theta = np.deg2rad(angle)
    rotation = np.array([[np.cos(theta), -np.sin(theta)], [np.sin(theta), np.cos(theta)]])
    basis = rotation @ np.diag(np.array(axes) / (DOUBLE_INNER_RADIUS_MM + DOUBLE_OUTER_RADIUS_MM))
    # Start with board up close to camera up. The angular wire fit refines this seed.
    left, singular, _ = np.linalg.svd(basis)
    basis = left @ np.diag(singular) @ left.T
    matrix = np.eye(3)
    matrix[:2, :2] = basis
    matrix[:2, 2] = cx, cy
    size = 480
    output = board_output_matrix(size)
    view = cv2.warpPerspective(frame, output @ np.linalg.inv(matrix), (size, size))
    edges = cv2.Canny(cv2.cvtColor(view, cv2.COLOR_BGR2GRAY), 35, 105)
    yy, xx = np.ogrid[:size, :size]
    radial = np.hypot(xx - size / 2, yy - size / 2)
    edges[(radial < size * .08) | (radial > size * .38)] = 0
    lines = cv2.HoughLinesP(edges, 1, np.pi / 360, 30, minLineLength=27, maxLineGap=8)
    if lines is None:
        return matrix
    lines = np.asarray(lines, dtype=float).reshape(-1, 4) - size / 2
    normals = lines[:, 2:] - lines[:, :2]
    lengths = np.linalg.norm(normals, axis=1)
    if not np.any(lengths > 0):
        return matrix
    lines, normals, lengths = lines[lengths > 0], normals[lengths > 0], lengths[lengths > 0]
    normals = normals[:, ::-1] * [1, -1] / lengths[:, None]
    offset = (normals * lines[:, :2]).sum(axis=1)
    near = np.abs(offset) < size * .19
    normals, offset, lengths = normals[near], offset[near], lengths[near]
    if len(offset) < 6:
        return matrix
    grid = np.arange(-size * .19, size * .19, 3)
    positions = np.float32([(x, y) for x in grid for y in grid])
    support = (np.abs(positions @ normals.T - offset) < 2.75) @ lengths
    center = positions[support.argmax()]
    inliers = np.abs(normals @ center - offset) < 3.25
    if inliers.sum() < 6 or np.linalg.matrix_rank(normals[inliers]) < 2:
        return matrix
    center = np.linalg.lstsq(normals[inliers], offset[inliers], rcond=None)[0]
    board_center = center / output[0, 0]
    radius = np.linalg.norm(board_center) / DOUBLE_OUTER_RADIUS_MM
    if not .005 < radius < .48:
        return matrix
    return center_projected_circle(matrix, board_center)


def refine_proposal(frame: np.ndarray, proposal: dict, previous: dict | None = None) -> dict:
    """Refine an ellipse seed with ring edges and estimate wire orientation modulo 18°."""
    height, width = frame.shape[:2]
    seeds = []
    if previous:
        try:
            matrix, _ = homography_from_normalized_points(previous["points"], width, height, previous.get("source_points_mm"))
            seeds.append(matrix)
        except (ValueError, cv2.error, np.linalg.LinAlgError):
            pass
    ellipse = _color_ellipse(frame)
    if ellipse:
        seeds.append(_perspective_seed(frame, ellipse))
    seeds.append(homography_from_normalized_points(proposal["points"], width, height)[0])
    results = []
    for chroma in (False, True):
        for seed in seeds:
            try:
                result = _refine_seed(frame, proposal, seed, chroma)
            except (ValueError, cv2.error, np.linalg.LinAlgError):
                continue
            if result["quality"]["ok"]:
                return result
            results.append(result)
    if not results:
        raise ValueError("Could not locate the full scoring area. Clear the board, improve lighting, or use manual landmarks.")
    return min(results, key=lambda item: sum(error ** 2 for error in item["quality"]["wire_errors_mm"].values()))


def complete_auto_proposal(frame: np.ndarray, proposal: dict) -> dict:
    """Try one protected joint wire fit before presenting an automatic draft."""
    if proposal.get("quality", {}).get("ok"):
        return proposal
    try:
        candidate = refine_alignment(frame, {
            **proposal, "source_points_mm": proposal.get("source_points_mm") or [list(point) for point in BOARD_CORNERS_MM]
        })
    except (ValueError, cv2.error, np.linalg.LinAlgError):
        return proposal
    if candidate["proposal"] and alignment_comparison(proposal["quality"], candidate["quality"])["improved"]:
        return {**proposal, **candidate["proposal"], "quality": candidate["quality"], "auto_refined": True}
    return proposal


def _refine_seed(frame, proposal, matrix, chroma, *, max_orientation_degrees=SECTOR_ANGLE_DEGREES / 2):
    height, width = frame.shape[:2]
    size = 480
    output = board_output_matrix(size)
    scale = output[0, 0]
    for limit in (12, 7, 4):
        view = cv2.warpPerspective(frame, output @ np.linalg.inv(matrix), (size, size))
        if chroma:
            edges = board_edges(view)
        else:
            gray = cv2.cvtColor(view, cv2.COLOR_BGR2GRAY)
            edges = cv2.Canny(cv2.GaussianBlur(gray, (3, 3), 0), 25, 75)
        angles = np.arange(2, 360, 5)
        sources, targets = [], []
        for radius in RING_BOUNDARIES_MM:
            unit = board_positions(1, angles)
            offsets = np.arange(-min(limit, radius / 3), min(limit, radius / 3) + .01, 0.6)
            pixels = np.rint(unit[:, None, :] * (radius + offsets[None, :, None]) * scale + size / 2).astype(int)
            pixels = np.clip(pixels, 0, size - 1)
            costs = np.where(edges[pixels[:, :, 1], pixels[:, :, 0]] > 0, np.abs(offsets), np.inf)
            nearest = costs.argmin(axis=1)
            keep = np.isfinite(costs[np.arange(len(unit)), nearest])
            sources.extend(unit[keep] * radius)
            targets.extend(unit[keep] * (radius + offsets[nearest[keep], None]))
        if len(sources) < 60:
            break
        correction, inliers = cv2.findHomography(np.float32(sources), np.float32(targets), cv2.RANSAC, 2.0)
        if correction is None or inliers.mean() < 0.5:
            break
        matrix = matrix @ correction

    view = cv2.warpPerspective(frame, output @ np.linalg.inv(matrix), (size, size))
    edges = cv2.Canny(cv2.cvtColor(view, cv2.COLOR_BGR2GRAY), 30, 95)
    distance = cv2.distanceTransform(255 - edges, cv2.DIST_L2, 5)
    half_sector = SECTOR_ANGLE_DEGREES / 2
    angles = np.arange(half_sector, 360, SECTOR_ANGLE_DEGREES)

    def orientation_error(offset):
        sample = np.concatenate([board_positions(radius, angles + offset) for radius in range(32, 157, 8)])
        pixels = np.rint(sample * scale + size / 2).astype(int)
        return np.median(distance[pixels[:, 1], pixels[:, 0]])

    offsets = np.arange(-max_orientation_degrees, max_orientation_degrees, .25)
    # Check zero first so feature-poor images cannot introduce a rotation on ties.
    offset = np.deg2rad(min(offsets, key=lambda angle: (orientation_error(angle), abs(angle))))
    rotation = np.array([[np.cos(offset), -np.sin(offset), 0], [np.sin(offset), np.cos(offset), 0], [0, 0, 1]])
    labels, source = landmark_template()
    projected = cv2.perspectiveTransform(np.float32(source)[None], matrix @ rotation)[0]
    points = (projected / [width, height]).tolist()
    if any(not 0 <= value <= 1 for point in points for value in point):
        raise ValueError("Scoring landmarks extend outside the camera frame")
    result = {**proposal, "points": points, "source_points_mm": source, "point_labels": labels}
    result["quality"] = alignment_quality(frame, result)
    return result

def auto_calibration(frame: np.ndarray) -> dict[str, Any]:
    """Find a likely outer-double ellipse and return a four-point proposal.

    The ellipse gives an affine approximation of the board plane.  The user
    still refines the four points against the wire overlay before saving.
    """
    if frame is None or frame.size == 0:
        raise ValueError("No camera frame is available")
    height, width = frame.shape[:2]
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    gray = cv2.GaussianBlur(gray, (7, 7), 1.5)
    edges = cv2.Canny(gray, 35, 110)
    edges = cv2.morphologyEx(edges, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    contours, _ = cv2.findContours(edges, cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)
    image_area = float(width * height)
    best: tuple[float, tuple] | None = None
    for contour in contours:
        if len(contour) < 20:
            continue
        area = abs(float(cv2.contourArea(contour)))
        if not image_area * 0.025 <= area <= image_area * 0.9:
            continue
        ellipse = cv2.fitEllipse(contour)
        (cx, cy), (axis_a, axis_b), _ = ellipse
        major, minor = max(axis_a, axis_b), min(axis_a, axis_b)
        if minor < min(width, height) * 0.16 or minor / max(major, 1.0) < 0.28:
            continue
        ellipse_area = np.pi * axis_a * axis_b / 4.0
        support = min(1.0, area / max(ellipse_area, 1.0))
        centre_penalty = np.hypot(cx - width / 2.0, cy - height / 2.0) / np.hypot(width / 2.0, height / 2.0)
        size_score = min(1.0, ellipse_area / (image_area * 0.25))
        score = support * 0.45 + size_score * 0.45 + max(0.0, 1.0 - centre_penalty) * 0.1
        if best is None or score > best[0]:
            best = (score, ellipse)
    if best is None:
        raise ValueError("Could not find a dartboard boundary. Improve lighting or use manual calibration.")

    score, ellipse = best
    (cx, cy), (axis_a, axis_b), angle = ellipse
    radians = np.deg2rad(angle)
    rotation = np.array([[np.cos(radians), -np.sin(radians)], [np.sin(radians), np.cos(radians)]])
    axes = rotation @ np.diag([axis_a / 2, axis_b / 2]) @ rotation.T
    centre = np.array([cx, cy], dtype=np.float32)
    corners = (np.asarray(BOARD_CORNERS_MM) / DOUBLE_OUTER_RADIUS_MM) @ axes + centre
    normalized = [[float(np.clip(x / width, 0.0, 1.0)), float(np.clip(y / height, 0.0, 1.0))] for x, y in corners]
    return {
        "points": normalized,
        "confidence": round(float(np.clip(score, 0.0, 1.0)), 3),
        "ellipse": {"center": [round(float(cx), 1), round(float(cy), 1)], "axes": [round(float(axis_a), 1), round(float(axis_b), 1)], "angle": round(float(angle), 1)},
    }


def rectified_frame(frame: np.ndarray, calibration: dict, size: int = 640, draw_grid: bool = True) -> np.ndarray:
    """Warp a calibrated camera frame to a straight-on canonical board view."""
    if frame is None or frame.size == 0:
        raise ValueError("No camera frame is available")
    height, width = frame.shape[:2]
    projection = BoardProjection.from_calibration(calibration, width, height)
    board_to_output = board_to_rectified_matrix(size)
    scale = board_to_output[0, 0]
    transform = projection.image_to_rectified_matrix(size)
    output = cv2.warpPerspective(frame, transform, (size, size), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)
    if not draw_grid:
        return output
    center = (size // 2, size // 2)
    for radius in RING_BOUNDARIES_MM:
        cv2.circle(output, center, round(radius * scale), (40, 220, 255), 1, cv2.LINE_AA)
    for index, sector in enumerate(SECTOR_ORDER):
        angle = np.deg2rad((index - 0.5) * SECTOR_ANGLE_DEGREES)
        inner = OUTER_BULL_RADIUS_MM * scale
        outer = DOUBLE_OUTER_RADIUS_MM * scale
        start = (round(center[0] + np.sin(angle) * inner), round(center[1] - np.cos(angle) * inner))
        end = (round(center[0] + np.sin(angle) * outer), round(center[1] - np.cos(angle) * outer))
        cv2.line(output, start, end, (40, 220, 255), 1, cv2.LINE_AA)
        label_angle = np.deg2rad(index * SECTOR_ANGLE_DEGREES)
        label_radius = DOUBLE_OUTER_RADIUS_MM * scale + 16
        label = (round(center[0] + np.sin(label_angle) * label_radius), round(center[1] - np.cos(label_angle) * label_radius))
        cv2.putText(output, str(sector), (label[0] - 7, label[1] + 4), cv2.FONT_HERSHEY_SIMPLEX, 0.35, (255, 255, 255), 1, cv2.LINE_AA)
    return output
