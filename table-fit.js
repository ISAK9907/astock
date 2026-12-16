/* 窄屏适配（配合 table-fit.css，纯前端、无依赖）。做四件事：
   A. 给每张表套横向滚动容器（.tblx-wrap > .tblx），表格永不撑破卡片；
   B. 表头缩写 + 单元格合并（天数×占比、反转命中×lift），把 8 列压到 6 列；
   C. 表格真的比容器宽时，标出 swipable，露出「← 左右滑」和右侧渐隐；
   D. 顶栏按钮收进固定工具条（不再浮在正文上）、长「说明」默认折叠成一行。 */
(function () {
  var SHORT = {
    '情绪分门槛': '阈值',
    '反转命中': '反转',
    '5日胜率': '5日胜率',
    '本窗口 score 区间': '区间',
    '天数': 'n',
    '市值占比': '市值%',
    '大/中/小': '大中小',
    '综合严重度分': '严重度',
  };

  // 需要合并的列对：[左列索引, 右列索引] → 合成「15 · 2%」
  // 只对表头前两项命中下面这个组合的表生效，避免误伤。
  function mergePairs(ths) {
    var t = ths.map(function (x) { return x.trim(); });
    var out = [];
    var n = t.indexOf('天数'), p = t.indexOf('占比');
    if (n >= 0 && p === n + 1) out.push([n, p, ' · ']);
    var r = t.indexOf('反转命中'), l = t.indexOf('lift');
    if (r >= 0 && l === r + 1) out.push([r, l, ' ']);
    return out;
  }

  function applyMerge(table, pairs) {
    if (!pairs.length) return;
    // 从右往左删，避免索引错位
    pairs.slice().sort(function (a, b) { return b[0] - a[0]; }).forEach(function (pair) {
      var left = pair[0], right = pair[1], sep = pair[2];
      Array.prototype.forEach.call(table.rows, function (row) {
        var lc = row.cells[left], rc = row.cells[right];
        if (!lc || !rc) return;
        lc.innerHTML = (lc.innerHTML.trim() + sep + rc.innerHTML.trim()).replace(/\s+/g, ' ');
        rc.remove();
      });
    });
    // 表头也跟着少一格后，重新排 class 不必要，跳过
  }

  function wrap(table) {
    if (table.parentElement && table.parentElement.classList.contains('tblx')) return;
    var wrap = document.createElement('div');
    wrap.className = 'tblx-wrap';
    var hint = document.createElement('div');
    hint.className = 'tblx-hint';
    hint.textContent = '← 左右滑看完整';
    var box = document.createElement('div');
    box.className = 'tblx';
    table.parentNode.insertBefore(wrap, table);
    wrap.appendChild(hint);
    wrap.appendChild(box);
    box.appendChild(table);
  }

  function fit() {
    var tables = document.querySelectorAll('table.stbl, table.hol');
    Array.prototype.forEach.call(tables, function (t) {
      wrap(t);
      var ths = Array.prototype.map.call(t.querySelectorAll('thead th'), function (th) { return th.textContent; });
      applyMerge(t, mergePairs(ths));
      // 表头缩写
      Array.prototype.forEach.call(t.querySelectorAll('thead th'), function (th) {
        var k = th.textContent.trim();
        if (SHORT[k]) th.textContent = SHORT[k];
      });
    });
    tagDateCols();
    markSoon();
    var lastW = window.innerWidth;
    window.addEventListener('resize', function () {
      if (Math.abs(window.innerWidth - lastW) > 20) { lastW = window.innerWidth; resetTight(); }
      markSoon();
    });
    window.addEventListener('load', markSoon);
    if (window.ResizeObserver) {
      var ro = new ResizeObserver(function () { mark(); });
      Array.prototype.forEach.call(document.querySelectorAll('.tblx-wrap'), function (w) {
        ro.observe(w);
        var tb = w.querySelector('table');
        if (tb) ro.observe(tb);   // 表格自身宽度变化（字体加载、图表重排）也要重算
      });
    }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(markSoon);
    // 页面里图表/卡片是异步渲染的，DOM 一变就重算（防抖 120ms）
    if (window.MutationObserver) {
      var moTimer = null;
      var mo = new MutationObserver(function () {
        clearTimeout(moTimer);
        moTimer = setTimeout(mark, 120);
      });
      mo.observe(document.body, { childList: true, subtree: true, characterData: true });
    }
  }

  // 首列普遍不拆字；只有真的很长的首列（事件标题类）才允许折行
  function tagFirstCols() {
    Array.prototype.forEach.call(document.querySelectorAll('table.stbl, table.hol'), function (t) {
      Array.prototype.forEach.call(t.rows, function (r) {
        var c = r.cells[0];
        if (!c || c.classList.contains('longfirst')) return;
        if ((c.textContent || '').replace(/\s+/g, '').length > 12) c.classList.add('longfirst');
      });
    });
  }

  // 日期列单独标记：不拆字，仍在横向滚动容器内
  function tagDateCols() {
    Array.prototype.forEach.call(document.querySelectorAll('table.stbl, table.hol'), function (t) {
      var rows = Array.prototype.slice.call(t.rows);
      if (!rows.length) return;
      var first = rows.map(function (r) { return r.cells[0]; }).filter(Boolean);
      if (!first.length) return;
      var dates = first.filter(function (c) {
        // 单元格里可能带换行（2025-\n04-07），先去空白再判断
        return /^\d{4}-\d{2}-\d{2}$/.test((c.textContent || '').replace(/\s+/g, ''));
      }).length;
      if (dates >= Math.max(3, first.length * 0.6)) {
        first.forEach(function (c) { c.classList.add('datecol'); });
      }
    });
  }

  // 只差一点点的表：压一次字号就够，压完不要因为「已经不溢出了」又退回去
  function mark() {
    tagDateCols();   // 表格可能是异步渲染的，每次重算都补标一次
    tagFirstCols();
    Array.prototype.forEach.call(document.querySelectorAll('.tblx-wrap'), function (w) {
      var box = w.querySelector('.tblx');
      if (!box) return;
      var over = box.scrollWidth - box.clientWidth;
      if (over > 2 && over < 40 && w.dataset.tight !== '1') {
        w.dataset.tight = '1';
        w.classList.add('tight');
        over = box.scrollWidth - box.clientWidth;
      }
      w.classList.toggle('swipable', over > 2);
    });
  }

  // 窗口宽度真的变了才允许重来（避免窄→宽之后还压着小字号）
  function resetTight() {
    Array.prototype.forEach.call(document.querySelectorAll('.tblx-wrap'), function (w) {
      delete w.dataset.tight;
      w.classList.remove('tight');
    });
  }


  function markSoon() {
    mark();
    requestAnimationFrame(mark);
    // 图表/字体是异步渲染的，多算几次，避免初次测量时表格还没到最终宽度
    [300, 1200, 2500, 4000].forEach(function (t) { setTimeout(mark, t); });
  }

  /* ---------- D1 顶栏工具条：把浮在正文上的按钮收进一条工具栏 ---------- */
  function makeFoldChip() {
    var fc = document.createElement('button');
    fc.type = 'button';
    fc.className = 'foldchip';
    fc.textContent = '\u8bf4\u660e \u25be';
    fc.addEventListener('click', function () {
      var anyOpen = foldBoxes.some(function (b) { return !b.classList.contains('collapsed'); });
      foldBoxes.forEach(function (b) { b.classList.toggle('collapsed', anyOpen); });
      fc.textContent = anyOpen ? '\u8bf4\u660e \u25be' : '\u8bf4\u660e \u25b4';
      fc.setAttribute('aria-expanded', anyOpen ? 'false' : 'true');
    });
    return fc;
  }

  function buildToolbar() {
    if (document.querySelector('.htools')) return;
    if (IS_APP) {
      if (!foldBoxes.length) return;
      var ab = document.createElement('div');
      ab.className = 'htools htools-app';
      ab.appendChild(makeFoldChip());
      var sp0 = document.createElement('span');
      sp0.className = 'htools-sp';
      ab.appendChild(sp0);
      document.body.insertBefore(ab, document.body.firstChild);
      document.body.classList.add('has-htools');
      return;
    }
    var tb = document.getElementById('themeBtn');
    var pb = document.getElementById('pwaBtn');
    var tip = document.getElementById('pwaTip');
    var up = document.getElementById('updBtn');
    if (!tb && !pb && !up) return;
    var bar = document.createElement('div');
    bar.className = 'htools';
    var sp = document.createElement('span');
    sp.className = 'htools-sp';
    bar.appendChild(sp);
    if (foldBoxes.length) bar.appendChild(makeFoldChip());
    if (tb) bar.appendChild(tb);
    if (pb) bar.appendChild(pb);
    if (up) bar.appendChild(up);
    document.body.insertBefore(bar, document.body.firstChild);
    if (tip) {
      var htip = document.createElement('div');
      htip.className = 'htip';
      htip.appendChild(tip);
      bar.parentNode.insertBefore(htip, bar.nextSibling);
    }
    // App 里这些按钮被原生顶栏接管（CSS 隐藏）→ 就地剔掉，只留「说明」
    function clean() {
      [].slice.call(bar.children).forEach(function (ch) {
        if (ch.classList.contains('htools-sp')) return;
        if (ch.getClientRects().length === 0) ch.remove();
      });
      var hasBtn = [].slice.call(bar.children).some(function (ch) {
        return !ch.classList.contains('htools-sp');
      });
      if (!hasBtn) {
        bar.remove();
        var ht = document.querySelector('.htip');
        if (ht) ht.remove();
      } else {
        document.body.classList.add('has-htools');
      }
    }
    clean();
    [350, 1200, 3000].forEach(function (ms) { setTimeout(clean, ms); });
  }

  var foldBoxes = [];

  // App 内会把 #app=1（在线）或 #app（离线资源）带进来：只保留「说明」，其余按钮由原生顶栏接管
  var IS_APP = /(?:[?&]app=1)/.test(location.search) || location.hash.indexOf('app') >= 0;
  try { document.documentElement.setAttribute('data-isapp', IS_APP ? '1' : '0'); } catch (e) {}

  /* ---------- D2 长说明折叠：默认只留一行，点「展开说明」看全文 ---------- */
  function foldNotes() {
    var notes = [].slice.call(document.querySelectorAll('div.tiny, .foot')).filter(function (n) {
      if (n.dataset.folded === '1') return false;
      if (n.closest('.foldbox')) return false;
      var len = (n.textContent || '').trim().length;
      var h = n.getBoundingClientRect().height;
      if (n.classList.contains('foot')) return len >= 300 && h >= 140;   // 只折真正长的那块
      return len >= 180;
    });
    notes.forEach(function (n) {
      if (n.dataset.folded === '1') return;
      n.dataset.folded = '1';
      // 同一父节点下、紧挨着的长说明并成一组，只给一个开关
      var group = [n];
      var sib = n.nextElementSibling;
      while (sib && sib.tagName === 'DIV' && (sib.classList.contains('tiny') || sib.classList.contains('foot')) &&
             (sib.textContent || '').trim().length >= 180) {
        sib.dataset.folded = '1';
        group.push(sib);
        sib = sib.nextElementSibling;
      }
      var box = document.createElement('div');
      box.className = 'foldbox collapsed';
      n.parentNode.insertBefore(box, n);
      group.forEach(function (g) { box.appendChild(g); });
      foldBoxes.push(box);
    });
  }

  var fitDone = false;
  // 图里的注解文字是画在 SVG 里的，窄屏会超出 viewBox 被裁 → 超出就截断加省略号
  function fitSvgText() {
    if (window.innerWidth > 560) return;
    Array.prototype.forEach.call(document.querySelectorAll('svg text'), function (t) {
      if (t.dataset.ft === '1') return;
      var svg = t.ownerSVGElement;
      if (!svg) return;
      var vb = svg.viewBox && svg.viewBox.baseVal;
      var W = (vb && vb.width) || svg.clientWidth;
      if (!W) return;
      var full = t.textContent;
      var b;
      try { b = t.getBBox(); } catch (e) { return; }
      if (b.x + b.width <= W - 2) return;
      t.dataset.ft = '1';
      for (var k = full.length - 1; k > 3; k--) {
        t.textContent = full.slice(0, k) + '…';
        try { b = t.getBBox(); } catch (e) { return; }
        if (b.x + b.width <= W - 2) return;
      }
      t.textContent = '';
    });
  }

  function layout() {
    if (!fitDone) { fitDone = true; fit(); }   // 表格包裹/合并只在第一次做
    foldNotes();
    buildToolbar();
    mark();
    fitSvgText();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { setTimeout(layout, 0); });
  } else {
    setTimeout(layout, 0);
  }
  window.__astockFit = function () { try { resetTight(); layout(); } catch (e) {} };

  window.addEventListener('load', function () {
    layout();
    [300, 1200, 2500].forEach(function (t) { setTimeout(layout, t); });
  });
})();
