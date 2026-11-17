import math
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.geometry import score_board_point


class GeometryTests(unittest.TestCase):
    def test_bulls_and_miss(self):
        self.assertEqual(score_board_point(0, 0).code, "Bull")
        self.assertEqual(score_board_point(10, 0).code, "Outer Bull")
        self.assertEqual(score_board_point(171, 0).code, "Miss")

    def test_twenty_rings(self):
        self.assertEqual(score_board_point(0, -50).code, "S20")
        self.assertEqual(score_board_point(0, -103).code, "T20")
        self.assertEqual(score_board_point(0, -166).code, "D20")

    def test_official_clockwise_sector_order(self):
        radius = 60
        angle = math.radians(18)
        self.assertEqual(score_board_point(radius * math.sin(angle), -radius * math.cos(angle)).code, "S1")

    def test_wire_tolerance_marks_uncertain(self):
        self.assertTrue(score_board_point(0, -99.2, tolerance_mm=0.5).uncertain)
        self.assertFalse(score_board_point(0, -80, tolerance_mm=0.5).uncertain)


if __name__ == "__main__":
    unittest.main()
