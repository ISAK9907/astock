// 顶部日期滚轮：回看历史推送（收盘 + 盘前）
// 数据来自 window.PUSHLOG（build-dashboard 内联的 push-archive.json）
(function () {
  const LOG = window.PUSHLOG || [];
  const bar = document.getElementById('rollerBar');
  const strip = document.getElementById('rStrip');
  const panel = document.getElementById('pushPanel');
  const bodyEl = document.getElementById('pushBody');
  const headDate = document.getElementById('pushDate');
  const countEl = document.getElementById('rCount');
  if (!bar || !strip) return;
  if (!LOG.length) { bar.hidden = true; return; }

  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const WD = ['日', '一', '二', '三', '四', '五', '六'];

  // 按日期归并
  const byDate = new Map();
  for (const e of LOG) {
    if (!byDate.has(e.date)) byDate.set(e.date, {});
    byDate.get(e.date)[e.kind] = e;
  }
  // 日期条的候选日 = 推送归档日 ∪ 温度历史里的全部交易日。
  // 之前只补了最新一天，手工补跑没有推送归档的 12-30 就从日期条里消失了（2026-12-31 用户反馈）。
  // 取并集并按日期升序：每个有行情的交易日都能点，推送归档只决定当天有没有推送可看。
  const dateSet = new Set(byDate.keys());
  try {
    for (const r of (window.TEMP_HIST || [])) { if (r && r[0]) dateSet.add(r[0]); }
  } catch (e) {}
  const dates = [...dateSet].sort(); // 升序，最新的在右边
  let cur = dates[dates.length - 1];
  let shown = true;

  const chipOf = (d) => strip.querySelector(`[data-date="${d}"]`);
  const latest = dates[dates.length - 1];

  // 通知顶部阶段卡/指标模块：日期条现在指向哪一天（shown=false 表示历史推送面板收起，回到最新一天）
  function emit() {
    const d = shown ? cur : latest;
    try { window.dispatchEvent(new CustomEvent('astock:date', { detail: { date: d, shown: shown, latest: latest } })); } catch (e) {}
  }

  function renderStrip() {
    strip.innerHTML = '';
    for (const d of dates) {
      const rec = byDate.get(d) || {};
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rchip' + (d === cur && shown ? ' on' : '');
      b.dataset.date = d;
      const wd = WD[new Date(d + 'T00:00:00').getDay()];
      b.innerHTML = `<b>${d.slice(5)}</b><em>周${wd}</em>` +
        (rec.premarket && rec.close ? '<i class="both"></i>' : rec.premarket ? '<i class="pm"></i>' : '');
      b.title = `${d} 周${wd}${rec.premarket ? ' · 盘前' : ''}${rec.close ? ' · 收盘' : ''}`;
      b.addEventListener('click', () => {
        if (d === cur && shown) { shown = false; renderStrip(); if (panel) panel.hidden = true; emit(); return; }
        select(d);
      });
      strip.appendChild(b);
    }
  }

  function select(d) {
    cur = d;
    shown = true;
    renderStrip();
    const rec = byDate.get(d) || {};
    const kinds = [];
    if (rec.premarket) kinds.push('premarket');
    if (rec.close) kinds.push('close');
    if (headDate) headDate.textContent = `${d} 周${WD[new Date(d + 'T00:00:00').getDay()]} · ${kinds.map((k) => (k === 'premarket' ? '盘前' : '收盘')).join(' + ')}`;
    if (bodyEl) {
      bodyEl.innerHTML = kinds.length
        ? kinds
          .map((k) => {
            const e = rec[k];
            return `<div class="pushcard ${k}"><div class="pc-h">${k === 'premarket' ? '盘前' : '收盘'}推送<span>${e.title}</span></div><pre>${esc(e.body)}</pre></div>`;
          })
          .join('')
        : '<div class="pushcard" style="opacity:.75;padding:12px 14px">当日暂无推送归档，顶部数据已更新。</div>';
    }
    if (panel) panel.hidden = false;
    const el = chipOf(d);
    if (el && el.scrollIntoView) { try { el.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); } catch { /* 忽略 */ } }
    emit();
  }

  const step = (k) => {
    const i = dates.indexOf(cur);
    const j = i + k;
    if (j >= 0 && j < dates.length) select(dates[j]);
  };
  const prev = document.getElementById('rPrev');
  const next = document.getElementById('rNext');
  if (prev) prev.addEventListener('click', () => step(-1));
  if (next) next.addEventListener('click', () => step(1));
  if (countEl) countEl.textContent = `${dates.length} 天`;

  // 键盘左右键也能翻
  window.addEventListener('keydown', (e) => {
    if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'ArrowRight') step(1);
  });

  renderStrip();
  window.__dateRoller = {
    dates: dates,
    latest: latest,
    select: select,
    get: () => ({ date: shown ? cur : latest, shown: shown, latest: latest }),
  };
  const curRec = byDate.get(cur);
  if (curRec && (curRec.premarket || curRec.close)) {
    select(cur); // 默认展示最近一天
  } else {
    // 最新交易日只有温度/看板数据、没有推送归档：默认收起推送面板，顶部直接显示当前阶段
    shown = false;
    renderStrip();
    if (panel) panel.hidden = true;
    const el = chipOf(cur);
    if (el && el.scrollIntoView) { try { el.scrollIntoView({ inline: 'center', block: 'nearest' }); } catch (e) {} }
    emit();
  }
})();
