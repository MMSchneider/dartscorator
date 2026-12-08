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

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.diagnostics import _cpu_counters, _memory_usage


class SystemMetricsTests(unittest.TestCase):
    def test_cpu_counters_include_idle_and_io_wait(self):
        total, idle = _cpu_counters("cpu  100 10 20 400 30 5 5 0 0 0\n")
        self.assertEqual((total, idle), (570, 430))

    def test_memory_uses_available_not_only_free(self):
        metrics = _memory_usage("MemTotal: 4096000 kB\nMemFree: 100000 kB\nMemAvailable: 2048000 kB\n")
        self.assertEqual(metrics, {"memory_used_mb": 2000, "memory_total_mb": 4000, "memory_percent": 50.0})
