#!/usr/bin/env python3
"""重任务的可降级资源检查；只协调通过本入口启动的同机、同用户任务。"""
from __future__ import annotations

import argparse
import ctypes
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import time
import uuid

MIB = 1024 ** 2
ROOT = Path(__file__).resolve().parent
DEFERRED = 75
PROBE_TIMEOUT = 3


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
    mem = psutil.virtual_memory()
    total, available = mem.total, mem.available
    if sys.platform == "linux":
        total, available = linux_memory(total, available)
    if total <= 0 or not 0 <= available <= total:
        raise ValueError("invalid memory sample")
    native = None
    try:
        native = native_pressure()
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    ratio = available / total
    pressure = "critical" if available < max(256 * MIB, total * .02) else "high" if available < max(1024 * MIB, total * .08) else "normal"
    levels = {None: -1, "normal": 0, "high": 1, "critical": 2}
    if levels[native] > levels[pressure]:
        pressure = native
    return dict(status="ok", pressure=pressure, native_pressure=native, total_mib=total // MIB,
                available_mib=available // MIB, available_ratio=round(ratio, 4), cpus=psutil.cpu_count() or 1)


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


def coordinate(args: argparse.Namespace) -> dict:
    import psutil
    from filelock import FileLock
    state = tool_dir() / "running.json"
    state.parent.mkdir(parents=True, exist_ok=True)
    # 检查与占位在同一把本地锁内完成；PID 重用通过进程创建时间区分。
    with FileLock(str(state) + ".lock", timeout=.2):
        leases = json.loads(state.read_text()) if state.exists() else []
        active = []
        for lease in leases:
            try:
                owner = psutil.Process(lease["pid"])
                if owner.create_time() == lease["created"] and owner.status() != psutil.STATUS_ZOMBIE:
                    active.append(lease)
            except psutil.NoSuchProcess:
                pass
        if args.mode == "_release":
            active = [lease for lease in active if lease["token"] != args.token]
            result = dict(status="released")
        else:
            sample = snapshot()
            if sample["pressure"] != "normal":
                return dict(status="deferred", reason="memory_pressure", **sample_without_status(sample))
            if active and (args.memory_mib is None or any(lease["memory_mib"] is None for lease in active)):
                return dict(status="deferred", reason="unknown_task_budget", active_jobs=len(active))
            own_cap = args.max_jobs or max(1, sample["cpus"] // 2)
            max_jobs = min([own_cap] + [lease["max_jobs"] for lease in active])
            # RSS 为估算值；仅扣除已占位但尚未实际使用的预算，避免重复扣除整份预算。
            pending = 0
            for lease in active:
                owner = psutil.Process(lease["pid"])
                rss = sum(p.memory_info().rss for p in owner.children(recursive=True) if p.is_running())
                pending += max(0, lease["memory_mib"] - rss / MIB)
            reserve = max(1024, sample["total_mib"] * .1)
            if len(active) >= max_jobs or sample["available_mib"] - reserve - pending < (args.memory_mib or 0):
                return dict(status="deferred", reason="resource_budget", active_jobs=len(active), **sample_without_status(sample))
            active.append(dict(token=args.token, pid=args.owner, created=psutil.Process(args.owner).create_time(), memory_mib=args.memory_mib, max_jobs=own_cap))
            result = dict(status="admitted", active_jobs=len(active), **sample_without_status(sample))
        temp = state.with_suffix(f".{args.token}.tmp")
        try:
            temp.write_text(json.dumps(active))
            os.replace(temp, state)
        finally:
            temp.unlink(missing_ok=True)
        return result


def sample_without_status(sample: dict) -> dict:
    return {key: value for key, value in sample.items() if key != "status"}


def terminate_owned(child: subprocess.Popen) -> None:
    """取消只作用于本次命令；不清理其他终端、开发服务或用户应用。"""
    if os.name == "posix":
        try:
            os.killpg(child.pid, signal.SIGTERM)
            child.wait(timeout=3)
        except subprocess.TimeoutExpired:
            pass
        except ProcessLookupError:
            pass
        # 主进程先退出时，其忽略 SIGTERM 的子进程仍可能留在原进程组。
        try:
            os.killpg(child.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    else:
        subprocess.run(["taskkill", "/PID", str(child.pid), "/T", "/F"], capture_output=True, timeout=3)
    child.wait()


def run(args: argparse.Namespace) -> int:
    token = uuid.uuid4().hex
    admission_args = ["--token", token, "--owner", str(os.getpid())]
    if args.memory_mib is not None:
        admission_args += ["--memory-mib", str(args.memory_mib)]
    if args.max_jobs is not None:
        admission_args += ["--max-jobs", str(args.max_jobs)]
    deadline = time.monotonic() + args.wait_seconds
    while True:
        result = helper("_admit", *admission_args)
        if result.get("status") != "deferred" or time.monotonic() >= deadline:
            break
        time.sleep(min(.5, max(0, deadline - time.monotonic())))
        if time.monotonic() >= deadline:
            break
    emit(result, stderr=True)
    if result.get("status") == "deferred":
        return DEFERRED
    # unknown 恢复原有执行方式，绝不把命令失败误认为探测失败后重复执行。
    child = None
    old_handlers = {}
    cancelled = signal.SIGINT
    def on_cancel(signum, frame):
        nonlocal cancelled
        cancelled = signum
        raise KeyboardInterrupt
    try:
        for signum in (signal.SIGINT, signal.SIGTERM):
            old_handlers[signum] = signal.signal(signum, on_cancel)
        child = subprocess.Popen(args.command, start_new_session=os.name == "posix")
        code = child.wait()
        return code if code >= 0 else 128 - code
    except KeyboardInterrupt:
        if child is not None:
            terminate_owned(child)
        return 128 + cancelled
    except OSError as exc:
        print(str(exc), file=sys.stderr)
        return 127 if isinstance(exc, FileNotFoundError) else 126
    finally:
        helper("_release", "--token", token, timeout=1)
        for signum, previous in old_handlers.items():
            signal.signal(signum, previous)


def positive(value: str) -> int:
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError("must be positive")
    return number


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("prepare", "status", "run", "_probe", "_admit", "_release"))
    parser.add_argument("--memory-mib", type=positive, help="estimated peak for the whole command, including workers; not a hard limit")
    parser.add_argument("--max-jobs", type=positive)
    parser.add_argument("--wait-seconds", type=float, default=0)
    parser.add_argument("--token", default="")
    parser.add_argument("--owner", type=int, default=0)
    # REMAINDER 会吞掉选项；先按 -- 切开，命令参数原样传递且不用 shell。
    argv = sys.argv[1:]
    split = argv.index("--") if "--" in argv else len(argv)
    args = parser.parse_args(argv[:split])
    args.command = argv[split + 1:]
    if not 0 <= args.wait_seconds <= 30:
        parser.error("--wait-seconds must be between 0 and 30")
    if args.mode == "run" and not args.command:
        parser.error("run requires -- COMMAND [ARGS...]")
    if args.mode == "run":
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
