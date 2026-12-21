/*HIDEBLOCKS v1  长按任意小块（卡片 .card / 面板 [data-panel] / 案例 .case）→ 隐藏并记住；底部浮条可恢复 */
(function () {
  if (window.__hbInit) return;
  window.__hbInit = true;
  // 「隐藏功能解释小字」：App 设置开启时给 <html> 加 .help-off，用下面的 CSS 隐藏说明性小字
  (function () {
    if (document.getElementById('hbHelpStyle')) return;
    var st = document.createElement('style');
    st.id = 'hbHelpStyle';
    st.textContent = 'html.help-off .hint:not(#pushDate),html.help-off .foot,html.help-off .note,html.help-off .holnote,'
      + 'html.help-off .toolfoot,html.help-off .tblx-hint,html.help-off .mhelp,html.help-off #simhint,'
      + 'html.help-off #nowMark{display:none!important}';
    (document.head || document.documentElement).appendChild(st);
  })();

  var PAGE = (location.pathname.split('/').pop() || 'index.html').replace(/\.html$/i, '') || 'index';
  var KEY = 'astock.hiddenBlocks.v1';
  var SEL = '.card, [data-panel], .case';
  function readAll() {
    try { var o = JSON.parse(localStorage.getItem(KEY) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; }
  }
  function writeAll(o) { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch (e) {} }
  var all = readAll();
  if (!Array.isArray(all[PAGE])) all[PAGE] = [];
  var list = all[PAGE];

  function els() {
    return Array.prototype.slice.call(document.querySelectorAll(SEL)).filter(function (e) {
      return !(e.closest && e.closest('#modal'));
    });
  }
  function titleOf(el) {
    var t = el.querySelector('h2,h3,.ttl > div,.ttl,.nm,.state-title,.case .nm,summary');
    var s = t ? t.textContent : (el.getAttribute('data-panel') || '小块');
    return (s || '小块').replace(/\s+/g, ' ').trim().slice(0, 20);
  }

  var bar = document.createElement('div');
  bar.id = 'hblockbar';
  bar.style.cssText = 'display:none;position:fixed;left:50%;transform:translateX(-50%);bottom:14px;z-index:99990;background:#1b2333;border:1px solid #33415c;border-radius:999px;padding:6px 10px 6px 12px;font-size:12px;color:#c3ccdb;box-shadow:0 4px 14px rgba(0,0,0,.35);align-items:center;gap:8px';
  bar.innerHTML = '<span id="hblocktxt"></span><button id="hblockbtn" type="button" style="background:#2a3850;border:0;color:#8ab4ff;border-radius:999px;padding:3px 10px;font-size:12px">恢复</button>';
  function mountBar() { if (!document.getElementById('hblockbar')) document.body.appendChild(bar); }
  function renderBar() {
    var n = list.length;
    bar.style.display = n ? 'flex' : 'none';
    var t = document.getElementById('hblocktxt');
    if (t) t.textContent = '已隐藏 ' + n + ' 个小块';
  }
  function apply() {
    var es = els();
    for (var i = 0; i < es.length; i++) {
      if (list.indexOf(i) >= 0) es[i].style.display = 'none';
    }
    renderBar();
  }
  function hide(el) {
    // 看板面板：走面板自带的 × 机制（设置页「已隐藏的面板」可恢复）
    if (el.hasAttribute('data-panel')) {
      var btns = el.querySelectorAll('.pbtn');
      for (var j = 0; j < btns.length; j++) {
        var tx = (btns[j].textContent || '').trim();
        if (tx === '×' || tx === '✕' || tx === 'x') { suppress = false; btns[j].click(); return; }
      }
    }
    var es = els(), i = es.indexOf(el);
    if (i < 0) return;
    if (list.indexOf(i) < 0) list.push(i);
    el.style.display = 'none';
    writeAll(all);
    renderBar();
    try { if (navigator.vibrate) navigator.vibrate(12); } catch (e) {}
  }
  function restoreAll() {
    list.length = 0; all[PAGE] = list; writeAll(all);
    var es = els();
    for (var i = 0; i < es.length; i++) {
      if (!es[i].hasAttribute('data-panel') || es[i].style.display === 'none') es[i].style.display = '';
    }
    renderBar();
  }
  function init() {
    mountBar();
    document.getElementById('hblockbtn').addEventListener('click', restoreAll);
    apply();
  }

  var timer = null, sx = 0, sy = 0, suppress = false;
  function clearT() { if (timer) { clearTimeout(timer); timer = null; } }
  document.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    var t = e.target && e.target.closest ? e.target.closest(SEL) : null;
    if (!t) return;
    if (e.target.closest('input,select,textarea,button,a,.modal,#modal')) return;
    if (e.target.closest('.no-hide')) return;
    sx = e.clientX; sy = e.clientY;
    clearT();
    timer = setTimeout(function () {
      timer = null;
      suppress = true;
      setTimeout(function () { suppress = false; }, 450);
      hide(t);
    }, 550);
  }, { passive: true });
  document.addEventListener('pointermove', function (e) {
    if (timer && (Math.abs(e.clientX - sx) > 8 || Math.abs(e.clientY - sy) > 8)) clearT();
  }, { passive: true });
  document.addEventListener('pointerup', clearT, { passive: true });
  document.addEventListener('pointercancel', clearT, { passive: true });
  document.addEventListener('click', function (e) {
    if (suppress && e.isTrusted) { e.stopPropagation(); e.preventDefault(); suppress = false; }
  }, true);

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.__hiddenBlocks = {
    page: PAGE,
    list: function () {
      var es = els(), out = [];
      for (var i = 0; i < list.length; i++) {
        var e = es[list[i]];
        out.push({ i: list[i], title: e ? titleOf(e) : '小块' });
      }
      return out;
    },
    restoreAll: function () { restoreAll(); },
    addPage: function () { all[PAGE] = list; writeAll(all); }
  };
})();
