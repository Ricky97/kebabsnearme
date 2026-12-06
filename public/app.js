// ---------- tiny helpers ----------
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => ymd(new Date());
const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEK = [1, 2, 3, 4, 5, 6, 0];
// Mid-century inks, ordered so the next free colour in a calendar looks clearly different from the last.
// tomato, teal, mustard, navy, rose, sky, plum, coral, charcoal
const COLORS = ['#c8553d', '#2f7d79', '#e0a73a', '#2e4a6b', '#c97a92', '#5b8fb9', '#7d4e7a', '#e58a5c', '#45403a'];

// Text colour with the best contrast on a given background.
function fg(hex) {
  const v = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4));
  return .2126 * v[0] + .7152 * v[1] + .0722 * v[2] > .215 ? '#2a221c' : '#fff';
}
// Shift codes: up to 3 letters, or an emoji.
const EMOJI = ['☀️', '🌅', '🌙', '🦉', '🏖️', '✈️', '🤒', '🏠', '💼', '🎓'];
const seg = new Intl.Segmenter();
const chars = (v, n) => [...seg.segment(v)].slice(0, n).map(x => x.segment).join('');
const emojiRow = () => `<div class="emoji-row" aria-label="Or use an emoji"><span>or</span>${EMOJI.map(e => `<button type="button" data-emoji="${e}" aria-label="Use ${e}">${e}</button>`).join('')}</div>`;
// Fill the code box next to a tapped emoji, and keep typed codes to 3 characters.
function wireCodes(root) {
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-emoji]'); if (!b) return;
    const box = b.closest('.shift-edit, form').querySelector('[name=code]');
    box.value = b.dataset.emoji; box.dispatchEvent(new Event('input', { bubbles: true }));
  });
  root.addEventListener('input', e => {
    if (e.target.name !== 'code') return;
    const v = chars(e.target.value, 3);
    if (v !== e.target.value) e.target.value = v;
  });
}
const ink = c => `--c:${c};--fg:${fg(c)}`;

// The toast is a popover, so it shows on top of an open dialog too.
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  if (t.showPopover) { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); }
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.classList.remove('show'); if (t.hidePopover && t.matches(':popover-open')) t.hidePopover(); }, 2600);
}

// ---------- account ----------
// The session token is kept as a plain string under "token" (the admin page reads it too).
let U = null; // the signed-in user, or null
const getToken = () => { try { return localStorage.getItem('token') || ''; } catch { return ''; } };
const setToken = t => { try { t ? localStorage.setItem('token', t) : localStorage.removeItem('token'); } catch {} };
function dropSession() { setToken(''); U = null; }

async function api(path, body) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body) headers['Content-Type'] = 'application/json';
  let res;
  try { res = await fetch('/api' + path, body ? { method: 'POST', headers, body: JSON.stringify(body) } : { headers }); }
  catch { const err = new Error("Can't reach the server. Check your connection."); err.status = 0; throw err; }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // The token stopped working (password changed on another phone, account deleted...).
    if (res.status === 401 && token && !path.startsWith('/auth/')) {
      dropSession();
      if (path !== '/me') setTimeout(() => { toast('You were signed out. Please sign in again.'); render(); }, 0);
    }
    const err = new Error(data.error || 'Something went wrong'); err.status = res.status; throw err;
  }
  return data;
}

// Old data from before accounts: "profile", "me:<calendarId>" and "secrets" on this phone.
function legacyMembers() {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k.startsWith('me:') && store.get(k, null)) out.push({ calendarId: k.slice(3), memberId: store.get(k, null) });
    }
  } catch {}
  return out;
}
const hasLegacy = () => !!store.get('profile', null) || legacyMembers().length > 0;

// After signing up or in: link old calendar spots to the account, move private titles over, then forget the old keys.
async function migrateLegacy() {
  if (!U || !hasLegacy()) return 0;
  let linked = 0;
  for (const { calendarId, memberId } of legacyMembers()) {
    try { await api(`/g/${calendarId}/op`, { type: 'claimMember', memberId }); linked++; } catch {}
  }
  const sec = store.get('secrets', {});
  if (Object.keys(sec).length) { try { U = (await api('/me', { secrets: sec })).user; } catch {} }
  if (linked) { try { U = (await api('/me')).user; } catch {} }
  try {
    for (const k of Object.keys(localStorage)) if (k === 'profile' || k === 'secrets' || k.startsWith('me:')) localStorage.removeItem(k);
  } catch {}
  S.me = null;
  return linked;
}

// Signed in (new account, password or code). Link old data, then carry on where they were.
async function signedIn({ token, user }) {
  setToken(token); U = user;
  const linked = await migrateLegacy();
  if (groupId && S.claim) {
    const memberId = S.claim; S.claim = null;
    await refresh(true, true);
    if (!me()) {
      try { await api(`/g/${groupId}/op`, { type: 'claimMember', memberId }); addCalendar(groupId, S.group?.name); }
      catch (e) { toast(e.message); }
    }
  }
  if (groupId) await refresh(true, true);
  return linked;
}
function addCalendar(id, name) {
  if (U && !U.calendars.some(c => c.id === id)) U.calendars.push({ id, name: name || 'Calendar' });
}
async function saveMe(changes) {
  U = (await api('/me', changes)).user;
  return U;
}

// ---------- schedule logic ----------
function mondayOf(s) { const d = parse(s); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; }

function ruleOn(r, ds, dow) {
  if (ds < r.from || (r.until && ds > r.until) || !r.days.includes(dow)) return false;
  if (r.every > 1) {
    const weeks = Math.round((mondayOf(ds) - mondayOf(r.from)) / 6048e5);
    return weeks % r.every === 0;
  }
  return true;
}

// What a member has on a given day. A shift set on a day replaces their recurring schedule.
function entries(m, ds) {
  const tid = m.shifts[ds];
  if (tid) {
    const t = m.shiftTypes.find(t => t.id === tid);
    if (t) return [{ ...t, kind: 'shift' }];
  }
  const dow = parse(ds).getDay();
  return m.recurring.filter(r => ruleOn(r, ds, dow)).map(r => ({
    code: r.label.slice(0, 4), name: r.label, start: r.start, end: r.end,
    color: m.color, off: false, kind: 'rule',
  }));
}
// Life events on a day (all-day first, then by start time). Multi-day events cover every day up to "until".
const eventsOn = (m, ds) => (m.events || []).filter(e => e.date <= ds && ds <= (e.until || e.date))
  .sort((a, b) => (a.start || '').localeCompare(b.start || ''));
const isFree = (m, ds) => entries(m, ds).every(e => e.off) && !eventsOn(m, ds).some(e => e.busy);
// Private event titles are saved on your account (or this phone if signed out); friends see "Busy".
const secrets = () => (U ? U.secrets || {} : store.get('secrets', {}));
async function setSecret(id, title) {
  if (U) return saveMe({ secrets: { [id]: title || null } });
  const sec = store.get('secrets', {});
  if (title) sec[id] = title; else delete sec[id];
  store.set('secrets', sec);
}
const evTitle = (m, e) => (e.private && m.id === me()?.id ? secrets()[e.id] || 'Busy' : e.title);
const evTime = e => (e.start ? `${e.start}–${e.end}` : 'All day');
const fmtDay = ds => parse(ds).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const hours = e => (e.start && e.end ? `${e.start}–${e.end}` : 'All day');
// 09:00–17:30 -> 9–17:30, to fit in a calendar cell
const shortHours = e => [e.start, e.end].map(t => t.replace(/^0/, '').replace(/:00$/, '')).join('–');
// "Alice", "Alice and Bob", "Alice, Bob and 3 more" (escaped)
const namesList = names => {
  const n = names.map(esc);
  if (n.length <= 3) return n.length > 1 ? `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}` : n[0] || '';
  return `${n.slice(0, 2).join(', ')} and ${n.length - 2} more`;
};
const dayList = days => days.slice().sort((a, b) => WEEK.indexOf(a) - WEEK.indexOf(b)).map(d => DOW[d]).join(', ');

// ---------- profile (lives on this phone, copied into each calendar you join) ----------
function defaultShiftTypes() {
  return [
    { id: rid(), code: 'D', name: 'Day', start: '07:00', end: '15:00', color: '#e0a73a', off: false },
    { id: rid(), code: 'A', name: 'Afternoon', start: '15:00', end: '23:00', color: '#d9703c', off: false },
    { id: rid(), code: 'N', name: 'Night', start: '23:00', end: '07:00', color: '#2e4a6b', off: false },
    { id: rid(), code: 'L', name: 'Leave', start: '', end: '', color: '#2f7d79', off: true },
  ];
}
// Starts 12 weeks back (a whole number of 1, 2, 3 and 4 week cycles from this week),
// so the earlier days of this month show your hours too and "every 2 weeks" still counts from this week.
const ruleStart = () => { const d = mondayOf(today()); d.setDate(d.getDate() - 84); return ymd(d); };
const defaultRule = () => ({ id: rid(), label: 'Work', days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00', every: 1, from: ruleStart(), until: '' });
// Your profile is the signed-in user. Signed out, an old profile from before accounts may still be on this phone.
const getProfile = () => U || store.get('profile', null);
function profileFrom(m) {
  const kind = m.kind || (m.recurring.length ? 'office' : 'shift');
  return { name: m.name, color: m.color, kind, shiftTypes: m.shiftTypes, recurring: m.recurring };
}
const HOURS_OPS = ['saveShiftType', 'deleteShiftType', 'saveRule', 'deleteRule'];

// ---------- state ----------
const groupId = (location.pathname.match(/^\/g\/([A-Za-z0-9]+)/) || [])[1];
const now = new Date();
const S = {
  group: null,
  year: now.getFullYear(), month: now.getMonth(),
  selected: today(),
  me: groupId ? store.get('me:' + groupId, null) : null,
  view: groupId ? store.get('view:' + groupId, 'me') : 'me', // 'me' or 'all'
  hidden: new Set(groupId ? store.get('hidden:' + groupId, []) : []),
  paint: undefined, // undefined = not editing, null = eraser, string = shift type id
  wiz: null,        // onboarding: { step, draft }
  peek: false,      // looking at a calendar without joining
  signin: null,     // sign-in screen: { mode: 'password' | 'code', error, field }
  claim: null,      // member to link to the account once signed in
};
// "You" in a calendar: the member linked to your account. Signed out, the old per-phone key.
const me = () => (U ? S.group?.members.find(m => m.userId === U.id) : S.group?.members.find(m => m.id === S.me));
const setView = v => { S.view = v; store.set('view:' + groupId, v); };

// Saves can overlap when you tap quickly. Only the last reply updates the screen,
// so an older reply never hides a day you've just tapped.
let pending = 0;
async function op(body) {
  pending++;
  try {
    const { group, result } = await api(`/g/${groupId}/op`, body);
    if (pending === 1) {
      S.group = group;
      const m = me();
      // Keep the account's hours in step, so the next calendar you join starts with them.
      if (m && body.memberId === m.id && HOURS_OPS.includes(body.type)) {
        if (U) saveMe({ shiftTypes: m.shiftTypes, recurring: m.recurring }).catch(() => {});
        else if (store.get('profile', null)) store.set('profile', profileFrom(m));
      }
      render();
    }
    return result;
  } catch (e) { toast(e.message); if (pending === 1) refresh(true); }
  finally { pending--; }
}

async function refresh(force, silent) {
  if (!groupId || (document.hidden && !force) || refresh.busy || drag || (pending && !force)) return;
  refresh.busy = true;
  try {
    S.group = await api('/g/' + groupId);
    const recent = store.get('recent', []).filter(r => r.id !== groupId);
    store.set('recent', [{ id: groupId, name: S.group.name }, ...recent].slice(0, 8));
    if (!U && S.me && !S.group.members.some(m => m.id === S.me)) { S.me = null; store.set('me:' + groupId, null); }
    if (me()) addCalendar(groupId, S.group.name);
    if (!silent && !S.wiz && !S.signin) render();
    if (!silent && new URLSearchParams(location.search).has('join') && !me() && U) {
      history.replaceState(null, '', location.pathname);
      joinGroup(groupId);
    }
  } catch (e) {
    if (!S.group) $('#app').innerHTML = e.status === 404
      ? `<section class="card" style="margin-top:20px"><h1>Calendar not found</h1><p class="muted" style="margin:8px 0 18px">This link doesn't work. It may have a typo, or the calendar was deleted. Ask the friend who sent it, or start a new one.</p><a class="btn primary" href="/">Go to my calendars</a></section>`
      : `<section class="card" style="margin-top:20px"><h1>Can't load this calendar</h1><p class="muted" style="margin:8px 0 18px">${esc(e.message)}</p><button class="btn primary" onclick="location.reload()">Try again</button></section>`;
  } finally { refresh.busy = false; }
}

// ---------- routing ----------
function render() {
  if (S.wiz) return renderWizard();
  if (S.signin) return renderSignin();
  if (!groupId) return U ? renderHome() : renderLanding();
  if (!S.group) return;
  if (!me() && !S.peek) return renderInvite();
  renderCalendar();
}

// ---------- landing (signed out) ----------
const showMigrate = () => !U && hasLegacy() && !sessionStorage.getItem('migrate-later');
function migrateCard() {
  return `<section class="card migrate">
    <span class="kicker">New: accounts</span>
    <h2>Make an account so your calendar works on all your devices</h2>
    <p class="muted">It takes a minute. Your name, colour and hours are already filled in.</p>
    <div class="stack"><button class="btn primary block" data-act="migrate">Make my account</button>
      <button class="btn block" data-act="signin">I already have an account</button>
      <button class="btn quiet block" data-act="migrate-later">Not now</button></div>
  </section>`;
}

function renderLanding() {
  const recent = store.get('recent', []);
  const nudge = showMigrate();
  $('#app').innerHTML = `
    ${nudge ? `<div style="padding-top:14px">${migrateCard()}</div>` : `
    <section class="hero">
      <div class="sun" aria-hidden="true"></div>
      <h1>See who's on.<br><em>See who's free.</em></h1>
      <p>A shared calendar for friends who work shifts, office hours, or anything in between.</p>
      <ol class="how"><li>Create your profile</li><li>Set your working hours</li><li>Join a shared calendar</li></ol>
      <button class="btn primary block" data-act="start">Get started</button>
      <p class="signin-line">Already have an account? <button class="btn quiet small" data-act="signin">Sign in</button></p>
    </section>`}
    ${recentList(recent)}
    <p class="fine">${hasLegacy() ? 'Your old profile is only on this phone. An account keeps it safe.' : 'Make an account once. Then sign in on any phone.'}</p>`;
}

function recentList(list, title = 'Your calendars') {
  if (!list.length) return '';
  return `<section class="card" style="margin-top:18px"><h3>${title}</h3><div class="list">${list.map(r => `<a class="item" href="/g/${esc(r.id)}"><span class="grow name">${esc(r.name)}</span><span class="go">Open ›</span></a>`).join('')}</div></section>`;
}

// ---------- home (signed in) ----------
function renderHome() {
  const p = U;
  const mine = U.calendars || [];
  // Calendars opened on this phone but not linked to the account still show up.
  const list = [...mine, ...store.get('recent', []).filter(r => !mine.some(c => c.id === r.id))];
  $('#app').innerHTML = `
    <header class="appbar"><div class="title"><b>Hi, ${esc(p.name)}</b><small>${kindLabel(p)}</small></div><button class="btn small" data-act="account">My account</button></header>
    ${recentList(list)}
    ${joinOrCreate(!list.length)}`;
  wireJoinOrCreate();
}
const kindLabel = p => p.kind === 'office' ? (p.recurring[0] ? `${dayList(p.recurring[0].days)} · ${p.recurring[0].start}–${p.recurring[0].end}` : 'Set hours') : p.kind === 'none' ? 'Not working' : 'Works shifts';

function joinOrCreate(first) {
  return `<section class="card" ${first ? '' : 'style="margin-top:14px"'}>
    <h3>Start a new calendar</h3>
    <p class="muted small">Then send the link to your friends.</p>
    <form id="create"><label for="gname">Calendar name</label><input id="gname" placeholder="e.g. The crew" maxlength="50" required>
      <button class="btn primary block" style="margin-top:14px">Create and join</button></form>
    <div class="or">or</div>
    <h3>Join a friend's calendar</h3>
    <form id="joinlink"><label for="glink">Paste the link they sent you</label><input id="glink" placeholder="https://…/g/…" autocomplete="off" required>
      <button class="btn block" style="margin-top:14px">Join</button></form>
  </section>`;
}
function wireJoinOrCreate() {
  $('#create').onsubmit = async e => {
    e.preventDefault();
    const btn = e.target.querySelector('button'); btn.disabled = true;
    try { const g = await api('/g', { name: $('#gname').value }); await joinGroup(g.id); }
    catch (err) { toast(err.message); btn.disabled = false; }
  };
  $('#joinlink').onsubmit = e => {
    e.preventDefault();
    const v = $('#glink').value.trim();
    const id = (v.match(/\/g\/([A-Za-z0-9]{8,32})/) || v.match(/^([A-Za-z0-9]{8,32})$/) || [])[1];
    if (!id) return toast("That doesn't look like a calendar link");
    location.href = `/g/${id}?join=1`;
  };
}

// Add your profile to a calendar (linked to your account) and open it.
async function joinGroup(id) {
  const p = getProfile();
  if (!p) return startWizard();
  try {
    const { result } = await api(`/g/${id}/op`, { type: 'addMember', name: p.name, color: p.color, kind: p.kind, shiftTypes: p.shiftTypes, recurring: p.recurring });
    if (!U) store.set('me:' + id, result);
    store.set('view:' + id, 'me');
    store.set('fresh:' + id, true);
    if (id === groupId) { S.me = result; S.view = 'me'; S.wiz = null; S.peek = false; await refresh(true); scrollTo(0, 0); welcome(); }
    else location.href = '/g/' + id;
  } catch (err) { toast(err.message); render(); }
}

// First time in a calendar: shift workers go straight to marking their days.
function welcome() {
  if (!store.get('fresh:' + groupId, false) || !me()) return;
  store.set('fresh:' + groupId, false);
  const m = me();
  if ((m.kind || 'shift') === 'shift') { startPaint(); render(); }
  else toast(`You're in. This is your calendar.`);
}
const isShifty = m => (m.kind || 'shift') === 'shift';
// Shift types in the order the marking bar shows them. Office hours and not working: days off (Leave) first.
const paintTypes = m => (isShifty(m) ? m.shiftTypes : [...m.shiftTypes.filter(t => t.off), ...m.shiftTypes.filter(t => !t.off)]);
function startPaint() {
  S.paint = paintTypes(me())[0]?.id ?? null;
  S.year = parse(S.selected).getFullYear(); S.month = parse(S.selected).getMonth();
}

// ---------- invite (opened a shared link, not joined yet) ----------
function renderInvite() {
  const g = S.group;
  $('#app').innerHTML = `
    <header class="appbar"><a class="icon-btn" href="/" aria-label="Home">‹</a><span class="grow"></span></header>
    ${showMigrate() ? migrateCard() : ''}
    <section class="card">
      <span class="kicker">You're invited</span>
      <h1 style="font-size:32px;margin:6px 0 8px">${esc(g.name)}</h1>
      <p class="muted">${g.members.length ? `${namesList(g.members.map(m => m.name))} ${g.members.length === 1 ? 'shares' : 'share'} their hours here.` : 'Nobody has joined yet. Be the first.'}</p>
      <div style="margin-top:20px;display:grid;gap:10px">
        ${U ? `<button class="btn primary block" data-act="join-as">Join as ${esc(U.name)}</button><p class="muted small" style="text-align:center">Signed in as ${esc(U.username)}. <button class="btn quiet small" data-act="account">My account</button></p>`
            : `<button class="btn primary block" data-act="start">Join this calendar</button><p class="muted small" style="text-align:center">Takes a minute. Add your name and hours, and you're in.</p>
               <p class="signin-line">Already have an account? <button class="btn quiet small" data-act="signin">Sign in</button></p>`}
      </div>
    </section>
    ${g.members.length ? `<section class="card"><h3>Already in this calendar?</h3><p class="muted small">Tap your name to use it on this phone.</p>
      <div class="list">${g.members.map(m => `<button class="item" data-claim="${m.id}"><span class="dot" style="--c:${m.color}"></span><span class="grow name">${esc(m.name)}</span><span class="go">That's me ›</span></button>`).join('')}</div></section>` : ''}
    ${g.members.length ? `<p style="text-align:center;margin-top:14px"><button class="btn quiet" data-act="peek">Just have a look first</button></p>` : ''}`;
}

// ---------- onboarding ----------
// New account. Prefilled from an old profile on this phone, or from the calendar spot being claimed.
function startWizard(from) {
  const p = from || store.get('profile', null);
  const used = new Set((S.group?.members || []).map(m => m.color));
  const base = {
    name: '', color: COLORS.find(c => !used.has(c)) || COLORS[0], kind: 'shift',
    shiftTypes: defaultShiftTypes(), recurring: [defaultRule()],
  };
  const draft = p ? { ...base, ...structuredClone({ name: p.name, color: p.color, kind: p.kind || 'shift', shiftTypes: p.shiftTypes, recurring: p.recurring }) } : base;
  if (!draft.shiftTypes?.length) draft.shiftTypes = defaultShiftTypes();
  if (!draft.recurring?.length) draft.recurring = [defaultRule()];
  draft.username = ''; draft.password = '';
  S.signin = null;
  S.wiz = { step: 1, draft, error: null, field: null };
  render(); scrollTo(0, 0);
}

// A password box with a Show button, so people can check what they typed.
const pwField = (id, name, label, auto, hint = '') => `<label for="${id}">${label}</label>
  <div class="pw"><input id="${id}" name="${name}" type="password" autocomplete="${auto}" minlength="6" required autocapitalize="off" spellcheck="false">
  <button type="button" class="btn quiet small" data-showpw="${id}" aria-pressed="false">Show</button></div>${hint ? `<p class="field-hint">${hint}</p>` : ''}`;
const errBox = msg => (msg ? `<p class="form-error" role="alert">${esc(msg)}</p>` : '');
const USER_RE = /^[a-z0-9_.-]{3,24}$/;

// ---------- sign in ----------
function startSignin(mode = 'password', note = '') {
  S.signin = { mode, error: null, note };
  S.wiz = null; closeDialog();
  render(); scrollTo(0, 0);
}

function renderSignin() {
  const s = S.signin;
  const body = s.mode === 'code' ? `
    <form id="sf"><span class="kicker">Welcome back</span><h1>Sign in with a code</h1>
      <p class="lede">On a phone where you're signed in, open <b>My account</b> and tap <b>Get a sign-in code</b>. Then type the code here.</p>
      ${errBox(s.error)}
      <label for="scode">Code</label>
      <input id="scode" name="signcode" class="code-input" maxlength="6" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" placeholder="ABC123" required ${s.error ? 'aria-invalid="true"' : ''}>
      <div class="wiz-actions"><button class="btn primary">Sign in</button></div>
    </form>
    <div class="or">or</div>
    <button class="btn block" data-act="signin-password">Use my username and password</button>`
  : `
    <form id="sf"><span class="kicker">Welcome back</span><h1>Sign in</h1>
      ${s.note ? `<p class="lede">${esc(s.note)}</p>` : ''}
      ${errBox(s.error)}
      <label for="suser">Username</label>
      <input id="suser" name="username" autocomplete="username" autocapitalize="off" spellcheck="false" required ${s.error ? 'aria-invalid="true"' : ''}>
      ${pwField('spass', 'password', 'Password', 'current-password')}
      <div class="wiz-actions"><button class="btn primary">Sign in</button></div>
    </form>
    <div class="or">or</div>
    <button class="btn block" data-act="signin-code">Sign in with a code from your other phone</button>`;
  $('#app').innerHTML = `<div class="wiz">
    <header class="appbar"><button class="icon-btn" data-act="signin-cancel" aria-label="Back">‹</button><span class="grow"></span></header>
    <section class="card">${body}</section>
    <p class="signin-line">New here? <button class="btn quiet small" data-act="start">Make an account</button></p></div>`;
  const f = $('#sf');
  (f.username || f.signcode).focus();
  f.onsubmit = async e => {
    e.preventDefault();
    const btn = f.querySelector('.btn.primary'); btn.disabled = true; btn.textContent = 'Signing in…';
    try {
      const out = s.mode === 'code'
        ? await api('/auth/code', { code: f.signcode.value.trim().toUpperCase() })
        : await api('/auth/login', { username: f.username.value.trim().toLowerCase(), password: f.password.value });
      S.signin = null;
      $('#app').innerHTML = '<p class="muted" style="padding:40px 4px">Loading your calendars…</p>';
      const linked = await signedIn(out);
      toast(linked ? `Welcome back, ${U.name}. Your calendars are linked.` : `Welcome back, ${U.name}`);
      render(); scrollTo(0, 0);
    } catch (err) {
      s.error = err.status === 0 ? err.message : err.message || 'That did not work. Try again.';
      const keep = s.mode === 'password' ? f.username.value : '';
      render();
      if (keep) { $('#suser').value = keep; $('#spass').focus(); }
    }
  };
}

function renderWizard() {
  const { step, draft: d, error, field } = S.wiz;
  const names = ['Profile', 'Working hours', 'Join calendar'];
  const steps = `<div class="steps" aria-label="Step ${step} of 3">${names.map((n, i) => `<div class="${i < step ? 'done' : ''} ${i + 1 === step ? 'now' : ''}"><i></i><span>${n}</span></div>`).join('')}</div>`;
  let body = '';
  if (step === 1) {
    const userErr = field === 'username' ? error : null;
    body = `<form id="wf" novalidate><span class="kicker">Step 1 of 3</span><h1>Create your profile</h1><p class="lede">This is how your friends will see you.</p>
      ${field ? '' : errBox(error)}
      <label for="wname">Your name</label><input id="wname" name="name" value="${esc(d.name)}" maxlength="24" autocomplete="given-name" required ${field === 'name' ? 'aria-invalid="true"' : ''}>
      ${field === 'name' ? errBox(error) : ''}
      <label for="wuser">Pick a username</label>
      <input id="wuser" name="username" value="${esc(d.username)}" maxlength="24" autocomplete="username" autocapitalize="off" spellcheck="false" required ${userErr ? 'aria-invalid="true"' : ''} aria-describedby="wuser-hint">
      ${userErr ? errBox(userErr) : ''}
      <p class="field-hint" id="wuser-hint">You'll use this to sign in on other devices. Letters, numbers, dots, dashes or _.</p>
      ${pwField('wpass', 'password', 'Pick a password', 'new-password', 'At least 6 characters.')}
      ${field === 'password' ? errBox(error) : ''}
      <label>Your colour</label><div class="colors">${COLORS.map(c => `<label><input type="radio" name="color" value="${c}" ${c === d.color ? 'checked' : ''}><span style="--c:${c}" aria-label="${c}"></span></label>`).join('')}</div>
      <label>How do you work?</label>
      <div class="choice">
        ${[['shift', 'Shifts', 'Days, afternoons, nights. Changes week to week.'], ['office', 'Set hours', 'Same hours most weeks, like 9 to 5.'], ['none', 'Not working', 'Student, between jobs, or retired.']]
          .map(([v, t, s]) => `<label><input type="radio" name="kind" value="${v}" ${d.kind === v ? 'checked' : ''}><span><b>${t}</b><small>${s}</small></span></label>`).join('')}
      </div>
      <div class="wiz-actions"><button type="button" class="btn" data-wiz="cancel">Cancel</button><button class="btn primary">Next</button></div></form>`;
  } else if (step === 2) {
    let inner;
    if (d.kind === 'shift') {
      inner = `<h1>Set your shift times</h1><p class="lede">Check these match your roster. You'll mark which days you work once you're in.</p>
        ${d.shiftTypes.map((t, i) => `<div class="shift-edit" data-i="${i}">
          <div class="top"><div style="width:84px"><label>Shows as</label><input name="code" value="${esc(t.code)}" maxlength="12" required aria-label="Shows as on the calendar"></div>
            <div class="grow"><label>Name</label><input name="sname" value="${esc(t.name)}" maxlength="30" required></div>
            <button type="button" class="icon-btn" data-rm="${i}" aria-label="Remove ${esc(t.name)}">✕</button></div>
          ${emojiRow()}
          <div class="times" ${t.start ? '' : 'hidden'}><div><label>Starts</label><input type="time" name="start" value="${t.start || '09:00'}"></div><div><label>Ends</label><input type="time" name="end" value="${t.end || '17:00'}"></div></div>
          <div class="checks"><label class="check"><input type="checkbox" name="allday" ${t.start ? '' : 'checked'}> All day</label>
          <label class="check"><input type="checkbox" name="off" ${t.off ? 'checked' : ''}> Day off</label></div>
        </div>`).join('')}
        <button type="button" class="btn small" style="margin-top:12px" data-wiz="addshift">+ Add a shift</button>`;
    } else if (d.kind === 'office') {
      const r = d.recurring[0] || (d.recurring[0] = defaultRule());
      inner = `<h1>Set your working hours</h1><p class="lede">You only do this once. Mark leave or changes on the calendar later.</p>
        <label>Days</label><div class="days">${WEEK.map(n => `<label><input type="checkbox" name="d" value="${n}" ${r.days.includes(n) ? 'checked' : ''}><span>${DOW[n].slice(0, 2)}</span></label>`).join('')}</div>
        <div class="row"><div class="grow"><label for="rs">Start</label><input id="rs" type="time" name="start" value="${r.start}"></div><div class="grow"><label for="re">Finish</label><input id="re" type="time" name="end" value="${r.end}"></div></div>
        <label for="rev">Repeats</label><select id="rev" name="every">${[1, 2, 3, 4].map(n => `<option value="${n}" ${r.every === n ? 'selected' : ''}>${n === 1 ? 'Every week' : `Every ${n} weeks`}</option>`).join('')}</select>`;
    } else {
      inner = `<h1>No hours to set</h1><p class="lede">You'll show as free every day. If you pick up a shift or go away, mark it on the calendar.</p>`;
    }
    body = `<form id="wf"><span class="kicker">Step 2 of 3</span>${inner}
      ${errBox(error)}
      <p class="field-hint" style="margin-top:18px">Next we make your account, so you can sign in on any phone.</p>
      <div class="wiz-actions"><button type="button" class="btn" data-wiz="back">Back</button><button class="btn primary">Create my account</button></div></form>`;
  } else {
    const g = S.group;
    body = `<span class="kicker">Step 3 of 3</span><h1>Join a shared calendar</h1>
      <p class="done-note">Your account is ready. You're signed in as <b>${esc(U.username)}</b>.</p>
      ${g ? `<p class="lede" style="margin-top:18px">You're joining <b style="color:var(--ink)">${esc(g.name)}</b>. Everyone there will see your hours.</p>
        <div class="wiz-actions"><button type="button" class="btn" data-wiz="later">Not now</button><button class="btn primary" data-wiz="join">Join calendar</button></div>`
      : `<div style="margin-top:14px">${joinOrCreate(true).replace('class="card"', 'class=""')}</div>
        <div class="wiz-actions"><span class="grow"></span><button type="button" class="btn quiet" data-wiz="later">Do this later</button></div>`}`;
  }
  $('#app').innerHTML = `<div class="wiz">${steps}<section class="card">${body}</section></div>`;
  if (step === 3 && !S.group) wireJoinOrCreate();
  const f = $('#wf');
  if (f) {
    f.onsubmit = e => {
      e.preventDefault();
      if (!readStep()) return;
      if (S.wiz.step === 2) return register(f.querySelector('.btn.primary'));
      S.wiz.step++; S.wiz.error = S.wiz.field = null; render(); scrollTo(0, 0);
    };
    f.querySelectorAll('[name=allday]').forEach(c => c.onchange = () => { c.closest('.shift-edit').querySelector('.times').hidden = c.checked; });
    if (step === 1) {
      f.password.value = d.password || '';
      const focus = field === 'username' ? f.username : field === 'password' ? f.password : !d.name ? f.name : null;
      focus?.focus();
    }
  }
}

// End of step 2: make the account with the whole profile, then step 3 runs signed in.
async function register(btn) {
  const d = S.wiz.draft;
  btn.disabled = true; btn.textContent = 'Making your account…';
  try {
    const out = await api('/auth/register', { username: d.username, password: d.password, name: d.name, color: d.color, kind: d.kind, shiftTypes: d.shiftTypes, recurring: d.recurring });
    const claimed = !!S.claim;
    const linked = await signedIn(out);
    d.password = '';
    // Already in this calendar (claimed an old spot): skip step 3.
    if (groupId && me()) { S.wiz = null; toast(`You're in, ${U.name}. Your account is ready.`); render(); return welcome(); }
    if (!groupId && (linked || claimed)) { S.wiz = null; toast('Your account is ready. Your calendars are linked.'); return render(); }
    S.wiz.step = 3; S.wiz.error = S.wiz.field = null; render(); scrollTo(0, 0);
  } catch (err) {
    if (err.status === 409 || /username/i.test(err.message)) {
      S.wiz.step = 1; S.wiz.field = 'username';
      S.wiz.error = err.status === 409 ? 'That username is taken. Try another one.' : err.message;
    } else if (/password/i.test(err.message)) {
      S.wiz.step = 1; S.wiz.field = 'password'; S.wiz.error = err.message;
    } else { S.wiz.error = err.message; S.wiz.field = null; }
    render(); scrollTo(0, 0);
  }
}

// Copy the current step's inputs into the draft. Returns false if something's missing.
function readStep() {
  const f = $('#wf'), d = S.wiz.draft;
  if (S.wiz.step === 1) {
    d.name = f.name.value.trim(); d.color = f.color.value; d.kind = f.kind.value;
    d.username = f.username.value.trim().toLowerCase(); d.password = f.password.value;
    const bad = (field, msg) => { S.wiz.field = field; S.wiz.error = msg; render(); return false; };
    if (!d.name) return bad('name', 'Add your name.');
    if (d.username.length < 3) return bad('username', 'Your username needs at least 3 characters.');
    if (!USER_RE.test(d.username)) return bad('username', 'Use only letters, numbers, dots, dashes or _. No spaces.');
    if (d.password.length < 6) return bad('password', 'Your password needs at least 6 characters.');
    S.wiz.error = S.wiz.field = null;
  }
  if (S.wiz.step === 2 && d.kind === 'shift') {
    d.shiftTypes = [...f.querySelectorAll('.shift-edit')].map(el => {
      const t = d.shiftTypes[el.dataset.i], q = n => el.querySelector(`[name=${n}]`);
      const all = q('allday').checked;
      return { ...t, code: q('code').value.trim().toUpperCase(), name: q('sname').value.trim(), start: all ? '' : q('start').value, end: all ? '' : q('end').value, off: q('off').checked };
    });
    if (!d.shiftTypes.length) return toast('Add at least one shift'), false;
  }
  if (S.wiz.step === 2 && d.kind === 'office') {
    const r = d.recurring[0];
    r.days = [...f.querySelectorAll('[name=d]:checked')].map(i => +i.value);
    r.start = f.start.value; r.end = f.end.value; r.every = +f.every.value;
    if (!r.days.length) return toast('Pick at least one day'), false;
  }
  if (S.wiz.step === 2) {
    if (d.kind === 'office') d.recurring = d.recurring.slice(0, 1); else d.recurring = [];
  }
  return true;
}

// ---------- calendar ----------
function renderCalendar() {
  const g = S.group, you = me();
  const painting = S.paint !== undefined && you;
  const view = you ? S.view : 'all';
  const visible = painting || view === 'me' ? [you] : g.members.filter(m => !S.hidden.has(m.id));
  const single = visible.length === 1 ? visible[0] : null;

  // month grid: Monday start
  const first = new Date(S.year, S.month, 1);
  const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
  const last = new Date(S.year, S.month + 1, 0);
  const cells = Math.ceil(((first.getDay() + 6) % 7 + last.getDate()) / 7) * 7;
  const short = shortNames(g.members);

  let grid = '';
  for (let i = 0; i < cells; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const ds = ymd(d);
    const cls = ['cell', d.getMonth() !== S.month && 'other', ds === today() && 'today', ds === S.selected && !painting && 'sel'].filter(Boolean).join(' ');
    let inner = '';
    if (single) {
      const e = entries(single, ds)[0];
      if (e) inner = e.kind === 'rule'
        ? `<div class="big hrs" style="${ink(e.color)}" title="${esc(e.name)} ${esc(hours(e))}">${shortHours(e)}</div>`
        : `<div class="big ${e.off ? 'offday' : ''}" style="${ink(e.color)}">${esc(e.code)}</div>`;
      const evs = painting ? [] : eventsOn(single, ds);
      inner += evs.slice(0, 2).map(ev => `<span class="ev">${esc(evTitle(single, ev))}</span>`).join('') + (evs.length > 2 ? `<span class="more">+${evs.length - 2}</span>` : '');
    } else {
      const pills = [];
      for (const m of visible) for (const e of entries(m, ds)) {
        pills.push(`<span class="pill ${e.off ? 'offday' : ''}" style="--c:${m.color}">${esc(short[m.id])} ${esc(e.kind === 'rule' ? e.name.slice(0, 1).toUpperCase() : e.code)}</span>`);
      }
      for (const m of visible) for (const ev of eventsOn(m, ds)) {
        pills.push(`<span class="pill evp" style="--c:${m.color}">${esc(short[m.id])} ${esc(evTitle(m, ev))}</span>`);
      }
      inner = `<div class="pills">${pills.slice(0, 4).join('')}${pills.length > 4 ? `<span class="more">+${pills.length - 4}</span>` : ''}</div>`;
    }
    grid += `<button class="${cls}" data-day="${ds}" aria-label="${d.toDateString()}"><span class="num">${d.getDate()}</span>${inner}</button>`;
  }

  // month totals for one person, like "N 4 · D 2"
  let tally = '';
  if (single) {
    const counts = new Map();
    for (let day = 1; day <= last.getDate(); day++) {
      for (const e of entries(single, ymd(new Date(S.year, S.month, day)))) {
        const k = e.code + e.color; const c = counts.get(k) || { e, n: 0 }; c.n++; counts.set(k, c);
      }
    }
    tally = [...counts.values()].map(({ e, n }) => `<span class="tally"><span class="badge ${e.off ? 'offday' : ''}" style="${ink(e.color)}">${esc(e.code)}</span>${n} ${n === 1 ? 'day' : 'days'}</span>`).join('');
  }

  // day panel
  const sel = parse(S.selected);
  const daysAway = Math.round((sel - parse(today())) / 864e5);
  const when = daysAway === 0 ? 'Today' : daysAway === 1 ? 'Tomorrow' : daysAway === -1 ? 'Yesterday' : daysAway > 0 ? `In ${daysAway} days` : `${-daysAway} days ago`;
  const free = visible.filter(m => isFree(m, S.selected));
  const freeLine = visible.length < 2 ? '' :
    free.length === visible.length ? '<b>Everyone is free</b>' :
    free.length ? `Free: <b>${free.map(m => esc(m.name)).join(', ')}</b>` : 'Nobody is free';
  const rows = visible.map(m => {
    const es = entries(m, S.selected);
    const mine = m.id === me()?.id;
    const many = visible.length > 1;
    const who = many ? `${esc(m.name)} · ` : '';
    // With more than one person, lead with who it is, so "who's free" reads down the list.
    const body = es.length ? es.map(e => `<span class="badge ${e.off ? 'offday' : ''}" style="${ink(e.color)}">${esc(e.code)}</span><div class="grow">${many
        ? `<div class="name">${esc(m.name)}</div><div class="meta">${esc(e.name)} · ${esc(hours(e))}</div>`
        : `<div class="name">${esc(e.name)}</div><div class="meta">${esc(hours(e))}</div>`}</div>`).join('')
      : `<span class="badge offday" style="--c:${m.color}">–</span><div class="grow">${many ? `<div class="name">${esc(m.name)}</div><div class="meta">${isFree(m, S.selected) ? 'Free' : 'Not working'}</div>`
        : `<div class="name">${isFree(m, S.selected) ? 'Free' : 'Not working'}</div><div class="meta">No shift</div>`}</div>`;
    const evRows = eventsOn(m, S.selected).map(ev => {
      const tag = mine ? 'button' : 'div';
      const extra = [ev.until ? `until ${fmtDay(ev.until)}` : '', ev.busy ? 'not free' : '', ev.private && mine ? '🔒 only you see this' : ''].filter(Boolean).join(' · ');
      return `<${tag} class="item" ${mine ? `data-event="${ev.id}"` : ''}><span class="badge evb" style="--c:${m.color}">${ev.start ? esc(ev.start) : 'All day'}</span><div class="grow"><div class="name">${esc(evTitle(m, ev))}</div><div class="meta">${who}${esc(evTime(ev))}${extra ? ' · ' + extra : ''}</div></div>${mine ? '<span class="go">Edit ›</span>' : ''}</${tag}>`;
    }).join('');
    return `<${mine ? 'button data-pick' : 'div'} class="item">${body}${mine ? '<span class="go">Change ›</span>' : ''}</${mine ? 'button' : 'div'}>${evRows}`;
  }).join('');

  // bottom bar
  let bar;
  if (painting) {
    bar = `<div class="palette">${paintTypes(you).map(t => `<button class="paint ${S.paint === t.id ? 'on' : ''} ${t.off ? 'offday' : ''}" style="${ink(t.color)}" data-paint="${t.id}" aria-pressed="${S.paint === t.id}"><b>${esc(t.code)}</b><span>${esc(t.name)}</span></button>`).join('')}
      <button class="paint erase ${S.paint === null ? 'on' : ''}" data-paint="" aria-pressed="${S.paint === null}"><b>✕</b><span>Clear</span></button></div>`;
  } else if (you) {
    bar = `<button class="btn primary" data-act="edit">${isShifty(you) ? 'Mark my shifts' : 'Mark leave or changes'}</button><button class="btn me-btn" data-act="me" aria-label="My shifts and hours"><span class="dot" style="--c:${you.color}"></span><span class="me-name">${esc(you.name)}</span></button>`;
  } else {
    bar = `<button class="btn primary" data-act="unpeek">Join this calendar</button>`;
  }
  const cur = painting && you.shiftTypes.find(t => t.id === S.paint);
  const hint = painting ? (cur ? `Pick a shift below, then tap or drag across days. Now marking: <b>${esc(cur.name)}</b>` : 'Tap or drag across days to clear them. Now: <b>clearing</b>') : '';
  const alone = g.members.length === 1; // just you so far: make Invite stand out

  $('#app').innerHTML = `
    <header class="appbar">
      ${painting ? `<div class="title"><b>${isShifty(you) ? 'Mark your shifts' : 'Mark leave or changes'}</b><small>Saves as you go</small></div><button class="btn dark small" data-act="done">Done</button>`
        : `<a class="icon-btn" href="/" aria-label="All calendars">‹</a>
      <button class="title" data-act="group"><b>${esc(g.name)}</b><small>${g.members.length} ${g.members.length === 1 ? 'person' : 'people'} · Settings ›</small></button>
      <button class="btn small ${alone ? 'primary' : ''}" data-act="share">Invite</button>`}
    </header>
    ${you && !painting && showMigrate() ? `<div class="hint row"><span class="grow">Make an account so this calendar works on all your devices.</span><button class="btn primary small" data-act="migrate">Make account</button><button class="icon-btn" data-act="migrate-later" aria-label="Not now">✕</button></div>` : ''}
    ${you && !painting ? `<div class="toggle" role="group" aria-label="Whose calendar"><button data-view="me" aria-pressed="${view === 'me'}">Just me</button><button data-view="all" aria-pressed="${view === 'all'}">Everyone</button></div>` : ''}
    <section class="card ${painting ? 'editing' : ''}">
      <div class="month-row">
        <h1 class="grow">${MONTHS[S.month]} <span>${S.year}</span></h1>
        <button class="nav" data-act="prev" aria-label="Previous month">‹</button>
        <button class="nav today-btn" data-act="today">Today</button>
        <button class="nav" data-act="next" aria-label="Next month">›</button>
      </div>
      ${!painting && view === 'all' && g.members.length > 1 ? `<div class="chips">${g.members.map(m => `<button class="chip ${S.hidden.has(m.id) ? 'off' : ''}" data-toggle="${m.id}" aria-pressed="${!S.hidden.has(m.id)}"><span class="dot" style="--c:${m.color}"></span>${esc(m.name)}</button>`).join('')}</div>` : ''}
      ${hint ? `<p class="hint">${hint}</p>` : ''}
      <div class="dow">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<div>${d}</div>`).join('')}</div>
      <div class="grid">${grid}</div>
      ${tally ? `<div class="tallies"><span>${MONTHS[S.month]} totals</span>${tally}</div>` : ''}
    </section>
    ${painting ? '' : `<section class="card" id="day">
      <div class="day-head"><div class="grow"><h2>${sel.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' })}</h2><span class="muted small">${when}</span></div>${you ? '<button class="btn small" data-act="add-event">+ Event</button>' : ''}</div>
      ${freeLine ? `<div class="free-line">${freeLine}</div>` : ''}
      <div class="list">${rows || `<div class="empty">No one here yet. Tap Invite to send the link to your friends.</div>`}</div>
    </section>`}
    <div class="bar"><div class="bar-inner">${bar}</div></div>`;
}

// Shortest unique prefix (1–2 letters) of each member's name for the grid pills.
function shortNames(members) {
  const out = {};
  for (const m of members) {
    const one = m.name.slice(0, 1).toUpperCase();
    const clash = members.some(o => o !== m && o.name.slice(0, 1).toUpperCase() === one);
    out[m.id] = clash ? m.name.slice(0, 2) : one;
  }
  return out;
}

// ---------- dialogs ----------
const dlg = $('#dlg');
function openDialog(html, mount) {
  $('#dlg-body').innerHTML = html;
  if (!dlg.open) dlg.showModal();
  mount?.($('#dlg-body'));
}
const closeDialog = () => dlg.close();
wireCodes($('#app')); wireCodes(dlg);
dlg.addEventListener('click', e => { if (e.target === dlg || e.target.closest('[data-close]')) closeDialog(); });
const head = title => `<div class="dlg-head"><h2>${title}</h2><button class="icon-btn" data-close aria-label="Close">✕</button></div>`;

const colorPicker = (name, value) => `<div class="colors">${(COLORS.includes(value) ? COLORS : [...COLORS, value]).map(c => `<label><input type="radio" name="${name}" value="${c}" ${c === value ? 'checked' : ''}><span style="--c:${c}"></span></label>`).join('')}</div>`;

// Where shift and hours edits go: this calendar (ops) or the account (POST /api/me).
const calendarHours = () => {
  const m = me();
  return {
    m, back: meDialog,
    saveType: t => op({ type: 'saveShiftType', memberId: m.id, shiftType: t }),
    delType: t => op({ type: 'deleteShiftType', memberId: m.id, typeId: t.id }),
    saveRule: r => op({ type: 'saveRule', memberId: m.id, rule: r }),
    delRule: r => op({ type: 'deleteRule', memberId: m.id, ruleId: r.id }),
  };
};
const accountHours = () => {
  const save = async ch => { try { await saveMe(ch); toast('Saved'); } catch (e) { toast(e.message); } };
  const upsert = (list, x) => { x = { ...x, id: x.id || rid() }; const i = list.findIndex(y => y.id === x.id); const out = list.slice(); i >= 0 ? (out[i] = x) : out.push(x); return out; };
  return {
    m: U, back: () => accountDialog(),
    saveType: t => save({ shiftTypes: upsert(U.shiftTypes, t) }),
    delType: t => save({ shiftTypes: U.shiftTypes.filter(x => x.id !== t.id) }),
    saveRule: r => save({ recurring: upsert(U.recurring, r) }),
    delRule: r => save({ recurring: U.recurring.filter(x => x.id !== r.id) }),
  };
};

function meDialog() {
  const m = me(); if (!m) return;
  const shifts = `<div class="section"><h3>My shifts</h3>
      <p>What each shift means for you.</p>
      <div class="list">${m.shiftTypes.map(t => `<button class="item" data-type="${t.id}"><span class="badge ${t.off ? 'offday' : ''}" style="${ink(t.color)}">${esc(t.code)}</span><div class="grow"><div class="name">${esc(t.name)}</div><div class="meta">${esc(hours(t))}${t.off ? ' · day off' : ''}</div></div><span class="go">Edit ›</span></button>`).join('')}</div>
      <div class="actions"><button class="btn small" data-type="">+ Add shift</button></div>
    </div>`;
  const regular = `<div class="section"><h3>Regular hours</h3>
      <p>For a set weekly schedule, like office hours. A shift on a day replaces these.</p>
      <div class="list">${m.recurring.map(r => `<button class="item" data-rule="${r.id}"><div class="grow"><div class="name">${esc(r.label)}</div><div class="meta">${dayList(r.days)} · ${r.start}–${r.end}${r.every > 1 ? ` · every ${r.every} weeks` : ''}</div></div><span class="go">Edit ›</span></button>`).join('') || '<div class="empty">None</div>'}</div>
      <div class="actions"><button class="btn small" data-rule="">+ Add regular hours</button></div>
    </div>`;
  // Signed in, name and colour live in My account (one place). Signed out (old phones), edit them here.
  openDialog(`${head('My shifts and hours')}
    ${U ? `<button class="item" data-act-dlg="account"><span class="dot" style="--c:${U.color};width:20px;height:20px"></span><div class="grow"><div class="name">${esc(U.name)}</div><div class="meta">My account: name, colour, other phones, password, sign out</div></div><span class="go">Open ›</span></button>`
      : `<div class="hint" style="margin-top:8px">Make an account so this calendar works on all your devices. <button class="btn primary small" style="margin-top:10px" data-act-dlg="migrate">Make my account</button></div>
    <form id="prof">
      <label for="pn">Name</label><input id="pn" name="name" value="${esc(m.name)}" maxlength="24">
      <label>Colour</label>${colorPicker('color', m.color)}
      <div class="actions"><button class="btn small">Save</button></div>
    </form>`}
    ${isShifty(m) ? shifts + regular : regular + shifts}
    <div class="actions" style="justify-content:space-between;margin-top:30px">
      ${U ? '<span></span>' : '<button class="btn quiet small" data-act-dlg="switch">Not you?</button>'}
      <button class="btn danger small" data-act-dlg="leave">Leave this calendar</button>
    </div>`, el => {
    const f = el.querySelector('#prof');
    if (f) f.onsubmit = async e => {
      e.preventDefault();
      await op({ type: 'updateMember', memberId: m.id, name: f.name.value, color: f.color.value });
      toast('Saved');
      if (me()) meDialog();
    };
    el.querySelectorAll('[data-type]').forEach(b => b.onclick = () => typeDialog(m.shiftTypes.find(t => t.id === b.dataset.type), calendarHours()));
    el.querySelectorAll('[data-rule]').forEach(b => b.onclick = () => ruleDialog(m.recurring.find(r => r.id === b.dataset.rule), calendarHours()));
    el.querySelector('[data-act-dlg=account]')?.addEventListener('click', () => accountDialog());
    el.querySelector('[data-act-dlg=migrate]')?.addEventListener('click', () => { closeDialog(); startWizard(store.get('profile', null) || profileFrom(m)); });
    el.querySelector('[data-act-dlg=switch]')?.addEventListener('click', () => { S.me = null; store.set('me:' + groupId, null); closeDialog(); render(); });
    el.querySelector('[data-act-dlg=leave]').onclick = async () => {
      if (!confirm('Leave this calendar? Your shifts here will be deleted.')) return;
      await op({ type: 'removeMember', memberId: m.id });
      if (U) U.calendars = U.calendars.filter(c => c.id !== groupId);
      S.me = null; store.set('me:' + groupId, null); closeDialog(); render();
    };
  });
}

function typeDialog(t, ctx = calendarHours()) {
  const isNew = !t;
  t = t || { code: '', name: '', start: '09:00', end: '17:00', color: COLORS[5], off: false };
  const allDay = !t.start;
  openDialog(`${head(isNew ? 'New shift' : 'Edit shift')}
    <form id="tf">
      <div class="row"><div style="width:96px"><label for="tc">Shows as</label><input id="tc" name="code" value="${esc(t.code)}" maxlength="12" placeholder="N" required></div>
      <div class="grow"><label for="tn">Name</label><input id="tn" name="name" value="${esc(t.name)}" maxlength="30" placeholder="Night" required></div></div>
      ${emojiRow()}
      <div class="row" id="times" ${allDay ? 'hidden' : ''}><div class="grow"><label for="ts">Starts</label><input id="ts" type="time" name="start" value="${t.start || '09:00'}"></div><div class="grow"><label for="te">Ends</label><input id="te" type="time" name="end" value="${t.end || '17:00'}"></div></div>
      <div class="checks"><label class="check"><input type="checkbox" name="allday" ${allDay ? 'checked' : ''}> All day</label>
      <label class="check"><input type="checkbox" name="off" ${t.off ? 'checked' : ''}> Day off</label></div>
      <label>Colour</label>${colorPicker('color', t.color)}
      <div class="actions">${isNew ? '' : '<button type="button" class="btn danger" data-del>Delete</button>'}<span class="grow"></span><button type="button" class="btn" data-back>Back</button><button class="btn primary">Save</button></div>
    </form>`, el => {
    const f = el.querySelector('#tf');
    f.allday.onchange = () => { el.querySelector('#times').hidden = f.allday.checked; };
    el.querySelector('[data-back]').onclick = ctx.back;
    el.querySelector('[data-del]')?.addEventListener('click', async () => {
      if (!confirm(`Delete "${t.name}"? Days marked with it will be cleared.`)) return;
      await ctx.delType(t); ctx.back();
    });
    f.onsubmit = async e => {
      e.preventDefault();
      await ctx.saveType({ id: t.id, code: f.code.value.trim().toUpperCase(), name: f.name.value.trim(), start: f.allday.checked ? '' : f.start.value, end: f.allday.checked ? '' : f.end.value, off: f.off.checked, color: f.color.value });
      ctx.back();
    };
  });
}

function ruleDialog(r, ctx = calendarHours()) {
  const isNew = !r;
  r = r || defaultRule();
  openDialog(`${head(isNew ? 'Regular hours' : 'Edit regular hours')}
    <form id="rf">
      <label for="rl">Label</label><input id="rl" name="label" value="${esc(r.label)}" maxlength="30" required>
      <label>Days</label>
      <div class="days">${WEEK.map(d => `<label><input type="checkbox" name="d" value="${d}" ${r.days.includes(d) ? 'checked' : ''}><span>${DOW[d].slice(0, 2)}</span></label>`).join('')}</div>
      <div class="row"><div class="grow"><label for="rs2">Start</label><input id="rs2" type="time" name="start" value="${r.start}"></div><div class="grow"><label for="re2">Finish</label><input id="re2" type="time" name="end" value="${r.end}"></div></div>
      <label for="rev2">Repeats</label>
      <select id="rev2" name="every">${[1, 2, 3, 4].map(n => `<option value="${n}" ${r.every === n ? 'selected' : ''}>${n === 1 ? 'Every week' : `Every ${n} weeks`}</option>`).join('')}</select>
      <div class="row"><div class="grow"><label for="rf1">From</label><input id="rf1" type="date" name="from" value="${r.from}" required></div><div class="grow"><label for="ru1">Until (optional)</label><input id="ru1" type="date" name="until" value="${r.until}"></div></div>
      <div class="actions">${isNew ? '' : '<button type="button" class="btn danger" data-del>Delete</button>'}<span class="grow"></span><button type="button" class="btn" data-back>Back</button><button class="btn primary">Save</button></div>
    </form>`, el => {
    const f = el.querySelector('#rf');
    el.querySelector('[data-back]').onclick = ctx.back;
    el.querySelector('[data-del]')?.addEventListener('click', async () => { await ctx.delRule(r); ctx.back(); });
    f.onsubmit = async e => {
      e.preventDefault();
      const days = [...f.querySelectorAll('input[name=d]:checked')].map(i => Number(i.value));
      if (!days.length) return toast('Pick at least one day');
      await ctx.saveRule({ id: isNew ? undefined : r.id, label: f.label.value, days, start: f.start.value, end: f.end.value, every: Number(f.every.value), from: f.from.value, until: f.until.value });
      ctx.back();
    };
  });
}

const EV_EMOJI = ['🎂', '🍽️', '🎉', '🩺', '✈️', '🏋️', '⚽', '🎬', '💍', '📚'];
function eventDialog(ev) {
  const m = me();
  const isNew = !ev;
  ev = ev || { id: rid(), title: '', date: S.selected, until: '', start: '18:00', end: '20:00', busy: false, private: false };
  const title = isNew ? '' : evTitle(m, ev);
  openDialog(`${head(isNew ? 'New event' : 'Edit event')}
    <form id="ef">
      <label for="et">What's on?</label><input id="et" name="title" value="${esc(title)}" maxlength="60" placeholder="e.g. Sam's birthday" required>
      <div class="emoji-row"><span>add</span>${EV_EMOJI.map(e => `<button type="button" data-ev-emoji="${e}" aria-label="Add ${e}">${e}</button>`).join('')}</div>
      <div class="row"><div class="grow"><label for="ed">Date</label><input id="ed" type="date" name="date" value="${ev.date}" required></div>
        <div class="grow"><label for="eu">Until (optional)</label><input id="eu" type="date" name="until" value="${ev.until}"></div></div>
      <div class="row" id="etimes" ${ev.start || isNew ? '' : 'hidden'}><div class="grow"><label for="es">Starts</label><input id="es" type="time" name="start" value="${ev.start || '18:00'}"></div><div class="grow"><label for="ee">Ends</label><input id="ee" type="time" name="end" value="${ev.end || '20:00'}"></div></div>
      <label class="check"><input type="checkbox" name="allday" ${ev.start || isNew ? '' : 'checked'}> All day</label>
      <label class="check"><input type="checkbox" name="busy" ${ev.busy ? 'checked' : ''}> I'm not free then</label>
      <label class="check"><input type="checkbox" name="private" ${ev.private ? 'checked' : ''}> Keep it private (friends see "Busy")</label>
      <p class="field-hint" id="privnote" ${ev.private ? '' : 'hidden'}>${U ? 'Only you can see the details, on any phone you sign in on.' : 'The details stay on this phone only.'}</p>
      <div class="actions">${isNew ? '' : '<button type="button" class="btn danger" data-del>Delete</button>'}<span class="grow"></span><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Save</button></div>
    </form>`, el => {
    const f = el.querySelector('#ef');
    let busyTouched = !isNew;
    f.busy.onchange = () => { busyTouched = true; };
    f.allday.onchange = () => { el.querySelector('#etimes').hidden = f.allday.checked; if (!busyTouched) f.busy.checked = f.allday.checked; };
    f.private.onchange = () => { el.querySelector('#privnote').hidden = !f.private.checked; };
    el.querySelectorAll('[data-ev-emoji]').forEach(b => b.onclick = () => {
      const rest = f.title.value.replace(new RegExp('^(' + EV_EMOJI.join('|') + ')\\s*'), '');
      f.title.value = `${b.dataset.evEmoji} ${rest}`; f.title.focus();
    });
    el.querySelector('[data-del]')?.addEventListener('click', async () => {
      if (!confirm(`Delete "${title}"?`)) return;
      closeDialog(); await op({ type: 'deleteEvent', memberId: m.id, eventId: ev.id });
      if (ev.private) setSecret(ev.id, null).catch(() => {});
    });
    f.onsubmit = async e => {
      e.preventDefault();
      if (f.until.value && f.until.value < f.date.value) return toast('"Until" must be after the start date');
      const priv = f.private.checked;
      // Save the real title to the account first, so the calendar shows it straight away.
      if (priv || secrets()[ev.id]) {
        try { await setSecret(ev.id, priv ? f.title.value.trim() : null); }
        catch (err) { return toast(err.message); }
      }
      closeDialog();
      await op({ type: 'saveEvent', memberId: m.id, event: { id: ev.id, title: priv ? 'Busy' : f.title.value, date: f.date.value, until: f.until.value, start: f.allday.checked ? '' : f.start.value, end: f.allday.checked ? '' : f.end.value, busy: f.busy.checked, private: priv } });
      toast(priv ? 'Saved. Friends see "Busy".' : 'Saved');
    };
  });
}

function pickDialog(ds) {
  const m = me();
  openDialog(`${head(parse(ds).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' }))}
    <p class="muted small">What are you doing this day?</p>
    <div class="list">${m.shiftTypes.map(t => `<button class="item" data-set="${t.id}"><span class="badge ${t.off ? 'offday' : ''}" style="${ink(t.color)}">${esc(t.code)}</span><div class="grow"><div class="name">${esc(t.name)}</div><div class="meta">${esc(hours(t))}</div></div>${m.shifts[ds] === t.id ? '<b>✓</b>' : ''}</button>`).join('')}
    <button class="item" data-set=""><span class="badge offday" style="--c:var(--ink-soft)">–</span><div class="grow"><div class="name">${m.recurring.length ? 'Back to regular hours' : 'Nothing (free)'}</div></div>${m.shifts[ds] ? '' : '<b>✓</b>'}</button></div>`, el => {
    el.querySelectorAll('[data-set]').forEach(b => b.onclick = async () => {
      closeDialog();
      await op({ type: 'setShifts', memberId: m.id, dates: [ds], typeId: b.dataset.set || null });
    });
  });
}

// You leave from "My shifts and hours". People with an account can only be removed by themselves or an admin.
const canRemove = m => m.id !== me()?.id && (!m.userId || !!U?.isAdmin);
function groupDialog() {
  const g = S.group;
  openDialog(`${head('Calendar settings')}
    <form id="gf"><label for="gn">Calendar name</label><div class="row"><input id="gn" name="name" value="${esc(g.name)}" maxlength="50"><button class="btn small">Save</button></div></form>
    <div class="section"><h3>People</h3><p>Anyone with the link can see this calendar and join.</p><div class="list">${g.members.map(m => `<div class="item"><span class="dot" style="--c:${m.color}"></span><span class="grow name">${esc(m.name)}${m.id === me()?.id ? ' <span class="muted">(you)</span>' : ''}</span>${canRemove(m) ? `<button class="btn danger small" data-rm="${m.id}">Remove</button>` : ''}</div>`).join('') || '<div class="empty">No one yet</div>'}</div></div>
    <div class="actions" style="justify-content:space-between"><a class="btn small" href="/">All calendars</a><button class="btn primary small" data-share>Invite friends</button></div>`, el => {
    const f = el.querySelector('#gf');
    f.onsubmit = async e => { e.preventDefault(); await op({ type: 'rename', name: f.name.value }); toast('Saved'); };
    el.querySelector('[data-share]').onclick = share;
    el.querySelectorAll('[data-rm]').forEach(b => b.onclick = async () => {
      const m = g.members.find(x => x.id === b.dataset.rm);
      if (!confirm(`Remove ${m.name} and all their shifts?`)) return;
      await op({ type: 'removeMember', memberId: m.id }); groupDialog();
    });
  });
}

// ---------- account settings ----------
const KINDS = [['shift', 'Shifts', 'Days, afternoons, nights. Changes week to week.'], ['office', 'Set hours', 'Same hours most weeks, like 9 to 5.'], ['none', 'Not working', 'Student, between jobs, or retired.']];

function accountDialog(open = '') {
  if (!U) return;
  const u = U;
  const hoursList = u.kind === 'shift'
    ? `<div class="list">${u.shiftTypes.map(t => `<button class="item" data-atype="${t.id}"><span class="badge ${t.off ? 'offday' : ''}" style="${ink(t.color)}">${esc(t.code)}</span><div class="grow"><div class="name">${esc(t.name)}</div><div class="meta">${esc(hours(t))}${t.off ? ' · day off' : ''}</div></div><span class="go">Edit ›</span></button>`).join('')}</div>
       <div class="actions"><button class="btn small" data-atype="">+ Add shift</button></div>`
    : u.kind === 'office'
      ? `<div class="list">${u.recurring.map(r => `<button class="item" data-arule="${r.id}"><div class="grow"><div class="name">${esc(r.label)}</div><div class="meta">${dayList(r.days)} · ${r.start}–${r.end}${r.every > 1 ? ` · every ${r.every} weeks` : ''}</div></div><span class="go">Edit ›</span></button>`).join('') || '<div class="empty">None yet</div>'}</div>
         <div class="actions"><button class="btn small" data-arule="">+ Add hours</button></div>`
      : '<p>You show as free every day.</p>';
  // Inside a calendar, shifts and hours are changed from "My shifts and hours", so they're left out here.
  const inCal = !!(groupId && me());
  openDialog(`${head('My account')}
    <p class="muted">Signed in as <b style="color:var(--ink)">${esc(u.username)}</b></p>

    <form id="acc-prof" class="section"><h3>Name and colour</h3>
      <label for="an">Name</label><input id="an" name="name" value="${esc(u.name)}" maxlength="24" required>
      <label>Colour</label>${colorPicker('color', u.color)}
      <p class="field-hint">Changes in all your calendars.</p>
      ${inCal ? '' : `<label>How do you work?</label>
      <div class="choice">${KINDS.map(([v, t, s]) => `<label><input type="radio" name="kind" value="${v}" ${u.kind === v ? 'checked' : ''}><span><b>${t}</b><small>${s}</small></span></label>`).join('')}</div>`}
      <div class="actions"><button class="btn primary small">Save</button></div>
    </form>

    ${inCal ? '' : `<div class="section"><h3>${u.kind === 'shift' ? 'My shifts' : 'My working hours'}</h3>
      <p>Copied into each new calendar you join. To change a calendar you're in, open it and tap your name.</p>
      ${hoursList}
    </div>`}

    <div class="section"><h3>Sign in on another phone</h3>
      <p>Get a code here. On the other phone, tap <b>Sign in</b>, then <b>Sign in with a code</b>.</p>
      <div id="code-out"></div>
      <div class="actions" style="justify-content:flex-start"><button class="btn small" data-acc="code">Get a sign-in code</button></div>
    </div>

    <div class="list acc-list">
      ${open === 'password' ? `<form id="acc-pw" class="acc-open"><h3>Change password</h3>
        ${pwField('pcur', 'current', 'Current password', 'current-password')}
        ${pwField('pnew', 'next', 'New password', 'new-password', 'At least 6 characters. Your other phones will be signed out.')}
        <div id="pw-err"></div>
        <div class="actions"><button type="button" class="btn small" data-acc="close">Cancel</button><button class="btn primary small">Change password</button></div>
      </form>` : '<button class="item" data-acc="password"><div class="grow"><div class="name">Change password</div></div><span class="go">›</span></button>'}
      <button class="item" data-acc="signout"><div class="grow"><div class="name">Sign out on this phone</div><div class="meta">Your calendars stay safe. Sign in again any time.</div></div><span class="go">›</span></button>
      ${u.isAdmin ? '<a class="item" href="/admin"><div class="grow"><div class="name">Admin page</div><div class="meta">Everyone\'s accounts and calendars</div></div><span class="go">›</span></a>' : ''}
      ${open === 'delete' ? `<form id="acc-del" class="acc-open danger-zone"><h3>Delete my account</h3>
        <p>This removes you from every calendar and deletes your shifts and events. It can't be undone.</p>
        ${pwField('pdel', 'password', 'Type your password to confirm', 'current-password')}
        <div id="del-err"></div>
        <div class="actions"><button type="button" class="btn small" data-acc="close">Cancel</button><button class="btn danger-solid small">Delete forever</button></div>
      </form>` : '<button class="item danger-item" data-acc="delete"><div class="grow"><div class="name">Delete my account</div><div class="meta">Removes you from all your calendars</div></div><span class="go">›</span></button>'}
    </div>`, el => {
    const pf = el.querySelector('#acc-prof');
    pf.onsubmit = async e => {
      e.preventDefault();
      const kind = pf.kind?.value || u.kind;
      const ch = { name: pf.name.value.trim(), color: pf.color.value, kind };
      if (!ch.name) return toast('Add your name');
      if (kind === 'office' && !u.recurring.length) ch.recurring = [defaultRule()];
      if (kind === 'shift' && !u.shiftTypes.length) ch.shiftTypes = defaultShiftTypes();
      try { await saveMe(ch); toast('Saved'); if (groupId) await refresh(true); else render(); accountDialog(); }
      catch (err) { toast(err.message); }
    };
    el.querySelectorAll('[data-atype]').forEach(b => b.onclick = () => typeDialog(U.shiftTypes.find(t => t.id === b.dataset.atype), accountHours()));
    el.querySelectorAll('[data-arule]').forEach(b => b.onclick = () => ruleDialog(U.recurring.find(r => r.id === b.dataset.arule), accountHours()));
    el.querySelectorAll('[data-acc]').forEach(b => b.onclick = async () => {
      const a = b.dataset.acc;
      if (a === 'password' || a === 'delete') { accountDialog(a); el.querySelector(a === 'password' ? '#pcur' : '#pdel')?.focus(); return; }
      if (a === 'close') return accountDialog();
      if (a === 'signout') return signOut();
      if (a === 'code') {
        b.disabled = true;
        try {
          const { code } = await api('/me/code', {});
          el.querySelector('#code-out').innerHTML = `<div class="code-big" aria-label="Sign-in code ${code.split('').join(' ')}">${esc(code)}</div><p class="field-hint" style="text-align:center">Works once, for 10 minutes.</p>`;
          b.textContent = 'Get a new code';
        } catch (err) { toast(err.message); }
        b.disabled = false;
      }
    });
    const pw = el.querySelector('#acc-pw');
    if (pw) pw.onsubmit = async e => {
      e.preventDefault();
      if (pw.next.value.length < 6) return (el.querySelector('#pw-err').innerHTML = errBox('Your new password needs at least 6 characters.'));
      try { await api('/me/password', { current: pw.current.value, next: pw.next.value }); toast('Password changed. Other phones are signed out.'); accountDialog(); }
      catch (err) { el.querySelector('#pw-err').innerHTML = errBox(err.message); }
    };
    const del = el.querySelector('#acc-del');
    if (del) del.onsubmit = async e => {
      e.preventDefault();
      try {
        await api('/me/delete', { password: del.password.value });
        dropSession(); closeDialog(); S.peek = false;
        toast('Your account is deleted'); if (groupId) await refresh(true); render();
      } catch (err) { el.querySelector('#del-err').innerHTML = errBox(err.message); }
    };
  });
}

async function signOut() {
  try { await api('/auth/logout', {}); } catch {}
  dropSession(); closeDialog(); S.peek = false; S.paint = undefined;
  toast('Signed out'); render(); scrollTo(0, 0);
}

// "Already joined on another phone? Tap your name."
function claimTapped(id) {
  const m = S.group.members.find(x => x.id === id); if (!m) return;
  if (U) {
    if (m.userId && m.userId !== U.id) {
      return openDialog(`${head(`Is this you, ${esc(m.name)}?`)}
        <p>${esc(m.name)} already has an account. If that's you, sign out here and sign in as ${esc(m.name)}.</p>
        <div class="actions"><button class="btn" data-close>Close</button><button class="btn primary" data-cl="signin">Sign in as ${esc(m.name)}</button></div>`, el => {
        el.querySelector('[data-cl=signin]').onclick = async () => {
          try { await api('/auth/logout', {}); } catch {}
          dropSession(); startSignin('password', `Sign in as ${m.name} to use this calendar here.`);
        };
      });
    }
    return (async () => {
      try {
        await api(`/g/${groupId}/op`, { type: 'claimMember', memberId: m.id });
        addCalendar(groupId, S.group.name);
        await refresh(true); toast(`Welcome back, ${m.name}`);
      } catch (err) { toast(err.message); refresh(true); }
    })();
  }
  if (m.userId) return startSignin('password', `${m.name} has an account. Sign in to use this calendar here.`);
  // Signed out, old spot from before accounts: make an account (or sign in) and link this spot to it.
  openDialog(`${head(`Hi, ${esc(m.name)}`)}
    <p>Make an account so this calendar works on all your devices. Your name and hours are already filled in.</p>
    <div class="stack" style="margin-top:18px"><button class="btn primary block" data-cl="new">Make my account</button>
      <button class="btn block" data-cl="signin">I already have an account</button>
      <button class="btn quiet block" data-close>Cancel</button></div>`, el => {
    el.querySelector('[data-cl=new]').onclick = () => { S.claim = m.id; closeDialog(); startWizard(profileFrom(m)); };
    el.querySelector('[data-cl=signin]').onclick = () => { S.claim = m.id; startSignin('password', `Sign in and we'll link ${m.name} to your account.`); };
  });
}

async function share() {
  const url = location.origin + '/g/' + groupId;
  if (navigator.share) { try { await navigator.share({ title: S.group.name, text: 'Join our shared calendar', url }); return; } catch {} }
  try { await navigator.clipboard.writeText(url); toast('Link copied. Send it to your friends.'); } catch { prompt('Copy this link', url); }
}

// ---------- events ----------
$('#app').addEventListener('click', async e => {
  const t = e.target.closest('button, a'); if (!t) return;
  const d = t.dataset;
  if (d.day) {
    S.selected = d.day;
    if (S.paint !== undefined && me()) return;
    const [y, mo] = d.day.split('-').map(Number);
    if (mo - 1 !== S.month) { S.year = y; S.month = mo - 1; }
    render();
    // Bring the day's details into view if they're hidden below the grid or the bottom bar.
    const top = $('#day')?.getBoundingClientRect().top;
    const room = innerHeight - ($('.bar')?.offsetHeight || 0);
    if (top > room - 140) scrollBy({ top: top - room + 260, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    return;
  }
  if (d.paint !== undefined) { S.paint = d.paint || null; return render(); }
  if (d.view) { setView(d.view); return render(); }
  if (d.toggle) {
    S.hidden.has(d.toggle) ? S.hidden.delete(d.toggle) : S.hidden.add(d.toggle);
    if (S.hidden.size >= S.group.members.length) S.hidden.delete(d.toggle);
    store.set('hidden:' + groupId, [...S.hidden]); return render();
  }
  if (d.claim) return claimTapped(d.claim);
  if (d.wiz) {
    if (d.wiz === 'cancel' || d.wiz === 'later') { S.wiz = null; S.claim = null; return render(); }
    if (d.wiz === 'back') { if (S.wiz.step === 2) readStep(); S.wiz.step--; return render(); }
    if (d.wiz === 'edit') { S.wiz.step = 1; return render(); }
    if (d.wiz === 'addshift') {
      readStep();
      const used = new Set(S.wiz.draft.shiftTypes.map(t => t.color));
      S.wiz.draft.shiftTypes.push({ id: rid(), code: '', name: '', start: '09:00', end: '17:00', color: COLORS.find(c => !used.has(c)) || COLORS[0], off: false });
      render(); return [...document.querySelectorAll('.shift-edit [name=code]')].pop().focus();
    }
    if (d.wiz === 'join') { t.disabled = true; return joinGroup(groupId); }
  }
  if (d.rm !== undefined && S.wiz) { readStep(); S.wiz.draft.shiftTypes.splice(+d.rm, 1); return render(); }
  if ('pick' in d) return pickDialog(S.selected);
  if (d.event) return eventDialog((me().events || []).find(x => x.id === d.event));
  switch (d.act) {
    case 'start': return startWizard();
    case 'migrate': return startWizard(store.get('profile', null) || (me() ? profileFrom(me()) : null));
    case 'migrate-later': try { sessionStorage.setItem('migrate-later', '1'); } catch {} return render();
    case 'signin': return startSignin();
    case 'signin-code': S.signin.mode = 'code'; S.signin.error = null; return render();
    case 'signin-password': S.signin.mode = 'password'; S.signin.error = null; return render();
    case 'signin-cancel': S.signin = null; S.claim = null; return render();
    case 'account': return accountDialog();
    case 'join-as': t.disabled = true; return joinGroup(groupId);
    case 'peek': S.peek = true; return render();
    case 'unpeek': S.peek = false; return render();
    case 'prev': S.month--; if (S.month < 0) { S.month = 11; S.year--; } return render();
    case 'next': S.month++; if (S.month > 11) { S.month = 0; S.year++; } return render();
    case 'today': S.year = now.getFullYear(); S.month = now.getMonth(); S.selected = today(); return render();
    case 'edit': startPaint(); render(); return scrollTo(0, 0);
    case 'done': S.paint = undefined; toast('Saved'); return render();
    case 'add-event': return eventDialog();
    case 'me': return meDialog();
    case 'group': return groupDialog();
    case 'share': return share();
  }
});

// paint: tap or drag across days. The first day decides whether we add or remove.
let drag = null;
$('#app').addEventListener('pointerdown', e => {
  const cell = e.target.closest('[data-day]'); const m = me();
  if (!cell || S.paint === undefined || !m) return;
  e.preventDefault();
  const ds = cell.dataset.day;
  const typeId = S.paint && m.shifts[ds] === S.paint ? null : S.paint;
  drag = { m, typeId, done: new Set() };
  paintDay(ds);
});
window.addEventListener('pointermove', e => {
  if (!drag) return;
  const cell = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-day]');
  if (cell) paintDay(cell.dataset.day);
});
window.addEventListener('pointerup', endDrag);
window.addEventListener('pointercancel', endDrag);
function paintDay(ds) {
  if (drag.done.has(ds)) return;
  drag.done.add(ds);
  if (drag.typeId) drag.m.shifts[ds] = drag.typeId; else delete drag.m.shifts[ds];
  navigator.vibrate?.(8);
  render();
}
function endDrag() {
  if (!drag) return;
  const { m, typeId, done } = drag; drag = null;
  op({ type: 'setShifts', memberId: m.id, dates: [...done], typeId });
}

// swipe between months
let touchX = null;
$('#app').addEventListener('touchstart', e => { if (e.target.closest('.grid') && S.paint === undefined) touchX = e.touches[0].clientX; }, { passive: true });
$('#app').addEventListener('touchend', e => {
  if (touchX === null) return;
  const dx = e.changedTouches[0].clientX - touchX; touchX = null;
  if (Math.abs(dx) > 60) $(`[data-act=${dx < 0 ? 'next' : 'prev'}]`)?.click();
});

// Show or hide a password, in the page or in a dialog.
document.addEventListener('click', e => {
  const b = e.target.closest('[data-showpw]'); if (!b) return;
  const input = document.getElementById(b.dataset.showpw);
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  b.textContent = show ? 'Hide' : 'Show'; b.setAttribute('aria-pressed', show);
});

// keep in sync with friends (but don't redraw over a form you're filling in)
const idle = () => !S.wiz && !S.signin;
setInterval(() => idle() && refresh(), 15000);
document.addEventListener('visibilitychange', () => idle() && refresh());

// Start: load the account if this phone is signed in, then the calendar or home.
async function boot() {
  $('#app').innerHTML = '<p class="muted" style="padding:40px 4px">Loading…</p>';
  if (getToken()) {
    try { U = (await api('/me')).user; }
    catch (e) {
      if (e.status === 401) dropSession();
      else {
        $('#app').innerHTML = `<section class="card" style="margin-top:20px"><h1>Can't load your account</h1><p class="muted" style="margin:8px 0 18px">${esc(e.message)}</p><button class="btn primary block" onclick="location.reload()">Try again</button></section>`;
        return;
      }
    }
  }
  if (groupId) { await refresh(true); welcome(); } else render();
}
boot();
