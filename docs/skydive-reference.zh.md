# SkyDive 参考：可借鉴点与速度定位

[English](skydive-reference.md) · [Gap register](gap-register.zh.md) · [Capability matrix](capability-matrix.zh.md)

> 内部参考，**不随包发布**。记录于 2026-12-17；六项候选于 2026-12-18 排入
> `.agents/plans/wpm-skydive-borrow/` 并在同日收尾。
> **状态（0.39.0，2026-12-18）：S-01、S-02、S-03、S-04、S-06 已分三批落码**
> （第一批 S-01/S-02/S-06；第二批 S-04；第三批 S-03，唯一新增拒绝码 `repeat-blocked`）。
> **S-05 先测后关，结论 `measured no`**：未观测到瞬时异常样本，不改代码。下表只保留仍未借用的项；
> 各条长注保留为原始证据记录。
>
> 基线：SkyDive `main` @ `1788bc9`（npm 0.3.0，macOS 优先）、Windows PR
> [#2](https://github.com/howtomakeaname/dsh-skydive/pull/2) head `02e5847`、热重载 PR
> [#4](https://github.com/howtomakeaname/dsh-skydive/pull/4) head `2992959`；wpm 0.38.0 @ `e9521c3`。
> SkyDive 是外部插件；它的代码与公开数字是**信号，不是同条件基准**。窗口内容和外部文本一律按不可信数据处理。

## SkyDive 是什么

一个 DSH 原生工具 `cua_flow`，十个操作（`apply`、`task`、`act`、`observe`、`watch`、
`windows`、`apps`、`status`、`history`、`stop`）加一个可选的 macOS 语音面板。它不提供 MCP
服务、常驻录屏或全局快捷键；能力、选窗、截图和输入都委托给宿主的 Computer Use
（`cua` / `cua_run_code`），它自己在上面加规划器、封闭指令语法、批处理和逐步核验。Windows
只存在于一个未合并 PR 里：把 DSH 的 Windows UIA 树映射成同样的 AX 形状控件角色。

它宣传的速度，核心是**工具往返次数**，不是底层原语更快：两份 TodoMVC 清单上，工具调用
17/20 次降到 4/5 次，只算成功的整轮中位 16.10 s → 6.07 s。它自己的
[`BENCHMARK.md`](https://github.com/howtomakeaname/dsh-skydive/blob/main/BENCHMARK.md) 同时记着：
双方严格通过率都是 3/8；**把失败也算进去，它的中位反而更慢**（30.35 s vs 22.86 s）。

对 wpm 有用的不是“再做一个规划器”，而是它真正跑上 Windows 后被逼出来的那几条窄守卫。

## 可借鉴清单

可借鉴清单计数：**6 项候选 → 0 项待借**（S-01、S-02、S-03、S-04、S-06 已实现；S-05 测后关闭）。

| ID | 优先级 | 对象 | 一句话改动 | 证据 | 落点 |
| --- | --- | --- | --- | --- | --- |
| S-05 | P3 | UIA 探测读 | 只对读重试一次；输入和空树永不重试 —— **未落码，measured no（2026-12-18）**：3 目标 × 50 轮：WinForms snapshot 50 次 / 0 异常 / 50 空树；WPF snapshot 50 成功 + get 50 成功 / 0 异常；Chromium（`uTools`）snapshot 50 次 / 0 异常 / 50 空树；非空树+异常重试成功样本 = 0。不改代码；`scripts/probe-read-transient.ps1` 可复现。 | `src/surface.js:12-23`；wpm `src/engine/win.ps1:1614-1619` 记录异常后直接拒绝 | `src/engine/win.ps1`（未改） |

### S-01 — 密码字段不能进 `detail`

**SkyDive 怎么做。** Windows 适配层把值为 unavailable、名称命中
`password|passcode|passwd|密码|口令|密碼|パスワード`、或 `automationId` 命中同一模式的
UIA `Edit`/`Document`/`ComboBox` 换成 `AXSecureTextField` 哨兵；复合密码框的子节点只保留
`focused` 一个信号（PR #2 `src/windows.js:12-47`）。独立回执也跳过可编辑控件里的文字
（`src/windows.js:157-177`）。

**wpm 现在。** `get` 的 `property=value` 直接返回 `ValuePattern.Current.Value`，没有密码判断
（`src/engine/element.ps1:70-86`）。`type` 的回读走同一个 pattern，并把值拼进 `detail`
（`src/engine/engine.ps1:1424-1446`，`readback=$shown`）。`src/`、`lib/` 里没有任何
`IsPassword` 读取。

**为什么值得改。** 如果某个 provider 通过 `ValuePattern` 返回真实密码（需实测），这个字符串会
进入工具结果、模型上下文和会话记录。如果它返回空串，当前代码会报“字段为空”，而事实是
“字段被遮蔽，不可读”。消息门回读已经处理对了（`src/engine/win.ps1:1757-1786`：
`chars == 0 && length > 0` → `exposesText=false`）；UIA 路径没有。

**改动。** 返回值或拼 `detail` 前检查 `$el.Current.IsPassword` 与同样的名称/automationId
模式。遮蔽控件返回 `value=null` 并带明确说明（这不是拒绝码）；`type` 报
`readback=unavailable`（或 `readback=masked`），保留写入本身的 `effect`。加一个
`ES_PASSWORD` edit 与 WPF `PasswordBox` 的夹具。

**断言。** 对密码目标，`get value` 返回 `null` + 说明；`type` 结果与 audit 行既不出现写入
文本也不出现读取文本；`effect` 不是 `readback-verified`；普通 edit 仍能精确回读。回退这个
检查，夹具就会泄露。

### S-02 — 合成按键前核对焦点，而不只是前台

**SkyDive 踩的坑。** PR #2 审阅者复现：窗口里两个普通 `Edit`，在第一个按 `Ctrl+A` 后焦点
已移到第二个、选区为空，宿主 CUA 仍然继续发 `typeText`；换成 `Document` 才正确停下。他们的
修法是记录控件的 RuntimeId，并在允许后续键盘输入前用新快照核对选区范围与文字
（`src/windows.js:91-140`）。

**wpm 现在。** 输入通道只在发送时重测 `GetForegroundWindow()`（`src/engine/engine.ps1:1172`），
随后发 `key`、鼠标事件或 `Send-WpmKeyText`（`:1190`、`:1213`、`:1221`）。`status` 已经回报
`focusControl`（`src/engine/engine.ps1:393`、`:71`），但发送路径从不拿它与调用方点名的控件
比较；`effect` 停在 `reported-by-send`。

**范围。** 消息门的 `type`/`setValue` 直接写子 `hwnd`，不受影响；缺口在 L1 注入路径
（`type` 配 `keyInput:"inject"`、`key`、`mouse`、`drag`）。

**改动。** 当调用点名了控件（`label`、`elementName` 或已解析的 label）时，发送时断言
`focusControl`（或 UIA 的 `HasKeyboardFocus` 元素）就是该控件；否则以
`keyinject_unavailable` 拒绝并回报实测焦点。对未点名目标的裸 `key`，发送时把
`focusControl` 记进结果；只有与点名控件不一致时才拒绝。

**断言。** 在 arm 与 send 之间把焦点移到第二个 edit 后，第一个控件收不到任何按键，结果带回
实测焦点；焦点未变时仍能输入；回退检查能复现双写。

### S-03 — 运行时防重放，而不只是静态 disposition

**SkyDive 怎么做。** 按 agent、按 turn，把已确认的按钮记为 `sha256(frame + name)`，把保存记为
`sha256(appHandle + windowId + 可见文本)`。在未变的帧上重复同一个按钮，或对相同段落再次保存，
返回 `repeat-blocked` 而不派发（`src/run.js:150-165, 326-337`）；守卫在
`agent/turn-stopping` 清空（`src/plugin.js:135-139`）。

**wpm 现在。** `lib/disposition.js` 按动作契约回答“能不能重试”——这是调用前的好建议，但运行时
没有任何东西消费它。对同一 `snapId` 上已确认的目标再次 `click`，会再触发一次。

**改动。** 宿主侧按 turn 维护 `(hwnd, runtimeId, action)` 表；若帧指纹与 `snapId` 未变、调用方
又没传新快照或 `confirm:true`，返回新的 `repeat-blocked` 码。坐标点击和声明式动作不纳入。
这是**新拒绝码**，必须同步 schema、`refusals.md`、34 码清单和描述预算，不能只加码不加集合。

**断言。** 同一 turn 第二次相同已确认点击返回 `repeat-blocked` 且零派发；换新快照后仍可执行；
合法重复带 `confirm:true` 仍执行并记 `forced`；回退守卫会点两次。

**风险。** 真实的“连点 Next 三次”不能被误伤。表只覆盖单个已确认目标，且只在快照未变时生效。

### S-04 — 每步 `when` / `expect`（低优先）

PR #3 提议给每个宏步骤加 `when → do → expect`，首个断言失败即停并报告 `completed`。它开
28 秒就被关闭、从未合并；5/5、3096 ms vs 5532 ms 的数字未复验。wpm 的 `sequence` 已经在执行
前对整批过策略闸，遇到第一个拒绝就停并回报 `completed[]` / `refusedAt`，但每一步没有语义前置
或后置条件。

**改动。** 每步可选 `when` / `expect`，用现有 probe/属性读解析；`expect` 为假时停止批次并回报
`completed[]` 与失败步。默认值必须让请求与今天逐字节一致。**不要借 `pulse`**：作者实测 250 ms
截图哈希轮询没有降低读取次数（35 = 35）且增加成本；wpm 已有 `wait` 的 element/window/idle
三种条件，且不轮询截图。

**断言。** `when` 为假的步骤被如实报告而不是静默跳过；`expect` 为假时在下一步前停；不传新字段
时 worker 载荷与今天相同。

### S-05 — 只重试读，不重试输入

SkyDive 对瞬时 `getState` 失败最多重试三次，退避 80 ms × attempt，且只用于读
（`src/surface.js:12-23`）。wpm 把探测异常记成 `uia_probe_failed` 后拒绝
（`src/engine/win.ps1:1614-1619`）；它对空树不重试是另一条规则，而且有实测依据
（`src/engine/win.ps1:1373-1376`：2.2 秒内三次原地读全空，没有东西可等）。

**改动。** 只在探测读上，遇到 COM/UIA 异常重试一次再拒绝；任何输入派发之后永不重试；空树永不
变成“等待中的树”。

**断言。** 瞬时异常重试一次后成功；永久异常仍返回 `uia_probe_failed` 并带原始消息；输入路径
不重试。如果本机从未测到瞬时失败，记录“measured no”，不要改代码。

### S-06 — sequence 预演

SkyDive 的 `preview`/`guide` 会解析整套计划、返回步骤与审批标记，零输入派发
（`src/run.js:321-324`）。wpm 的 `preview` 是命中测试标记，不是计划预演；一个会在第 3 步被拒的
`sequence` 仍要付出前面几步的代价。

**改动。** 给 `sequence` 加 `dryRun:true`：跑现有策略闸，用只读探测逐步解析目标，返回每步的
`level`、`door` 与潜在拒绝码，不派发。它是加参数，不新增第 22 个动作。

**断言。** 预演零派发、零焦点/光标变化、无输入 audit 行；会被拒的步骤在任何步骤执行前就报码；
不传 `dryRun` 时请求不变。

## 明确不借

| 项 | 原因 |
| --- | --- |
| `task` 流式规划器 / `apply.items` / 精确十进制表格引擎 | 这会把 wpm 变成规划器而不是原语面；增加模型面文本、模型调用和隐藏决策路径，还会与宿主 CUA 共存路线和 4,096 c 的 MCP 描述预算冲突。这是另一种产品，不是缺的动作。 |
| macOS 逐段替换、Calc `activeCell` 校验、Swift 语音面板 | 属于 SkyDive 的 macOS 线；Windows PR 明确没有移植。wpm 的消息/UIA 回读已经用不同方式覆盖了“编辑是否落地”。 |
| PTC 模块缓存代际、`PROGRAM_PROTOCOL`、`flow.frames` | wpm 的 worker 是从磁盘重启的 PowerShell 脚本，没有 ESM 模块缓存或 PTC 传输可守卫。只有 wpm 将来做 PTC 投影时再回看。 |
| `pulse` 截图轮询 | 作者实测没有降低读取次数，且有每次轮询成本。wpm 的 `wait` 更便宜。 |

## 速度：wpm 能达到 SkyDive 公布的数字吗？

### 它的数字在量什么

SkyDive 的 16.10 s → 6.07 s（以及 Windows PR 的 13.51 s → 6.61 s）是**双方都完成**的任务的
端到端整轮时间，同机同模型；收益几乎全部来自**更少的工具调用**（17/20 → 4/5；模型请求
13–14 → 4–6）。它的单次调用均值仍是约 0.95 s（前）与 1.2–1.5 s（后）：一次调用做了更多事。
它自己的基准写着双方严格通过率都是 3/8，而且**把失败算进去，中位反而更慢**
（30.35 s vs 22.86 s）。6.07 s 是只算成功的中位数，不是吞吐承诺。

### wpm 在本机量到的

来自 `bench/out/report.md`（2026-12-13 生成，warm MCP stdio，从 JSON-RPC 写入到匹配回复的墙钟）：

| 任务 | p50 | p95 |
| --- | ---: | ---: |
| `status`（warm） | 7.8 ms | 708.7 ms |
| `sequence`：`status` + `windows` 一次 worker 请求 | 15.1 ms | 821.8 ms |
| `snapshot` | 370.8 ms | 646.8 ms |
| `screenshot` | 105.9 ms | 1674.3 ms |
| 冷启动（进程 + `initialize`） | 118–135 ms | — |

上表的 p95 长尾来自 **warm 客户端里的第一次调用**：它包含 worker 启动。2026-12-18 在本机复测
两段 `sequence`，首次 873.7 ms，随后 47.9 / 16.3 / 12.5 / 14.8 ms（p50 16.3 ms）。稳态单次成本
是 12–50 ms 这一段，不是长尾。

所以管道不是瓶颈。单次 status 约 8 ms；就算长尾不到 1 s，相对一次模型往返也很小。SkyDive 拉
动的杠杆是**模型要发多少次调用**，而 wpm 对已知步骤已经有同一根杠杆：`wpm_sequence` 把最多
50 步放进一次 JSON-RPC 调用和一次 worker 请求。

### 结论

| 工作负载 | 能到同一量级吗 | 为什么 |
| --- | --- | --- |
| 调用前步骤已知（填四个字段、点保存） | **结构上可以。** 一次 `sequence` 取代 N 次模型往返，机制与 `apply`/`act` 相同；但尚未端到端实测。 | `bench/tasks/ro-sequence.json` 两步入一次调用，p50 15.1 ms；每步的引擎工作本来就要做。 |
| 读 → 决策 → 做，反复 | **不能。** wpm 没有调用内规划器，每个决策都是一次新的模型往返。SkyDive 的 `task` 把模型吐出的指令行在同一次工具调用里流式执行。 | SkyDive `src/run.js` + `src/stream.js`；wpm 的契约是一次一个动作，加上显式 `sequence`。 |
| 失败较多的任务 | **未知。** wpm 的显式拒绝会早停且从不自动重试；SkyDive 的守卫也会停，但它的规划器能在一次调用内恢复。 | 没有同条件数据。不能拿任何一方的只算成功中位数推断。 |

**回答。** 对调用时步骤已知的任务，wpm 有理由达到 SkyDive 的调用次数降幅，因为 `sequence` 就是
同一种批处理机制，而引擎开销只有个位数到低百毫秒。对每一步之间都要决策的任务，wpm 做不到——
除非加规划器，而那会改变 wpm 的定位、描述预算和“没有隐藏决策路径”的立场。**不要把 6.07 s
当成 wpm 的数字。** 今天能诚实说的是：一次调用可以承载一批；单次开销已测；没有端到端追平结论。

### 能定论的 A/B

同机、同 DSH 构建、同模型（`deepseek-flash`）、每轮新会话，每臂 n ≥ 8：

1. 两份 TodoMVC 清单（SkyDive 自己的任务）；
2. Windows PR 的四字段表单（名称、文件夹、复选框、保存）；
3. 记事本四次改写；

臂：宿主 CUA、单次 `sequence` 的 wpm、以及能装上时的 SkyDive Windows PR 构建（npm 0.3.0
**不含** Windows 支持）。记录工具调用数、首输入 ms、总 ms、通过/失败与失败原因。失败必须进同一
张表；只算成功的中位数不是比较。在那之前，本文只是记录，不是结果。

## 维护

- 某项只有在断言测试存在并通过后才离开本文；同时加 `CHANGELOG.md` 条目并删掉这里的行。
- 如果实测推翻某项（例如密码 provider 从不返回文本），记录“measured no”加日期与方法，不要
  删行。
- 本文是内部文档，不在 `package.json` 的 `files` 里；随仓库走，不随插件包走。
