// =====================================================================
//  client.js · talks to Supabase directly from the browser
//  No library and no server of ours. Every rule about who may read or
//  write what lives in the database as a row level security policy,
//  so nothing here can talk its way past them.
// =====================================================================
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

// Supabase shows several addresses on its settings page. Accept any of them:
// the bare project URL, the Data API endpoint ending /rest/v1, or either with
// a trailing slash.
const BASE = String(SUPABASE_URL).trim().replace(/\/+$/, "").replace(/\/(rest|auth)\/v1$/, "");
const REST = BASE + "/rest/v1";
const AUTH = BASE + "/auth/v1";
let SESSION = null, PROFILE = null, cache = null, listeners = {};
let pendingRows = new Map(), timer = null, busy = 0;

export const me = () => PROFILE;
export const db = () => cache;
export const token = () => SESSION && SESSION.access_token;
export const isBusy = () => busy > 0 || pendingRows.size > 0;

function keep() { try { sessionStorage.setItem("tz_sb", JSON.stringify(SESSION)); } catch (e) {} }
export function restore() {
  try { const s = JSON.parse(sessionStorage.getItem("tz_sb") || "null"); if (s && s.access_token) { SESSION = s; return true; } }
  catch (e) {}
  return false;
}
export function signOut() {
  if (SESSION) fetch(AUTH + "/logout", { method: "POST", headers: head() }).catch(() => {});
  SESSION = null; PROFILE = null; cache = null;
  try { sessionStorage.removeItem("tz_sb"); } catch (e) {}
}
const head = (extra = {}) => ({
  "Content-Type": "application/json",
  apikey: SUPABASE_ANON_KEY,
  Authorization: "Bearer " + (token() || SUPABASE_ANON_KEY),
  ...extra
});

async function go(url, opt = {}, retried = false) {
  let r;
  try { r = await fetch(url, opt); }
  catch (e) {
    throw new Error(
      "Could not reach Supabase at " + BASE + "\n\n" +
      "Check SUPABASE_URL in config.js, and that your network allows supabase.co.\n" +
      "Press F12 and read the Console for the exact reason."
    );
  }
  if (r.status === 401 && SESSION && SESSION.refresh_token && !retried) {
    if (await refresh()) return go(url, { ...opt, headers: { ...opt.headers, Authorization: "Bearer " + token() } }, true);
  }
  const text = await r.text();
  let j = null; try { j = text ? JSON.parse(text) : null; } catch (e) {}
  if (!r.ok) {
    const msg = (j && (j.message || j.error_description || j.error || j.msg || j.hint)) || ("Error " + r.status);
    const e = new Error(friendly(msg, r.status)); e.status = r.status; throw e;
  }
  return j;
}
function friendly(msg, status) {
  if (/invalid login credentials/i.test(msg)) return "Email or password is wrong.";
  if (/already registered|already been registered/i.test(msg)) return "That email already has an account. Sign in instead.";
  if (/password should be at least/i.test(msg)) return "Password must be at least 6 characters. Use 10 or more.";
  if (/row-level security|violates row-level/i.test(msg)) return "You do not have permission for that.";
  if (/hours_sane/i.test(msg)) return "Hours must be between 0 and 24.";
  if (/duplicate key/i.test(msg)) return "That already exists.";
  if (status === 401) return "Your session has expired. Sign in again.";
  return msg;
}
async function refresh() {
  try {
    const r = await fetch(AUTH + "/token?grant_type=refresh_token", {
      method: "POST", headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY },
      body: JSON.stringify({ refresh_token: SESSION.refresh_token })
    });
    if (!r.ok) return false;
    SESSION = await r.json(); keep(); return true;
  } catch (e) { return false; }
}

/* ---------- accounts ---------- */
export async function signUp(email, password, name) {
  const r = await go(AUTH + "/signup", { method: "POST",
    headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY },
    body: JSON.stringify({ email: String(email).trim(), password, data: { name: String(name || "").trim() } }) });
  if (r && r.access_token) { SESSION = r; keep(); }
  return r;
}
export async function signIn(email, password) {
  const r = await go(AUTH + "/token?grant_type=password", { method: "POST",
    headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY },
    body: JSON.stringify({ email: String(email).trim(), password }) });
  SESSION = r; keep();
  return r;
}
export const changeMyPassword = password =>
  go(AUTH + "/user", { method: "PUT", headers: head(), body: JSON.stringify({ password }) });

/* ---------- reading ---------- */
const sel = (table, query = "select=*") => go(`${REST}/${table}?${query}`, { headers: head() });

export async function load() {
  const uid = SESSION && SESSION.user && SESSION.user.id;
  if (!uid) {                                   // signed out: nothing to load
    PROFILE = null;
    cache = { cfg: null, engagements: {}, entries: {}, users: {}, tasks: [], hidden: {} };
    return cache;
  }
  let mine = await sel("profiles", `select=*&id=eq.${uid}`);
  PROFILE = (mine && mine[0]) || null;

  // An account can exist in Supabase Auth with no profile behind it — for
  // instance if an administrator removed the person from Users. Rather than
  // leaving them unable to sign in or sign up, put them back in the queue.
  if (!PROFILE) {
    const u = SESSION.user || {};
    try {
      await go(`${REST}/profiles`, { method: "POST",
        headers: head({ Prefer: "resolution=merge-duplicates,return=minimal" }),
        body: JSON.stringify([{ id: uid, email: u.email || "",
          name: (u.user_metadata && u.user_metadata.name) || String(u.email || "").split("@")[0],
          role: "user", active: false }]) });
      mine = await sel("profiles", `select=*&id=eq.${uid}`);
      PROFILE = (mine && mine[0]) || null;
    } catch (e) { /* the policy may refuse; the pending screen explains it */ }
  }
  if (!PROFILE || !PROFILE.active) { cache = { cfg: null, engagements: {}, entries: {}, users: {} }; return cache; }

  const [cfgRows, asg, ent, profs, meets, tens, adds, steps, extraTasks, taskCat, mapRows, hid] = await Promise.all([
    sel("config", "select=v&k=eq.cfg"),
    sel("assignments", "select=*"),
    sel("entries", `select=*&entry_date=gte.${entriesFrom()}`),
    sel("profiles", "select=*"),
    sel("assignment_meetings", "select=*&order=assignment_id,ord"),
    sel("assignment_tenants",
      "select=id,assignment_id,kind,name,validation,granted,link,end_date,ord&order=assignment_id,ord"),
    sel("assignment_addons", "select=*"),
    sel("assignment_steps", "select=*"),
    sel("assignment_tasks", "select=*&order=assignment_id,ord"),
    sel("task_catalogue", "select=*&active=is.true&order=kind,ord"),
    sel("task_mapping", "select=*"),
    sel("allocation_hidden", "select=*")
  ]);
  const engagements = {};
  for (const a of asg) engagements[a.id] = { ...a.data, id: a.id, person: a.person, deleted: !!a.deleted,
    kind: a.kind || "BFS",
    ownerId: a.owner_id, support: a.support || [], packageId: a.package_id,
    meetings: [], tenants: [], addons: [] };
  const asDay0 = v => !v ? "" : (typeof v === "string" ? v.slice(0, 10) : new Date(v).toISOString().slice(0, 10));
  const day0 = v => asDay0(v) || null;
  for (const m of meets) if (engagements[m.assignment_id])
    engagements[m.assignment_id].meetings.push({ ...m, meet_date: asDay0(m.meet_date) || null });
  for (const t of tens)  if (engagements[t.assignment_id])
    engagements[t.assignment_id].tenants.push({ ...t, end_date: day0(t.end_date) });
  for (const x of adds)  if (engagements[x.assignment_id]) engagements[x.assignment_id].addons.push(x.addon_id);
  for (const a of Object.values(engagements)) { a.done = {}; a.extraTasks = []; }
  const day = v => !v ? null : (typeof v === "string" ? v.slice(0, 10) : new Date(v).toISOString().slice(0, 10));
  for (const x of extraTasks) if (engagements[x.assignment_id])
    engagements[x.assignment_id].extraTasks.push({ ...x, due_date: day(x.due_date) });
  for (const st of steps) if (engagements[st.assignment_id])
    engagements[st.assignment_id].done[st.step_id] = { at: st.done_at, by: st.done_by };
  // A date column can arrive as a string or a Date depending on the driver;
  // everything downstream expects YYYY-MM-DD.
  const asDay = v => !v ? "" : (typeof v === "string" ? v.slice(0, 10)
    : new Date(v).toISOString().slice(0, 10));
  const entries = {};
  for (const e of ent) entries[e.id] = { date: asDay(e.entry_date), person: e.person, aid: e.aid, stepId: e.step_id,
    allocTask: e.alloc_task || "", src: e.src || "manual",
    task: e.task, est: e.est === null ? null : +e.est, act: e.act === null ? null : +e.act,
    comment: e.comment, updatedAt: e.updated_at, updatedBy: e.updated_by };
  const users = {};
  for (const p of profs) users[p.id] = p;
  const hidden = {};
  for (const x of hid) (hidden[`${x.person}|${String(x.day).slice(0, 10)}`] ??= []).push(x.row_key);
  const mapping = {};
  for (const m of (mapRows || [])) mapping[m.task_name] = m.alloc_task;
  cache = { cfg: (cfgRows[0] && cfgRows[0].v) || null, engagements, entries, users,
            tasks: taskCat || [], mapping, mapRows: mapRows || [], hidden };
  return cache;
}

/* ---------- writing: one row at a time ---------- */
const work = fn => { busy++; return fn().finally(() => busy--); };
const upsert = (table, rows) => go(`${REST}/${table}`, { method: "POST",
  headers: head({ Prefer: "resolution=merge-duplicates,return=minimal" }), body: JSON.stringify(rows) });

export const saveConfig = cfg => work(async () => {
  await upsert("config", [{ k: "cfg", v: cfg }]); cache.cfg = cfg;
});
export const saveAssignment = a => work(async () => {
  const { id, person, meetings, tenants, addons, ownerId, packageId, deleted, done, kind,
          extraTasks, ...data } = a;
  await upsert("assignments", [{ id, person: person || "", package_id: packageId || null,
    kind: kind || "BFS",
    owner_id: ownerId || (SESSION && SESSION.user && SESSION.user.id) || null,
    support: a.support || [], data: { ...data, id, person } }]);
  cache.engagements[id] = { ...a, meetings: meetings || [], tenants: tenants || [], addons: addons || [] };
  return cache.engagements[id];
});
export const patchAssignment = (id, patch) => work(async () => {
  const cur = cache.engagements[id] || {};
  const next = { ...cur, ...patch };
  await go(`${REST}/assignments?id=eq.${encodeURIComponent(id)}`, { method: "PATCH",
    headers: head({ Prefer: "return=minimal" }), body: JSON.stringify({ data: next, person: next.person || "" }) });
  cache.engagements[id] = next; return next;
});
/* Hidden rather than destroyed, so its hours stay visible in BLL and reports. */
export const deleteAssignment = id => work(async () => {
  await go(`${REST}/assignments?id=eq.${encodeURIComponent(id)}`, { method: "PATCH",
    headers: head({ Prefer: "return=minimal" }), body: JSON.stringify({ deleted: true }) });
  const a = cache.engagements[id]; if (a) a.deleted = true;
});
export const updateProfile = (id, patch) => work(async () => {
  await go(`${REST}/profiles?id=eq.${encodeURIComponent(id)}`, { method: "PATCH",
    headers: head({ Prefer: "return=minimal" }), body: JSON.stringify(patch) });
  cache.users[id] = { ...(cache.users[id] || {}), ...patch };
  return cache.users[id];
});
export const deleteProfile = id => work(async () => {
  await go(`${REST}/profiles?id=eq.${encodeURIComponent(id)}`, { method: "DELETE", headers: head() });
  delete cache.users[id];
});

const rowOf = e => ({ id: `${e.date}~${e.person}~${e.aid}~${e.stepId || "_"}`,
  entry_date: e.date, person: e.person, aid: e.aid, step_id: e.stepId || "_",
  task: String(e.task || ""), alloc_task: String(e.allocTask || ""), src: String(e.src || "manual"),
  est: e.est ?? null, act: e.act ?? null, comment: String(e.comment || "") });

/* Hours are typed quickly, so they are batched for a moment then sent together. */
export function queueEntry(e) {
  const key = `${e.date}~${e.person}~${e.aid}~${e.stepId || "_"}`;
  const empty = !(+e.est) && !(+e.act) && !String(e.comment || "").trim()
    && !e.renamed && !e.keep;
  if (empty) delete cache.entries[key]; else cache.entries[key] = { ...e };
  pendingRows.set(key, { e, empty });
  clearTimeout(timer);
  listeners.saving && listeners.saving("Saving…");
  timer = setTimeout(flush, 900);
  return key;
}
let flushing = null;
export function flush() {
  // Two overlapping flushes can drop a row, so they are run one after another.
  flushing = (flushing || Promise.resolve()).then(doFlush, doFlush);
  return flushing;
}
async function doFlush() {
  if (!pendingRows.size) return;
  const batch = [...pendingRows.entries()]; pendingRows.clear();
  busy++;
  try {
    const put = batch.filter(([, v]) => !v.empty).map(([, v]) => rowOf(v.e));
    const del = batch.filter(([, v]) => v.empty).map(([k]) => k);
    try {
      if (put.length) await upsert("entries", put);
      for (const id of del) await go(`${REST}/entries?id=eq.${encodeURIComponent(id)}`, { method: "DELETE", headers: head() });
      listeners.saving && listeners.saving("");
    } catch (err) {
      // One bad row must not block the rest, so send them one at a time and
      // only keep the ones that failed for a reason worth retrying.
      let kept = 0, refused = 0, lastMsg = err.message;
      for (const [k, v] of batch) {
        try {
          if (v.empty) await go(`${REST}/entries?id=eq.${encodeURIComponent(k)}`, { method: "DELETE", headers: head() });
          else await upsert("entries", [rowOf(v.e)]);
        } catch (e2) {
          const permanent = e2.status === 400 || e2.status === 403 || e2.status === 409 || e2.status === 422;
          lastMsg = e2.message;
          if (permanent) { refused++; delete cache.entries[k]; }   // will never succeed; drop it
          else { pendingRows.set(k, v); kept++; }
        }
      }
      listeners.saving && listeners.saving(kept ? "Not saved" : "");
      if (refused) listeners.error && listeners.error(lastMsg);
      if (kept && !refused) listeners.error && listeners.error(lastMsg);
    }
  } finally { busy--; }
}


/* How far back to fetch hours. Keeps a long refresh from growing without end. */
function entriesFrom() {
  const cfg = cache && cache.cfg;
  const back = new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10);
  const start = (cfg && cfg.bllStart) || back;
  return start < back ? start : back;
}

/* ---------- a checklist tick is its own row, so two cannot collide ---------- */
export const tickStep = (aid, stepId, who) => work(async () => {
  await go(`${REST}/assignment_steps`, { method: "POST",
    headers: head({ Prefer: "resolution=merge-duplicates,return=minimal" }),
    body: JSON.stringify([{ assignment_id: aid, step_id: stepId, done_by: who || "" }]) });
  const a = cache.engagements[aid]; if (a) (a.done ??= {})[stepId] = { at: Date.now(), by: who };
});
export const untickStep = (aid, stepId) => work(async () => {
  await go(`${REST}/assignment_steps?assignment_id=eq.${encodeURIComponent(aid)}&step_id=eq.${encodeURIComponent(stepId)}`,
    { method: "DELETE", headers: head() });
  const a = cache.engagements[aid]; if (a && a.done) delete a.done[stepId];
});

/* ---------- a row hidden for one day, remembered for everyone ---------- */
export const hideRow = (person, day, rowKey, who) => work(async () => {
  await go(`${REST}/allocation_hidden`, { method: "POST",
    headers: head({ Prefer: "resolution=merge-duplicates,return=minimal" }),
    body: JSON.stringify([{ person, day, row_key: rowKey, hidden_by: who || "" }]) });
  (cache.hidden[`${person}|${day}`] ??= []).push(rowKey);
});
export const showRows = (person, day) => work(async () => {
  await go(`${REST}/allocation_hidden?person=eq.${encodeURIComponent(person)}&day=eq.${day}`,
    { method: "DELETE", headers: head() });
  delete cache.hidden[`${person}|${day}`];
});

/* ---------- one tenant's screenshot, fetched only when asked for ---------- */
export const tenantShot = async id => {
  const r = await sel("assignment_tenants", `select=screenshot&id=eq.${id}`);
  return (r[0] || {}).screenshot || "";
};

/* ---------- the task list behind the Allocation dropdowns ---------- */
export const taskList = () => (cache && cache.tasks) || [];
export const mapping = () => (cache && cache.mapping) || {};
export const mappingRows = () => (cache && cache.mapRows) || [];
export const saveMapping = (name, allocTask) => work(async () => {
  await go(`${REST}/task_mapping`, { method: "POST",
    headers: head({ Prefer: "resolution=merge-duplicates,return=minimal" }),
    body: JSON.stringify([{ task_name: name, alloc_task: allocTask }]) });
  cache.mapping[name] = allocTask;
  const row = cache.mapRows.find(x => x.task_name === name);
  if (row) row.alloc_task = allocTask; else cache.mapRows.push({ task_name: name, alloc_task: allocTask });
});
export const saveTaskRow = (id, patch) => rowUpdate("task_catalogue", id, patch);
export const addTaskRow  = row => rowInsert("task_catalogue", row);
export const dropTaskRow = id => rowDelete("task_catalogue", id);

/* ---------- meetings, tenants and add-ons on an assignment ---------- */
/* A date column can come back as a Date object; everything downstream
   compares plain YYYY-MM-DD strings. */
const DATE_FIELDS = ["due_date", "meet_date", "end_date", "entry_date"];
const normDates = o => {
  if (!o || typeof o !== "object") return o;
  const out = { ...o };
  for (const f of DATE_FIELDS) {
    if (!(f in out)) continue;
    const v = out[f];
    out[f] = !v ? null : (typeof v === "string" ? v.slice(0, 10) : new Date(v).toISOString().slice(0, 10));
  }
  return out;
};

const childAdd = (table, row, key, arr) => work(async () => {
  const r = await go(`${REST}/${table}`, { method: "POST",
    headers: head({ Prefer: "return=representation" }), body: JSON.stringify([row]) });
  const made = normDates(Array.isArray(r) ? r[0] : r);
  const a = cache.engagements[row.assignment_id];
  if (a) (a[arr] ??= []).push(made);
  return made;
});
const childSave = (table, id, patch, arr) => work(async () => {
  await go(`${REST}/${table}?id=eq.${id}`, { method: "PATCH",
    headers: head({ Prefer: "return=minimal" }), body: JSON.stringify(patch) });
  for (const a of Object.values(cache.engagements)) {
    const row = (a[arr] || []).find(x => x.id === id);
    if (row) Object.assign(row, normDates(patch));
  }
});
const childDrop = (table, id, arr) => work(async () => {
  await go(`${REST}/${table}?id=eq.${id}`, { method: "DELETE", headers: head() });
  for (const a of Object.values(cache.engagements))
    if (a[arr]) a[arr] = a[arr].filter(x => x.id !== id);
});

export const addExtraTask  = row => childAdd("assignment_tasks", row, "id", "extraTasks");
export const saveExtraTask = (id, p) => childSave("assignment_tasks", id, p, "extraTasks");
export const dropExtraTask = id => childDrop("assignment_tasks", id, "extraTasks");

export const addMeetingRow  = row => childAdd("assignment_meetings", row, "id", "meetings");
export const saveMeetingRow = (id, p) => childSave("assignment_meetings", id, p, "meetings");
export const dropMeetingRow = id => childDrop("assignment_meetings", id, "meetings");

export const addTenant  = row => childAdd("assignment_tenants", row, "id", "tenants");
export const saveTenant = (id, p) => childSave("assignment_tenants", id, p, "tenants");
export const dropTenant = id => childDrop("assignment_tenants", id, "tenants");

export const addAssignmentAddon = (aid, addonId) => work(async () => {
  await go(`${REST}/assignment_addons`, { method: "POST",
    headers: head({ Prefer: "return=minimal" }),
    body: JSON.stringify([{ assignment_id: aid, addon_id: addonId }]) });
  const a = cache.engagements[aid]; if (a) (a.addons ??= []).push(addonId);
});
export const dropAssignmentAddon = (aid, addonId) => work(async () => {
  await go(`${REST}/assignment_addons?assignment_id=eq.${encodeURIComponent(aid)}&addon_id=eq.${encodeURIComponent(addonId)}`,
    { method: "DELETE", headers: head() });
  const a = cache.engagements[aid]; if (a) a.addons = (a.addons || []).filter(x => x !== addonId);
});

/* ---------- the service package catalogue ---------- */
export async function loadCatalogue() {
  const [packages, phases, tasks, meetings] = await Promise.all([
    sel("packages", "select=*&order=ord"),
    sel("package_phases", "select=*&order=package_id,ord"),
    sel("package_tasks", "select=*&order=package_id,ord"),
    sel("package_meetings", "select=*&order=package_id,week")
  ]);
  cat = { packages, phases, tasks, meetings };
  return cat;
}
let cat = null;
export const catalogue = () => cat;

const rowUpdate = (table, id, patch) => work(async () => {
  await go(`${REST}/${table}?id=eq.${encodeURIComponent(id)}`, { method: "PATCH",
    headers: head({ Prefer: "return=minimal" }), body: JSON.stringify(patch) });
});
const rowInsert = (table, row) => work(async () => {
  const r = await go(`${REST}/${table}`, { method: "POST",
    headers: head({ Prefer: "return=representation" }), body: JSON.stringify([row]) });
  return Array.isArray(r) ? r[0] : r;
});
const rowDelete = (table, id) => work(async () => {
  await go(`${REST}/${table}?id=eq.${encodeURIComponent(id)}`, { method: "DELETE", headers: head() });
});

export const savePackage   = (id, patch) => rowUpdate("packages", id, patch);
export const addPackage    = row => rowInsert("packages", row);
export const removePackage = id => rowDelete("packages", id);

export const savePhase   = (id, patch) => rowUpdate("package_phases", id, patch);
export const addPhase    = row => rowInsert("package_phases", row);
export const removePhase = id => rowDelete("package_phases", id);

export const saveTask   = (id, patch) => rowUpdate("package_tasks", id, patch);
export const addTask    = row => rowInsert("package_tasks", row);
export const removeTask = id => rowDelete("package_tasks", id);

export const saveMeeting   = (id, patch) => rowUpdate("package_meetings", id, patch);
export const addMeeting    = row => rowInsert("package_meetings", row);
export const removeMeeting = id => rowDelete("package_meetings", id);

/* ---------- keep up with other people ---------- */
export function watch(handlers) {
  listeners = handlers || {};
  setInterval(async () => {
    if (!token() || pendingRows.size || busy) return;
    if (listeners.hold && listeners.hold()) return;
    try {
      const before = [Object.keys(cache?.entries || {}).length, Object.keys(cache?.engagements || {}).length,
                      Object.keys(cache?.users || {}).length].join();
      await load();
      const after = [Object.keys(cache.entries).length, Object.keys(cache.engagements).length,
                     Object.keys(cache.users).length].join();
      if (before !== after) listeners.reload && listeners.reload();
    } catch (e) {}
  }, 15000);
}
window.addEventListener("beforeunload", e => { if (pendingRows.size) { flush(); e.preventDefault(); e.returnValue = ""; } });
