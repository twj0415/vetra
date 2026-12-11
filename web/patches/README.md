# 依赖补丁

## @rc-component/trigger 3.9.0：触摸后恢复鼠标悬停

Ant Design Tooltip 实际解析到此版本。默认 hover 模式收到触摸事件后，
`touchedRef` 持续屏蔽鼠标事件，而恢复标记的代码仅存在于 click 触发分支。
触屏设备切回鼠标时，同一按钮的提示因此可能不再显示。

补丁只在确认真实鼠标进入时恢复 hover：PointerEvent 的 `pointerType` 为
`mouse`，或 MouseEvent 的 `sourceCapabilities.firesTouchEvents` 明确为
`false`。触摸产生的兼容鼠标事件继续保持屏蔽，按钮的点击逻辑不变。
ESM 与 CommonJS 入口均已修复。

`package.json` 和 `bun.lock` 通过 `patchedDependencies` 注册此补丁。
升级该依赖前应重新核对实际解析版本、上游实现和以下回归：

```sh
cd web
bun test test/tooltip-input.browser.test.ts test/canvas-node-toolbar.test.ts
```

浏览器测试支持通过 `CHROME_PATH` 指定可执行文件。测试覆盖实际 Ant Design
Tooltip 的鼠标与触摸切换；不能替代故障 Windows 设备上的 WebView2 验收。
