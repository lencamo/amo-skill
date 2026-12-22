# 状态与组件引用

在 pages.json 随画板维护。新建或修改复用模块时从同一份组件数据生成 HTML 标记和清单，保留已存在的稳定 ID。旧稿先核对真实复用关系，只补本次涉及的范围。

- 页面用 pageName、state 或「页面 · 状态」命名。将业务要求的状态写入同组任一画板的 expectedStates，尚未设计的状态不造占位画板。
- 首次引用定义主组件，其他画板只写相同的 id 和各自的 instances。按布局与状态成对展示变体，同一变体可出现多次。每个实例在整版使用唯一 ID，根元素设置对应的 data-amo-instance。组件与实例 ID 用英文字母、数字、下划线、点或连字符。
- 对已进入草稿的可选样式，labels 给出候选顺序，各分项的 options 同序提供 CSS 变量。每个变量只属于一个分项，值采用颜色、尺寸或关键词等简单字面值。原稿沿用已有值。无候选时省略 labels 和 parts。结构或交互探索先做独立原型，沿用[视觉探索](visual-exploration.md)流程。

```json
[
  {"id":"courses","label":"课程 · 已登录","expectedStates":["已登录","未登录","暂无课程"],
   "components":[{"id":"course","name":"课程卡片","group":"业务组件",
     "labels":["方案 A","方案 B"],
     "parts":[{"name":"封面宽度","options":[{"--cover":"96px"},{"--cover":"80px"}]},
              {"name":"按钮颜色","options":[{"--action":"#955122"},{"--action":"#c34720"}]}],
     "instances":[{"id":"course-1","layout":"横向卡片","state":"学习中"}]}]},
  {"id":"favorites","label":"收藏","components":[{"id":"course","instances":[
    {"id":"favorite-1","layout":"横向卡片","state":"未开始"}]}]}
]
```

原型对应的卡片根节点如 `<article data-amo-instance="course-1">`，内部消费 `var(--cover, 84px)` 和 `var(--action, #663322)`。自包含样式与素材。异步挂载完成且实例就绪后再设 window.previewReady 为 true。

在每个引用画板检查对应节点可见且唯一、内容和点击行为正确。核对各布局与状态，比较修改前后和未选实例。仅在用户确认应用范围后生成新草稿。同一 HTML 的各端共享样式。工作台应用会保留旧版，写入新快照和应用记录。下次改稿前核对最新快照的 data-amo-overrides，将这些实例变量同步回原型源码再构建，避免覆盖已应用选择。
