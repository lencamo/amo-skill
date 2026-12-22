# 微信开发者工具 · macOS

## 打开

1. 先认项目和构建环境。原生用含 `project.config.json` 的工程目录。uni-app 按项目命令编译，开发通常在 `dist/dev/mp-weixin`，构建在 `dist/build/mp-weixin`。核对产物内接口、样例开关和修改时间，同一 AppID 也可能有多个包。
2. 在本技能目录运行 [打开脚本](../scripts/wechat-devtools/open.mjs) `node scripts/wechat-devtools/open.mjs "<目录>"` 只读检查。与目标相符再追加 `--open "<预期AppID>"`。非标准安装可设 `WECHAT_DEVTOOLS_CLI` 绝对路径。已打开则复用，核实窗口、实际路径与页面，不影响其他项目。
3. 端口关闭可从工具界面打开项目。确需 CLI 时按授权临时开启「设置 → 安全 → 服务端口」，结束后恢复并回读。扫码由用户完成。打开或预览不含上传。

## 独立与置顶

- 在 Orca 先按 `orca-computer-use` 读取开发者工具窗口。列表为空也可尝试只读 `get-app-state`，核对窗口标题、Webview 路径与截图。目标不清时停止操作。
- 已独立就复用。仍内嵌时找模拟器面板的分离窗口控件（通常在右上角），核对提示后操作。刷新窗口列表，重新定位只含模拟器的窗口，别沿用主窗口 ID。
- 要求置顶时看独立窗顶部图钉。本机红色且窗口层级为 3 时已置顶，跳过点击。其他版本先核对提示或选中状态。仅在关闭时点一次，回读图钉与窗口层级。控件无标签时按当前截图和缩放定位，禁止固化坐标。

## 验收取图

- 用编译模式设置路径和参数，切机型或重编译后重查实际路由。等内容、图片稳定再取首屏、滚底或弹层。按设备内容边界取景，记录逻辑宽度与缩放，排除 IDE 工具栏。
- 批量验收可在已有的隔离 `miniprogram-automator` 会话中导入 [capture](../scripts/wechat-devtools/capture.mjs)，逐态导航后调用 `await capture(mp, pagePath, newPng, ready)`。路径不含查询串，`ready(page)` 核对参数和业务状态。连接结束用 `disconnect()` 保留用户窗口。模拟器截图不代表真机通过。
