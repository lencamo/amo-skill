"""使用轻量子进程验证资源入口的准入、降级与跨进程互斥，不启动真实构建。"""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import Mock, patch

SCRIPT = Path(__file__).resolve().parents[1] / "resource_guard.py"
spec = importlib.util.spec_from_file_location("resource_guard", SCRIPT)
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)
NORMAL = dict(status="ok", pressure="normal", native_pressure="normal", total_mib=65536,
              available_mib=50000, available_ratio=.76, cpus=16)


def args(**kwargs):
    return argparse.Namespace(mode="_admit", token="test", owner=os.getpid(), memory_mib=1024,
                              max_jobs=4, **kwargs)


def lease_worker():
    guard.snapshot = lambda: dict(NORMAL)
    options = argparse.Namespace(mode="_admit", token=sys.argv[2], owner=os.getpid(),
                                 memory_mib=json.loads(sys.argv[3]), max_jobs=int(sys.argv[4]))
    result = guard.coordinate(options)
    print(json.dumps(result), flush=True)
    if result["status"] == "admitted":
        time.sleep(1)
        options.mode = "_release"
        guard.coordinate(options)


class ResourceGuardTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.home = Path(self.directory.name)
        env = patch.dict(os.environ, AMO_RESOURCE_HOME=str(self.home))
        env.start()
        self.addCleanup(env.stop)

    def run_options(self, command):
        return argparse.Namespace(memory_mib=1024, max_jobs=2, wait_seconds=0, command=command)

    def test_dependency_absence_reports_unknown_without_installing(self):
        result = subprocess.run([sys.executable, "-S", str(SCRIPT), "_probe"], capture_output=True, text=True, timeout=5)
        self.assertEqual(result.returncode, 0)
        self.assertEqual(json.loads(result.stdout)["status"], "unknown")
        self.assertEqual(list(self.home.iterdir()), [])

    def test_probe_timeout_returns_unknown(self):
        with patch.object(guard.subprocess, "run", side_effect=subprocess.TimeoutExpired("probe", 3)):
            self.assertEqual(guard.helper("_probe")["status"], "unknown")

    def test_deferred_wait_is_bounded(self):
        options = self.run_options(["unused"])
        options.wait_seconds = .02
        start = time.monotonic()
        with patch.object(guard, "helper", return_value=dict(status="deferred")):
            self.assertEqual(guard.run(options), 75)
        self.assertLess(time.monotonic() - start, .5)

    def test_unknown_executes_original_command_once_and_preserves_failure(self):
        marker = self.home / "executions"
        command = [sys.executable, "-c", "from pathlib import Path; import sys; p=Path(sys.argv[1]); p.write_text(p.read_text()+'x' if p.exists() else 'x'); sys.exit(7)", str(marker)]
        with patch.object(guard, "helper", return_value=dict(status="unknown")):
            self.assertEqual(guard.run(self.run_options(command)), 7)
        self.assertEqual(marker.read_text(), "x")

    def test_child_exit_75_is_not_retried_or_relabelled(self):
        with patch.object(guard, "helper", return_value=dict(status="admitted")), patch.object(guard, "emit") as emit:
            self.assertEqual(guard.run(self.run_options([sys.executable, "-c", "raise SystemExit(75)"])), 75)
        self.assertEqual(emit.call_args.args[0]["status"], "admitted")

    def test_real_pressure_defers_without_starting_command(self):
        sample = {**NORMAL, "pressure": "high"}
        with patch.object(guard, "snapshot", return_value=sample):
            self.assertEqual(guard.coordinate(args())["reason"], "memory_pressure")
        with patch.object(guard, "helper", return_value=dict(status="deferred")), patch.object(guard.subprocess, "Popen") as popen:
            self.assertEqual(guard.run(self.run_options(["unused"])), 75)
            popen.assert_not_called()

    def test_known_budgets_can_overlap_on_large_machine(self):
        with patch.object(guard, "snapshot", return_value=dict(NORMAL)):
            self.assertEqual(guard.coordinate(args())["status"], "admitted")
            second = args()
            second.token = "second"
            self.assertEqual(guard.coordinate(second)["status"], "admitted")
            second.mode = "_release"
            guard.coordinate(second)
        self.assertEqual(len(json.loads((self.home / "running.json").read_text())), 1)

    def test_low_budget_defers_without_claiming_pressure(self):
        sample = {**NORMAL, "available_mib": 7000}
        with patch.object(guard, "snapshot", return_value=sample):
            result = guard.coordinate(args())
        self.assertEqual(result["reason"], "resource_budget")

    def test_unknown_task_cost_still_preserves_system_headroom(self):
        sample = {**NORMAL, "available_mib": 5800}
        options = args()
        options.memory_mib = None
        with patch.object(guard, "snapshot", return_value=sample):
            result = guard.coordinate(options)
        self.assertEqual(result["reason"], "resource_budget")

    def test_active_serial_limit_is_respected_by_other_callers(self):
        serial = args()
        serial.max_jobs = 1
        with patch.object(guard, "snapshot", return_value=dict(NORMAL)):
            guard.coordinate(serial)
            self.assertEqual(guard.coordinate(args())["status"], "deferred")

    def test_finished_task_does_not_leave_its_lower_cap_on_other_jobs(self):
        limited = args()
        limited.max_jobs = 2
        other = args()
        other.token = "other"
        with patch.object(guard, "snapshot", return_value=dict(NORMAL)):
            guard.coordinate(limited)
            guard.coordinate(other)
            limited.mode = "_release"
            guard.coordinate(limited)
            leases = json.loads((self.home / "running.json").read_text())
            self.assertEqual(leases[0]["max_jobs"], 4)

    def test_unknown_task_cost_does_not_expand_parallelism(self):
        unknown = args()
        unknown.memory_mib = None
        with patch.object(guard, "snapshot", return_value=dict(NORMAL)):
            self.assertEqual(guard.coordinate(unknown)["status"], "admitted")
            self.assertEqual(guard.coordinate(args())["reason"], "unknown_task_budget")

    def test_reused_pid_does_not_hold_a_reservation(self):
        lease = dict(token="old", pid=os.getpid(), created=0, memory_mib=1024, max_jobs=1)
        (self.home / "running.json").write_text(json.dumps([lease]))
        with patch.object(guard, "snapshot", return_value=dict(NORMAL)):
            self.assertEqual(guard.coordinate(args())["status"], "admitted")

    def test_corrupted_state_falls_back_without_overwriting_it(self):
        state = self.home / "running.json"
        state.write_text("broken")
        result = guard.helper("_admit", "--token", "test", "--owner", str(os.getpid()))
        self.assertEqual(result["status"], "unknown")
        self.assertEqual(state.read_text(), "broken")

    def test_busy_lock_returns_unknown_and_does_not_hang(self):
        from filelock import FileLock
        with FileLock(str(self.home / "running.json.lock")):
            result = guard.helper("_admit", "--token", "test", "--owner", str(os.getpid()))
        self.assertEqual(result, dict(status="unknown", reason="Timeout"))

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

    def test_two_processes_share_one_serial_slot(self):
        self.assertEqual(self.race(memory=1024, cap=1), ["admitted", "deferred"])

    def test_two_processes_can_use_two_slots(self):
        self.assertEqual(self.race(memory=1024, cap=2), ["admitted", "admitted"])

    @unittest.skipUnless(os.name == "posix", "POSIX process group cancellation")
    def test_cancel_terminates_owned_tree_even_when_child_ignores_term(self):
        import psutil
        marker = self.home / "pids"
        grandchild = "import signal,time,os,json; from pathlib import Path; signal.signal(signal.SIGTERM,signal.SIG_IGN); Path(" + repr(str(marker)) + ").write_text(json.dumps([os.getppid(),os.getpid()])); time.sleep(60)"
        parent = "import subprocess,sys; subprocess.Popen([sys.executable,'-c'," + repr(grandchild) + "]); import time; time.sleep(60)"
        worker = subprocess.Popen([sys.executable, str(Path(__file__).resolve()), "run_worker", parent])
        owned = []
        try:
            deadline = time.monotonic() + 3
            while not marker.exists() and time.monotonic() < deadline:
                time.sleep(.02)
            self.assertTrue(marker.exists())
            owned = [psutil.Process(pid) for pid in json.loads(marker.read_text())]
            worker.send_signal(signal.SIGTERM)
            self.assertEqual(worker.wait(timeout=5), 128 + signal.SIGTERM)
            deadline = time.monotonic() + 1
            while any(p.is_running() and p.status() != psutil.STATUS_ZOMBIE for p in owned) and time.monotonic() < deadline:
                time.sleep(.02)
            self.assertFalse(any(p.is_running() and p.status() != psutil.STATUS_ZOMBIE for p in owned))
        finally:
            for process in owned:
                if process.is_running() and process.status() != psutil.STATUS_ZOMBIE:
                    process.kill()
            if worker.poll() is None:
                worker.kill()
            worker.wait()

    def race(self, memory, cap):
        commands = [[sys.executable, str(Path(__file__).resolve()), "lease_worker", str(i), json.dumps(memory), str(cap)] for i in range(2)]
        workers = [subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) for command in commands]
        try:
            results = []
            for worker in workers:
                output, error = worker.communicate(timeout=6)
                self.assertEqual(worker.returncode, 0, error)
                results.append(json.loads(output)["status"])
            return sorted(results)
        finally:
            for worker in workers:
                if worker.poll() is None:
                    worker.kill()
                    worker.wait()


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "lease_worker":
        lease_worker()
    elif len(sys.argv) > 1 and sys.argv[1] == "run_worker":
        guard.helper = lambda *a, **k: dict(status="admitted")
        raise SystemExit(guard.run(argparse.Namespace(memory_mib=1024, max_jobs=2, wait_seconds=0,
                                                     command=[sys.executable, "-c", sys.argv[2]])))
    else:
        unittest.main()
