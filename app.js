// =====================================================================
//  app.js · shell, routing and every screen
// =====================================================================
import { APP_NAME, ORG_LABEL, KICKOFF_IST } from "./config.js";
import * as C from "./client.js";
import * as M from "./model.js";
import { fillTemplate } from "./tracks.js";

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const S = { profile: null, started: false };

let cfgT = null, acT = null;
function pushCfg() {
  clearTimeout(cfgT); setSync("Saving…");
  cfgT = setTimeout(async () => {
    try { await C.saveConfig(cfg()); setSync(); }
    catch (e) { setSync("Not saved"); toast(e.message); }
  }, 700);
}
const cfg = () => (C.db() && C.db().cfg) || { team: [], resIds: {}, bllStart: M.monday(M.today()), bllWeeks: 34 };
const engs = () => (C.db() && C.db().engagements) || {};
const ents = () => (C.db() && C.db().entries) || {};
const usersOf = () => (C.db() && C.db().users) || {};
const isAdmin = () => S.profile && S.profile.role === "admin";
const myName = () => (S.profile && S.profile.member) || "";
const canEdit = p => isAdmin() || (!!myName() && p === myName());

function toast(t) { const el = $("toast"); el.textContent = t; el.classList.add("show");
  clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove("show"), 3000); }
function setSync(t) { $("sync").textContent = t || "● Live"; }

/* ===================== sign in ===================== */
let mode = "in";                                  // "in" | "up"
function showAuth(msg) {
  ["auth", "pending", "shell"].forEach(x => $(x).classList.add("hide"));
  $("auth").classList.remove("hide");
  const up = mode === "up";
  $("authTitle").textContent = up ? "Create your account" : "Sign in";
  $("authSub").textContent = up
    ? "Use your work email. The first account created becomes the administrator; everyone after that is approved by them."
    : "Sign in with your work email and password.";
  $("nameRow").classList.toggle("hide", !up);
  $("userRow").classList.remove("hide");
  $("pass2Row").classList.add("hide");
  $("aUserLabel").textContent = "Email";
  $("aUser").type = "email";
  $("aUser").autocomplete = "username";
  $("aPass").autocomplete = up ? "new-password" : "current-password";
  $("aPass").placeholder = up ? "at least 10 characters" : "";
  $("aBtn").textContent = up ? "Create account" : "Sign in";
  $("authAlt").classList.remove("hide");
  $("toSignup").textContent = up ? "I already have an account" : "Create an account";
  $("aErr").textContent = msg || "";
}
$("toSignup").onclick = () => { mode = mode === "up" ? "in" : "up"; showAuth(); };
$("authForm").onsubmit = async e => {
  e.preventDefault(); $("aErr").textContent = ""; $("aBtn").disabled = true;
  try {
    if (mode === "up") {
      if ($("aPass").value.length < 10) throw new Error("Please use a password of at least 10 characters.");
      const r = await C.signUp($("aUser").value, $("aPass").value, $("aName").value);
      if (!r || !r.access_token) {
        mode = "in";
        showAuth("Account created. Check your email to confirm it, then sign in.");
        $("aBtn").disabled = false; return;
      }
    } else {
      await C.signIn($("aUser").value, $("aPass").value);
    }
    await boot();
  } catch (err) { $("aErr").textContent = err.message || "Something went wrong."; }
  $("aBtn").disabled = false;
};
async function signOut() { try { await C.flush(); } catch (e) {} C.signOut(); location.hash = ""; location.reload(); }
$("pendingOut").onclick = signOut;
$("signOut").onclick = signOut;

/* ===================== boot ===================== */
async function boot() {
  if (!C.token()) { showAuth(); return; }
  try { await C.load(); } catch (e) { C.signOut(); showAuth(e.message); return; }
  try { await C.loadCatalogue(); } catch (e) { toast("Could not load the service packages: " + e.message); }
  const rec = C.me();
  if (!rec) { C.signOut(); showAuth("That account is not set up yet."); return; }
  S.profile = rec;
  if (!rec.active) {
    ["auth", "shell"].forEach(x => $(x).classList.add("hide"));
    $("pending").classList.remove("hide");
    $("pendingMsg").textContent = "Your account is waiting for an administrator to approve it and link it to your team name.";
    return;
  }
  $("auth").classList.add("hide"); $("pending").classList.add("hide"); $("shell").classList.remove("hide");
  $("meName").textContent = (rec.name || rec.email) + (rec.member && rec.member !== rec.name ? ` (${rec.member})` : "");
  $("meRole").textContent = isAdmin() ? "Admin" : "User";
  $("meRole").className = "role" + (isAdmin() ? " admin" : "");
  if (!S.started) {
    S.started = true;
    C.watch({ saving: t => setSync(t), error: m => toast(m), reload: softRoute, hold: typing });
    window.addEventListener("hashchange", route);
  }
  setSync(); route();
}

/* ===================== routing ===================== */
const TABS = [
  ["dash",   "My Dashboard", "all"],
  ["team",   "Team Metrics", "admin"],
  ["cal",    "Calendar",     "all"],
  ["alloc",  "Allocation",   "all"],
  ["bll",    "BLL Tracker",  "all"],
  ["sf",     "Salesforce",   "all"],
  ["prima",  "Prima",        "admin"],
  ["reports","Reports",      "admin"],
  ["pkgs",   "Work types",   "admin"],
  ["tasks",  "Tasks",        "admin"],
  ["map",    "Mapping",      "admin"],
  ["setup",  "Setup",        "admin"],
  ["users",  "Users",        "admin"]
];
const tabs = () => TABS.filter(t => t[2] === "all" || isAdmin());
const U = { from: M.monday(M.today()), to: M.addDays(M.monday(M.today()), 4),
            person: "__all", week: M.saturday(M.today()), rpType: "analysis", bllMode: "logged", newKind: "BFS", calWeek: M.monday(M.today()), dashPerson: "" };

const typing = () => {
  const a = document.activeElement;
  return !!(a && a.closest && a.closest("#app") && /INPUT|SELECT|TEXTAREA/.test(a.tagName));
};
let pendingRedraw = false;
document.addEventListener("focusout", () => setTimeout(() => {
  if (pendingRedraw && !typing()) { pendingRedraw = false; route(); }
}, 80));

function softRoute() {                 // background refresh: wait for the typist
  if (typing()) { pendingRedraw = true; return; }
  route();
}
let keepScroll = false;
function route() {
  const y = keepScroll ? window.scrollY : 0;
  routeInner();
  if (keepScroll) { window.scrollTo(0, y); keepScroll = false; }
}
function routeInner() {                     // explicit action: always redraw
  if (!S.profile || !S.profile.active) return;
  const parts = (location.hash || "#/dash").slice(2).split("/");
  let view = parts[0] || "dash", id = parts[1] || "";
  if (view !== "a" && view !== "new" && !tabs().some(t => t[0] === view)) view = "dash";
  const active = (view === "a" || view === "new") ? "dash" : view;
  $("nav").innerHTML = tabs().map(([k, l]) => `<button data-nav="${k}" class="${k === active ? "on" : ""}">${l}</button>`).join("");
  const fn = { dash: vDash, cal: vCal, team: vTeam, alloc: vAlloc, bll: vBll, sf: vSf, prima: vPrima, pkgs: vPkgs, tasks: vTasks, map: vMap,
               reports: vReports, setup: vSetup, users: vUsers, a: () => vAssignment(id), new: vNew }[view];
  $("app").innerHTML = fn ? fn() : vDash();
  window.scrollTo(0, 0);
}
const go = h => { location.hash = h; };

/* ===================== shared bits ===================== */
const pill = (k, t) => `<span class="pill ${k}">${esc(t)}</span>`;
const stepPill = s => s.done ? pill("ok", "Done") : s.locked ? pill("info", "Locked")
  : s.overdue ? pill("bad", "Overdue") : s.dueToday ? pill("warn", "Due today")
  : s.soon ? pill("soon", "Due " + M.fdl(s.due)) : pill("", "Due " + M.fdl(s.due));
const personOpts = (sel, all) => (all ? `<option value="__all"${sel === "__all" ? " selected" : ""}>Whole team</option>` : "")
  + (cfg().team || []).map(p => `<option${p === sel ? " selected" : ""}>${esc(p)}</option>`).join("");
const viewPerson = () => isAdmin() ? (U.dashPerson || myName() || (cfg().team || [])[0] || "") : myName();
const clientEngs = p => Object.values(engs()).filter(a =>
  a.id !== "INTERNAL" && !a.deleted && kindOf(a) !== "Internal" &&
  (!p || a.person === p || (a.support || []).includes(p)));
const allEngs = p => Object.values(engs()).filter(a =>
  a.id !== "INTERNAL" && !a.deleted && (!p || a.person === p || (a.support || []).includes(p)));
const liveEngs = () => Object.values(engs()).filter(a => !a.deleted);
const myEngs = () => clientEngs(viewPerson());
const INTERNAL = () => Object.values(engs()).find(a =>
  !a.deleted && (a.kind === "Internal" || a.id === "INTERNAL"));
const kindOf = a => a.kind || (a.id === "INTERNAL" ? "Internal" : "BFS");

function rangeControls() {
  return `<div class="controls">
    <label class="f">From<input type="date" id="cFrom" value="${U.from}"></label>
    <label class="f">To<input type="date" id="cTo" value="${U.to}"></label>
    ${isAdmin() ? `<label class="f">Person<select id="cPerson">${personOpts(U.person, true)}</select></label>` : ""}
    <button class="btn" data-act="wk" data-d="-7">← Previous</button>
    <button class="btn" data-act="wk" data-d="7">Next →</button>
    <button class="btn" data-act="thisweek">This week</button>
  </div>`;
}

/* ===================== 1 · My Dashboard ===================== */
function vDash() {
  const who = viewPerson(), now = M.today(), cat = CAT();
  const list = clientEngs(who);
  const att = M.attention(C.db(), cat, who, now).slice(0, 12);
  const wkFrom = M.monday(now), wkTo = M.addDays(wkFrom, 4);
  const mine = M.rows(ents(), { person: who, from: wkFrom, to: wkTo });
  const est = M.sum(mine, "est"), act = M.sum(mine, "act");
  const days = M.workdays(wkFrom, wkTo);
  const target = 8 * days.length;
  const intIds = new Set(Object.values(engs()).filter(a => kindOf(a) === "Internal").map(a => a.id));
  const intRows = mine.filter(e => intIds.has(e.aid));
  const intBy = {};
  intRows.forEach(e => { intBy[e.task || "Internal"] = (intBy[e.task || "Internal"] || 0) + (+e.est || 0); });

  const attRow = x => `<div class="due-row">
    ${pill(x.kind, x.kind === "bad" ? "Overdue" : x.kind === "warn" ? "Due" : "Soon")}
    <b>${esc(x.text)}</b><span class="muted">${esc(x.who)}</span>
    ${x.hours ? `<span class="muted">${M.h(x.hours)} h</span>` : ""}
    ${x.aid ? `<button class="btn sm" data-open="${esc(x.aid)}">Open</button>` : ""}
    <span class="when">${x.when ? esc(M.fdl(x.when)) : ""}</span></div>`;

  return `<div class="rowflex">
    <div><h1>${isAdmin() && who && who !== myName() ? "Dashboard — " + esc(who) : "My Dashboard"}</h1>
      <p class="lede">${list.length ? `${list.length} assignment${list.length > 1 ? "s" : ""}.` : "No assignments yet."}
        Each one shows its own planned and logged hours. Internal time is below, not an assignment.</p></div>
    <div style="display:flex;gap:9px;align-items:center;flex-wrap:wrap">
      ${isAdmin() ? `<label class="f">Showing<select id="cDashPerson">${personOpts(who)}</select></label>` : ""}
      <button class="btn" data-act="goCal" title="Open the week calendar">📅 Calendar</button>
      <button class="btn pri" data-act="goNew">+ New assignment</button>
    </div></div>

  <div class="grid g4">
    <div class="card stat accent"><b>${list.length}</b><span>active assignments</span></div>
    <div class="card stat ${Math.abs(est - target) > 0.01 ? "bad" : "good"}"><b>${M.h(est) || 0} h</b>
      <span>estimated this week of ${target} h (8 × ${days.length})</span></div>
    <div class="card stat"><b>${M.h(act) || 0} h</b><span>actual logged this week</span></div>
    <div class="card stat ${att.some(x => x.kind === "bad") ? "bad" : ""}"><b>${att.length}</b><span>things needing attention</span></div>
  </div>

  <h2>Needs attention</h2>
  <div class="card attention">${att.length ? att.map(attRow).join("")
    : `<span class="muted">Nothing overdue, every meeting has a date, and the week adds up.</span>`}</div>

  <h2>Assignments</h2>
  <div class="card flush">${list.length ? list.map(a => {
    const pr = M.catProgress(a, cat, now), nx = M.catNext(a, cat, now);
    const st = M.assignmentStatus(a, ents());
    const unset = (a.meetings || []).filter(m => !m.meet_date).length;
    return `<button class="arow" data-open="${esc(a.id)}">
      <div><div class="client">${esc(a.client)}</div>
        <div class="meta">${esc(pkgName(a.packageId))}${(a.addons || []).length ? " + " + a.addons.length + " add-on" : ""}
          &nbsp;·&nbsp; ${esc(a.id)} &nbsp;·&nbsp; ${esc(M.fd(a.aStart))} → ${esc(a.aEnd ? M.fd(a.aEnd) : "—")}</div>
        <div class="next">${nx ? stepPill(nx) + " Next: " + esc(nx.title) : pill("ok", "All steps done")}
          ${unset ? pill("warn", unset + " meeting" + (unset > 1 ? "s" : "") + " unscheduled") : ""}</div></div>
      <div style="display:flex;align-items:center">
        <div class="right">
          <div class="pct">${M.h(st.logged) || 0} of ${M.h(showZifo() ? (a.zifoH ?? st.planned) : (a.benchlingH || a.zifoH || st.planned)) || 0} h</div>
          <div class="meter" style="margin-top:6px"><i style="width:${Math.min(100, st.pct)}%;background:${st.pct > 100 ? "var(--bad)" : st.pct >= 90 ? "var(--warn)" : "var(--green)"}"></i></div>
          <div class="meta" style="margin-top:5px">${pr.done} / ${pr.total} steps</div></div>
        <span class="chev" aria-hidden="true">›</span></div></button>`;
  }).join("") : `<div class="card" style="border:0">No assignments yet. Create one to generate its checklist.</div>`}</div>

  <h2>Internal this week</h2>
  <div class="card">${INTERNAL() ? (Object.keys(intBy).length
    ? `<div class="bars">${Object.entries(intBy).sort((a, b) => b[1] - a[1]).map(([k, v]) => {
        const max = Math.max(...Object.values(intBy), 1);
        return `<div class="row"><span>${esc(k)}</span>
          <div class="track"><u style="width:${v / max * 100}%"></u></div>
          <span class="num" style="text-align:right">${M.h(v)} h</span></div>`; }).join("")}
       <div class="legend"><em>${M.h(M.sum(intRows, "est"))} h planned · ${M.h(M.sum(intRows, "act"))} h actual</em></div></div>`
    : `<span class="muted">Nothing booked to internal this week. Add it in Allocation.</span>`)
    : `<span class="muted">Internal time is not set up yet.${isAdmin() ? " Turn it on in Setup." : ""}</span>`}</div>`;
}

/* ===================== Calendar ===================== */
function vCal() {
  const who = viewPerson(), cat = CAT();
  const from = M.monday(U.calWeek || M.today()), days = M.workdays(from, M.addDays(from, 4));
  const list = clientEngs(who);
  const cell = {};
  const put = (d, item) => { (cell[d] ??= []).push(item); };
  list.forEach(a => {
    (a.meetings || []).forEach(m => {
      if (!m.meet_date || m.meet_date < days[0] || m.meet_date > days[4]) return;
      const kk = M.kickoffTimes(m.meet_date, a.tz, m.meet_time_ist);
      put(m.meet_date, { kind: "meeting", time: m.meet_time_ist, title: m.name, who: a.client,
        aid: a.id, hours: +m.hours || 1, tz: a.tz,
        local: kk.local && kk.local !== "\u2014"
          ? kk.local + " " + kk.tz + (kk.localDay ? " (" + kk.localDay + ")" : "") : "" });
    });
    M.catSteps(a, cat, M.today()).forEach(s => { if (s.due >= days[0] && s.due <= days[4])
      put(s.due, { kind: s.done ? "done" : s.locked ? "locked" : s.overdue ? "late" : "task",
        title: s.title, who: a.client, aid: a.id, hours: s.est }); });
  });
  const colour = k => k === "meeting" ? "var(--blue)" : k === "late" ? "var(--bad)"
    : k === "done" ? "var(--green)" : k === "locked" ? "var(--line-2)" : "var(--muted)";

  return `<div class="rowflex"><div><h1>Calendar</h1>
    <p class="lede">The working week, with every meeting that has a date and every task due. Weekends are not shown.</p></div>
    <div style="display:flex;gap:9px;align-items:center;flex-wrap:wrap">
      ${isAdmin() ? `<label class="f">Showing<select id="cDashPerson">${personOpts(who)}</select></label>` : ""}
      <button class="btn" data-act="calWk" data-d="-7">← Previous</button>
      <button class="btn" data-act="calWk" data-d="7">Next →</button>
      <button class="btn" data-act="calThis">This week</button></div></div>

  <div class="grid" style="grid-template-columns:repeat(5,minmax(0,1fr));gap:12px;margin-top:8px">
    ${days.map(d => {
      const items = (cell[d] || []).sort((a, b) => (a.time || "zz").localeCompare(b.time || "zz"));
      const load = items.reduce((n, x) => n + (+x.hours || 0), 0);
      return `<div class="card flush" style="${d === M.today() ? "outline:2px solid var(--blue)" : ""}">
        <div class="phase-head"><span>${esc(M.fdl(d))}</span>
          ${load ? pill(load > 8 ? "bad" : "ok", M.h(load) + " h") : ""}</div>
        <div style="padding:10px 12px;min-height:120px;display:flex;flex-direction:column;gap:8px">
          ${items.map(x => `<div style="border-left:3px solid ${colour(x.kind)};padding:5px 0 5px 9px">
            <div style="font-size:12.5px;font-weight:600">${x.kind === "meeting" ? esc(x.time) + " " : ""}${esc(x.title)}</div>
            <div style="font-size:11.5px;color:var(--faint)">${esc(x.who)}${x.hours ? " · " + M.h(x.hours) + " h" : ""}</div>
            ${x.local ? `<div style="font-size:11px;color:var(--faint)">client ${esc(x.local)}</div>` : ""}
          </div>`).join("") || `<span class="muted" style="font-size:12.5px">Nothing scheduled</span>`}
        </div></div>`;
    }).join("")}
  </div>
  <div class="legend" style="margin-top:12px">
    <em><i class="dot" style="background:var(--blue)"></i>meeting</em>
    <em><i class="dot" style="background:var(--muted)"></i>task due</em>
    <em><i class="dot" style="background:var(--bad)"></i>overdue</em>
    <em><i class="dot" style="background:var(--green)"></i>done</em>
    <em><i class="dot" style="background:var(--line-2)"></i>locked</em></div>`;
}

/* ===================== assignment page ===================== */
const canEditAsg = a => isAdmin() || a.person === myName() || (a.support || []).includes(myName());

function vAssignment(id) {
  const a = engs()[id], cat = CAT(), now = M.today();
  if (!a) return `<div class="crumb"><a data-act="goDash">My Dashboard</a> › not found</div>
    <div class="card">That assignment no longer exists.</div>`;
  const ed = canEditAsg(a), dis = ed ? "" : " disabled";
  const phases = M.catPhases(a, cat, now), pr = M.catProgress(a, cat, now);
  const st = M.assignmentStatus(a, ents());
  const tens = a.tenants || [], meets = (a.meetings || []).slice().sort((x, y) =>
    String(x.meet_date || "zz").localeCompare(String(y.meet_date || "zz")));
  const granted = tens.some(t => t.granted);
  const addons = (CAT().packages || []).filter(p => p.is_addon);

  const mtRow = m => {
    const k = m.meet_date ? M.kickoffTimes(m.meet_date, a.tz, m.meet_time_ist) : null;
    return `<tr>
      <td><input data-mr="${m.id}" data-f="name" value="${esc(m.name)}" style="width:100%;min-width:190px"${dis}></td>
      <td><input type="date" data-mr="${m.id}" data-f="meet_date" value="${esc(m.meet_date || "")}"${dis}></td>
      <td><input data-mr="${m.id}" data-f="meet_time_ist" value="${esc(m.meet_time_ist)}" style="width:76px"${dis}></td>
      <td class="muted" style="font-size:12px;white-space:normal;min-width:150px">${k
        ? esc(k.local) + " " + esc(k.tz) + (k.localDay ? " (" + esc(k.localDay) + ")" : "")
        : `<span class="pill warn">not scheduled</span>`}</td>
      <td class="n"><input class="n" data-mr="${m.id}" data-f="hours" value="${esc(m.hours)}" style="width:56px;text-align:right"${dis}></td>
      <td>${m.meet_date ? `<button class="btn sm" data-act="mtIcs" data-id="${esc(a.id)}" data-mid="${m.id}">.ics</button>` : ""}
          ${hasTemplate(m.email_template || "kickoff") ? `<button class="btn sm" data-act="mtMail" data-id="${esc(a.id)}" data-mid="${m.id}">Copy email</button>` : `<span class="ro">email pending</span>`}
          ${ed ? `<button class="btn sm" data-act="mtDrop" data-mid="${m.id}">✕</button>` : ""}</td></tr>`;
  };

  const tnRow = t => `<tr>
    <td><select data-tn="${t.id}" data-f="kind"${dis}>${["Dev", "Test", "Prod"].map(k =>
      `<option${t.kind === k ? " selected" : ""}>${k}</option>`).join("")}</select></td>
    <td><input data-tn="${t.id}" data-f="name" value="${esc(t.name)}" placeholder="tenant name" style="width:100%;min-width:150px"${dis}></td>
    <td><select data-tn="${t.id}" data-f="validation"${dis}>${["Non-validated", "Validated"].map(v =>
      `<option${t.validation === v ? " selected" : ""}>${v}</option>`).join("")}</select></td>
    <td><select data-tn="${t.id}" data-f="granted"${dis}>
      <option value="false"${t.granted ? "" : " selected"}>Not granted</option>
      <option value="true"${t.granted ? " selected" : ""}>Granted</option></select></td>
    <td><input data-tn="${t.id}" data-f="link" value="${esc(t.link || "")}" placeholder="assignment link" style="width:100%;min-width:160px"${dis}></td>
    <td><input type="file" accept="image/*" data-shot="${t.id}" style="width:150px"${dis}>
      ${t.screenshot ? pill("ok", "attached") : `<span class="muted" style="font-size:11.5px">no screenshot</span>`}</td>
    <td>${ed ? `<button class="btn sm" data-act="tnDrop" data-tid="${t.id}">✕</button>` : ""}</td></tr>`;

  return `<div class="crumb"><a data-act="goDash">My Dashboard</a> › ${esc(a.client)}</div>
  <div class="rowflex">
    <div><h1>${esc(a.client)}</h1>
      <p class="muted" style="margin:0">${esc(pkgName(a.packageId))} &nbsp;·&nbsp; ${esc(a.id)}
        ${a.weeklyTmi ? pill("info", "weekly TMI") : ""}</p></div>
    <div style="display:flex;gap:9px">
      ${ed ? `<button class="btn" data-act="editAsg" data-id="${esc(a.id)}">Edit</button>` : `<span class="ro">view only</span>`}
      <button class="btn pri" data-act="goAlloc">Log hours</button></div></div>

  <div class="grid g4" style="margin-top:18px">
    ${showZifo() ? `<div class="card stat accent"><b>${M.h(a.zifoH) || 0} h</b><span>Zifo planned — drives BLL and Salesforce</span></div>` : ""}
    <div class="card stat${showZifo() ? "" : " accent"}"><b>${M.h(a.benchlingH) || 0} h</b><span>Benchling — the planned commitment</span></div>
    <div class="card stat ${st.pct > 100 ? "bad" : st.pct >= 90 ? "warn" : "good"}"><b>${M.h(st.logged) || 0} h</b>
      <span>logged · ${st.pct}% of Zifo hours</span></div>
    <div class="card stat"><b>${pr.done} / ${pr.total}</b><span>steps done${pr.overdue ? ` · ${pr.overdue} overdue` : ""}</span></div>
  </div>

  <div class="grid g3" style="margin-top:14px">
    <div class="card"><h3>Assignment</h3><dl class="kv">
      <dt>Window</dt><dd>${esc(M.fd(a.aStart))} → ${esc(a.aEnd ? M.fd(a.aEnd) : "—")}</dd>
      <dt>Kickoff</dt><dd>${a.kickoff ? esc(M.fdl(a.kickoff)) : pill("warn", "not set")}</dd>
      <dt>Go-live</dt><dd>${a.goLive ? esc(M.fdl(a.goLive)) : pill("warn", "not set")}</dd>
      <dt>Owner</dt><dd>${esc(a.person || "—")}</dd>
      <dt>Support</dt><dd>${(a.support || []).length ? esc((a.support || []).join(", ")) : "—"}</dd></dl></div>
    <div class="card"><h3>Project</h3><dl class="kv">
      <dt>Window</dt><dd>${esc(a.pStart ? M.fd(a.pStart) : "—")} → ${esc(a.pEnd ? M.fd(a.pEnd) : "—")}</dd>
      <dt>Weekly TMI</dt><dd>${a.weeklyTmi ? `${M.h(a.weeklyH) || 0} h — holds the whole week` : "No"}</dd>
      <dt>Salesforce</dt><dd>${a.sfLink ? `<a href="${esc(a.sfLink)}" target="_blank" rel="noopener">Open assignment</a>` : "—"}</dd>
      <dt>Status</dt><dd>${pill(st.pct > 100 ? "bad" : st.pct >= 90 ? "warn" : "ok", st.state)}</dd></dl></div>
    <div class="card"><h3>Account</h3><div class="acct">
      <div class="logo">${esc((a.client || "?").slice(0, 2).toUpperCase())}</div>
      <dl class="kv" style="margin:0">
        <dt>Owner</dt><dd>${esc(a.accountOwner || "—")}</dd>
        <dt>Timezone</dt><dd>${esc(a.tz || "—")}</dd>
        <dt>Links</dt><dd>${a.website ? `<a href="${esc(a.website)}" target="_blank" rel="noopener">Website</a>` : ""}${a.website && a.linkedin ? " · " : ""}${a.linkedin ? `<a href="${esc(a.linkedin)}" target="_blank" rel="noopener">LinkedIn</a>` : ""}${!a.website && !a.linkedin ? "—" : ""}</dd></dl></div></div>
  </div>

  <h2>Meetings</h2>
  <p class="muted" style="margin-top:-4px">Every meeting needs a date and time. Times are entered in IST and shown in the client's timezone.</p>
  <div class="scroll"><table><thead><tr><th>Meeting</th><th>Date</th><th>IST</th><th>Client time</th><th class="n">Hours</th><th></th></tr></thead>
    <tbody>${meets.map(mtRow).join("") || `<tr><td colspan="6" class="muted">No meetings yet.</td></tr>`}</tbody></table></div>
  ${ed ? `<p style="margin:12px 0 0"><button class="btn" data-act="mtAddRow" data-id="${esc(a.id)}">+ Add meeting</button>
    <button class="btn" data-act="mtFromPkg" data-id="${esc(a.id)}">Add the ones this package expects</button></p>` : ""}

  <h2>Tenants ${granted ? pill("ok", "access granted") : pill("warn", "no access yet")}</h2>
  <div class="scroll"><table><thead><tr><th>Type</th><th>Name</th><th>Validation</th><th>Access</th><th>Assignment link</th><th>Screenshot</th><th></th></tr></thead>
    <tbody>${tens.map(tnRow).join("") || `<tr><td colspan="7" class="muted">No tenants yet.</td></tr>`}</tbody></table></div>
  ${ed ? `<p style="margin:12px 0 0"><button class="btn" data-act="tnAdd" data-id="${esc(a.id)}">+ Add tenant</button>
    <button class="btn" data-act="mail" data-id="${esc(a.id)}" data-tpl="accessRequest">Copy access request</button></p>` : ""}
  ${granted ? "" : `<p class="note">${pr.locked} step${pr.locked === 1 ? "" : "s"} stay locked until a tenant is marked granted.</p>`}

  <h2>Tasks added to this assignment</h2>
  <p class="muted" style="margin-top:-4px">Anything the package did not include. These appear in Allocation under this
    client, greyed out until someone logs hours against them.</p>
  <div class="scroll"><table><thead><tr><th>Task</th><th>Phase</th><th class="n">Hours</th>
    <th>Due</th><th>Billable</th><th>In Allocation</th><th></th></tr></thead><tbody>
    ${(a.extraTasks || []).map(x => `<tr>
      <td><input data-xt="${x.id}" data-f="name" value="${esc(x.name)}" style="width:100%;min-width:200px"${dis}></td>
      <td><input data-xt="${x.id}" data-f="phase_name" value="${esc(x.phase_name || "")}" style="width:100%;min-width:140px"${dis}></td>
      <td class="n"><input class="n" data-xt="${x.id}" data-f="hours" value="${esc(x.hours)}" style="width:58px;text-align:right"${dis}></td>
      <td><input type="date" data-xt="${x.id}" data-f="due_date" value="${esc(x.due_date || "")}"${dis}></td>
      <td><select data-xt="${x.id}" data-f="billable"${dis}>
        <option value="true"${x.billable ? " selected" : ""}>Yes</option>
        <option value="false"${x.billable ? "" : " selected"}>No</option></select></td>
      <td><select data-xt="${x.id}" data-f="in_allocation"${dis}>
        <option value="true"${x.in_allocation ? " selected" : ""}>Yes</option>
        <option value="false"${x.in_allocation ? "" : " selected"}>No</option></select></td>
      <td>${ed ? `<button class="btn sm" data-act="xtDrop" data-xid="${x.id}">✕</button>` : ""}</td></tr>`).join("")
      || `<tr><td colspan="7" class="muted">Nothing added yet. The checklist below came from the package.</td></tr>`}
  </tbody></table></div>
  ${ed ? `<p style="margin:12px 0 0"><button class="btn" data-act="xtAdd" data-id="${esc(a.id)}">+ Add a task</button></p>` : ""}

  ${addons.length && ed ? `<h2>Add-ons</h2>
  <div class="card"><div style="display:flex;gap:9px;flex-wrap:wrap;align-items:center">
    ${addons.map(x => (a.addons || []).includes(x.id)
      ? `<span class="pill ok">${esc(x.name)} <button class="linkbtn" data-act="adDrop" data-id="${esc(a.id)}" data-add="${esc(x.id)}">remove</button></span>`
      : `<button class="btn sm" data-act="adAdd" data-id="${esc(a.id)}" data-add="${esc(x.id)}">+ ${esc(x.name)}</button>`).join("")}
  </div><p class="note">An add-on appends its phases and tasks to this assignment's schedule.</p></div>` : ""}

  ${phases.map((p, i) => `<h2>Phase ${i + 1} · ${esc(p.name)}${p.pkg !== a.packageId ? ` <span class="badge-soon">${esc(p.pkg)}</span>` : ""}</h2>
  <div class="card flush">
    <div class="phase-head"><span>${p.allLocked ? "Gated — unlocks when a tenant is granted" : esc(p.name)}</span>
      ${p.allLocked ? pill("info", "Locked") : pill(p.done === p.total ? "ok" : "warn", `${p.done} of ${p.total} done`)}</div>
    ${p.items.map(s => `<div class="step${s.done ? " done" : ""}${s.locked ? " locked" : ""}">
      <button class="tick" data-tick="${esc(s.id)}" data-id="${esc(a.id)}"${s.locked || !ed ? " disabled" : ""}
        aria-label="${s.done ? "Mark not done" : "Mark done"}: ${esc(s.title)}">✓</button>
      <div><div class="title">${esc(s.title)}</div>
        <div class="sub">${esc(M.fdl(s.due))}${s.est ? " · " + M.h(s.est) + " h" : ""}${s.overdue ? ' · <span style="color:var(--bad)">overdue</span>' : ""}</div></div>
      <div style="display:flex;gap:6px;align-items:center">
        ${s.email && hasTemplate(s.email) ? `<button class="btn sm" data-act="mail" data-id="${esc(a.id)}" data-tpl="${esc(s.email)}">Copy email</button>`
          : s.email ? `<span class="ro" title="No template written for this step yet">email pending</span>` : ""}
        ${s.locked ? `<span class="ro">gated</span>` : ""}</div></div>`).join("")}
  </div>`).join("") || `<div class="card" style="margin-top:14px">No package chosen, so there is no checklist. Edit the assignment and pick one.</div>`}`;
}

/* ===================== new / edit assignment ===================== */
function vNew(edit) {
  const a = edit || {}, cat = CAT();
  const kind = U.newKind || a.kind || "BFS";
  const base = pkgsFor(kind);
  const tzs = ["Asia/Kolkata", "Europe/London", "America/New_York", "America/Chicago",
               "America/Denver", "America/Los_Angeles", "Europe/Zurich", "Australia/Sydney", "Asia/Singapore"];
  const sel = a.packageId || (base[0] || {}).id || "";
  const p = base.find(x => x.id === sel) || {};
  return `<div class="crumb"><a data-act="goDash">My Dashboard</a> › ${edit ? "Edit assignment" : "New assignment"}</div>
  <h1>${edit ? "Edit assignment" : "New assignment"}</h1>
  <p class="lede">From the Salesforce assignment. The service package fills in the hours and builds the checklist, so pick it first.</p>
  <form id="asgForm">
  <input type="hidden" id="fId" value="${esc(a.id || "")}">

  <fieldset><legend>What kind of assignment</legend>
    <div class="controls" style="margin:0">
      ${KINDS.map(k => `<button class="btn${kind === k ? " pri" : ""}" type="button" data-nkind="${k}">${k}</button>`).join("")}
      <span class="muted" style="align-self:center;margin-left:8px">${base.length} package${base.length === 1 ? "" : "s"} for ${esc(kind)}</span>
    </div>
    <p class="note">BFS and BES are client work. Internal covers everything that is not billed to a client.</p>
  </fieldset>

  <fieldset><legend>Service package</legend><div class="fgrid">
    <label class="f wide">Package <span class="req">required</span><select id="fPkg" required>${base.map(x =>
      `<option value="${esc(x.id)}"${x.id === sel ? " selected" : ""}>${esc(x.name)} — ${M.h(x.benchling_hours)} h Benchling / ${M.h(x.zifo_hours)} h Zifo · ${x.weeks} weeks</option>`).join("")
      || `<option value="">No ${esc(kind)} packages yet — an administrator must create one first</option>`}</select></label>
    <label class="f">Benchling hours<input class="n" id="fBench" value="${esc(M.h(a.benchlingH ?? p.benchling_hours) || "")}"></label>
    ${showZifo() ? `<label class="f">Zifo hours<input class="n" id="fZifo" value="${esc(M.h(a.zifoH ?? p.zifo_hours) || "")}"></label>`
      : `<input type="hidden" id="fZifo" value="${esc(M.h(a.zifoH ?? p.zifo_hours) || 0)}">`}
    <label class="f">Weekly TMI<select id="fTmi">
      <option value="no"${a.weeklyTmi ? "" : " selected"}>No</option>
      <option value="yes"${a.weeklyTmi ? " selected" : ""}>Yes — holds the whole week</option></select></label>
    <label class="f">Weekly TMI hours<input class="n" id="fWeekly" value="${esc(a.weeklyH ?? "")}"></label>
  </div>
  <p class="note">Add-ons are attached after the assignment is created, on its own page.</p></fieldset>

  <fieldset><legend>Assignment</legend><div class="fgrid">
    <label class="f">Start date<input type="date" id="fAStart" value="${esc(a.aStart || M.today())}" required></label>
    <label class="f">End date<input type="date" id="fAEnd" value="${esc(a.aEnd || "")}"></label>
    <label class="f">Owner<select id="fPerson">${personOpts(a.person || myName() || (cfg().team || [])[0])}</select></label>
    <label class="f">Kickoff date<input type="date" id="fKickoff" value="${esc(a.kickoff || "")}"${needsMilestones(kind) ? " required" : ""}></label>
    <label class="f">Go-live date<input type="date" id="fGoLive" value="${esc(a.goLive || "")}"${needsMilestones(kind) ? " required" : ""}></label>
    ${needsMilestones(kind) ? "" : `<p class="note wide">Kickoff and go-live are optional for ${esc(kind)} assignments.</p>`}
    <label class="f wide">Support — others who may log hours
      <select id="fSupport" multiple size="3">${(cfg().team || []).map(t =>
        `<option${(a.support || []).includes(t) ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
    <label class="f wide">Salesforce assignment link<input id="fSf" value="${esc(a.sfLink || "")}" placeholder="https://…"></label>
  </div></fieldset>

  <fieldset><legend>Project</legend><div class="fgrid">
    <label class="f">Start date<input type="date" id="fPStart" value="${esc(a.pStart || "")}"></label>
    <label class="f">End date<input type="date" id="fPEnd" value="${esc(a.pEnd || "")}"></label>
    <label class="f wide">Project name<input id="fProject" value="${esc(a.project || "")}" placeholder="Client — implementation"></label>
  </div></fieldset>

  <fieldset><legend>Account</legend><div class="fgrid">
    <label class="f">Client name<input id="fClient" value="${esc(a.client || "")}" required></label>
    <label class="f">Account owner<input id="fOwner" value="${esc(a.accountOwner || "")}"></label>
    <label class="f">Timezone (billing address)<select id="fTz">${tzs.map(t =>
      `<option${(a.tz || "America/Chicago") === t ? " selected" : ""}>${t}</option>`).join("")}</select></label>
    <label class="f">Website<input id="fWeb" value="${esc(a.website || "")}" placeholder="https://…"></label>
    <label class="f">LinkedIn<input id="fLi" value="${esc(a.linkedin || "")}" placeholder="https://linkedin.com/company/…"></label>
  </div></fieldset>

  <div class="card" style="background:var(--lime-100);border-color:var(--lime);margin-bottom:18px">
    <b>What happens when you save</b>
    <p class="muted" style="margin:5px 0 0;font-size:13px">The package's phases and tasks are laid out from your dates,
      every meeting it expects is added for you to schedule, and a Prod tenant is created.
      Gated tasks stay locked until a tenant is marked granted.</p></div>

  <div style="display:flex;gap:10px;flex-wrap:wrap">
    <button class="btn pri" type="submit">${edit ? "Save changes" : "Create assignment"}</button>
    <button class="btn" type="button" data-act="goDash">Cancel</button>
    ${edit ? `<button class="btn" type="button" data-act="delAsg" data-id="${esc(a.id)}" style="margin-left:auto;color:var(--bad)">Delete</button>` : ""}
  </div></form>`;
}

/* ===================== 2 · Team Metrics ===================== */
function vTeam() {
  const an = M.analyse(C.db(), U.from, U.to, U.person);
  const bill = an.bill, internal = an.internal, tot = bill + internal || 1;
  return `<h1>Team Metrics</h1>
  <p class="lede">Project effort against internal effort for the whole team, with the 8-hour daily check. Everything is calculated from Allocation entries.</p>
  ${rangeControls()}
  <div class="grid g4">
    <div class="card stat"><b>${M.h(an.act) || 0} h</b><span>actual of ${M.h(an.est) || 0} h estimated</span></div>
    <div class="card stat accent"><b>${an.cap ? Math.round(an.est / an.cap * 100) : 0}%</b><span>of capacity planned (${an.cap} h)</span></div>
    <div class="card stat good"><b>${an.billPct}%</b><span>billable (${M.h(bill) || 0} h)</span></div>
    <div class="card stat"><b>${an.per.reduce((s, p) => s + p.ok, 0)} / ${an.per.length * an.days.length}</b><span>person-days meeting 8 h</span></div>
  </div>
  <h2>Project effort against internal</h2>
  <div class="card bars">
    <div class="row"><span>Client project</span><div class="track"><i style="width:${bill / tot * 100}%;opacity:1;background:var(--green)"></i></div>
      <span class="num" style="text-align:right">${M.h(bill) || 0} h · ${Math.round(bill / tot * 100)}%</span></div>
    <div class="row"><span>Internal</span><div class="track"><i style="width:${internal / tot * 100}%;opacity:1;background:var(--blue)"></i></div>
      <span class="num" style="text-align:right">${M.h(internal) || 0} h · ${Math.round(internal / tot * 100)}%</span></div>
  </div>
  <h2>By person</h2>
  <div class="scroll"><table><thead><tr><th>Person</th><th class="n">Estimated</th><th class="n">Actual</th><th class="n">Variance</th><th class="n">Billable</th><th class="n">Billable %</th><th class="n">Days at 8 h</th></tr></thead><tbody>
    ${an.per.map(p => { const v = p.act - p.est; return `<tr><td style="font-weight:600">${esc(p.person)}</td>
      <td class="n num">${M.h(p.est) || 0}</td><td class="n num">${M.h(p.act) || 0}</td>
      <td class="n num" style="color:${v > 0 ? "var(--ok)" : v < -2 ? "var(--bad)" : v < 0 ? "var(--warn)" : "inherit"}">${v > 0 ? "+" : ""}${M.h(v) || 0}</td>
      <td class="n num">${M.h(p.bill) || 0}</td><td class="n num">${p.act ? Math.round(p.bill / p.act * 100) : 0}%</td>
      <td class="n num">${p.ok} / ${an.days.length}</td></tr>`; }).join("") || `<tr><td colspan="7" class="muted">No team members set up yet.</td></tr>`}
    <tr class="tot"><td>Team</td><td class="n num">${M.h(an.est) || 0}</td><td class="n num">${M.h(an.act) || 0}</td>
      <td class="n num">${M.h(an.act - an.est) || 0}</td><td class="n num">${M.h(bill) || 0}</td><td class="n num">${an.billPct}%</td>
      <td class="n num">${an.per.reduce((s, p) => s + p.ok, 0)} / ${an.per.length * an.days.length}</td></tr>
  </tbody></table></div>
  <h2>Needs attention</h2>
  <div class="card">${an.issues.length ? `<ul style="margin:0;padding-left:20px;font-size:13px">
    ${an.issues.slice(0, 40).map(i => `<li style="margin:5px 0">${pill(i.kind, i.kind === "bad" ? "8 h" : "check")} ${esc(i.text)}</li>`).join("")}
    </ul>${an.issues.length > 40 ? `<p class="note">…and ${an.issues.length - 40} more.</p>` : ""}`
    : `<span class="muted">Nothing to fix — every day adds up.</span>`}</div>`;
}

/* ===================== 3 · Allocation ===================== */
const hiddenFor = (person, d) => ((C.db() || {}).hidden || {})[person + "|" + d] || [];

/* Rows for one person on one day.  Only three things appear:
   what is already logged, what the packages put on that exact date, and
   anything the person added. Nothing else — the lists live in the pickers. */
function allocLines(person, d) {
  const cat = CAT(), out = [], seen = new Set();
  const push = o => { const k = o.aid + "|" + o.sid; if (!seen.has(k)) { seen.add(k); out.push(o); } };

  // 1 · already logged today
  M.rows(ents(), { person, from: d, to: d }).forEach(e => {
    const a = engs()[e.aid] || {};
    push({ aid: e.aid, client: a.client || e.aid, sid: e.stepId, task: e.task || "",
      allocTask: e.allocTask || allocFor(e.task || "", kindOf(a)), est: 0,
      kind: kindOf(a), logged: true });
  });

  // 2 · package tasks that fall on this exact day
  allEngs(person).forEach(a => {
    const kind = kindOf(a);
    M.catSteps(a, cat, d).filter(s => s.inAllocation && s.due === d && !s.done).forEach(s =>
      push({ aid: a.id, client: a.client, sid: s.id, task: s.title,
        allocTask: allocFor(s.title, kind), est: s.est, kind, due: true }));
    (a.extraTasks || []).filter(x => x.in_allocation !== false && x.due_date === d).forEach(x =>
      push({ aid: a.id, client: a.client, sid: "ex-" + x.id, task: x.name,
        allocTask: allocFor(x.name, kind), est: +x.hours || 0, kind, due: true, added: true }));
  });

  const hid = hiddenFor(person, d);
  return out.filter(x => !hid.includes(x.aid + "|" + x.sid));
}

/* What the previous working day looked like, offered as a starting point. */
function prevDayLines(person, d) {
  let p = M.addDays(d, -1), guard = 0;
  while (M.isWeekend && M.isWeekend(p) && guard++ < 7) p = M.addDays(p, -1);
  const rows = M.rows(ents(), { person, from: p, to: p });
  return { day: p, rows };
}

function vAlloc() {
  if (!isAdmin() && !myName()) return `<h1>Allocation</h1><div class="card">Your account is not linked to a team name yet. Ask an administrator to link it in Users.</div>`;
  const all = isAdmin() && U.person === "__all";
  const people = all ? (cfg().team || []) : [isAdmin() ? (U.person === "__all" ? (cfg().team || [])[0] : U.person) : myName()];
  const days = M.workdays(U.from, U.to).slice(0, 14);

  const assignOpts = (person, cur) => allEngs(person).map(a =>
    `<option value="${esc(a.id)}"${a.id === cur ? " selected" : ""}>${esc(a.client)}</option>`).join("");

  const dayFor = (d, person) => {
    const ed = canEdit(person), dis = ed ? "" : " disabled";
    const lines = allocLines(person, d);
    const r = M.rows(ents(), { person, from: d, to: d });
    const est = M.sum(r, "est"), act = M.sum(r, "act");
    const prev = prevDayLines(person, d);
    const carried = prev.rows.filter(x => !lines.some(L => L.aid === x.aid && L.sid === x.stepId));

    const rowFor = L => {
      const key = M.entryKey(d, person, L.aid, L.sid);
      const e = ents()[key] || {};
      const at = `data-e="${esc(key)}" data-d="${d}" data-p="${esc(person)}" data-aid="${esc(L.aid)}" data-sid="${esc(L.sid)}"`;
      const allocNow = e.allocTask || L.allocTask || "";
      const names = taskNames(L.kind);
      const allocNames = taskNames(L.kind === "Internal" ? "Internal" : L.kind);
      return `<tr>
        <td>${esc(L.client)}</td>
        <td><select ${at} data-f="allocTask" style="width:100%;min-width:150px"${dis}>
          ${allocNames.map(n => `<option${n === allocNow ? " selected" : ""}>${esc(n)}</option>`).join("")}
          ${allocNames.includes(allocNow) || !allocNow ? "" : `<option selected>${esc(allocNow)}</option>`}
        </select></td>
        <td><select ${at} data-f="task" data-base="${esc(L.task)}" style="width:100%;min-width:200px"${dis}>
          ${names.map(n => `<option${n === (e.task || L.task) ? " selected" : ""}>${esc(n)}</option>`).join("")}
          ${names.includes(e.task || L.task) ? "" : `<option selected>${esc(e.task || L.task)}</option>`}
        </select>${L.due ? `<span class="duetag">due today</span>` : ""}${L.added ? `<span class="addedtag">added</span>` : ""}</td>
        <td class="n"><input class="n" inputmode="decimal" ${at} data-f="est" value="${M.h(e.est)}" style="width:66px;text-align:right"${dis}${!e.est && L.est ? ` placeholder="${M.h(L.est)}"` : ""}></td>
        <td class="n"><input class="n" inputmode="decimal" ${at} data-f="act" value="${M.h(e.act)}" style="width:66px;text-align:right"${dis}></td>
        <td><input ${at} data-f="comment" value="${esc(e.comment || "")}" style="width:100%;min-width:170px"${dis}></td>
        <td>${ed ? `<button class="btn sm" data-act="rowHide" data-d="${d}" data-p="${esc(person)}" data-row="${esc(L.aid + "|" + L.sid)}" title="Remove this row">✕</button>` : ""}</td></tr>`;
    };

    return `<div class="card flush" style="margin-bottom:16px;border-left:6px solid var(--green-100)">
      <div class="phase-head" style="background:var(--green-100)">
        <h3>${esc(person)} · ${esc(M.fdl(d))}</h3>
        <span>Estimated <span class="pill ${Math.abs(est - 8) < .01 ? "ok" : "bad"}" data-tot="${d}|${esc(person)}|est">${M.h(est) || 0} h</span>
          &nbsp;Actual <span class="pill warn" data-tot="${d}|${esc(person)}|act">${M.h(act) || 0} h</span>
          ${ed ? `<button class="btn sm" data-act="copyEA" data-d="${d}" data-p="${esc(person)}" style="margin-left:8px">Actual = Estimate</button>` : ""}</span></div>

      <div class="scroll" style="border:0;border-radius:0"><table class="alloc"><thead><tr>
        <th style="min-width:130px">Assignment</th><th style="min-width:150px">Allocation task</th>
        <th style="min-width:210px">Task</th><th class="n">Estimated</th><th class="n">Actual</th>
        <th style="min-width:170px">Comments</th><th></th></tr></thead>
        <tbody>${lines.map(rowFor).join("") ||
          `<tr><td colspan="7" class="muted">Nothing on this day yet. Add a row below, or bring yesterday's across.</td></tr>`}
      </tbody></table></div>

      ${ed ? `<div style="padding:11px 14px;border-top:1px solid var(--line);display:flex;gap:16px;flex-wrap:wrap;align-items:flex-end">
        <label class="f" style="margin:0">Assignment<select data-add="asg" data-d="${d}" data-p="${esc(person)}" style="min-width:150px">${assignOpts(person)}</select></label>
        <label class="f" style="margin:0">Allocation task<select data-add="alloc" data-d="${d}" data-p="${esc(person)}" style="min-width:160px">
          ${[...new Set(["BFS", "BES", "Internal"].flatMap(taskNames))].map(n => `<option>${esc(n)}</option>`).join("")}</select></label>
        <label class="f" style="margin:0">Task<select data-add="task" data-d="${d}" data-p="${esc(person)}" style="min-width:200px">
          ${allEngs(person).flatMap(a => (a.extraTasks || []).filter(x => x.in_allocation !== false))
            .map(x => `<option>${esc(x.name)}</option>`).join("")}
          ${[...new Set(["BFS", "BES", "Internal"].flatMap(taskNames))].map(n => `<option>${esc(n)}</option>`).join("")}</select></label>
        <button class="btn pri" data-act="addRow" data-d="${d}" data-p="${esc(person)}">+ Add row</button>
        ${carried.length ? `<button class="btn" data-act="carryOver" data-d="${d}" data-p="${esc(person)}">
          Bring ${carried.length} row${carried.length === 1 ? "" : "s"} from ${esc(M.fd(prev.day))}</button>` : ""}
        ${hiddenFor(person, d).length ? `<button class="btn sm" data-act="rowShowAll" data-d="${d}" data-p="${esc(person)}">Restore ${hiddenFor(person, d).length} removed</button>` : ""}
      </div>` : ""}
    </div>`;
  };

  const body = all
    ? days.map(d => `<h2>${esc(M.fdl(d))}</h2>` + people.map(p => dayFor(d, p)).join("")).join("")
    : days.map(d => dayFor(d, people[0])).join("");

  return `<h1>Allocation</h1>
  <p class="lede">${isAdmin() ? "Pick a person, or the whole team to see a day at a time." : `Your allocation, ${esc(myName())}.`}
    Rows come from your assignments. Rename a task, or remove it for that day — nothing is deleted.</p>
  ${rangeControls()}
  ${days.length ? body : `<div class="card">No working days in that range.</div>`}`;
}

/* ===================== 4 · BLL Tracker ===================== */
const bllWeeks = () => { const c = cfg();
  return Array.from({ length: +c.bllWeeks || 34 }, (_, i) => M.addDays(M.monday(c.bllStart || M.today()), 7 * i)); };

/* One block per person: their assignments down, weeks across. */
function bllFor(person, billableOnly) {
  const W = bllWeeks(), cell = {};
  M.rows(ents(), { person }).forEach(e => {
    if (billableOnly && !M.isBillable(e, engs())) return;
    const k = e.aid + "|" + M.monday(e.date);
    cell[k] = (cell[k] || 0) + (+e.act || 0);
  });
  const ids = [...new Set(Object.keys(cell).map(k => k.split("|")[0]))];
  const list = ids.map(id => engs()[id]).filter(Boolean)
    .concat(clientEngs(person).filter(a => !ids.includes(a.id)))
    .filter((v, i, arr) => arr.indexOf(v) === i);
  return { W, cell, list };
}

function vBll() {
  const people = isAdmin() ? (U.person === "__all" ? (cfg().team || []) : [U.person]) : [myName()];
  const bill = U.bllMode === "billable";
  const cw = M.monday(M.today());

  const block = person => {
    const { W, cell, list } = bllFor(person, bill);
    const colT = W.map(w => list.reduce((n, a) => n + (cell[a.id + "|" + w] || 0), 0));
    const grand = colT.reduce((x, y) => x + y, 0);
    return `<h2>${esc(person)} <span class="muted" style="font-weight:400;font-size:14px">· ${M.h(grand) || 0} h ${bill ? "billable" : "logged"}</span></h2>
    <div class="scroll" style="margin-bottom:18px"><table><thead><tr>
      <th style="min-width:160px">Assignment</th><th>Package</th><th class="n">Planned</th>
      ${W.map(w => `<th class="n"${w === cw ? ' style="outline:2px solid var(--blue);outline-offset:-2px"' : ""}>${M.fd(w)}</th>`).join("")}
      <th class="n">Total</th><th class="n">Remaining</th><th>Status</th></tr></thead><tbody>
      ${list.map(a => { const v = W.map(w => cell[a.id + "|" + w] || 0);
        const tot = v.reduce((x, y) => x + y, 0);
        const planned = +a.zifoH || +a.plannedH || 0;
        const pct = planned ? Math.round(tot / planned * 100) : 0;
        return `<tr><td>${esc(a.client || a.id)}</td><td class="muted">${esc(pkgName(a.packageId))}</td>
          <td class="n num">${M.h(planned) || ""}</td>
          ${v.map(x => `<td class="n num${x ? "" : " zero"}">${x ? M.h(x) : "·"}</td>`).join("")}
          <td class="n num"><b>${M.h(tot) || 0}</b></td>
          <td class="n num">${planned ? M.h(planned - tot) || 0 : ""}</td>
          <td>${planned ? pill(pct > 100 ? "bad" : pct >= 90 ? "warn" : "ok", pct + "%") : ""}</td></tr>`;
      }).join("") || `<tr><td colspan="${W.length + 6}" class="muted">No hours for ${esc(person)}.</td></tr>`}
      <tr class="tot"><td>Weekly total</td><td></td><td></td>
        ${colT.map(v => `<td class="n num">${M.h(v) || 0}</td>`).join("")}
        <td class="n num">${M.h(grand) || 0}</td><td></td><td></td></tr>
    </tbody></table></div>`;
  };

  return `<h1>BLL tracker</h1>
  <p class="lede">One block per person — their assignments and the hours behind them, week by week.
    Logged counts every hour; billable counts client assignments only.</p>
  <div class="controls">
    ${isAdmin() ? `<label class="f">Person<select id="cPerson">${personOpts(U.person, true)}</select></label>` : ""}
    <label class="f">Count<select id="cBllMode">
      <option value="logged"${bill ? "" : " selected"}>Logged (Prima)</option>
      <option value="billable"${bill ? " selected" : ""}>Billable (Salesforce)</option></select></label>
    <button class="btn pri" data-act="xlsxBll">Download — a sheet per person</button></div>
  ${people.filter(Boolean).map(block).join("") || `<div class="card">No team members set up yet.</div>`}`;
}

/* ===================== 5 · Salesforce ===================== */
const SF_HEAD = ["Resource", "pse__Resource__c", "Project", "pse__Assignment__c", "pse__Start_Date__c", "pse__End_Date__c",
  "pse__Sunday_Hours__c", "pse__Monday_Hours__c", "pse__Tuesday_Hours__c", "pse__Wednesday_Hours__c",
  "pse__Thursday_Hours__c", "pse__Friday_Hours__c", "pse__Saturday_Hours__c", "pse__Billable__c", "pse__Status__c", "Notes"];

function sfData(person, end) {
  const start = M.addDays(end, -6);
  const days = Array.from({ length: 7 }, (_, i) => M.addDays(start, i));
  const by = {}, notes = {};
  M.rows(ents(), { person, from: start, to: end }).forEach(e => {
    if (!M.isBillable(e, engs())) return;
    (by[e.aid] ??= Array(7).fill(0))[days.indexOf(e.date)] += +e.act || 0;
    if (e.comment) (notes[e.aid] ??= []).push(e.comment);
  });
  return { start, end, days, by, notes };
}
function sfRows(person, end) {
  const { start, by, notes } = sfData(person, end);
  return Object.entries(by).map(([aid, v]) => {
    const a = engs()[aid] || {};
    return [person, (cfg().resIds || {})[person] || "", a.client || aid, a.sfId || "", start, end,
      ...v.map(x => +x.toFixed(2)), "TRUE", "Saved", (notes[aid] || []).join("; ")];
  });
}
function vSf() {
  const people = isAdmin() ? (U.person === "__all" ? (cfg().team || []) : [U.person]) : [myName()];
  const block = person => {
    const { start, end, days, by, notes } = sfData(person, U.week);
    const ids = Object.keys(by);
    const col = days.map((_, i) => ids.reduce((n, k) => n + by[k][i], 0));
    return `<h2>${esc(person)} <span class="muted" style="font-weight:400;font-size:14px">· week ending ${esc(M.fd(end))}</span></h2>
    <div class="scroll" style="margin-bottom:18px"><table><thead><tr>
      <th style="min-width:170px">Project / Assignment</th><th>Assignment ID</th>
      ${days.map(d => `<th class="n">${M.fdl(d)}</th>`).join("")}<th class="n">Sum</th><th>Notes</th></tr></thead><tbody>
      ${ids.map(k => { const a = engs()[k] || {};
        return `<tr><td>${esc(a.client || k)}</td><td class="muted">${esc(a.sfId || "–")}</td>
          ${by[k].map(v => `<td class="n num${v ? "" : " zero"}">${v.toFixed(2)}</td>`).join("")}
          <td class="n num"><b>${M.h(by[k].reduce((x, y) => x + y, 0))}</b></td>
          <td class="muted" style="white-space:normal;min-width:190px">${esc((notes[k] || []).join("; "))}</td></tr>`;
      }).join("") || `<tr><td colspan="11" class="muted">No billable hours between ${M.fd(start)} and ${M.fd(end)}.</td></tr>`}
      ${ids.length ? `<tr class="tot"><td>Total</td><td></td>${col.map(v => `<td class="n num">${v.toFixed(2)}</td>`).join("")}
        <td class="n num">${col.reduce((x, y) => x + y, 0).toFixed(2)}</td><td></td></tr>` : ""}
    </tbody></table></div>`;
  };
  return `<h1>Salesforce time entry</h1>
  <p class="lede">The PSA Time Entry layout, one block per person. Week ends Saturday, billable assignments only.</p>
  <div class="controls">
    ${isAdmin() ? `<label class="f">Resource<select id="cPerson">${personOpts(U.person, true)}</select></label>` : ""}
    <label class="f">Week ending (Saturday)<input type="date" id="cWeek" value="${U.week}"></label>
    <button class="btn" data-act="sfWk" data-d="-7">←</button><button class="btn" data-act="sfWk" data-d="7">→</button>
    <button class="btn pri" data-act="sfCopy">Copy hours</button>
    <button class="btn" data-act="sfCsv">Timecard CSV</button>
    <button class="btn" data-act="xlsxSf">Download — a sheet per person</button></div>
  ${people.filter(Boolean).map(block).join("") || `<div class="card">No team members set up yet.</div>`}`;
}

/* ===================== 6 · Prima ===================== */
function primaRows(person, start) {
  const days = Array.from({ length: 7 }, (_, i) => M.addDays(start, i));
  const by = {};
  M.rows(ents(), { person, from: start, to: M.addDays(start, 6) }).forEach(e => {
    const k = e.person + "|" + e.aid + "|" + (e.task || "");
    (by[k] ??= { v: Array(7).fill(0) }).v[M.dow(e.date)] += +e.act || 0;
    by[k].billable = M.isBillable(e, engs());
  });
  return Object.entries(by).map(([k, o]) => {
    const [p, aid, task] = k.split("|");
    const a = engs()[aid] || {};
    return { person: p, client: a.client || aid, task, billable: o.billable, v: o.v,
             total: +o.v.reduce((x, y) => x + y, 0).toFixed(2) };
  }).filter(r => r.total > 0).sort((a, b) =>
    a.person.localeCompare(b.person) || Number(a.billable === b.billable ? 0 : a.billable ? -1 : 1) ||
    a.client.localeCompare(b.client));
}
function vPrima() {
  const start = M.monday(U.from);
  const days = Array.from({ length: 7 }, (_, i) => M.addDays(start, i));
  const R = primaRows(U.person === "__all" ? "__all" : U.person, start);
  const bil = R.filter(r => r.billable), non = R.filter(r => !r.billable);
  const sect = (title, rows2, kind) => `<h2>${title} <span class="muted" style="font-weight:400;font-size:14px">· ${M.h(rows2.reduce((n, r) => n + r.total, 0)) || 0} h</span></h2>
    <div class="scroll" style="margin-bottom:18px"><table><thead><tr>
      <th>Person</th><th>Assignment</th><th style="min-width:200px">Task</th>
      ${days.map(d => `<th class="n">${M.fdl(d)}</th>`).join("")}<th class="n">Total</th></tr></thead><tbody>
      ${rows2.map(r => `<tr><td>${esc(r.person)}</td><td>${esc(r.client)}</td><td>${esc(r.task || "—")}</td>
        ${r.v.map(x => `<td class="n num${x ? "" : " zero"}">${x ? M.h(x) : "·"}</td>`).join("")}
        <td class="n num"><b>${M.h(r.total)}</b></td></tr>`).join("")
        || `<tr><td colspan="${days.length + 4}" class="muted">Nothing ${kind} this week.</td></tr>`}
    </tbody></table></div>`;
  return `<h1>Prima log</h1>
  <p class="lede">Every actual hour for the week, split into billable and non-billable, with the task name against each row.</p>
  ${rangeControls()}
  ${sect("Billable", bil, "billable")}
  ${sect("Non-billable", non, "non-billable")}
  <p class="note">Prima classification codes can be added once you supply them.</p>`;
}

/* ===================== 7 · Reports ===================== */
const REPORTS = {
  analysis:  "Analysis pack (summary, people, 8-hour check, issues)",
  log:       "Allocation log (every entry)",
  person:    "Person summary",
  project:   "Assignment status & accrual",
  checklist: "Checklist status (every step, every assignment)",
  meetings:  "Meetings and their scheduled times",
  sf:        "Salesforce timecard import",
  prima:     "Prima weekly hours"
};
function buildReport(type) {
  const an = M.analyse(C.db(), U.from, U.to, U.person);
  const sheets = [];
  const people = () => [["Person", "Estimated h", "Actual h", "Variance h", "Billable h", "Billable %", "Days at 8 h", "Working days"],
    ...an.per.map(p => [p.person, +p.est.toFixed(2), +p.act.toFixed(2), +(p.act - p.est).toFixed(2), +p.bill.toFixed(2),
      p.act ? +(p.bill / p.act * 100).toFixed(1) : 0, p.ok, an.days.length])];
  if (type === "analysis") {
    sheets.push(["Summary", [[`${APP_NAME} — ${U.from} to ${U.to}`], [],
      ["Estimated h", +an.est.toFixed(2)], ["Actual h", +an.act.toFixed(2)], ["Billable h", +an.bill.toFixed(2)],
      ["Internal h", +an.internal.toFixed(2)], ["Billable % of actual", an.billPct],
      ["Capacity h", an.cap], ["Generated", new Date().toLocaleString()], ["Generated by", S.profile.name]]]);
    sheets.push(["People", people()]);
    sheets.push(["8-hour check", [["Person", ...an.days.flatMap(d => [M.fd(d) + " est", M.fd(d) + " act"]), "Days OK"],
      ...an.per.map(p => [p.person, ...p.byDay.flatMap((x, i) => [+x.toFixed(2), +p.actDay[i].toFixed(2)]), p.ok])]]);
    sheets.push(["Issues", [["Type", "Detail"], ...an.issues.map(i => [i.kind === "bad" ? "8-hour rule" : "Check", i.text])]]);
  }
  if (type === "person") sheets.push(["Person summary", people()]);
  if (type === "log") sheets.push(["Allocation log", [["Date", "Week start", "Person", "Assignment", "Task", "Estimated h", "Actual h", "Billable", "Comments"],
    ...M.rows(ents(), { from: U.from, to: U.to, person: U.person })
      .sort((a, b) => a.date.localeCompare(b.date))
      .map(e => [e.date, M.monday(e.date), e.person, (engs()[e.aid] || {}).client || e.aid, e.task || "",
        e.est ?? "", e.act ?? "", M.isBillable(e, engs()) ? "Yes" : "No", e.comment || ""])]]);
  if (type === "project") sheets.push(["Assignment status", [["Client", "Assignment", "Package", "Owner", "Planned h", "Logged h", "Remaining", "% complete", "Status", "Steps done", "Steps total", "Overdue"],
    ...Object.values(engs()).map(a => { const st = M.assignmentStatus(a, ents()), pr = M.progress(a, M.today());
      return [a.client, a.id, a.pkg, a.person, st.planned, +st.logged.toFixed(2),
        st.planned ? +(st.planned - st.logged).toFixed(2) : "", st.planned ? st.pct : "", st.state, pr.done, pr.total, pr.overdue]; })]]);
  if (type === "checklist") sheets.push(["Checklist", [["Client", "Assignment", "Package", "Phase", "Step", "Due", "State", "Zifo h"],
    ...Object.values(engs()).filter(a => a.id !== "INTERNAL").flatMap(a => M.catSteps(a, CAT(), M.today()).map(s =>
      [a.client, a.id, pkgName(a.packageId), s.phase, s.title, s.due,
       s.done ? "Done" : s.locked ? "Locked" : s.overdue ? "Overdue" : "Open", s.est || ""]))]]);
  if (type === "meetings") sheets.push(["Meetings", [["Client", "Assignment", "Meeting", "Date", "IST", "Client time", "Hours"],
    ...Object.values(engs()).filter(a => a.id !== "INTERNAL").flatMap(a => (a.meetings || []).map(m => {
      const k = m.meet_date ? M.kickoffTimes(m.meet_date, a.tz, m.meet_time_ist) : null;
      return [a.client, a.id, m.name, m.meet_date || "not set", m.meet_time_ist,
        k ? `${k.local} ${k.tz}${k.localDay ? " (" + k.localDay + ")" : ""}` : "", m.hours]; }))]]);
  if (type === "sf") sheets.push(["Timecards", [SF_HEAD, ...(cfg().team || []).flatMap(p => sfRows(p, U.week))]]);
  if (type === "prima") sheets.push(["Prima", [["Person", "Assignment", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun", "Total"],
    ...(() => { const start = M.monday(U.from), by = {};
      M.rows(ents(), { from: start, to: M.addDays(start, 6), person: U.person }).forEach(e => {
        (by[e.person + "|" + e.aid] ??= Array(7).fill(0))[M.dow(e.date)] += +e.act || 0; });
      return Object.entries(by).map(([k, v]) => { const [p, aid] = k.split("|");
        return [p, (engs()[aid] || {}).client || aid, ...v.map(x => +x.toFixed(2)), +v.reduce((x, y) => x + y, 0).toFixed(2)]; });
    })()]]);
  return sheets;
}
function vReports() {
  const sheets = buildReport(U.rpType), first = (sheets[0] || [])[1] || [];
  return `<h1>Reports</h1>
  <p class="lede">Choose a report and the dates, preview the first sheet, then download as Excel (all sheets) or CSV (first sheet).</p>
  <div class="controls">
    <label class="f">Report<select id="cRpType">${Object.entries(REPORTS).map(([k, l]) => `<option value="${k}"${k === U.rpType ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label>
    <label class="f">From<input type="date" id="cFrom" value="${U.from}"></label>
    <label class="f">To<input type="date" id="cTo" value="${U.to}"></label>
    <label class="f">Person<select id="cPerson">${personOpts(U.person, true)}</select></label>
    <button class="btn pri" data-act="rpXlsx">Download Excel</button>
    <button class="btn" data-act="rpCsv">Download CSV</button></div>
  <p class="muted">Sheets: ${sheets.map(s => esc(s[0])).join(", ") || "none"}</p>
  <div class="scroll"><table><tbody>${first.slice(0, 26).map((r, i) => `<tr>${(r || []).map(c =>
    i === 0 && first.length > 1 ? `<th>${esc(c)}</th>` : `<td>${esc(c)}</td>`).join("")}</tr>`).join("")
    || `<tr><td class="muted">No data for these filters.</td></tr>`}</tbody></table></div>
  ${first.length > 26 ? `<p class="note">Showing 25 of ${first.length - 1} rows.</p>` : ""}`;
}

/* ===================== 8 · Setup ===================== */
function vSetup() {
  const c = cfg();
  return `<h1>Setup</h1>
  <p class="lede">The team, their Salesforce resource IDs, and the BLL week window.</p>
  <h2>Team</h2>
  <div class="card">
    <div class="scroll" style="border:0"><table><thead><tr><th>Name</th><th>Salesforce resource ID</th><th></th></tr></thead><tbody>
      ${(c.team || []).map((p, i) => `<tr>
        <td><input data-team="${i}" value="${esc(p)}" style="width:160px"></td>
        <td><input data-rid="${esc(p)}" value="${esc((c.resIds || {})[p] || "")}" placeholder="a0X…" style="width:200px"></td>
        <td><button class="btn sm" data-act="delTeam" data-i="${i}">Remove</button></td></tr>`).join("")
        || `<tr><td colspan="3" class="muted">No team members yet.</td></tr>`}
    </tbody></table></div>
    <p style="margin:12px 0 0"><button class="btn" data-act="addTeam">+ Add person</button></p>
  </div>
  <h2>Internal activities</h2>
  <div class="card">
    <p class="muted" style="margin:0 0 10px">Out-of-project hours — meetings, training, self learning, hardware issues,
      development plans and so on. Non-billable, and shown as a separate slice in Team Metrics.</p>
    ${INTERNAL() ? pill("ok", "An Internal assignment exists")
      : pill("warn", "No Internal assignment yet")}
    <p class="note" style="margin-top:12px">Internal is a work type now. Create an Internal assignment from
      <b>+ New assignment</b>, and edit its activities on the <b>Tasks</b> tab.
      There are ${taskNames("Internal").length} internal activities,
      ${taskNames("BFS").length} BFS tasks and ${taskNames("BES").length} BES tasks.</p>
  </div>
  <h2>BLL weeks</h2>
  <div class="controls">
    <label class="f">First week (Monday)<input type="date" id="cBllStart" value="${esc(c.bllStart || M.monday(M.today()))}"></label>
    <label class="f">Number of weeks<input type="number" id="cBllWeeks" min="1" max="104" value="${esc(c.bllWeeks || 34)}"></label>
  </div>
  <h2>Service packages</h2>
  <div class="scroll"><table><thead><tr><th>Package</th><th>Type</th><th class="n">Weeks</th><th class="n">Steps</th><th>Phases</th></tr></thead><tbody>
    ${(CAT().packages || []).map(p => { const t = { weeks: p.weeks };
      const phs = (CAT().phases || []).filter(x => x.package_id === p.id);
      const tks = (CAT().tasks || []).filter(x => x.package_id === p.id);
      return `<tr><td>${esc(p.name)}</td><td>${esc(p.category || "BFS")}</td><td class="n num">${p.weeks || "open"}</td>
        <td class="n num">${tks.length}</td>
        <td class="muted">${phs.map(x => esc(x.name)).join(" → ")}</td></tr>`; }).join("")}
  </tbody></table></div>
  <p class="note">Edit any of this on the <b>Packages</b> tab. Changes reach assignments created afterwards.</p>`;
}


/* ===================== Packages (admin) ===================== */
const CAT = () => C.catalogue() || { packages: [], phases: [], tasks: [], meetings: [] };
const KINDS = ["BFS", "BES", "Internal"];
const pkgsFor = kind => (CAT().packages || [])
  .filter(p => !p.is_addon && (p.category || "BFS") === kind);
const addonsFor = kind => (CAT().packages || [])
  .filter(p => p.is_addon && (!p.category || p.category === "Add-on" || p.category === kind));
const needsMilestones = kind => kind === "BFS";
const showZifo = () => isAdmin();
const TEMPLATES = new Set(["kickoff", "accessRequest"]);
const hasTemplate = n => TEMPLATES.has(String(n || "").trim());
const allocFor = (taskName, kind) => (C.mapping && C.mapping()[taskName])
  || (kind === "Internal" ? taskName : "Project Management");
const taskNames = kind => ((C.taskList && C.taskList()) || [])
  .filter(t => t.kind === kind).map(t => t.name);
function taskOptions(kind, current) {
  const names = taskNames(kind);
  const cur = String(current || "");
  const has = names.includes(cur);
  return names.map(n => `<option${n === cur ? " selected" : ""}>${esc(n)}</option>`).join("")
    + (has || !cur ? "" : `<option selected>${esc(cur)}</option>`);
}
const CSS_ESC = s => String(s).replace(/"/g, '\\"');
const pkgName = id => { const p = (CAT().packages || []).find(x => x.id === id); return p ? p.name : (id || "No package"); };
let pkSel = "", pkTab = "phases", pkCat = "BFS";

function pkReconcile(p) {
  const t = CAT().tasks.filter(x => x.package_id === p.id);
  const th = Math.round(t.reduce((s, x) => s + (+x.hours || 0), 0) * 100) / 100;
  const zh = +p.zifo_hours || 0;
  const perWeek = p.weeks ? Math.round(zh / p.weeks * 100) / 100 : 0;
  return { th, zh, diff: Math.round((zh - th) * 100) / 100, perWeek,
           cap: +p.max_hours_per_week || 4, tasks: t.length };
}

function vPkgs() {
  const cat = CAT();
  if (!cat.packages.length) return `<h1>Work types &amp; packages</h1>
    <div class="card">Nothing loaded yet. If this is a new database, run the seed script from the setup manual.</div>`;
  const list = cat.packages.filter(p => (p.category || "BFS") === (pkCat || "BFS"));
  if (!list.length) { pkSel = ""; }
  else if (!pkSel || !list.some(p => p.id === pkSel)) pkSel = list[0].id;
  if (!list.length) return `<h1>Work types &amp; packages</h1>
    <div class="controls">${["BFS","BES","Internal","Add-on"].map(k =>
      `<button class="btn${pkCat === k ? " pri" : ""}" data-pcat="${k}">${k}</button>`).join("")}</div>
    <div class="card">No ${esc(pkCat)} packages yet.
      <p style="margin:10px 0 0"><button class="btn pri" data-act="pkAdd">+ New ${esc(pkCat)} package</button></p></div>`;
  const p = list.find(x => x.id === pkSel);
  const rc = pkReconcile(p);

  const side = list.map(x => {
    const r = pkReconcile(x);
    const bad = Math.abs(r.diff) > 0.02 || r.perWeek > r.cap;
    return `<button class="arow" data-pk="${esc(x.id)}" style="${x.id === pkSel ? "background:var(--head)" : ""}">
      <div><div class="client" style="font-size:13.5px">${esc(x.name || x.id)}</div>
        <div class="meta">${esc(x.id)} · ${x.weeks} wk · ${M.h(x.zifo_hours) || 0} h${x.is_addon ? " · add-on" : ""}</div></div>
      <div>${bad ? pill("warn", "check") : pill("ok", "ok")}</div></button>`;
  }).join("");

  const F = (label, id, val, w = "100%", type = "text") =>
    `<label class="f">${label}<input type="${type}" data-pkf="${id}" value="${esc(val ?? "")}" style="width:${w}"></label>`;

  const detail = `<div class="card">
    <div class="fgrid">
      ${F("Package name", "name", p.name, "100%")}
      ${F("Duration", "duration", p.duration)}
      ${F("Weeks", "weeks", p.weeks, "90px", "number")}
      ${F("Benchling hours", "benchling_hours", p.benchling_hours, "110px", "number")}
      ${F("Zifo hours", "zifo_hours", p.zifo_hours, "110px", "number")}
      ${F("Max hours per week", "max_hours_per_week", p.max_hours_per_week, "110px", "number")}
      <label class="f">Weekly TMI<select data-pkf="weekly_tmi">
        <option value="false"${p.weekly_tmi ? "" : " selected"}>No</option>
        <option value="true"${p.weekly_tmi ? " selected" : ""}>Yes</option></select></label>
      <label class="f">Tenants<select data-pkf="tenants">
        ${["Single", "Test + Prod", "Dev + Test + Prod"].map(t =>
          `<option${p.tenants === t ? " selected" : ""}>${t}</option>`).join("")}</select></label>
      ${F("Modules", "modules", p.modules, "100%")}
      <label class="f">Work type<select data-pkf="category">${["BFS", "BES", "Internal", "Add-on"].map(k =>
        `<option${(p.category || "BFS") === k ? " selected" : ""}>${k}</option>`).join("")}</select></label>
    </div>
    <p style="margin:13px 0 0;display:flex;gap:9px;flex-wrap:wrap">
      <button class="btn" data-act="pkDup">Duplicate package</button>
      <button class="btn" data-act="pkDel" style="color:var(--bad)">Delete package</button></p>
  </div>`;

  const phases = cat.phases.filter(x => x.package_id === pkSel);
  const phTable = `<div class="scroll"><table><thead><tr>
    <th style="width:48px">#</th><th>Phase name</th><th class="n">Start week</th><th>Anchor</th>
    <th>Client meeting</th><th class="n">Tasks</th><th class="n">Hours</th><th></th></tr></thead><tbody>
    ${phases.map(ph => {
      const t = cat.tasks.filter(x => x.package_id === pkSel && x.phase_name === ph.name);
      const h = Math.round(t.reduce((s, x) => s + (+x.hours || 0), 0) * 100) / 100;
      return `<tr>
        <td><input class="n" data-ph="${ph.id}" data-f="ord" value="${esc(ph.ord)}" style="width:42px"></td>
        <td><input data-ph="${ph.id}" data-f="name" value="${esc(ph.name)}" style="width:100%;min-width:220px"></td>
        <td class="n"><input class="n" data-ph="${ph.id}" data-f="start_week" value="${esc(ph.start_week)}" style="width:62px;text-align:right"></td>
        <td><select data-ph="${ph.id}" data-f="anchor">${["Assignment start","Project start","Kickoff","Go-live","Project end"]
          .map(a => `<option${ph.anchor === a ? " selected" : ""}>${a}</option>`).join("")}</select></td>
        <td><select data-ph="${ph.id}" data-f="is_meeting">
          <option value="false"${ph.is_meeting ? "" : " selected"}>No</option>
          <option value="true"${ph.is_meeting ? " selected" : ""}>Yes</option></select></td>
        <td class="n num">${t.length}</td><td class="n num">${M.h(h) || 0}</td>
        <td><button class="btn sm" data-act="phDel" data-id="${ph.id}">Remove</button></td></tr>`;
    }).join("") || `<tr><td colspan="8" class="muted">No phases yet.</td></tr>`}
  </tbody></table></div>
  <p style="margin:12px 0 0"><button class="btn" data-act="phAdd">+ Add phase</button></p>`;

  const tasks = cat.tasks.filter(x => x.package_id === pkSel);
  const phNames = [...new Set(phases.map(x => x.name))];
  const tkTable = `<div class="scroll"><table><thead><tr>
    <th>Phase</th><th>Task</th><th>Owner</th><th class="n">Hours</th><th class="n">Day</th>
    <th>Billable</th><th>Gated</th><th>Allocation</th><th>Email</th><th></th></tr></thead><tbody>
    ${tasks.map(t => `<tr>
      <td><select data-tk="${t.id}" data-f="phase_name" style="min-width:150px">
        ${phNames.map(nm => `<option${t.phase_name === nm ? " selected" : ""}>${esc(nm)}</option>`).join("")}
        ${phNames.includes(t.phase_name) ? "" : `<option selected>${esc(t.phase_name)}</option>`}</select></td>
      <td><input data-tk="${t.id}" data-f="name" value="${esc(t.name)}" style="width:100%;min-width:230px"></td>
      <td><select data-tk="${t.id}" data-f="owner">${["Zifo","Client","Benchling","Shared"]
        .map(o => `<option${t.owner === o ? " selected" : ""}>${o}</option>`).join("")}</select></td>
      <td class="n"><input class="n" data-tk="${t.id}" data-f="hours" value="${esc(t.hours)}" style="width:62px;text-align:right"></td>
      <td class="n"><input class="n" data-tk="${t.id}" data-f="day_offset" value="${esc(t.day_offset)}" style="width:54px;text-align:right"></td>
      ${["billable","gated","in_allocation"].map(f => `<td><select data-tk="${t.id}" data-f="${f}">
        <option value="false"${t[f] ? "" : " selected"}>No</option>
        <option value="true"${t[f] ? " selected" : ""}>Yes</option></select></td>`).join("")}
      <td><input data-tk="${t.id}" data-f="email_template" value="${esc(t.email_template || "")}" style="width:120px"></td>
      <td><button class="btn sm" data-act="tkDel" data-id="${t.id}">Remove</button></td></tr>`).join("")
      || `<tr><td colspan="10" class="muted">No tasks yet.</td></tr>`}
  </tbody></table></div>
  <p style="margin:12px 0 0"><button class="btn" data-act="tkAdd">+ Add task</button></p>`;

  const meets = cat.meetings.filter(x => x.package_id === pkSel);
  const mtTable = `<div class="scroll"><table><thead><tr>
    <th>Meeting</th><th>Phase</th><th class="n">Hours</th><th class="n">Week</th>
    <th>Time (IST)</th><th>Attendees</th><th></th></tr></thead><tbody>
    ${meets.map(m => `<tr>
      <td><input data-mt="${m.id}" data-f="name" value="${esc(m.name)}" style="width:100%;min-width:200px"></td>
      <td><select data-mt="${m.id}" data-f="phase_name" style="min-width:150px">
        ${phNames.map(nm => `<option${m.phase_name === nm ? " selected" : ""}>${esc(nm)}</option>`).join("")}
        ${phNames.includes(m.phase_name) ? "" : `<option selected>${esc(m.phase_name)}</option>`}</select></td>
      <td class="n"><input class="n" data-mt="${m.id}" data-f="hours" value="${esc(m.hours)}" style="width:58px;text-align:right"></td>
      <td class="n"><input class="n" data-mt="${m.id}" data-f="week" value="${esc(m.week)}" style="width:54px;text-align:right"></td>
      <td><input data-mt="${m.id}" data-f="default_time_ist" value="${esc(m.default_time_ist)}" style="width:76px"></td>
      <td><input data-mt="${m.id}" data-f="attendees" value="${esc(m.attendees)}" style="width:100%;min-width:160px"></td>
      <td><button class="btn sm" data-act="mtDel" data-id="${m.id}">Remove</button></td></tr>`).join("")
      || `<tr><td colspan="7" class="muted">No meetings yet.</td></tr>`}
  </tbody></table></div>
  <p style="margin:12px 0 0"><button class="btn" data-act="mtAdd">+ Add meeting</button></p>`;

  const body = { details: detail, phases: phTable, tasks: tkTable, meetings: mtTable }[pkTab] || phTable;

  return `<h1>Work types &amp; packages</h1>
  <div class="controls">${["BFS", "BES", "Internal", "Add-on"].map(k =>
    `<button class="btn${pkCat === k ? " pri" : ""}" data-pcat="${k}">${k} (${cat.packages.filter(p => (p.category || "BFS") === k).length})</button>`).join("")}</div>
  <p class="lede">Every package for BFS, BES and Internal, editable here. Changes apply to assignments created from now on; existing assignments keep the schedule they were created with.</p>

  <div class="grid g4">
    <div class="card stat ${Math.abs(rc.diff) > 0.02 ? "bad" : "good"}"><b>${M.h(rc.th) || 0} h</b>
      <span>task hours of ${M.h(rc.zh) || 0} planned${Math.abs(rc.diff) > 0.02 ? ` · ${rc.diff > 0 ? "short by" : "over by"} ${M.h(Math.abs(rc.diff))}` : " · reconciles"}</span></div>
    <div class="card stat ${rc.perWeek > rc.cap ? "bad" : "good"}"><b>${rc.perWeek} h</b>
      <span>per week over ${p.weeks} weeks · cap ${rc.cap}</span></div>
    <div class="card stat accent"><b>${CAT().phases.filter(x => x.package_id === pkSel).length}</b><span>phases</span></div>
    <div class="card stat"><b>${rc.tasks}</b><span>tasks</span></div>
  </div>
  ${rc.perWeek > rc.cap ? `<div class="card" style="border-left:3px solid var(--warn);margin-top:14px">
    <b>Over the weekly cap.</b> <span class="muted">At ${rc.cap} h a week this package needs
    ${Math.ceil(rc.zh / rc.cap)} weeks, not ${p.weeks}. Raise the weeks, lower the hours, or raise the cap.</span></div>` : ""}

  <div class="grid" style="grid-template-columns:300px 1fr;gap:18px;margin-top:18px;align-items:start">
    <div>
      <div class="card flush" style="max-height:640px;overflow:auto">${side}</div>
      <p style="margin:12px 0 0"><button class="btn" data-act="pkAdd">+ New package</button></p>
    </div>
    <div>
      <div class="controls" style="margin-bottom:14px">
        ${["details","phases","tasks","meetings"].map(t =>
          `<button class="btn${pkTab === t ? " pri" : ""}" data-pktab="${t}">${t[0].toUpperCase() + t.slice(1)}</button>`).join("")}
        <span class="muted" style="margin-left:auto;align-self:center">${esc(p.id)}</span>
      </div>
      ${body}
    </div>
  </div>`;
}


/* ===================== Tasks (admin) ===================== */
let tkKind = "Internal";
function vTasks() {
  const all = (C.taskList && C.taskList()) || [];
  const rowsFor = k => all.filter(t => t.kind === k).sort((a, b) => (a.ord || 0) - (b.ord || 0));
  const list = rowsFor(tkKind);
  return `<h1>Allocation tasks</h1>
  <p class="lede">The task names people pick from in Allocation. BFS and BES tasks appear on client rows;
    internal activities appear under Internal. People can still type something else if they need to.</p>

  <div class="controls">
    ${["BFS", "BES", "Internal"].map(k =>
      `<button class="btn${tkKind === k ? " pri" : ""}" data-tkind="${k}">${k} (${rowsFor(k).length})</button>`).join("")}
    <span class="muted" style="margin-left:auto;align-self:center">${all.length} tasks in total</span>
  </div>

  <div class="scroll"><table><thead><tr>
    <th style="width:60px">Order</th><th style="min-width:230px">Task name</th>
    <th style="min-width:230px">Description</th><th style="min-width:150px">Prima category</th>
    <th style="width:80px">Active</th><th style="width:90px"></th>
  </tr></thead><tbody>
  ${list.map(t => `<tr>
    <td><input class="n" data-tkr="${t.id}" data-f="ord" value="${esc(t.ord)}" style="width:52px"></td>
    <td><input data-tkr="${t.id}" data-f="name" value="${esc(t.name)}" style="width:100%"></td>
    <td><input data-tkr="${t.id}" data-f="description" value="${esc(t.description || "")}" style="width:100%"></td>
    <td><input data-tkr="${t.id}" data-f="prima_category" value="${esc(t.prima_category || "")}" placeholder="Prima code" style="width:100%"></td>
    <td><select data-tkr="${t.id}" data-f="active">
      <option value="true"${t.active ? " selected" : ""}>Yes</option>
      <option value="false"${t.active ? "" : " selected"}>No</option></select></td>
    <td><button class="btn sm" data-act="tkrDrop" data-id="${t.id}">Remove</button></td></tr>`).join("")
    || `<tr><td colspan="6" class="muted">No ${esc(tkKind)} tasks yet.</td></tr>`}
  </tbody></table></div>
  <p style="margin:12px 0 0"><button class="btn" data-act="tkrAdd">+ Add ${esc(tkKind)} task</button></p>
  <p class="note">Turning a task off stops it being offered from now on. Hours already logged against it are untouched.</p>`;
}


/* ===================== Mapping (admin) ===================== */
let mapFilter = "";
function vMap() {
  const rows = (C.mappingRows && C.mappingRows()) || [];
  const allocNames = taskNames("BFS");
  const counts = {};
  rows.forEach(r => { counts[r.alloc_task] = (counts[r.alloc_task] || 0) + 1; });
  const f = mapFilter.toLowerCase();
  const list = rows.filter(r => !f || r.task_name.toLowerCase().includes(f) || (r.alloc_task || "").toLowerCase().includes(f))
    .sort((a, b) => a.task_name.localeCompare(b.task_name));

  return `<h1>Task mapping</h1>
  <p class="lede">Which allocation task each package task rolls up into. Allocation groups its rows by this, so a
    change here changes how everyone's day is laid out.</p>

  <div class="grid g4">
    <div class="card stat accent"><b>${rows.length}</b><span>package task names mapped</span></div>
    <div class="card stat"><b>${Object.keys(counts).length}</b><span>allocation tasks in use</span></div>
    <div class="card stat ${(counts["Project Management"] || 0) > rows.length / 3 ? "bad" : ""}">
      <b>${counts["Project Management"] || 0}</b><span>land on Project Management</span></div>
    <div class="card stat"><b>${Math.max(0, allocNames.length - Object.keys(counts).length)}</b><span>allocation tasks unused</span></div>
  </div>

  <div class="controls" style="margin-top:16px">
    <label class="f">Find<input id="cMapFind" value="${esc(mapFilter)}" placeholder="task or category" style="width:220px"></label>
    <span class="muted" style="align-self:center">${list.length} of ${rows.length} shown</span>
  </div>

  <div class="scroll"><table><thead><tr>
    <th style="min-width:320px">Package task</th><th style="min-width:240px">Rolls up into</th></tr></thead><tbody>
    ${list.map(r => `<tr>
      <td>${esc(r.task_name)}</td>
      <td><select data-map="${esc(r.task_name)}" style="width:100%">
        ${allocNames.map(n => `<option${r.alloc_task === n ? " selected" : ""}>${esc(n)}</option>`).join("")}
        ${allocNames.includes(r.alloc_task) ? "" : `<option selected>${esc(r.alloc_task)}</option>`}
      </select></td></tr>`).join("") || `<tr><td colspan="2" class="muted">Nothing matches.</td></tr>`}
  </tbody></table></div>

  <h2>Where the hours land</h2>
  <div class="card flush"><div class="bars" style="padding:14px 16px">
    ${allocNames.map(n => {
      const c = counts[n] || 0, max = Math.max(...Object.values(counts), 1);
      return `<div class="row"><span>${esc(n)}</span>
        <div class="track"><u style="width:${c / max * 100}%;background:${c > rows.length / 3 ? "var(--warn)" : "var(--green)"}"></u></div>
        <span class="num" style="text-align:right">${c}</span></div>`;
    }).join("")}
  </div></div>
  <p class="note">A category taking more than a third of the names usually means several should be split apart.</p>`;
}

/* ===================== 9 · Users ===================== */
function vUsers() {
  const list = Object.values(usersOf()).sort((a, b) =>
    (a.active === b.active ? 0 : a.active ? 1 : -1) || String(a.name || a.email).localeCompare(String(b.name || b.email)));
  const waiting = list.filter(u => !u.active);
  return `<h1>Users &amp; access</h1>
  <p class="lede">People create their own account with their work email. You approve them here and link them to a team
    name, which is what connects their sign-in to their rows in Allocation.</p>
  ${waiting.length ? `<div class="card" style="border-left:3px solid var(--warn);margin-bottom:16px">
    <b>${waiting.length} ${waiting.length === 1 ? "person is" : "people are"} waiting for approval</b>
    <p class="muted" style="margin:6px 0 0;font-size:13.5px">They cannot see any data until you activate them.</p></div>` : ""}
  <div class="scroll"><table><thead><tr>
    <th>Name</th><th>Email</th><th>Team name</th><th>Role</th><th>Status</th><th></th>
  </tr></thead><tbody>
  ${list.map(u => `<tr>
    <td style="font-weight:600">${esc(u.name || "—")}</td>
    <td class="muted">${esc(u.email || "")}</td>
    <td><select data-uid="${esc(u.id)}" data-uf="member"><option value="">– not linked –</option>
      ${(cfg().team || []).map(t => `<option${t === u.member ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></td>
    <td><select data-uid="${esc(u.id)}" data-uf="role"${u.id === S.profile.id ? " disabled" : ""}>
      <option value="user"${u.role !== "admin" ? " selected" : ""}>User</option>
      <option value="admin"${u.role === "admin" ? " selected" : ""}>Admin</option></select></td>
    <td>${u.active ? pill("ok", "Active") : pill("warn", "Waiting")}</td>
    <td>${u.id === S.profile.id ? `<span class="muted">You</span>`
      : `<button class="btn sm" data-act="toggleUser" data-uid="${esc(u.id)}">${u.active ? "Deactivate" : "Approve"}</button>
`}</td></tr>`).join("")
    || `<tr><td colspan="6" class="muted">No accounts yet.</td></tr>`}
  </tbody></table></div>
  <div class="card" style="margin-top:16px"><b>How someone joins</b>
    <p style="margin:8px 0 0">They open the tracker, choose <b>Create an account</b>, and sign up with their work email.
      You then <b>Approve</b> them and pick their <b>Team name</b> from the list you set up in Setup.</p>
    <p style="margin:8px 0 0"><span class="role admin">Admin</span> everything, including Setup, Users, Team Metrics, Prima and Reports.</p>
    <p style="margin:6px 0 0"><span class="role">User</span> their own Dashboard and Allocation, plus BLL and Salesforce to view.</p>
    <p class="note">Forgotten passwords are reset by the person from the sign-in screen, not by you.</p>
    <p class="note"><b>Deactivate rather than delete.</b> Deactivating cuts off access immediately and keeps their
      hours and their history. To remove someone's sign-in entirely, delete them in Supabase under
      Authentication &rarr; Users — doing it here alone would leave an account that can neither sign in nor sign up
      again.</p></div>`;
}



/* ---------- the allocation task lists ---------- */
const taskTimers = new Map();
async function taskEdit(id, field, raw, now) {
  const val = field === "active" ? raw === "true" : field === "ord" ? (+raw || 0) : raw;
  const row = ((C.taskList && C.taskList()) || []).find(x => x.id === id);
  if (!row) return;
  const before = row[field]; row[field] = val;
  const send = async () => {
    try { await C.saveTaskRow(id, { [field]: val }); setSync(); if (field === "ord" || field === "active") route(); }
    catch (e) { row[field] = before; setSync("Not saved"); toast(e.message); route(); }
  };
  clearTimeout(taskTimers.get(id + field)); setSync("Saving…");
  if (now) await send(); else taskTimers.set(id + field, setTimeout(send, 700));
}

/* ---------- meetings and tenants on an assignment ---------- */
const NUM2 = new Set(["hours"]);
const childTimers = new Map();
async function childEdit(kind, id, field, raw, now) {
  let val = raw;
  if (field === "granted" || field === "billable" || field === "in_allocation") val = raw === "true";
  else if (field === "due_date") val = raw || null;
  else if (NUM2.has(field)) val = +String(raw).replace(",", ".") || 0;
  const arr = kind === "meeting" ? "meetings" : kind === "xtask" ? "extraTasks" : "tenants";
  let row = null;
  for (const a of Object.values(engs())) { const f = (a[arr] || []).find(x => x.id === id); if (f) { row = f; break; } }
  if (!row) return;
  const before = row[field]; row[field] = val;
  const key = kind + id + field;
  const send = async () => {
    try {
      if (kind === "meeting") await C.saveMeetingRow(id, { [field]: val });
      else if (kind === "xtask") await C.saveExtraTask(id, { [field]: val });
      else await C.saveTenant(id, { [field]: val });
      setSync();
      if (field === "granted" || field === "meet_date" || field === "name" || field === "in_allocation") route();
    } catch (e) { row[field] = before; setSync("Not saved"); toast(e.message); route(); }
  };
  clearTimeout(childTimers.get(key)); setSync("Saving…");
  if (now) await send(); else childTimers.set(key, setTimeout(send, 700));
}

/* Build everything a new assignment needs from its package. */
async function seedFromPackage(a) {
  const cat = CAT();
  const want = M.catMeetings(a, cat);
  for (const m of want) {
    await C.addMeetingRow({ assignment_id: a.id, name: m.name, phase_name: m.phase_name,
      hours: m.hours, meet_time_ist: m.meet_time_ist, attendees: m.attendees,
      meet_date: m.suggested || null, ord: m.ord });
  }
  const pkg = (cat.packages || []).find(x => x.id === a.packageId);
  const kinds = /Dev/.test(pkg?.tenants || "") ? ["Dev", "Test", "Prod"]
    : /Test/.test(pkg?.tenants || "") ? ["Test", "Prod"] : ["Prod"];
  for (let i = 0; i < kinds.length; i++)
    await C.addTenant({ assignment_id: a.id, kind: kinds[i], name: "",
      validation: "Non-validated", granted: false, end_date: a.pEnd || null, ord: i + 1 });
  return want.length + kinds.length;
}

/* ---------- day totals, updated as you type ---------- */
function updTotals(d, person) {
  const r = M.rows(ents(), { person, from: d, to: d });
  const all = [...document.querySelectorAll("[data-tot]")];
  ["est", "act"].forEach(k => {
    const want = d + "|" + person + "|" + k;
    const el = all.find(x => x.getAttribute("data-tot") === want);
    if (!el) return;
    const v = M.sum(r, k);
    el.textContent = (M.h(v) || 0) + " h";
    if (k === "est") el.className = "pill " + (Math.abs(v - 8) < .01 ? "ok" : "bad");
  });
}

/* ---------- catalogue editing ---------- */
const NUMF = new Set(["weeks","benchling_hours","zifo_hours","max_hours_per_week",
                      "ord","start_week","end_week","hours","day_offset","week"]);
const BOOLF = new Set(["weekly_tmi","is_meeting","billable","gated","in_allocation"]);
const catTimers = new Map();

function catValue(field, raw) {
  if (BOOLF.has(field)) return raw === "true";
  if (NUMF.has(field)) { const v = +String(raw).replace(",", "."); return isNaN(v) ? 0 : v; }
  return raw;
}
async function catEdit(el, d, now) {
  const field = d.f || d.pkf;
  const val = catValue(field, el.value);
  const cat = C.catalogue();
  let table, id, row;
  if (d.pkf !== undefined) { table = "packages"; id = pkSel;
    row = cat.packages.find(x => x.id === pkSel); }
  else if (d.ph !== undefined) { table = "package_phases"; id = +d.ph;
    row = cat.phases.find(x => x.id === id); }
  else if (d.tk !== undefined) { table = "package_tasks"; id = +d.tk;
    row = cat.tasks.find(x => x.id === id); }
  else { table = "package_meetings"; id = +d.mt;
    row = cat.meetings.find(x => x.id === id); }
  if (!row) return;
  const before = row[field];
  row[field] = val;                                   // show it at once
  const key = table + ":" + id + ":" + field;
  const send = async () => {
    try {
      if (table === "packages") await C.savePackage(id, { [field]: val });
      else if (table === "package_phases") await C.savePhase(id, { [field]: val });
      else if (table === "package_tasks") await C.saveTask(id, { [field]: val });
      else await C.saveMeeting(id, { [field]: val });
      setSync();
      if (NUMF.has(field) || field === "name" || field === "phase_name") route();
    } catch (e) { row[field] = before; setSync("Not saved"); toast(e.message); route(); }
  };
  clearTimeout(catTimers.get(key)); setSync("Saving…");
  if (now) { await send(); } else catTimers.set(key, setTimeout(send, 700));
}

async function catAdd(kind) {
  const cat = C.catalogue();
  const phs = cat.phases.filter(x => x.package_id === pkSel);
  try {
    if (kind === "phase") {
      const r = await C.addPhase({ package_id: pkSel, ord: phs.length + 1, name: "New phase",
        start_week: 0, anchor: "Project start", is_meeting: false });
      cat.phases.push(r);
    } else if (kind === "task") {
      const r = await C.addTask({ package_id: pkSel, phase_name: (phs[0] || {}).name || "",
        ord: cat.tasks.filter(x => x.package_id === pkSel).length + 1,
        name: "New task", owner: "Zifo", hours: 0.25, day_offset: 0,
        billable: true, gated: false, in_allocation: true });
      cat.tasks.push(r);
    } else {
      const r = await C.addMeeting({ package_id: pkSel, name: "New meeting",
        phase_name: (phs[0] || {}).name || "", hours: 1, week: 0,
        attendees: "Client team + Zifo", default_time_ist: "09:00" });
      cat.meetings.push(r);
    }
    route();
  } catch (e) { toast(e.message); }
}
async function catRemove(kind, id) {
  const cat = C.catalogue();
  try {
    if (kind === "phase") { await C.removePhase(id); cat.phases = cat.phases.filter(x => x.id !== id); }
    else if (kind === "task") { await C.removeTask(id); cat.tasks = cat.tasks.filter(x => x.id !== id); }
    else { await C.removeMeeting(id); cat.meetings = cat.meetings.filter(x => x.id !== id); }
    route();
  } catch (e) { toast(e.message); }
}

/* ===================== files ===================== */
const csvCell = v => { v = String(v ?? ""); return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
function download(name, blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  toast("Downloaded " + name);
}
const downloadCsv = (name, aoa) => download(name, new Blob(["\ufeff" + aoa.map(r => r.map(csvCell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
function xlsx(name, sheets) {
  if (!window.XLSX) { downloadCsv(name.replace(/\.xlsx$/, ".csv"), (sheets[0] || [])[1] || [["No data"]]); return; }
  const wb = XLSX.utils.book_new();
  sheets.forEach(([n, aoa]) => {
    const ws = XLSX.utils.aoa_to_sheet(aoa.length ? aoa : [["No data"]]);
    const w = []; aoa.forEach(r => (r || []).forEach((v, i) => { w[i] = Math.min(46, Math.max(w[i] || 8, String(v ?? "").length + 2)); }));
    ws["!cols"] = w.map(x => ({ wch: x }));
    XLSX.utils.book_append_sheet(wb, ws, String(n).replace(/[\\\/?*\[\]:]/g, "").slice(0, 31));
  });
  XLSX.writeFile(wb, name); toast("Downloaded " + name);
}
function icsFor(a, meet) {
  const date = (meet && meet.meet_date) || a.kickoff;
  if (!date) { toast("Set a date first"); return; }
  const time = (meet && meet.meet_time_ist) || KICKOFF_IST;
  const [hh, mm] = time.split(":").map(Number);
  const st = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), hh - 5, mm - 30));
  const en = new Date(st.getTime() + ((meet && +meet.hours) || 1) * 3600 * 1000);
  const z = d => d.toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Initiatives-Z//Tracker//EN", "BEGIN:VEVENT",
    `UID:${a.id}-${(meet && meet.id) || "kickoff"}@initiatives-z`, `DTSTAMP:${z(new Date())}`, `DTSTART:${z(st)}`, `DTEND:${z(en)}`,
    `SUMMARY:${a.client} | ${(meet && meet.name) || "Kickoff"}`,
    `DESCRIPTION:${(meet && meet.name) || "Kickoff"} for ${a.client}. Assignment ${a.id}.`,
    "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  download(`${((meet && meet.name) || "kickoff").replace(/[^A-Za-z0-9]+/g, "-")}-${a.id}.ics`,
    new Blob([ics], { type: "text/calendar;charset=utf-8" }));
}
function mailFor(a, which, meet) {
  const date = (meet && meet.meet_date) || a.kickoff;
  const time = (meet && meet.meet_time_ist) || KICKOFF_IST;
  const k = date ? M.kickoffTimes(date, a.tz, time) : { ist: "—", local: "—", tz: a.tz || "—", localDay: "" };
  const v = { client: a.client, package: pkgName(a.packageId), owner: a.accountOwner || "there",
    aStart: a.aStart ? M.fd(a.aStart) : "—", aEnd: a.aEnd ? M.fd(a.aEnd) : "—", pEnd: a.pEnd ? M.fd(a.pEnd) : "—",
    kickoffIst: k.ist, kickoffLocal: k.local, tz: k.tz, me: S.profile.name,
    meeting: (meet && meet.name) || "Kickoff",
    kickoffDate: date ? M.fdl(date) : "[date]",
    kickoffDay: k.localDay ? ` (${k.localDay})` : "",
    tenant: ((a.tenants || [])[0] || {}).name || "[tenant name]",
    validation: ((a.tenants || [])[0] || {}).validation || "Non-validated",
    sfLink: a.sfLink || "[assignment link]" };
  const t = fillTemplate(which, v);
  const text = `Subject: ${t.subject}\n\n${t.body}`;
  if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => toast("Email copied — paste into Outlook"),
    () => download("email.txt", new Blob([text], { type: "text/plain" })));
  else download("email.txt", new Blob([text], { type: "text/plain" }));
}

/* ===================== events ===================== */
$("nav").addEventListener("click", e => { const v = e.target.closest("[data-nav]"); if (v) go("#/" + v.dataset.nav); });

/* One place for an allocation cell, whether it is typed or chosen from a list. */
function handleEntry(t, d) {
  let v = t.value;
  const NUMERIC = new Set(["est", "act"]);          // only these are numbers
  if (NUMERIC.has(d.f)) {
    v = v.replace(",", ".");
    if ((v !== "" && isNaN(+v)) || +v < 0 || +v > 24) { t.style.outline = "2px solid var(--bad)"; return; }
    t.style.outline = ""; v = v === "" ? null : +v;
  }
  const cur = ents()[d.e] || { date: d.d, person: d.p, aid: d.aid, stepId: d.sid,
    task: "", allocTask: "", est: null, act: null, comment: "" };
  const nx = { ...cur, [d.f]: v };
  const tr = t.closest("tr");
  const nameBox = tr && tr.querySelector('[data-f="task"]');
  const allocBox = tr && tr.querySelector('[data-f="allocTask"]');
  if (nameBox) nx.task = nameBox.value;
  if (allocBox) nx.allocTask = allocBox.value;
  // a row someone has deliberately touched stays, even before hours go in
  nx.keep = true;
  C.queueEntry(nx);
  updTotals(d.d, d.p);
}

$("app").addEventListener("input", e => {
  const t = e.target, d = t.dataset;
  if (d.e) { handleEntry(t, d); return; }
  if (!isAdmin()) return;
  if (d.pkf !== undefined || d.ph !== undefined || d.tk !== undefined || d.mt !== undefined) {
    catEdit(t, d); return;
  }
  if (t.id === "cMapFind") {
    mapFilter = t.value; route();
    const box = $("cMapFind");
    if (box) { box.focus(); box.setSelectionRange(mapFilter.length, mapFilter.length); }
    return;
  }
  if (d.tkr !== undefined) { taskEdit(+d.tkr, d.f, t.value); return; }
  if (d.xt !== undefined) { childEdit("xtask", +d.xt, d.f, t.value); return; }
  if (d.mr !== undefined) { childEdit("meeting", +d.mr, d.f, t.value); return; }
  if (d.tn !== undefined) { childEdit("tenant",  +d.tn, d.f, t.value); return; }
  if (d.team !== undefined) { const c = cfg(), old = c.team[+d.team], nw = t.value.trim();
    if (!nw) return; c.team[+d.team] = nw;
    if (c.resIds && c.resIds[old] !== undefined && nw !== old) { c.resIds[nw] = c.resIds[old]; delete c.resIds[old]; }
    pushCfg(); return; }
  if (d.rid !== undefined) { const c = cfg(); (c.resIds ??= {})[d.rid] = t.value.trim(); pushCfg(); return; }
  if (d.ac !== undefined) {
    const a = engs()[d.id]; if (!a) return;
    (a.access ??= {})[d.ac] = t.value;
    const id = d.id, k = d.ac, v = t.value;
    clearTimeout(acT); setSync("Saving…");
    acT = setTimeout(async () => {
      try { await C.patchAssignment(id, { access: { [k]: v } }); setSync(); }
      catch (e) { setSync("Not saved"); toast(e.message); }
    }, 700);
    return; }
});

$("app").addEventListener("change", async e => {
  const t = e.target, d = t.dataset, id = t.id;
  // a dropdown fires change rather than input, so allocation cells are handled here too
  if (d.e) { handleEntry(t, d); return; }
  if (id === "cFrom") { U.from = t.value || U.from; return route(); }
  if (id === "cTo") { U.to = t.value || U.to; return route(); }
  if (id === "cPerson") { U.person = t.value; return route(); }
  if (id === "cWeek") { U.week = M.saturday(t.value || U.week); return route(); }
  if (id === "cRpType") { U.rpType = t.value; return route(); }
  if (id === "cBllMode") { U.bllMode = t.value; return route(); }
  if (id === "cBllStart") { const c = cfg(); c.bllStart = M.monday(t.value); pushCfg(); return route(); }
  if (id === "cBllWeeks") { const c = cfg(); c.bllWeeks = Math.max(1, Math.min(104, +t.value || 34)); pushCfg(); return route(); }
  if (d.ac === "granted" || d.ac === "validation") {
    const a = engs()[d.id]; if (!a) return;
    (a.access ??= {}).granted = d.ac === "granted" ? t.value === "yes" : a.access.granted;
    if (d.ac === "validation") a.access.validation = t.value;
    await C.patchAssignment(d.id, { access: a.access });
    toast(d.ac === "granted" ? (a.access.granted ? "Access granted — later steps unlocked" : "Access marked not granted") : "Saved");
    return route();
  }
  if (isAdmin() && (d.pkf !== undefined || d.ph !== undefined || d.tk !== undefined || d.mt !== undefined)) {
    await catEdit(t, d, true); return;
  }
  if (d.map !== undefined) {
    try { await C.saveMapping(d.map, t.value); setSync(); route(); }
    catch (e) { toast(e.message); }
    return;
  }
  if (d.tkr !== undefined) { await taskEdit(+d.tkr, d.f, t.value, true); return; }
  if (d.xt !== undefined) { await childEdit("xtask", +d.xt, d.f, t.value, true); return; }
  if (d.mr !== undefined) { await childEdit("meeting", +d.mr, d.f, t.value, true); return; }
  if (d.tn !== undefined) { await childEdit("tenant",  +d.tn, d.f, t.value, true); return; }
  if (d.shot !== undefined) {
    const f = t.files && t.files[0]; if (!f) return;
    if (f.size > 1.2e6) { toast("Please use an image under 1 MB"); return; }
    const rd = new FileReader();
    rd.onload = async () => { try { await C.saveTenant(+d.shot, { screenshot: rd.result });
      toast("Screenshot attached"); route(); } catch (e) { toast(e.message); } };
    rd.readAsDataURL(f); return;
  }
  if (t.id === "cDashPerson") { U.dashPerson = t.value; return route(); }
  if (t.id === "fPkg") {
    const p = (CAT().packages || []).find(x => x.id === t.value);
    if (p) { const b = $("fBench"), z = $("fZifo"), w = $("fWeekly"), tm = $("fTmi");
      if (b) b.value = M.h(p.benchling_hours) || 0; if (z) z.value = M.h(p.zifo_hours) || 0;
      if (tm) tm.value = p.weekly_tmi ? "yes" : "no";
      if (w && p.weeks) w.value = Math.round(p.zifo_hours / p.weeks * 100) / 100; }
    return;
  }
  if (d.uid && isAdmin()) {
    const u = usersOf()[d.uid]; if (!u) return;
    u[d.uf] = t.value;
    await C.updateProfile(d.uid, { [d.uf]: t.value });
    toast("Saved"); return route();
  }
});

$("app").addEventListener("submit", async e => {
  if (e.target.id !== "asgForm") return;
  e.preventDefault();
  const v = i => ($(i) ? $(i).value.trim() : "");
  const multi = i => $(i) ? [...$(i).selectedOptions].map(o => o.value) : [];
  const kind = U.newKind || (engs()[v("fId")] || {}).kind || "BFS";
  const id = v("fId") || (kind === "Internal" ? "INT-" : kind === "BES" ? "BES-" : "BFS-") + String(Date.now()).slice(-6);
  const existing = engs()[id];
  const a = {
    id, kind, client: v("fClient"), accountOwner: v("fOwner"), website: v("fWeb"), linkedin: v("fLi"),
    tz: v("fTz"), person: v("fPerson"), support: multi("fSupport"),
    packageId: v("fPkg"), project: v("fProject"),
    benchlingH: +v("fBench") || 0, zifoH: +v("fZifo") || 0,
    weeklyTmi: v("fTmi") === "yes", weeklyH: +v("fWeekly") || 0,
    aStart: v("fAStart"), aEnd: v("fAEnd"), pStart: v("fPStart"), pEnd: v("fPEnd"),
    kickoff: v("fKickoff"), goLive: v("fGoLive"), sfLink: v("fSf"), billable: true,
    done: (existing || {}).done || {},
    meetings: (existing || {}).meetings || [], tenants: (existing || {}).tenants || [],
    addons: (existing || {}).addons || []
  };
  if (!a.client || !a.aStart) { toast("Client name and assignment start date are required"); return; }
  if (!a.packageId) {
    toast(`Pick a service package. If the list is empty, an administrator needs to create a ${kind} package first.`);
    return; }
  if (needsMilestones(kind) && (!a.kickoff || !a.goLive)) {
    toast("BFS assignments need both the kickoff and go-live dates"); return; }
  try {
    await C.saveAssignment(a);
    let extra = 0;
    if (!existing) extra = await seedFromPackage(a);
    await C.load();
    const n = M.catSteps(engs()[id] || a, CAT(), M.today()).length;
    toast(existing ? "Saved" : `Created — ${n} steps and ${extra} meetings and tenants added`);
    go("#/a/" + id);
  } catch (err) { toast(err.message); }
});

$("app").addEventListener("click", async e => {
  const open = e.target.closest("[data-open]");
  if (open) return go("#/a/" + open.dataset.open);
  const tick = e.target.closest("[data-tick]");
  if (tick) {
    const a = engs()[tick.dataset.id]; if (!a || !canEditAsg(a)) return;
    const sid = tick.dataset.tick;
    keepScroll = true;
    const was = !!(a.done && a.done[sid]);
    (a.done ??= {});
    if (was) delete a.done[sid]; else a.done[sid] = { at: Date.now(), by: S.profile.name };
    route();                                   // reflect it at once
    try { if (was) await C.untickStep(a.id, sid); else await C.tickStep(a.id, sid, S.profile.name); }
    catch (err) { if (was) a.done[sid] = { at: Date.now() }; else delete a.done[sid];
      toast("Could not save: " + err.message); route(); }
    return route();
  }
  const nk = e.target.closest("[data-nkind]");
  if (nk) { U.newKind = nk.dataset.nkind; return route(); }
  const pcat = e.target.closest("[data-pcat]");
  if (pcat) { pkCat = pcat.dataset.pcat; pkSel = ""; return route(); }
  const tkind = e.target.closest("[data-tkind]");
  if (tkind) { tkKind = tkind.dataset.tkind; return route(); }
  const sel = e.target.closest("[data-pk]");
  if (sel) { pkSel = sel.dataset.pk; return route(); }
  const ptab = e.target.closest("[data-pktab]");
  if (ptab) { pkTab = ptab.dataset.pktab; return route(); }
  const b = e.target.closest("[data-act]"); if (!b) return;
  const act = b.dataset.act, a = engs()[b.dataset.id];
  if (act === "goDash") return go("#/dash");
  if (act === "goCal") return go("#/cal");
  if (act === "calWk") { U.calWeek = M.addDays(U.calWeek, +b.dataset.d); return route(); }
  if (act === "calThis") { U.calWeek = M.monday(M.today()); return route(); }
  if (act === "addAllocTask") {
    const d = b.dataset.d, person = b.dataset.p;
    const names = [...new Set(["BFS", "BES", "Internal"].flatMap(taskNames))];
    const picked = prompt("Which task? Type any name, or one of your own list:", names[0] || "");
    if (!picked || !picked.trim()) return;
    const sid = "x-" + picked.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40);
    C.queueEntry({ date: d, person, aid: "INTERNAL", stepId: sid, task: picked.trim(),
      est: null, act: null, comment: "", renamed: true });
    await C.flush();
    return route();
  }
  if (act === "addRow") {
    const d = b.dataset.d, person = b.dataset.p;
    const pick = w => { const el = document.querySelector(`[data-add="${w}"][data-d="${d}"][data-p="${CSS_ESC(person)}"]`); return el ? el.value : ""; };
    const wrap = b.closest("div");
    const asg = wrap.querySelector('[data-add="asg"]');
    const alloc = wrap.querySelector('[data-add="alloc"]');
    const task = wrap.querySelector('[data-add="task"]');
    if (!asg || !task) return;
    const sid = "r-" + task.value.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 36) + "-" + String(Date.now()).slice(-4);
    C.queueEntry({ date: d, person, aid: asg.value, stepId: sid, task: task.value,
      allocTask: alloc ? alloc.value : "", est: null, act: null, comment: "", keep: true });
    await C.flush();
    return route();
  }
  if (act === "carryOver") {
    const d = b.dataset.d, person = b.dataset.p;
    const prev = prevDayLines(person, d);
    const here = allocLines(person, d);
    const todo = prev.rows.filter(x => !here.some(L => L.aid === x.aid && L.sid === x.stepId));
    if (!todo.length) { toast("Nothing left to bring across"); return; }
    todo.forEach(x => C.queueEntry({ date: d, person, aid: x.aid, stepId: x.stepId,
      task: x.task, allocTask: x.allocTask || "", est: null, act: null,
      comment: "", keep: true }));
    await C.flush();
    toast(`Brought ${todo.length} row(s) across from ${M.fd(prev.day)} — hours left blank`);
    return route();
  }
  if (act === "rowHide") {
    try { await C.hideRow(b.dataset.p, b.dataset.d, b.dataset.row, S.profile.name); }
    catch (e) { toast(e.message); }
    return route();
  }
  if (act === "rowShowAll") {
    try { await C.showRows(b.dataset.p, b.dataset.d); } catch (e) { toast(e.message); }
    return route();
  }
  if (act === "xtAdd") {
    const a = engs()[b.dataset.id]; if (!a) return;
    const name = (prompt("What is the task called?") || "").trim();
    if (!name) return;
    try { await C.addExtraTask({ assignment_id: a.id, name, phase_name: "Added later",
      hours: 0, billable: kindOf(a) !== "Internal", in_allocation: true,
      due_date: M.today(),                       // so it shows in Allocation straight away
      ord: (a.extraTasks || []).length + 1, created_by: S.profile.name });
      route(); toast(`Added — it is on today's Allocation under ${a.client}. Change the date to move it.`); }
    catch (e) { toast(e.message); }
    return;
  }
  if (act === "xtDrop") {
    if (!confirm("Remove this task? Hours already logged against it stay.")) return;
    try { await C.dropExtraTask(+b.dataset.xid); route(); } catch (e) { toast(e.message); }
    return;
  }
  if (act === "mtAddRow") {
    const a = engs()[b.dataset.id]; if (!a) return;
    try { await C.addMeetingRow({ assignment_id: a.id, name: "New meeting", hours: 1,
      meet_time_ist: "09:00", ord: (a.meetings || []).length + 1 }); route(); }
    catch (e) { toast(e.message); } return;
  }
  if (act === "mtFromPkg") {
    const a = engs()[b.dataset.id]; if (!a) return;
    const have = new Set((a.meetings || []).map(m => m.name));
    const want = M.catMeetings(a, CAT()).filter(m => !have.has(m.name));
    if (!want.length) { toast("Every meeting this package expects is already here"); return; }
    try { for (const m of want) await C.addMeetingRow({ assignment_id: a.id, name: m.name,
      phase_name: m.phase_name, hours: m.hours, meet_time_ist: m.meet_time_ist,
      attendees: m.attendees, meet_date: m.suggested || null, ord: m.ord });
      route(); toast(`Added ${want.length} meeting(s) — set their dates`); }
    catch (e) { toast(e.message); } return;
  }
  if (act === "mtDrop") { if (!confirm("Remove this meeting?")) return;
    try { await C.dropMeetingRow(+b.dataset.mid); route(); } catch (e) { toast(e.message); } return; }
  if (act === "tnAdd") {
    const a = engs()[b.dataset.id]; if (!a) return;
    try { await C.addTenant({ assignment_id: a.id, kind: "Prod", validation: "Non-validated",
      granted: false, end_date: a.pEnd || null, ord: (a.tenants || []).length + 1 }); route(); }
    catch (e) { toast(e.message); } return;
  }
  if (act === "tnDrop") { if (!confirm("Remove this tenant?")) return;
    try { await C.dropTenant(+b.dataset.tid); route(); } catch (e) { toast(e.message); } return; }
  if (act === "adAdd") { try { await C.addAssignmentAddon(b.dataset.id, b.dataset.add);
    await C.load(); route(); toast("Add-on attached — its phases are now in the schedule"); }
    catch (e) { toast(e.message); } return; }
  if (act === "adDrop") { try { await C.dropAssignmentAddon(b.dataset.id, b.dataset.add);
    await C.load(); route(); } catch (e) { toast(e.message); } return; }
  if (act === "mtIcs") {
    const a = engs()[b.dataset.id]; const m = (a.meetings || []).find(x => x.id === +b.dataset.mid);
    if (a && m) icsFor(a, m); return;
  }
  if (act === "mtMail") {
    const a = engs()[b.dataset.id]; const m = (a.meetings || []).find(x => x.id === +b.dataset.mid);
    if (a && m) mailFor(a, "kickoff", m); return;
  }
  if (act === "goNew") return go("#/new");
  if (act === "goAlloc") return go("#/alloc");
  if (act === "editAsg") { $("app").innerHTML = vNew(engs()[b.dataset.id]); return; }
  if (act === "wk") { U.from = M.addDays(U.from, +b.dataset.d); U.to = M.addDays(U.to, +b.dataset.d); return route(); }
  if (act === "thisweek") { U.from = M.monday(M.today()); U.to = M.addDays(U.from, 4); return route(); }
  if (act === "sfWk") { U.week = M.addDays(U.week, +b.dataset.d); return route(); }
  if (act === "ics") return icsFor(a);
  if (act === "mail") return mailFor(a, b.dataset.tpl);
  if (act === "copyEA") {
    M.rows(ents(), { person: b.dataset.p, from: b.dataset.d, to: b.dataset.d }).forEach(x => {
      if (+x.est) C.queueEntry({ ...x, act: +x.est }); });
    toast("Actuals set from estimates"); return route();
  }
  if (act === "sfCopy") {
    const person = isAdmin() ? (U.person === "__all" ? (cfg().team || [])[0] : U.person) : myName();
    const { by } = sfData(person, U.week);
    const text = Object.entries(by).map(([k, v]) => [(engs()[k] || {}).client || k, ...v.map(x => x.toFixed(2))].join("\t")).join("\n");
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => toast("Copied — paste into the first hours cell"), () => toast("Copy blocked — use Timecard CSV"));
    return;
  }
  if (act === "sfCsv") {
    const person = isAdmin() ? (U.person === "__all" ? (cfg().team || [])[0] : U.person) : myName();
    return downloadCsv(`Timecard_${person}_${U.week}.csv`, [SF_HEAD, ...sfRows(person, U.week)]);
  }
  if (act === "xlsxBll") {
    const people = isAdmin() ? (cfg().team || []) : [myName()];
    const bill = U.bllMode === "billable";
    const sheets = people.filter(Boolean).map(p => {
      const { W, cell, list } = bllFor(p, bill);
      const aoa = [[`${p} — ${bill ? "billable" : "logged"} hours`], [],
        ["Assignment", "Package", "Planned h", ...W.map(M.fd), "Total", "Remaining"]];
      list.forEach(a => { const v = W.map(w => +(cell[a.id + "|" + w] || 0).toFixed(2));
        const tot = +v.reduce((x, y) => x + y, 0).toFixed(2), pl = +a.zifoH || 0;
        aoa.push([a.client || a.id, pkgName(a.packageId), pl || "", ...v.map(x => x || ""), tot, pl ? +(pl - tot).toFixed(2) : ""]); });
      aoa.push(["Weekly total", "", "", ...W.map(w => +list.reduce((n, a) => n + (cell[a.id + "|" + w] || 0), 0).toFixed(2)), "", ""]);
      return [("BLL " + p).slice(0, 31), aoa];
    });
    return xlsx("BLL_Tracker.xlsx", sheets.length ? sheets : [["BLL", [["No data"]]]]);
  }
  if (act === "xlsxSf") {
    const people = isAdmin() ? (cfg().team || []) : [myName()];
    const sheets = people.filter(Boolean).map(p => {
      const { days, by, notes } = sfData(p, U.week);
      const aoa = [[`${p} — week ending ${U.week}`], [],
        ["Project / Assignment", "Assignment ID", ...days.map(M.fdl), "Sum", "Notes"]];
      Object.entries(by).forEach(([aid, v]) => { const a = engs()[aid] || {};
        aoa.push([a.client || aid, a.sfId || "", ...v.map(x => +x.toFixed(2)),
          +v.reduce((x, y) => x + y, 0).toFixed(2), (notes[aid] || []).join("; ")]); });
      return [("SF " + p).slice(0, 31), aoa];
    });
    sheets.push(["Timecard import", [SF_HEAD, ...(isAdmin() ? (cfg().team || []) : [myName()])
      .filter(Boolean).flatMap(p => sfRows(p, U.week))]]);
    return xlsx("Salesforce_Timecards.xlsx", sheets);
  }
  if (act === "exportDash") return xlsx(`Dashboard_${U.from}_${U.to}.xlsx`, buildReport("analysis"));
  if (act === "rpXlsx") return xlsx(`${U.rpType}_${U.from}_${U.to}.xlsx`, buildReport(U.rpType));
  if (act === "rpCsv") { const s = buildReport(U.rpType)[0]; if (s) downloadCsv(`${U.rpType}_${U.from}_${U.to}.csv`, s[1]); return; }

  if (!isAdmin()) return;
  if (act === "tkrAdd") {
    try { const r = await C.addTaskRow({ kind: tkKind, name: "New task", description: "",
      ord: ((C.taskList() || []).filter(x => x.kind === tkKind).length) + 1, active: true });
      (C.db().tasks ??= []).push(r); route(); } catch (e) { toast(e.message); }
    return;
  }
  if (act === "tkrDrop") {
    if (!confirm("Remove this task? Hours already logged against it stay.")) return;
    try { await C.dropTaskRow(+b.dataset.id);
      C.db().tasks = (C.db().tasks || []).filter(x => x.id !== +b.dataset.id); route(); }
    catch (e) { toast(e.message); }
    return;
  }
  if (act === "phAdd") return catAdd("phase");
  if (act === "tkAdd") return catAdd("task");
  if (act === "mtAdd") return catAdd("meeting");
  if (act === "phDel") { if (confirm("Remove this phase? Its tasks stay and can be moved.")) catRemove("phase", +b.dataset.id); return; }
  if (act === "tkDel") { if (confirm("Remove this task?")) catRemove("task", +b.dataset.id); return; }
  if (act === "mtDel") { if (confirm("Remove this meeting?")) catRemove("meeting", +b.dataset.id); return; }
  if (act === "pkAdd") {
    const id = (prompt("Short ID for the new package, e.g. BFS-16-20") || "").trim().toUpperCase();
    if (!id) return;
    try { const r = await C.addPackage({ id, name: `New ${pkCat} package`,
            category: pkCat, is_addon: pkCat === "Add-on", weeks: 13,
            benchling_hours: 0, zifo_hours: 0, max_hours_per_week: 4, ord: 99 });
      C.catalogue().packages.push(r); pkSel = id; pkTab = "details"; route(); toast("Package created"); }
    catch (e) { toast(e.message); }
    return;
  }
  if (act === "pkDup") {
    const cat = C.catalogue(), src = cat.packages.find(x => x.id === pkSel);
    const id = (prompt("ID for the copy", pkSel + "-COPY") || "").trim().toUpperCase();
    if (!id || !src) return;
    try {
      const { id: _drop, kind: _kind, ...rest } = src;
      const r = await C.addPackage({ ...rest, id, name: src.name + " (copy)" });
      cat.packages.push(r);
      for (const ph of cat.phases.filter(x => x.package_id === pkSel)) {
        const { id: _a, ...p } = ph; cat.phases.push(await C.addPhase({ ...p, package_id: id }));
      }
      for (const tk of cat.tasks.filter(x => x.package_id === pkSel)) {
        const { id: _b, ...p } = tk; cat.tasks.push(await C.addTask({ ...p, package_id: id }));
      }
      for (const mt of cat.meetings.filter(x => x.package_id === pkSel)) {
        const { id: _c, ...p } = mt; cat.meetings.push(await C.addMeeting({ ...p, package_id: id }));
      }
      pkSel = id; route(); toast("Copied with its phases, tasks and meetings");
    } catch (e) { toast(e.message); }
    return;
  }
  if (act === "pkDel") {
    const cat = C.catalogue();
    if (!confirm("Delete this package and all its phases, tasks and meetings? Assignments already created are not affected.")) return;
    try { await C.removePackage(pkSel);
      cat.packages = cat.packages.filter(x => x.id !== pkSel);
      cat.phases = cat.phases.filter(x => x.package_id !== pkSel);
      cat.tasks = cat.tasks.filter(x => x.package_id !== pkSel);
      cat.meetings = cat.meetings.filter(x => x.package_id !== pkSel);
      pkSel = ""; route(); toast("Deleted"); }
    catch (e) { toast(e.message); }
    return;
  }
  if (act === "addTeam") { const c = cfg(); (c.team ??= []).push("New person"); await C.saveConfig(c); return route(); }
  if (act === "delTeam") { const c = cfg(); const n = c.team[+b.dataset.i];
    if (!confirm(`Remove ${n}? Their recorded hours stay.`)) return;
    c.team.splice(+b.dataset.i, 1); await C.saveConfig(c); return route(); }
  if (act === "delAsg") {
    const id = b.dataset.id;
    if (!confirm("Delete this assignment? Recorded hours stay but are no longer grouped under it.")) return;
    await C.deleteAssignment(id);
    toast("Deleted"); return go("#/dash");
  }
  if (act === "toggleUser") {
    const u = usersOf()[b.dataset.uid]; if (!u) return;
    try { await C.updateProfile(u.id, { active: !u.active });
      toast(u.active ? "Deactivated" : "Approved — now link their team name"); }
    catch (err) { toast(err.message); }
    return route();
  }
});

/* ===================== start ===================== */
document.title = APP_NAME + " · " + ORG_LABEL;
C.restore();
boot();
