/* AI Dentist — статическое демо (GitHub Pages): вместо сервера отвечает этот слой (как demo-mock.js в DenTech).
   Данные — снимок демо-клиники (demo-data.js + data/*.json, собирает tools/build_static_demo.sh).
   Даты сдвигаются к сегодняшнему дню: снимок сделан RAW.built, показываем как будто сегодня.
   Изменения живут только в этой вкладке, у каждого посетителя свои, и пропадают после обновления страницы.
   Код сервера сюда не входит. */
(function () {
  "use strict";
  const RAW = window.DEMO_DATA;
  const CONTACT = "https://wa.me/996501777010?text=" + encodeURIComponent("Здравствуйте! Посмотрел демо AI Dentist, хочу подключить клинику");
  const realFetch = window.fetch.bind(window);

  /* ---------- даты ---------- */
  const DAY = 86400000, pad = (n) => String(n).padStart(2, "0");
  const localISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const TODAY = localISO(new Date());
  const SHIFT = Math.round((Date.parse(TODAY) - Date.parse(RAW.built)) / DAY);
  const RE = /^(\d{4})-(\d{2})-(\d{2})/;
  const addD = (s, n) => { const m = s.match(RE); const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]) + n * DAY); return d.toISOString().slice(0, 10) + s.slice(10); };
  const sh = (s) => (SHIFT && typeof s === "string" && RE.test(s) ? addD(s, SHIFT) : s);
  const unsh = (s) => (SHIFT && typeof s === "string" && RE.test(s) ? addD(s, -SHIFT) : s);
  function walk(x) {
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === "object") { const o = {}; for (const k in x) o[k] = walk(x[k]); return o; }
    return sh(x);
  }
  const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  const nowStr = () => { const d = new Date(); return `${localISO(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const hm = (s) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };
  const fromMin = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

  /* ---------- ответы снимка: маленькие — в demo-data.js, большие — файлами data/<хэш>.json ---------- */
  const BL = {};
  function blob(h) {
    if (!BL[h]) BL[h] = (h in RAW.inline ? Promise.resolve(RAW.inline[h])
      : realFetch(`data/${h}.json`).then((r) => { if (!r.ok) throw new Error("Не загрузились данные демо"); return r.json(); }))
      .then(walk).catch((e) => { delete BL[h]; throw e; });
    return BL[h].then(clone);
  }
  class HttpErr extends Error { constructor(code, detail) { super(detail); this.code = code; this.detail = detail; } }
  const fail = (detail, code = 400) => { throw new HttpErr(code, detail); };

  /* ---------- состояние роли (в памяти вкладки) ---------- */
  const ST = {};
  let TOKEN = "", seq = 900000;
  const nid = () => ++seq;
  function S() {
    const l = TOKEN.startsWith("demo:") ? TOKEN.slice(5) : "";
    if (!l || !RAW.roles[l]) return null;
    return (ST[l] = ST[l] || { l, map: RAW.roles[l], appts: new Map(), days: new Set(), pat: {}, newPat: {}, notes: {}, noteByAppt: {},
      plans: {}, delPlans: new Set(), tasks: null, notifs: null, lab: null, labPays: [], cashAdd: [], touched: new Set() });
  }
  async function snap(s, key, dflt) {
    const h = s.map[key];
    if (!h) return clone(dflt);
    const v = await blob(h);
    if (v && v.__error) fail(v.detail || "Недостаточно прав", v.__error);
    return v;
  }
  async function snapSafe(s, key, dflt) { try { return await snap(s, key, dflt); } catch (e) { return clone(dflt); } }
  const ref = (s) => (s.ref = s.ref || snap(s, "/api/ref"));
  const me = async (s) => (await ref(s)).me;
  const isDoc = async (s) => (await me(s)).role === "doctor";

  /* ---------- записи ---------- */
  const lockedOf = (a) => a.status === "done" && (a.closed === 1 || (a.closed == null && a.start.slice(0, 10) < TODAY));
  async function loadDay(s, d) {
    if (s.days.has(d)) return;
    s.days.add(d);
    for (const a of await snap(s, `/api/appointments?day=${unsh(d)}`, [])) if (!s.appts.has(a.id)) s.appts.set(a.id, a);
  }
  async function dayList(s, d) {
    await loadDay(s, d);
    return [...s.appts.values()].filter((a) => a.start.slice(0, 10) === d).sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.id - b.id))
      .map((a) => ({ ...clone(a), locked: lockedOf(a) }));
  }
  async function getAppt(s, id) {
    id = +id;
    if (s.appts.has(id)) return s.appts.get(id);
    const base = await snapSafe(s, `/api/appointments/${id}`, null);
    if (base) { s.appts.set(id, base); return base; }
    for (const pid in s.pat) {                // старый приём (раньше окна снимка) — из карты пациента
      const c = s.pat[pid].card, a = c && (c.appointments || []).find((x) => x.id === id);
      if (a) { s.appts.set(id, a); return a; }
    }
    fail("Запись не найдена", 404);
  }
  async function apptFull(s, id) {
    const a = await getAppt(s, id), base = await snapSafe(s, `/api/appointments/${id}`, {});
    const r = { ...base, ...clone(a), locked: lockedOf(a) };
    if (!r.items) r.items = [];
    if (r.course_id) {
      const all = [...s.appts.values()].filter((x) => x.course_id === r.course_id).sort((x, y) => (x.stage || 1) - (y.stage || 1));
      if (all.length) r.course = { ...(base.course || {}), items: all.map((x) => ({ ...clone(x), locked: lockedOf(x) })) };
    }
    return r;
  }
  async function freeRoom(s, start, dur, except) {
    const R = (await ref(s)).rooms, d = start.slice(0, 10), m = hm(start.slice(11, 16));
    const busy = (await dayList(s, d)).filter((a) => a.id !== except && !["cancelled", "no_show"].includes(a.status));
    return R.find((r) => !busy.some((a) => a.room_id === r.id && hm(a.start.slice(11, 16)) < m + dur && m < hm(a.start.slice(11, 16)) + a.duration_min)) || null;
  }
  function setItems(a, items, main) {
    const m = main != null ? +main : a.price - (a.extra_sum || 0);
    a.items = (items || []).filter((i) => (i.name || "").trim() || i.service_id).map((i) => ({ id: nid(), appointment_id: a.id, service_id: i.service_id || null,
      name: (i.name || "").trim(), teeth: (i.teeth || "").toString(), qty: Math.max(1, +i.qty || 1), price: Math.max(0, +i.price || 0), doctor_id: i.doctor_id || null, created_at: nowStr() }));
    a.extra_sum = a.items.reduce((x, i) => x + i.qty * i.price, 0);
    a.extra_count = a.items.length;
    a.main_price = m;
    a.price = m + a.extra_sum;
  }
  async function patientBrief(s, pid) {
    const p = await patientRow(s, pid);
    return p || fail("Пациент не найден", 404);
  }
  async function saveAppt(s, b, ex) {
    const R = await ref(s), M = R.me;
    if (M.role === "doctor" && M.doctor_id && +b.doctor_id !== M.doctor_id) fail("Врач записывает пациентов только к себе", 403);
    let pid = b.patient_id;
    if (!pid && b.new_patient && (b.new_patient.name || "").trim()) pid = (await newPatient(s, b.new_patient)).id;
    if (!pid) fail("Укажите пациента");
    const p = await patientBrief(s, pid), doc = R.all_doctors.find((d) => d.id === +b.doctor_id) || fail("Врач не найден");
    const svc = b.service_id ? R.services.find((x) => x.id === +b.service_id) : null;
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(b.start || "")) fail("Неверная дата или время");
    const old = ex ? await getAppt(s, ex) : null;
    if (old && lockedOf(old)) fail("Приём завершён — менять нельзя. Можно принять оплату или дописать протокол.");
    if (old && old.status === "done" && (old.start !== b.start || old.doctor_id !== +b.doctor_id)) fail("Пациент уже пришёл — время, врача и пациента не меняют");
    const dur = +(b.duration_min || (old && old.service_id === (b.service_id || null) ? old.duration_min : 0) || (svc && svc.duration_min) || R.slot || 30);
    await dayList(s, b.start.slice(0, 10));
    const room = (b.room_id && R.rooms.find((r) => r.id === +b.room_id)) || (old && old.start === b.start && R.rooms.find((r) => r.id === old.room_id))
      || await freeRoom(s, b.start, dur, ex) || R.rooms[0];
    const a = old || { id: nid(), status: "scheduled", source: "admin", reminded: 0, created_at: nowStr(), closed: null, course_id: null, stage: null, stages: null,
      patient_allergy: null, extra_sum: 0, extra_count: 0, course_stages: null, next_stages: 0, items: [] };
    let price = b.price !== undefined && b.price !== null && b.price !== "" ? +b.price : old && old.service_id === (b.service_id || null) ? a.price - (a.extra_sum || 0) : svc ? svc.price : 0;
    if (b.course_of && !ex) {
      const base = await getAppt(s, b.course_of), head = base.course_id || base.id, h0 = await getAppt(s, head);
      h0.course_id = head; h0.stage = h0.stage || 1;
      const st = Math.max(...[...s.appts.values()].filter((x) => x.course_id === head).map((x) => x.stage || 1)) + 1;
      Object.assign(a, { course_id: head, stage: st });
      if (!b.price && b.price !== 0) price = 0;
      if ((h0.stages || 0) < st) { h0.stages = st; h0.course_stages = st; }
      a.course_stages = h0.stages;
    }
    Object.assign(a, { patient_id: +pid, doctor_id: doc.id, room_id: room.id, service_id: svc ? svc.id : null, start: b.start, duration_min: dur,
      notes: b.notes || "", teeth: b.teeth != null ? String(b.teeth) : a.teeth || "", patient_name: p.name, patient_phone: p.phone, patient_tg: p.tg_id || null,
      doctor_name: doc.name, doctor_color: doc.color, room_name: room.name, service_name: svc ? svc.name : null });
    a.price = price + (a.extra_sum || 0); a.main_price = price;
    if (b.status && b.status !== a.status) a.status = b.status;
    if (b.items) setItems(a, b.items);
    if (b.stages > 1 && !b.course_of && (!a.course_id || a.course_id === a.id)) Object.assign(a, { course_id: a.id, stage: 1, stages: +b.stages, course_stages: +b.stages });
    s.appts.set(a.id, a);
    s.touched.add(+pid);
    return apptFull(s, a.id);
  }
  async function setStatus(s, id, st) {
    const a = await getAppt(s, id);
    if (!(st in (await ref(s)).statuses)) fail("Неизвестный статус");
    if (a.status === st) return apptFull(s, id);
    if (a.status === "done") fail("Пациент уже пришёл — статус не меняется. Завершите приём или примите оплату.");
    if (st === "pending") fail("Статус «Заявка» ставит только онлайн-запись");
    if (["done", "no_show"].includes(st) && a.start.slice(0, 10) > TODAY) fail("Приём ещё не наступил — «Пришёл» и «Не пришёл» отмечают в день приёма");
    a.status = st; s.touched.add(a.patient_id);
    return apptFull(s, id);
  }
  async function slots(s, q) {
    const R = await ref(s), d = q.get("day"), doc = +q.get("doctor_id"), dur = +q.get("dur") || R.slot || 30;
    const wd = (new Date(d + "T12:00:00").getDay() + 6) % 7;
    if (!R.work_days.includes(wd) && !q.get("any_day")) return [];
    const list = (await dayList(s, d)).filter((a) => !["cancelled", "no_show"].includes(a.status)), now = nowStr(), out = [];
    for (let m = hm(R.work_start); m + dur <= hm(R.work_end); m += R.slot || 30) {
      const st = `${d} ${fromMin(m)}`; if (st <= now) continue;
      const clash = (a) => hm(a.start.slice(11, 16)) < m + dur && m < hm(a.start.slice(11, 16)) + a.duration_min;
      if (list.some((a) => a.doctor_id === doc && clash(a))) continue;
      if (R.rooms.every((r) => list.some((a) => a.room_id === r.id && clash(a)))) continue;
      out.push(fromMin(m));
    }
    return out;
  }

  /* ---------- пациенты ---------- */
  async function patientsAll(s) {
    s.plist = s.plist || snap(s, "__patients", []);
    const base = await s.plist;
    return [...Object.values(s.newPat), ...base].map((p) => ({ ...p, ...((s.pat[p.id] || {}).fields || {}) }));
  }
  async function patientRow(s, pid) { return (await patientsAll(s)).find((p) => p.id === +pid) || null; }
  function normPhone(p) {
    let d = String(p || "").replace(/\D/g, "");
    if (d.length === 9) d = "996" + d;
    if (d.length === 10 && d[0] === "0") d = "996" + d.slice(1);
    return d ? "+" + d : "";
  }
  async function newPatient(s, b) {
    const name = String(b.name || "").trim().replace(/\s+/g, " ");
    if (name.length < 2) fail("Укажите имя пациента");
    const phone = normPhone(b.phone);
    if (phone) { const dup = (await patientsAll(s)).find((p) => p.phone === phone); if (dup) return dup; }
    const p = { id: nid(), name, phone, birth_date: b.birth_date || "", gender: b.gender || "", care: 0, notes: b.notes || "", tg_id: null, teeth: "{}",
      created_at: nowStr(), lang: b.lang || "", anamnesis: "{}", referral: b.referral || "", deleted: 0, deleted_at: null, deleted_by: "", last_visit: null };
    s.newPat[p.id] = p;
    return p;
  }
  function findPatients(list, q) {
    q = (q || "").trim();
    if (!q) return list.slice().sort((a, b) => b.id - a.id).slice(0, 50);
    const dg = q.replace(/\D/g, "");
    if (dg.length >= 3) return list.filter((p) => (p.phone || "").replace("+", "").includes(dg)).sort((a, b) => a.name.localeCompare(b.name, "ru")).slice(0, 50);
    const ql = q.toLowerCase();
    return list.filter((p) => (p.name || "").toLowerCase().includes(ql)).sort((a, b) => a.name.localeCompare(b.name, "ru")).slice(0, 50);
  }
  const ov = (s, pid) => (s.pat[pid] = s.pat[pid] || { fields: {}, pays: [], adj: [], notes: {} });
  async function card(s, pid) {
    pid = +pid;
    const o = ov(s, pid);
    let c = s.newPat[pid] ? { ...clone(s.newPat[pid]), appointments: [], payments: [], adjustments: [], lab_orders: [], visit_notes: [], files: [],
      anamnesis: { allergies: "", diseases: "", meds: "", pregnancy: "", other: "", updated_at: "", updated_by: "" } } : await snap(s, `/api/patients/${pid}`, null);
    if (!c) fail("Пациент не найден", 404);
    Object.assign(c, o.fields);
    if (o.anam) c.anamnesis = clone(o.anam);
    const ids = new Set(c.appointments.map((a) => a.id));
    c.appointments = c.appointments.map((a) => (s.appts.has(a.id) ? clone(s.appts.get(a.id)) : a));
    for (const a of s.appts.values()) if (a.patient_id === pid && !ids.has(a.id)) c.appointments.push(clone(a));
    c.appointments.forEach((a) => { a.locked = lockedOf(a); });
    c.appointments.sort((a, b) => (a.start < b.start ? -1 : 1));
    c.payments = [...clone(o.pays), ...c.payments];
    c.adjustments = [...clone(o.adj), ...c.adjustments];
    const nids = new Set();
    c.visit_notes = c.visit_notes.map((n) => { nids.add(n.id); return o.notes[n.id] ? clone(o.notes[n.id]) : n; });
    Object.values(o.notes).filter((n) => !nids.has(n.id)).forEach((n) => c.visit_notes.unshift(clone(n)));
    c.visit_notes = c.visit_notes.filter((n) => !n.deleted);
    c.charged = c.appointments.filter((a) => a.status === "done").reduce((x, a) => x + (a.price || 0), 0);
    c.paid = c.payments.filter((y) => !y.deleted).reduce((x, y) => x + y.amount, 0);
    c.adjusted = c.adjustments.reduce((x, j) => x + j.amount, 0);
    c.debt = c.charged - c.paid - c.adjusted;
    o.card = c;
    return c;
  }
  function applyMarks(s, pid, oldM, newM) {
    const o = ov(s, pid);
    let t = {};
    try { t = JSON.parse((o.fields.teeth != null ? o.fields.teeth : (o.card && o.card.teeth)) || "{}"); } catch (e) {}
    for (const k in oldM) if (!(k in newM) && t[k] === oldM[k]) delete t[k];
    Object.assign(t, newM);
    o.fields.teeth = JSON.stringify(t);
  }
  const marksOf = (n) => { try { return JSON.parse(n.marks || "{}") || {}; } catch (e) { return {}; } };
  async function debtors(s) {
    const base = await snap(s, "/api/debtors", []);
    const m = new Map(base.map((d) => [d.id, d]));
    for (const pid of s.touched) {
      try { const c = await card(s, pid); m.set(pid, { id: pid, name: c.name, phone: c.phone, tg_id: c.tg_id, debt: c.debt }); } catch (e) {}
    }
    return [...m.values()].filter((d) => d.debt > 0).sort((a, b) => b.debt - a.debt);
  }

  /* ---------- сметы ---------- */
  const PLAN_ST = { draft: "Черновик", sent: "Отправлен", agreed: "Согласован", done: "Выполнен", cancelled: "Отменён" };
  async function planCalc(s, p) {
    const R = await ref(s);
    p.items = (p.items || []).map((it, n) => {
      const tl = String(it.teeth || "").split(/[\s,;]+/).filter((t) => /^[1-8][1-8]$/.test(t));
      const svc = R.services.find((x) => x.id === it.service_id);
      const qty = Math.max(1, +it.qty || tl.length || 1), price = +it.price || 0, dp = +it.discount_pct || 0;
      return { ...it, id: it.id || nid(), plan_id: p.id, stage: +it.stage || 1, name: (it.name || "Услуга").trim(), teeth: tl.join(","), qty, price, discount_pct: dp,
        sort: n, num: n + 1, kind: it.kind || (svc && svc.kind) || "other", teeth_list: tl, total: Math.round(qty * price * (1 - dp / 100)) };
    }).sort((a, b) => a.stage - b.stage || a.sort - b.sort).map((it, n) => ({ ...it, num: n + 1 }));
    const st = {};
    p.items.forEach((i) => (st[i.stage] = st[i.stage] || []).push(i));
    p.stages = Object.keys(st).sort((a, b) => a - b).map((k) => ({ stage: +k, items: st[k], total: st[k].reduce((x, i) => x + i.total, 0) }));
    p.subtotal = p.items.reduce((x, i) => x + i.total, 0);
    p.list_total = p.items.reduce((x, i) => x + i.qty * i.price, 0);
    p.total = Math.round(p.subtotal * (1 - (+p.discount_pct || 0) / 100));
    p.teeth = [...new Set(p.items.flatMap((i) => i.teeth_list))].sort();
    const d = R.all_doctors.find((x) => x.id === p.doctor_id);
    p.doctor_name = d ? d.name : null;
    return p;
  }
  async function plan(s, id) {
    id = +id;
    if (s.delPlans.has(id)) fail("План не найден", 404);
    if (s.plans[id]) return clone(s.plans[id]);
    return snap(s, `/api/plans/${id}`, null).then((p) => p || fail("План не найден", 404));
  }
  async function plansOf(s, pid) {
    const base = await snap(s, `/api/patients/${pid}/plans`, []);
    const ids = new Set(base.map((p) => p.id));
    return [...Object.values(s.plans).filter((p) => p.patient_id === +pid && !ids.has(p.id)).reverse(), ...base]
      .filter((p) => !s.delPlans.has(p.id)).map((p) => clone(s.plans[p.id] || p));
  }

  /* ---------- колокольчик и задачи ---------- */
  async function notifs(s) {
    if (!s.notifs) s.notifs = snap(s, "__notifs", { items: [] }).then((r) => r.items || []);
    return s.notifs;
  }
  async function counts(s) {
    const n = await notifs(s), t = await tasks(s), M = await me(s);
    const meAud = new Set((await tasksPeople(s)).me || []);
    return { unread: n.filter((x) => !x.read).length, last_id: Math.max(0, ...n.map((x) => x.id)), fresh: [],
      tasks_open: t.filter((x) => x.status === "open" && (x.mine || meAud.has(x.assignee) || (M.role !== "doctor" && x.assignee === "staff"))).length };
  }
  async function tasksPeople(s) {
    s.tp = s.tp || snapSafe(s, "/api/tasks?scope=mine&status=open", { items: [], people: [], statuses: {}, me: [] });
    return s.tp;
  }
  async function tasks(s) {
    if (!s.tasks) {
      s.tasks = (async () => {
        const all = new Map();
        for (const k of ["/api/tasks?scope=all&status=open", "/api/tasks?scope=all&status=done", "/api/tasks?scope=mine&status=open", "/api/tasks?scope=mine&status=done"]) {
          const r = await snapSafe(s, k, { items: [] });
          for (const t of r.items || []) if (!all.has(t.id)) all.set(t.id, t);
        }
        return [...all.values()];
      })();
    }
    return s.tasks;
  }
  async function taskList(s, scope, status) {
    const tp = await tasksPeople(s), M = await me(s), now = nowStr();
    let l = (await tasks(s)).filter((t) => !status || t.status === status);
    if (scope === "mine") l = l.filter((t) => t.mine || t.by_me);
    else if (M.role === "doctor") l = l.filter((t) => t.mine || t.by_me);
    l.forEach((t) => { t.overdue = t.status === "open" && !!t.due_at && t.due_at < now; });
    l.sort(status === "open" ? (a, b) => (!a.due_at) - (!b.due_at) || (a.due_at < b.due_at ? -1 : a.due_at > b.due_at ? 1 : b.id - a.id) : (a, b) => b.id - a.id);
    return { items: clone(l), people: tp.people, statuses: tp.statuses, me: tp.me };
  }
  async function saveTask(s, b, id) {
    const tp = await tasksPeople(s), M = await me(s), l = await tasks(s);
    const title = String(b.title || "").trim().replace(/\s+/g, " ");
    if (title.length < 2) fail("Опишите задачу");
    const who = tp.people.find((p) => p.id === b.assignee) || fail("Выберите, кому поручить");
    let pat = null;
    if (b.patient_id) pat = await patientRow(s, b.patient_id);
    const due = (b.due_at || "").replace("T", " ").slice(0, 16);
    let t = id ? l.find((x) => x.id === +id) : null;
    if (id && !t) fail("Задача не найдена", 404);
    if (!t) { t = { id: nid(), status: "open", created_by: "demo", created_by_name: M.name, created_at: nowStr(), done_at: null, done_by: "", by_me: true }; l.unshift(t); }
    Object.assign(t, { title, note: String(b.note || "").trim(), assignee: who.id, assignee_name: who.name, patient_id: pat ? pat.id : null,
      patient_name: pat ? pat.name : null, patient_phone: pat ? pat.phone : null, due_at: due, mine: (tp.me || []).includes(who.id) });
    return clone(t);
  }

  /* ---------- техник ---------- */
  async function labStore(s) {
    if (!s.lab) s.lab = snapSafe(s, "__lab_active", []);
    return s.lab;
  }
  async function saveLab(s, b, id) {
    const R = await ref(s), l = await labStore(s), labs = await snap(s, "/api/labs", []);
    const work = String(b.work || (b.items || []).map((i) => i.name).filter(Boolean).join(", ")).trim();
    if (!work) fail("Укажите вид работы");
    let o = id ? l.find((x) => x.id === +id) : null;
    if (id && !o) o = await snap(s, `/api/lab/orders/${id}`, null);
    const old = o ? clone(o) : null;
    if (!o) { o = { id: nid(), created_at: nowStr(), deleted: 0, dentech_id: null, dentech_status: "", dentech_link: "", synced_at: "", file_id: null, files: [] }; l.unshift(o); }
    const pat = b.patient_id ? await patientRow(s, b.patient_id) : null, lab = labs.find((x) => x.id === +b.lab_id), doc = R.all_doctors.find((d) => d.id === +b.doctor_id);
    const st = b.status in R.lab_statuses ? b.status : "new";
    Object.assign(o, { lab_id: lab ? lab.id : null, lab_name: lab ? lab.name : null, patient_id: pat ? pat.id : null, patient_name: pat ? pat.name : null,
      patient_phone: pat ? pat.phone : null, doctor_id: doc ? doc.id : null, doctor_name: doc ? doc.name : null, work: work.slice(0, 300),
      teeth: String(b.teeth || "").split(/[\s,;]+/).filter(Boolean).join(","), shade: b.shade || "", qty: Math.max(1, +b.qty || 1), price: Math.max(0, +b.price || 0),
      status: st, sent_at: b.sent_at || (["sent", "fitting"].includes(st) && !o.sent_at ? TODAY : o.sent_at || ""), due_at: b.due_at || "",
      received_at: b.received_at || (["ready", "done"].includes(st) && !o.received_at ? TODAY : o.received_at || ""), number: b.number || "", note: b.note || "",
      urgent: b.urgent ? 1 : 0, need_photo: b.need_photo ? 1 : 0, implant_system: b.implant_system || "" });
    if (b.items) o.items = b.items.filter((i) => (i.name || "").trim()).map((i) => ({ name: i.name, teeth: i.teeth || "", qty: +i.qty || 1, price: +i.price || 0 }));
    if (b.parts) o.parts = b.parts;
    o.items = o.items || []; o.parts = o.parts || [];
    if (await isDoc(s)) { delete o.price; }
    if (pat) s.touched.add(pat.id);
    return clone(o);
  }
  async function labsList(s) {
    const labs = await snap(s, "/api/labs", []), l = await labStore(s), base = await snap(s, "__lab_active", []);
    return labs.map((lb) => {
      const now = l.filter((o) => o.lab_id === lb.id && !o.deleted), was = base.filter((o) => o.lab_id === lb.id);
      const sum = (arr, f) => arr.filter(f).reduce((x, o) => x + (o.price || 0), 0);
      const owed = lb.owed + sum(now, (o) => ["ready", "done"].includes(o.status)) - sum(was, (o) => ["ready", "done"].includes(o.status));
      const paid = lb.paid + s.labPays.filter((y) => y.lab_id === lb.id).reduce((x, y) => x + y.amount, 0);
      const w = now.filter((o) => ["new", "sent", "fitting"].includes(o.status));
      return { ...lb, owed, paid, debt: owed - paid, in_work: w.length, in_work_sum: w.reduce((x, o) => x + (o.price || 0), 0) };
    });
  }

  /* ---------- касса, финансы, отчёты: периоды — как кнопки в панели ---------- */
  function presets() {
    const d = new Date(), y = d.getFullYear(), m = d.getMonth(), t = TODAY;
    const first = (yy, mm) => localISO(new Date(yy, mm, 1)), last = (yy, mm) => localISO(new Date(yy, mm + 1, 0));
    return { today: [t, t], yday: [addD(t, -1), addD(t, -1)], week: [addD(t, -((d.getDay() + 6) % 7)), t], month: [first(y, m), t],
      prev: [first(y, m - 1), last(y, m - 1)], quarter: [first(y, m - 2), t], year: [`${y}-01-01`, t] };
  }
  function presetOf(from, to) {
    const P = presets();
    for (const k in P) if (P[k][0] === from && P[k][1] === to) return k;
    const days = (Date.parse(to) - Date.parse(from)) / DAY;
    return days <= 0 ? "today" : days <= 7 ? "week" : days <= 31 ? "month" : days <= 95 ? "quarter" : "year";
  }
  async function cash(s, q) {
    const from = q.get("date_from"), to = q.get("date_to");
    let r = null;
    if (from === to && from <= TODAY) r = await snapSafe(s, `/api/report?day=${unsh(from)}`, null);
    if (!r) r = await snap(s, `/api/report?p=${presetOf(from, to)}`, null);
    if (!r) return r;
    for (const y of s.cashAdd) if (y.day >= from && y.day <= to) { r.paid += y.amount; r.by_method[y.method] = (r.by_method[y.method] || 0) + y.amount; }
    const dbt = await debtors(s);
    r.total_debt = dbt.reduce((x, d) => x + d.debt, 0);
    return r;
  }

  /* ---------- ИИ в демо: отвечает по шаблонам, по данным демо-клиники ---------- */
  const money = (n) => Math.round(n || 0).toLocaleString("ru-RU") + " сом";
  async function aiChat(s, text) {
    const t = (text || "").toLowerCase(), R = await ref(s);
    const day = /завтра/.test(t) ? addD(TODAY, 1) : TODAY;
    if (/выручк|заработ|касс|отч[её]т|деньг/.test(t)) {
      if (R.me.role === "doctor") return "Касса и выручка клиники видны главному и администратору. Свою работу вы видите в «Отчётах».";
      const p = /недел/.test(t) ? "week" : /месяц/.test(t) ? "month" : "today";
      const r = await snap(s, `/api/report?p=${p}`, {});
      return `${{ today: "Сегодня", week: "За неделю", month: "За месяц" }[p]}:\n• приёмов: ${r.appointments}, пришли ${r.by_status.done}\n• оказано услуг на ${money(r.done_sum)}\n• получено денег ${money(r.paid)}\n• общий долг пациентов ${money(r.total_debt)}` +
        Object.entries(r.by_doctor || {}).map(([n, x]) => `\n• ${n}: ${x.visits} пац., ${money(x.sum)}`).join("");
    }
    if (/долж|долг/.test(t)) {
      if (R.me.role === "doctor") return "Долги пациентов видят главный и администратор.";
      const d = (await debtors(s)).slice(0, 8);
      return d.length ? "Должники:\n" + d.map((x) => `• ${x.name} — ${money(x.debt)} (${x.phone})`).join("\n") : "Долгов нет 👍";
    }
    if (/кто|запис|расписан|при[её]м/.test(t) && !/запиши/.test(t)) {
      const l = (await dayList(s, day)).filter((a) => !["cancelled"].includes(a.status));
      return l.length ? `${day === TODAY ? "Сегодня" : "Завтра"} ${l.length} приём(ов):\n` + l.map((a) => `• ${a.start.slice(11)} ${a.patient_name} — ${a.service_name || "приём"}, ${a.doctor_name}`).join("\n") : "Записей нет.";
    }
    if (/рекомендац|после удален/.test(t)) return "Рекомендации после удаления зуба:\n1. Не полоскать рот 24 часа.\n2. Не есть 2 часа, не пить горячее в первые сутки.\n3. Холод к щеке по 15 минут с перерывами в первые 2–3 часа.\n4. Не греть щёку, не ходить в баню 3 дня.\n5. При сильной боли, кровотечении или температуре выше 38 °C — сразу позвоните в клинику.";
    return "Это демо: здесь помощник понимает простые вопросы — «кто записан завтра», «выручка за неделю», «кто должен», «рекомендации после удаления».\n\nВ рабочей системе ИИ-помощник понимает любые задачи: записывает и переносит пациентов, составляет сметы, оформляет протоколы по голосу, отвечает по картам.";
  }
  const NOTE_TPL = {
    canal: { complaints: "Боль от горячего, ночные боли", diagnosis: "K04.0 Пульпит", treatment: "Анестезия, раскрытие полости зуба {t}, обработка и пломбирование каналов, временная пломба." },
    extract: { complaints: "Разрушен зуб {t}", diagnosis: "K04.5 Хронический апикальный периодонтит", treatment: "Анестезия, удаление зуба {t}, гемостаз." },
    crown: { complaints: "Разрушена коронка зуба {t}", diagnosis: "K02.5 Восстановление коронкой", treatment: "Препарирование зуба {t}, слепок, временная коронка." },
    filling: { complaints: "Боль от холодного и сладкого", diagnosis: "K02.1 Кариес дентина", treatment: "Анестезия, препарирование, восстановление зуба {t} фотокомпозитом, полировка." },
  };
  function aiNote(text, service) {
    const s = `${service || ""} ${text || ""}`.toLowerCase();
    const k = /канал|пульп/.test(s) ? "canal" : /удал/.test(s) ? "extract" : /корон|винир/.test(s) ? "crown" : "filling";
    const teeth = ((text || "").match(/\b[1-4][1-8]\b/g) || []).join(" "), f = (v) => v.split("{t}").join(teeth || "—"), T = NOTE_TPL[k];
    return { complaints: f(T.complaints), diagnosis: f(T.diagnosis), treatment: f(T.treatment) + (text ? `\n(заметка врача: ${text})` : ""),
      recommendations: "Не есть 2 часа. Чистка 2 раза в день. Контроль через 6 месяцев.", teeth };
  }

  /* ---------- маршрутизация ---------- */
  const DEMO_NO = (what) => fail(`Это демо: ${what} работает в рабочей системе на сервере клиники.`);
  async function handle(method, path, q, b) {
    let m;
    if (path === "/api/ping") return RAW.public.ping;
    if (path === "/api/billing") return RAW.public.billing;
    if (path === "/api/login-options") return { registration: false, users: RAW.public.accounts.map((a) => ({ login: a.login, name: a.name, role: "owner" })) };
    if (path === "/api/login") {
      const a = RAW.public.accounts.find((x) => x.login === String(b.login || "").trim().toLowerCase() && x.password === b.password);
      if (!a) fail("Неверный логин или пароль", 401);
      delete ST[a.login];
      return { token: "demo:" + a.login };
    }
    if (path === "/api/logout") return { ok: true };
    if (/^\/api\/(login|register|password)/.test(path)) fail("Это демо: вход по коду и регистрация работают в рабочей системе. Здесь войдите кнопкой роли.");
    const s = S();
    if (!s) fail("Нужен вход", 401);
    const R = await ref(s), doc = R.me.role === "doctor";
    if (method === "GET") {
      if (path === "/api/me") return R.me;
      if (path === "/api/ref") return clone(R);
      if (path === "/api/media/sign") return { m: "demo", ttl: 300 };
      if (path === "/api/appointments") return dayList(s, q.get("day") || TODAY);
      if ((m = path.match(/^\/api\/appointments\/(\d+)$/))) return apptFull(s, m[1]);
      if ((m = path.match(/^\/api\/appointments\/(\d+)\/note$/))) return s.noteByAppt[m[1]] ? clone(s.noteByAppt[m[1]]) : snapSafe(s, path, {});
      if (path === "/api/slots") return slots(s, q);
      if (path === "/api/patients") return findPatients(await patientsAll(s), q.get("q"));
      if ((m = path.match(/^\/api\/patients\/(\d+)$/))) return card(s, m[1]);
      if ((m = path.match(/^\/api\/patients\/(\d+)\/plans$/))) return plansOf(s, m[1]);
      if ((m = path.match(/^\/api\/patients\/(\d+)\/report$/))) return snap(s, path, null).then((r) => r || fail("Пациент не найден", 404));
      if ((m = path.match(/^\/api\/plans\/(\d+)$/))) return plan(s, m[1]);
      if ((m = path.match(/^\/api\/notes\/(\d+)\/history$/))) return clone((s.notes[m[1]] && s.notes[m[1]].hist) || []);
      if (path === "/api/debtors") { if (doc) fail("Недостаточно прав", 403); return debtors(s); }
      if (path === "/api/report") { if (doc) fail("Недостаточно прав", 403); return cash(s, q); }
      if (path === "/api/fin") return snap(s, `/api/fin?scope=${q.get("scope") || "org"}&p=${presetOf(q.get("date_from"), q.get("date_to"))}`, null);
      if ((m = path.match(/^\/api\/reports\/(\w+)$/)) && m[1] !== "meta") return snap(s, `/api/reports/${m[1]}?p=${presetOf(q.get("date_from"), q.get("date_to"))}`, null);
      if (path === "/api/notifications") {
        let l = (await notifs(s)).slice().sort((a, b) => b.id - a.id);
        if (q.get("unread") === "1") l = l.filter((n) => !n.read);
        if (q.get("before")) l = l.filter((n) => n.id < +q.get("before"));
        return { items: clone(l.slice(0, +q.get("limit") || 60)), ...(await counts(s)) };
      }
      if (path === "/api/notifications/count") return counts(s);
      if (path === "/api/tasks") return taskList(s, q.get("scope") || "mine", q.get("status") || "open");
      if ((m = path.match(/^\/api\/tasks\/(\d+)$/))) { const t = (await tasks(s)).find((x) => x.id === +m[1]); if (!t) fail("Задача не найдена или недоступна", 404); return { task: clone(t), people: (await tasksPeople(s)).people }; }
      if (path === "/api/lab/orders") {
        let l = (await labStore(s)).filter((o) => !o.deleted);
        if (q.get("status") === "active") l = l.filter((o) => ["new", "sent", "fitting", "ready"].includes(o.status));
        else if (q.get("status")) l = l.filter((o) => o.status === q.get("status"));
        if (q.get("lab_id")) l = l.filter((o) => o.lab_id === +q.get("lab_id"));
        if (q.get("doctor_id")) l = l.filter((o) => o.doctor_id === +q.get("doctor_id"));
        if (q.get("patient_id")) l = l.filter((o) => o.patient_id === +q.get("patient_id"));
        const qq = (q.get("q") || "").toLowerCase();
        if (qq) l = l.filter((o) => [o.patient_name, o.work, o.number, o.teeth, o.lab_name].join(" ").toLowerCase().includes(qq));
        return clone(l);
      }
      if ((m = path.match(/^\/api\/lab\/orders\/(\d+)$/))) {
        const o = (await labStore(s)).find((x) => x.id === +m[1]), base = await snap(s, path, null);
        if (!o && !base) fail("Заказ не найден", 404);
        return { ...(base || { files: [] }), ...clone(o || {}) };
      }
      if (path === "/api/labs") return labsList(s);
      if (path === "/api/lab/payments") { if (doc) fail("Недостаточно прав", 403); return [...clone(s.labPays), ...(await snap(s, path, []))]; }
      if (/^\/api\/lab\/(dentech|orders\/\d+\/dt)/.test(path)) DEMO_NO("связь с DenTech");
      if (path.startsWith("/api/files/") || path.startsWith("/api/lab/files/")) fail("Файл не найден", 404);
      return snap(s, path + (path === "/api/fin/cats" ? `?scope=${q.get("scope") || "org"}` : ""), []);
    }

    /* ---- изменения ---- */
    if (path === "/api/me/password") DEMO_NO("смена пароля");
    if (path === "/api/me/lang") return { ok: true };
    if (path === "/api/appointments" && method === "POST") return saveAppt(s, b);
    if ((m = path.match(/^\/api\/appointments\/(\d+)$/)) && method === "PUT") return saveAppt(s, b, +m[1]);
    if ((m = path.match(/^\/api\/appointments\/(\d+)\/status$/))) return setStatus(s, +m[1], b.status);
    if ((m = path.match(/^\/api\/appointments\/(\d+)\/(close|reopen|undo)$/))) {
      const a = await getAppt(s, +m[1]);
      if (m[2] !== "close" && doc) fail("Недостаточно прав", 403);
      if (a.status !== "done") fail(m[2] === "close" ? "Завершить можно только приём, на который пациент пришёл" : m[2] === "undo" ? "Отметки «Пришёл» нет" : "Открыть можно только завершённый приём");
      if (m[2] === "undo" && lockedOf(a)) fail("Приём завершён — сначала откройте его для исправления");
      if (m[2] === "close") a.closed = 1; else if (m[2] === "reopen") a.closed = 0; else { a.status = "scheduled"; a.closed = null; }
      s.touched.add(a.patient_id);
      return apptFull(s, a.id);
    }
    if ((m = path.match(/^\/api\/appointments\/(\d+)\/items$/))) {
      const a = await getAppt(s, +m[1]);
      if (lockedOf(a)) fail("Приём завершён — услуги не меняются. Если ошиблись, администратор может открыть приём.");
      setItems(a, b.items, b.main_price); s.touched.add(a.patient_id);
      return apptFull(s, a.id);
    }
    if (path === "/api/payments") {
      if (doc) fail("Недостаточно прав", 403);
      if (!(+b.amount > 0)) fail("Сумма должна быть больше нуля");
      const y = { id: nid(), patient_id: +b.patient_id, appointment_id: b.appointment_id || null, amount: +b.amount, method: b.method || "cash", note: b.note || "",
        created_at: nowStr(), deleted: 0, deleted_at: null, deleted_by: "" };
      ov(s, b.patient_id).pays.unshift(y); s.touched.add(+b.patient_id);
      s.cashAdd.push({ day: TODAY, amount: y.amount, method: y.method });
      const c = await card(s, b.patient_id);
      return { payment: y, charged: c.charged, paid: c.paid, adjusted: c.adjusted, debt: c.debt };
    }
    if ((m = path.match(/^\/api\/patients\/(\d+)\/adjust$/))) {
      if (doc) fail("Недостаточно прав", 403);
      ov(s, m[1]).adj.unshift({ id: nid(), patient_id: +m[1], amount: +b.amount, reason: b.reason || "", actor: R.me.name, created_at: nowStr() });
      s.touched.add(+m[1]); return card(s, m[1]);
    }
    if (path === "/api/patients" && method === "POST") { const p = await newPatient(s, b); return card(s, p.id); }
    if ((m = path.match(/^\/api\/patients\/(\d+)$/)) && method === "PUT") {
      const f = ov(s, m[1]).fields;
      for (const k of ["name", "birth_date", "gender", "notes", "lang", "referral"]) if (b[k] != null) f[k] = b[k];
      if (b.phone != null) f.phone = normPhone(b.phone);
      if (s.newPat[m[1]]) Object.assign(s.newPat[m[1]], f);
      return card(s, m[1]);
    }
    if ((m = path.match(/^\/api\/patients\/(\d+)\/teeth$/))) { ov(s, m[1]).fields.teeth = typeof b.teeth === "string" ? b.teeth : JSON.stringify(b.teeth || {}); return card(s, m[1]); }
    if ((m = path.match(/^\/api\/patients\/(\d+)\/anamnesis$/))) {
      const a = { allergies: "", diseases: "", meds: "", pregnancy: "", other: "", ...b, updated_at: nowStr(), updated_by: R.me.name };
      ov(s, m[1]).anam = a; return clone(a);
    }
    if ((m = path.match(/^\/api\/patients\/(\d+)\/report\/ai$/))) {
      const r = await snap(s, `/api/patients/${m[1]}/report`, null);
      if (!r) fail("Пациент не найден", 404);
      return { text: story(r, b.audience), made_at: nowStr() };
    }
    if ((m = path.match(/^\/api\/patients\/(\d+)\/(care|message|files|tg\/unlink)$/))) DEMO_NO(m[2] === "files" ? "загрузка снимков" : "отправка пациенту в Telegram и WhatsApp");
    if (path === "/api/notes" && method === "POST") {
      const a = b.appointment_id ? await getAppt(s, b.appointment_id) : null, pid = +(b.patient_id || (a && a.patient_id));
      if (!pid) fail("Укажите пациента");
      const keys = ["complaints", "history", "exam", "xray", "diagnosis", "treatment", "anesthesia", "materials", "recommendations", "teeth", "control", "consent", "marks"];
      const n = { id: nid(), patient_id: pid, appointment_id: b.appointment_id || null, doctor_id: R.me.doctor_id || (a && a.doctor_id) || null, sent_at: null,
        created_at: nowStr(), deleted: 0, locked: false, versions: 0, appt_start: a ? a.start : null };
      keys.forEach((k) => (n[k] = String(b[k] || "")));
      if (!keys.slice(0, 9).some((k) => n[k].trim()) && n.marks.length < 3) fail("Протокол пустой — заполните хотя бы одно поле или отметьте зубы");
      const d = R.all_doctors.find((x) => x.id === n.doctor_id); n.doctor_name = d ? d.name : null;
      if (!n.teeth && n.marks) n.teeth = Object.keys(marksOf(n)).sort().join(" ");
      ov(s, pid).notes[n.id] = n; s.notes[n.id] = n; if (n.appointment_id) s.noteByAppt[n.appointment_id] = n;
      applyMarks(s, pid, {}, marksOf(n));
      return clone(n);
    }
    if ((m = path.match(/^\/api\/notes\/(\d+)$/)) && method === "PUT") {
      let n = s.notes[m[1]];
      if (!n) {
        for (const pid in s.pat) { const c = s.pat[pid].card; const x = c && c.visit_notes.find((v) => v.id === +m[1]); if (x) { n = x; break; } }
        if (!n) fail("Протокол не найден", 404);
      }
      const locked = n.created_at && n.created_at < addD(nowStr(), -1);
      if (locked && doc) fail("Протокол подписан (прошли сутки) — врач его не меняет. Допишите новый протокол или попросите администратора исправить с указанием причины.");
      if (locked && String(b.reason || "").trim().length < 3) fail("Протокол подписан — укажите причину исправления");
      const keys = ["complaints", "history", "exam", "xray", "diagnosis", "treatment", "anesthesia", "materials", "recommendations", "teeth", "control", "consent", "marks"];
      const hist = (n.hist || []).slice();
      hist.unshift({ id: nid(), note_id: n.id, ts: nowStr(), actor: R.me.name, reason: b.reason || "", data: Object.fromEntries(keys.map((k) => [k, n[k] || ""])) });
      const oldM = marksOf(n), nn = { ...n, hist, versions: hist.length, locked };
      keys.forEach((k) => { if (b[k] != null) nn[k] = String(b[k]); });
      ov(s, n.patient_id).notes[nn.id] = nn; s.notes[nn.id] = nn; if (nn.appointment_id) s.noteByAppt[nn.appointment_id] = nn;
      applyMarks(s, n.patient_id, oldM, marksOf(nn));
      const r = clone(nn); delete r.hist; return r;
    }
    if ((m = path.match(/^\/api\/notes\/(\d+)\/send$/))) DEMO_NO("отправка протокола пациенту");
    if (path === "/api/plans" && method === "POST") {
      const pat = await patientRow(s, b.patient_id) || fail("Укажите пациента");
      const p = await planCalc(s, { id: nid(), patient_id: pat.id, patient_name: pat.name, patient_phone: pat.phone, patient_tg: pat.tg_id, patient_gender: pat.gender,
        doctor_id: doc ? R.me.doctor_id : b.doctor_id || null, title: b.title || "План лечения", status: "draft", discount_pct: +b.discount_pct || 0, notes: b.notes || "",
        created_at: nowStr(), deleted: 0, items: b.items || [] });
      s.plans[p.id] = p; return clone(p);
    }
    if ((m = path.match(/^\/api\/plans\/(\d+)$/)) && method === "PUT") {
      const p = await plan(s, m[1]);
      const locked = ["agreed", "done"].includes(p.status);
      const key = (its) => JSON.stringify((its || []).map((i) => [+i.stage || 1, i.service_id || null, (i.name || "").trim(), String(i.teeth || "").split(/[\s,;]+/).filter(Boolean).join(","), +i.qty || 1, +i.price || 0]));
      if (locked && b.items && key(b.items) !== key(p.items)) fail(`Смета ${PLAN_ST[p.status].toLowerCase()}а — её содержание уже не меняется. Если нужно исправить, главный или администратор может вернуть её в черновик.`);
      for (const k of ["title", "discount_pct", "doctor_id", "notes"]) if (b[k] !== undefined && b[k] !== null) p[k] = b[k];
      if (b.status in PLAN_ST) p.status = b.status;
      if (b.items) p.items = b.items;
      s.plans[p.id] = await planCalc(s, p); return clone(s.plans[p.id]);
    }
    if ((m = path.match(/^\/api\/plans\/(\d+)\/unlock$/))) { if (doc) fail("Недостаточно прав", 403); const p = await plan(s, m[1]); p.status = "draft"; s.plans[p.id] = await planCalc(s, p); return clone(s.plans[p.id]); }
    if ((m = path.match(/^\/api\/plans\/(\d+)$/)) && method === "DELETE") { s.delPlans.add(+m[1]); return { ok: true }; }
    if ((m = path.match(/^\/api\/plans\/(\d+)\/send$/))) DEMO_NO("отправка сметы пациенту в Telegram");
    if (path === "/api/notifications/read") {
      const l = await notifs(s); l.forEach((n) => { if (b.all || (b.ids || []).includes(n.id)) n.read = true; }); return counts(s);
    }
    if (path === "/api/tasks" && method === "POST") return saveTask(s, b);
    if ((m = path.match(/^\/api\/tasks\/(\d+)$/)) && method === "PUT") return saveTask(s, b, m[1]);
    if ((m = path.match(/^\/api\/tasks\/(\d+)\/status$/))) {
      const t = (await tasks(s)).find((x) => x.id === +m[1]) || fail("Задача не найдена", 404);
      t.status = b.status; t.done_at = b.status === "done" ? nowStr() : null; t.done_by = b.status === "done" ? R.me.name : "";
      return clone(t);
    }
    if (path === "/api/lab/orders" && method === "POST") return saveLab(s, b);
    if ((m = path.match(/^\/api\/lab\/orders\/(\d+)$/)) && method === "PUT") return saveLab(s, { ...((await labStore(s)).find((o) => o.id === +m[1]) || {}), ...b }, m[1]);
    if (path === "/api/lab/payments") {
      if (doc) fail("Недостаточно прав", 403);
      if (!(+b.amount > 0)) fail("Сумма должна быть больше нуля");
      s.labPays.unshift({ id: nid(), lab_id: +b.lab_id, amount: +b.amount, method: b.method || "cash", note: b.note || "", created_at: nowStr(), deleted: 0 });
      return (await labsList(s)).find((l) => l.id === +b.lab_id);
    }
    if ((m = path.match(/^\/api\/mark\/lab_orders\/(\d+)$/))) { const o = (await labStore(s)).find((x) => x.id === +m[1]); if (o) o.deleted = b.on === false ? 0 : 1; return { ok: true }; }
    if (/^\/api\/lab\/(qr|scan)$/.test(path)) DEMO_NO("распознавание наряда по фото и QR");
    if (/^\/api\/lab\//.test(path)) DEMO_NO("связь с DenTech");
    if (path === "/api/ai") { const msgs = b.messages || []; return { reply: await aiChat(s, (msgs[msgs.length - 1] || {}).content), actions: [] }; }
    if (path === "/api/ai/note") return aiNote(b.text, b.service);
    if (path.startsWith("/api/wa/")) DEMO_NO("подключение WhatsApp");
    if (path === "/api/settings/bot") DEMO_NO("подключение Telegram-бота");
    if (path.startsWith("/api/billing")) DEMO_NO("лицензия");
    // прочие правки (врачи, прайс, сотрудники, настройки, финансы): принимаем, но в демо не сохраняем
    return { ...(b && typeof b === "object" && !(b instanceof FormData) ? b : {}), ok: true, id: (b && b.id) || nid() };
  }

  /* рассказ ИИ о пациенте — по данным отчёта (шаблон вместо настоящей модели) */
  function story(r, aud) {
    const d = (x) => (x || "").slice(0, 10).split("-").reverse().join("."), P = r.patient || {}, v = r.visits || [];
    const hist = v.slice(-8).map((x) => `— ${d(x.date)}, ${x.doctor || ""}: ${[x.service, ...(x.items || [])].filter(Boolean).join(" + ")}${x.note && x.note.diagnosis ? ". Диагноз: " + x.note.diagnosis : ""}`).join("\n") || "— визитов пока не было";
    const teeth = (r.teeth || []).map((t) => `— ${t.tooth}: ${t.label}`).join("\n") || "— отметок нет";
    const plans = (r.plans || []).map((pl) => `— ${pl.title} (${(pl.status_name || "").toLowerCase()}): ${(pl.items || []).map((i) => i.name + (i.teeth ? " " + i.teeth : "")).join(", ")}`).join("\n") || "— смет нет";
    const up = (r.upcoming || [])[0];
    const first = (P.name || "").split(" ")[1] || P.name || "";
    return (aud === "patient" ? `Здравствуйте, ${first}! Коротко о вашем лечении в нашей клинике.\n\n` : "") +
      `Кратко\n— ${P.name}: ${v.length} визит(ов)${v.length ? ` с ${d(v[0].date)} по ${d(v[v.length - 1].date)}` : ""}.\n\nИстория лечения\n${hist}\n\n` +
      `Состояние зубов сейчас\n${teeth}\n\nПлан и что дальше\n${plans}${up ? "\n— ближайшая запись: " + d(up.date) + " " + (up.time || "") : ""}\n\n` +
      (aud !== "patient" && r.totals && r.totals.debt > 0 ? `На что обратить внимание\n— долг: ${money(r.totals.debt)}\n\n` : "") +
      "(Демо: в рабочей системе рассказ пишет настоящая модель ИИ по всем протоколам.)";
  }

  /* ---------- перехват запросов панели ---------- */
  window.fetch = async function (input, opts = {}) {
    const url = new URL(typeof input === "string" ? input : input.url, location.href);
    const i = url.pathname.indexOf("/api/");
    if (url.origin !== location.origin || i < 0) return realFetch(input, opts);
    const path = url.pathname.slice(i), method = (opts.method || "GET").toUpperCase();
    const hd = new Headers(opts.headers || {});
    TOKEN = (hd.get("authorization") || "").replace(/^Bearer\s+/i, "");
    let body = {};
    if (typeof opts.body === "string") { try { body = JSON.parse(opts.body); } catch (e) {} } else if (opts.body instanceof FormData) body = opts.body;
    await new Promise((r) => setTimeout(r, 40));
    const out = (data, status = 200) => new Response(JSON.stringify(data === undefined ? null : data), { status, headers: { "content-type": "application/json" } });
    try { return out(await handle(method, path, url.searchParams, body)); }
    catch (e) { if (e instanceof HttpErr) return out({ detail: e.detail }, e.code); console.error(e); return out({ detail: "Ошибка демо: " + e.message }, 500); }
  };

  /* ---------- вход: кнопки ролей вместо логина и пароля ---------- */
  window.DEMO_LOGIN = function () {
    /* global h, app, signedIn, loginPost, $ */
    if (typeof Bell !== "undefined") { Bell.close(); Bell.stop(); }
    if ($("#bell")) $("#bell").hidden = true;
    $("#tabs").hidden = true;
    const err = h("div", { class: "err", role: "alert" });
    const go = (a) => loginPost("/api/login", { login: a.login, password: a.password }).then((r) => signedIn(r.token)).catch((e) => { err.textContent = e.message; });
    app().replaceChildren(h("div", { class: "panel login demo-login" },
      h("h1", {}, "Демо AI Dentist"),
      h("p", { class: "muted", style: { margin: 0 } }, "Вымышленная клиника: 4 врача, 330 пациентов, полгода истории. Выберите, кем войти — пароль не нужен. " +
        "Можно смело нажимать всё: изменения видите только вы, после обновления страницы всё вернётся."),
      ...RAW.public.accounts.map((a) => h("button", { class: "btn demo-role", type: "button", onclick: () => go(a) },
        h("b", {}, a.role), h("span", {}, a.name), h("small", {}, a.hint))),
      err,
      h("a", { class: "btn ghost", href: CONTACT, target: "_blank", rel: "noopener" }, "Подключить свою клинику — WhatsApp +996 501 777 010")));
  };
  /* файлы и PDF в демо: смета открывается предпросмотром, остального файла нет */
  window.DEMO_MEDIA = function (p) {
    /* global api, previewDoc, toast */
    const m = String(p).match(/^\/api\/plans\/(\d+)\/pdf$/);
    if (m) return api("GET", `/api/plans/${m[1]}`).then(previewDoc).catch((e) => toast(e.message));
    toast("В демо файлов нет — в рабочей системе здесь открывается снимок или документ");
  };

  /* ---------- плашка «Демо» и стили входа ---------- */
  function decorate() {
    const st = document.createElement("style");
    st.textContent = ".demo-login{max-width:460px}.btn.demo-role{display:flex!important;flex-direction:column;align-items:flex-start!important;justify-content:center;gap:2px;" +
      "text-align:left;padding:12px 16px;min-height:72px;width:100%;white-space:normal}" +
      ".demo-role b{font-size:16px}.demo-role span{font-size:14px}.demo-role small{color:var(--muted);font-weight:400}" +
      "body:has(.demo-login) #demo-badge{display:none}#demo-badge{position:fixed;z-index:5;right:12px;bottom:calc(76px + env(safe-area-inset-bottom,0px));background:#fff4d6;color:#7a5200;border:1px solid #f0d58a;" +
      "border-radius:999px;padding:7px 12px;font:13px/1.2 -apple-system,system-ui,sans-serif;text-decoration:none;box-shadow:0 4px 14px rgba(0,0,0,.12)}" +
      "@media (min-width:900px){#demo-badge{left:16px;right:auto;bottom:64px}}";
    document.head.appendChild(st);
    const a = document.createElement("a");
    a.id = "demo-badge"; a.href = CONTACT; a.target = "_blank"; a.rel = "noopener";
    a.innerHTML = "Демо · <b>Подключить клинику</b>";
    document.body.appendChild(a);
    const bar = document.getElementById("demo");
    if (bar) { bar.hidden = false; bar.textContent = "Демо: вымышленная клиника. Ваши изменения пропадут после обновления страницы."; }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", decorate); else decorate();
})();
