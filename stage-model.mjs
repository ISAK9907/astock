// 当前环境判断的多维度模型（参照桃哥：股票群体 → 位置与空间 → 成交与参与 → 压力/修复）
// 只做环境描述与历史统计；不输出个股交易胜率，不构成投资建议。
// 输出窗口脚本 window.STAGE_MODEL，由 today-layer.js 的阶段卡图形化展示。
import { readFileSync } from 'node:fs';

function zoneName(T, zones) {
  for (const z of zones || []) if (T >= z.lo && T < z.hi) return z.key;
  return T < 20 ? '冰点' : T < 40 ? '冷' : T < 60 ? '常温' : T < 80 ? '热' : '沸点';
}
function avg(a) { return a.length ? a.reduce((s, v) => s + v, 0) / a.length : null; }
function stat(vals) {
  const v = vals.filter((x) => typeof x === 'number' && isFinite(x));
  if (!v.length) return { n: 0, avg: null, win: null };
  return { n: v.length, avg: Math.round((avg(v)) * 100) / 100, win: Math.round((v.filter((x) => x > 0).length / v.length) * 100) };
}
function bucket(v, lo, hi) { return v == null ? null : v >= hi ? 'high' : v <= lo ? 'low' : 'mid'; }

export function buildStageModel(temp, dl) {
  const rows = (temp && Array.isArray(temp.daily) ? temp.daily : []).filter((r) => r && r.T != null && r.d);
  const zones = (temp && temp.zones) || [];
  const series = (dl && dl.series) || {};
  const shByD = new Map(((series.sh && series.sh.bars) || []).map((b) => [b.d, b]));
  const szczByD = new Map(((series.szcz && series.szcz.bars) || []).map((b) => [b.d, b]));
  const csiByD = new Map(((series.csi2000 && series.csi2000.bars) || []).map((b) => [b.d, b]));
  const n = rows.length;
  if (!n) return { generatedAt: new Date().toISOString(), current: null, conditions: [], baseline: stat([]) };

  const feat = rows.map((r, i) => {
    const csi = (csiByD.get(r.d) || {}).c || null;
    const sh = (shByD.get(r.d) || {}).c ?? null;
    const a = shByD.get(r.d), b = szczByD.get(r.d);
    const amt = a && b && a.amt != null && b.amt != null ? Math.round((a.amt + b.amt) / 1e8 * 100) / 100 : null;
    return { ...r, i, csi, sh, amt };
  });

  // 派生特征（只用当时及之前的数据，不用未来）
  for (let i = 0; i < n; i++) {
    const f = feat[i];
    f.z = zoneName(f.T, zones);
    const prev5T = i >= 5 ? feat[i - 5].T : null;
    f.t5 = prev5T == null || f.T == null ? null : Math.round((f.T - prev5T) * 10) / 10;
    f.trend = f.t5 == null ? null : f.t5 >= 8 ? '升温' : f.t5 <= -8 ? '降温' : '走平';
    f.dstate = f.D == null ? null : f.D >= 0.5 ? '小盘强' : f.D <= -0.5 ? '小盘弱' : '均衡';
    f.dlabel = f.D == null ? null : f.D >= 0.5 ? '小盘偏强' : f.D <= -0.5 ? '小盘偏弱' : '大小盘均衡';
    if (i >= 5 && f.amt != null) {
      const prev = feat.slice(i - 5, i).map((x) => x.amt).filter((x) => x != null);
      const ma = avg(prev);
      f.amtRatio = ma ? Math.round(f.amt / ma * 100) / 100 : null;
    }
    f.amtstate = f.amtRatio == null ? null : f.amtRatio >= 1.1 ? '放量' : f.amtRatio <= 0.9 ? '缩量' : '量能平稳';
    if (i >= 59 && f.sh != null) {
      const cl = feat.slice(i - 59, i + 1).map((x) => x.sh).filter((x) => x != null);
      const mn = Math.min(...cl), mx = Math.max(...cl);
      f.shPos60 = mx > mn ? Math.round((f.sh - mn) / (mx - mn) * 1000) / 10 : null;
    }
    f.posstate = f.shPos60 == null ? null : f.shPos60 >= 70 ? '高位' : f.shPos60 <= 30 ? '低位' : '中位';
    f.csi5 = i >= 5 && f.csi != null && feat[i - 5].csi ? Math.round((f.csi / feat[i - 5].csi - 1) * 10000) / 100 : null;
    f.fwd5 = i + 5 < n && f.csi && feat[i + 5].csi ? Math.round((feat[i + 5].csi / f.csi - 1) * 10000) / 100 : null;
    f.fwd20 = i + 20 < n && f.csi && feat[i + 20].csi ? Math.round((feat[i + 20].csi / f.csi - 1) * 10000) / 100 : null;
  }

  const cur = feat[n - 1];
  const hist = feat.slice(0, n - 1); // 不含当天，避免把当天算进样本
  const conditions = [];
  function add(key, label, pred) {
    const sub = hist.filter((x) => pred(x));
    const s20 = stat(sub.map((x) => x.fwd20));
    const s5 = stat(sub.map((x) => x.fwd5));
    conditions.push({ key, label, n: s20.n, avg: s20.avg, win: s20.win, avg5: s5.avg, win5: s5.win, n5: s5.n });
  }
  add('zone', '同温度档「' + cur.z + '」', (x) => x.z === cur.z);
  if (cur.trend) add('trend', '同档 + 温度5日' + cur.trend, (x) => x.z === cur.z && x.trend === cur.trend);
  if (cur.dstate) add('d', '同档 + ' + cur.dlabel, (x) => x.z === cur.z && x.dstate === cur.dstate);
  if (cur.amtstate) add('amt', '同档 + ' + cur.amtstate, (x) => x.z === cur.z && x.amtstate === cur.amtstate);
  if (cur.posstate) add('pos', '同档 + 上证' + cur.posstate, (x) => x.z === cur.z && x.posstate === cur.posstate);
  if (cur.trend && cur.dstate && cur.amtstate && cur.posstate) {
    add('combo', '同档 + 趋势/分化/量能/位置同向', (x) => x.z === cur.z && x.trend === cur.trend && x.dstate === cur.dstate && x.amtstate === cur.amtstate && x.posstate === cur.posstate);
  }
  const base = stat(hist.map((x) => x.fwd20));
  const base5 = stat(hist.map((x) => x.fwd5));
  return {
    generatedAt: new Date().toISOString(),
    date: cur.d,
    current: {
      d: cur.d, T: cur.T, z: cur.z, D: cur.D, dlabel: cur.dlabel, dstate: cur.dstate,
      rate: cur.rate, zt: cur.zt, dt: cur.dt, zb: cur.zb, maxLb: cur.maxLb,
      amt: cur.amt, amtRatio: cur.amtRatio, amtstate: cur.amtstate,
      sh: cur.sh, shChg: cur.shChg, shPos60: cur.shPos60, posstate: cur.posstate,
      csi: cur.csi, csi5: cur.csi5, t5: cur.t5, trend: cur.trend,
    },
    conditions,
    baseline: { n: base.n, avg: base.avg, win: base.win, avg5: base5.avg, win5: base5.win, n5: base5.n },
    horizon: '20 日 / 5 日（中证2000）',
    caveat: '历史统计只描述环境，不是个股交易胜率；分层后样本会变少，样本<10 尤其要谨慎看。',
  };
}

// 独立运行：写出 stage-model.json 供检查
if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('stage-model.mjs')) {
  try {
    const temp = JSON.parse(readFileSync('temperature.json', 'utf8'));
    const dl = JSON.parse(readFileSync('daily-long.json', 'utf8'));
    const m = buildStageModel(temp, dl);
    console.log(JSON.stringify(m, null, 1));
  } catch (e) { console.error(e.message); process.exit(1); }
}
