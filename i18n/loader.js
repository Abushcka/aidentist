// AI Dentist — загрузчик языка (для страниц, где нельзя встроенный <script>: суперадминка с CSP).
(function () {
  var l; try { l = localStorage.getItem("lang"); } catch (e) {}
  if (!l) { var n = (navigator.language || "").slice(0, 2).toLowerCase(); l = { ky: "ky", uz: "uz", en: "en" }[n] || "ru"; }
  if (!/^(ru|ky|uz|en)$/.test(l)) l = "ru";
  window.LANG = l; document.documentElement.lang = l;
  document.write('<script src="/i18n/core.js?v=2"><\/script>' + (l !== "ru" ? '<script src="/i18n/' + l + '.js?v=2"><\/script>' : ""));
})();
