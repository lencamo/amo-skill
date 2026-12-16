# 工作台操作约定

在本 Skill 目录执行以下命令。启动器首次读取时校验运行包，随后调用本机 Node。参数值包含空格时加引号。只打开可信原型，HTML 会在工作台同源 iframe 中执行。

## 任务记录示例

以下示例假设任务记录与 workbench.json 同目录。延续时核对当前需求、任务 ID 和目录。跨机只传相对位置，在本机重新解析路径和端口。记录已确认的范围，更新草稿时保留其他页面的确认依据。

```text
amo-workbench: demo-home | .
首页已确认 · weapp · home · #home · 默认态 · v2 · versions/v2/index.html
点击课程卡片进入详情，详情页设计待确认。
```

查看旧版本或比较版本时，open 打开任务后在版本记录中选中目标版本并核对，不把默认显示的版本当成指定版本。已启用的任务若缺少运行包，保留本轮源码和待发布 HTML，恢复后先核对原基线再发布。

## 打开与接续

```sh
node scripts/launcher.mjs verify
node scripts/launcher.mjs list
node scripts/launcher.mjs open --task <id>
node scripts/launcher.mjs inspect --task <id> [--version <vN>]
```

- 以 open 返回的回环地址为准。需要对比时在工作台打开「版本对比」，选择两个明确版本并核对页面。查看历史标注用 inspect 的 --version 参数。
- 本机配置在 ~/.amo-workbench/config.json，可设 {"port":4310,"roots":["~/Desktop/yyyg/yyyg-dev-docs/coco_yyyg/scratch"]}。默认扫描 ~/Desktop/yyyg/yyyg-dev-docs 下各项目的 scratch。临时指定 --root 或 AMO_WORKBENCH_ROOT，可用 --port 或 AMO_WORKBENCH_PORT 改端口。AMO_WORKBENCH_HOME 可隔离本机状态，设置后须显式配置扫描目录。
- 扫描只建立本机索引，重名、缺文件或损坏时查看警告。端口冲突时选空闲端口，保留已有服务。不要将本机注册表、日志、进程记录、工具路径或会话绑定放入同步目录。
- 同一任务一次由一台设备编辑。切换设备前确认文件同步完成，核对当前版本和标注。离线并发无法通过版本校验完全消除。遇到 sync-conflict 文件先保留双方副本并确认整合结果。

## 原型与版本

令 D 为该项目独立的任务目录。保留 src/、current.html、DESIGN.md 和 pages.json。单文件 HTML 内嵌资源，避免依赖某台机器的绝对地址。登记只创建第一个版本，后续使用发布命令。

```sh
node scripts/launcher.mjs register --id <id> --title "<标题>" --project <项目> --platform weapp --dir "$D" --html "$D/current.html" --design DESIGN.md --pages-file "$D/pages.json"
node scripts/launcher.mjs open --task <id>
node scripts/launcher.mjs inspect --task <id>
node scripts/launcher.mjs publish-version --task <id> --expect <修改前的revision> --html "$D/current.html" --pages-file "$D/pages.json" --summary "<本轮变化>"
```

- 平台为 weapp、h5 或 web。页面清单示例为 `[{"id":"home","label":"首页","hash":"#home","navStyle":"custom"},{"id":"detail","label":"详情","hash":"#detail","navStyle":"default","navTitle":"详情"}]`。可设 group、scenes、navBgColor、navTextStyle。页面通过地址哈希切换。
- 在移动原型上用 data-amo-page 标识页面容器，data-amo-custom-header 标识自定义顶栏，叠在海报上时加 is-overlay 类。底部标签栏用 data-amo-tabbar，吸底操作区用 data-amo-sticky-footer。状态栏、胶囊和原生导航由工作台绘制。异步挂载时先设置 window.previewReady = false，就绪后改为 true。
- 只在本轮确实解决了对应标注时追加 --resolve <id1,id2>。指定讨论轮次可加 --round <轮次ID>。发布后核对新增版本、首屏和关键交互，按需对比历史版本。发布只新增本地设计版本。

## 定稿

先核对指定版本与用户确认范围、未解决标注和当前 DESIGN.md。只有整版确认才运行以下命令。

```sh
node scripts/launcher.mjs confirm --task <id> --version <vN> --expect <核对时的revision> --note "<确认说明>"
```

检查 confirmed/<vN>/ 下的 index.html、summary.md、confirmed.json 和可选 DESIGN.md。确认包引用 ../../src，未冻结源码本身。保留对应版本的原型和项目记录。重复定稿会拒绝覆盖。
