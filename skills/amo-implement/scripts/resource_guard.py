#!/usr/bin/env python3
"""同机同用户重任务的预算准入、排队与自动恢复；原命令只执行一次。"""
from __future__ import annotations

import argparse
import ctypes
import hashlib
import json
import os
import platform
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import time
import uuid

MIB = 1024 ** 2
ROOT = Path(__file__).resolve().parent
DEFERRED = 75
PROBE_TIMEOUT = 3
POLL_SECONDS = 2
STABLE_SECONDS = 10
SAMPLE_SECONDS = .2
MAX_HISTORY = 128
MAX_QUEUE = 256


def tool_dir() -> Path:
    return Path(os.environ.get("AMO_RESOURCE_HOME", Path.home() / ".cache" / "amo" / "resources"))


def env_python() -> Path:
    return tool_dir() / f"py{sys.version_info.major}{sys.version_info.minor}" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def native_pressure() -> str | None:
    """增强信号不可用时返回未知，由跨平台可用内存指标继续提供基础判断。"""
    if sys.platform == "darwin":
        value = subprocess.check_output(["sysctl", "-n", "kern.memorystatus_vm_pressure_level"], timeout=1, stderr=subprocess.DEVNULL).strip()
        return {b"1": "normal", b"2": "high", b"4": "critical"}.get(value)
    if sys.platform == "linux":
        for line in Path("/proc/pressure/memory").read_text().splitlines():
            if line.startswith("full "):
                avg = float(dict(part.split("=") for part in line.split()[1:])["avg10"])
                return "critical" if avg >= 10 else "high" if avg >= 1 else "normal"
    if sys.platform == "win32":
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.CreateMemoryResourceNotification.restype = ctypes.c_void_p
        kernel.QueryMemoryResourceNotification.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_int)]
        kernel.CloseHandle.argtypes = [ctypes.c_void_p]
        handle = kernel.CreateMemoryResourceNotification(0)
        if not handle:
            raise OSError("memory notification unavailable")
        try:
            low = ctypes.c_int()
            if not kernel.QueryMemoryResourceNotification(handle, ctypes.byref(low)):
                raise OSError("memory notification query failed")
            return "high" if low.value else "normal"
        finally:
            kernel.CloseHandle(handle)
    return None


def linux_memory(total: int, available: int, root: Path = Path("/sys/fs/cgroup"), membership: Path = Path("/proc/self/cgroup")) -> tuple[int, int]:
    """检查本进程及父级 cgroup v2 限额，避免使用宿主机容量判断受限任务。"""
    group = next((line[3:] for line in membership.read_text().splitlines() if line.startswith("0::")), None)
    if group is None or not (root / "cgroup.controllers").exists():
        if Path("/.dockerenv").exists():
            raise RuntimeError("container memory limit unavailable")
        return total, available
    current = (root / group.lstrip("/")).resolve()
    root = root.resolve()
    if root != current and root not in current.parents:
        raise RuntimeError("cgroup path outside visible hierarchy")
    while True:
        limit_file = current / "memory.max"
        # 原生宿主机的层级根通常没有 memory.max；容器根缺限额则不能假定无限。
        if current == root and not limit_file.exists() and not Path("/.dockerenv").exists():
            break
        limit = limit_file.read_text().strip()
        if limit != "max":
            ceiling = int(limit)
            total = min(total, ceiling)
            available = min(available, max(0, ceiling - int((current / "memory.current").read_text())))
        if current == root:
            break
        current = current.parent
    return total, available


def snapshot() -> dict:
    import psutil
    native = None
    try:
        native = native_pressure()
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    try:
        mem = psutil.virtual_memory()
        total, available = mem.total, mem.available
        if sys.platform == "linux":
            total, available = linux_memory(total, available)
        if total <= 0 or not 0 <= available <= total:
            raise ValueError("invalid memory sample")
    except (OSError, ValueError, RuntimeError):
        return dict(status="unknown", pressure=native, native_pressure=native, reason="memory_unavailable")
    ratio = available / total
    # 原生压力决定等级；绝对可用量仅兜底接近耗尽，缓冲另用于整条命令预算。
    pressure = "critical" if available < 256 * MIB else native or "normal"
    return dict(status="ok", pressure=pressure, native_pressure=native, total_mib=total // MIB,
                available_mib=available // MIB, available_ratio=round(ratio, 4), cpus=psutil.cpu_count() or 1,
                degraded=native is None)


def probe() -> dict:
    # 首次准备检查两项依赖，避免探测成功却一直缺少协调组件。
    from filelock import FileLock
    if not callable(FileLock):
        raise RuntimeError("filelock unavailable")
    return snapshot()


def emit(value: dict, *, stderr: bool = False) -> None:
    if stderr:
        value = {"event": "amo_resource", **value}
    print(json.dumps(value, ensure_ascii=False), file=sys.stderr if stderr else sys.stdout, flush=True)


def helper(mode: str, *args: str, timeout: float = PROBE_TIMEOUT) -> dict:
    """整个探测/协调子进程受超时限制，依赖加载或系统接口失效不能无限等待。"""
    try:
        python = env_python()
        result = subprocess.run([str(python) if python.exists() else sys.executable, str(Path(__file__).resolve()), mode, *args],
                                capture_output=True, text=True, timeout=timeout, check=True)
        value = json.loads(result.stdout)
        return value if isinstance(value, dict) and "status" in value else dict(status="unknown", reason="invalid_helper_output")
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        return dict(status="unknown", reason=type(exc).__name__)


def prepare() -> dict:
    """首次使用按固定清单准备独立环境，失败不重试、不改业务或全局 Python 环境。"""
    target = env_python()
    deadline = time.monotonic() + 45
    try:
        target.parent.parent.mkdir(parents=True, exist_ok=True)
        if not target.exists():
            subprocess.run([sys.executable, "-m", "venv", str(target.parent.parent)],
                           capture_output=True, check=True, timeout=max(.1, deadline - time.monotonic()))
        subprocess.run([str(target), "-m", "pip", "install", "--disable-pip-version-check", "--no-input",
                        "--only-binary=:all:", "--retries", "0", "--timeout", "5", "-r", str(ROOT / "resource-requirements.txt")],
                       capture_output=True, check=True, timeout=max(.1, deadline - time.monotonic()))
        return dict(status="ready", python=str(target))
    except (OSError, subprocess.SubprocessError) as exc:
        return dict(status="unknown", reason=type(exc).__name__)


def buffer_mib(total: int) -> float:
    return min(1024, max(256, total * .02))


def shared_time() -> float:
    # macOS Python 3.9 的 monotonic 起点属于进程，持久协调需使用系统时钟。
    if hasattr(time, "CLOCK_MONOTONIC"):
        return time.clock_gettime(time.CLOCK_MONOTONIC)
    return time.time()


def command_signature(command: list[str]) -> str:
    """仅落盘摘要；凭证、argv 和环境明文不进入资源历史。"""
    cwd = Path.cwd()
    project = cwd
    for parent in (cwd, *cwd.parents):
        if (parent / ".git").exists():
            project = parent
            break
    identity = project / ".git"
    if identity.is_file():
        git_dir = (project / identity.read_text().strip().split(": ", 1)[1]).resolve()
        common = git_dir / "commondir"
        identity = (git_dir / common.read_text().strip()).resolve() if common.exists() else git_dir
    digest = hashlib.sha256()
    def add(value):
        digest.update(json.dumps(value, sort_keys=True).encode())
    add([platform.node(), platform.system(), platform.machine(), str(identity), str(cwd.relative_to(project)), command])
    add({k: v for k, v in os.environ.items() if k in ("PATH", "NODE_OPTIONS", "PYTHONPATH", "JAVA_TOOL_OPTIONS", "CI")
         or k.endswith(("_FLAGS", "_OPTIONS", "_WORKERS"))})
    # 配置与锁文件、入口脚本及解释器变化会撤销旧估计；大文件只做元数据签名。
    files = set()
    for parent in (cwd, *cwd.parents):
        for pattern in ("*lock*", "package.json", "pyproject.toml", "requirements*.txt", "*config*", "Cargo.toml", "go.mod"):
            files.update(p for p in parent.glob(pattern) if p.is_file())
        if parent == project:
            break
    for arg in command:
        path = Path(arg)
        try:
            if path.is_file():
                files.add(path.resolve())
        except OSError:
            # 任意 argv 可能是内联脚本或长选项，不能当作必须可读的文件。
            pass
    tools = [command[0]]
    if Path(command[0]).name in ("npm", "npx", "pnpm", "yarn"):
        tools.append("node")
    if Path(command[0]).name in ("mvn", "gradle"):
        tools.append("java")
    for name in tools:
        executable = shutil.which(name)
        if executable:
            files.add(Path(executable).resolve())
    for parent in (cwd, *cwd.parents):
        for arg in command:
            if arg and len(arg) <= 255 and not arg.startswith("-") and Path(arg).name == arg:
                executable = parent / "node_modules" / ".bin" / arg
                if executable.is_file():
                    files.add(executable.resolve())
        if parent == project:
            break
    for path in sorted(files):
        stat = path.stat()
        add([str(path.relative_to(project)) if project in path.parents else str(path), stat.st_size, stat.st_mtime_ns])
        if stat.st_size <= MIB:
            digest.update(path.read_bytes())
    return digest.hexdigest()


def alive(lease: dict) -> bool:
    import psutil
    try:
        owner = psutil.Process(lease["pid"])
        return owner.create_time() == lease["created"] and owner.status() != psutil.STATUS_ZOMBIE
    except psutil.NoSuchProcess:
        return False


def tree_rss(pid: int, created: float | None = None) -> float:
    import psutil
    root = psutil.Process(pid)
    if created is not None and root.create_time() != created:
        raise psutil.NoSuchProcess(pid)
    processes = [root, *root.children(recursive=True)]
    rss = 0
    for process in processes:
        try:
            rss += process.memory_info().rss / MIB
        except psutil.NoSuchProcess:
            pass
    return rss


def health_update(health: dict, sample: dict, now: float) -> bool:
    """恢复时要求连续有效采样；长采样缺口与压力抖动重新计时。"""
    pressure = sample.get("pressure")
    valid = sample.get("status") == "ok"
    if pressure == "critical":
        health.update(recovering=True, since=None, level="critical", last=now,
                      native_critical=sample.get("native_pressure") == "critical" or
                      (health.get("native_critical", False) and sample.get("native_pressure") is None))
        return False
    if health.get("native_critical") and sample.get("native_pressure") is None:
        health.update(since=None, last=now)
        return False
    if not valid:
        health.update(since=None, last=now)
        return False
    gap = now - health.get("last", now)
    changed = pressure != health.get("level") or gap > POLL_SECONDS * 2.5 or gap < 0
    if changed or health.get("since") is None:
        health["since"] = now
    health.update(level=pressure, last=now)
    health["native_critical"] = False
    if pressure == "high" or health.get("recovering"):
        return now - health["since"] >= STABLE_SECONDS
    return True


def admission_reason(state: dict, job: dict, sample: dict, now: float) -> str | None:
    stable = health_update(state["health"], sample, now)
    if not stable:
        return "memory_pressure" if sample.get("pressure") == "critical" else "stabilizing" if sample.get("status") == "ok" else "probe_unavailable"
    active = state["jobs"]
    if active and (job["memory_mib"] is None or any(item["memory_mib"] is None for item in active)):
        return "unknown_task_budget"
    cap = min([job["max_jobs"]] + [item["max_jobs"] for item in active])
    if sample.get("degraded") or sample["pressure"] == "high" or state["health"].get("recovering"):
        cap = 1
    if len(active) >= cap:
        return "job_limit"
    pending = 0
    for item in active:
        rss = 0
        if item.get("child"):
            try:
                rss = tree_rss(item["child"], item["child_created"])
            except Exception:
                # 读取失败不回收该任务尚未使用的预算。
                pass
        pending += max(0, (item["memory_mib"] or 0) - rss)
    if sample["available_mib"] - buffer_mib(sample["total_mib"]) - pending < (job["memory_mib"] or 0):
        return "resource_budget"
    return None


def coordinate(args: argparse.Namespace) -> dict:
    import psutil
    from filelock import FileLock
    path = tool_dir() / "running.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    # 锁仅覆盖读改写与准入占位；等待、采样和命令执行均在锁外。
    with FileLock(str(path) + ".lock", timeout=.2):
        state = json.loads(path.read_text()) if path.exists() else dict(jobs=[], queue=[], health={}, history={})
        if isinstance(state, list):
            state = dict(jobs=state, queue=[], health={}, history={})
        for key in ("jobs", "queue"):
            state[key] = [item for item in state[key] if alive(item)]
        jobs, queue = state["jobs"], state["queue"]
        own = next((j for j in jobs + queue if j["token"] == args.token), None)
        if own and (own["pid"] != args.owner or not alive(own)):
            raise RuntimeError("owner mismatch")
        if args.mode == "_release":
            if own in jobs:
                key = own.get("signature")
                if key:
                    if args.reliable and args.peak_mib is not None:
                        previous = state["history"].get(key, {}).get("memory_mib", 0)
                        state["history"][key] = dict(memory_mib=max(previous, int(args.peak_mib * 1.25 + 128)), updated=time.time())
                    else:
                        state["history"].pop(key, None)
                # critical 后第一个成功任务完成才恢复正常并发。
                if args.succeeded and state["health"].get("level") == "normal":
                    state["health"]["recovering"] = False
            state["jobs"] = [j for j in jobs if j["token"] != args.token]
            state["queue"] = [j for j in queue if j["token"] != args.token]
            result = dict(status="released")
        elif args.mode == "_started":
            if own not in jobs:
                raise RuntimeError("missing reservation")
            own.update(child=args.child, child_created=psutil.Process(args.child).create_time())
            result = dict(status="registered")
        elif args.expires is not None and shared_time() >= args.expires:
            state["jobs"] = [j for j in jobs if j["token"] != args.token]
            state["queue"] = [j for j in queue if j["token"] != args.token]
            result = dict(status="expired", reason="deadline", executed=False)
        elif own in jobs:
            result = dict(status="admitted", memory_mib=own["memory_mib"])
        else:
            sample = snapshot()
            if own is None:
                if len(queue) >= MAX_QUEUE:
                    return dict(status="resource_error", reason="queue_full", executed=False)
                estimate = state["history"].get(args.signature, {}).get("memory_mib")
                own = dict(token=args.token, pid=args.owner, created=psutil.Process(args.owner).create_time(),
                           signature=args.signature, memory_mib=args.memory_mib if args.memory_mib is not None else estimate,
                           max_jobs=args.max_jobs or max(1, sample.get("cpus", 2) // 2))
                queue.append(own)
            elif own.get("signature") != args.signature:
                own.update(signature=args.signature, memory_mib=args.memory_mib if args.memory_mib is not None else
                           state["history"].get(args.signature, {}).get("memory_mib"))
            reason = admission_reason(state, own, sample, shared_time())
            if queue[0]["token"] != args.token:
                reason = "fifo"
            if reason is None:
                queue.remove(own)
                jobs.append(own)
            result = dict(status="queued" if reason else "admitted", reason=reason, memory_mib=own["memory_mib"],
                          active_jobs=len(jobs), position=next((i + 1 for i, j in enumerate(queue) if j is own), 0),
                          **sample_without_status(sample))
        state["history"] = dict(sorted(state["history"].items(), key=lambda pair: pair[1]["updated"])[-MAX_HISTORY:])
        temp = path.with_suffix(f".{uuid.uuid4().hex}.tmp")
        try:
            temp.write_text(json.dumps(state))
            os.chmod(temp, 0o600)
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)
        return result


def sample_without_status(sample: dict) -> dict:
    return {key: value for key, value in sample.items() if key != "status"}


def terminate_owned(child: subprocess.Popen, owned: dict | None = None) -> None:
    """取消只作用于本次命令；不清理其他终端、开发服务或用户应用。"""
    import psutil
    processes = dict(owned or {})
    try:
        root = psutil.Process(child.pid)
        if child.poll() is None:
            processes[root.pid] = root
            for process in root.children(recursive=True):
                processes[process.pid] = process
    except psutil.NoSuchProcess:
        pass
    if os.name == "posix":
        for sig in (signal.SIGTERM, signal.SIGKILL):
            # 仅在本次存活成员仍属于该组时发信号，避免旧组号被复用。
            for process in processes.values():
                try:
                    if process.is_running() and os.getpgid(process.pid) == child.pid:
                        os.killpg(child.pid, sig)
                        break
                except (ProcessLookupError, psutil.NoSuchProcess):
                    pass
            for process in processes.values():
                try:
                    if sig == signal.SIGTERM:
                        process.terminate()
                    else:
                        process.kill()
                except psutil.NoSuchProcess:
                    pass
            if sig == signal.SIGTERM:
                psutil.wait_procs(list(processes.values()), timeout=1)
    else:
        for process in processes.values():
            try:
                process.kill()
            except psutil.NoSuchProcess:
                pass
    child.wait()


def run(args: argparse.Namespace) -> int:
    token = uuid.uuid4().hex
    admission_args = ["--token", token, "--owner", str(os.getpid())]
    if args.memory_mib is not None:
        admission_args += ["--memory-mib", str(args.memory_mib)]
    if args.max_jobs is not None:
        admission_args += ["--max-jobs", str(args.max_jobs)]
    child = None
    old_handlers = {}
    cancelled = 0
    def on_cancel(signum, frame):
        nonlocal cancelled
        cancelled = signum
    peak, samples, reliable = 0., 0, True
    code = None
    release_args = []
    owned = {}
    released = False
    def release():
        for _ in range(3):
            if helper("_release", "--token", token, "--owner", str(os.getpid()), *release_args).get("status") == "released":
                return True
        return False
    try:
        for signum in (signal.SIGINT, signal.SIGTERM):
            old_handlers[signum] = signal.signal(signum, on_cancel)
        admission_args += ["--signature", command_signature(args.command)]
        deadline = time.monotonic() + args.wait_seconds
        if args.wait_seconds:
            admission_args += ["--expires", str(shared_time() + args.wait_seconds)]
        failures, last_event, last_emit = 0, None, 0.
        while not cancelled:
            # 排队期间配置可能变化，不能继续沿用旧配置学得的预算。
            admission_args[admission_args.index("--signature") + 1] = command_signature(args.command)
            result = helper("_admit", *admission_args)
            status = result.get("status")
            if status == "admitted":
                emit({**result, "executed": False}, stderr=True)
                break
            if status not in ("queued", "expired"):
                failures += 1
                if failures >= 3 or status == "resource_error":
                    emit(dict(status="resource_error", reason=result.get("reason", "coordination_unavailable"), executed=False), stderr=True)
                    return DEFERRED
            else:
                failures = 0
            if cancelled:
                break
            now = time.monotonic()
            if now >= deadline or status == "expired":
                emit(dict(status="resource_exhausted", reason=result.get("reason"), executed=False), stderr=True)
                return DEFERRED
            event_key = (status, result.get("reason"))
            if event_key != last_event or now - last_emit >= 30:
                emit({**result, "status": "queued", "executed": False}, stderr=True)
                last_event, last_emit = event_key, now
            # 短片等待使取消及时生效；不占全局锁，也不另起后台任务。
            until = min(deadline, now + (POLL_SECONDS if status == "queued" else .2))
            while not cancelled and time.monotonic() < until:
                time.sleep(max(0, min(.1, until - time.monotonic())))
        if cancelled:
            emit(dict(status="cancelled", executed=False), stderr=True)
            return 128 + cancelled
        child = subprocess.Popen(args.command, start_new_session=os.name == "posix")
        last_sample = time.monotonic()
        import psutil
        try:
            root = psutil.Process(child.pid)
            owned[root.pid] = root
        except psutil.NoSuchProcess:
            reliable = False
        helper("_started", *admission_args, "--child", str(child.pid))
        while True:
            if cancelled:
                terminate_owned(child, owned)
                emit(dict(status="cancelled", executed=True), stderr=True)
                return 128 + cancelled
            rss, living = 0., False
            now = time.monotonic()
            if now - last_sample > max(.5, SAMPLE_SECONDS * 3):
                reliable = False
            last_sample = now
            for process in list(owned.values()):
                try:
                    for descendant in process.children(recursive=True):
                        owned.setdefault(descendant.pid, descendant)
                except psutil.NoSuchProcess:
                    pass
                except psutil.Error:
                    reliable = False
            for pid, process in list(owned.items()):
                try:
                    if process.is_running() and process.status() != psutil.STATUS_ZOMBIE:
                        rss += process.memory_info().rss / MIB
                        living = True
                except psutil.NoSuchProcess:
                    reliable = False
                except psutil.Error:
                    reliable = False
            if living:
                peak = max(peak, rss)
                samples += 1
            code = child.poll()
            if code is not None and not living:
                break
            time.sleep(SAMPLE_SECONDS)
        code = code if code >= 0 else 128 - code
        learned = code == 0 and reliable and samples >= 2
        if code == 0:
            release_args = ["--succeeded"]
        if learned:
            release_args += ["--reliable", "--peak-mib", str(peak)]
        released = release()
        emit(dict(status="completed", executed=True, exit_code=code, peak_mib=round(peak, 1), budget_learned=learned and released), stderr=True)
        return code
    except (KeyboardInterrupt, OSError) as exc:
        if child is not None and child.poll() is None:
            terminate_owned(child, owned)
        if isinstance(exc, KeyboardInterrupt):
            emit(dict(status="cancelled", executed=child is not None), stderr=True)
            return 128 + (cancelled or signal.SIGINT)
        code = 127 if isinstance(exc, FileNotFoundError) else 126
        emit(dict(status="completed" if child else "resource_error", reason=type(exc).__name__, executed=child is not None, exit_code=code), stderr=True)
        return code
    finally:
        if not released:
            release()
        for signum, previous in old_handlers.items():
            signal.signal(signum, previous)


def positive(value: str) -> int:
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError("must be positive")
    return number


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("prepare", "status", "run", "_probe", "_admit", "_started", "_release"))
    parser.add_argument("--memory-mib", type=positive, help="estimated peak for the whole command, including workers; not a hard limit")
    parser.add_argument("--max-jobs", type=positive)
    parser.add_argument("--wait-seconds", type=float, default=600)
    parser.add_argument("--token", default="")
    parser.add_argument("--owner", type=int, default=0)
    parser.add_argument("--signature", default="")
    parser.add_argument("--child", type=int)
    parser.add_argument("--expires", type=float)
    parser.add_argument("--peak-mib", type=float)
    parser.add_argument("--reliable", action="store_true")
    parser.add_argument("--succeeded", action="store_true")
    # REMAINDER 会吞掉选项；先按 -- 切开，命令参数原样传递且不用 shell。
    argv = sys.argv[1:]
    split = argv.index("--") if "--" in argv else len(argv)
    args = parser.parse_args(argv[:split])
    args.command = argv[split + 1:]
    if not 0 <= args.wait_seconds < float("inf"):
        parser.error("--wait-seconds must be finite and nonnegative")
    if args.mode == "run" and not args.command:
        parser.error("run requires -- COMMAND [ARGS...]")
    if args.mode == "run":
        try:
            import psutil
            import filelock
        except ImportError:
            python = env_python()
            if python.exists() and python.absolute() != Path(sys.executable).absolute():
                os.execv(str(python), [str(python), str(Path(__file__).resolve()), *sys.argv[1:]])
            emit(dict(status="resource_error", reason="dependencies_unavailable", executed=False), stderr=True)
            return DEFERRED
        return run(args)
    try:
        if args.mode == "prepare":
            result = prepare()
        elif args.mode == "status":
            result = helper("_probe")
        elif args.mode == "_probe":
            result = probe()
        else:
            result = coordinate(args)
    except Exception as exc:
        result = dict(status="unknown", reason=type(exc).__name__)
    emit(result)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
