/*LIVELAYER v1  速览 · 盘中实时（温度 T / 分化 D / 上证指数，每 30 秒自动刷新）*/
(function () {
  if (window.__liveLayer) return;
  window.__liveLayer = true;
  var CFG = window.LIVE_TEMP;
  if (!CFG || !CFG.rate) return;
  var UT = 'ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt';

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { return '' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()); }
  function hm(d) { return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function inSession() {
    var d = new Date(), w = d.getDay();
    if (w === 0 || w === 6) return false;
    var m = d.getHours() * 60 + d.getMinutes();
    return m >= 9 * 60 + 20 && m <= 15 * 60 + 5;
  }

  var st = { ok: false, up: 0, dn: 0, fl: 0, rate: 0, zt: 0, dt: 0, dtOk: false, zb: 0, maxLb: 0, sh: 0, shPct: 0, csiPct: 0, hsPct: 0, amt: null, T: null, D: null, sentEst: null, at: '' };
  var seq = 0;

  function jsonp(url, name) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      var t = setTimeout(function () { done(); reject(new Error('timeout')); }, 9000);
      function done() {
        clearTimeout(t);
        try { delete window[name]; } catch (e) { window[name] = undefined; }
        if (s.parentNode) s.parentNode.removeChild(s);
      }
      window[name] = function (j) { done(); resolve(j); };
      s.onerror = function () { done(); reject(new Error('net')); };
      s.src = url + '&cb=' + name + '&_=' + Math.random().toString(36).slice(2);
      document.head.appendChild(s);
    });
  }

  function loadScript(url, name) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      var t = setTimeout(function () { reject(new Error('timeout')); }, 9000);
      s.onload = function () { clearTimeout(t); resolve(name); };
      s.onerror = function () { clearTimeout(t); reject(new Error('net')); };
      s.src = url;
      document.head.appendChild(s);
    });
  }

  function pctRank(arr, v) {
    var m = arr.length, c = 0;
    for (var i = 0; i < m; i++) if (arr[i] != null && arr[i] <= v) c++;
    return Math.round(1000 * c / m) / 10;
  }

  function tick() {
    var my = ++seq, d = new Date(), today = ymd(d);
    var jobs = [];
    st.dtOk = false;
    jobs.push(jsonp('https://push2ex.eastmoney.com/getTopicZDFenBu?' + UT, '__lvFen' + my).then(function (j) {
      if (my !== seq) return;
      if (j && j.data && String(j.data.qdate) === today && j.data.fenbu) {
        var up = 0, dn = 0, fl = 0;
        for (var i = 0; i < j.data.fenbu.length; i++) {
          var b = j.data.fenbu[i];
          for (var k in b) { var v = +k; if (v > 0) up += b[k]; else if (v < 0) dn += b[k]; else fl += b[k]; }
        }
        if (up + dn + fl > 100) { st.up = up; st.dn = dn; st.fl = fl; st.rate = Math.round(1000 * up / (up + dn + fl)) / 10; }
      }
    }));
    jobs.push(jsonp('https://push2ex.eastmoney.com/getTopicZTPool?' + UT + '&Pageindex=0&pagesize=500&sort=fbt%3Aasc&date=' + today, '__lvZt' + my).then(function (j) {
      if (my !== seq) return;
      if (j && j.data && j.data.pool) {
        var mx = 0;
        for (var i = 0; i < j.data.pool.length; i++) { var n = +j.data.pool[i].lbc || 0; if (n > mx) mx = n; }
        st.zt = j.data.tc != null ? +j.data.tc : j.data.pool.length;
        st.maxLb = mx;
      }
    }));
    jobs.push(jsonp('https://push2ex.eastmoney.com/getTopicZBPool?' + UT + '&Pageindex=0&pagesize=500&sort=fbt%3Aasc&date=' + today, '__lvZb' + my).then(function (j) {
      if (my !== seq) return;
      if (j && j.data) st.zb = +(j.data.tc != null ? j.data.tc : (j.data.pool ? j.data.pool.length : 0));
    }));
    jobs.push(jsonp('https://push2ex.eastmoney.com/getTopicDTPool?' + UT + '&Pageindex=0&pagesize=500&sort=fund%3Aasc&date=' + today, '__lvDt' + my).then(function (j) {
      if (my !== seq) return;
      if (j && j.data) { st.dt = +(j.data.tc != null ? j.data.tc : (j.data.pool ? j.data.pool.length : 0)); st.dtOk = true; }
    }));
    jobs.push(loadScript('https://qt.gtimg.cn/q=s_sh000001,s_sz399001,s_sh000300', '__lvTx' + my).then(function () {
      if (my !== seq) return;
      function parse(n) { var s = window['v_' + n]; if (!s) return null; var p = s.split('~'); return { v: +p[3], pct: +p[5], amt: +p[7] }; }
      var a = parse('s_sh000001'), sz = parse('s_sz399001'), b = parse('s_sh000300');
      if (a && a.v > 0) { st.sh = a.v; st.shPct = a.pct; }
      if (b && b.v > 0) st.hsPct = b.pct;
      // 腾讯简版指数的成交额第 8 列单位是万元；沪+深合计折算成亿元
      if (a && sz && a.amt > 0 && sz.amt > 0) st.amt = Math.round((a.amt + sz.amt) / 10) / 1000;
    }));
    jobs.push(jsonp('https://push2.eastmoney.com/api/qt/stock/get?secid=2.932000&fields=f43,f170,f58', '__lvCsi' + my).then(function (j) {
      if (my !== seq) return;
      if (j && j.data && j.data.f43 > 0) st.csiPct = (+j.data.f170) / 100;
    }));

    return Promise.all(jobs.map(function (p) { return p.catch(function () {}); })).then(function () {
      if (my !== seq) return;
      if (!st.up || st.zt == null || !st.maxLb) return;
      var P_rate = pctRank(CFG.rate, st.rate), P_zt = pctRank(CFG.zt, st.zt);
      var P_lb = pctRank(CFG.maxLb, st.maxLb), P_zb = pctRank(CFG.zbRate, st.zt + st.zb > 0 ? Math.round(1000 * st.zb / (st.zt + st.zb)) / 10 : 0);
      st.T = Math.round(10 * (0.40 * P_rate + 0.25 * P_zt + 0.15 * P_lb + 0.20 * (100 - P_zb))) / 10;
      st.D = Math.round(100 * (st.csiPct - st.hsPct)) / 100;
      // 盘后恐慌分位 sent = 日度严重度分的经验分位；盘中只有跌停家数这一维实时可得，
      // 用「当前跌停家数」在历史日度跌停家数中的分位做实时估算（与收盘口径区分标注）。
      var LS = window.LIVE_SENT;
      st.sentEst = null;
      if (st.dtOk && LS && Array.isArray(LS.dts) && LS.dts.length) {
        var dts = LS.dts, n = dts.length, less = 0, eq = 0;
        for (var ii = 0; ii < n; ii++) { if (dts[ii] < st.dt) less++; else if (dts[ii] === st.dt) eq++; }
        st.sentEst = Math.round((less + 0.5 * eq) / n * 1000) / 10;
      }
      st.at = hm(new Date());
      st.ok = true;
      apply();
    });
  }

  function zoneOf(t) { return t < 20 ? '冰点' : t < 40 ? '冷' : t < 60 ? '常温' : t < 80 ? '热' : '沸点'; }

  function apply() {
    if (!st.ok) return;
    // 顶部新卡片（阶段卡 + 温度/分化/涨跌停模块 + 分时 sparkline）由 today-layer.js 统一渲染/更新
    if (window.__tld && typeof window.__tld._livemark === 'function') { try { window.__tld._livemark(st); } catch (e) {} }
  }

  window.__LIVE_LAYER = { tick: tick, state: st, apply: apply };

  function loop() {
    if (!inSession()) return;
    tick().catch(function () {});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(loop, 800); });
  else setTimeout(loop, 800);
  setInterval(function () { if (inSession()) tick().catch(function () {}); }, 30000);
})();
