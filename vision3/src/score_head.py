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

"""Small residual heads over frozen DeepDarts heatmaps, projected scores and frame statistics."""

from collections import Counter
import time

import numpy as np

# Three ordinal indicators per field encode multiplicity without giving tips an order.
FIELDS = ["0", "25", "D25"] + [prefix + str(n) for prefix in ("", "D", "T") for n in range(1, 21)]
OUTPUTS = 3 * len(FIELDS) + 1
INPUTS = 2 * 15 * 15 + len(FIELDS) + 4


def normalize(value):
    """Map manual singles, misses and DeepDarts bull labels to X01 wire notation."""
    label = str(value).strip().upper()
    label = {"B": "25", "DB": "D25", "MISS": "0", "50": "D25"}.get(label, label.removeprefix("S"))
    if label not in FIELDS:
        raise ValueError("Invalid dart field")
    return label


def target(labels):
    """Encode an unordered multiset and a separate empty flag. Three misses are not empty."""
    counts = Counter(labels)
    return np.array([counts[field] >= n for field in FIELDS for n in (1, 2, 3)] + [not labels], np.float32)


def features(result, gray):
    """Combine the two pre-NMS spatial response maps with geometry-derived field votes."""
    maps = result.get("_maps")
    if maps is None or not result.get("board"):
        return None
    darts = result["darts"]
    labels = [normalize(d["label"]) for d in darts]
    counts = Counter(labels)
    x = np.asarray(
        [
            *maps,
            *(counts[k] for k in FIELDS),
            gray.mean() / 255,
            gray.std() / 128,
            sum(d["confidence"] for d in darts) / 3,
            1,
        ],
        np.float32,
    )
    if x.size != INPUTS or not np.isfinite(x).all():
        return None
    return x, (target(labels) * 2 - 1) * 1.5


def weights(blob=None):
    """Decode a versioned float32 residual matrix. Zero exactly preserves base logits."""
    if blob is None:
        return np.zeros((INPUTS, OUTPUTS), np.float32)
    matrix = np.frombuffer(blob, np.float32).reshape(INPUTS, OUTPUTS)
    if not np.isfinite(matrix).all():
        raise ValueError("Invalid head weights")
    return matrix


def probabilities(x, base, matrix):
    """Use a bounded, single-thread contraction instead of a BLAS thread pool."""
    logits = base + np.einsum("...i,ij->...j", x, matrix)
    return 1 / (1 + np.exp(-np.clip(logits, -20, 20)))


def decode(p):
    """Choose three highest ordinal votes, preserving repeated fields."""
    ordered = np.minimum.accumulate(p[:-1].reshape(-1, 3), axis=1).ravel()
    ids = np.argsort(-ordered)[:3]
    return {
        "scores": sorted(FIELDS[i // 3] for i in ids if ordered[i] >= 0.5),
        "emptyProbability": float(p[-1]),
        "confidence": float(ordered[ids].min()),
    }


def step(matrix, x, base, y):
    """One regularized binary cross-entropy update, masking score loss on empty boards."""
    error = probabilities(x, base, matrix) - y
    error[:, :-1] *= 1 - y[:, -1:]
    gradient = np.einsum("bi,bj->ij", x, error) / len(x)
    matrix -= 0.035 * (np.clip(gradient, -1, 1) + 0.002 * matrix)


def evaluate(rows, matrix):
    """Measure exact triples, empty accuracy, Brier calibration and incremental latency."""
    correct = empty = boards = visits = true_empty = false_empty = 0
    brier = elapsed = 0.0
    for x, base, y in rows:
        start = time.perf_counter()
        p = probabilities(x, base, matrix)
        decoded = decode(p)
        elapsed += time.perf_counter() - start
        empty += int((p[-1] >= 0.5) == bool(y[-1]))
        boards += int(y[-1])
        true_empty += int(y[-1] and p[-1] >= 0.5)
        false_empty += int(not y[-1] and p[-1] >= 0.5)
        if not y[-1]:
            visits += 1
            correct += int(np.array_equal(target(decoded["scores"]), y) and p[-1] < 0.5)
        brier += float((p[-1] - y[-1]) ** 2 if y[-1] else np.mean((p - y) ** 2))
    n = len(rows)
    return dict(
        exact=correct / max(1, visits),
        empty=empty / n,
        brier=brier / n,
        emptyRecall=true_empty / max(1, boards),
        falseEmpty=false_empty / max(1, visits),
        milliseconds=elapsed * 1000 / n,
        visits=visits,
        boards=boards,
        bytes=matrix.nbytes,
    )


def acceptable(old, new, options):
    """Fail closed on insufficient coverage or a regression in either task."""
    return (
        new["visits"] >= 5
        and new["boards"] >= 3
        and new["exact"] >= old["exact"]
        and new["empty"] >= old["empty"]
        and new["emptyRecall"] >= old["emptyRecall"]
        and new["falseEmpty"] <= old["falseEmpty"]
        and new["brier"] <= old["brier"]
        and new["milliseconds"] <= options["maxHeadMs"]
        and new["bytes"] <= 1024 * 1024
        and max(new[k] - old[k] for k in ("exact", "empty")) >= options["minGain"]
    )
