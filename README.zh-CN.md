# amo-skill

[English](./README.md) | 中文

面向工程实践的 amo 技能集，按需支持方案推敲、界面预览、实施验证、代码审查、交付收尾与内容表达。

## Skills

| Skill | 职责 |
| :--- | :--- |
| [`amo-design`](skills/amo-design/docs/SKILL.zh-CN.md) | 编码前功能与行为设计、异常根因诊断、结构与职责重构、方案复核压测、实施细节拆解及外部实现调研 |
| [`amo-preview`](skills/amo-preview/docs/SKILL.zh-CN.md) | 默认复用已检查产品的外观，制作渲染效果图、纯净或带标注的交互 HTML，或两者结合的界面方案预览 |
| [`amo-workbench`](skills/amo-workbench/docs/SKILL.zh-CN.md) | 按用户选择探索小程序与 H5 设计、接续决定、复审状态、管理本地原型版本和定稿交接 |
| [`amo-implement`](skills/amo-implement/docs/SKILL.zh-CN.md) | 按明确范围实施并验证，兼顾代码效率、精炼度、可读性与可维护性 |
| [`amo-review`](skills/amo-review/docs/SKILL.zh-CN.md) | 纯只读的按风险静态功能正确性审查与审查意见核验 |
| [`amo-deliver`](skills/amo-deliver/docs/SKILL.zh-CN.md) | 协调轻量或分阶段交付、按风险安排独立审查、修复定向复核与收尾交接 |
| [`amo-draft`](skills/amo-draft/docs/SKILL.zh-CN.md) | 编写聚焦目标、剥离会话过程噪音的文档与文案 |

## 使用链路

```text
提出需求
  ├─ 边界已明确 / 局部小改 ──────────────────────► amo-implement
  └─ 需查根因、讨论方案或复核取舍 ───────────────► amo-design（按需配合 amo-preview）
                                                       ↓（确认方案）
                                                  amo-implement（编码 + 针对性验证）
                                                       ↓
                                                  amo-deliver（按风险调用 amo-review + 收尾交接）
```

这条主线由 Agent 按需选择技能，不要求用户逐个调用；简单任务自动合并阶段，日常追问与局部调整直接作答，结构化摘要仅用于完整方案、独立审查和最终分支收尾。

交付中由 `amo-deliver` 按实际风险决定审查深度：纯展示改动复用实施自检与页面验证；已审分支后续 `<30` 行的有界低风险微调由主执行会话定向核验闭环；分支首次交付收尾，或涉及持久化写入、结构迁移、并发、权限、资金及共享契约的改动，委派一个独立只读会话执行 `amo-review`。commit、push、合并与部署分别遵守明确授权。

用户／项目启用 [Orca 工作区协调](skills/amo-deliver/docs/SKILL.zh-CN.md#orca-工作区协调按需启用) 后，长期主工作区负责讨论与派发，工单工作树执行会话实施、验证并回传结果。后续修改复用原执行任务，清理前检查结果已接收及恢复记录已保存。其他环境保持上述路径，不强制依赖 Orca。

工作台默认关闭。用户明确指定后，仅在该设计任务内延续。普通效果图、独立 HTML、同项目新任务沿用轻量流程。按已确认版本实施时直接读取对应文件。

路由规则见 [RESOLVER](skills/RESOLVER.zh-CN.md)。

## 许可证

[MIT](./LICENSE)

## 参考

- [PStack](https://github.com/cursor/plugins/tree/main/pstack)
- [vercel-labs/agent-skills](https://github.com/vercel-labs/agent-skills)
- [tw93/Waza](https://github.com/tw93/Waza)
- [antislop-code](https://github.com/miqdadbadjuber/anti-slop/blob/main/skills/antislop-code/SKILL.md)
- [Claude 提示词最佳实践：过度积极与过度设计](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices#overeagerness)
- [Ponytail Review](https://github.com/DietrichGebert/ponytail/blob/main/skills/ponytail-review/SKILL.md)
- [Open Code Review Delegate](https://github.com/alibaba/open-code-review/blob/main/skills/open-code-review-delegate/SKILL.md)
