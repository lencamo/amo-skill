# 多页与整套复审

- 从真实入口列出身份、路由、可达状态和恢复路径。区分缺省、无内容、筛选无结果、失败重试、无权限、可选内容未配置。历史画板单列。按路由并排比较状态，按实际动作跨页比较同类组件。
- 核对内容层次、连续阅读、长文与放大字号、图文间距、主次按钮、Tab 和图标对比度。可选内容缺失时收起占位，保留固定结构和恢复操作。

## 量测

在 ego-browser 的专用空白页执行，skillDir 指本技能目录，url 取自 open。使用实际版本和画板 ID。

```js
const { reviewBoards } = await import('file://' + skillDir + '/runtime/server/design-review.mjs')
const report = await reviewBoards(page, { url, versionId: 'v2', pageIds: ['home', 'empty'] })
```

默认量测 320、375、390 px 的首屏与底部。按项目传入 minTarget、spacing（selector、property、expected）、业务路径数组 routes 和组件到画板 ID 数组的映射 components。也可用 `review --task <id> --version <vN>` 只列清单，追加 `--input <报告.json>` 复核数据。

将 reviewBoards 返回值原样保存至 reviews/<轮次>/report.json。记录 review 时用该文件作为 evidence，目标注明对应端和画板。可在 samples 的 issues 中补充 selector、target 和 suggestion 供界面定位。核对 findings、pending 和 missingRoutes。按[画板清单](components.md)复查缺失状态、实例唯一性和应用前后未选范围。采样不证明交互或真机通过，无业务清单不判路由完整。另验实际点击、返回、异常恢复与平台行为。记录问题影响、例外、建议和复测，按[操作约定](workbench-contract.md)关联 review 结论。对用户突出本次变化、待决定和未验证项。
