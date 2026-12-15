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

"""Decoding and non-maximum suppression of the DeepDarts network output."""
import unittest

import numpy as np

from app.model import decode_outputs, non_max_suppression


def empty_maps():
    """Raw maps where every logit is very negative (nothing detected)."""
    return {16: np.full((1, 30, 50, 50), -12.0, np.float32), 32: np.full((1, 30, 25, 25), -12.0, np.float32)}


class DecodeTests(unittest.TestCase):
    def test_nothing_detected(self):
        self.assertEqual(decode_outputs(empty_maps()).shape, (0, 6))

    def test_one_keypoint_is_decoded_to_crop_fractions(self):
        maps = empty_maps()
        # Stride 16, grid cell (x=10, y=20), anchor 1, class 2 with centred offsets.
        cell = maps[16][0].reshape(3, 10, 50, 50)[1, :, 20, 10]
        cell[0:2] = 0.0  # sigmoid(0) = 0.5 -> centre of the cell
        cell[2:4] = 0.0  # exp(0) = 1 -> exactly the anchor size
        cell[4] = 8.0
        cell[5 + 2] = 8.0
        maps[16][0].reshape(3, 10, 50, 50)[1, :, 20, 10] = cell
        rows = decode_outputs(maps)
        self.assertEqual(len(rows), 1)
        x, y, w, h, cls, score = rows[0]
        self.assertAlmostEqual(x, 10.5 / 50)
        self.assertAlmostEqual(y, 20.5 / 50)
        self.assertAlmostEqual(w, 37 / 800)
        self.assertAlmostEqual(h, 58 / 800)
        self.assertEqual(cls, 2)
        self.assertGreater(score, 0.99)

    def test_nms_merges_duplicates_per_class_and_keeps_distinct_darts(self):
        candidates = np.array([
            [0.50, 0.50, 0.03, 0.03, 0, 0.90],
            [0.501, 0.501, 0.03, 0.03, 0, 0.60],  # duplicate of the first
            [0.20, 0.20, 0.03, 0.03, 0, 0.70],  # another dart
            [0.50, 0.50, 0.03, 0.03, 1, 0.80],  # same place but another class
            [0.001, 0.50, 0.03, 0.03, 0, 0.95],  # box leaves the crop
        ])
        result = non_max_suppression(candidates)
        self.assertEqual(sorted((d.cls, round(d.score, 2)) for d in result), [(0, 0.7), (0, 0.9), (1, 0.8)])
        self.assertEqual([d.score for d in result], sorted((d.score for d in result), reverse=True))


if __name__ == "__main__":
    unittest.main()
