# 工作台操作

命令接在 `node scripts/launcher.mjs` 后。任务目录 D 存放 src/、current.html、pages.json 与 DESIGN.md。一次一台设备写入，切换前核实同步。有冲突时保留双方成果，核对差异再继续。每次写入使用修改前同一次 flow 的 revision 与 flowRevision，写后重新读取。不要用刷新后的令牌强行覆盖。

## 登记与发布

```sh
register --id <id> --title "<标题>" --project <项目> --platform weapp --dir "$D" --html "$D/current.html" --design DESIGN.md --pages-file "$D/pages.json"
publish-version --task <id> --expect "$REV" --html "$D/current.html" --pages-file "$D/pages.json" --summary "<变化>"
```

- 只登记首份主稿。平台可选 weapp、h5、web。使用内嵌资源的单文件 HTML，按哈希切页。清单示例 `[{"id":"home","label":"首页","hash":"#home","navStyle":"custom"}]`。异步挂载前设 window.previewReady 为 false，完成后改为 true。
- 移动端用 data-amo-page 标记页面，data-amo-custom-header 标记自定义顶栏，海报叠加时加 is-overlay 类。小程序系统栏和胶囊由工作台绘制。底栏、吸底操作、内层滚动和自绘操作分别用 data-amo-tabbar、data-amo-sticky-footer、data-amo-scroll、data-amo-action。
- 有 Orca 轮次用该轮发布指令，按需补 --pages-file，仅对已解决标注加 --resolve <id1,id2>。发布后核对结果版本和关键交互。

## 决定与交接

```sh
record --task <id> --expect "$REV" --expect-flow "$N" --kind preference --mode explore --version v2 --target weapp/home/访客 --choice "采用 A" --evidence explorations/r1/a.html --next "等待应用"
```

- --target 格式为端/画板ID/状态。模式见[设计流程](design-workflow.md)。偏好 preference 和复审 review 须传任务内相对证据路径。阶段 checkpoint 和复审可省略范围。按需加 --stage、--reason，替换同类同范围决定用 --supersedes <id>。记录避免设备信息、凭证和隐私。
- 应用后用 applied，--version 指向结果版，另传 --from 原版和 --hash 结果 HTML 的 SHA-256。发布中断先核对结果，已经发布只补记。多范围用 --input <事件.json> 代替 --kind 及后续参数，含 mode、kind、stage、id、versionId、choice、nextAction 和 targets 数组，每项含 surface、pageId、state。应用时加 baseVersionId、sourceHash。
- 局部确认用 page-confirmed 加 --interactions，按可独立变更的范围分别记录。将返回的 handoff 写入任务笔记供实施读取。未明确确认的范围保留为草稿。
- 仅整版明确确认才用 `confirm --task <id> --version <vN> --expect "$REV"`。核验 confirmed/<vN>/ 的 HTML、confirmed.json、summary.md 和适用的规范快照。源码仅保留相对引用。
