"""资源探测、依赖准备及平台信号回归，不启动真实构建。"""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

SCRIPT = Path(__file__).resolve().parents[1] / "resource_guard.py"
spec = importlib.util.spec_from_file_location("resource_guard", SCRIPT)
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)
NORMAL = dict(status="ok", pressure="normal", native_pressure="normal", total_mib=65536,
              available_mib=50000, available_ratio=.76, cpus=16)

class NativeProbeTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.home = Path(self.directory.name)
        env = patch.dict(os.environ, AMO_RESOURCE_HOME=str(self.home))
        env.start()
        self.addCleanup(env.stop)

    def test_dependency_absence_reports_unknown_without_installing(self):
        result = subprocess.run([sys.executable, "-S", str(SCRIPT), "_probe"], capture_output=True, text=True, timeout=5)
        self.assertEqual(result.returncode, 0)
        self.assertEqual(json.loads(result.stdout)["status"], "unknown")
        self.assertEqual(list(self.home.iterdir()), [])

    def test_probe_timeout_returns_unknown(self):
        with patch.object(guard.subprocess, "run", side_effect=subprocess.TimeoutExpired("probe", 3)):
            self.assertEqual(guard.helper("_probe")["status"], "unknown")

    def test_prepare_failure_does_not_retry(self):
        with patch.object(guard.subprocess, "run", side_effect=subprocess.TimeoutExpired("venv", 45)) as runner:
            self.assertEqual(guard.prepare()["status"], "unknown")
        self.assertEqual(runner.call_count, 1)

    def test_native_pressure_can_raise_baseline_pressure(self):
        from types import SimpleNamespace
        mem = SimpleNamespace(total=16 * 1024 * guard.MIB, available=8 * 1024 * guard.MIB)
        with patch("psutil.virtual_memory", return_value=mem), patch.object(guard, "native_pressure", return_value="high"), patch.object(guard.sys, "platform", "darwin"):
            self.assertEqual(guard.snapshot()["pressure"], "high")

    def test_windows_low_memory_signal_and_handle_cleanup(self):
        kernel = Mock()
        kernel.CreateMemoryResourceNotification.return_value = 123
        def query(handle, value):
            value._obj.value = 1
            return 1
        kernel.QueryMemoryResourceNotification.side_effect = query
        with patch.object(guard.sys, "platform", "win32"), patch.object(guard.ctypes, "WinDLL", return_value=kernel, create=True):
            self.assertEqual(guard.native_pressure(), "high")
        kernel.CloseHandle.assert_called_once_with(123)

    def test_linux_psi_signal(self):
        with patch.object(guard.sys, "platform", "linux"):
            for average, expected in ((0, "normal"), (1.5, "high"), (12, "critical")):
                with self.subTest(average=average), patch.object(guard.Path, "read_text", return_value=f"full avg10={average} avg60=0 total=0"):
                    self.assertEqual(guard.native_pressure(), expected)

    def test_missing_native_signal_keeps_valid_baseline_distinct(self):
        with patch.object(guard, "native_pressure", side_effect=OSError("unsupported")), patch.object(guard.sys, "platform", "darwin"):
            sample = guard.snapshot()
        self.assertEqual(sample["status"], "ok")
        self.assertIsNone(sample["native_pressure"])

    def test_cgroup_parent_limit_replaces_host_capacity(self):
        group = self.home / "group"
        group.mkdir()
        (self.home / "cgroup.controllers").write_text("memory")
        (self.home / "memory.max").write_text(str(8 * guard.MIB))
        (self.home / "memory.current").write_text(str(6 * guard.MIB))
        (group / "memory.max").write_text("max")
        membership = self.home / "membership"
        membership.write_text("0::/group\n")
        self.assertEqual(guard.linux_memory(64 * guard.MIB, 32 * guard.MIB, self.home, membership), (8 * guard.MIB, 2 * guard.MIB))

    def test_unreadable_cgroup_is_not_replaced_with_host_capacity(self):
        (self.home / "cgroup.controllers").write_text("memory")
        membership = self.home / "membership"
        membership.write_text("0::/missing-group\n")
        with self.assertRaises(FileNotFoundError):
            guard.linux_memory(64 * guard.MIB, 32 * guard.MIB, self.home, membership)

    def test_native_linux_root_without_memory_max_is_valid(self):
        (self.home / "cgroup.controllers").write_text("memory")
        membership = self.home / "membership"
        membership.write_text("0::/\n")
        actual_exists = Path.exists
        with patch.object(guard.Path, "exists", lambda path: False if str(path) == "/.dockerenv" else actual_exists(path)):
            self.assertEqual(guard.linux_memory(64 * guard.MIB, 32 * guard.MIB, self.home, membership), (64 * guard.MIB, 32 * guard.MIB))


if __name__ == "__main__":
    unittest.main()
