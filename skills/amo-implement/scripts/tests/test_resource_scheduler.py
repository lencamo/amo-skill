"""轻量夹具覆盖调度、恢复与进程归属，不制造真实内存压力。"""
import argparse
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

from test_resource_guard import guard, NORMAL, SCRIPT


def options(**changes):
    return argparse.Namespace(**{**dict(mode="_admit", token="test", owner=os.getpid(), memory_mib=1024,
        max_jobs=4, signature="fixture", child=None, expires=None, peak_mib=None, reliable=False, succeeded=False), **changes})


def local_helper(mode, *words, **kwargs):
    values = dict(mode=mode)
    it = iter(words)
    for word in it:
        key = word[2:].replace("-", "_")
        if key in ("reliable", "succeeded"):
            values[key] = True
        else:
            value = next(it)
            values[key] = int(value) if key in ("owner", "child", "memory_mib", "max_jobs") else float(value) if key in ("peak_mib", "expires") else value
    try:
        return guard.coordinate(options(**values))
    except Exception as exc:
        return dict(status="unknown", reason=type(exc).__name__)


class SchedulerTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.home = Path(self.directory.name)
        env = patch.dict(os.environ, AMO_RESOURCE_HOME=str(self.home))
        env.start()
        self.addCleanup(env.stop)

    def state(self):
        return json.loads((self.home / "running.json").read_text())

    def admit(self, **changes):
        return guard.coordinate(options(**changes))

    def run_options(self, command, **changes):
        return argparse.Namespace(**{**dict(memory_mib=1024, max_jobs=2, wait_seconds=0, command=command), **changes})

    def test_buffer_8_16_32_64_gib(self):
        self.assertEqual([guard.buffer_mib(g * 1024) for g in (8,16,32,64)], [256,327.68,655.36,1024])

    def test_16_gib_3_gib_high_runs_one_after_stability(self):
        sample = {**NORMAL, "total_mib":16384, "available_mib":3072, "pressure":"high", "native_pressure":"high"}
        with patch.object(guard,"snapshot",return_value=sample), patch.object(guard,"shared_time") as clock:
            for now in range(0,10,2):
                clock.return_value = now
                self.assertEqual(self.admit()["status"],"queued")
            clock.return_value = 10
            self.assertEqual(self.admit()["status"],"admitted")
            self.assertEqual(self.admit(token="second")["reason"],"job_limit")

    def test_64_gib_4_gib_normal_1_gib_budget_runs(self):
        with patch.object(guard,"snapshot",return_value={**NORMAL,"available_mib":4096}):
            for token in ("first","second","third"):
                self.assertEqual(self.admit(token=token)["status"],"admitted")
            self.assertEqual(self.admit(token="fourth")["reason"],"resource_budget")

    def test_critical_recovery_then_gradual_parallelism(self):
        with patch.object(guard,"snapshot") as sample, patch.object(guard,"shared_time") as clock:
            sample.return_value = {**NORMAL,"pressure":"critical","native_pressure":"critical"}
            clock.return_value = 0
            self.assertEqual(self.admit()["status"],"queued")
            sample.return_value = NORMAL
            for now in range(2,12,2):
                clock.return_value = now
                self.assertEqual(self.admit()["status"],"queued")
            clock.return_value = 12
            self.assertEqual(self.admit()["status"],"admitted")
            self.assertEqual(self.admit(token="second")["status"],"queued")
            self.admit(mode="_release",succeeded=True)
            self.assertEqual(self.admit(token="second")["status"],"admitted")
            self.assertEqual(self.admit(token="third")["status"],"admitted")

    def test_jitter_missing_samples_and_long_gap_reset_stability(self):
        health = {}
        for now, pressure in ((0,"critical"),(2,"normal"),(4,"normal"),(6,"high"),(8,"normal"),(10,"normal")):
            self.assertFalse(guard.health_update(health,{**NORMAL,"pressure":pressure},now))
        self.assertFalse(guard.health_update(health,dict(status="unknown"),12))
        for now in range(14,24,2):
            self.assertFalse(guard.health_update(health,NORMAL,now))
        self.assertTrue(guard.health_update(health,NORMAL,24))
        self.assertFalse(guard.health_update(health,NORMAL,40))

    def test_missing_native_signal_cannot_clear_known_native_critical(self):
        health = {}
        guard.health_update(health,{**NORMAL,"pressure":"critical","native_pressure":"critical"},0)
        for now in range(2,30,2):
            self.assertFalse(guard.health_update(health,{**NORMAL,"native_pressure":None,"degraded":True},now))

    def test_fifo_prevents_overtaking(self):
        with patch.object(guard,"snapshot",return_value={**NORMAL,"available_mib":4096}):
            self.assertEqual(self.admit(memory_mib=4000)["status"],"queued")
            self.assertEqual(self.admit(token="small",memory_mib=100)["reason"],"fifo")
            self.admit(mode="_release")
            self.assertEqual(self.admit(token="small",memory_mib=100)["status"],"admitted")

    def test_unknown_is_serial_then_learned_budget_can_overlap(self):
        with patch.object(guard,"snapshot",return_value=NORMAL):
            self.assertEqual(self.admit(memory_mib=None)["status"],"admitted")
            self.assertEqual(self.admit(token="second")["reason"],"unknown_task_budget")
            self.admit(mode="_release",peak_mib=400,reliable=True,succeeded=True)
            self.assertEqual(self.state()["history"]["fixture"]["memory_mib"],628)
            self.assertEqual(self.admit(token="second")["status"],"admitted")
            self.assertEqual(self.admit(token="third",memory_mib=None)["memory_mib"],628)

    def test_incomplete_or_failed_sample_invalidates_history(self):
        with patch.object(guard,"snapshot",return_value=NORMAL):
            self.admit()
            self.admit(mode="_release",peak_mib=1000,reliable=True,succeeded=True)
            self.admit(memory_mib=None)
            self.admit(mode="_release",peak_mib=1)
            self.assertEqual(self.state()["history"],{})

    def test_signature_tracks_command_config_entry_tool_and_environment(self):
        previous = Path.cwd()
        os.chdir(self.home)
        self.addCleanup(os.chdir,previous)
        (self.home/"package.json").write_text('{"test":"one"}')
        (self.home/"script.py").write_text("one")
        command = [sys.executable,"script.py","credential-secret"]
        initial = guard.command_signature(command)
        self.assertEqual(initial,guard.command_signature(command))
        (self.home/"package.json").write_text('{"test":"two"}')
        changed = guard.command_signature(command)
        self.assertNotEqual(initial,changed)
        (self.home/"script.py").write_text("two")
        entry = guard.command_signature(command)
        self.assertNotEqual(changed,entry)
        with patch.dict(os.environ,NODE_OPTIONS="--trace-warnings"):
            self.assertNotEqual(entry,guard.command_signature(command))
        self.assertNotEqual(entry,guard.command_signature(command+["--workers=3"]))
        self.assertNotEqual(entry,guard.command_signature(["another-tool"]))
        self.assertNotIn("credential",initial)

    def test_history_is_bounded_and_private(self):
        state = dict(jobs=[],queue=[],health={},history={str(i):dict(memory_mib=128,updated=i) for i in range(140)})
        (self.home/"running.json").write_text(json.dumps(state))
        self.admit(mode="_release")
        self.assertEqual(len(self.state()["history"]),guard.MAX_HISTORY)
        if os.name == "posix":
            self.assertEqual((self.home/"running.json").stat().st_mode&0o777,0o600)

    def test_queued_configuration_change_invalidates_learned_estimate(self):
        state = dict(jobs=[],queue=[],health={},history={"old":dict(memory_mib=512,updated=0)})
        (self.home/"running.json").write_text(json.dumps(state))
        with patch.object(guard,"snapshot",return_value={**NORMAL,"pressure":"critical"}):
            self.assertEqual(self.admit(memory_mib=None,signature="old")["memory_mib"],512)
            self.assertIsNone(self.admit(memory_mib=None,signature="new")["memory_mib"])

    def test_lost_admission_reply_cannot_start_after_deadline(self):
        with patch.object(guard,"snapshot",return_value=NORMAL):
            self.assertEqual(self.admit()["status"],"admitted")
            self.assertEqual(self.admit(expires=guard.shared_time()-1)["status"],"expired")
        self.assertEqual(self.state()["jobs"],[])

    def test_partial_probe_keeps_native_critical_when_memory_read_fails(self):
        with patch("psutil.virtual_memory",side_effect=OSError()), patch.object(guard,"native_pressure",return_value="critical"):
            sample = guard.snapshot()
        self.assertEqual(sample["status"],"unknown")
        self.assertEqual(sample["pressure"],"critical")

    def test_long_inline_argv_is_not_required_to_be_a_file(self):
        self.assertEqual(len(guard.command_signature([sys.executable,"-c","#"+"x"*8000])),64)

    def test_reused_owner_pruned_from_queue_and_jobs(self):
        dead = dict(token="dead",pid=os.getpid(),created=0,memory_mib=None,max_jobs=1)
        (self.home/"running.json").write_text(json.dumps(dict(jobs=[dead],queue=[dead],health={},history={})))
        with patch.object(guard,"snapshot",return_value=NORMAL):
            self.assertEqual(self.admit()["status"],"admitted")
        self.assertEqual(self.state()["queue"],[])
        self.assertEqual(len(self.state()["jobs"]),1)

    def test_degraded_baseline_and_existing_cap_remain_serial(self):
        for sample,cap in (({**NORMAL,"native_pressure":None,"degraded":True},4),(NORMAL,1)):
            with patch.object(guard,"snapshot",return_value=sample):
                self.assertEqual(self.admit(max_jobs=cap)["status"],"admitted")
                self.assertEqual(self.admit(token="second")["reason"],"job_limit")
                self.admit(mode="_release")
                self.admit(token="second",mode="_release")

    def test_reservation_subtracts_only_unused_budget_and_is_kept_on_error(self):
        with patch.object(guard,"snapshot",return_value={**NORMAL,"available_mib":3000}):
            self.admit(memory_mib=1500)
            self.admit(mode="_started",child=os.getpid())
            with patch.object(guard,"tree_rss",side_effect=OSError()):
                self.assertEqual(self.admit(token="second",memory_mib=1000)["reason"],"resource_budget")
            with patch.object(guard,"tree_rss",return_value=1000):
                self.assertEqual(self.admit(token="second",memory_mib=1000)["status"],"admitted")

    def test_automatic_critical_recovery_executes_only_once(self):
        marker = self.home/"once"
        command = [sys.executable,"-c","from pathlib import Path; import sys; p=Path(sys.argv[1]); p.write_text(p.read_text()+'x' if p.exists() else 'x')",str(marker)]
        origin = time.monotonic()
        def sample():
            pressure = "critical" if time.monotonic()-origin < .04 else "high"
            return {**NORMAL,"pressure":pressure,"native_pressure":pressure}
        with patch.object(guard,"snapshot",side_effect=sample), patch.object(guard,"helper",side_effect=local_helper), patch.object(guard,"POLL_SECONDS",.02), patch.object(guard,"STABLE_SECONDS",.06), patch.object(guard,"emit") as events:
            self.assertEqual(guard.run(self.run_options(command,wait_seconds=1)),0)
        self.assertEqual(marker.read_text(),"x")
        statuses = [call.args[0]["status"] for call in events.call_args_list]
        self.assertIn("queued",statuses)
        self.assertEqual(statuses.count("admitted"),1)
        self.assertEqual(statuses.count("completed"),1)
        self.assertEqual(self.state()["jobs"],[])

    def test_wait_expiry_and_atomic_expiry_never_execute(self):
        with patch.object(guard,"snapshot",return_value={**NORMAL,"pressure":"critical"}), patch.object(guard,"helper",side_effect=local_helper), patch.object(guard.subprocess,"Popen") as popen, patch.object(guard,"emit") as events:
            self.assertEqual(guard.run(self.run_options(["unused"],wait_seconds=.03)),75)
        popen.assert_not_called()
        self.assertEqual(events.call_args.args[0]["status"],"resource_exhausted")
        self.assertFalse(events.call_args.args[0]["executed"])
        self.assertEqual(self.state()["queue"],[])
        with patch.object(guard,"snapshot",return_value=NORMAL):
            self.assertEqual(self.admit(expires=guard.shared_time()-1)["status"],"expired")

    def test_command_failure_and_75_are_completed_and_never_retried(self):
        for code in (7,75):
            marker = self.home/str(code)
            command = [sys.executable,"-c","from pathlib import Path; import sys; p=Path(sys.argv[1]); p.write_text(p.read_text()+'x' if p.exists() else 'x'); sys.exit(int(sys.argv[2]))",str(marker),str(code)]
            with patch.object(guard,"snapshot",return_value=NORMAL), patch.object(guard,"helper",side_effect=local_helper), patch.object(guard,"emit") as events:
                self.assertEqual(guard.run(self.run_options(command)),code)
            self.assertEqual(marker.read_text(),"x")
            self.assertEqual(events.call_args.args[0]["status"],"completed")
            self.assertEqual(events.call_args.args[0]["exit_code"],code)
            self.assertFalse(events.call_args.args[0]["budget_learned"])

    def test_argv_env_worker_and_heap_options_pass_through(self):
        marker = self.home/"original.json"
        command = [sys.executable,"-c","import sys,os,json; from pathlib import Path; Path(sys.argv[1]).write_text(json.dumps([sys.argv[2:],dict(os.environ)]))",str(marker),"a b","--workers=7","--max-old-space-size=2048","$literal"]
        with patch.dict(os.environ,NODE_OPTIONS="--trace-warnings",FIXTURE_SECRET="do-not-store"), patch.object(guard,"snapshot",return_value=NORMAL), patch.object(guard,"helper",side_effect=local_helper):
            expected = dict(os.environ)
            self.assertEqual(guard.run(self.run_options(command)),0)
        arguments,environment = json.loads(marker.read_text())
        self.assertEqual(arguments,command[4:])
        self.assertEqual(environment,expected)
        self.assertNotIn("do-not-store",(self.home/"running.json").read_text())
        self.assertNotIn("max-old-space",(self.home/"running.json").read_text())

    def test_real_tree_sampling_learns_budget(self):
        command = [sys.executable,"-c","import subprocess,sys,time; subprocess.run([sys.executable,'-c','import time; x=bytearray(4*1024*1024); time.sleep(.5)']); time.sleep(.1)"]
        with patch.object(guard,"snapshot",return_value=NORMAL), patch.object(guard,"helper",side_effect=local_helper), patch.object(guard,"emit") as events:
            self.assertEqual(guard.run(self.run_options(command)),0)
        self.assertTrue(events.call_args.args[0]["budget_learned"])
        self.assertGreater(events.call_args.args[0]["peak_mib"],4)
        self.assertEqual(len(self.state()["history"]),1)

    def test_coordination_failures_are_bounded_and_do_not_execute(self):
        with patch.object(guard,"helper",return_value=dict(status="unknown",reason="Timeout")) as helper, patch.object(guard.subprocess,"Popen") as popen, patch.object(guard,"emit") as events:
            self.assertEqual(guard.run(self.run_options(["unused"],wait_seconds=600)),75)
        popen.assert_not_called()
        self.assertEqual(sum(call.args[0]=="_admit" for call in helper.call_args_list),3)
        self.assertEqual(events.call_args.args[0]["status"],"resource_error")

    def test_lock_failure_and_corrupt_state_do_not_overwrite_known_critical(self):
        from filelock import FileLock
        with patch.object(guard,"snapshot",return_value={**NORMAL,"pressure":"critical","native_pressure":"critical"}):
            self.admit()
        path = self.home/"running.json"
        before = path.read_text()
        with FileLock(str(path)+".lock"):
            self.assertEqual(guard.helper("_admit","--token","test","--owner",str(os.getpid()))["status"],"unknown")
        self.assertEqual(path.read_text(),before)
        path.write_text("broken")
        self.assertEqual(guard.helper("_admit","--token","test","--owner",str(os.getpid()))["status"],"unknown")
        self.assertEqual(path.read_text(),"broken")

    def test_cross_process_atomic_admission(self):
        for cap,memory,expected in ((1,1024,["admitted","queued"]),(2,1024,["admitted","admitted"]),(4,None,["admitted","queued"])):
            workers = [subprocess.Popen([sys.executable,__file__,"lease_worker",str(i),json.dumps(memory),str(cap)],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True) for i in range(2)]
            try:
                results = []
                for worker in workers:
                    output,error = worker.communicate(timeout=5)
                    self.assertEqual(worker.returncode,0,error)
                    results.append(json.loads(output)["status"])
                self.assertEqual(sorted(results),expected)
            finally:
                for worker in workers:
                    if worker.poll() is None:
                        worker.kill()
                        worker.wait()

    def test_stability_clock_is_shared_between_helper_processes(self):
        for expected in ("queued","admitted"):
            result = subprocess.run([sys.executable,__file__,"clock_worker"],capture_output=True,text=True,timeout=3)
            self.assertEqual(result.returncode,0,result.stderr)
            self.assertEqual(json.loads(result.stdout)["status"],expected)
            time.sleep(.12)

    @unittest.skipUnless(os.name=="posix","POSIX cancellation")
    def test_queue_cancellation_withdraws_without_execution(self):
        marker = self.home/"unexpected"
        worker = subprocess.Popen([sys.executable,__file__,"queue_worker",str(marker)],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
        try:
            deadline = time.monotonic()+3
            while not (self.home/"running.json").exists() and time.monotonic()<deadline:
                time.sleep(.01)
            self.assertTrue(self.state()["queue"])
            worker.send_signal(signal.SIGTERM)
            output,error = worker.communicate(timeout=4)
            self.assertEqual(worker.returncode,143,error)
            self.assertFalse(marker.exists())
            self.assertEqual(self.state()["queue"],[])
            self.assertIn('"status": "cancelled"',error)
        finally:
            if worker.poll() is None:
                worker.kill()
                worker.wait()

    @unittest.skipUnless(os.name=="posix","POSIX cancellation")
    def test_running_cancellation_kills_owned_detached_tree(self):
        import psutil
        marker = self.home/"pids"
        grandchild = "import signal,time,os,json; from pathlib import Path; signal.signal(signal.SIGTERM,signal.SIG_IGN); Path("+repr(str(marker))+").write_text(json.dumps([os.getppid(),os.getpid()])); time.sleep(60)"
        parent = "import subprocess,sys,time; subprocess.Popen([sys.executable,'-c',"+repr(grandchild)+"],start_new_session=True); time.sleep(60)"
        worker = subprocess.Popen([sys.executable,__file__,"run_worker",parent],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
        owned = []
        try:
            deadline = time.monotonic()+3
            while not marker.exists() and time.monotonic()<deadline:
                time.sleep(.01)
            self.assertTrue(marker.exists())
            owned = [psutil.Process(pid) for pid in json.loads(marker.read_text())]
            worker.send_signal(signal.SIGTERM)
            output,error = worker.communicate(timeout=5)
            self.assertEqual(worker.returncode,143,error)
            self.assertFalse(any(p.is_running() and p.status()!=psutil.STATUS_ZOMBIE for p in owned))
            self.assertEqual(self.state()["jobs"],[])
        finally:
            for process in owned:
                if process.is_running() and process.status()!=psutil.STATUS_ZOMBIE:
                    process.kill()
            if worker.poll() is None:
                worker.kill()
                worker.wait()


if __name__=="__main__":
    if len(sys.argv)>1 and sys.argv[1]=="clock_worker":
        guard.STABLE_SECONDS = .08
        guard.snapshot = lambda: {**NORMAL,"pressure":"high","native_pressure":"high"}
        print(json.dumps(guard.coordinate(options(owner=os.getppid()))),flush=True)
    elif len(sys.argv)>1 and sys.argv[1]=="lease_worker":
        guard.snapshot = lambda: dict(NORMAL)
        opt = options(token=sys.argv[2],memory_mib=json.loads(sys.argv[3]),max_jobs=int(sys.argv[4]))
        print(json.dumps(guard.coordinate(opt)),flush=True)
        time.sleep(.5)
        opt.mode = "_release"
        guard.coordinate(opt)
    elif len(sys.argv)>1 and sys.argv[1] in ("run_worker","queue_worker"):
        guard.helper = local_helper
        guard.snapshot = lambda: {**NORMAL,"pressure":"critical"} if sys.argv[1]=="queue_worker" else dict(NORMAL)
        command = [sys.executable,"-c","from pathlib import Path; Path("+repr(sys.argv[2])+").touch()"] if sys.argv[1]=="queue_worker" else [sys.executable,"-c",sys.argv[2]]
        raise SystemExit(guard.run(argparse.Namespace(memory_mib=1024,max_jobs=2,wait_seconds=600,command=command)))
    else:
        unittest.main()
