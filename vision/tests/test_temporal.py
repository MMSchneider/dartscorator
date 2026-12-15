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

"""Tests for combining the tip estimates of several pictures."""
import unittest

from app.temporal import fuse_ai_tips, fuse_candidates, vote_tolerance, votes_needed


def candidate(x, y, area=100.0):
    return {"tip": (x, y), "area": area, "elongation": 4.0, "axis": [1.0, 0.0], "endpoints": [(x, y), (x + 50, y)]}


class TemporalFusionTest(unittest.TestCase):
    def test_outlier_picture_is_outvoted(self):
        fused = fuse_candidates([candidate(500, 300), candidate(502, 301), None, candidate(900, 120, 400), candidate(501, 299)], 12, 2)
        self.assertEqual(fused["votes"], 3)
        self.assertEqual(fused["frames"], 5)
        self.assertAlmostEqual(fused["tip"][0], 501, delta=1)

    def test_too_few_votes_gives_nothing(self):
        self.assertIsNone(fuse_candidates([candidate(10, 10), candidate(300, 300), None], 12, 2))
        self.assertIsNone(fuse_candidates([None, None], 12, 1))

    def test_a_single_picture_can_be_enough(self):
        self.assertEqual(fuse_candidates([candidate(5, 5)], 12, 1)["votes"], 1)

    def test_vote_rules(self):
        self.assertEqual([votes_needed(n) for n in (1, 2, 4, 5, 9)], [1, 1, 2, 3, 3])
        self.assertGreater(vote_tolerance(1920), vote_tolerance(640))

    def test_ai_tips_are_averaged_and_outliers_dropped(self):
        tips = [{"tip": (100.0, 100.0), "ai_confidence": .6}, {"tip": (104.0, 100.0), "ai_confidence": .8},
                {"tip": (400.0, 50.0), "ai_confidence": .9}]
        fused = fuse_ai_tips(tips, 12)
        self.assertEqual(fused["ai_votes"], 2)
        self.assertAlmostEqual(fused["tip"][0], 102.0)
        self.assertEqual(fused["ai_confidence"], .8)
        self.assertIsNone(fuse_ai_tips([None, None], 12))

    def test_disagreeing_ai_tips_pick_the_most_confident(self):
        fused = fuse_ai_tips([{"tip": (0.0, 0.0), "ai_confidence": .5}, {"tip": (300.0, 0.0), "ai_confidence": .7}], 12)
        self.assertEqual(fused["tip"], (300.0, 0.0))


if __name__ == "__main__":
    unittest.main()
