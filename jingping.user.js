// ==UserScript==
// @name         净屏 · 页面广告清理（手机版）
// @namespace    jingping
// @version      1.0.0
// @description  自动隐藏页面广告位、悬浮遮罩、下载引导条与动态注入的广告，并拦截弹窗跳转。与 uBlock/AdGuard 互补，专治同源注入广告。
// @author       WorkBuddy
// @match        *://*/*
// @run-at       document-start
// @grant        none
// @noframes
// ==/UserScript==

(function () {
  'use strict';
  if (window.__JINGPING__) return;
  window.__JINGPING__ = true;

  var KEY = 'jingping_cfg_v1';
  var cfg = { enabled: true, strong: false, blockPopups: true, paused: [] };
  try {
    var saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    cfg = Object.assign(cfg, saved);
  } catch (e) {}

  var host = location.hostname.replace(/^www\./, '');
  var hits = 0;
  var removedSet = new WeakSet();

  function isPaused() {
    var list = cfg.paused || [];
    for (var i = 0; i < list.length; i++) {
      var h = list[i];
      if (host === h || host.slice(-(h.length + 1)) === '.' + h) return true;
    }
    return false;
  }

  function isActive() {
    return !!cfg.enabled && !isPaused();
  }

  var TOKEN_RE = /(?:^|[-_\s])(ad|ads|adv|advert|adverts|advertisement|advertising|adsense|adsbygoogle|adbox|adwrap|adzone|adslot|adunit|adcontainer|gg|guanggao|tuiguang|popunder|interstitial|sponsor|sponsored|promo|advertorial)(?:[-_\s0-9]|$)/i;
  var AD_TEXT = /(广告|推广|赞助|立即下载|下载\s*APP|安装客户端|打开\s*APP|扫码下载|点击下载|打开客户端)/;
  var ANTIBLOCK = /(关闭广告拦截|屏蔽广告|广告拦截插件|ad\s*block|请关闭.{0,6}拦截)/i;

  var HARD_SELECTORS = [
    'ins.adsbygoogle',
    '[id^="ad-"]',
    '[id^="ads-"]',
    '[id^="ad_"]',
    '[class^="ad-"]',
    '[class^="ads-"]',
    '[class*=" ads-"]',
    '[class*="adsbygoogle"]',
    '[id*="cpro"]',
    '[class*="cpro"]',
    'iframe[src*="doubleclick"]',
    'iframe[src*="googlesyndication"]',
    'iframe[src*="cpro.baidu"]',
    'iframe[src*="pos.baidu"]'
  ];

  function textOf(el) {
    var t = el.innerText;
    if (typeof t !== 'string') t = el.textContent || '';
    return t.replace(/\s+/g, ' ').trim();
  }

  function tagOf(el) {
    var c = '';
    if (typeof el.className === 'string') c = el.className;
    else if (el.className && el.className.baseVal) c = el.className.baseVal;
    return ' ' + (el.id || '') + ' ' + c + ' ';
  }

  function hasProtected(el) {
    if (!el.querySelector) return false;
    return !!el.querySelector('video,canvas,input,textarea,select,[contenteditable="true"]');
  }

  function hide(el) {
    if (!el || !el.isConnected || removedSet.has(el)) return false;
    var tag = el.tagName;
    if (tag === 'HTML' || tag === 'BODY' || tag === 'HEAD') return false;
    removedSet.add(el);
    el.style.setProperty('display', 'none', 'important');
    el.style.setProperty('pointer-events', 'none', 'important');
    hits++;
    return true;
  }

  function unlockScroll() {
    document.documentElement.style.setProperty('overflow', 'auto', 'important');
    if (document.body) document.body.style.setProperty('overflow', 'auto', 'important');
  }

  function sweepHard(root) {
    for (var i = 0; i < HARD_SELECTORS.length; i++) {
      var list;
      try {
        list = root.querySelectorAll(HARD_SELECTORS[i]);
      } catch (e) {
        continue;
      }
      for (var j = 0; j < list.length; j++) {
        var el = list[j];
        if (!el.isConnected) continue;
        if (el.querySelector && el.querySelector('video')) continue;
        hide(el);
      }
    }
  }

  function sweepByToken(root) {
    var nodes = root.querySelectorAll('[class],[id]');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (!el.isConnected || removedSet.has(el)) continue;
      if (!TOKEN_RE.test(tagOf(el))) continue;
      if (hasProtected(el)) continue;
      if (el.tagName === 'VIDEO' || el.tagName === 'CANVAS') continue;
      if (textOf(el).length > 600) continue;
      hide(el);
    }
  }

  function sweepOverlays() {
    var vw = window.innerWidth || 1;
    var vh = window.innerHeight || 1;
    var total = vw * vh;
    var cand = [];
    var seen = new Set();

    function add(el) {
      if (el && !seen.has(el)) {
        seen.add(el);
        cand.push(el);
      }
    }

    var tops = document.body ? document.body.children : [];
    for (var i = 0; i < tops.length; i++) add(tops[i]);

    var styled = document.querySelectorAll('[style*="fixed"],[style*="sticky"],[style*="z-index"]');
    for (var k = 0; k < styled.length; k++) add(styled[k]);

    // 手机屏幕小，阈值放宽一点
    var minRatio = cfg.strong ? 0.05 : 0.1;

    for (var n = 0; n < cand.length; n++) {
      var el = cand[n];
      if (!el.isConnected || removedSet.has(el)) continue;
      var cs;
      try {
        cs = getComputedStyle(el);
      } catch (e) {
        continue;
      }
      if (cs.position !== 'fixed' && cs.position !== 'sticky') continue;
      var z = parseInt(cs.zIndex, 10);
      if (!(z >= 999)) continue;

      var r = el.getBoundingClientRect();
      var ratio = (r.width * r.height) / total;
      if (ratio < minRatio) continue;
      if (hasProtected(el)) continue;

      var tx = textOf(el);
      var adish = TOKEN_RE.test(tagOf(el)) || AD_TEXT.test(tx);
      var antiblock = ANTIBLOCK.test(tx);
      var bareLayer = ratio > 0.4 && tx.length < 5;

      if (cfg.strong || adish || antiblock || bareLayer) {
        hide(el);
        unlockScroll();
      }
    }
  }

  function sweep() {
    if (!isActive()) return;
    try {
      sweepHard(document);
      sweepByToken(document);
      sweepOverlays();
    } catch (e) {}
  }

  /* 弹窗拦截 */
  var realOpen = window.open;
  var patched = false;
  function applyPopup() {
    if (isActive() && cfg.blockPopups) {
      if (!patched) {
        window.open = function () {
          return null;
        };
        patched = true;
      }
    } else if (patched) {
      window.open = realOpen;
      patched = false;
    }
  }

  /* 动态注入 */
  var timer = null;
  var lastRun = 0;

  function schedule() {
    if (!isActive()) return;
    var wait = Math.max(0, 250 - (Date.now() - lastRun));
    if (timer) clearTimeout(timer);
    timer = setTimeout(function () {
      lastRun = Date.now();
      sweep();
    }, wait);
  }

  function boot() {
    applyPopup();
    sweep();
    if (document.documentElement) {
      new MutationObserver(schedule).observe(document.documentElement, {
        childList: true,
        subtree: true
      });
    }
    setTimeout(sweep, 500);
    setTimeout(sweep, 1500);
    setTimeout(sweep, 4000);
    setTimeout(sweep, 9000);
    setTimeout(function () {
      console.log('[净屏] 本页已隐藏 ' + hits + ' 个广告元素');
    }, 5000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }

  /* 油猴菜单：切换 / 暂停本站 / 立即清理 */
  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('立即清理一次', sweep);
  }
})();
