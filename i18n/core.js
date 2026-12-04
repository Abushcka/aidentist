// AI Dentist — языки интерфейса: русский (исходный), кыргызский, узбекский (новый латинский алфавит), английский.
// Панель пишет тексты по-русски; здесь они подменяются на выбранный язык прямо в странице (MutationObserver).
// Словарь: i18n/<язык>.js (ключ — русский текст, {0} {1} — подстановки). Данные (имена, заметки, протоколы) не трогаем.
"use strict";
(function () {
  const LANGS = { ky: "Кыргызча", ru: "Русский", uz: "Oʻzbekcha", en: "English" };
  const SHORT = { ky: "KY", ru: "RU", uz: "UZ", en: "EN" };
  const LOCALE = { ky: "ky-KG", ru: "ru-RU", uz: "uz-Latn-UZ", en: "en-GB" };
  const lang = LANGS[window.LANG] ? window.LANG : "ru";
  const CYR = /[А-Яа-яЁё]/;
  let D = null, PAT = [], OUT = new Set(), OUTW = new Set(), cache = new Map(), busy = false;
  const WORD = /[А-Яа-яЁёӨөҮүҢң]+/g;

  // ---- даты: свои названия месяцев и дней недели ----
  const CAL = {
    ru: { mon: ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"],
          dow: ["вс", "пн", "вт", "ср", "чт", "пт", "сб"], fmt: (d, m, w) => `${d} ${m}, ${w}` },
    ky: { mon: ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"],
          dow: ["Жк", "Дш", "Шш", "Шр", "Бш", "Жм", "Иш"], fmt: (d, m, w) => `${d}-${m}, ${w}` },
    uz: { mon: ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avgust", "sentabr", "oktabr", "noyabr", "dekabr"],
          dow: ["Ya", "Du", "Se", "Ço", "Pa", "Ju", "Şa"], fmt: (d, m, w) => `${d}-${m}, ${w}` },
    en: { mon: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
          dow: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], fmt: (d, m, w) => `${d} ${m}, ${w}` },
  };
  function day(s) { const d = new Date(s + "T12:00"), c = CAL[lang]; return c.fmt(d.getDate(), c.mon[d.getMonth()], c.dow[d.getDay()]); }

  // ---- перевод одной строки ----
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  function load(dict) {
    D = dict;
    for (const [k, v] of Object.entries(dict)) {
      OUT.add(v.trim()); for (const w of v.match(WORD) || []) OUTW.add(w);
      if (!/\{\d+\}/.test(k)) continue;
      const parts = k.split(/(\{\d+\})/), idx = [];
      let re = "^";
      for (const p of parts) { const m = p.match(/^\{(\d+)\}$/); if (m) { idx.push(+m[1]); re += "([^·\\n]*?)"; } else re += esc(p); }
      const lits = parts.filter(p => !/^\{\d+\}$/.test(p)), lit = lits.slice().sort((a, b) => b.length - a.length)[0] || "";
      if (lit.trim().length < 2) continue;                      // шаблон без опорных слов — слишком жадный
      PAT.push({ re: new RegExp(re + "$"), idx, out: v, lit, len: lits.join("").length });
    }
    PAT.sort((a, b) => b.len - a.len);   // сначала самые «подробные» шаблоны
    start();
  }
  // уже переведённое (кыргызский тоже кириллица): вся строка или каждое слово есть среди переводов
  const known = s => !CYR.test(s) || OUT.has(s.trim()) || (s.match(WORD) || []).every(w => OUTW.has(w));
  function exact(s) {
    const t = s.trim();
    if (!t || !CYR.test(t)) return null;
    if (D[t] != null) return D[t];
    for (const p of PAT) {
      if (!t.includes(p.lit)) continue;
      const m = t.match(p.re);
      if (!m) continue;
      let out = p.out;
      p.idx.forEach((n, i) => { const val = m[i + 1]; out = out.split(`{${n}}`).join(CYR.test(val) ? (exact(val) ?? cur(val)) : val); });
      return out;
    }
    const pm = t.match(/^([^\p{L}\p{N}«(<]+)(\S[\s\S]*)$/u);   // «📊 Итоги…», «• …»: значок отдельно
    if (pm) { const e = exact(pm[2]); if (e != null) return pm[1] + e; }
    return null;
  }
  // похоже на имя/название из данных: «Иванов Эрлан», «Кабинет 1»
  const nameLike = s => { const t = s.trim(); return /^[А-ЯЁA-Z]/.test(t) && t.split(/\s+/).length <= 3 && t.length <= 40; };
  const CUR = /(\d)(\s| )сом(?![А-Яа-яЁё])/g;
  const cur = s => s.replace(CUR, (m, a, b) => a + b + (D["сом"] || "сом"));
  function tr(s) {
    if (!D || !s || !CYR.test(s)) return s;
    if (cache.has(s)) return cache.get(s);
    if (s.includes("\n") && exact(s) == null) { const r = s.split("\n").map(tr).join("\n"); cache.set(s, r); return r; }   // по строкам
    let res = s;
    const lead = s.match(/^\s*/)[0], trail = s.match(/\s*$/)[0];
    const hit = exact(s);
    if (hit != null) res = lead + hit + trail;
    else if (s.length <= 160) {
      // составная строка: «Пн, 12 · 3 приёма» — переводим части, если каждая известна или похожа на имя
      const parts = s.replace(CUR, (m, a, b) => a + b + (D["сом"] || "сом")).split(/( · | — | – |: |, |\n|\(|\)|«|»|\s\+\s)/);
      let changed = false, ok = true;
      const out = parts.map((p, i) => {
        if (i % 2 || !CYR.test(p)) return p;
        const e = exact(p);
        if (e != null) { changed = true; return p.match(/^\s*/)[0] + e + p.match(/\s*$/)[0]; }
        if (!known(p) && !nameLike(p) && !/^\s*[\d.:]+\s*$/.test(p)) ok = false;
        return p;
      });
      const joined = out.join("");
      if (ok && (changed || joined !== s)) res = joined;
      else if (CUR.test(s)) res = s.replace(CUR, (m, a, b) => a + b + (D["сом"] || "сом"));
      CUR.lastIndex = 0;
    }
    if (cache.size > 5000) cache.clear();
    cache.set(s, res);
    return res;
  }

  // ---- проход по странице ----
  const ATTRS = ["placeholder", "title", "aria-label", "label", "alt"];
  const SKIP = new Set(["SCRIPT", "STYLE", "TEXTAREA", "INPUT", "CODE", "PRE"]);
  const skipEl = el => { for (let e = el; e && e.nodeType === 1; e = e.parentElement) { if (SKIP.has(e.tagName) || e.isContentEditable || e.getAttribute("translate") === "no") return true; } return false; };
  function doText(n) { if (n.parentElement && !skipEl(n.parentElement)) { const v = n.nodeValue, t = tr(v); if (t !== v) n.nodeValue = t; } }
  function doAttrs(el) {
    if (el.getAttribute("translate") === "no" || (el.parentElement && skipEl(el.parentElement))) return;
    for (const a of ATTRS) { const v = el.getAttribute(a); if (v && CYR.test(v)) { const t = tr(v); if (t !== v) el.setAttribute(a, t); } }
    if (el.tagName === "OPTION" && !el.hasAttribute("value")) el.setAttribute("value", el.textContent);   // value не должен смениться вместе с текстом
  }
  function walk(root) {
    if (root.nodeType === 3) return doText(root);
    if (root.nodeType !== 1 || skipEl(root)) return;
    doAttrs(root);
    for (const el of root.querySelectorAll("*")) if (el.attributes.length) doAttrs(el);
    const it = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n; (n = it.nextNode());) doText(n);
  }
  let obs;
  function start() {
    document.documentElement.lang = lang;
    const run = recs => {
      if (busy) return; busy = true;
      try {
        for (const r of recs) {
          if (r.type === "childList") r.addedNodes.forEach(walk);
          else if (r.type === "characterData") doText(r.target);
          else if (r.type === "attributes") doAttrs(r.target);
        }
      } finally { obs.takeRecords(); busy = false; }
    };
    obs = new MutationObserver(run);
    obs.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    if (document.body) walk(document.body);
    document.addEventListener("DOMContentLoaded", () => walk(document.body));
    for (const f of ["alert", "confirm", "prompt"]) { const o = window[f]; window[f] = function (msg, ...a) { return o.call(window, tr(String(msg ?? "")), ...a); }; }
  }

  // ---- переключатель языка ----
  async function set(l) {
    if (!LANGS[l] || l === lang) return;
    try { localStorage.setItem("lang", l); } catch (e) {}
    try { if (window.I18N.beforeSet) await window.I18N.beforeSet(l); } catch (e) {}   // панель: сохранить и для бота
    location.reload();
  }
  let explicit = false; try { explicit = !!localStorage.getItem("lang"); } catch (e) {}
  function picker(cls) {
    const s = document.createElement("select");
    s.className = cls || "lang-pick"; s.setAttribute("translate", "no"); s.setAttribute("aria-label", "Тил · Язык · Til · Language");
    for (const [k, v] of Object.entries(LANGS)) { const o = document.createElement("option"); o.value = k; o.textContent = cls === "lang-top" ? SHORT[k] : v; o.title = v; if (k === lang) o.selected = true; s.append(o); }
    s.addEventListener("change", () => set(s.value));
    return s;
  }
  window.I18N = { lang, langs: LANGS, locale: LOCALE[lang], explicit, t: s => (lang === "ru" ? s : tr(s)), day, set, picker, load };
  if (lang === "ru") document.documentElement.lang = "ru";
})();
