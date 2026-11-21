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
