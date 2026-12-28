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
      + 'html.help-off #nowMark,'
      + 'html.help-off .muted,html.help-off .legend,html.help-off .mark,html.help-off .gmark,html.help-off .gscale,'
      + 'html.help-off .sub,html.help-off .sub2,html.help-off .hmhint,html.help-off .hmleg,html.help-off .swhint,'
      + 'html.help-off .kv .s,html.help-off .tld-c .s,html.help-off .tld-tip,html.help-off .tld-g,html.help-off .tld-sub,'
      + 'html.help-off .ev-meta,html.help-off .ev-days,html.help-off .rv-foot,html.help-off .hmleg,' + 'html.help-off .tiny{display:none!important}';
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
    var s = '';
    if (t) {
      var c = t.cloneNode(true);
      var hs = c.querySelectorAll('.hint,.chg,.tag,.habit,.kind');
      for (var hi = 0; hi < hs.length; hi++) hs[hi].parentNode.removeChild(hs[hi]);
      s = c.textContent;
    } else s = el.getAttribute('data-panel') || '小块';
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
  // ---- 长按菜单：先问你「看说明 / 隐藏这块 / 取消」 ----
  var menuEl = null;
  function ensureMenu() {
    if (menuEl) return menuEl;
    var st = document.createElement('style');
    st.id = 'hbmenuStyle';
    st.textContent = '.hbmenu{position:fixed;inset:0;z-index:99995;background:rgba(0,0,0,.42);display:flex;align-items:flex-end;justify-content:center}'
      + '.hbmenu[hidden]{display:none}'
      + '.hbmenu-box{background:var(--card,#1b2130);color:var(--fg,#e6ebf5);width:100%;max-width:540px;border-radius:18px 18px 0 0;padding:14px 16px 18px;box-sizing:border-box}'
      + '.hbmenu-t{font-weight:700;font-size:15px;margin-bottom:6px}'
      + '.hbmenu-x{font-size:13px;line-height:1.6;white-space:pre-wrap;max-height:38vh;overflow:auto;color:var(--fg2,#b9c3d3)}'
      + '.hbmenu-x:empty{display:none}'
      + '.hbmenu button{display:block;width:100%;margin-top:9px;padding:11px 12px;border-radius:11px;border:1px solid var(--line,#2a3140);background:rgba(127,127,127,.06);color:inherit;font-size:15px;text-align:left}'
      + '.hbmenu button.hide{color:#ff9a90}'
      + '.hbmenu button.cancel{color:var(--fg2,#9aa6b8)}';
    (document.head || document.documentElement).appendChild(st);
    var d = document.createElement('div');
    d.className = 'hbmenu'; d.id = 'hbmenu'; d.hidden = true;
    d.innerHTML = '<div class="hbmenu-box"><div class="hbmenu-t" id="hbmenu-t"></div><div class="hbmenu-x" id="hbmenu-x"></div>'
      + '<button type="button" class="hide" id="hbmenu-hide">隐藏这块</button>'
      + '<button type="button" class="cancel" id="hbmenu-cancel">取消</button></div>';
    document.body.appendChild(d);
    d.addEventListener('click', function (e) { if (e.target === d) closeMenu(); });
    document.getElementById('hbmenu-cancel').addEventListener('click', closeMenu);
    document.getElementById('hbmenu-hide').addEventListener('click', function () {
      var el = d._el; closeMenu(); if (el) hide(el);
    });
    menuEl = d;
    return d;
  }
  function closeMenu() { if (menuEl) menuEl.hidden = true; }
  function explainOf(el) {
    var out = [], pd = el.querySelector('.pdesc');
    if (pd) out.push(pd.textContent);
    var ns = el.querySelectorAll('.hint,.foot,.note,.holnote,.toolfoot,.tblx-hint,.mhelp,#simhint,#nowMark,.sub,.desc');
    for (var i = 0; i < ns.length; i++) out.push(ns[i].textContent);
    var seen = {}, res = [];
    for (var j = 0; j < out.length; j++) {
      var tx = (out[j] || '').replace(/\s+/g, ' ').trim();
      if (tx.length > 4 && !seen[tx]) { seen[tx] = 1; res.push(tx); }
    }
    var s = res.join('\n');
    return s.length > 900 ? s.slice(0, 900) + ' …' : s;
  }
  function openMenu(el) {
    var m = ensureMenu();
    m._el = el;
    document.getElementById('hbmenu-t').textContent = '「' + titleOf(el) + '」';
    document.getElementById('hbmenu-x').textContent = explainOf(el);
    m.hidden = false;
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
      openMenu(t);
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
