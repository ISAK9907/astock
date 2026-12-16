// 持仓闸门（客户端）：把用户定的规则变成"点加仓时能不能通过"的判定 + 渲染
//
// 数据来源三个，都是**客户端**的（持仓和交易记录只在手机上，不能上行）：
//   window.GATE        ← stock-gate.json（服务端算好的企稳等级），build-plan.mjs 内联
//   astock.holdings.v1 ← 持仓（同步来的或手输的）
//   astock.exlog.v1    ← 执行记录（每笔加仓的日期与价格，用于判"时空"）
//
// 2026-10-16：企稳判定从「只有个股」扩到「ETF 也算」（用户要求）。规则不变 ——
//   同一套 MA20/不创新低，只回答"能不能在自由落体里补仓"，不预测涨跌。
//
// 规则全部来自用户 2026-10-13 的原话，见 analyze-stocks.mjs 的注释。这里只负责执行，不解释对错。
(function () {
  const G = window.GATE;
  if (!G) return;
  const R = G.rules;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const HKEY = 'astock.holdings.v1', AKEY = 'astock.acct.v1', LKEY = 'astock.exlog.v1';
  const rd = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || JSON.stringify(d)); } catch { return d; } };

  /**
   * 持仓（股数 / 成本 / 赛道）是本机的，但**现价 / 市值 / 盈亏必须用最新收盘**。
   * 用户 2026-10-23 报「持仓计划台的个股信息没更新」——根因就在这里：
   * 存储里存的是**同步那天**的价格，而每天更新的是闸门数据（window.GATE.stocks），
   * 两边从不对齐，于是 ④ 我的持仓停在旧价、⑤ 个股闸门却是新价，同一页给出两个世界。
   * 这里只覆盖价格类字段（price / value / pnl / priceDate），**绝不动 qty / cost / sector**，
   * 免得把用户手工改过的持仓改坏。
   */
  function liveHoldings(raw) {
    const rows = raw || rd(HKEY, []);
    const GG = (window.GATE && window.GATE.stocks) || {};
    const byName = {};
    for (const s of Object.values(GG)) if (s && s.name) byName[s.name] = s;
    if (!Object.keys(byName).length) return rows;
    return rows.map((r) => {
      const s = byName[r.name];
      if (!s || !(s.last > 0) || !(r.qty > 0)) return r;
      const price = s.last;
      const value = price * r.qty;
      const cost = (r.cost ?? 0) * r.qty;
      return Object.assign({}, r, {
        price,
        value,
        pnl: cost ? value - cost : r.pnl,
        priceDate: s.lastDate || null,
      });
    });
  }
  window.GATE_LIVE_HOLDINGS = liveHoldings;

  /**
   * 账户总资产也得跟着现价走。恒等式：总资产 = 现金 + 市值；现金不随价格变，所以
   *   新总资产 = 旧总资产 + (最新市值 − 同步时市值)
   * 不修这个的话，闸门算出来的「占账户 X%」「可投空间」「每档金额」全部用的是旧分母。
   */
  function liveAcct(holdings) {
    const a = rd(AKEY, null);
    if (!a || !a.assets) return a;
    const mv1 = (holdings || []).reduce((s, h) => s + (h.value ?? (h.price ?? 0) * (h.qty ?? 0)), 0);
    const mv0 = a.marketValue ?? mv1;
    const assets = Math.max(0, a.assets + (mv1 - mv0));
    return Object.assign({}, a, {
      assets,
      marketValue: mv1,
      posPct: assets ? (mv1 / assets) * 100 : a.posPct,
    });
  }

  // 赛道归类：用来判「同一赛道 ≤ 40%」这条硬约束。名字必须与持仓里的 name 完全一致。
  // 2026-11-02 清仓 中矿资源 / 科创200ETF，新买 寒武纪（AI芯片）、中证2000ETF、科创50ETF。
// 已清仓的条目保留 —— 万一再买回来，赛道不用重新填。
  // 缺条目会让赛道硬约束**静默跳过**（checkAdd 里 `if (sec && ...)`），比多一条危险得多。
  const SECTOR = { 寒武纪: 'AI芯片', 中韩半导体ETF: '半导体ETF',  比亚迪: '新能源汽车', 中证2000ETF: '中证2000宽基', 科创50ETF: '科创板宽基', 融捷股份: '锂资源', 港股互联: '港股互联', 中矿资源: '锂资源', 科创200ETF: '科创板宽基', 华特气体: '电子特气', 中船特气: '电子特气' };
  // 单只上限：maxSingleUntil 里登记过的（如寒武纪 35% 的 60 天豁免）到期自动失效
  const capOf = (name) => {
    const until = R.maxSingleUntil && R.maxSingleUntil[name];
    const expired = until && Date.now() > Date.parse(until + 'T00:00:00+08:00');
    return expired ? R.maxSingle.default : (R.maxSingle[name] ?? R.maxSingle.default);
  };

  /** 总资产：优先用账户总览，否则用持仓市值兜底 */
  function assets(holdings, acct) {
    if (acct?.assets) return acct.assets;
    return holdings.reduce((s, h) => s + (h.value ?? (h.price ?? 0) * (h.qty ?? 0)), 0);
  }

  /**
   * 判一次加仓能不能执行。
   * @returns {{ok:boolean, blocked:string[], info:object}}
   * 硬约束（任何企稳等级都不放行）与软条件（企稳/时空）分开列，便于告知"卡在哪一条"。
   */
  function checkAdd(name, amount, holdings, acct, log) {
    const A = assets(holdings, acct);
    const val = (h) => h.value ?? (h.price ?? h.cost ?? 0) * (h.qty ?? 0);
    const mv = holdings.reduce((s, h) => s + val(h), 0);
    const thisV = holdings.filter((h) => h.name === name).reduce((s, h) => s + val(h), 0);
    const sec = SECTOR[name];
    const secV = holdings.filter((h) => SECTOR[h.name] === sec).reduce((s, h) => s + val(h), 0);
    const usedTranches = log.filter((r) => r.action === 'add').length;
    const g = Object.values(G.stocks).find((s) => s.name === name);
    const blocked = [];

    // ---- 硬约束：不参与交换 ----
    // 现金底线是**账户级**的最后一道闸门（用户 2026-10-16 的大前提：留 20% 现金应对极端行情）。
    // 为什么单独一条：单只/赛道上限各判各的，几只票分别"没超限"加起来照样能把现金吃光。
    const cashNow = acct?.cash != null ? acct.cash : Math.max(0, A - mv);
    const cashAfter = cashNow - amount;
    if (R.minCash != null && cashAfter < R.minCash * A) {
      blocked.push(`加仓后会跌破现金底线 ${(R.minCash * 100).toFixed(0)}%（现 ${(cashNow / A * 100).toFixed(1)}% → 加完 ${(cashAfter / A * 100).toFixed(1)}%）`);
    }
    if (mv + amount > R.maxTotalPos * A) blocked.push(`总仓位会超过 ${(R.maxTotalPos * 100).toFixed(0)}%（现 ` + (mv / A * 100).toFixed(1) + '%）');
    if (thisV + amount > capOf(name) * A) blocked.push(`${name} 会超过单只上限 ${(capOf(name) * 100).toFixed(0)}%（现 ` + (thisV / A * 100).toFixed(1) + '%）');
    if (sec && secV + amount > R.maxSector * A) blocked.push(`${sec} 赛道会超过 ${(R.maxSector * 100).toFixed(0)}%（现 ` + (secV / A * 100).toFixed(1) + '%）');
    if (usedTranches >= R.tranches) blocked.push(`账户级 ${R.tranches} 档已用完（已执行 ${usedTranches} 次加仓）`);

    // ---- 企稳：无企稳直接不许加 ----
    const soft = [];
    if (!g) blocked.push('没有该标的的闸门数据（stocks.json 里没有）');
    else if (g.level === '微') blocked.push(`企稳「微」—— 仍在创新低或站不上 MA20（已 ${g.streakNoLow} 天不创 20 日新低，需 ${R.stability.弱.minNoLow} 天）`);
    else {
      // 只有企稳等级成立时才谈时空（互相换算：等级决定要求）
      const lastAdd = log.filter((r) => r.action === 'add' && r.target === name).slice(-1)[0];
      const needDays = g.needDays, needGap = g.needGap;
      if (lastAdd) {
        const days = Math.floor((Date.now() - new Date(lastAdd.at).getTime()) / 86400000);
        if (days < needDays) soft.push(`距上次加仓只有 ${days} 天（企稳「${g.level}」要求 ≥ ${needDays} 个自然日的近似值）`);
        const cur = g.last;
        const gap = Math.abs((cur / lastAdd.price - 1) * 100);
        if (gap < needGap) soft.push(`距上次加仓价只差 ${gap.toFixed(1)}%（要求 ≥ ${needGap}%）`);
      }
    }

    // ---- 价格确认：视频《不破不立》「止跌五件事」的最后一步（且要放量），用户定为放行的必要条件 ----
    // 前三条（绿柱变短／底背离／金叉柱翻红）只是黄灯，不拦；只有"收盘站回前一个反弹高点"才放行。
    const fs = fiveSteps(name);
    // ⚠️ 2026-11-03：原来把整句 steps[4].value 塞进标签，被 shortReason 截到 10 个字符，
    //    正好截在数字中间，又紧跟行尾的价格，于是渲染成「价格未确认：收盘 7767.93」。
    //    标签只放短语，具体数值留给卡片里的「止跌五件事」。
    if (fs && !fs.steps[4].ok) blocked.push('价格未确认（止跌第⑤项没放量站回前高）');

    const ok = blocked.length === 0 && soft.length === 0;
    const steps = fiveSteps(name);
    return { ok, blocked: [...blocked, ...soft], steps, info: { level: g?.level ?? '—', needDays: g?.needDays, needGap: g?.needGap, usedTranches, mv, A, thisV, secV, sec } };
  }

  /** 把一条拒绝理由压成一个短标签（人眼扫的是颜色+短语，不是整句） */
  function shortReason(s) {
    if (/企稳「微」/.test(s)) return '仍在创新低';
    if (/现金底线/.test(s)) return '现金不够';
    if (/总仓位/.test(s)) return '总仓位满';
    if (/单只上限/.test(s)) return '单只满';
    if (/赛道/.test(s)) return '赛道满';
    if (/档已用完/.test(s)) return '4档用完';
    if (/距上次加仓只有/.test(s)) return '时间不够';
    if (/距上次加仓价/.test(s)) return '空间不够';
    if (/价格未确认/.test(s)) return '价格没确认';
    return s.slice(0, 10);
  }

  function render() {
    const box = $('pGate');
    if (!box) return;
    const holdings = liveHoldings();
    const acct = liveAcct(holdings);
    const log = rd(LKEY, []);
    const A = assets(holdings, acct);
    const mvNow = acct?.marketValue ?? holdings.reduce((s, h) => s + (h.value ?? 0), 0);
    const cashNow = acct?.cash != null ? acct.cash : Math.max(0, A - mvNow);
    // 可用空间取两条闸门里**更紧的那条**：总仓位上限 / 现金底线（用户 2026-10-16 的大前提）
    const roomPos = A * R.maxTotalPos - mvNow;
    const roomCash = R.minCash != null ? cashNow - R.minCash * A : Infinity;
    const room = Math.max(0, Math.min(roomPos, roomCash));
    const boundBy = roomCash < roomPos ? '现金底线' : '总仓位上限';
    const tranche = Math.round(room / R.tranches);
    const used = log.filter((r) => r.action === 'add').length;

    // 持仓里出现了闸门数据里没有的标的 —— 大概率已清仓。它还在占分母，
    // 会把仓位占比、赛道集中度、「可投空间」全部算错（用户 2026-10-20 卖掉华特/中船后就是这样）。
    const gateNames = new Set(Object.values(G.stocks).map((s) => s.name));
    const unknown = holdings.filter((h) => h.name && !gateNames.has(h.name)).map((h) => h.name);

    let head =
      `<div class="hintbox" style="margin-bottom:9px;line-height:1.8;font-size:12px">` +
      `<b>加仓闸门</b>（你定的规则，工具只执行）：总仓位 ≤ ${(R.maxTotalPos * 100).toFixed(0)}% · <b>现金底线 ≥ ${R.minCash != null ? (R.minCash * 100).toFixed(0) + '%' : '—'}</b> · 单只 比亚迪 ${(R.maxSingle.比亚迪 * 100).toFixed(0)}%/其余 ${(R.maxSingle.default * 100).toFixed(0)}% · 赛道 ≤ ${(R.maxSector * 100).toFixed(0)}% · 账户级 ${R.tranches} 档 · 止损只对新买入逐笔 −${(R.stopLoss * 100).toFixed(0)}%<br>` +
      (holdings.length
        ? `可用空间 <b>${Math.max(0, Math.round(room)).toLocaleString('zh-CN')}</b>（受限于${boundBy}）÷ ${R.tranches} 档 = <b>每档约 ${tranche.toLocaleString('zh-CN')}</b>　·　已用 <b>${used}/${R.tranches}</b> 档　·　现金 <b>${(cashNow / A * 100).toFixed(1)}%</b>`
        : `<span class="dim">本机还没有持仓 —— 先在下面 ④ 同步或导入，闸门才能算仓位空间</span>`) +
      `</div>`;

    if (!holdings.length) { box.innerHTML = head; return; }

    const staleHtml = unknown.length
      ? `<div class="hintbox" style="border-color:#e0803a;margin-bottom:9px;font-size:12px;line-height:1.8">` +
        `<b>⚠️ 有 ${unknown.length} 只不在本次闸门数据里：${unknown.map(esc).join('、')}</b> —— 如果你已经清仓，` +
        `它们还占着分母，会把仓位占比、赛道集中度和「可投空间」全算低。` +
        `<button id="gateDropStale" type="button" style="margin-left:6px;font:inherit;font-size:11px;padding:3px 9px;border-radius:6px;border:1px solid #e0803a;background:transparent;color:#e0803a;cursor:pointer">移除这几只</button></div>`
      : '';

    // 状态灯一行一只：颜色就是结论，短语就是原因。细节折叠，不占视线。
    const rows = Object.values(G.stocks).map((g) => {
      const r = checkAdd(g.name, tranche, holdings, acct, log);
      const ok = r.ok;
      const dot = ok ? '#2f9e6b' : '#e0803a';
      const tags = r.blocked.map(shortReason).map((s) => `<span class="gtag">${esc(s)}</span>`).join('');
      return (
        `<div class="grow" style="border-left-color:${dot}">` +
        `<span class="gdot" style="background:${dot}"></span>` +
        `<span class="gname">${esc(g.name)}</span>` +
        `<span class="gbig" style="color:${ok ? '#2f9e6b' : '#e0803a'}">${ok ? '可加' : '不可加'}</span>` +
        `<span class="gtags">${tags}</span>` +
        (ok
          ? `<button class="grec" data-n="${esc(g.name)}" data-p="${g.last}" data-amt="${tranche}" type="button" ` +
            `style="flex:0 0 auto;font:inherit;font-size:11px;padding:3px 9px;border-radius:6px;border:1px solid #2f9e6b;background:transparent;color:#2f9e6b;cursor:pointer">记一笔</button>`
          : '') +
        `<span class="gnum">${g.last}</span>` +
        `</div>`
      );
    });

    box.innerHTML = head + staleHtml + rows.join('') +
      `<details class="fold" style="margin-top:8px"><summary>为什么这么判 —— 企稳、层级换算、「记一笔」▸</summary>` +
      `<div class="dim" style="font-size:11px;line-height:1.8;margin:0 0 2px">` +
      `「企稳」只回答一个问题：<b>能不能在自由落体里补仓</b>。它不预测涨跌 —— ` +
      `我拿 MA60 分档在这几只上验过：<b>同一套规则给出相反的答案</b>（锂两只走动量、比亚迪偏均值回归），均线当不了预测。<br>` +
      `层级换算是「有机结合」的落地方式：企稳强 → 短时间小价差也能加；企稳弱 → 必须拉得更开。` +
      `<b>但仓位硬约束不参与交换</b>。<br>` +
      `<b>「记一笔」什么时候点</b>：真正成交之后点一下，它只做两件事 —— 把「已用 N/${R.tranches} 档」加一，` +
      `并记下上次加仓的日期与价格（「时间不够」「空间不够」两条软条件靠它算）。` +
      `<b>不点，档数就永远是 0，那两条约束会静默失效。</b></div></details>`;

    box.querySelectorAll('.grec').forEach((b) => {
      b.addEventListener('click', () => {
        const name = b.dataset.n;
        const price = Number(b.dataset.p) || null;
        const amt = Number(b.dataset.amt) || 0;
        const qty = price && amt ? Math.max(100, Math.floor(amt / price / 100) * 100) : null;
        const rows2 = rd('astock.exlog.v1', []);
        rows2.push({
          at: new Date().toISOString(),
          target: name,
          action: 'add',
          price,
          qty,
          note: '闸门放行 · 一键记录',
          judged: true,
          why: '闸门可加',
        });
        localStorage.setItem('astock.exlog.v1', JSON.stringify(rows2));
        render();
      });
    });

    const dropStale = box.querySelector('#gateDropStale');
    if (dropStale) {
      dropStale.addEventListener('click', () => {
        const kept = rd(HKEY, []).filter((h) => gateNames.has(h.name));
        localStorage.setItem(HKEY, JSON.stringify(kept));
        document.dispatchEvent(new CustomEvent('astock:changed'));
      });
    }
  }

  /**
   * ① 明日操作 —— **必须是关于你持仓的**。
   * ⚠️ 改过一次：原来这一节由 plan.js 用服务端数据渲染，讲的是上证/沪深300 等 6 个宽基指数的价格线，
   *    而用户一只都没持有。用户原话："明日操作里就没有我的持仓"。所以改到客户端渲染，
   *    数据只用持仓 + 闸门，指数那部分降级到 ③ 并正名为"大盘估值参照"。
   */
  function renderVerdict() {
    const box = $('pAction');
    if (!box) return;
    const holdings = liveHoldings();
    const acct = liveAcct(holdings);
    const log = rd(LKEY, []);
    if (!holdings.length) {
      box.innerHTML = '<div class="perm" style="border-color:#5b8def"><div class="permk">明天做什么</div>' +
        '<div class="permt" style="color:#5b8def">先导入持仓</div>' +
        '<div class="permd">在 ④ 里点「同步持仓」，闸门才知道你有多少仓位、能不能加。</div></div>';
      return;
    }
    const A = assets(holdings, acct);
    const mv = holdings.reduce((s, h) => s + (h.value ?? (h.price ?? 0) * (h.qty ?? 0)), 0);
    const cash = acct?.cash != null ? acct.cash : Math.max(0, A - mv);
    // 每档金额同样取「总仓位上限」与「现金底线」里更紧的那条（大前提：留 20% 现金）
    const room = Math.max(0, Math.min(A * R.maxTotalPos - mv, R.minCash != null ? cash - R.minCash * A : Infinity));
    const tranche = Math.max(0, Math.round(room / R.tranches));
    const used = log.filter((r) => r.action === 'add').length;
    const res = Object.values(G.stocks).map((g) => ({ g, r: checkAdd(g.name, tranche, holdings, acct, log) }));
    const allow = res.filter((x) => x.r.ok);
    const block = res.filter((x) => !x.r.ok);
    const color = allow.length ? '#2f9e6b' : '#e0803a';
    const big = allow.length ? allow.length + ' 只可以加' : res.length + ' 只都不许加';
    const sub = allow.length
      ? allow.map((x) => x.g.name).join('、') + ' 满足加仓条件'
      : block.slice(0, 3).map((x) => x.g.name + '（' + shortReason(x.r.blocked[0] || '') + '）').join('、') + (block.length > 3 ? ' 等 ' + block.length + ' 只' : '');
    box.innerHTML =
      '<div class="perm" style="border-color:' + color + '">' +
      '<div class="permk" style="color:' + color + '">明天做什么 · 只看你的 ' + res.length + ' 只持仓</div>' +
      '<div class="permt" style="color:' + color + '">' + esc(big) + '</div>' +
      '<div class="permd">' + esc(sub) + '</div>' +
      '<div class="permnote">可加空间 ' + Math.max(0, Math.round(room)).toLocaleString('zh-CN') +
      ' ÷ ' + R.tranches + ' 档 = 每档约 ' + tranche.toLocaleString('zh-CN') + '　·　已用 ' + used + '/' + R.tranches +
      ' 档　·　现金 ' + (cash / A * 100).toFixed(1) + '%（底线 ' + (R.minCash != null ? (R.minCash * 100).toFixed(0) + '%' : '—') + '）</div>' +
      '</div>';
  }

  /**
   * 单只的可执行价格。**全部由已定的规则推导，没有一个是预测。**
   * 这是用户要的"计划操作价格"——他之前否掉了估值价格线（周期股 PE 是反的），
   * 所以这里给的是**流程价格**：要达到什么价才满足条件、以及止损在哪。
   */
  function planPrices(name, holdings, acct, log) {
    const g = Object.values(G.stocks).find((s) => s.name === name);
    if (!g) return [];
    const out = [];
    if (g.level !== '微') out.push(['站上 MA20（企稳前提）', '≥ ' + g.ma20.toFixed(2), g.last >= g.ma20]);
    else out.push(['站上 MA20（企稳前提）', '≥ ' + g.ma20.toFixed(2) + '（现 ' + g.last + '）', false]);
    out.push(['连续不创 20 日新低', g.streakNoLow + ' / ' + R.stability.弱.minNoLow + ' 天', g.streakNoLow >= R.stability.弱.minNoLow]);
    const lastAdd = log.filter((r) => r.action === 'add' && r.target === name).slice(-1)[0];
    const needGap = g.needGap ?? R.stability.弱.gap;
    if (lastAdd?.price) {
      out.push(['距上次加仓的空间', '≤ ' + (lastAdd.price * (1 - needGap / 100)).toFixed(2) + '（上次 ' + lastAdd.price + '，要求 ≥ ' + needGap + '%）', g.last <= lastAdd.price * (1 - needGap / 100)]);
    } else {
      out.push(['距上次加仓的空间', '本机还没有加仓记录', true]);
    }
    return out;
  }

  // ==================== 明日价位：加仓价 / 做T 网格 ====================
  // ⚠️ 这里**一条预测都没有**。两条线完全由用户已经定下的规则反算出来：
  //
  //   加仓价 —— 价格侧条件是「与」关系，交集：
  //     ① 收盘 ≥ MA20（企稳的地基；站不上去，连"可以考虑"都谈不上）
  //     ② 若有过加仓记录：收盘 ≤ 上次加仓价 × (1 − 空间要求%)
  //     两条打架（MA20 高于空间价）时**无解**，如实说"无解"，不硬凑一个数。
  //   做T（卖点 / 买回点）—— 用户 2026-10-21 纠正过：减仓不是降仓位，是**降成本**，
  //     高抛之后还要在低位买回来。所以给的是一对网格线（卖 +g / 买回 −g），
  //     格宽 g 由近 20 日实测日波动定，并把「每趟扣费后降多少成本、要多少趟做到现价」全算出来。
  //     （他早就否掉了"估值价格线"：周期股 PE 是反的。）
  //
  // 可达性用**实测频率**，不用正态分布假设（本项目的正态外衣已经被扒过一次）：
  // 过去 250 个交易日里，单日涨跌幅达到这个距离出现过几天。这一步把「+16.5%」翻译成人话。
  const REACH_N = 250;

  function reachOf(closes, dist, dir) {
    const from = Math.max(1, closes.length - REACH_N);
    let hits = 0, best = 0;
    for (let i = from; i < closes.length; i++) {
      const m = closes[i] / closes[i - 1] - 1;
      const v = dir > 0 ? m : -m;
      if (v > best) best = v;
      if (v >= dist - 1e-9) hits++;
    }
    return { hits, total: closes.length - from, best };
  }

  const pctS = (x) => (x >= 0 ? '+' : '') + (x * 100).toFixed(1) + '%';

  /** 一句话可达性。方向由 dir 决定：+1 涨这么多 / −1 跌这么多 */
  function reachLine(rc, dist, dir) {
    if (!rc || !(dist > 0)) return '';
    const b = (rc.best * 100).toFixed(1);
    const word = dir > 0 ? '涨' : '跌';
    if (rc.hits === 0) return '明天基本到不了：过去 ' + rc.total + ' 个交易日里，单日' + word + '这么远 0 次（最大 ' + b + '%）。';
    return '有可能：过去 ' + rc.total + ' 个交易日里，单日' + word + '这么远出现过 ' + rc.hits + ' 次（最大 ' + b + '%）。';
  }

  /**
   * @returns {{add:{off:boolean,title:string,body:string}, t:{off:boolean,title:string,body:string}}|null}
   */
  function tomorrowLevels(name, qty, holdings, acct, log) {
    const g = Object.values(G.stocks).find((s) => s.name === name);
    if (!g) return null;
    const HS = holdings || [];
    const S = window.STOCKS && window.STOCKS[name];
    const closes = S && S.length > 25 ? S.map((x) => x[1]) : null;
    const last = g.last;
    const A = assets(HS, acct);
    const val = (h) => h.value ?? (h.price ?? h.cost ?? 0) * (h.qty ?? 0);
    const thisV = HS.filter((h) => h.name === name).reduce((s, h) => s + val(h), 0);
    const LG = log || [];
    const out = {};

    // ---------- 加仓价 ----------
    const needGap = g.needGap ?? R.stability.弱.gap;
    const lastAdd = LG.filter((r) => r.action === 'add' && r.target === name).slice(-1)[0];
    const spacePrice = lastAdd && lastAdd.price ? lastAdd.price * (1 - needGap / 100) : null;
    const ma20 = g.ma20;
    if (spacePrice != null && ma20 > spacePrice + 1e-9) {
      out.add = {
        off: true,
        title: '加仓价：无解',
        body: 'MA20 ' + ma20.toFixed(2) + ' 已经高于「距上次加仓 ≥' + needGap + '%」的空间价 ' +
          spacePrice.toFixed(2) + '。两条价格条件互相打架 —— 要么等 MA20 下来，要么这次不加。',
      };
    } else {
      const dist = ma20 / last - 1;
      const rc = closes ? reachOf(closes, Math.abs(dist), 1) : null;
      const tagR = dist > 0 && rc ? (rc.hits === 0 ? '·明天到不了' : '·有可能') : '';
      const core = ma20.toFixed(2) + '（' +
        (dist <= 0 ? '现价已在 MA20 上方 ' + pctS(-dist) : pctS(dist) + tagR) + '）';
      // 企稳「微」的时候给的不是"可以加的价"，而是"解禁门槛"——标题必须说清楚，否则会被读成买入信号
      const title = g.level === '微' ? '暂不可加 · 门槛 ' + core : '加仓 ≥ ' + core;
      out.add = {
        off: g.level === '微',
        title,
        body: (g.level === '微'
          ? '企稳「微」：现在任何价格都不许加仓，站回 MA20 只是「解禁的前提」，不是买入信号。'
          : '企稳「' + g.level + '」：站回 MA20 且不创新低，才进入可加区。') +
          ' ' + reachLine(rc, Math.abs(dist), 1) +
          (spacePrice != null ? ' 另外按「距上次加仓 ≥' + needGap + '%」算，价格还得 ≤ ' + spacePrice.toFixed(2) + '。' : ' 本机还没有这只的加仓记录，所以暂时不叠加空间条件。'),
      };
    }

    // ---------- 做T：卖点 / 买回点（用户 2026-10-21 纠正）----------
    // 原稿给的是「仓位上限反算价」（涨到多少必须减仓），用户否掉了，原话：
    //   「减仓是为了进一步做低成本，然后在后面的时间再把它买回来，相当于做T」
    // 所以这里不是"减仓线"，而是一对**成对出现的网格线**：
    //   卖出 ≥ 收盘 × (1+g)　　买回 ≤ 收盘 × (1−g)
    // 一趟赚 2g，再扣来回费用（佣金双边 + 印花税 0.05% 只在卖出 + 过户费；ETF 免印花税）。
    // g 不拍脑袋：max(1.5%, 0.8 × 近 20 日日收益标准差)，取整到 0.5%。
    //   g 小于日波动 → 成交频繁但利润被费用吃光；g 远大于日波动 → 一年也成交不了几次。
    // ⚠️ 手上只有收盘价、没有盘中高低点，所以"涨≥g 的天数"是**按收盘**统计的；
    //    实际盘中触达会更多，别把这个次数当成上限。
    const shares = Number(qty || (HS.find((h) => h.name === name) || {}).qty) || 0;
    const rets = [];
    if (closes) for (let i = 1; i < closes.length; i++) rets.push(closes[i] / closes[i - 1] - 1);
    const win = rets.slice(-20);
    const costPx = Number((HS.find((h) => h.name === name) || {}).cost) || null;
    if (!win.length || !shares) {
      out.t = { off: true, title: '做T：缺数据', body: '没有这只的收盘序列或股数，算不出卖点和买回点。同步持仓后再看。' };
      return out;
    }
    const mu = win.reduce((s, x) => s + x, 0) / win.length;
    const sd = Math.sqrt(win.reduce((s, x) => s + (x - mu) * (x - mu), 0) / win.length);
    const gw = Math.round(Math.max(1.5, sd * 100 * 0.8) * 2) / 2;
    const sellP = last * (1 + gw / 100);
    const backP = last * (1 - gw / 100);
    const upHits = rets.filter((r) => r >= gw / 100).length;
    const dnHits = rets.filter((r) => r <= -gw / 100).length;
    const isEtf = /ETF/i.test(name);
    const feeOf = (px, n, isSell) => {
      const amt = px * n;
      return Math.max(5, amt * 0.00025) + (isSell && !isEtf ? amt * 0.0005 : 0) + amt * 0.00001;
    };
    const roundTrip = (n) => (sellP - backP) * n - feeOf(sellP, n, true) - feeOf(backP, n, false);
    // 用户 m02130 确认：做T 用 **1/4 仓**。A股最小 100 股，所以不足 100 股的按 100 股，
    // 但不能超过持仓本身（持仓 200 股时 100 股是半仓，得明说，别让"1/4"骗人）。
    const qIdeal = Math.floor(shares / 4 / 100) * 100;
    const qT = Math.min(shares, Math.max(100, qIdeal));
    const tPct = shares ? (qT / shares) * 100 : 0;
    const netT = roundTrip(qT);
    const perT = netT / shares;                 // 股数不变 → 净赚摊到每股就是成本降幅
    const netAll = roundTrip(Math.floor(shares / 100) * 100);
    const perAll = netAll / shares;
    const trips = costPx && perT > 0 && costPx > last ? Math.ceil((costPx - last) / perT) : null;
    out.t = {
      off: perT <= 0,
      title: '做T 卖 ≥ ' + sellP.toFixed(2) + ' / 买回 ≤ ' + backP.toFixed(2),
      body:
        '格宽 g = ' + gw.toFixed(1) + '%（近 20 日日波动 ' + (sd * 100).toFixed(2) + '% × 0.8，下限 1.5%）。' +
        '过去 ' + rets.length + ' 个交易日里，收盘涨过 +' + gw.toFixed(1) + '% 有 ' + upHits + ' 天、跌过 −' + gw.toFixed(1) + '% 有 ' + dnHits + ' 天（按收盘算，盘中触达更多）。' +
        '用法是「先卖后买」：卖出单成交后才谈买回；卖单没成交，买回单不成立 —— 那不是做T，是加仓。' +
        ' 同一天两条都成交很少见（要日内振幅 ≥ ' + (2 * gw).toFixed(1) + '%）；更常见的是今天卖掉、过几天才在买回价成交 —— ' +
        '这段真空期你手上是现金、少了股数，跌了是好事，涨了就是踏空。' +
        ' 一趟用 1/4 仓（' + qT + ' 股' + (qIdeal === 0 ? '，1/4 不足 100 股只能按最小单位 100 股算 = 持仓的 ' + tPct.toFixed(0) + '%' : '') + '）：毛利 ¥' + Math.round((sellP - backP) * qT) + '，扣费后 ¥' + Math.round(netT) +
        '，摊到每股降 ¥' + perT.toFixed(3) + (costPx ? '（成本 ' + costPx.toFixed(3) + ' → ' + (costPx - perT).toFixed(3) + '）' : '') +
        (trips ? '，照这个节奏要约 ' + trips + ' 趟才能把成本做到现价附近' : '') + '。' +
        ' 满仓做T 一趟降 ¥' + perAll.toFixed(3) + '，约 4 倍速度；但卖了买不回来就等于清仓，这个风险自己掂量。' +
        ' ⚠️ 单笔金额低于 2 万时，最低佣金 5 元/笔会吃掉大半利润。',
    };
    return out;
  }

  /**
   * MACD 背离（顶背离 / 底背离）—— 来自用户 2026-10-16 发的教学视频《看懂 MACD 背离》：
   *   ① 两条线 DIF(快)/DEA(慢)  ② 一排柱子（速度在变快还是变慢）
   *   ③ 背离：价格和速度不同步  ④ 实战
   * 视频只讲了"背离是什么"，没给判定标准，所以这里的口径**必须写死且可复核**：
   *   · MACD(12,26,9)，和卡片上图里画的是同一组数（同一窗口，绝不用另一套参数）
   *   · 摆动点 = 前后各 K 根的局部最高/最低（K=5）
   *   · 顶背离：后一个高点价格更高、但它的 DIF 更低   → 价格在涨、速度没跟上
   *   · 底背离：后一个低点价格更低、但它的 DIF 更高   → 价格在跌、跌速在放慢
   *   · 两个摆动点至少隔 MIN_GAP 根、后一个距今不超过 MAX_AGE 根（太久的不算）
   * ⚠️ 它是**提示**，不是预测：会不会转向由市场决定。所以默认不参与加仓的硬判定，
   *    只把事实和两个点的日期/价格/DIF 摆出来，由用户决定怎么用（见文件末尾的开关说明）。
   */
  const DIV = { K: 5, MIN_GAP: 8, MAX_AGE: 30, PRICE_EPS: 0.005 };

  function macdOf(S) {
    const closes = S.map((x) => x[1]);
    const ema = (arr, n) => { const k = 2 / (n + 1); const out = []; let p = null; for (const v of arr) { p = p == null ? v : v * k + p * (1 - k); out.push(p); } return out; };
    const e12 = ema(closes, 12), e26 = ema(closes, 26);
    const dif = e12.map((v, i) => v - e26[i]);
    const dea = ema(dif, 9);
    return { closes, dif, dea, hist: dif.map((v, i) => (v - dea[i]) * 2) };
  }

  function swings(vals, k) {
    const highs = [], lows = [];
    for (let i = k; i < vals.length - k; i++) {
      let isHigh = true, isLow = true;
      for (let j = i - k; j <= i + k; j++) {
        if (j === i) continue;
        if (vals[j] >= vals[i]) isHigh = false;
        if (vals[j] <= vals[i]) isLow = false;
        if (!isHigh && !isLow) break;
      }
      if (isHigh) highs.push(i);
      if (isLow) lows.push(i);
    }
    return { highs, lows };
  }

  /** 返回 {type:'顶'|'底'|null, ...}；type=null 表示当前窗口里没有可判定的背离 */
  function divergence(name) {
    const S = window.STOCKS?.[name];
    if (!S || S.length < 60) return { type: null, why: '数据不足' };
    const { closes, dif } = macdOf(S);
    const n = closes.length;
    const { highs, lows } = swings(closes, DIV.K);
    const build = (idx, kind) => ({
      kind, idxA: idx[0], idxB: idx[1],
      dateA: S[idx[0]][0], priceA: +closes[idx[0]].toFixed(3), difA: +dif[idx[0]].toFixed(4),
      dateB: S[idx[1]][0], priceB: +closes[idx[1]].toFixed(3), difB: +dif[idx[1]].toFixed(4),
      gapBars: idx[1] - idx[0], ageBars: n - 1 - idx[1],
    });
    const lastPair = (arr, test) => {
      for (let i = arr.length - 1; i >= 1; i--) {
        const b = arr[i], a = arr[i - 1];
        if (b - a < DIV.MIN_GAP) continue;
        if (n - 1 - b > DIV.MAX_AGE) return null; // 最新的摆动点都太旧 → 当前没有背离
        if (test(a, b)) return build([a, b], arr === highs ? 'top' : 'bottom');
        return null; // 只判最近一对摆动点，避免"翻旧账"翻出一年前的背离
      }
      return null;
    };
    const top = lastPair(highs, (a, b) => closes[b] > closes[a] * (1 + DIV.PRICE_EPS) && dif[b] < dif[a]);
    if (top) return { type: '顶', ...top };
    const bottom = lastPair(lows, (a, b) => closes[b] < closes[a] * (1 - DIV.PRICE_EPS) && dif[b] > dif[a]);
    if (bottom) return { type: '底', ...bottom };
    return { type: null, why: '最近两个同类摆动点没有出现"价格与速度不同步"' };
  }

  // ==================== 量价（视频《不破不立》） ====================
  // 口径（用户 2026-10-17 确认）：
  //   · 地量 = **5日均量** ≤ 近一年（250 根）5日均量分布的 10% 分位
  //   · 天量 = 同上 ≥ 90% 分位
  //   · 放量 = 当日量 ≥ 近 20 日均量的 1.5 倍
  //   · 跌破前低按**收盘价**算（视频原话："按收盘算还不算跌破"）
  // 为什么用 5 日均量而不是单日量：视频里的证据都是"日均/月均成交额"，
  // 单日量有个别异常放量，会把"地量"判得太乐观。
  const VOL = { YEAR: 250, LOW_PCT: 0.10, HIGH_PCT: 0.90, N: 5, HOT: 1.5, MA: 20 };

  function mean(a, from, to) {          // [from, to) 的均值
    let s = 0, k = 0;
    for (let i = from; i < to; i++) { s += a[i]; k++; }
    return k ? s / k : null;
  }

  /** 量能体检：地量/天量、量价四组合、急跌缩量（可能跌停卖不出） */
  function volStats(S) {
    const c = S.map((x) => x[1]);
    const v = S.map((x) => x[2] || 0);
    const n = c.length;
    const v5 = v.map((_, i) => (i >= 4 ? mean(v, i - 4, i + 1) : null));      // 5日均量
    const hist = v5.slice(-VOL.YEAR).filter((x) => x != null).sort((a, b) => a - b);
    const q = (p) => (hist.length ? hist[Math.min(hist.length - 1, Math.floor(hist.length * p))] : null);
    const p10 = q(VOL.LOW_PCT), p90 = q(VOL.HIGH_PCT);
    const v5now = v5[n - 1];
    const pct = (hist.length && v5now != null)
      ? Math.round(100 * hist.filter((x) => x <= v5now).length / hist.length) : null;
    const ma20v = n >= VOL.MA ? mean(v, n - VOL.MA, n) : null;

    // 量价四组合（看近 5 日）：价格 5 日涨跌 × 5日均量相对"再前 5 日"
    const p5 = n >= 6 ? (c[n - 1] / c[n - 6] - 1) : null;
    const v5prev = (n >= 10 && v5[n - 6] != null) ? v5[n - 6] : null;
    const dv = (v5now != null && v5prev) ? (v5now / v5prev - 1) : null;
    let combo = null;
    if (p5 != null && dv != null) {
      const up = p5 >= 0, add = dv >= 0.05, cut = dv <= -0.05;
      combo = up ? (add ? '价涨量增' : (cut ? '价涨量缩' : '价涨量平'))
                 : (add ? '价跌量增' : (cut ? '价跌量缩' : '价跌量平'));
    }

    // 急跌缩量：连跌 ≥3 日且量连续缩小 → 可能是**跌停卖不出去**，不是"缩量见底"
    let downDays = 0;
    for (let i = n - 1; i > 0 && c[i] < c[i - 1]; i--) downDays++;
    let shrinkDays = 0;
    for (let i = n - 1; i > 0 && v[i] < v[i - 1]; i--) shrinkDays++;
    const fallingShrink = downDays >= 3 && shrinkDays >= 2;

    // ⚠️ 护栏：stocks.json 若还是老格式（日线里没有 volume），所有量都是 0 ——
    //    这时 p10=0、v5=0，"0 ≤ 0" 会把「缩到地量」误判成已达成。必须显式说"没有数据"。
    const hasData = v.some((x) => x > 0) && hist.length > 0 && p10 != null && p10 > 0;
    return {
      hasData, last: v[n - 1], v5: v5now, ma20: ma20v, p10, p90, pct, combo,
      fallingShrink, downDays,
      isLow: hasData && v5now != null && v5now <= p10,
      isHigh: hasData && v5now != null && v5now >= p90,
      hot: !!(ma20v && v[n - 1] >= VOL.HOT * ma20v),
      volRatio: ma20v ? (v[n - 1] / ma20v) : null,
    };
  }

  const fmtVol = (x) => (x == null ? '—'
    : x >= 1e8 ? (x / 1e8).toFixed(2) + '亿'
    : x >= 1e4 ? (x / 1e4).toFixed(0) + '万'
    : Math.round(x) + '');

  /**
   * 《不破不立》的「止跌五件事」—— 每件事看哪个对象必须钉死，否则同一个词会在
   * K线 / MACD线 / 量柱之间漂移，算出来没人能复核：
   *   ① 绿柱开始变短   → **MACD 柱**：绿柱的绝对值在缩短（下跌在减速）；柱已翻红也算过
   *   ② 缩到地量       → **成交量**：5日均量 ≤ 近一年 10% 分位（跌到没人卖）
   *   ③ 底背离         → **两个主体**：K线收盘低点更低，且**同一天**的 DIF 低点更高
   *                      （视频口径：**只有跌破前低时**才需要这一条；没跌破就不用管）
   *   ④ 金叉、柱翻红   → **MACD 两条线**：DIF 上穿 DEA
   *   ⑤ 放量站回前高   → **K线收盘价 + 成交量**：收盘站回前一个反弹高点，
   *                      且"站回那天"的量 ≥ 近20日均量 × 1.5（放量才算数）
   * 只有 ⑤ 是"现在能不能加仓"的必要条件（用户 2026-10-16 定的；⑤ 里含放量，用户 2026-10-17 确认）。
   * ①②③④ 是黄灯式的进度提示，不拦。
   */
  function fiveSteps(name) {
    const S = window.STOCKS?.[name];
    if (!S || S.length < 60) return null;
    const { closes, dif, dea, hist } = macdOf(S);
    const n = closes.length;
    const last = closes[n - 1];
    const V = volStats(S);
    const f3 = (v) => (v >= 0 ? '+' : '') + v.toFixed(3);

    // ① MACD 柱：绿柱连续缩短（比的是 |柱|）。柱若已翻红，这一步视为已过。
    let shrink = 0;
    for (let i = n - 1; i > 0 && hist[i] < 0; i--) {
      if (Math.abs(hist[i]) < Math.abs(hist[i - 1])) shrink++;
      else break;
    }
    const green = hist[n - 1] < 0;
    const step1 = {
      key: '绿柱开始变短', on: 'MACD柱',
      ok: !green || shrink >= 2,
      value: green
        ? (shrink >= 1
            ? `绿柱已连续 ${shrink} 根缩短（|柱| ${Math.abs(hist[n - 1]).toFixed(3)}）`
            : `绿柱还在变长（|柱| ${Math.abs(hist[n - 1]).toFixed(3)}），还没开始缩`)
        : `柱子已翻红（${f3(hist[n - 1])}）`,
    };

    // ② 缩到地量（量能）
    // ⚠️ 视频原话："但急跌时的缩量要另看" —— 连跌+缩量往往是**跌停卖不出去**，
    //    不是"想卖的人变少了"。这时候②不能算达成，否则会把"跌停"读成"地量见底"。
    const step2 = {
      key: '缩到地量', on: '成交量（5日均量）',
      ok: V.hasData && V.isLow && !V.fallingShrink,
      value: !V.hasData
        ? '没有成交量数据（stocks.json 是老格式，重跑 node fetch-stocks.mjs）'
        : `5日均量 ${fmtVol(V.v5)}，近一年 ${V.pct}% 分位（地量线 ${fmtVol(V.p10)}）`
          + (V.isHigh ? '【天量】' : (V.isLow ? '【地量】' : ''))
          + (V.fallingShrink
              ? `　⚠ 连跌 ${V.downDays} 日且缩量：可能是跌停卖不出，不是卖盘枯竭（视频：急跌缩量要另看）`
              : ''),
    };

    // ③ 底背离：只有"收盘跌破前低"时才需要
    const lowsIdx = swings(closes, DIV.K).lows;
    let prevLow = null, prevLowDate = null;
    for (let i = lowsIdx.length - 1; i >= 0; i--) {
      const k = lowsIdx[i];
      if (n - 1 - k < DIV.K + 1) continue;
      prevLow = closes[k]; prevLowDate = S[k][0]; break;
    }
    const brokeLow = prevLow != null && last < prevLow;
    const d = divergence(name);
    const step3 = {
      key: '底背离（跌破前低时必需）', on: 'K线低点 + 同日DIF',
      ok: !brokeLow || d.type === '底',
      value: !brokeLow
        ? `收盘 ${last} 还没跌破前低 ${prevLow == null ? '—' : prevLow.toFixed(3)}（${prevLowDate || '—'}），不需要`
        : (d.type === '底'
            ? `已跌破前低，且出现底背离：K线 ${d.priceA}→${d.priceB} 更低、同日 DIF ${d.difA}→${d.difB} 更高`
            : '已跌破前低，但还没出现底背离'),
    };

    // ④ 金叉、柱子翻红
    let crossAt = -1;
    for (let i = n - 1; i > 0; i--) if (dif[i] > dea[i] && dif[i - 1] <= dea[i - 1]) { crossAt = i; break; }
    const red = dif[n - 1] > dea[n - 1];
    const ago = crossAt < 0 ? null : n - 1 - crossAt;
    const step4 = {
      key: '金叉、柱翻红', on: 'DIF/DEA',
      ok: red,
      value: red ? (ago == null ? '柱为红（DIF 在 DEA 上方）' : `${ago} 根前金叉，柱已翻红`) : '柱为绿（DIF 在 DEA 下方），还没金叉',
    };

    // ⑤ 放量站回前一个反弹高点：收盘价 + 成交量
    const { highs } = swings(closes, DIV.K);
    let prevHigh = null, prevDate = null;
    for (let i = highs.length - 1; i >= 0; i--) {
      const h = highs[i];
      if (n - 1 - h < DIV.K + 1) continue;
      prevHigh = closes[h]; prevDate = S[h][0]; break;
    }
    // ⚠️ 「现在」必须站在前高上方：只看"历史上某天上穿过"会把早就跌回来的票误判成已站回
    //    （实测融捷 09-22 站回一次、之后跌回来，旧写法仍报"站回"）。
    let crossIdx = -1;
    const aboveNow = prevHigh != null && last >= prevHigh;
    if (aboveNow) {
      for (let i = n - 1; i > 0; i--) {
        if (closes[i] >= prevHigh && closes[i - 1] < prevHigh) { crossIdx = i; break; }
      }
    }
    let step5;
    if (prevHigh == null) {
      step5 = { key: '放量站回前一个反弹高点', on: 'K线收盘价 + 成交量', ok: false, value: '找不到可用的前一个反弹高点' };
    } else if (!aboveNow) {
      step5 = { key: '放量站回前一个反弹高点', on: 'K线收盘价 + 成交量', ok: false,
                value: `收盘 ${last} 还在前高 ${prevHigh.toFixed(3)}（${prevDate}）下方` };
    } else if (crossIdx < 0) {
      step5 = { key: '放量站回前一个反弹高点', on: 'K线收盘价 + 成交量', ok: false,
                value: `收盘 ${last} 已在前高 ${prevHigh.toFixed(3)} 上方，但找不到上穿那天` };
    } else {
      const ma20v = n >= VOL.MA ? mean(S.map((x) => x[2] || 0), crossIdx - VOL.MA + 1, crossIdx + 1) : null;
      const vCross = S[crossIdx][2] || 0;
      const ratio = ma20v ? vCross / ma20v : null;
      const okVol = ratio != null && ratio >= VOL.HOT;
      step5 = {
        key: '放量站回前一个反弹高点', on: 'K线收盘价 + 成交量',
        ok: okVol,
        value: `${S[crossIdx][0]} 收 ${closes[crossIdx].toFixed(3)} 站回前高 ${prevHigh.toFixed(3)}，`
          + `当天量 ${fmtVol(vCross)} = 20日均量 ×${ratio == null ? '—' : ratio.toFixed(2)}`
          + (okVol ? '（放量✓）' : `（不够放量，要 ≥×${VOL.HOT}）`),
      };
    }

    const steps = [step1, step2, step3, step4, step5];
    return { steps, n: steps.filter((s) => s.ok).length, ok: steps.every((s) => s.ok), vol: V };
  }

  /**
   * 价格曲线 + 均线（SVG，无依赖）。
   * 为什么这张图值得放进卡片：企稳判定用的是 MA20 和「不创新低」，光看数字很难判断
   * "离站上还有多远""是在走平还是继续下坠"。图上把 MA20 画成高亮线，一眼就能看出来。
   * 2026-10-16 加了 MACD 子图（用户要求）。
   * ⚠️ 仅作图，不做任何预测 —— 均线的预测力我在这几只上验过，是反的（华特均值回归、融捷动量）。
   */
  function renderChart(name) {
    const S = window.STOCKS?.[name];
    if (!S || S.length < 30) return '';
    const W = 500, Hh = 150, P = { t: 8, r: 6, b: 16, l: 6 };
    const closes = S.map((x) => x[1]);
    const ma = (n, i) => { if (i < n - 1) return null; let s = 0; for (let k = i - n + 1; k <= i; k++) s += closes[k]; return s / n; };
    const m5 = closes.map((_, i) => ma(5, i)), m20 = closes.map((_, i) => ma(20, i)), m60 = closes.map((_, i) => ma(60, i));
    const all = [...closes, ...m20.filter((v) => v != null), ...m60.filter((v) => v != null)].filter((v) => v != null);
    const lo = Math.min(...all), hi = Math.max(...all), pad = (hi - lo) * 0.06 || 1;
    const X = (i) => P.l + (i / (S.length - 1)) * (W - P.l - P.r);
    const Y = (v) => P.t + (1 - (v - (lo - pad)) / ((hi + pad) - (lo - pad))) * (Hh - P.t - P.b);
    const path = (arr) => {
      let d = '', open = false;
      arr.forEach((v, i) => { if (v == null) { open = false; return; } d += (open ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1); open = true; });
      return d;
    };
    const lastC = closes.at(-1), lastMA20 = m20.at(-1), lastMA60 = m60.at(-1);
    const up = lastC >= (lastMA20 ?? lastC);
    // x 轴只标首末日期，避免手机上糊成一团
    const d0 = S[0][0].slice(5), d1 = S.at(-1)[0].slice(5);
    // 「前低」画成一条虚线（视频里的做法）：主体是 **K线收盘价** —— 收盘跌破它 ＋ 死叉才是转弱确认
    const lowsIdx = swings(closes, DIV.K).lows;
    let prevLow = null, prevLowDate = null;
    for (let i = lowsIdx.length - 1; i >= 0; i--) {
      const k = lowsIdx[i];
      if (S.length - 1 - k < DIV.K + 1) continue;
      prevLow = closes[k]; prevLowDate = S[k][0]; break;
    }
    const lowLine = prevLow == null ? '' :
      '<line x1="' + P.l + '" y1="' + Y(prevLow).toFixed(1) + '" x2="' + (W - P.r) + '" y2="' + Y(prevLow).toFixed(1) +
      '" stroke="rgba(224,128,58,.55)" stroke-width="1" stroke-dasharray="4 3"/>' +
      '<text x="' + (P.l + 3) + '" y="' + (Y(prevLow) - 3).toFixed(1) + '" fill="rgba(224,128,58,.9)" font-size="9">前低 ' +
      prevLow.toFixed(2) + '（' + prevLowDate.slice(5) + '）</text>';
    const priceSvg = '<svg class="hpsvg" viewBox="0 0 ' + W + ' ' + Hh + '" preserveAspectRatio="none">' +
      '<path d="' + path(closes) + '" fill="none" stroke="' + (up ? '#e08a6a' : '#4fbf8f') + '" stroke-width="1.4"/>' +
      '<path d="' + path(m5) + '" fill="none" stroke="rgba(150,160,180,.5)" stroke-width="1" stroke-dasharray="3 2"/>' +
      // MA20 是企稳判定的那条线，画粗、高亮
      '<path d="' + path(m20) + '" fill="none" stroke="#5b8def" stroke-width="1.8"/>' +
      '<path d="' + path(m60) + '" fill="none" stroke="rgba(224,128,58,.75)" stroke-width="1.2"/>' +
      lowLine +
      '<text x="' + P.l + '" y="' + (Hh - 4) + '" fill="#7b8698" font-size="9">' + d0 + '</text>' +
      '<text x="' + (W - P.r) + '" y="' + (Hh - 4) + '" fill="#7b8698" font-size="9" text-anchor="end">' + d1 + '</text>' +
      '</svg>' +
      '<div class="hplegend">' +
      '<span><i style="background:' + (up ? '#e08a6a' : '#4fbf8f') + '"></i>收盘 ' + lastC.toFixed(2) + '</span>' +
      '<span><i style="background:#5b8def"></i>MA20 ' + (lastMA20 == null ? '—' : lastMA20.toFixed(2)) + (up ? '（已在上方）' : '（还在下方）') + '</span>' +
      '<span><i style="background:rgba(224,128,58,.75)"></i>MA60 ' + (lastMA60 == null ? '—' : lastMA60.toFixed(2)) + '</span>' +
      '<span><i style="background:rgba(150,160,180,.5)"></i>MA5</span>' +
      '</div>';

    // ---------------- 成交量（视频《不破不立》：量价） ----------------
    // 只在上面价格图下面加一层量柱：收涨红、收跌绿，虚线是「地量线」
    // （= 近一年 5日均量的 10% 分位，和止跌五件事②同一口径）。
    const vol = S.map((x) => x[2] || 0);
    const vs = volStats(S);
    const VH = 64, VP = { t: 4, r: 6, b: 6, l: 6 };
    const vmax = Math.max(...vol) || 1;
    const VY = (v) => VP.t + (1 - v / vmax) * (VH - VP.t - VP.b);
    const vw = Math.max(1, ((W - VP.l - VP.r) / Math.max(1, S.length - 1)) * 0.62);
    const vbars = vol.map((v, i) => {
      const up = i > 0 ? S[i][1] >= S[i - 1][1] : true;
      const y0 = VY(0), y1 = VY(v);
      return '<rect x="' + (X(i) - vw / 2).toFixed(1) + '" y="' + Math.min(y0, y1).toFixed(1) +
        '" width="' + vw.toFixed(2) + '" height="' + Math.max(0.6, Math.abs(y1 - y0)).toFixed(1) +
        '" fill="' + (up ? 'rgba(224,106,106,.5)' : 'rgba(79,191,143,.45)') + '"/>';
    }).join('');
    const lowY = vs.p10 != null ? VY(vs.p10) : null;
    const volSvg = '<svg class="hpsvg" viewBox="0 0 ' + W + ' ' + VH + '" preserveAspectRatio="none" style="margin-top:1px">' +
      (lowY != null ? '<line x1="' + VP.l + '" y1="' + lowY.toFixed(1) + '" x2="' + (W - VP.r) + '" y2="' + lowY.toFixed(1) +
        '" stroke="rgba(123,134,152,.85)" stroke-width="1" stroke-dasharray="4 3"/>' : '') +
      vbars + '</svg>';
    const volLegend = '<div class="hplegend">' +
      '<span><i style="background:rgba(224,106,106,.5)"></i>量（收涨）</span>' +
      '<span><i style="background:rgba(79,191,143,.45)"></i>量（收跌）</span>' +
      '<span class="dim">虚线 = 地量线（5日均量10%分位 ' + fmtVol(vs.p10) + '）</span>' +
      '</div>' +
      (vs.combo ? '<div class="hplegend"><span><i style="background:#5b8def"></i>量价：' + vs.combo +
        '（5日均量 ' + (vs.pct == null ? '—' : vs.pct + '% 分位') + '）</span>' +
        (vs.fallingShrink ? '<span style="color:#e0803a">⚠ 连跌 ' + vs.downDays +
          ' 日且缩量 —— 可能是跌停卖不出，不是缩量见底</span>' : '') + '</div>' : '');

    // ---------------- MACD（12,26,9） ----------------
    // 用户 2026-10-16 要求：卡片点开后除了日K曲线，再加 MACD。
    // ⚠️ 同样**只作图、不下结论** —— 不写"金叉可买"这类话。理由和均线一样：
    //    我在这几只用 MA60 分档实测过，方向是反的（华特均值回归、融捷/中矿是动量），
    //    所以图表只负责把状态画出来，判定仍然只走「企稳」那一套可复核的条件。
    // 窗口就是页面内联的 250 根（约一年）：EMA 起点略早于窗口，前几十根会有一点收敛过程，
    // 看图足够；要精确复算请用完整日线。
    const ema = (arr, n) => {
      const k = 2 / (n + 1);
      const out = [];
      let prev = null;
      for (const v of arr) { prev = prev == null ? v : v * k + prev * (1 - k); out.push(prev); }
      return out;
    };
    const e12 = ema(closes, 12), e26 = ema(closes, 26);
    const dif = e12.map((v, i) => v - e26[i]);
    const dea = ema(dif, 9);
    const hist = dif.map((v, i) => (v - dea[i]) * 2); // 国内习惯：柱 = (DIF−DEA)×2
    const MH = 96, MP = { t: 6, r: 6, b: 10, l: 6 };
    const amp = Math.max(...dif.map(Math.abs), ...dea.map(Math.abs), ...hist.map(Math.abs)) || 1;
    const MY = (v) => MP.t + (1 - (v + amp) / (2 * amp)) * (MH - MP.t - MP.b);
    const mpath = (arr) => {
      let d = '', open = false;
      arr.forEach((v, i) => { d += (open ? 'L' : 'M') + X(i).toFixed(1) + ' ' + MY(v).toFixed(1); open = true; });
      return d;
    };
    const bw = Math.max(1, ((W - MP.l - MP.r) / Math.max(1, S.length - 1)) * 0.62);
    const zeroY = MY(0);
    // 背离的两个 DIF 点直接标出来并连线（视频里的画法）：主体是 **DIF**，且取的是价格摆动点当天的值
    const dv = divergence(name);
    const dvMark = dv.type ? (
      '<circle cx="' + X(dv.idxA).toFixed(1) + '" cy="' + MY(dv.difA).toFixed(1) + '" r="3" fill="#e0a23a"/>' +
      '<circle cx="' + X(dv.idxB).toFixed(1) + '" cy="' + MY(dv.difB).toFixed(1) + '" r="3" fill="#e0a23a"/>' +
      '<line x1="' + X(dv.idxA).toFixed(1) + '" y1="' + MY(dv.difA).toFixed(1) + '" x2="' + X(dv.idxB).toFixed(1) +
      '" y2="' + MY(dv.difB).toFixed(1) + '" stroke="rgba(224,162,58,.85)" stroke-width="1" stroke-dasharray="3 2"/>'
    ) : '';
    const bars = hist.map((v, i) => {
      const y1 = MY(v);
      const top = Math.min(zeroY, y1), h = Math.max(0.6, Math.abs(y1 - zeroY));
      return '<rect x="' + (X(i) - bw / 2).toFixed(1) + '" y="' + top.toFixed(1) + '" width="' + bw.toFixed(2) +
        '" height="' + h.toFixed(1) + '" fill="' + (v >= 0 ? 'rgba(224,106,106,.55)' : 'rgba(79,191,143,.5)') + '"/>';
    }).join('');
    const macdSvg = '<svg class="hpsvg" viewBox="0 0 ' + W + ' ' + MH + '" preserveAspectRatio="none" style="margin-top:1px">' +
      '<line x1="' + MP.l + '" y1="' + zeroY.toFixed(1) + '" x2="' + (W - MP.r) + '" y2="' + zeroY.toFixed(1) + '" stroke="#2b3341" stroke-width="1"/>' +
      bars +
      '<path d="' + mpath(dif) + '" fill="none" stroke="#5b8def" stroke-width="1.4"/>' +
      '<path d="' + mpath(dea) + '" fill="none" stroke="rgba(224,128,58,.9)" stroke-width="1.2"/>' +
      dvMark +
      '</svg>' +
      '<div class="hplegend">' +
      '<span><i style="background:#5b8def"></i>DIF ' + dif.at(-1).toFixed(3) + '</span>' +
      '<span><i style="background:rgba(224,128,58,.9)"></i>DEA ' + dea.at(-1).toFixed(3) + '</span>' +
      '<span><i style="background:' + (hist.at(-1) >= 0 ? 'rgba(224,106,106,.7)' : 'rgba(79,191,143,.7)') + '"></i>MACD柱 ' +
        (hist.at(-1) >= 0 ? '+' : '') + hist.at(-1).toFixed(3) + '</span>' +
      '<span class="dim">MACD(12,26,9) · 仅作图</span>' +
      '</div>' +
      // ② 一排柱子 = 速度在变快还是变慢（视频里的说法）。只看最近 3 根，避免过度解读。
      (() => {
        const h = hist.slice(-3);
        if (h.length < 3) return '';
        const pos = h[2] >= 0;
        const shrinking = Math.abs(h[2]) < Math.abs(h[0]);
        const word = pos ? '红柱' : '绿柱';
        const speed = shrinking ? '在缩短 → 速度变慢' : '在放大 → 速度变快';
        return '<div class="hplegend"><span><i style="background:' + (pos ? 'rgba(224,106,106,.7)' : 'rgba(79,191,143,.7)') + '"></i>' +
          word + ' 近 3 根' + speed + '</span></div>';
      })() +
      // ③ 背离：价格和速度不同步
      (() => {
        const d = divergence(name);
        if (!d.type) return '';
        const top = d.type === '顶';
        return '<div class="hpadv ' + (top ? 'no' : 'ok') + '">' +
          (top ? '⚠️ MACD 顶背离' : '● MACD 底背离') + '：' +
          d.dateA + ' 收 ' + d.priceA + ' → ' + d.dateB + ' 收 ' + d.priceB +
          '，DIF ' + d.difA + ' → ' + d.difB +
          '（' + (top ? '价格更高、速度没跟上' : '价格更低、跌速在放慢') +
          ' · 隔 ' + d.gapBars + ' 根 · 距今 ' + d.ageBars + ' 根）</div>';
      })();

    return priceSvg + volSvg + volLegend + macdSvg;
  }

  window.GATE_ADD = checkAdd;
  window.GATE_PRICES = planPrices;
  window.GATE_LEVELS = tomorrowLevels;
  window.GATE_CHART = renderChart;
  window.GATE_DIVERGENCE = divergence;
  window.GATE_STEPS = fiveSteps;
  window.GATE_VOL = volStats;
  /**
   * ② 必须逐条回答 —— 改成**只讲你的持仓**。
   * ⚠️ 原来这节由 plan.js 用服务端数据渲染，内容是「价值陷阱 / 价格在高位但估值不高 / 12–1 月小盘弱」
   *    —— 全部在讲那 6 个宽基指数，用户一只都没持有。用户原话："逐条回答还是有不需要的东西"。
   *    现在改成持仓口径：只列**你的持仓**里需要回答的问题，没有就明说"没有"。
   */
  function renderChecklist() {
    const box = $('pCheck');
    if (!box) return;
    const holdings = liveHoldings();
    const acct = liveAcct(holdings);
    if (!holdings.length) { box.innerHTML = '<div class="chk wait"><span class="chki">■</span><span>先在 ④ 导入持仓</span></div>'; return; }
    const A = assets(holdings, acct);
    const val = (h) => h.value ?? (h.price ?? h.cost ?? 0) * (h.qty ?? 0);
    const items = [];
    // ① 单只超限（只针对真超了的）
    for (const h of holdings) {
      // ⚠️ 量纲必须一致：share 是**百分数**（18.87），capOf 返回**小数**（0.20）。
      //    原来写 share > cap：18.87 > 0.20 恒真 → 6 只全部被误报"已超过上限，只许减"。
      //    用户反馈"逐条回答的东西算错"就是这个。分母（总资产）一直是对的，错的是比较。
      const cap = capOf(h.name), share = val(h) / A * 100;
      if (share > cap * 100) items.push({ k: 'warn', t: h.name + ' 占账户 ' + share.toFixed(1) + '%，已超过你设的 ' + (cap * 100).toFixed(0) + '% 上限 —— 只许减' });
    }
    // ② 赛道超限
    const sec = {};
    for (const h of holdings) { const s = SECTOR[h.name] || '其他'; sec[s] = (sec[s] || 0) + val(h); }
    for (const [s, v] of Object.entries(sec)) {
      if (v / A * 100 > R.maxSector * 100) items.push({ k: 'warn', t: s + ' 赛道占账户 ' + (v / A * 100).toFixed(1) + '%，超过 ' + (R.maxSector * 100).toFixed(0) + '% 上限' });
    }
    // ③ 深亏的：要求回答"当初买它的理由还成立吗"
    const deep = holdings.filter((h) => {
      const cost = (h.cost ?? 0) * (h.qty ?? 0);
      return cost > 0 && (val(h) - cost) / cost <= -0.20;
    });
    if (deep.length) items.push({ k: 'check', t: deep.map((h) => h.name).join('、') + '：亏损已超 20%，加仓前先回答「当初买它的理由还成立吗」' });
    // ④ 企稳：今天有几只具备加仓前提
    const g0 = window.GATE;
    if (g0) {
      const lv = Object.values(g0.stocks);
      const none = lv.filter((s) => s.level === '微').length;
      if (none) items.push({ k: 'wait', t: none + ' 只仍在创新低 / 站不上 MA20 —— 按规则今天不许加仓' });
    }
    // ⑤ 日历（只在与个股有关时出现）
    const m = new Date().getMonth() + 1;
    if ([4, 8, 10].includes(m)) items.push({ k: 'check', t: m + ' 月是财报截止月：个股不加新仓，留意持仓个股的预约披露日' });
    // ⑥ MACD 背离（用户 2026-10-16 发的视频《看懂 MACD 背离》：价格和速度不同步）
    //    ⚠️ 只提示、不参与加仓的硬判定 —— 视频讲的是"背离是什么"，没给可执行的阈值；
    //       要不要拿它当加减仓的条件，得用户自己定（工具不替他改规则）。
    if (typeof divergence === 'function') {
      const tops = [], bots = [];
      for (const h of holdings) {
        const d = divergence(h.name);
        if (d.type === '顶') tops.push(h.name + '（' + d.dateB + ' 价格更高、DIF 更低）');
        else if (d.type === '底') bots.push(h.name + '（' + d.dateB + ' 价格更低、DIF 更高）');
      }
      if (tops.length) items.push({ k: 'warn', t: 'MACD 顶背离 ' + tops.join('、') + ' —— 价格在涨、速度没跟上' });
      if (bots.length) items.push({ k: 'check', t: 'MACD 底背离 ' + bots.join('、') + ' —— 价格在跌、跌速在放慢' });
    }
    // ⑦ 止跌五件事（视频《不破不立》）：只报进度；**放行的只有第 ⑤ 项（放量站回前高）**
    if (typeof fiveSteps === 'function') {
      const fsr = holdings.map((h) => ({ name: h.name, s: fiveSteps(h.name) })).filter((r) => r.s);
      if (fsr.length) {
        const done = fsr.filter((r) => r.s.steps[4].ok);
        items.push({
          k: done.length ? 'act' : 'wait',
          t: '止跌五件事：' + fsr.map((r) => r.name + ' ' + r.s.n + '/5').join('、') +
            (done.length ? '　已过第⑤项（放量站回前高）：' + done.map((r) => r.name).join('、')
                         : '　还没有一只过第⑤项（放量站回前高）—— 按新规则，一只都不放行'),
        });
      }
    }
    // ⑦-b 急跌缩量：单独报一条（视频专门提醒过的陷阱）
    if (typeof volStats === 'function') {
      const fs2 = holdings
        .map((h) => ({ name: h.name, v: window.STOCKS?.[h.name] ? volStats(window.STOCKS[h.name]) : null }))
        .filter((r) => r.v && r.v.fallingShrink);
      if (fs2.length) {
        items.push({ k: 'warn', t: '急跌缩量（不是地量见底）：' +
          fs2.map((r) => r.name + '（连跌 ' + r.v.downDays + ' 日且量缩）').join('、') +
          ' —— 视频口径：这种多是跌停卖不出去，止跌②不算达成' });
      }
    }
    // ⑧ 景气（人工判断）：视频《不破不立》的大前提 —— 景气还在，跌破前低多半只是回撤；
    //    景气走完了，新低之后还有新低。机器判不了（原话是"看未来的现金流还有多少没被价格算进去"），
    //    所以只提示，**不参与放行/否决**，等用户在卡片里标。
    if (window.GATE_PROS) {
      const g = window.GATE_PROS.get;
      const off = holdings.filter((h) => g(h.name) === 'off').map((h) => h.name);
      const unk = holdings.filter((h) => g(h.name) === 'unknown').map((h) => h.name);
      if (off.length) {
        items.push({ k: 'warn', t: '景气已走完：' + off.join('、') +
          ' —— 视频口径：景气走完了的新低之后还有新低，别把「跌破前低」当回撤' });
      } else if (unk.length) {
        items.push({ k: 'check', t: '景气还没判断：' + unk.join('、') +
          ' —— 这是"跌破前低是不是只是回撤"的大前提（在卡片里选）' });
      }
    }
    if (!items.length) items.push({ k: 'act', t: '没有需要回答的问题 —— 持仓在约束内，也没有可执行的加仓' });
    const icon = { act: '▶', wait: '■', check: '？', warn: '⚠' };
    // 口径说明：这一节的百分比分母是**账户总资产**（用户 2026-10-16 明确要求，
    // 不是持仓市值）；顺带把本机持仓快照的时间打出来，免得看的是旧数据还不知道。
    const snapAt = (() => { try { return localStorage.getItem('astock.holdings.appliedAt') || ''; } catch { return ''; } })();
    const snapTxt = snapAt ? snapAt.slice(0, 16).replace('T', ' ') : '未知';
    const basisHtml = acct?.assets
      ? '<div class="dim" style="margin-top:8px;font-size:11.5px">口径：分母 = <b>账户总资产</b> ' + (acct.assets / 10000).toFixed(2) +
        ' 万（不是持仓市值）· 持仓快照 ' + esc(snapTxt) + ' · 每次打开页面自动跟最新快照对齐。</div>'
      : '<div class="chkbox warnbox" style="margin-top:8px">⚠️ 还没同步账户总资产 —— 现在只能用<b>持仓市值</b>当分母，比例会系统性偏大。' +
        '到 ④ 点「同步持仓」把账户总览一起拉下来。</div>';
    box.innerHTML = items.map((c) => '<div class="chk ' + c.k + '"><span class="chki">' + (icon[c.k] || '·') + '</span><span>' + esc(c.t) + '</span></div>').join('') +
      basisHtml +
      '<div class="dim" style="margin-top:8px;font-size:11.5px">这一节只列<b>你的持仓</b>里需要回答的问题。大盘估值那部分在 ③。</div>';
  }

  const boot = () => {
    renderVerdict(); renderChecklist(); render();
    // 持仓卡片上的「加仓价 / 减仓价」要用本文件的 GATE_LEVELS，而 plan-holdings.js 先于本文件加载，
    // 它第一次渲染时还看不到 —— 这里让它补渲染一次。
    if (typeof window.GATE_HOLDINGS_REFRESH === 'function') window.GATE_HOLDINGS_REFRESH();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
  // 持仓或记录变化后重算（plan-holdings.js / plan-log.js 保存时会派发这个事件）
  document.addEventListener('astock:changed', () => { renderVerdict(); renderChecklist(); render(); });
})();
