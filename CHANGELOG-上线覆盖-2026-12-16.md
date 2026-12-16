# 2026-12-16 线上看板「功能消失」两次事故 & 永久修正

一天内同一症状出现两次（图表默认窗口 / 表格适配 / 事件常识 等整批功能没了），根因不同，但都是「**写入方覆盖了更新的产物**」。

## 事故 A（15:30 发现）：云端用**旧源码**重建，覆盖了本机新页面

- 现象：点开 App，默认 5 日分时、60 根日 K、四图联动等全没了。
- 原因：GitHub Actions「盘后日更」在 11:20 跑了一次（本机 15:40 的日更还没到，「今天是否跑过」判断为没跑 → 云端接手）。
  云端用**仓库里**的源码重建看板。而本机源码（table-fit.js、candles.js、intraday-zoom.js、build-dashboard.mjs…）
  从 10 月底起就没同步过仓库 —— 仓库里是旧版，于是重建出来的是旧页面。
- 当时修复：把源码全部同步到仓库（push-source，199 个文件）+ 两个 workflow 加「看板完整性闸门」。
- **漏洞**：源码同步靠人手跑 `push-source`，下次改完源码忘了同步，事故照样重演。

## 事故 B（21:12 发现）：`push-source` 把本机**过期的 index.html** 推上去，覆盖刚部署的新页面

- 时间线：18:34 `deploy-pages.mjs` 部署新页面（index.html 706 KB，功能齐全）；
  18:36 `push-source.mjs` 同步源码时，把本机一个 **10-30 的旧 index.html（682 KB）** 也当成「源码变更」推了上去
  → 远端 index.html 被换回旧版，线上功能一整批消失。
- 原因：push-source 的清单来自 `git ls-files`（全部被跟踪文件），
  而 `index.html` 正好被跟踪、且是本机很久没更新的过期构建产物。构建产物与源码混在同一张清单里，谁后写谁赢。

## 永久修正（已落地）

| # | 位置 | 改动 |
|---|------|------|
| 1 | `push-source.mjs` | 新增 `ARTIFACTS` 清单，**源码同步永不推送构建/部署产物**：`index.html` / `astock-dashboard.html` / `event-triggers.html` / `plan.html` / `version.json` / `automation.json` / `version-plan.json`；另外排除每分钟都在变的运行时状态（`scheduler-daemon.json`、`local-ai/state-ann.json`、`nohup.out`）。改动数 0 时直接返回，不再产生空提交。 |
| 2 | `daily-update.mjs` | 本机部署完成后**自动执行** `push-source.mjs`（`--no-deploy` / CI 时不跑）。以后源码不会再「改了忘了同步」。失败只告警（soft），不影响本次已上线页面。 |
| 3 | `deploy-pages.mjs` | 上线后新增**内容自检**：线上 index.html 必须含 7 个功能标记（`INIT_DAYS` `tblx-wrap` `kmask` `EVKNOW` `htools` `sentChart` `foldbox`），`event-triggers.html` 必须含 3 个（`const KB =` `kbl` `这类事件怎么看`）。缺任一项 → exit 6 并报错，不会「假装部署成功」。 |
| 4 | `.github/workflows/daily.yml`、`premarket.yml` | 完整性闸门从 3 个标记扩到 6 个（+`kmask` `EVKNOW` `htools`），并新增事件触发页闸门（+`const KB =` `这类事件怎么看`）；任一不达标就丢弃本次产物、保留线上旧版。 |
| 5 | 本机 | 删除过期的本地 `index.html`（10-30 的旧文件，已不被任何脚本读取）。 |

## 写入权责（改后）

- `index.html` / `astock-dashboard.html` / `event-triggers.html` / `plan.html` / `version*.json` / `automation.json`：**只**由 `deploy-pages.mjs`（本机）和云端 workflow 写入；`push-source.mjs` 不碰。
- 其余源码（.mjs/.js/.css/.json 数据源）：本机改完 → 部署后自动 `push-source` → 云端下次重建用的是同一套源码。

## 验证（2026-12-16 21:20）

- 线上 `index.html`：`706127` 字节，sha256[:16] `62bf84d3d6c0e198`，7 个功能标记齐全（`INIT_DAYS 2 / kmask 8 / EVKNOW 2 / tblx-wrap 14 / htools 23 / foldbox 7 / sentChart 5`）。
- 连续两次 `push-source`：第二次输出「需上传 0 个 … ✓ 无需同步（源码与远端一致）」，且**没有**再动 index.html。
- `deploy-pages.mjs` 自检：`✓ 内容自检通过（index 7 项功能标记 + event-triggers 3 项）`。
