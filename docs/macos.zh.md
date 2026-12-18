# macOS 预览 —— darwin 引擎覆盖什么，以及它背后的工作哲学

> 内部参考，不随 npm 包发布。写于 0.40.0-rc.2（2026-12-18）。
> 预览是**第一片切片**：动作表、闸门、坐标换算与协议已在 Windows 宿主上用注入的 runner 验证
> （`test/darwin-engine.mjs`）；JXA 脚本（`src/engine/darwin/jxa/*.jxa`）**尚未**在真实 macOS
> 桌面上跑过。

## 1. 能力矩阵

| 动作 | darwin 预览 | 原语 | TCC 授权 | 报告的效果 | 备注 |
|---|---|---|---|---|---|
| `windows` | 是 | `CGWindowListCopyWindowInfo`（layer 0、在屏、前到后） | 无；读其他应用标题需要「屏幕录制」 | 读 | `hwnd` = CGWindowID；边界是屏幕**点** |
| `monitors` | 是 | `NSScreen` 帧 | 无 | 读 | 换算到左上原点；`scale` = backing scale factor |
| `status` | 是 | `AXIsProcessTrusted`、`CGPreflightScreenCaptureAccess`、`NSWorkspace.frontmostApplication` | 无（只读授权状态，不弹窗） | 读 | 输出 `platform`、`accessibility`、`screenRecording` |
| `clipboard`（文本） | 是 | `/usr/bin/pbpaste`、`/usr/bin/pbcopy` | 无 | 写入仅在逐字相等时给 `readback-verified` | 只报告长度，不报告内容 |
| `launch` | 是 | `/usr/bin/open -a <target>` 或 `open <path>` | 无 | `reported-by-send` | 在 `waitMs` 内轮询 pid 与窗口 |
| `screenshot` | 窗口、全屏、region | `/usr/sbin/screencapture` | 屏幕录制 | 读 | `scale = 图像宽px / screenRect宽pt`；`space:"image"` 走截图登记表换算 |
| `click` `hover` `scroll` `drag` `mouse` | 是，仅 takeover 层 | `CGEventPost` 鼠标事件 | 辅助功能 | `reported-by-send` | 目标须在屏、落点在窗口内、该点最顶层窗口属于目标或同进程 |
| `key` | 是，仅 takeover 层 | `CGEventCreateKeyboardEvent` + `CGEventSetFlags` | 辅助功能 | `reported-by-send` | 目标进程须是前台应用；原始 Windows VK 数字被拒绝 |
| `type` | 是，仅 takeover 层 | System Events `keystroke` | 辅助功能 + 自动化 | `reported-by-send` | 字面文本，含非 ASCII；`replace` / `caretPosition` 被拒绝 |
| `snapshot` `preview` `get` `wait` `focus` `window` `sequence` `handoff` | **拒绝** `platform_unsupported` | — | — | — | 尚无 AXUIElement 读取器 |
| overlay、marker、progress、pause、target、hud、takeover | 拒绝 `platform_unsupported` | — | — | — | Windows 专有产品面 |

以下选项以 `platform_unsupported` 拒绝而不是静默忽略：`clipboard format=image`、`screenshot`
的 `maxWidth` / `maxEdge` / `markRegion`、`type` 的 `replace` / `caretPosition`、按 `label` 或
`elementName` 的 `click`。

## 2. 权限矩阵（TCC）

| 授权 | 用于 | 动手前由谁检查 | 缺失时的拒绝 |
|---|---|---|---|
| 辅助功能（Accessibility） | 所有操纵（`click`、`hover`、`scroll`、`drag`、`mouse`、`key`、`type`） | `AXIsProcessTrusted()` | `takeover_unavailable`，原因里写明系统设置面板 |
| 屏幕录制（Screen Recording） | `screenshot`；`windows` 里其他应用的标题 | `CGPreflightScreenCaptureAccess()` | `action_failed` 并点名授权；没有它标题只是空串 |
| 自动化 → System Events | 仅 `type` | System Events 首次使用时弹出 | `action_failed` 并点名自动化授权 |

授权属于**启动 worker 的终端或宿主进程**（worker 是 Node，由 `process.execPath` 拉起），不属于
npm 包。授权后重启该宿主进程，让新一代 worker 重新读取授权状态。

## 3. 坐标系

- `CGWindowList` 边界：全局显示坐标，原点在**主显示器左上角**，单位是点。`CGEventPost` 的鼠标位置
  用同一套坐标。
- `NSScreen.frame`：AppKit 坐标，原点**左下**，单位是点。换算为
  `top = 主屏高度 - (y + height)` 后才交给调用方。
- `screencapture` 输出：**像素**。Retina 上 400 点宽的窗口是 800 px 宽，所以 `scale = 2`。
  `click` 带 `space:"image"` 时用截图登记表：
  `screenX = screenRect.left + round(imageX / scale)`；worker 已不持有的 `shotId` 以
  `stale_screenshot` 拒绝，绝不重新解释。

## 4. 工作哲学：Windows 与 macOS 之间变了什么

**Windows 有门，macOS 有授权。** Windows 上 wpm 可以在窗口消息（L4，零前台变化）、UI Automation
（L2，有界自还原闪切）和真实输入（L1，takeover 层）之间选门。macOS 上对应物是辅助功能 API
（AXUIElement、AXPress）和 `CGEventPost`；没有跨进程窗口消息门。预览尚无 AX 读取器，所以**每一次
操纵都是真实光标的 CGEvent 输入**：按构造它就是 takeover 层。这就是为什么 `click` 等动作在调用
不带 `takeover:true` 时以 `takeover_unavailable` 拒绝 —— Windows 的闸门顺序（`policy:"full"` →
`takeoverAllowed` → 一次性审批）原样生效，之后 worker 才检查系统授权。

**先观察再动手。** Windows 引擎拒绝落点被遮挡的点击（`window_obscured`）；darwin worker 用「该点
最顶层的 layer-0 窗口」做同样的检查（同进程算自己，与 Windows 的 UIA 子控件一致）。键盘事件发给
前台应用，所以目标窗口的进程不是前台时 `key` 与 `type` 拒绝。任何检查失败都不发送事件。

**效果如实报告，绝不升级。** CGEvent 操纵是 `reported-by-send`：事件已投递，应用没有确认任何事。
只有 `clipboard` 写入凭逐字回读比较拿到 `readback-verified`。截图报告实测像素尺寸与缩放。点击没有
回读，也不声称有。

**拒绝沿用 Windows 词汇（语义相同时），语义不同才新增一个码**：`takeover_unavailable`（层级或
授权缺失）、`window_unavailable`（CGWindowID 不在屏）、`window_obscured`（落点被覆盖）、
`invalid_argument`（落点在窗口外、未知按键或修饰键）、`stale_screenshot`（shotId 已失效）、
`action_failed`（原语失败，附 TCC 提示）、`platform_unsupported`（预览未实现该动作或选项）。

## 5. 架构改进方向

### Windows

- **W1 —— 把平台作为契约维度。** schema 仍按 Windows 语义描述每个动作。逐动作的平台矩阵（或生成进
  MCP/DSH 描述的 `platforms` 字段）能让模型调用前就看到 `snapshot` 只在 win32 存在。
- **W2 —— 让立场闸门递归。** `scripts/check-no-cursor-control.mjs` 只读 `src/engine` 的直接子项且只
  认 Windows 常量，所以合法移动光标的 darwin worker 不在扫描范围。应补一条等价规则：所有
  `CGEventPost` 调用只能出现在 darwin 的指针/键盘脚本里。
- **W3 —— 继续加固安静的门。** Windows 引擎的价值在门表加回读；每个新测得的通道（消息回读、UIA
  pattern）都比多一个动作更有价值。

### macOS

- **M1 —— AXUIElement 读取器。** 真正的 macOS 版 UIA：用 `AXUIElementCopyAttributeValue` 读
  role/title/value/position/size，用 `AXUIElementPerformAction(kAXPressAction)` 做不移动光标的点击。
  这将解锁 `snapshot`、`get`、`focus`、`window`（位置/尺寸/最小化经 AX 属性）以及带标签元素上更安静
  的 `click` 层。
- **M2 —— 更丰富的捕获。** `screencapture` 已覆盖窗口/全屏/region；重采样（`maxEdge`、`maxWidth`）
  可走 `/usr/bin/sips`，`-T`/`-t` 选项或 ScreenCaptureKit 能让插件排除自己的图层（类似 Windows 排
  除 overlay）。
- **M3 —— 授权引导。** 报告哪个二进制需要哪项授权，并在拒绝里给出
  `x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility` 深链，而不只是
  点名面板。
- **M4 —— 声明各平台的阶梯。** 有了 AXPress，macOS 才有自己类 L2 的门（不移动光标的 AXPress）与
  L1 的 CGEvent。扰动阶梯应按平台声明，而不是借用 Windows 的。
- **M5 —— 事件驱动的等待。** 有了 M1，`wait` 可用 AX 通知替代轮询。

### 共同

- **S1 —— 一份能力清单。** `src/engine/darwin/capabilities.mjs` 已同时供宿主预检与 worker 使用；
  同一份清单可生成契约里的平台说明。
- **S2 —— 一套拒绝词汇，两个引擎。** `platform_unsupported` 是预览唯一新增的码；其余拒绝都是
  Windows 同码、同下一步。
