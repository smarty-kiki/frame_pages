(function () {
  'use strict';

  // 百度统计事件跟踪
  // 基础 PV 由 <head> 中的 hm.js 统计代码 + 百度统计后台「单页设置（单页应用数据统计）」自动完成，
  // 这里不调用 _trackPageview，避免重复 PV 日志。
  var track = function (category, action, label) {
    var hmt = (window._hmt = window._hmt || []);
    hmt.push(['_trackEvent', category, action, label || '']);
  };

  document.addEventListener('click', function (e) {
    var el = e.target;
    var link = el && el.closest ? el.closest('a') : null;
    if (!link) return;

    var href = link.getAttribute('href') || '';

    // GitHub 外链点击：官网与文档中心通用
    if (href.indexOf('github.com') !== -1) {
      track('外链点击', 'GitHub', href);
      return;
    }

    // 前往文档中心的 CTA 点击：按按钮文案区分（开始上手 / 阅读文档 / 快速上手指南 等）
    if (href.indexOf('docs.html') === 0) {
      var label = (link.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);
      var page = href.replace(/^docs\.html#?\/?/, '') || 'docs.html';
      track('CTA点击', label, page);
    }
  }, true);
})();
