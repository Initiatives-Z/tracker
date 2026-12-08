// =====================================================================
//  model.js · dates, checklist resolution, and every derived number
//  Pure functions over the stored data. No network, no DOM.
// =====================================================================
import { TRACKS } from "./tracks.js";

/* ---------------- dates ---------------- */
export const P = s => { const [a, b, c] = String(s).split("-").map(Number); return new Date(Date.UTC(a, b - 1, c)); };
export const I = d => d.toISOString().slice(0, 10);
export const addDays = (s, n) => { const d = P(s); d.setUTCDate(d.getUTCDate() + n); return I(d); };
export const dow = s => (P(s).getUTCDay() + 6) % 7;                 // 0 = Monday
export const monday = s => addDays(s, -dow(s));
export const saturday = s => addDays(s, 6 - P(s).getUTCDay());
export const nextWorkday = s => { let x = s, g = 0; while (dow(x) > 4 && g++ < 7) x = addDays(x, 1); return x; };
export const workdays = (a, b) => { const o = []; for (let d = a; d <= b && o.length < 400; d = addDays(d, 1)) if (dow(d) < 5) o.push(d); return o; };
const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const DAY = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
export const fd = s => { const d = P(s); return `${String(d.getUTCDate()).padStart(2,"0")}-${MON[d.getUTCMonth()]}`; };
export const fdl = s => `${DAY[dow(s)]} ${fd(s)}`;
export const today = () => I(new Date(Date.now() - new Date().getTimezoneOffset() * 6e4));
export const h = v => { v = Math.round((+v || 0) * 100) / 100; return v ? String(v) : ""; };

/* ---------------- kickoff time across timezones ----------------
   The team proposes 09:00 IST. Show what that is for the client.   */
export function kickoffTimes(dateISO, clientTz, istTime = "09:00") {
  const [hh, mm] = istTime.split(":").map(Number);
  const utcMs = Date.UTC(+dateISO.slice(0,4), +dateISO.slice(5,7) - 1, +dateISO.slice(8,10), hh - 5, mm - 30);
  const at = new Date(utcMs);
  let local = "—", localDay = "";
  try {
    local = new Intl.DateTimeFormat("en-GB", { timeZone: clientTz, hour: "2-digit", minute: "2-digit", hour12: false }).format(at);
    const d = new Intl.DateTimeFormat("en-CA", { timeZone: clientTz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
    if (d !== dateISO) localDay = d < dateISO ? "previous day" : "next day";
  } catch (e) {}
  return { ist: istTime, local, localDay, tz: clientTz || "—" };
}

/* ---------------- checklist resolution ---------------- */
function anchorDate(a, anchor) {
  if (anchor === "projectStart") return a.pStart || a.aStart;
  if (anchor === "projectEnd")   return a.pEnd   || a.aEnd || a.aStart;
  if (anchor === "kickoff")      return a.kickoff || a.aStart;
  return a.aStart;
}

/* Every step of an assignment, with its due date, state and gate. */
export function steps(a, now) {
  const t = TRACKS[a.pkg];
  if (!t) return [];
  const nowD = now || today();
  const out = [];
  t.phases.forEach((ph, pi) => ph.items.forEach(item => {
    const base = anchorDate(a, item.anchor);
    if (!base) return;
    const due = nextWorkday(addDays(base, item.off));
    const locked = item.gate === "access" && !(a.access && a.access.granted);
    const done = !!(a.done && a.done[item.id]);
    out.push({
      ...item, phase: ph.name, phaseIndex: pi, due, locked, done,
      overdue: !done && !locked && due < nowD,
      dueToday: !done && !locked && due === nowD,
      soon: !done && !locked && due > nowD && due <= addDays(nowD, 7)
    });
  }));
  return out.sort((x, y) => x.due.localeCompare(y.due) || x.phaseIndex - y.phaseIndex);
}

export function progress(a, now) {
  const s = steps(a, now);
  const done = s.filter(x => x.done).length;
  return { done, total: s.length, pct: s.length ? Math.round(done / s.length * 100) : 0,
           overdue: s.filter(x => x.overdue).length, locked: s.filter(x => x.locked).length };
}
export function nextStep(a, now) {
  const s = steps(a, now).filter(x => !x.done && !x.locked);
  return s[0] || null;
}
export function phases(a, now) {
  const s = steps(a, now), t = TRACKS[a.pkg];
  if (!t) return [];
  return t.phases.map((ph, i) => {
    const items = s.filter(x => x.phaseIndex === i);
    return { name: ph.name, items,
      done: items.filter(x => x.done).length, total: items.length,
      allLocked: items.length > 0 && items.every(x => x.locked) };
  });
}

/* ---------------- hours ---------------- */
export const entryKey = (date, person, aid, stepId) => `${date}~${person}~${aid}~${stepId || "_"}`;

export function rows(entries, f = {}) {
  const out = [];
  for (const e of Object.values(entries || {})) {
    if (f.person && f.person !== "__all" && e.person !== f.person) continue;
    if (f.from && e.date < f.from) continue;
    if (f.to && e.date > f.to) continue;
    if (f.aid && f.aid !== "__all" && e.aid !== f.aid) continue;
    out.push(e);
  }
  return out;
}
export const sum = (a, k) => a.reduce((s, e) => s + (+e[k] || 0), 0);

/* Billable = anything booked to a client assignment. Internal is not. */
export const isBillable = (e, assignments) => {
  const a = assignments[e.aid];
  return !!(a && a.billable !== false && a.aid !== "INTERNAL");
};

export function analyse(db, from, to, person = "__all") {
  const A = db.engagements || {}, E = db.entries || {};
  const team = person === "__all" ? (db.cfg?.team || []) : [person];
  const days = workdays(from, to);
  const R = rows(E, { from, to, person });
  const per = team.map(u => {
    const r = R.filter(e => e.person === u);
    const byDay = days.map(d => sum(r.filter(e => e.date === d), "est"));
    return { person: u, est: sum(r, "est"), act: sum(r, "act"),
      bill: sum(r.filter(e => isBillable(e, A)), "act"),
      ok: byDay.filter(x => Math.abs(x - 8) < 0.01).length,
      byDay, actDay: days.map(d => sum(r.filter(e => e.date === d), "act")) };
  });
  const est = sum(R, "est"), act = sum(R, "act");
  const bill = sum(R.filter(e => isBillable(e, A)), "act");
  const issues = [];
  per.forEach(p => p.byDay.forEach((x, i) => {
    if (Math.abs(x - 8) > 0.01) issues.push({ kind: "bad", text: `${p.person} · ${fdl(days[i])}: estimated ${h(x) || 0} h, expected 8 h` });
  }));
  const noEst = R.filter(e => +e.act && !(+e.est));
  if (noEst.length) issues.push({ kind: "warn", text: `${noEst.length} rows have actual hours that were never estimated` });
  Object.values(A).forEach(a => {
    const logged = sum(rows(E, { aid: a.id }), "act"), planned = +a.plannedH || 0;
    if (planned && logged / planned >= 0.9) issues.push({ kind: logged > planned ? "bad" : "warn",
      text: `${a.client} is at ${Math.round(logged / planned * 100)}% of planned hours` });
  });
  return { days, per, est, act, bill, internal: act - bill, issues,
    cap: 8 * days.length * team.length,
    billPct: act ? Math.round(bill / act * 100) : 0 };
}

export function assignmentStatus(a, entries) {
  const logged = sum(rows(entries, { aid: a.id }), "act");
  const planned = +a.zifoH || +a.plannedH || 0;
  const pct = planned ? logged / planned : 0;
  let state = "Not started";
  if (pct > 1) state = "Over budget";
  else if (pct >= 0.9) state = "At risk";
  else if (logged > 0) state = "On track";
  return { logged, planned, pct: Math.round(pct * 100), state };
}

/* =====================================================================
   Catalogue-driven schedules.  An assignment's steps, phases and
   meetings come from the live package catalogue, so admin edits in the
   Packages page reach every assignment created afterwards.
   ===================================================================== */
export function anchorFor(a, anchor) {
  switch (anchor) {
    case "Project start": return a.pStart || a.aStart;
    case "Project end":   return a.pEnd || a.aEnd || a.aStart;
    case "Kickoff":       return a.kickoff || a.aStart;
    case "Go-live":       return a.goLive || a.pEnd || a.aEnd || a.aStart;
    default:              return a.aStart;
  }
}

/* Every task of an assignment, dated from its package. */
export function catSteps(a, cat, now) {
  if (!cat || !a || !a.packageId) return [];
  const nowD = now || today();
  const ids = [a.packageId, ...(a.addons || [])];
  const granted = (a.tenants || []).some(t => t.granted);
  const out = [];
  ids.forEach(pid => {
    const phases = (cat.phases || []).filter(p => p.package_id === pid)
      .sort((x, y) => (x.ord || 0) - (y.ord || 0));
    const tasks = (cat.tasks || []).filter(t => t.package_id === pid);
    phases.forEach(ph => {
      const base = anchorFor(a, ph.anchor);
      if (!base) return;
      const wk = addDays(base, (ph.start_week || 0) * 7);
      tasks.filter(t => t.phase_name === ph.name)
        .sort((x, y) => (x.ord || 0) - (y.ord || 0))
        .forEach(t => {
          const due = nextWorkday(addDays(wk, t.day_offset || 0));
          const locked = !!t.gated && !granted;
          const done = !!(a.done && a.done[String(t.id)]);
          out.push({
            id: String(t.id), pkg: pid, phase: ph.name, phaseOrd: ph.ord || 0,
            title: t.name, owner: t.owner, est: +t.hours || 0,
            billable: t.billable !== false, inAllocation: t.in_allocation !== false,
            email: t.email_template || "", anchor: ph.anchor,
            due, locked, done,
            overdue: !done && !locked && due < nowD,
            dueToday: !done && !locked && due === nowD,
            soon: !done && !locked && due > nowD && due <= addDays(nowD, 7)
          });
        });
    });
  });
  return out.sort((x, y) => x.due.localeCompare(y.due) || x.phaseOrd - y.phaseOrd);
}

export function catPhases(a, cat, now) {
  const steps = catSteps(a, cat, now);
  const seen = new Map();
  steps.forEach(s => {
    const k = s.pkg + "|" + s.phase;
    if (!seen.has(k)) seen.set(k, { pkg: s.pkg, name: s.phase, ord: s.phaseOrd, items: [] });
    seen.get(k).items.push(s);
  });
  return [...seen.values()].sort((x, y) => x.ord - y.ord).map(p => ({
    ...p, done: p.items.filter(i => i.done).length, total: p.items.length,
    allLocked: p.items.length > 0 && p.items.every(i => i.locked)
  }));
}

export function catProgress(a, cat, now) {
  const s = catSteps(a, cat, now);
  const done = s.filter(x => x.done).length;
  return { done, total: s.length, pct: s.length ? Math.round(done / s.length * 100) : 0,
           overdue: s.filter(x => x.overdue).length, locked: s.filter(x => x.locked).length,
           plannedH: Math.round(s.reduce((n, x) => n + x.est, 0) * 100) / 100 };
}
export function catNext(a, cat, now) {
  return catSteps(a, cat, now).find(x => !x.done && !x.locked) || null;
}

/* The meetings a package expects, as starting rows for a new assignment. */
export function catMeetings(a, cat) {
  if (!cat || !a.packageId) return [];
  const ids = [a.packageId, ...(a.addons || [])];
  const out = [];
  ids.forEach(pid => {
    (cat.meetings || []).filter(m => m.package_id === pid).forEach(m => {
      const ph = (cat.phases || []).find(p => p.package_id === pid && p.name === m.phase_name);
      const base = anchorFor(a, ph ? ph.anchor : "Project start");
      out.push({ name: m.name, phase_name: m.phase_name, hours: +m.hours || 1,
        meet_time_ist: m.default_time_ist || "09:00", attendees: m.attendees || "",
        suggested: base ? nextWorkday(addDays(base, (m.week || 0) * 7)) : null, ord: out.length + 1 });
    });
  });
  return out;
}

/* Everything that should be chased, in one list. */
export function attention(db, cat, person, now) {
  const nowD = now || today();
  const out = [];
  const mine = Object.values(db.engagements || {}).filter(a =>
    a.id !== "INTERNAL" && (!person || a.person === person || (a.support || []).includes(person)));
  mine.forEach(a => {
    catSteps(a, cat, nowD).forEach(s => {
      if (s.overdue) out.push({ kind: "bad", sort: 0, text: `${s.title} — ${Math.round((P(nowD) - P(s.due)) / 864e5)} days late`,
        who: a.client, aid: a.id, when: s.due, hours: s.est });
      else if (s.dueToday) out.push({ kind: "warn", sort: 1, text: `${s.title} — due today`, who: a.client, aid: a.id, when: s.due, hours: s.est });
    });
    (a.meetings || []).filter(m => !m.meet_date).forEach(m =>
      out.push({ kind: "warn", sort: 2, text: `${m.name} — no date set yet`, who: a.client, aid: a.id, when: "", hours: m.hours }));
    const soon = d => d && d >= nowD && d <= addDays(nowD, 7);
    if (soon(a.aStart)) out.push({ kind: "info", sort: 3, text: `Assignment starts ${fdl(a.aStart)}`, who: a.client, aid: a.id, when: a.aStart });
    if (soon(a.aEnd))   out.push({ kind: "info", sort: 3, text: `Assignment ends ${fdl(a.aEnd)}`, who: a.client, aid: a.id, when: a.aEnd });
    if (soon(a.pEnd))   out.push({ kind: "info", sort: 3, text: `Project ends ${fdl(a.pEnd)}`, who: a.client, aid: a.id, when: a.pEnd });
    const st = assignmentStatus(a, db.entries || {});
    if (st.planned && st.pct >= 90) out.push({ kind: st.pct > 100 ? "bad" : "warn", sort: 4,
      text: `${st.pct}% of planned hours used`, who: a.client, aid: a.id, when: "", hours: st.logged });
  });
  const days = workdays(addDays(nowD, -6), nowD);
  (person ? [person] : (db.cfg?.team || [])).forEach(p => {
    days.forEach(d => {
      const est = sum(rows(db.entries || {}, { person: p, from: d, to: d }), "est");
      if (est > 0 && Math.abs(est - 8) > 0.01)
        out.push({ kind: "warn", sort: 5, text: `${fdl(d)} adds up to ${h(est)} h, not 8`, who: p, aid: "", when: d });
    });
  });
  return out.sort((a, b) => a.sort - b.sort || String(a.when).localeCompare(String(b.when)));
}
