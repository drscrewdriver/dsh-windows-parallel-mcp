# 按住不松契约：跨调用按下与释放（BDD）

> `wpm_mouse`（`direction: down|up`）与单手势 `wpm_drag` 的行为规格。
> 范围是已发布的 0.25.0 held-input 路径，2026-12-16 回源码复核。
> contentVersion: 0.36.0 · contentUpdated: 2026-12-16。
> 本文回答**行为是什么**；可执行的一半在 [test/held-input.mjs](../test/held-input.mjs)（39 条断言，TDD）。
> 生成的 `bdd/src/engine/mouse-inject.feature` 只是锚点镜像——手写 `.feature` 进 `bdd/` 会被
> `test/bdd-anchors.mjs` 判为孤儿而红，所以行为场景写在这里。
>
> 英文版：[held-input-contract.md](held-input-contract.md)。

## 为什么有这份文档

"按住，然后松开"这条路径此前没有专门的回归套件：前台拒绝分支在 `test/engine-coverage-test.ps1`，
宿主闸门在 `test/plugin-test.mjs`，BDD 镜像只有两条【现状】锚点场景。不读四个源文件，就无法回答
"我们对一个按住的按键到底承诺了什么"。下面八条场景就是那个答案。

## 十二条场景

### HS-1 —— `down` 按下并保持

```gherkin
Scenario: 在当前光标点按下并保持一个键
  Given 主人已通过四道闸
    （mouseInjectAllowed、policy='full'、takeoverAllowed、一次性 system-input 审批）
    且目标窗口在前台
  When agent 以 direction='down'、mouseButton、x、y、takeover:true 调用 wpm_mouse
  Then 光标只由 SetCursorPos 移到 (x,y)（绝不合成移动）
    且只发一个 MOUSEEVENTF_*DOWN，dx=0/dy=0
    且调用返回后该键在 OS 层保持按下
    且光标被还原到原处
    且 effect='reported-by-send'（是一次派发，不是应用级确认）
```

### HS-2 —— `up` 释放

```gherkin
Scenario: 后续调用释放按住的键
  Given HS-1 已执行且目标仍在前台
  When agent 以 direction='up' 和同一个键调用 wpm_mouse
  Then 只发一个 MOUSEEVENTF_*UP，OS 层的持有结束
  Then 结果仍报 'reported-by-send'，而非"应用已接受"
```

### HS-3 —— `drag` 是单手势替代

```gherkin
Scenario: 一次动作完成按下、移动、释放
  Given agent 需要拖选区 / 滚动条滑块 / 标题栏移动窗口
  When agent 调用 wpm_drag
  Then 经典子窗口先收到整段窗口消息手势（L4，不改变前台）
    且无门的目标走 L1：光标到起点、按键按下、有界 abort 分段移动、释放、光标还原
    且结果报告 door、level、segments，让"拖到一半"可见而不是靠猜
```

### HS-4 —— 三道闸，无静默降级

```gherkin
Scenario: 任一闸缺失就拒绝这次按住
  Given mouseInjectAllowed 关闭 或 policy != 'full' 或 takeover != true
  When agent 调用 wpm_mouse
  Then refusal='mouse_inject_unavailable' 并点名是哪一条不满足
    且一个输入事件都不合成
    且绝不降级成 message-door 点击（无静默替代）
```

### HS-5 —— 发送时刻的前台断言

```gherkin
Scenario: 目标不在前台时拒绝按住
  Given 发送瞬间前台 root 不是目标 hwnd
  When agent 调用 wpm_mouse（down 或 up）
  Then 注入器回答 ok=false、sent=0，reason 点名当前前台
    且不会把事件发给"真正在前面"的那个窗口
  # 取舍，不是鼠标独有 bug：键盘注入做同样的断言（engine.ps1:1170-1175），
  # 并写明 "up 必须能单独发送，否则失败序列会留下卡住的键"（input-inject.ps1:283）。
  # 两种注入都选择保持 held，也不把按键送进主人没选的窗口。见"已知取舍"。
```

### HS-6 —— subagent 栅栏

```gherkin
Scenario: subagent 会话不能走最响的路径
  Given 当前会话是 subagent
  When agent 调用 wpm_mouse（或带注入的 key）
  Then 无论其它闸如何，直接拒绝
```

### HS-7 —— 没有 held 按钮登记表（与宿主 CUA 的对照）

```gherkin
Scenario: 没有任何东西替 agent 记住按住的键
  Given 对话的任意时刻
  Then wpm 不维护跨调用的 held 按钮表，也不写 held 状态文件
    且不发出 turn 末提醒或自动释放
    且 agent 必须自己配对 down/up 并读每次结果
  # 宿主 CUA（deepseek-ai/deepseek-harness 的实验性 cua-windows/cua-mcp）会用 system-reminder
  # 列出仍 held 的输入；rc.2 修了 "release held system mouse on toggleMouse up"。
  # wpm 的等价物是显式的两半契约，而不是一个跟踪器。
```

### HS-8 —— direction 规范化

```gherkin
Scenario: 非 'up' 的 direction 一律当作 'down'
  Given agent 传 direction='up' | 'down' | 其它值 | 不传
  When 宿主把调用投影给 worker
  Then 只有字面 'up' 投影成 'up'，其余一律投影成 'down'
  # lib/index.js:926——枚举中没有暗藏一个隐式的 'click' 半拍。
```

## 键盘与拖拽场景（KS-1..KS-4）

### KS-1 —— `wpm_key` 跨调用按住一个键

```gherkin
Scenario: 两次调用完成按下与释放
  Given 所有 L1 闸门通过（takeover:true、takeoverAllowed、keyInjectAllowed、
    一次性 system-input 审批）且目标窗口在前台
  When agent 以 direction='down' 调用 wpm_key
  Then Send-WpmVkPress 只为指定 VK 发一个 key-down 事件（flags 0）
    且调用返回后该键在 OS 层保持按下
  When 后续调用以 direction='up' 和同一个键调用 wpm_key
  Then key-up 事件使用 KEYEVENTF_KEYUP（0x0002），结束按住状态
    且两次结果都报 effect='reported-by-send'（派发，不是应用级确认）
    且跨调用不保留任何 held-key 登记表
```

### KS-2 —— `up` 可以单独发送

```gherkin
Scenario: 释放一个可能已被前一次调用按住的键
  Given 之前的 down 可能在序列中途失败，或按住需要跨越另一个动作
  When agent 单独发送 wpm_key direction='up'
  Then up 半拍作为独立事件发送，不需要在同一次调用里配对 down
    且注入器写明原则：up 必须能单独发送，否则失败的序列会留下卡住的键
```

### KS-3 —— `wpm_drag` 有两条路径

```gherkin
Scenario: 先走消息门，并显式点名 L1 回退
  Given 拖拽起点位于目标的经典子窗口内
  When agent 调用 wpm_drag
  Then 向该子窗口投递 DOWN/MOVE/UP（door=message、L4、零前台变化）
    且 dragSegments=1、effect='reported-by-send'
  Given 起点没有可用的消息门
  Then 引擎以 unreachable 拒绝，并点名 takeover:true / 真实光标的 L1 替代
    而不是静默拖到一半
  And schema 中的 L1 契约是：光标到起点、按键按下、有界 abort 检查分段、释放、
    光标始终还原，并报告 door/level/segments，让拖到一半可见
```

### KS-4 —— 发送时刻前台断言与错误窗口不落键

```gherkin
Scenario: 前台错误时绝不向错误窗口送键
  Given 决策时刻目标在前台
  When 发送 held key 前桌面发生变化
  Then 引擎在 key 分支之前立刻重跑 Test-WpmTargetForeground
    并以 keyinject_unavailable 拒绝，点名当前前台
    且不会把按键事件送进真正在前的窗口
  And 两种 held 注入形态（key 与 mouse）都保留发送时刻前台断言
  And drag 的 L1 回退与其他 L1 路径一样受 takeover/approval 闸门约束，绝不静默降级
```

## 已知取舍（已核实，不留 TBD）

| 观察 | 证据 | 判定 |
| --- | --- | --- |
| `down` 之后前台变化会让按键保持按下，因为 `up` 遇到同样的发送时校验 | `mouse-inject.ps1:111`（两半共用）；`engine.ps1:1170-1175`（键盘对照） | **取舍，非鼠标独有 bug。** 产品拒绝把按下送进错误窗口；agent 必须配对两半并读结果。只有在引入真正的 held 状态跟踪 + 中断释放设计时才重评。 |
| wpm 没有 held 输入提醒 / 自动释放，与宿主 CUA 的 `system-reminder` 不同 | `src/`、`lib/` 无 held 表；`mouse-inject.ps1` 不写文件 | **设计上不补。** wpm 的 MCP 面是单 stdio 工具、两半显式；加跟踪器是独立功能，不是修 bug。 |
| `action=drag` 覆盖常见的单手势按住，多数 agent 不需要两调用形态 | `tools.json` 的 `wpm_drag` 描述 | **与宿主 parity** —— 两调用形态留给必须跨另一个动作的按住。 |

## BDD ↔ TDD 覆盖映射

| 场景 | `test/held-input.mjs` 中的断言 |
| --- | --- |
| HS-1、HS-2 | direction 枚举恰为 `down\|up`；direction 描述中的按住承诺；六个 `MOUSEEVENTF_*` 半拍；`dx=0/dy=0`；每次只发一个 flag |
| HS-3 | `wpm_drag` 的 press/move/release 描述；key parity |
| HS-4 | 宿主三闸表达式；engine 的 `takeoverRequested` 拒绝；无 message-door 替代 |
| HS-5 | 前台断言先于 `SendButton`；错误前台 → `ok=false,sent=0`；发送时断言存在 |
| HS-6 | 动作描述含 `subagent` |
| HS-7 | 注入器不写 held 状态文件 |
| HS-8 | `args.direction === 'up' ? 'up' : 'down'` |
| KS-1 | key 的 direction 枚举 `press\|down\|up`；direction 描述承诺跨调用按住；`Send-WpmVkPress` 发 key-down；无 held-key 登记表 |
| KS-2 | input-inject 写明卡键原则；独立 `up` 分支使用 `KEYEVENTF_KEYUP` |
| KS-3 | drag schema 承诺消息门 + 有界分段 + 还原 + segments 报告；引擎 `MessageDrag` / `dragSegments=1`；无门拒绝点名 L1 takeover 替代 |
| KS-4 | 引擎在 `Send-WpmVkPress` 前重跑 `Test-WpmTargetForeground` 并以 `keyinject_unavailable` 拒绝；mouse 注入器在 `SendButton` 前断言前台；key schema 要求前台 |

可执行的一半用 `node test/held-input.mjs` 运行（已纳入 `npm run test:tdd`）。
