"""Turn explicitly defined AI board landmarks into checked OpenCV proposals."""
from __future__ import annotations

import cv2
import numpy as np

from .calibration import alignment_cost, alignment_quality, auto_calibration, refine_proposal
from .geometry import (BOARD_CORNERS_MM, DOUBLE_INNER_RADIUS_MM, DOUBLE_OUTER_RADIUS_MM,
                       TRIPLE_INNER_RADIUS_MM, TRIPLE_OUTER_RADIUS_MM,
                       homography_from_normalized_points)

AI_RING_RADIUS = {"cal": DOUBLE_OUTER_RADIUS_MM, "cal1": DOUBLE_INNER_RADIUS_MM,
                  "cal2": TRIPLE_OUTER_RADIUS_MM, "cal3": TRIPLE_INNER_RADIUS_MM}


def ai_seed(frame, detections):
    """Use the ThrowVision outer-double class only when it traces a real ellipse."""
    height, width = frame.shape[:2]
    ring = np.float32([[item["x"], item["y"]] for item in detections
                       if item["class"] in {"cal", "double_outer"} and item["confidence"] >= .45])
    bulls = [item for item in detections if item["class"] in {"bull", "center"}]
    if len(ring) < 5 or not bulls:
        raise ValueError("AI needs the bull and at least five outer double-ring landmarks")
    ellipse = cv2.fitEllipse(ring)
    (cx, cy), (axis_a, axis_b), angle = ellipse
    if min(axis_a, axis_b) < min(width, height) * .16 or max(axis_a, axis_b) > max(width, height) * 1.2:
        raise ValueError("AI double-ring points do not form a plausible board")
    bull = max(bulls, key=lambda item: item["confidence"])
    if np.hypot(bull["x"] - cx, bull["y"] - cy) > min(axis_a, axis_b) * .16:
        raise ValueError("AI bull and double ring disagree")
    theta = np.deg2rad(angle)
    rotation = np.array([[np.cos(theta), -np.sin(theta)], [np.sin(theta), np.cos(theta)]])
    axes = rotation @ np.diag([axis_a / 2, axis_b / 2]) @ rotation.T
    center = np.array([cx, cy])
    unit = (ring - center) @ rotation / (np.array([axis_a, axis_b]) / 2)
    residual = np.abs(np.linalg.norm(unit, axis=1) - 1)
    if np.median(residual) > .08:
        raise ValueError("AI ring points have too much geometric error")
    corners = (np.asarray(BOARD_CORNERS_MM) / DOUBLE_OUTER_RADIUS_MM) @ axes + center
    points = (corners / [width, height]).tolist()
    if any(value < 0 or value > 1 for point in points for value in point):
        raise ValueError("AI projection extends outside the camera image")
    return {"points": points, "confidence": round(float(np.mean([item["confidence"] for item in detections])), 3),
            "ellipse": {"center": [round(cx, 1), round(cy, 1)], "axes": [round(axis_a, 1), round(axis_b, 1)],
                        "angle": round(angle, 1)},
            "ai_landmarks": detections, "ai_residual": round(float(np.median(residual)), 4)}


def propose_ai_calibration(frame, detections, previous=None):
    """Compare AI and OpenCV starts on one frozen frame; retain only a checked fit."""
    seed = ai_seed(frame, detections)
    ai_result = refine_proposal(frame, seed, previous)
    ai_result = refine_with_ai_rings(frame, ai_result, detections)
    try:
        baseline = refine_proposal(frame, auto_calibration(frame), previous)
    except (ValueError, cv2.error, np.linalg.LinAlgError):
        baseline = None
    ai_result["ai_predictions"] = detections
    ai_result["ai_seed_points"] = seed["points"]
    ai_result["opencv_points"] = baseline["points"] if baseline else []
    chosen = min((item for item in (baseline, ai_result) if item), key=lambda result: alignment_cost(result["quality"]))
    if chosen is baseline:
        chosen = {**baseline, "ai_predictions": detections, "ai_seed_points": seed["points"],
                  "opencv_points": baseline["points"], "ai_used": False}
    else:
        chosen["ai_used"] = True
    chosen["requires_review"] = True
    return chosen


def refine_with_ai_rings(frame, proposal, detections):
    """Use model ring classes as radial constraints, keeping only better wire fits."""
    height, width = frame.shape[:2]
    samples = [(item, AI_RING_RADIUS[item["class"]]) for item in detections
               if item["class"] in AI_RING_RADIUS and item["confidence"] >= .45]
    if len(samples) < 12:
        return proposal
    current = proposal
    for _ in range(2):
        try:
            _, inverse = homography_from_normalized_points(current["points"], width, height, current["source_points_mm"])
            pixels = np.float32([[item["x"], item["y"]] for item, _ in samples])
            board = cv2.perspectiveTransform(pixels[None], inverse)[0]
            radii = np.linalg.norm(board, axis=1)
            expected = np.float32([radius for _, radius in samples])
            keep = (radii > 20) & (np.abs(radii - expected) < 16)
            if keep.sum() < 12:
                break
            target_board = board[keep] * (expected[keep] / radii[keep])[:, None]
            matrix, inliers = cv2.findHomography(target_board, pixels[keep], cv2.RANSAC, 3.0)
            if matrix is None or inliers is None or inliers.sum() < 10 or inliers.mean() < .55:
                break
            source = np.float32(current["source_points_mm"])
            points = cv2.perspectiveTransform(source[None], matrix)[0] / [width, height]
            if not np.isfinite(points).all() or np.any((points < 0) | (points > 1)):
                break
            candidate = {**current, "points": points.tolist()}
            candidate["quality"] = alignment_quality(frame, candidate)
            if alignment_cost(candidate["quality"]) < alignment_cost(current["quality"]):
                current = candidate
            else:
                break
        except (ValueError, cv2.error, np.linalg.LinAlgError):
            break
    return current
