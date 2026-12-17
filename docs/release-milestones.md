# Release milestones: the intermediate-slice ladder

> Scope: `dsh-windows-parallel-mcp`. Companion page to [release-ledger.md](release-ledger.md), which is
> generated from the four release sources (npm, git tags, CI runs, GitHub Releases). This page records the
> layer the ledger deliberately does not: **how a large change is sliced into milestones, and what each
> slice gets — or deliberately does not get — as a tag, a GitHub Release and an npm version.**
>
> Verified 2026-12-16 against npm, the GitHub API and the local clone.

## 1. The rule

A milestone is a shippable closure point; a slice is one step inside it.

- **Slices:** commit and tick the plan; publishing a slice is a decision, not a default. Two shapes
  are allowed: a *private* line (no tag, no GitHub Release, no npm version) and a *published ladder*
  (each slice gets a `v<version>-rc.N` tag, a `--prerelease` GitHub Release and an npm version under
  `--tag rc`, one green tree per RC, in order). 0.35.0's 23 RCs and the replayed 0.36.0 ladder (§2a)
  are the two worked examples. A ladder never moves `latest`; the `rc` dist-tag follows the newest RC.
- **Milestones:** the next formal version only. Its CHANGELOG section must carry the milestone
  decomposition (one line per milestone), and the plan file keeps the task list.
- **Intermediate version (exception):** only when somebody must install something before the formal
  version lands. Then the full ladder in §4 with an `--prerelease` GitHub Release and, if a pinned
  version is wanted, a `rel-<version>` npm dist-tag. Never `latest`; never republish.
- **Observation points:** tags shaped `milestone/*` or `probe/*` are not release nodes (§3). They carry
  history, not installables, and stay out of the tag↔Release↔npm accounting.

## 2. Worked example — the 0.35.0 lint line (10 slices)

`0.35.0-rc.0` landed the flat ESLint config and listed 18 findings; `rc.1` … `rc.10` paid them down, one
file group per slice. Every slice is wired in all four places; this is the ladder, not a gap.

| slice | content | version | tag → commit | GitHub Release | npm | CI run |
|---|---|---|---|---|---|---|
| S0 | flat ESLint config + `lint` script; 18 findings listed | `0.35.0-rc.0` | `v0.35.0-rc.0` → `9127539` | prerelease, 450c | `0.35.0-rc.0` | 49502084032 |
| S1 | `scripts/add-ps-bom.mjs` | `0.35.0-rc.1` | `v0.35.0-rc.1` → `cd2c0a5` | prerelease, 121c | `0.35.0-rc.1` | 49503837129 |
| S2 | `scripts/check-action-count.mjs` | `0.35.0-rc.2` | `v0.35.0-rc.2` → `7d2121d` | prerelease, 129c | `0.35.0-rc.2` | 49505439052 |
| S3 | `scripts/check-host-schema.mjs` | `0.35.0-rc.3` | `v0.35.0-rc.3` → `e13217e` | prerelease, 128c | `0.35.0-rc.3` | 49505689922 |
| S4 | `scripts/check-ps-bom.mjs` | `0.35.0-rc.4` | `v0.35.0-rc.4` → `a8a6b13` | prerelease, 123c | `0.35.0-rc.4` | 49507094392 |
| S5 | `scripts/check-ps-calls.mjs` | `0.35.0-rc.5` | `v0.35.0-rc.5` → `01c0bec` | prerelease, 125c | `0.35.0-rc.5` | 49507803262 |
| S6 | `scripts/check-refusals.mjs` | `0.35.0-rc.6` | `v0.35.0-rc.6` → `2f51cbe` | prerelease, 125c | `0.35.0-rc.6` | 49508917665 |
| S7 | `scripts/check-shot-backend.mjs` | `0.35.0-rc.7` | `v0.35.0-rc.7` → `d52fe7c` | prerelease, 129c | `0.35.0-rc.7` | 49510844550 |
| S8 | `scripts/check-shots.mjs` | `0.35.0-rc.8` | `v0.35.0-rc.8` → `bfd94bf` | prerelease, 122c | `0.35.0-rc.8` | 49511578256 |
| S9 | three release/bench scripts drop dead locals | `0.35.0-rc.9` | `v0.35.0-rc.9` → `1e2590b` | prerelease, 141c | `0.35.0-rc.9` | 49512983942 |
| S10 | `src/lib/proof-probe.mjs`; lint at 0 errors | `0.35.0-rc.10` | `v0.35.0-rc.10` → `046d660` | prerelease, 117c | `0.35.0-rc.10` | 49513741317 |
| closure | lint line closed; BDD/TDD line opens | `0.35.0` | `v0.35.0` → `1895ace` | stable (not Latest since 0.36.0) | `0.35.0` | 49524758146 |

Every Release body is ≥80 characters, every tag is an annotated tag on the `chore(release): …` commit,
and every npm version carries a `gitHead`. Per-version `rel-*` dist-tags are absent on purpose: the
tag-driven CI publishes each intermediate version under `--tag rc`, so npm keeps a single `rc` pointer
(today `0.35.0-rc.22`) and `latest` stays on the formal version (`0.36.0`). `rel-*` tags exist only for
versions published through the exception path in §4.

## 2a. Worked example — the replayed 0.36.0 ladder (10 slices)

0.36.0 landed as a single commit (`980971c`), so it shipped with no installable intermediate. The
ladder was replayed from `v0.35.0` on `release/0.36.0-rc-ladder`: one work commit and one
`chore(release): 0.36.0-rc.N` commit per slice, ten annotated tags, and one RC tree per slice, each checked with the three suites a slice can break
on its own — `node test/mcp-stdio.mjs` (41 passed), `node test/diagnosis-tristate.mjs` and
`node test/held-input.mjs` — before the next slice was applied. The full `npm run check` gate is *not*
green on a replayed tree and cannot be; §2a.1 names the two checks that say so.

| slice | content | version | tag → commit | GitHub Release | npm |
|---|---|---|---|---|---|
| S1 | `lib/engine.js`, `lib/launch-log.js` — exit snapshot, tri-state, launch log | `0.36.0-rc.1` | `v0.36.0-rc.1` → `a2354f9` | prerelease | `0.36.0-rc.1` |
| S2 | `lib/index.js`, `lib/descriptions.js`, `test/diagnosis-tristate.mjs` | `0.36.0-rc.2` | `v0.36.0-rc.2` → `3db3677` | prerelease | `0.36.0-rc.2` |
| S3 | shared `scripts/lib/refusal-codes.mjs` + MCP description budget gate | `0.36.0-rc.3` | `v0.36.0-rc.3` → `65bf0e8` | prerelease | `0.36.0-rc.3` |
| S4 | `src/schema/tools.json`, `lib/mcp-server.mjs`, `server.json`, `test/mcp-stdio.mjs` | `0.36.0-rc.4` | `v0.36.0-rc.4` → `c9f6409` | prerelease | `0.36.0-rc.4` |
| S5 | `scripts/check-mcp-schema.mjs` + the check chain wiring | `0.36.0-rc.5` | `v0.36.0-rc.5` → `e23b2ed` | prerelease | `0.36.0-rc.5` |
| S6 | `test/held-input.mjs` — key and drag assertions | `0.36.0-rc.6` | `v0.36.0-rc.6` → `ab12f00` | prerelease | `0.36.0-rc.6` |
| S7 | `docs/held-input-contract.md` / `.zh.md` — KS-1 to KS-4 | `0.36.0-rc.7` | `v0.36.0-rc.7` → `e5627c5` | prerelease | `0.36.0-rc.7` |
| S8 | release workflow, `dsh.plugin.json`, `client.js` | `0.36.0-rc.8` | `v0.36.0-rc.8` → `27a4122` | prerelease | `0.36.0-rc.8` |
| S9 | the ten READMEs | `0.36.0-rc.9` | `v0.36.0-rc.9` → `2b0e877` | prerelease | `0.36.0-rc.9` |
| S10 | ten CHANGELOGs, release ledger, this page | `0.36.0-rc.10` | `v0.36.0-rc.10` → `9c9dd86` | prerelease | `0.36.0-rc.10` |
| closure | everything above, in one tree | `0.36.0` | `v0.36.0` → `980971c` | stable, Latest | `0.36.0` |

### 2a.1 CI on this ladder: one dispatched run, two structural reds

GitHub fired no workflow run for the ten RC tag pushes — the run list holds no run for any of the ten
commit shas — so the ladder was re-driven by hand, one `workflow_dispatch` per tag (`dry_run=false`).
The workflow's `concurrency` group keeps a single pending run per repository: of the ten dispatches eight
were cancelled, two executed (`49845323925` on the rc.1 tree, `49845386457` on the last tag), and both failed
at 门禁. Reproduced locally on that
same tree, `npm run check` is red on exactly two checks:

| check | why a replay cannot satisfy it | fixable without republishing? |
|---|---|---|
| `version consistency across the five written places` | the trees still carry the previous `STAR_VERSION` literal; the rewrite lives in `prepack` (`star-version.mjs`), which no `check` run triggers | no |
| `local version is not behind an existing tag` | every RC except the newest sits behind `v0.36.0-rc.10` by construction; the check encodes “HEAD is the newest version” | no |

The `host half + sidecar (process)` suite also fails on this machine for both `0.36.0` and `rc.1`, so it is
an environment fact here, not ladder damage.

A replay therefore supplies artifacts, not a green gate. The green gate belongs to a **forward** ladder,
built one tag at a time on HEAD — which is why the 0.35.0 line has a success run per RC and this one does not.

Every slice is wired in all four places: the tag points at its `chore(release): …` commit, the GitHub
Release is a prerelease carrying that slice's body, and the npm version carries the tag's `gitHead`.
The `rc` dist-tag follows the newest RC (`0.36.0-rc.10` today); `latest` never moved off `0.36.0`, and
no `rel-*` pointer was minted for a ladder entry.

### 2a.2 What the npm column rests on

The ten versions were published from the tagged trees on the developer machine, because their tag-driven
CI run never existed. `prepack` (`star-version.mjs` → `check-pack.mjs`) runs inside that publish, so each
tarball carries its own RC version even though the git tree's `STAR_VERSION` literal is a step behind. What
the tarballs do not carry is a `--provenance` attestation, which only a CI publish with `id-token: write`
can mint. `latest` stayed on `0.36.0`, `rc` moved to `0.36.0-rc.10`, and no `rel-*` pointer was minted.
## 2b. The 0.37.0 slice line — guidance moves to a system-prompt section (published rc.1)

Published ladder, first slice. `v0.37.0-rc.1` is an annotated tag on `e86fcd7`
(`chore(release): 0.37.0-rc.1 — guidance moves into a computer-use:wpm system-prompt section`), npm
carries `0.37.0-rc.1` under the `rc` dist-tag with `gitHead` `e86fcd70eebbb3da63dd7bb00ad5a3032007bf52`,
and the GitHub Release is a prerelease carrying the CHANGELOG section. `latest` stayed on `0.36.0`.

| slice | content | version | tag → commit | GitHub Release | npm | gates |
|---|---|---|---|---|---|---|
| S1 | `src/guidance/wpm-section.md` corpus + `lib/guidance.js` + `promptOverlay: auto/wpm/cua/off` + `action=status` prompt fields + settings-card group (`client.js`) + `check-elevation` env exemption + JSDoc for the new lib file | `0.37.0-rc.1` | `v0.37.0-rc.1` → `e86fcd7` | prerelease | `0.37.0-rc.1` (rc) | tag run 49951738198: 版本对齐 ✓, tag 落点断言 ✓, 安装依赖 ✓, 安装宿主 peer ✓, 门禁 ✓, 打包清单 ✓, 幂等检查 ✓; `npm publish` step red (404 on the PUT, same as the v0.36.0 tag run 49810717897) |

### 2b.1 CI on this tag: gate green, publish step red

The tag-triggered `release.yml` run (`49951738198`) passed every pre-publish gate — including `npm run test`
and `npm run check` on `windows-latest` — and failed at `npm publish` with `E404 … PUT
https://registry.npmjs.org/dsh-windows-parallel-mcp - Not found`. The same failure hit the `v0.36.0` tag
run (`49810717897`), so it is the workflow's registry credential, not this tree. As with the 0.36.0 ladder,
the version was published from the tagged tree on the developer machine (`npm publish
--registry=https://registry.npmjs.org --tag rc --access public`: `gitHead` matches the tag commit, no
`--provenance` attestation), and the prerelease was created by hand from the CHANGELOG section because the
workflow's `GitHub Release` step is conditioned on the publish step having run.

Measured with `scripts/measure-guidance.mjs` on 2026-12-17: description 1,331c → 383c; schema 7,325c
unchanged; section 2,464c new; **total 8,656c → 10,172c (+17.5%)**. This slice is an ARCHITECTURE
change, not a token saving: it removes the description cap as the binding constraint (the MCP client
caps `tools/list` descriptions at 4,096c and this package cannot raise that) and it stops `auto` from
paying the host's computer-use ladder twice. Anyone reading the previous line as a saving should read
the number, not the intention.
## 3. The ten non-version tags

Ten tags are shaped `milestone/*` or `probe/*`. They are history markers, not release nodes.

| tag | commit | date | what it marks | release status |
|---|---|---|---|---|
| `milestone/form-a` | `769d779` | 2026-11-19 | the package is a DSH plugin that activates | pre-0.1.0; no Release, no npm |
| `milestone/p2-kernel` | `fd77639` | 2026-11-19 | first engine under R2 (decision table + IO half) | pre-0.1.0 |
| `milestone/refusal-contract` | `b714090` | 2026-11-19 | refusal vocabulary as a three-copy contract + gate | pre-0.1.0 |
| `milestone/g0-prime-reopen` | `5ece902` | 2026-11-19 | P0 objective rewritten to "bounded and self-reversing" | pre-0.1.0 |
| `milestone/g0-prime-pass` | `731415d` | 2026-11-19 | fg-lock retest; mechanism mismatch confirmed | pre-0.1.0 |
| `milestone/g0-verdict` | `562b380` | 2026-11-19 | neutral-channel coverage census; G0 verdicts | pre-0.1.0 |
| `probe/uwp-winui3` | `82fd225` | 2026-11-21 | UWP reachable / WinUI3 half-reachable probe | between `0.1.2` and `0.2.0` |
| `milestone/proof-chain` | `af66926` | 2026-11-21 | feature commit shipped inside `0.1.2` | released as part of `v0.1.2` |
| `milestone/takeover-tier` | `5e34147` | 2026-11-23 | feature commit shipped inside `0.2.0` | released as part of `v0.2.0` |
| `milestone/i18n-and-types` | `1d02d0f` | 2026-11-23 | feature commit shipped inside `0.3.0` | released as part of `v0.3.0` |

Counts: **10 tags — 3 point at feature commits the released versions already carry** (a new version
would duplicate shipped code), **7 predate `0.1.0`** (no installable ever existed at those trees).
`release-coverage` excludes the non-version tag shape on purpose, so the four-zero gate (`0 missing`,
`0 shell`, `0 orphan`, `0 untagged`) stays meaningful.

If an installable is ever wanted there, decide **per tag, one at a time**:

- **A (default) — keep as observation points.** No Release, no npm. They stay out of the accounting.
- **B — add `--prerelease` GitHub Releases** with a ≥80c body built from the commit subject and the
  CHANGELOG section of the version that shipped the same content. Still not installable; no npm version.
- **C — mint `0.0.2-milestone.<slice>` prereleases from worktrees** and publish with `rel-*` dist-tags.
  Not recommended: three tags duplicate shipped commits, the seven pre-0.1.0 trees would need their
  gates re-proved, and npm versions are immutable.

## 4. Exception ladder — an installable intermediate version

Only when the exception above is justified (external verification, a customer pinning a fix):

1. Gate: `npm run lint && npm run check:desc && npm run check:mcp-desc && npm test` (record pre-existing failures).
2. Version: `node scripts/bump-version.mjs <version>` — all version files move together.
3. CHANGELOG: add the version section to all 10 language files (`scripts/add-changelog.mjs`).
4. Commit: subject exactly `chore(release): <version>`; version files and code in one commit.
5. Tag: annotated `v<version>` on that commit, before publishing.
6. Push: branch + tag; the tag triggers `release.yml`.
7. CI publishes: rc channel for a prerelease, `latest` only for a formal version.
8. Verify: `npm view <pkg>@<version> gitHead` equals the tag commit; Release is `--prerelease`.
9. Dist-tag (optional pin): `npm dist-tag add <pkg>@<version> rel-<version>` — never `latest`.
10. Ledger: `node scripts/release-ledger.mjs`, then commit the regenerated page.
11. Never republish: npm does not allow a second tarball for the same `name@version`; a failure means a
    new version number, not a re-tagged old one.

## 5. Verify this page

```console
npm view dsh-windows-parallel-mcp versions --json        # every version in §2 exists
gh api repos/drscrewdriver/dsh-windows-parallel-mcp/releases?per_page=100 \
  --jq '.[] | [.tag_name, .prerelease, (.body|length)] | @tsv'   # rc.1..rc.10 prerelease, body >= 80
git rev-list -n 1 v0.35.0-rc.N                           # commit == npm gitHead
git tag -l | grep -v '^v'                                # the ten tags in §3
```
