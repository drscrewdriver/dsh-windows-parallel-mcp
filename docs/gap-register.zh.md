# 能力沟登记册：Windows computer-use（G-01 … G-21）

> 每一行都来自[能力矩阵](capability-matrix.zh.md)，并已按源码在 2026-12-13 复核。**不允许「待定」**：
> 一条沟要么**补**（会实现），要么**半补**（有界的一部分值得做），要么**不补**（刻意出界，并写理由）。
> 末尾路线图给出落点文件与「回滚即失败」的断言。
>
> 仓库：`WPM` = `dsh-windows-parallel-mcp`，`BCD` = `dsh-browser-cdp`。
> 英文版：[gap-register.md](gap-register.md)。
>
> 不属于登记册行的外源加固候选（SkyDive，2026-12-17）另见
> [skydive-reference.zh.md](skydive-reference.zh.md)，含速度定位。

## 登记册

| 编号 | 层 | 沟 | 证据锚点 | 判定 | 优先级 | 落点仓 |
| --- | --- | --- | --- | --- | --- | --- |
| G-01 | 浏览器 | 人工点击/滚动/输入/切页**无审计**，也不记 `level`/`door` | `grep -rn audit BCD/src/cast-server.ts BCD/src/cast/*.ts` → 0 命中；`panel-actions.ts:32` 只回 `{ ok, reason }` | **补** | P0 | BCD |
| G-02 | 浏览器 | agent 无法知道「人刚动过」 | `run-queue.ts:10-44` 只有串行链；工具结果里没有 owner/时间戳 | 补 | P1 | BCD |
| G-03 | 浏览器 | 点选是单向的，没有结构化回流 | `pick-channel.ts`、`pick-contract.ts` | 半补 | P3 | BCD |
| G-04 | 浏览器 | 验证码信号进不了工具层 | `cdp-cast-worker.ts:73-76`（文本/iframe 正则）只推面板；`bcdp_page_info` 无 `needsHuman` | **补** | P0 | BCD |
| G-05 | 浏览器 | 只有 Web 宿主有手操面 | `BCD/package.json`「Headless/TUI hosts: tools-only」 | 不补（文档化） | P3 | BCD 文档 |
| G-06 | 桌面 | 无常驻手操面，HUD 只活一个动作 | `hud.ps1:1-17`（engine 启动并在自己 `finally` 里停） | **补** | P1 | WPM |
| G-07 | 桌面 | 接管是动作级，无会话租约 | `tools.json` `takeoverMaxMs`；无 `wpm_handoff` | **补** | P1 | WPM |
| G-08 | 桌面 | `zoom`（区域裁剪）完全没有 | `src/engine/*.ps1`、`lib/` 无裁剪；`wpm_screenshot` 只有 `markRegion`/`maxWidth` | **补** | P0 | WPM |
| G-09 | 桌面 | `monitors` 内部会枚举但未暴露 | `win.ps1:579-623`（`EnumDisplayMonitors` + `GetDpiForMonitor`），`rail-test.ps1:70-76` 覆盖 | **补** | P0 | WPM |
| G-10 | 桌面 | 跨窗口 `find_elements` 缺失：`find` 必须先给 `hwnd` | `tools.json` `wpm_snapshot` 的 required 含 `hwnd` | 补 | P2 | WPM |
| G-11 | 桌面 | 无 a11y 目标时无兜底读回 | `lib/engine.js` 只回 `unreachable`/`uia_tree_empty`；无像素差 | **补** | P2 | WPM |
| G-12 | 桌面 | UAC/安全桌面/锁屏/远程桌面无 `needs_human` | `src/engine/` 无任何检测路径 | 补 | P2 | WPM |
| G-13 | 桌面 | 无 Web 面 → 远程手操不可用 | `WPM/lib/index.js` 无 `webServer.register` | 不补（YAGNI） | — | — |
| G-14 | 跨层 | 页内点击与接管点击互不知情 | 两仓都无租约/锁，只有各自的串行链 | 补 | P3 | 两仓 |
| G-15 | 跨层 | 手操流水两种形状 | WPM 有 `lib/audit.js:1-29`；BCD 没有 | **补** | P0 | BCD（字段契约） |
| G-16 | 跨层 | 点选/引用契约不统一（`picks/*.json` vs `wpm_preview`） | `pick-contract.ts` vs `worker.ps1:409` | 半补（文档） | P3 | 两仓文档 |
| G-17 | 浏览器 | 验证码只有文本正则；无轨迹（humanize）输入 | `cdp-cast-worker.ts:76` | 半补（轨迹 opt-in） | P1 | BCD |
| G-18 | 跨层 | 观察窗/HUD 无会话生命周期 → 呼吸闪跳 | `src/client/index.ts:675` `ACTIVE_WINDOW_MS = 3000`、`:706` `dsh-ego-breathe` | **补** | P1 | BCD |
| G-19 | 跨层 | browser→desktop 支持请求通道不存在 | `WPM/package.json` 已有 `bin: {"wpm-mcp": "lib/mcp-server.mjs"}`；BCD 无调用方 | **补** | P2 | BCD |
| G-20 | 跨层 | desktop→browser 反向支持缺入口 | `BCD/package.json` 无 MCP 入口 | 补（P2 末尾） | P2 | BCD |
| G-21 | 浏览器 | 面板接管无租约、无 `handoff_active` 暂停 | 只有 `run-queue.ts` 的串行；无租约模块 | **补** | P1 | BCD |

计数：21 行 —— **16 补**、**3 半补**（G-03、G-16、G-17）、**2 不补**（G-05 文档化非目标、G-13 YAGNI）。

矩阵自己的合计是 **11 行覆盖缺口**（20 对等）。其中七行对上登记册编号：`zoom`（G-08）、
`list_monitors`（G-09）、`find_elements`（G-10），以及四条不补工具 `run_command`、`list_processes`、
`kill_process`、`playwright_env`。剩下四行——`cursor_position`、`element_action` 缺的 UIA pattern、
`double_click`、`window_action` 的破坏性动词——**只存在于矩阵、未登记**：它们不在本计划范围，
而凭空造 G-22..G-25 却没有排期，只会让登记册假装自己能执行。

## 路线图（P0 … P3）

每项给出落点文件与「回滚即失败」的断言。标 *不进仓* 的只文档化、本期不实现。

### P0 —— 便宜的读 + 一条审计链（slice S3）

| 项 | 落点 | 验收断言 | 进仓 |
| --- | --- | --- | --- |
| G-08 区域裁剪 | `WPM/src/schema/tools.json`（`wpm_screenshot.region` + `maxEdge`）、`worker.ps1`、`lib/engine.js` | 混合 DPI 下长边 ≤ `maxEdge`；`regionApplied` 等于实测框；**不传** `region` 时零行为变化（回归用例） | 是 |
| G-09 monitors | `tools.json`（`wpm_monitors`）、复用 `win.ps1`、`lib/engine.js`、policy 闭集 | 与本机 `win.ps1` 枚举逐字段相等 | 是 |
| G-01 + G-15 审计 | 新增 `BCD/src/cast/panel-audit.ts`（纯模块），由 `cast-server.ts` 与 `panel-actions.ts` 调用 | 面板 click/scroll/type/tab 各一行 JSONL；只记长度；落盘失败降级为 `audit:"unlogged"` 且不影响动作；路径 `~/.dsh/cache/dsh-browser-cdp/panel-audit.log`，绝不写 WPM 的文件 | 是 |
| G-04 验证码信号 | 新增 `BCD/src/worker/human-check.ts`、`bcdp_page_info.needsHuman` | `kind` 覆盖七类挑战；干净页 `detected:false`；agent **不**被暂停 | 是 |

### P1 —— 人能看见、能打断的交接（slice S4）

| 项 | 落点 | 验收断言 | 进仓 |
| --- | --- | --- | --- |
| G-21 浏览器租约 | 新增 `BCD/src/cast/handoff-lease.ts`、面板按钮、工具入口 | 接管后下一次 `bcdp_click` < 50ms 返回 `handoff_active`（不排队）；release 与 TTL 都能归还 | 是 |
| G-02 owner 可见 | `BCD` 工具结果加 `owner` + `lastHumanAt`（additive） | 旧字段集合不变（快照比对）；人操作后 `owner` 翻转 | 是 |
| G-18 生命周期 | `BCD/src/client/index.ts` 四相位状态机替换 `ACTIVE_WINDOW_MS` | 同帧 class 变更 ≤1 次；`arming`/`done` 每会话各一次；3s 间隙不再翻转 | 是 |
| G-17 轨迹 opt-in | 新增 `BCD/src/cast/trajectory.ts`，默认关 | 默认关 ⇒ 载荷与今天逐字节相同；开 ⇒ 需 L1 审批，文档写明「不承诺通过」 | 是 |
| G-06 常驻 HUD | `WPM/src/engine/hud.ps1`（手操态）、`takeover.ps1` | 空闲时 `GetForegroundWindow` 不变；abort 和弦立即释放 | 是 |
| G-07 会话租约 | `tools.json`（`wpm_handoff`）、`worker.ps1` | `ttlMs=1000` 后 1.2s `status.owner === "none"`，审计见自动释放行 | 是 |

### P2 —— 两层之间有界支撑（slice S5）

| 项 | 落点 | 验收断言 | 进仓 |
| --- | --- | --- | --- |
| G-19 支持请求 | `BCD/src/support/desktop-support.ts` | 只允许白名单子集；`wpm-mcp` 不在 ⇒ `support_unavailable`；请求永不越过调用方自己的 policy 天花板 | 是 |
| G-10 跨窗口 find | `tools.json`（`wpm_snapshot` 可省 `hwnd`）、`lib/engine.js` | 结果带 `hwnd`；无界搜索返回拒绝码而不是静默扫桌面 | 是 |
| G-11 像素读回 | `WPM/lib/pixel-effect.mjs` | 无变化/有变化/噪声 → 三种判定，另加「不可判定」 | 是 |
| G-12 needs_human | `WPM/lib/proof-window.mjs` | 安全桌面/锁屏 → `needs_human`，不尝试任何动作 | 是 |
| G-20 反向 MCP 入口 | `BCD` 只读 MCP stdio 入口 | `tools/list` 只含只读工具 | 是 |

### P3 —— 契约与刻意非目标（slice S5/S6）

| 项 | 落点 | 验收断言 | 进仓 |
| --- | --- | --- | --- |
| G-14 跨层冲突 | 两仓：`cross_layer_conflict` 码 + 时间戳比较 | 并发触发返回该码且 `effect !== applied` | 是 |
| G-03 点选半补 | `BCD` 文档：结果附 schema 引用，不新增通道 | 文档写出形状；无代码 | 是 |
| G-16 契约对齐 | 两仓文档：字段逐条对照表 | 两份文档字段一致 | 是 |
| G-05 / G-13 非目标 | 本文件 + 两仓 README | 写成非目标并给理由；无代码 | 否（文档） |

**只有矩阵、未排期**（写下来是为了不丢，也不伪装成待办）：光标位置读取（一次 `GetCursorPos`）、
Invoke/Value/Scroll/SetFocus 之外的 UIA pattern 动词、系统级双击合成、`window_action` 的破坏性动词
（`close`/`hide`）。每一条都需要自己的 issue 与自己的策略决定。
