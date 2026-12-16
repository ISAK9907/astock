# policy/ —— 政策解读子系统（与看盘网页/日更完全独立）

## 边界（2026-11-28 拆分）

这个目录是**自成一体的子系统**。它和 `astock/` 根目录下的日更看板、持仓计划台**不共享任何运行数据**：

| 方向 | 情况 |
|---|---|
| 本目录 → 看盘网页 | ❌ 不读、不写任何看板/计划台文件（`astock-dashboard.html`、`plan.html`、`pa7k3f.json`、`holdings.local.json`、`stock-gate.json`、`plan-data.json`…） |
| 看盘网页 → 本目录 | ❌ 不读本目录任何文件；`deploy-pages.mjs` 的 `FILES` 清单里也没有本目录的任何内容（政策数据不上公开仓库） |
| 日更流水线 | ❌ `daily-update.mjs` 的步骤表里没有政策步骤 |
| 共享代码 | ⚠️ 只 import 上级三个**只读**库：`../holidays.mjs`（交易日历）、`../grade.mjs`（强/中/弱/微 等级表）、（如需）`../lock.mjs` |
| 调度 | ✅ 独立槽：`scheduler-daemon.mjs` 的 `policy` 项 → `run-policy.cmd`，**每 15 分钟，08:00–22:40，含周末**。不再挂在 `run-catchup.cmd` 里（那个窗口 16:40 就关了，会漏掉盘后通稿） |
| 日志 | 独立：`policy/policy-watch.log` |
| 提交 | 独立：改动本目录时只提交 `policy/**`，不要顺手带上 `astock-dashboard.html` / `version.json` |

## 文件

### 在线探测与推送
| 文件 | 作用 |
|---|---|
| `policy-watch.mjs` | 主程序。五源探测（gov.cn 要闻 / 证监会 / 部委 6 站 / gov.cn 发布会 / **新浪 7×24 实时快讯**）→ 命中才取正文 → 抽「议题/措施/新说法/配对件」→ 打分 → 够重要才推微信 |
| `policy-brief.mjs` | 六段简报（≤350 字），五标签：首次出现 / 提法升级 / 删除转向 / 位次变动 / 量级变化 |
| `policy-brief-schema.json` | 语义库：`toolWords` / `signalWords` / `marketPhrase` / `pressWhitelist` |
| `policy-brief.md` | 简报人读模板（说明文档，不是产物） |

### 语料采集与分级
| 文件 | 作用 |
|---|---|
| `corpus-fetch.mjs` | 会议通稿采集。滚动窗口 JSON + `content_id` 枚举；`extractBody`（限定 `div.pages_content`）、`meetingType`、`dateFromHtml`（电头补年份）、`pubFromHtml`（分钟级时点） |
| `corpus-fetch-dept.mjs` | 部委/交易所 7 站采集（央行/财政部/发改委/统计局/上交所/外汇局/证监会）；`kindOf()` 四档：贯彻类 / 规则类 / 数据发布类 / 其他 |
| `corpus-calibrate.mjs` | `content_id` 增速逐月校准（会漂移：2024 约 140/天、2025 约 133/天、2026 约 100/天） |
| `corpus-add-urls.mjs` | 按已知 URL 直抓（补历史用；id 枚举在稀疏区间会被限速） |
| `corpus-reparse.mjs` | 重抓已入库篇目并重算日期 |
| `corpus-tag.mjs` | 按 `corpus-taxonomy.json` 打标：层级 / 是否经济主题 / 议题 / 关键词分层。**不要加 `--stat`，那会只统计不写回** |
| `corpus-taxonomy.json` | 语义库的「层级」定义：L1 中央决策层 … L5 官媒，各带 `grade`（强/中/弱/微/微） |
| `corpus-analyze.mjs` / `corpus-index.mjs` / `corpus-replay.mjs` | 分析报告 / 分级索引 / 全历史盲回放（验证阈值用） |

### 实时快讯（2026-11-28 新增）
官方源是「发稿后才收录」的：2024-09-24「一行一局一会」发布会 09:00 开讲、通稿 **18:51** 才发，
只靠官方源要等到收盘后 3 小时才知道。`probeSinaLive()` 补的就是这段空白。

| 要点 | 做法 |
|---|---|
| 源 | `https://zhibo.sina.com.cn/api/zhibo/feed?page=1&page_size=20&zhibo_id=152&tag_id=0`（需 `Referer: https://finance.sina.com.cn/`）。只返回最近 100 条 ≈ **55 分钟**，所以扫得勤（15 分钟一轮） |
| 粗筛 | `sinaLiveHit()`：只留政策/金融词（降准/降息/平准/汇金/中长期资金/资本市场/股市/证监会/央行/房贷/房地产/存款准备金/再贷款…）。地震、外盘杂讯靠这条挡掉 |
| 聚合 | `burstOf()`：按时间排序后相邻间隔 >20 分钟就断成另一件事。一场发布会碎成几十条，不聚合会推出七八条重复消息 |
| 事件类型 | 含「发布会/吹风会/答记者问」且不是「将于…举行」→ `发布会`（与官方源共用 `<date>-发布会` 这个 key，先到先推、官方通稿后到不重推）；其余 → `快讯`（key 带时刻 `<date>-快讯-HHMM`） |
| 断点 | `policy-sina.json` 只记 `lastAt`，每轮只处理新条目。**`--dry` 与 `--cands` 不推进断点**，否则调一次试跑就把当天的实时条目吃掉了 |
| 不覆盖时间 | 候选带 `liveNow:true`，`buildEvent` 不会用正文里的「X时举行」覆盖真实发生时刻 |
| 放宽锚点 | `anchorSentences(text, true)`（`ANCHOR_WIDE`）：会上真正有分量的句子往往不带「资本市场」四个字（「下调存款准备金率0.5个百分点」），用窄口径会被整句过滤、数字牌 0 分。**只对发布会/快讯生效，会议通稿口径不变**（11-27 锚点句仍是 8 句、83 分） |

### 财税政策纳入金融相关（2026-12-16）

**问题**：12-14 财政部等三部门发布「2027-01-01 起小汽车等 5 个品目消费税征收环节后移」公告，官媒稿 5 条全部被挡：锚点只认「资本市场」字样（财税公告一句都没有）、`agendaMarket=false`、`aShareRelevant=false`，最后总分 32（微）不推。

**做法**：

| 环节 | 新规则 |
|---|---|
| 词表 | `TAX_WORDS`（消费税/增值税/个税/关税/车辆购置税/契税/…）+ `TAX_ACTION`（调整/改革/征收/后移/下划/减半/免征/退税/新政/加计扣除/起征点/…）；`isTaxPolicy()` 要求「税种词 AND 动作词」同时命中 |
| 锚点句 | `anchorSentences()` 放行 `isTaxPolicy(s)` 的句子（此前只认 `MARKET`） |
| 相关闸 | `aShareRelevant()` 放行 `parts.some(isTaxPolicy)`，不再要求「资本市场」字样 |
| 打分 | `buildEvent()` 新增 `taxAction`（财税词+动作词 且 标题/正文含 财政部/税务总局/国务院/全国人大/海关总署/两部门/三部门/四部门），`scoreEvent()` 满足时 **+15 分**（`out.tax`） |
| 推送 | `shouldPush()` 新增：财税档出现且总分 **≥55** 即推（不是 70）——公告类官媒没有「听取/研究/审议」议程动词，agenda 只拿 8 分 |

**仍然不推的**：「对美加征关税」这类纯贸易战（税种词有、动作词无）；转发类快讯（17 分「微」，且 `shouldPush` 的 70 分门槛挡）。

**实测（2026-12-16 回放 5 条真实稿）**：12-14 两条官媒 57（中）→ 推；12-15 两条官媒 77（强）→ 推；12-14 快讯 17 → 不推。已补推 12-15 一条。
单测：`node .shot/test-policy-watch.mjs`（80 通过 / 0 失败，含 8 条财税用例）。

### 按场聚合（2026-11-29 新增，解决「太碎」）

**问题**：实时源接上以后仍然推不出来。把 924 通稿拆成 5 条模拟快讯逐条判分，得 47/47/49/52/37 分，
**一条都过不了 55 的门槛**——快讯按部委级算基础分只有 24，一条只带一个数字凑到 47–52 就到顶；
而同一批话合成 17369 字全文能判 99 分。**差别不在内容，在「一次判多少字」。**

**做法**：同一场会的快讯先攒起来，整场重新判分。

| 要点 | 做法 |
|---|---|
| 归场 | `liveSessionOf(text, date)`：含「国新办/国务院新闻办/新闻发布会/政策例行吹风会/吹风会/答记者问/一行一局一会/`<部委名>`…发布会」→ `<date>-发布会`；「将于…举行」是预告不算。**不用光秃秃的「发布会」**，否则「某公司新品发布会」也会被攒进来 |
| 累积 | `policy-live-agg.json` 按日期存当天已见条目，同一秒同一条去重；只留最近 3 天 |
| 判分 | `pressSessionCandidate()` 把当天累积的全部文本拼成一个候选（`aggCount` = 条数），走原来的 `buildEvent` |
| 推送 | 分数过门槛就推；**分数再上一个档就推一次升级版**。档位 `pushBand()` = 55 / 70 / 85 三道 → 一场会最多推 3 次。单条事件（`aggCount < 2`）永远只推一次 |
| 抬头 | 聚合版标 `· 实时聚合 N 条`，与官方通稿区分开 |
| 与官方源的关系 | 共用 `<date>-发布会` 这个 key。实时先推了，官方 18:51 的完整版**不会重推**（同一件事已告知过） |

**924 仿真结果**（`.shot/sim-day.mjs --hypo-realtime`，时刻是假设值、句子出自真实通稿）：

| 时刻 | 发生了什么 | 决策 |
|---|---|---|
| 09:12 | 降准 0.5 个百分点 | — |
| 09:15 | | **✅ 推（中 60 分）** |
| 09:28 / 10:05 / 10:40 | 降房贷 / 互换便利 5000 亿 / 回购再贷款 3000 亿 | 已推过，跳过 |
| 11:15 | 证监会中长期资金入市 | **✅ 推升级版（60 → 74 分）** |
| 18:51 | gov.cn 官方通稿（99 分） | 已推过，跳过 |

对比：只有官方源时 **19:00 才推（滞后 9 小时 50 分、已收盘）**；接实时源但逐条判分 **0 条**。

### 数据（多数已 gitignore，含 gov.cn 原文，不进公开仓库）
`corpus.jsonl`（会议语料）、`press-corpus.jsonl`（发布会语料）、`dept-corpus.jsonl`（部委发文）、
`*-meta.json`（规模统计）、`policy-events.jsonl`（事件台账）、`policy-watch.json`（推送去重/配额状态）、
`policy-text-<eventKey>.txt`（正文缓存，按 eventKey 不按日期）、
`policy-sina.json`（实时快讯断点，运行时状态）、`policy-live-agg.json`（按场聚合累积，运行时状态）。

## 常用命令

```bash
node policy/policy-watch.mjs --dry            # 只判分不推送
node policy/policy-watch.mjs --cands          # 只列探测到的候选，核对信源
node policy/policy-watch.mjs --replay 2024-09-24 --dry   # 离线回放某天
node policy/policy-watch.mjs --cands | grep 新浪   # 只看实时快讯源抓到什么
node policy/corpus-replay.mjs                 # 全历史盲回放，看阈值是否零假阳
node policy/corpus-tag.mjs && node policy/corpus-index.mjs   # 打标 + 重建分级索引
```

## 红线

1. 简报 ≤350 字；`formatPushWithBrief` 的 fallback 保留。
2. 回放传参必须写 `--event-json=<file>`（`=` 形式），空格形式会被静默漏掉、退回读上一次事件。
3. 正文缓存按 `eventKey`，不能按日期（同日双稿会互相覆盖）。
4. `toolWords` 里不许塞「止跌回稳」这类信号词 —— 会污染「是不是新说法」的 4-gram 口径；信号词放 `signalWords`。
5. 阈值 55 / 70 与四档时段不要随手改；改了必须跑 `corpus-replay.mjs` 看假阳性。
6. `eventKey` 会被拼进 `policy-text-<key>.txt` 的**文件名**，里面**不能有冒号**（Windows 文件名不允许）。
7. 放宽锚点（`ANCHOR_WIDE`）只许用在这两类实时源上；会议通稿一旦放宽，11-06 那种纯表态会被判成 B 类。
