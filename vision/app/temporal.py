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

"""Combine the dart-tip estimates of several consecutive camera pictures ("video" analysis).

A single picture can miss a dart or place its tip badly (a flight in front of the tip, motion blur, a flicker of
light). Looking at several pictures taken while the dart has settled and keeping the estimate most pictures agree on
removes such one-off failures. These helpers are pure functions so they can be tested without a camera.
"""
from __future__ import annotations

from typing import Any, Sequence

import numpy as np


def _clusters(points: Sequence[Sequence[float]], tolerance_px: float) -> list[list[int]]:
    """Group point indexes: every index forms a group with all points within `tolerance_px` of it."""
    array = np.asarray(points, dtype=float)
    return [[j for j in range(len(array)) if float(np.linalg.norm(array[j] - array[i])) <= tolerance_px]
            for i in range(len(array))]


def vote_tolerance(width: int) -> float:
    """Pixel distance within which two tip estimates count as the same tip. Scales with the picture width."""
    return max(6.0, 12.0 * float(width) / 1280.0)


def votes_needed(pictures: int) -> int:
    """How many of `pictures` consecutive pictures must show the dart: half of them, between 1 and 3."""
    return max(1, min(3, (int(pictures) + 1) // 2))


def fuse_candidates(observations: Sequence[dict[str, Any] | None], tolerance_px: float,
                    min_votes: int = 1) -> dict[str, Any] | None:
    """Return one OpenCV tip candidate for a camera from its per-picture candidates, or None.

    `observations` holds one entry per picture (None where OpenCV saw no dart). The largest group of tips that lie
    within `tolerance_px` of each other wins; ties go to the group with the larger contour area. The group needs at
    least `min_votes` members. The result is the member closest to the group's median tip, moved onto that median,
    and carries `votes` (group size) and `frames` (pictures looked at) for diagnostics.
    """
    seen = [item for item in observations if item]
    if not seen:
        return None
    groups = _clusters([item["tip"] for item in seen], tolerance_px)
    best = max(groups, key=lambda group: (len(group), sum(seen[i].get("area", 0.0) for i in group)))
    if len(best) < max(1, int(min_votes)):
        return None
    tips = np.asarray([seen[i]["tip"] for i in best], dtype=float)
    median = np.median(tips, axis=0)
    representative = seen[best[int(np.argmin(np.linalg.norm(tips - median, axis=1)))]]
    return {**representative, "tip": (float(median[0]), float(median[1])), "votes": len(best), "frames": len(observations)}


def fuse_ai_tips(candidates: Sequence[dict[str, Any] | None], tolerance_px: float) -> dict[str, Any] | None:
    """Return one AI tip candidate from the model results of several pictures, or None when none found a dart.

    Results within `tolerance_px` of each other are averaged and take the highest confidence of the group. When the
    pictures disagree, the largest group wins and a single most confident result decides a tie.
    """
    seen = [item for item in candidates if item]
    if not seen:
        return None
    groups = _clusters([item["tip"] for item in seen], tolerance_px)
    best = max(groups, key=lambda group: (len(group), max(seen[i].get("ai_confidence", 0.0) for i in group)))
    members = [seen[i] for i in best]
    strongest = max(members, key=lambda item: item.get("ai_confidence", 0.0))
    mean = np.mean([item["tip"] for item in members], axis=0)
    tip = (float(mean[0]), float(mean[1]))
    return {**strongest, "tip": tip, "ai_tip": tip, "endpoints": [tip, tip], "ai_votes": len(members)}
