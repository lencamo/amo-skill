# 分支重叠扫描

提取自 `ai-dev-collab-workflow` 的开工扫描，配套扫描脚本原样保留在本技能的 `scripts/` 目录。

1. 核对仓库、任务和实际合入目标，按既有授权刷新远端引用，确认分支基线。
2. 在任务工作区运行扫描。下方 `<amo-implement-dir>` 指本技能目录的绝对路径，`origin/main` 替换为实际目标，例如 `origin/master`。

```bash
python3 "<amo-implement-dir>/scripts/scan_active_branches.py" --repo . --days 7 --base origin/main
```

3. 对照拟修改文件与迁移号查看重叠，发现重叠时先核对实际 diff、协调公共修改范围。

扫描只提供预警，不能代替提审前的实际 MR 冲突检查。
