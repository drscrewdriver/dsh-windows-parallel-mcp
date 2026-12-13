# 能力矩阵：ok-use × wpm（Windows computer-use）

> **这是什么。** 两个能驱动 Windows 桌面的 MCP server 的**静态、带源码锚点**对照：
> [ok-use](https://github.com/ok-oldking/ok-use)（31 个 Python `@tool()`）与
> `dsh-windows-parallel-mcp`（一个 `wpm` 工具、19 个 action）。
>
> **这不是什么。** 不是基准测试。ok-use 没有安装（它的 `setup` 会改写三家 agent 配置并留常驻服务），
> 所以每一格 ok-use 结论都是**引用，不是同条件实测**。性能数字在 `bench/`，且自己会写清楚口径。
>
> 快照：ok-use `1d83c487`（`bench/peers/ok-use/okserver.py.ref`），wpm `src/schema/tools.json`。
> 取证日 2026-12-13。英文版：[capability-matrix.md](capability-matrix.md)。

## 三类判定

| 判定 | 含义 |
| --- | --- |
| **对等（Parity）** | 今天就能通过对方表面完成同一件事，效果相同。措辞、交付形态或权限模型可以不同——差异写在最后一列。 |
| **覆盖缺口（Coverage gap）** | 通过对方表面做不了，或只能做退化版本、结果会变。每个缺口都指向登记册条目（`G-xx`），或标「不补」并给理由。 |
| **我方优势（Our advantage）** | 该行上对方更弱。**没有行级条目**：ok-use 的 31 个工具是单向 agent→机器表面，而我方更强的地方（策略两轴、闭集拒绝码、door/effect 回读、审计）是横切属性，不是动作。它们列在[横切优势](#横切优势)，不摊进行里。 |

## 表面图例

| # | wpm action | 锚点（`src/engine/worker.ps1`） | # | wpm action | 锚点 |
| --- | --- | --- | --- | --- | --- |
| W1 | `windows` | :69 | W11 | `launch` | :423 |
| W2 | `click` | :152 | W12 | `clipboard` | :439 |
| W3 | `type` | :178 | W13 | `window` | :448 |
| W4 | `focus` | :341 | W14 | `key` | :216 |
| W5 | `status` | :73 | W15 | `scroll` | :204 |
| W6 | `snapshot` | :367 | W16 | `hover` | :328 |
| W7 | `screenshot` | :380 | W17 | `drag` | :238 |
| W8 | `preview` | :409 | W18 | `mouse` | :260 |
| W9 | `get` | :400 | W19 | `sequence` | :280 |
| W10 | `wait` | :388 | | | |

`●` = 该 action 覆盖此任务；`○` = 退化覆盖（能做到但效果不同）；空白 = 无关（按计划留空）。

## 交叉矩阵

ok-use 工具按声明顺序；`L` 是 `bench/peers/ok-use/okserver.py.ref` 里 `@tool()` 的行号。

| # | ok-use 工具 | L | W1 | W2 | W3 | W4 | W5 | W6 | W7 | W8 | W9 | W10 | W11 | W12 | W13 | W14 | W15 | W16 | W17 | W18 | W19 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `screenshot` | 125 |   |   |   |   |   |   | ● |   |   |   |   |   |   |   |   |   |   |   |   |
| 2 | `zoom` | 137 |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 3 | `list_windows` | 144 | ● |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 4 | `list_controls` | 151 |   |   |   |   |   | ● |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 5 | `inspect_window` | 162 |   |   |   |   |   | ● |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 6 | `find_elements` | 175 |   |   |   |   |   | ● |   |   | ○ |   |   |   |   |   |   |   |   |   |   |
| 7 | `element_action` | 190 |   | ○ | ○ | ○ |   |   |   |   |   |   |   |   |   |   | ○ |   |   |   |   |
| 8 | `element_text` | 202 |   |   |   |   |   |   |   |   | ● |   |   |   |   |   |   |   |   |   |   |
| 9 | `list_monitors` | 209 |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 10 | `cursor_position` | 215 |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 11 | `get_status` | 220 |   |   |   |   | ● |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 12 | `click` | 232 |   | ● |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 13 | `double_click` | 241 |   | ○ |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   | ○ |
| 14 | `mouse_move` | 246 |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   | ● |   |   |   |
| 15 | `mouse_down` | 251 |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   | ● |   |
| 16 | `mouse_up` | 257 |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   | ● |   |
| 17 | `drag` | 263 |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   | ● |   |   |
| 18 | `scroll` | 276 |   |   |   |   |   |   |   |   |   |   |   |   |   |   | ● |   |   |   |   |
| 19 | `type_text` | 284 |   |   | ● |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 20 | `key` | 295 |   |   |   |   |   |   |   |   |   |   |   |   |   | ● |   |   |   |   |   |
| 21 | `set_text` | 304 |   |   | ● |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 22 | `window_action` | 314 |   |   |   |   |   |   |   |   |   |   |   |   | ○ |   |   |   |   |   |   |
| 23 | `clipboard_read` | 322 |   |   |   |   |   |   |   |   |   |   |   | ● |   |   |   |   |   |   |   |
| 24 | `clipboard_write` | 337 |   |   |   |   |   |   |   |   |   |   |   | ● |   |   |   |   |   |   |   |
| 25 | `run_command` | 350 |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 26 | `launch` | 357 |   |   |   |   |   |   |   |   |   |   | ● |   |   |   |   |   |   |   |   |
| 27 | `list_processes` | 365 |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 28 | `kill_process` | 370 |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 29 | `playwright_env` | 386 |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 30 | `wait` | 395 |   |   |   |   |   |   |   |   |   | ● |   |   |   |   |   |   |   |   |   |
| 31 | `batch` | 401 |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   | ● |

合计：**20 对等 / 11 覆盖缺口**（其中 4 条不补）/ 0 条行级「我方优势」。

## 逐行判定

| # | ok-use 工具 | 判定 | 锚点（wpm） | 理由 |
| --- | --- | --- | --- | --- |
| 1 | `screenshot(window, monitor, max_size, format, method)` | 对等 | `worker.ps1:380` | 都能抓窗口或整屏。交付形态按设计不同：ok-use 内联返回图像，wpm 落 PNG 并把坐标映射（`screenRect`/`scale`/`dpiAware`）当数据返回——拿不到映射的调用方只能盲点。ok-use 的 `monitor` 索引在 wpm 无对应（要窗要全屏）；wpm 的 `maxWidth` 是缩放不是裁剪（见 `zoom`）。 |
| 2 | `zoom(region, window, ...)` | **覆盖缺口** | — | **G-08。** wpm 没有区域裁剪：`wpm_screenshot` 只有 `markRegion`（画标记，不裁）与 `maxWidth`（缩放）。这是给视觉模型补细节最便宜的方式，也是无 a11y 树时的兜底；缺了就得二次整屏抓取。计划 P0。 |
| 3 | `list_windows(query, include_hidden)` | 对等 | `:69` | 同样枚举（hwnd/标题/类名/pid/矩形）。wpm 有意只列可见、有标题、非最小化窗口——塞进不可见辅助窗口会让选目标变成猜谜——所以没有 `include_hidden` 开关；这是写进描述的立场，不是漏配。 |
| 4 | `list_controls(window, max_items)` | 对等 | `:367` | wpm 的编号元素表就是同一次读：连续 label、控件类型、名称、automationId、矩形、可用 pattern。`maxElements` 对应 `max_items`。 |
| 5 | `inspect_window(window)` | 对等 | `:367` + `lib/engine.js` | ok-use 回答「这是什么类型的应用」；wpm 用能产出的快照加上闭集拒绝码回答同一问题——`uia_tree_empty`（启动时关了 UIA）、`unreachable`（树活着但目标点没有东西）。信息是推导出来的而非专门动词，拒绝码让它可执行。 |
| 6 | `find_elements(window, name, role, automation_id, ..., include_offscreen)` | **覆盖缺口** | `:367`（`find` 过滤） | **G-10（半）。** wpm 的 `find` 只能在**必须先给 `hwnd`** 的遍历里过滤，所以无法跨窗口搜；`include_offscreen` 无对应（`interactableOnly` 是另一根轴）。已知窗口内过滤今天就能用，「OK 按钮在哪」不能。 |
| 7 | `element_action(element, action, value, allow_focus_change)` | **覆盖缺口** | `:152` `:178` `:341` `:204` | wpm 用动词而不是 pattern 触达 UIA：`click`（Invoke/Toggle 类激活与消息门）、`type`（Value）、`scroll`（Scroll）、`focus`（SetFocus）。ok-use 枚举里的 `expand`/`collapse`/`select`（树/列表项）没有 wpm 动词；`allow_focus_change` 没有旋钮（wpm 的前台变化本身就是自翻转的）。 |
| 8 | `element_text(element, window, max_chars)` | 对等 | `:400` | 同一读取：字段值或文档元素的文本，带字符上限。 |
| 9 | `list_monitors()` | **覆盖缺口** | — | **G-09。** 引擎已经会枚举显示器（`win.ps1:579-623`，`test/rail-test.ps1:70-76` 覆盖），但没有工具暴露，于是多显示器下 `screenRect` 无法归属到某个屏。纯读、不新增扰动档，P0。 |
| 10 | `cursor_position(window)` | **覆盖缺口** | — | 没有任何 wpm action 报指针位置；`wpm_get` 只读元素属性。判断「点是否已经在目标上」需要它；成本是一次 `GetCursorPos`，但不在本计划 P0。 |
| 11 | `get_status()` | 对等 | `:73` | 都报权限/完整性、前台窗口与会话事实。wpm 多 paused 标志与「上次真人输入距今」——拒绝词汇依赖它；少显示器列表（G-09）。 |
| 12 | `click(x, y, button, clicks, window, mode, modifiers)` | 对等 | `:152` | 同一坐标点击。wpm 多报 door（`level`/`door`）并回读效果；`clicks` 无对应（见 `double_click`）。 |
| 13 | `double_click(x, y, window, mode)` | **覆盖缺口** | `:280` | `wpm_click` 没有点击次数参数（schema 无 `clicks`）。两次点击可以串行，但系统级双击（`WM_LBUTTONDBLCLK`/指针 click count）不合成，只认真双击的控件因此够不着。退化而非缺失。 |
| 14 | `mouse_move(x, y, window, mode)` | 对等 | `:328` | 背景 `WM_MOUSEMOVE`、不动光标，并把该点下的元素报回来。语义相同，默认更安静。 |
| 15 | `mouse_down(button, x, y, window, mode)` | 对等 | `:260` | 跨调用按住。 |
| 16 | `mouse_up(button, x, y, window, mode)` | 对等 | `:260` | 释放。 |
| 17 | `drag(start_x, start_y, x, y, button, ..., duration, hold)` | 对等 | `:238` | 按下、可停留、滑行、释放；两侧都暴露 duration/hold 意图。 |
| 18 | `scroll(x, y, direction, amount, window, mode)` | 对等 | `:204` | 指定点的滚轮格数，先走背景门，必要时退到 UIA Scroll。 |
| 19 | `type_text(text, window, mode, control)` | 对等 | `:178` | Unicode 文本按键输入，换行=Enter。wpm 可打第一个可编辑经典子控件（安静档）或指定 UIA 元素（有界闪烁档）。 |
| 20 | `key(keys, repeat, hold, window, mode, control)` | 对等 | `:216` | 每次一个组合键，`down`/`up` 可跨调用。词汇一致（`ctrl+s`、`alt+f4`…）。 |
| 21 | `set_text(text, window, control)` | 对等 | `:178`（`replace:true`） | 一步替换整个值，而不是全选再输。结果相同，且没有「字段短暂为空」的中间态。 |
| 22 | `window_action(window, action, x, y, width, height)` | **覆盖缺口** | `:448` | wpm 五个 op（`minimize`/`restore`/`move`/`resize`/`topmost`），ok-use 十三个含 `maximize`/`close`/`show`/`show_noactivate`/`hide`/`focus`。有意为之：关闭/隐藏的最坏影响（未保存工作）不被任何扰动档约束，所以 wpm 没长这个动词。不补。 |
| 23 | `clipboard_read()` | 对等 | `:439` | 文本（复制文件时含路径）。 |
| 24 | `clipboard_write(text)` | 对等 | `:439` | 同样只写文本。 |
| 25 | `run_command(command, shell, cwd, timeout)` | **覆盖缺口** | — | 不补。命令执行归宿主 shell（已有用户的 shell、cwd 与自身沙箱）；能跑任意命令的桌面工具会继承一个任何扰动档都框不住的最坏情况。这是边界，不是缺功能。 |
| 26 | `launch(target, arguments, cwd, elevated, show)` | 对等 | `:423` | 带参数启动程序。wpm 把「允许启动」与「允许动光标」分成两个问题（`policy.js`），且启动需同意；ok-use 的 `elevated` 在 wpm 这个动词上没有对应——提权是独立的、有审计的 helper。 |
| 27 | `list_processes(query, limit)` | **覆盖缺口** | — | 不补。与 `run_command` 同一条边界：进程枚举是宿主 shell 的活。桌面工具给出被过滤过的局部清单比不给更糟，因为调用方分不清滤掉了什么。 |
| 28 | `kill_process(pid, tree)` | **覆盖缺口** | — | 不补。杀进程（含子进程）是无界破坏；它无法表达成自翻转动作，而「最坏就是被借走的光标、且会自己回来」正是这套东西的全部安全叙事。 |
| 29 | `playwright_env()` | **覆盖缺口** | — | 不补。驱动浏览器是 `dsh-browser-cdp` 的活（CDP、页内语义、零全局光标扰动）；ok-use 用自带 Playwright profile 解决。给桌面工具再塞一套浏览器栈会割裂归属并翻倍安装面。 |
| 30 | `wait(seconds)` | 对等 | `:388` | wpm 在*种类*上更强（等元素/窗口/空闲，而不是睡固定时长），在*形态*上更弱（没有裸睡 N 秒）。两者都回答「别轮询」。 |
| 31 | `batch(steps, stop_on_error)` | 对等 | `:280` | 一次请求、有序步骤、首个拒绝即停——wpm 回 `completed[]` 与 `refusedAt`，调用方知道做到哪一步。`stop_on_error:false`（失败继续）无对应：跨过拒绝继续跑正是半应用状态的来源。 |

## 手操面（三方七列）

上面的矩阵问「agent 能不能做」，这张问「**人**能不能接手」——这是另一条产品轴：ok-use 完全没有答案，
而我们两边的答案成本结构完全不同（页内 CDP vs 借来的物理光标）。

锚点：`BCD/src/cast-server.ts`、`BCD/src/cast/panel-actions.ts`、`BCD/src/cast/run-queue.ts`、
`BCD/src/client/index.ts`、`WPM/src/engine/hud.ps1`、`WPM/src/engine/takeover.ps1`、
`bench/peers/ok-use/okserver.py.ref`。

| 一方 | 1 触发方式 | 2 可见面 | 3 输入通道 | 4 中断通道 | 5 审计 | 6 权限门 | 7 失败语义 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **browser-cdp** | `dsh-better-sidebar` 侧边栏 Tab；无侧边栏时浮动观察球 `#dsh-ego-fab`；「弹出窗口」把同 Profile 的无头换成有头（标签保留） | 页面实时镜像 + 标签条 + 状态徽（呼吸=agent 活动信号，`src/client/index.ts:675` `ACTIVE_WINDOW_MS`、`:706` 关键帧） | CDP `Input.dispatchMouseEvent`/`dispatchKeyEvent`——页内、页面里 `isTrusted === true`、**不动全局光标**；点选走 `pick-channel.ts` → `@"picks/*.json"` 投进输入框 | `run-queue.ts` per-backend 串行链（`must-run` FIFO vs `latest` 可丢，`:10-44`）——保证不并发，**不保证语义交接**；面板动作只在面板存在时可用 | **无**（`grep audit src/cast-server.ts src/cast/*.ts` → 0 命中）——**G-01** | agent 发起的写入走宿主 `approval`；人在面板点不算问自己 | `PanelActionOutcome { ok, reason }`（`panel-actions.ts:32`）；无闭集码，被丢的 `latest()` 不留痕 |
| **wpm** | 单个接管动作（`takeover:true`，一次一个）或 MCP 调用；HUD 由 engine 启动并在自己 `finally` 里停（`hud.ps1:1-17`） | 三相 HUD（arming/active/done），**只在接管期间存在**；相位由表面色、5px 色条与文本三通道表达（`hud.ps1:150-163, 337-389`） | 默认 UIA pattern + 消息门（L4，零前台变化）；只有接管档才真实注入（L1） | 三通道：进程内 volatile 标志 `[WpmCtl]::TakeoverAbort`、全局 abort 和弦、宿主写/测试可注入的 per-process latch 文件（`takeover.ps1:18-20, 119-144`） | `%LOCALAPPDATA%\wpm\audit.log`——逐动作一行 JSONL，allow **与** deny 都记，只记长度不记内容（`lib/audit.js:1-29`）；提权另记 `elevation-audit.log` | 两根轴：`policy`（`readonly`/`quiet`/`balanced`/`full`，`lib/policy.js:32-60`）× 每动作 `level`/`worstLevel`；另有 `takeoverAllowed`、`appConsentMode`、宿主 approval | 闭集拒绝码（20+：`no_hwnd`/`paused`/`elevated_target`/`uia_tree_empty`/`stale_screenshot`…）原样返回，另加 `effectState` 读回 |
| **ok-use**（对照） | **无**——不存在手操入口，人在 loop 外 | **无**（只有工具返回值） | UIA + 截图坐标 + 自带 Playwright profile（`okserver.py:386`） | **无** | **无** | 无策略层；`launch(elevated=True)` 问的是操作系统，不是调用方的天花板 | 最接近形状的工具结果，或 Python 异常 |

横着读：两边不是「交接谁更行」，而是**两种不同的扰动**。browser-cdp 不借任何物理资源——人在面板里打字只扰动那个页面；
wpm 借的是真光标真键盘，所以它的交接必须有时限（`takeoverMaxMs`）、能被三个方向打断、并且留审计；HUD 也就只能是动作级而非常驻。
这条不对称正是同样七列在 wpm 侧产出一行审计、browser-cdp 侧今天什么都没有的原因（**G-01**、**G-15**），
也是任何一方想声称「对面刚才动过」都先需要跨层租约的原因（**G-02**、**G-14**、**G-21**）。

有两格是**刻意写「无」而不是写「弱」**：ok-use 没有可见面、也没有中断通道（`okserver.py` 没有 HUD、没有 latch、没有和弦——
它是一个带 stdio 外壳的函数库），所以在整条手操轴上**不可比**，不应打分。

## 横切优势

不是行，因为 ok-use 没有对应表面可比——这些是契约属性而非动词：

1. **每动作两根策略轴。** ok-use 无策略档；wpm 同时声明 `level`（典型扰动）与 `worstLevel`（可能回退到的最响档），并按天花板拒绝——见 `lib/policy.js:1-60` 与 `src/schema/tools.json` 的逐动作声明。
2. **闭集拒绝码。** 20+ 个码（`no_hwnd`、`paused`、`elevated_target`、`uia_tree_empty`、`stale_screenshot`、`cross_layer_conflict`…）原样到达，调用方可以分支而不必解析散文。ok-use 用最接近的工具结果或 Python 异常回答。
3. **door 与效果都上报。** 每次写都说清由哪扇门服务（`level`/`door`）并被回读（`effectState`），「调用返回了」永远不会被当成「应用变了」。
4. **审计。** `%LOCALAPPDATA%\wpm\audit.log` 逐动作一行 JSONL（allow/deny 都记，只记长度），ok-use 没有审计面。

## 差异清单：三个必补、三个不补

**必补**——都便宜、只读或近只读，且每个都堵住一个逼调用方去猜的洞：

1. **`zoom` / 区域裁剪（G-08）。** 今天只能整屏重抓，「看仔细点」要两次往返加一张大图；裁剪是同一次抓取换个导出框。
2. **`list_monitors`（G-09）。** 枚举器已存在（`win.ps1:579-623`）且已有测试覆盖；不暴露则 `screenRect` 无法归属到屏，多显示器下每个坐标都会悄悄偏。
3. **跨窗口 `find_elements`（G-10）。** `find` 只能发生在需要 `hwnd` 的遍历里，「哪个窗口有 OK 按钮」根本问不出来——调用方得自己枚举窗口再逐个走树。

**刻意不补**——写下来是为了以后不再被当成疏漏重新讨论：

1. **`run_command`。** 命令执行属宿主 shell（已有用户的 shell、cwd 与沙箱）；桌面工具继承任意执行后，最坏情况任何扰动档都框不住。
2. **`kill_process`。** 杀进程树是无界破坏（未保存工作、前台崩溃），无法表达成自翻转动作，而后者是这里全部的安全叙事。
3. **`playwright_env` / 自带浏览器。** 页级活归 `dsh-browser-cdp`（CDP、页内语义、零全局光标扰动）；第二套浏览器栈会割裂归属并翻倍安装面。

`list_processes` 与 `window_action` 的 `close`/`hide` 按 (1)/(2) 同样理由进登记册「不补」表。

## 后续

- 三个必补（`zoom` G-08、`list_monitors` G-09、跨窗口 `find_elements` G-10）与三个不补（`run_command`、`kill_process`、`playwright_env`）在 [gap-register.zh.md](gap-register.zh.md) 里逐条展开。
- 行集合由 `bench/peers/ok-use/tools.static.json` 与 `bench/self/tools.json` 生成，两者都有 `--check`：契约漂移会让本文档**大声过期**而不是悄悄过期。
