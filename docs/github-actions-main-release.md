# 把 GitHub Actions 变成「主发布流」需要做的调整

以下基于当前仓库实测状态（`drscrewdriver/dsh-windows-parallel-mcp`）整理。

## 0. 现状基线（先说清楚现在卡在哪）

| 项目 | 实测状态 |
|---|---|
| 工作流 | 只有 [release.yml](</e/test/rewrite-agently/mine-dsh-plugins/dsh-windows-parallel-mcp/.github/workflows/release.yml>)，**没有 `ci.yml`**；触发条件为 `push tags v*` + `workflow_dispatch` |
| 发布凭据 | `NPM_TOKEN` repo secret（2026-12-17T02:16Z 刚被替换为本机可用的 token）；顶层 `env` 注入，所有步骤都能读到 |
| 最近 tag 跑次 | `v0.36.0`（#49810717897）与 `v0.37.0-rc.1`（#49951738198）都是**门禁全绿、死在 `npm publish`**（`E404 … PUT … Not found`，典型的 token 失效/无权） |
| 当前 npm 状态 | `latest=0.36.0`、`rc=0.37.0-rc.1`、`next=0.27.2`（陈旧）、若干历史 `rel-*` |
| rc.1 实际产物 | 本机手工发布：`gitHead=e86fcd7` 对得上，但 **无 `dist.attestations`（没有 provenance）** |
| 权限/保护 | master **未受分支保护**、无 environments、无 rulesets；workflow 里 `actions/*` 用浮动 major 标签 |
| 人工回写 | `docs/release-ledger.md`、`docs/release-milestones.md` 由本机脚本 + 手工提交更新 |
| 重放问题 | 0.36.0 阶梯的 10 个 RC tag 没触发过 workflow，靠 `workflow_dispatch` 重放 → 8 个 cancelled、2 个在「门禁」失败（`version consistency`、`local version is not behind an existing tag`） |

> 结论：工作流的**门禁部分已经能在 windows-latest 上跑绿**，真正挡路的不是测试，而是「凭据 + 幂等恢复 + 回写闭环 + 触发方式」四件事。

---

## 1. 已跑通的链路（决定要改哪里）

当前 [release.yml](</e/test/rewrite-agently/mine-dsh-plugins/dsh-windows-parallel-mcp/.github/workflows/release.yml>) 的步骤顺序：

```
push tag v* / workflow_dispatch(tag)
 ① 版本对齐（tag == package.json == dsh.plugin.json）
 ①.5 tag 落点断言（tag 内 package.json 版本 + 提交主题必须是 chore(release): <ver>）
 安装依赖 npm install
 安装宿主 peer @deepseek-ai/schemastery@3（continue-on-error）
 ③ 门禁：npm run test + npm run check
 ④ npm pack --dry-run
 ⑤ 幂等检查：npm view 该版本是否存在（exists=true/false）
 ⑥ npm publish（rc → --tag rc；正式 → --tag latest；--provenance --access public）
 ⑦ 同步 docker? 不，是 dsh-* 线标签（仅正式版）
 ⑧ GitHub Release（正文取 CHANGELOG 版本节，>=80c，rc 加 --prerelease，正式 --latest）
 ⑨ Job Summary
```

每一步的问题和改法见下。

---

## 2. P0：不做就无法当主发布流

### 2.1 发布凭据：从长期 token 迁到 npm Trusted Publishing（OIDC）

**问题**：`NPM_TOKEN` 是长期凭据，12-15 还在工作、12-16 开始 `v0.36.0` 与 `v0.37.0-rc.1` 都 404。现在虽然手动换过一次，但仍是同一类故障源，且顶层 `NODE_AUTH_TOKEN` 会被 `npm install` 阶段的第三方依赖生命周期脚本读到。

**调整**：

1. **首选**：npmjs.com 包设置 → Trusted Publishing，添加 GitHub Actions trusted publisher：
   - 组织/用户：`drscrewdriver`
   - 仓库：`dsh-windows-parallel-mcp`
   - Workflow 文件名：`release.yml`
   - Environment：例如 `npm-stable` / `npm-rc`（可选但建议）
2. 工作流里：
   - 保留 `permissions: id-token: write`、`--provenance --access public`；
   - **删除 `NODE_AUTH_TOKEN` / `secrets.NPM_TOKEN`**；
   - `actions/setup-node` 的 `registry-url` 会生成引用 `${NODE_AUTH_TOKEN}` 的 `.npmrc`，走 OIDC 时建议改为只设置 registry（例如 `npm config set registry https://registry.npmjs.org`），避免占位符残留报错；
   - Node 22 自带的 npm 是 10.x，而 **Trusted Publishing 需要 npm ≥ 11.5.1**：加一步 `npm install -g npm@latest`（锁定具体 11.x 版本更好）。
3. **过渡期**（若先不迁 OIDC）：改用 granular access token（仅 publish 权限、记到期日期），并把 `NODE_AUTH_TOKEN` 从顶层 `env` 移到只覆盖「幂等检查 / npm publish / dist-tag」这几步。
4. **验证**：下一次真实发布后检查
   - `npm view dsh-windows-parallel-mcp@<v> gitHead --json` == 该 tag 的提交；
   - `npm view dsh-windows-parallel-mcp@<v> dist.attestations --json` 非空（provenance 已生成）；
   - `npm view ... dist-tags` 符合预期。
   - 注意：**`0.37.0-rc.1` 已在本机发布，无法再补 provenance**；它只能作为历史记录，验证要等 `0.37.0-rc.2`（或下一个正式版）。

### 2.2 幂等与恢复：拆分「发布」和「收尾」

**问题**：现有 `steps.guard.outputs.exists` 同时挡着 `npm publish`、`dist-tag 同步`、`GitHub Release` 三个步骤。一旦 **publish 成功但后面某步失败**（网络抖动、Release 创建失败、dist-tag 同步失败），重跑会因为「版本已存在」把这三步全部跳过 —— **Release 和 dist-tag 永远补不回来**。

**调整**：

- `npm publish`：仍按 `exists == false` 条件执行（npm 版本不可覆盖）。
- **收尾步骤**（`dist-tag 同步`、`GitHub Release`、`post-publish 校验`）：条件改为「无论 exists 是否为 true，都做幂等检查/补齐」：
  - Release：`gh release view "$TAG" || gh release create ...`（已有则跳过或校验正文/标签）；
  - dist-tag：`npm dist-tag add` 本身幂等，重复执行无害；
  - 加一个「发布后核对」步骤：轮询 `npm view <pkg>@<ver> gitHead` == `$GITHUB_SHA`，并核验 GitHub Release 与 dist-tag；失败则明确标红。
- 文档里写死恢复原则：**已上 npm 的版本不可重发；失败就发新版本号**；但收尾类失败可以重跑同一个 tag 的 run 自愈。

### 2.3 触发方式：只有「tag push」才是可靠主入口

**问题**：

- `workflow_dispatch` 现在的入参 `tag` 会 checkout 那个 tag 的树；如果 tag 不是最新版本，门禁会**结构性失败**（`local version is not behind an existing tag` 等），这正是 0.36.0 重放失败的原因；
- 之前 0.36.0 的 10 个 RC tag push 没触发 CI，原因之一是 **tag 指向的树早于 release.yml 提交**（工作流文件取的是 tag 所在提交），以后阶梯都在 HEAD 上走即可；
- GitHub 上 `concurrency` 只能保留**一个 pending** run，批量 dispatch 会互相取消（之前 8 个 cancelled）。

**调整**：

- 主流程固定为：**本地/准备任务生成发布提交 + annotated tag → `git push origin <branch> vX.y.z-rc.N`**（tag push 触发）。
- `workflow_dispatch` 降级为两类用途：
  1. `dry_run=true`：只跑对齐/门禁/pack；
  2. 故障恢复：对**最新** tag 重新触发（或 check out tag 但跳过「本地版本不得落后于已有 tag」的检查——不建议绕过门禁）。
- `concurrency` 可保留 `cancel-in-progress: false`，但要避免一次排队多个 dispatch；如果确实需要自动化连续发版，改用单 job 内循环或由脚本顺序 dispatch 并等待完成。
- 若想用 Actions **自己打 tag**（见 §2.4），必须注意：用 `GITHUB_TOKEN` 推的 tag/commit **不会触发新的 workflow run**——需要 GitHub App token / PAT，或者把 prepare + publish 放在同一个 workflow 内用 `needs:` 串联。

### 2.4 回写闭环：Release Ledger / Milestones 必须自动化

**问题**：`scripts/check.mjs` 里有硬断言：

- `release ledger matches npm, the tags and the releases`（`node scripts/release-ledger.mjs --check`）。

只要 npm 多了一个新版本而 `docs/release-ledger.md` 没更新，**任何后续 CI/门禁都会红**（0.36.0 时就已经记录过 ledger stale 的已知失败）。现在每次发完都由本机手工跑 `node scripts/release-ledger.mjs` 再提交。作为主发布流，这条必须闭环。

**调整**：

- release job 发布成功后增加「记录」job（或步骤）：
  1. `git config user.name/email`（建议 bot 身份）；
  2. `node scripts/release-ledger.mjs` 重新生成；
  3. （可选）在 `docs/release-milestones.md` 追加一行/一节；
  4. 若 `git diff --quiet` 无变化则跳过，否则 commit `docs(release): record <version>` 并 push 回 master。
- 需要的权限与凭据：
  - `permissions: contents: write`（当前有），checkout 用 `persist-credentials: true`；
  - 如果 master 后续加了分支保护：用 GitHub App / bot 身份推送，或改为自动开 PR；
  - 用 `GITHUB_TOKEN` push 的提交不会触发新 workflow —— 这是想要的（避免循环），但如果你们需要 master 上的 `ci.yml` 也自动跑一次，则要换成 App token 或让该 job 自己跑校验。
- `scripts/release-ledger.mjs` 本身需要小改：
  - 目前 CI 列用 `gh run list --workflow=release.yml` 按 `headBranch` 归因，`tag push` 时 `headBranch` 是 tag 名没问题；但 **`workflow_dispatch` 的 headBranch 是 `master`**，dispatch 触发的发布在 ledger 里会被归成 `master` 或归错，所以主流程应只走 tag push；
  - 刚发布的这个 run 在生成 ledger 时可能还没结束/尚未出现在 `gh run list`，建议允许传入 `GITHUB_RUN_ID` 作为当前版本 CI 列，避免自引用竞态；
  - `gh` 调用在 Actions 里需要 `GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}`（当前只在 GitHub Release 步骤设置了 `GH_TOKEN`，`npm run test` 里的 ledger 检查是碰巧能过，明确传参更稳）。
- `docs/release-milestones.md` 的 slice 表格含人工描述内容；可先由 job 生成占位/自动填版本、tag、commit、npm、CI run 这些事实字段，描述文字人工补，或保留人工步骤但纳入发布 checklist。

### 2.5 门禁对齐 + 新增 PR/push CI

**问题**：

- 目前只在 tag push 时才第一次跑完整门禁；PR / master push 没有任何 CI（没有 `ci.yml`）。
- release 里跑的是 `npm run test && npm run check`，而文档 §4 的本地发布门禁是 `npm run lint && npm run check:desc && npm run check:mcp-desc && npm test`，另外仓库还有 `bdd:check`、`test:shadow`、`npm run verify`（lint + test + verify-bench）等。`check.mjs` 已包含 desc/mcp-desc/pack/ledger/version/jsdoc/tsc 等很多检查，但 **`npm run lint`、`bdd:check`、`test:shadow` 没有进 release workflow**，`npm run check` 与 `npm run test` 内的 `scripts/check.mjs` 还是重复执行。
- 用 `npm install` 而不是 `npm ci`（33KB 的 `package-lock.json` 已存在），可能改锁文件并拉入浮动依赖。
- `@deepseek-ai/schemastery@3` 是 `continue-on-error` 且浮动 major：CI 每次可能走 shim 或 host 路径，门禁路径不确定。

**调整**：

1. 新增 `.github/workflows/ci.yml`：`on: pull_request` + `push: branches: [master]`，跑：
   - `npm ci --no-audit --no-fund`
   - `npm run lint`
   - `npm run bdd:check` / `npm run test:shadow`
   - `npm run verify` 或至少 `npm test` + `check:desc` + `check:mcp-desc`（`check.mjs` 已涵盖但显式列出便于审计）
2. release.yml 复用同一套门禁定义（可抽 `workflow_call` 可复用 workflow，或者两处调同一个 npm script），避免「本地绿、CI 红」的口径漂移。
3. 改用 `npm ci`；`actions/setup-node` 加 npm cache；把 npm 版本固定（和 Trusted Publishing 的最低版本一起）。
4. 把 `@deepseek-ai/schemastery` 的处理确定化：要么固定精确版本并**失败即报**（不再 `continue-on-error` 静默降级），要么在 CI 中同时跑 shim 与 host 两条路径并各自断言；并记录本次实际走的是哪条（当前 `check-description-budget` 会打印 `local-shim` / `host-projection`）。

---

## 3. P1：安全与发布治理

| 调整 | 说明 |
|---|---|
| Actions 固定到 commit SHA | 主发布流里 `actions/checkout@v4`、`actions/setup-node@v4` 等浮动标签有被改 tag 的风险，改为 `@<sha>`（如用 Dependabot 自动升级） |
| GitHub Environments | 建立 `npm-rc`、`npm-stable`（要求人工 reviewer 仅对 stable / `latest` 开启），Environment 规则限制只允许 `v*` tag 或受保护分支部署 |
| Tag 保护 | 给 `v*` 加 tag protection rule，限制谁能推发布 tag；顺手给 `master` 开分支保护（当前 `Branch not protected`） |
| 最小化 token 暴露 | `NODE_AUTH_TOKEN` 只给发布相关步骤；`contents: write` 只在需要写 Release/回写 ledger 的 job；不要顶层全局开 |
| `publishConfig` 清理 | 当前 package.json 写死 `"tag": "latest"`；明确 rc 由 `--tag rc` 覆盖即可，但建议在文档/检查里确认 else 分支不会意外把 rc 发到 latest（当前 `case "$VERSION" in *-rc*)` 逻辑没问题，但 `*-rc*` 模式较宽松，建议用 semver 预发布判断） |
| 凭据清理 | 迁到 OIDC 后删除仓库 `NPM_TOKEN` secret；过渡期用的 token 用后轮换 |

---

## 4. P2：可靠性与可观测性（建议做）

1. **同一份 tarball 过门禁并发布**：先 `npm pack` 产出 tgz → 验证清单 → `npm publish <tgz>`（避免门禁后 `prepack` 再次执行造成内容不一致）；或用 `npm pack --dry-run` 结果做清单断言（当前只 dry-run，发布时 `prepack` 会重跑 `star-version.mjs` + `check-pack.mjs`，真实产物与校验对象有轻微二次执行差异）。
2. **发布后核对步骤自动化**：`npm view <pkg>@<ver> gitHead/dist.attestations/dist-tags` + `gh release view`，结果写入 Job Summary；失败让 run 变红。
3. **Job Summary 增强**：当前只写 4 行；补充 tag commit、npm 版本/标签、Release URL、provenance 是否生成、CI run 链接、实际走的 schema 路径。
4. **registry 传播轮询**：publish 后到 `npm view` 可查可能有延迟（之前本机就遇到过），后置校验和 dist-tag 同步都要带重试（dist-tag 步骤已有 6×30s 重试，可复用同一模式）。
5. **dist-tag 卫生**：`next=0.27.2` 已陈旧，`rel-*` 历史标签一大堆；主发布流下定义清楚：
   - `latest` 只由正式版推进；
   - `rc` 只指向最新 RC；
   - 是否保留/清理 `next`、`rel-*` 要写成规则（npm dist-tag 是单指针，“保留最近 3 个 rc”只能在 registry 版本历史上体现，不是靠 dist-tag）。
6. **发布文档更新**：[release-milestones.md](</e/test/rewrite-agently/mine-dsh-plugins/dsh-windows-parallel-mcp/docs/release-milestones.md>) §4 当前是「本地例外阶梯」写法，主发布流确定后需要改成 CI-first 的步骤（去掉“从本机发布”的说明，写清凭据方式、回写由 workflow 完成）。

---

## 5. 推荐的目标主流程

```
1. PR / 合并到 master
   └─ ci.yml：npm ci → lint → bdd:check/test:shadow → npm test（含 check.mjs 全部门禁）
2. 发布准备（本地或「prepare」workflow）
   ├─ node scripts/bump-version.mjs <version>
   ├─ node scripts/add-changelog.mjs（10 语 CHANGELOG）
   ├─ 门禁复跑：lint + check:desc + check:mcp-desc + npm test（或 npm run verify）
   ├─ commit：chore(release): <version> — <摘要>
   └─ annotated tag：v<version>（打在发布提交上）
3. git push origin <branch> && git push origin v<version>   ← 唯一主触发
4. release.yml（tag push）
   ├─ 版本对齐 + tag 落点断言
   ├─ npm ci（锁文件）+ 固定 schemastery 版本
   ├─ 完整门禁（与 ci.yml 同一套 script）
   ├─ npm pack（产出并校验 tarball）
   ├─ npm publish（Trusted Publishing OIDC；rc → --tag rc；正式 → --tag latest；--provenance --access public）
   ├─ 收尾（幂等、可重跑补齐）：dist-tag → GitHub Release → 发布后 gitHead/attestation 校验
   └─ 记录：release-ledger.mjs 重新生成 → commit & push（或 bot PR）
5. 人工核对：npm / tag / Release / ledger 四栏一致
```

---

## 6. 优先级落地清单

| 优先级 | 改动 | 涉及位置 | 验收 |
|---|---|---|---|
| P0 | 修凭据（先确认已更新的 `NPM_TOKEN` 真能过 CI；迁移到 OIDC） | repo secrets / npmjs.com Trusted Publisher / [release.yml](</e/test/rewrite-agently/mine-dsh-plugins/dsh-windows-parallel-mcp/.github/workflows/release.yml) | 下一次发布 run 的 `npm publish` 绿，`dist.attestations` 非空 |
| P0 | 拆分幂等条件：收尾步骤在版本已存在时也能补跑 | release.yml 第 ⑥⑦⑧ 步 | 人为在 publish 后制造一次失败再重跑，Release 与 dist-tag 可补齐 |
| P0 | 发布后回写 ledger | release.yml + [release-ledger.mjs](</e/test/rewrite-agently/mine-dsh-plugins/dsh-windows-parallel-mcp/scripts/release-ledger.mjs>) | 发布后在 master 上 `npm run check` 的 ledger 断言保持绿 |
| P0 | 新增 `ci.yml` + 统一门禁口径 | `.github/workflows/ci.yml` / [package.json](</e/test/rewrite-agently/mine-dsh-plugins/dsh-windows-parallel-mcp/package.json>) | PR 与 push master 触发；lint/bdd/shadow 全进 |
| P1 | Environment 审批 + tag 保护 + Actions 钉 SHA | GitHub 设置 / release.yml | stable 发布需人工批准；非维护者不能推 `v*` |
| P1 | `npm ci` + 固定 schemastery + 固定 npm 版本 | release.yml / ci.yml / package.json | 两次 run 的依赖解析与门禁路径一致 |
| P2 | 同一 tarball 发布、发布后核对、Summary 增强、dist-tag 卫生、文档改 CI-first | release.yml / docs | Summary 含 gitHead/attestation/Release 链接 |

---

## 7. 当前这一次的遗留状态

- **代码/标签/Release 已经齐**：`v0.37.0-rc.1` tag、`0.37.0-rc.1` npm 版本、prerelease Release 都已完成；但它**不是 CI 发布**的，没有 provenance，ledger 里标的是 failure run #49951738198。
- **NPM_TOKEN 已于 02:16Z 更新**，本机用干净 npm 环境验证过可认证；但**还没有一次 tag push 的真实发布验证过修复后的 CI**。
- 由于 rc.1 已存在于 npm，**重跑 #49951738198 只会跳过 publish 与 Release，不能证明 CI 修复生效**；验证应放在下一个版本（`0.37.0-rc.2` 或正式版）。
- 因此建议顺序是：先做上表 P0 里的「凭据确认 / 收尾幂等 / ledger 回写」三项，再切到 tag push 主流程发布 `0.37.0-rc.2`；如果时间紧，至少先让 `0.37.0-rc.2` 走一次 CI 验证凭据，同时把回写放到第二刀。
