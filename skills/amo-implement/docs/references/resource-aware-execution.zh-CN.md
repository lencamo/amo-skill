# 按资源执行

启动占用较多内存的验证命令或增加并行重任务前读取本文。轻量读取、编辑与 Git 检查无需探测；用户/项目已有的执行限制及必需检查仍然有效。

## 首次准备

以技能清单或明确提供的 `amo-implement` 实际安装目录作为 `<implement-dir>`，相对于该目录定位资源；位置或辅助脚本不可用时，沿用既有工作流。在任务实际执行环境中使用 Python 3.9+；不为这项增强功能专门安装 Python 运行时。

```text
python3 <implement-dir>/scripts/resource_guard.py status
```

依赖不可用且已有安装/网络授权允许时，由协调 agent 每个会话尝试一次 `prepare`：

```text
python3 <implement-dir>/scripts/resource_guard.py prepare
```

它根据随附清单，在用户独立虚拟环境中准备 `psutil` 和 `filelock`，总时限 45 秒，不重试、不进行源码构建，不改全局 Python 或业务项目依赖。Windows 使用可用的 Python 启动命令，不假定存在 `python3`。准备失败时，不反复尝试，也不为继续任务而要求用户安装依赖，沿用既有工作流。

## 执行

CLI 测试、类型检查和构建通过 `run` 执行。原命令及参数放在 `--` 后；辅助脚本不调用 shell，也不修改 worker 参数。

```text
python3 <implement-dir>/scripts/resource_guard.py run -- <原命令> <参数>
```

项目配置或已有测量能提供保守的整条命令峰值估算时，传入 `--memory-mib <MiB>`；包含所有 worker 和子进程。这是资源预留，不是硬内存上限。探测有效时，未知开销任务逐个准入；预算已知且互相独立的命令，在内存和基于 CPU 的任务数上限允许时可以重叠执行。`--max-jobs 1` 保留串行要求；测试工具自身的 worker 限制仍通过原命令支持的参数设置。不同进程不代表测试或数据存储相互独立。

准入结果在 stderr 输出一条 JSON 事件，`event` 为 `amo_resource`：

| 状态 | 执行要求 |
| --- | --- |
| `admitted` | 命令执行一次，保留输出与实际退出状态。 |
| `unknown` | 探测/协调不可用，原命令执行一次，不额外限并发；保留用户/项目既有执行规则，不宣称资源充足。 |
| `deferred` | 命令尚未启动；继续独立工作或在已有任务结束后重试，如实报告仍未完成的必需验证。 |

默认不等待。可选 `--wait-seconds` 最多允许等待 30 秒，之后返回 `deferred`；禁止在外部包无限轮询/重试。暂缓时退出码为 75，但原命令本身也可能返回 75，必须结合准入事件区分，不能只看退出码。不能把已执行命令的失败当作探测失败后重复执行。探测子进程的超时为 3 秒；协调不可用时同样回到既有执行策略。

无法通过 CLI 包装的 GUI/浏览器工具，在新增占内存的会话前检查 `status`，由主会话明确协调。这些会话不登记为受管任务。保留无关应用和需要继续运行的开发服务。

## 信号与协调

- `psutil` 提供跨平台可用内存。平台增强信号分别为 macOS 内核压力、Linux 内存 PSI、Windows 低内存通知；缺失增强信号单独标记，不使有效的基础内存数据失效。
- 默认可用内存低于 256 MiB 与总量 2% 中的较大值时判为严重，低于 1 GiB 与 8% 中的较大值时判为偏高。原生压力可以提高等级；Linux `full avg10` 达到 1%/10% 时分别提高到偏高/严重。这些是保守的准入启发式，不代表各系统压力指标等价。
- 非正常压力暂缓新增重任务；正常压力也须核对资源预留、1 GiB 与总量 10% 中较大值的系统余量，以及默认逻辑 CPU 数一半（最少 1）的任务上限。并发命令需要内存预算。
- 本地文件锁使同一用户下协作 worktree/客户端的检查与占位原子完成；进程创建时间用于识别 PID 重用，死亡任务的登记会清理，遵守所有有效任务中最严格的并发上限。子进程 RSS 只估算已有预算中多少已体现在可用内存里；不保证不会 OOM，也不作为全系统调度器。
- 状态与依赖放在 `~/.cache/amo/resources`，独立于项目仓库及技能安装路径。同机参与者须使用相同位置；`AMO_RESOURCE_HOME` 可覆盖它以便隔离验证。该目录不跨机器同步，协调不跨用户、机器或容器。
- 常见 cgroup v2 内存限额会缩小 Linux 基础容量；已识别的 Docker 环境无法读取限额时返回未知。其他容器布局须针对实际环境验证，不能用宿主机容量代替已知任务限额。

通过任务的执行句柄取消。正常取消只终止该命令所属进程组/进程树并释放预留；协调进程被强杀可能留下孤儿子进程，新增任务前须按已有执行运行时核实。辅助脚本失败不能覆盖命令退出状态、省略必需检查或宣称验证成功。

上游资料：[psutil 内存指标](https://psutil.readthedocs.io/stable/#psutil.virtual_memory)、[filelock 超时](https://py-filelock.readthedocs.io/en/stable/how-to.html)、[Apple 内核压力](https://github.com/apple-oss-distributions/xnu/blob/main/doc/vm/memorystatus_notify.md)、[Linux PSI](https://docs.kernel.org/accounting/psi.html)、[Windows 低内存通知](https://learn.microsoft.com/en-us/windows/win32/api/memoryapi/nf-memoryapi-creatememoryresourcenotification)。
