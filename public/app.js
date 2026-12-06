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
// Mid-century inks: tomato, coral, mustard, teal, sky, navy, plum, rose, charcoal
const COLORS = ['#c8553d', '#e58a5c', '#e0a73a', '#2f7d79', '#5b8fb9', '#2e4a6b', '#7d4e7a', '#c97a92', '#45403a'];

// Text colour with the best contrast on a given background.
function fg(hex) {
  const v = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4));
  return .2126 * v[0] + .7152 * v[1] + .0722 * v[2] > .215 ? '#2a221c' : '#fff';
}
// Shift codes: up to 3 letters, or an emoji.
const EMOJI = ['☀️', '🌅', '🌙', '🦉', '🏖️', '✈️', '🤒', '🏠', '💼', '🎓'];
const seg = new Intl.Segmenter();
const chars = (v, n) => [...seg.segment(v)].slice(0, n).map(x => x.segment).join('');
const emojiRow = () => `<div class="emoji-row" aria-label="Use an emoji as the code"><span>or pick</span>${EMOJI.map(e => `<button type="button" data-emoji="${e}" aria-label="Use ${e}">${e}</button>`).join('')}</div>`;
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

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2200);
}

async function api(path, body) {
  const res = await fetch('/api' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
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
// Private event titles never leave this phone; friends (and your other phones) see "Busy".
const secrets = () => store.get('secrets', {});
const evTitle = (m, e) => (e.private && m.id === S.me ? secrets()[e.id] || 'Busy' : e.title);
const evTime = e => (e.start ? `${e.start}–${e.end}` : 'All day');
const fmtDay = ds => parse(ds).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const hours = e => (e.start && e.end ? `${e.start}–${e.end}` : 'All day');
// 09:00–17:30 -> 9–17:30, to fit in a calendar cell
const shortHours = e => [e.start, e.end].map(t => t.replace(/^0/, '').replace(/:00$/, '')).join('–');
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
const defaultRule = () => ({ id: rid(), label: 'Work', days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00', every: 1, from: today(), until: '' });
const getProfile = () => store.get('profile', null);
const saveProfile = p => store.set('profile', p);
function profileFrom(m) {
  const kind = m.kind || (m.recurring.length ? 'office' : 'shift');
  return { name: m.name, color: m.color, kind, shiftTypes: m.shiftTypes, recurring: m.recurring };
}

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
};
const me = () => S.group?.members.find(m => m.id === S.me);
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
      const m = me(); if (m && body.memberId === m.id) saveProfile(profileFrom(m));
      render();
    }
    return result;
  } catch (e) { toast(e.message); pending === 1 && refresh(true); }
  finally { pending--; }
}

async function refresh(force) {
  if (!groupId || document.hidden || refresh.busy || drag || (pending && !force)) return;
  refresh.busy = true;
  try {
    S.group = await api('/g/' + groupId);
    const recent = store.get('recent', []).filter(r => r.id !== groupId);
    store.set('recent', [{ id: groupId, name: S.group.name }, ...recent].slice(0, 8));
    if (S.me && !me()) { S.me = null; store.set('me:' + groupId, null); }
    if (!S.wiz) render();
    if (new URLSearchParams(location.search).has('join') && !me() && getProfile()) {
      history.replaceState(null, '', location.pathname);
      joinGroup(groupId, getProfile());
    }
  } catch (e) {
    if (!S.group) $('#app').innerHTML = `<section class="card"><h1>Calendar not found</h1><p class="muted" style="margin:8px 0 18px">${esc(e.message)}. Check the link, or start a new one.</p><a class="btn primary" href="/">Go home</a></section>`;
  } finally { refresh.busy = false; }
}

// ---------- routing ----------
function render() {
  if (S.wiz) return renderWizard();
  if (!groupId) return getProfile() ? renderHome() : renderLanding();
  if (!S.group) return;
  if (!me() && !S.peek) return renderInvite();
  renderCalendar();
}

// ---------- landing (first visit) ----------
function renderLanding() {
  const recent = store.get('recent', []);
  $('#app').innerHTML = `
    <section class="hero">
      <div class="sun" aria-hidden="true"></div>
      <h1>See who's on.<br><em>See who's free.</em></h1>
      <p>A shared calendar for friends who work shifts, office hours, or anything in between.</p>
      <ol class="how"><li>Create your profile</li><li>Set your working hours</li><li>Join a shared calendar</li></ol>
      <button class="btn primary block" data-act="start">Get started</button>
    </section>
    ${recentList(recent)}
    <p class="fine">No accounts or passwords. Your profile is saved on this phone.</p>`;
}

function recentList(recent) {
  if (!recent.length) return '';
  return `<section class="card" style="margin-top:18px"><h3>Your calendars</h3><div class="list">${recent.map(r => `<a class="item" href="/g/${esc(r.id)}"><span class="grow name">${esc(r.name)}</span><span class="go">Open ›</span></a>`).join('')}</div></section>`;
}

// ---------- home (has a profile) ----------
function renderHome() {
  const p = getProfile(), recent = store.get('recent', []);
  $('#app').innerHTML = `
    <header class="appbar"><div class="title"><b>Hi, ${esc(p.name)}</b><small>${kindLabel(p)}</small></div><button class="btn small" data-act="profile">Edit profile</button></header>
    ${recentList(recent)}
    ${joinOrCreate(!recent.length)}`;
  wireJoinOrCreate();
}
const kindLabel = p => p.kind === 'office' ? (p.recurring[0] ? `${dayList(p.recurring[0].days)} · ${p.recurring[0].start}–${p.recurring[0].end}` : 'Set hours') : p.kind === 'none' ? 'Not working' : `Shift worker · ${p.shiftTypes.length} shift types`;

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
    try { const g = await api('/g', { name: $('#gname').value }); await joinGroup(g.id, getProfile()); }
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

// Add the profile to a calendar, remember who you are there, and open it.
async function joinGroup(id, p) {
  try {
    const { result } = await api(`/g/${id}/op`, { type: 'addMember', name: p.name, color: p.color, kind: p.kind, shiftTypes: p.shiftTypes, recurring: p.recurring });
    store.set('me:' + id, result);
    store.set('view:' + id, 'me');
    store.set('fresh:' + id, true);
    if (id === groupId) { S.me = result; S.view = 'me'; S.wiz = null; S.peek = false; await refresh(true); welcome(); }
    else location.href = '/g/' + id;
  } catch (err) { toast(err.message); }
}

// First time in a calendar: shift workers go straight to marking their days.
function welcome() {
  if (!store.get('fresh:' + groupId, false) || !me()) return;
  store.set('fresh:' + groupId, false);
  const m = me();
  if ((m.kind || 'shift') === 'shift') { S.paint = m.shiftTypes[0]?.id ?? null; render(); }
  else toast(`You're in. This is your calendar.`);
}

// ---------- invite (opened a shared link, not joined yet) ----------
function renderInvite() {
  const g = S.group, p = getProfile();
  $('#app').innerHTML = `
    <header class="appbar"><a class="icon-btn" href="/" aria-label="Home">‹</a><span class="grow"></span></header>
    <section class="card">
      <span class="kicker">You're invited</span>
      <h1 style="font-size:32px;margin:6px 0 8px">${esc(g.name)}</h1>
      <p class="muted">${g.members.length ? `${g.members.length} ${g.members.length === 1 ? 'person shares' : 'people share'} their hours here.` : 'Nobody has joined yet. Be the first.'}</p>
      <div style="margin-top:20px;display:grid;gap:10px">
        ${p ? `<button class="btn primary block" data-act="join-as">Join as ${esc(p.name)}</button><button class="btn block" data-act="start">Change my profile first</button>`
            : `<button class="btn primary block" data-act="start">Get started</button><p class="muted small" style="text-align:center">1. Profile · 2. Working hours · 3. Join</p>`}
      </div>
    </section>
    ${g.members.length ? `<section class="card"><h3>Already joined on another phone?</h3><p class="muted small">Tap your name.</p>
      <div class="list">${g.members.map(m => `<button class="item" data-claim="${m.id}"><span class="dot" style="--c:${m.color}"></span><span class="grow name">${esc(m.name)}</span><span class="go">That's me ›</span></button>`).join('')}</div></section>` : ''}
    ${g.members.length ? `<p style="text-align:center;margin-top:14px"><button class="btn quiet" data-act="peek">Just have a look first</button></p>` : ''}`;
}

// ---------- onboarding ----------
function startWizard() {
  const p = getProfile();
  const used = new Set((S.group?.members || []).map(m => m.color));
  S.wiz = { step: 1, draft: p ? structuredClone(p) : {
    name: '', color: COLORS.find(c => !used.has(c)) || COLORS[0], kind: 'shift',
    shiftTypes: defaultShiftTypes(), recurring: [defaultRule()],
  } };
  render(); scrollTo(0, 0);
}

function renderWizard() {
  const { step, draft: d } = S.wiz;
  const names = ['Profile', 'Working hours', 'Join calendar'];
  const steps = `<div class="steps" aria-label="Step ${step} of 3">${names.map((n, i) => `<div class="${i < step ? 'done' : ''} ${i + 1 === step ? 'now' : ''}"><i></i><span>${n}</span></div>`).join('')}</div>`;
  let body = '';
  if (step === 1) {
    body = `<form id="wf"><span class="kicker">Step 1 of 3</span><h1>Create your profile</h1><p class="lede">This is how your friends will see you.</p>
      <label for="wname">Your name</label><input id="wname" name="name" value="${esc(d.name)}" maxlength="24" autocomplete="given-name" required>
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
      inner = `<h1>Set your shift times</h1><p class="lede">Check these match your roster. You'll mark which days you work in the next step.</p>
        ${d.shiftTypes.map((t, i) => `<div class="shift-edit" data-i="${i}">
          <div class="top"><div style="width:76px"><label>Code</label><input name="code" value="${esc(t.code)}" maxlength="12" required></div>
            <div class="grow"><label>Name</label><input name="sname" value="${esc(t.name)}" maxlength="30" required></div>
            <button type="button" class="icon-btn" data-rm="${i}" aria-label="Remove ${esc(t.name)}">✕</button></div>
          ${emojiRow()}
          <div class="times" ${t.start ? '' : 'hidden'}><div><label>Starts</label><input type="time" name="start" value="${t.start || '09:00'}"></div><div><label>Ends</label><input type="time" name="end" value="${t.end || '17:00'}"></div></div>
          <label class="check"><input type="checkbox" name="allday" ${t.start ? '' : 'checked'}> All day</label>
          <label class="check"><input type="checkbox" name="off" ${t.off ? 'checked' : ''}> A day off (leave, holiday)</label>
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
      <div class="wiz-actions"><button type="button" class="btn" data-wiz="back">Back</button><button class="btn primary">Next</button></div></form>`;
  } else {
    const g = S.group;
    body = `<span class="kicker">Step 3 of 3</span><h1>Join a shared calendar</h1>
      <div class="card" style="margin:14px 0 0;box-shadow:none;border:1.5px solid var(--line)"><div class="row"><span class="dot" style="--c:${d.color};width:20px;height:20px"></span><div class="grow"><b>${esc(d.name)}</b><div class="muted small">${kindLabel(d)}</div></div><button class="btn quiet small" data-wiz="edit">Edit</button></div></div>
      ${g ? `<p class="lede" style="margin-top:18px">You're joining <b style="color:var(--ink)">${esc(g.name)}</b>. Everyone there will see your hours.</p>
        <div class="wiz-actions"><button type="button" class="btn" data-wiz="back">Back</button><button class="btn primary" data-wiz="join">Join calendar</button></div>`
      : `<div style="margin-top:14px">${joinOrCreate(true).replace('class="card"', 'class=""')}</div>
        <div class="wiz-actions"><button type="button" class="btn" data-wiz="back">Back</button><span class="grow"></span><button type="button" class="btn quiet" data-wiz="later">Do this later</button></div>`}`;
  }
  $('#app').innerHTML = `<div class="wiz">${steps}<section class="card">${body}</section></div>`;
  if (step === 3 && !S.group) wireJoinOrCreate();
  const f = $('#wf');
  if (f) {
    f.onsubmit = e => { e.preventDefault(); if (readStep()) { S.wiz.step++; if (S.wiz.step === 3) saveProfile(S.wiz.draft); render(); scrollTo(0, 0); } };
    f.querySelectorAll('[name=allday]').forEach(c => c.onchange = () => { c.closest('.shift-edit').querySelector('.times').hidden = c.checked; });
    if (step === 1 && !d.name) $('#wname').focus();
  }
}

// Copy the current step's inputs into the draft. Returns false if something's missing.
function readStep() {
  const f = $('#wf'), d = S.wiz.draft;
  if (S.wiz.step === 1) {
    d.name = f.name.value.trim(); d.color = f.color.value; d.kind = f.kind.value;
    if (!d.name) return toast('Add your name'), false;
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
    const mine = m.id === S.me;
    const who = visible.length > 1 ? `${esc(m.name)} · ` : '';
    const body = es.length ? es.map(e => `<span class="badge ${e.off ? 'offday' : ''}" style="${ink(e.color)}">${esc(e.code)}</span><div class="grow"><div class="name">${esc(e.name)}</div><div class="meta">${who}${esc(hours(e))}</div></div>`).join('')
      : `<span class="badge offday" style="--c:${m.color}">–</span><div class="grow"><div class="name">Free</div><div class="meta">${esc(m.name)}</div></div>`;
    const evRows = eventsOn(m, S.selected).map(ev => {
      const tag = mine ? 'button' : 'div';
      const extra = [ev.until ? `until ${fmtDay(ev.until)}` : '', ev.busy ? 'not free' : '', ev.private && mine ? '🔒 only you see this' : ''].filter(Boolean).join(' · ');
      return `<${tag} class="item" ${mine ? `data-event="${ev.id}"` : ''}><span class="badge evb" style="--c:${m.color}">${ev.start ? esc(ev.start) : 'Day'}</span><div class="grow"><div class="name">${esc(evTitle(m, ev))}</div><div class="meta">${who}${esc(evTime(ev))}${extra ? ' · ' + extra : ''}</div></div>${mine ? '<span class="go">Edit ›</span>' : ''}</${tag}>`;
    }).join('');
    return `<${mine ? 'button data-pick' : 'div'} class="item">${body}${mine ? '<span class="go">Change ›</span>' : ''}</${mine ? 'button' : 'div'}>${evRows}`;
  }).join('');

  // bottom bar
  let bar;
  if (painting) {
    bar = `<div class="palette">${you.shiftTypes.map(t => `<button class="paint ${S.paint === t.id ? 'on' : ''} ${t.off ? 'offday' : ''}" style="${ink(t.color)}" data-paint="${t.id}" aria-pressed="${S.paint === t.id}"><b>${esc(t.code)}</b><span>${esc(t.name)}</span></button>`).join('')}
      <button class="paint erase ${S.paint === null ? 'on' : ''}" data-paint="" aria-pressed="${S.paint === null}"><b>✕</b><span>Clear</span></button></div>`;
  } else if (you) {
    bar = `<button class="btn primary" data-act="edit">${(you.kind || 'shift') === 'shift' ? 'Mark my shifts' : 'Mark leave or changes'}</button><button class="btn" data-act="me" aria-label="My profile and hours"><span class="dot" style="--c:${you.color}"></span>${esc(you.name)}</button>`;
  } else {
    bar = `<button class="btn primary" data-act="unpeek">Join this calendar</button>`;
  }
  const cur = painting && you.shiftTypes.find(t => t.id === S.paint);
  const hint = painting ? (cur ? `Pick a shift below, then tap or drag across the days you work it. Tap a day again to remove it.<br><b>Now marking: ${esc(cur.name)}</b>` : '<b>Clearing:</b> tap or drag across days to clear them.') : '';

  $('#app').innerHTML = `
    <header class="appbar">
      ${painting ? '<div class="title"><b>Mark your shifts</b><small>Saves as you go</small></div><button class="btn dark small" data-act="done">Done</button>'
        : `<a class="icon-btn" href="/" aria-label="All calendars">‹</a>
      <button class="title" data-act="group"><b>${esc(g.name)}</b><small>${g.members.length} ${g.members.length === 1 ? 'person' : 'people'} · Calendar settings</small></button>
      <button class="btn small" data-act="share">Invite</button>`}
    </header>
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
    ${painting ? '' : `<section class="card">
      <div class="day-head"><div class="grow"><h2>${sel.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</h2><span class="muted small">${when}</span></div>${you ? '<button class="btn small" data-act="add-event">+ Event</button>' : ''}</div>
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

function meDialog() {
  const m = me(); if (!m) return;
  openDialog(`${head('My profile and hours')}
    <form id="prof">
      <label for="pn">Name</label><input id="pn" name="name" value="${esc(m.name)}" maxlength="24">
      <label>Colour</label>${colorPicker('color', m.color)}
      <div class="actions"><button class="btn small">Save</button></div>
    </form>
    <div class="section"><h3>My shifts</h3>
      <p>What each shift means for you.</p>
      <div class="list">${m.shiftTypes.map(t => `<button class="item" data-type="${t.id}"><span class="badge ${t.off ? 'offday' : ''}" style="${ink(t.color)}">${esc(t.code)}</span><div class="grow"><div class="name">${esc(t.name)}</div><div class="meta">${esc(hours(t))}${t.off ? ' · day off' : ''}</div></div><span class="go">Edit ›</span></button>`).join('')}</div>
      <div class="actions"><button class="btn small" data-type="">+ Add shift</button></div>
    </div>
    <div class="section"><h3>Regular hours</h3>
      <p>For a set weekly schedule, like office hours. A shift on a day replaces these.</p>
      <div class="list">${m.recurring.map(r => `<button class="item" data-rule="${r.id}"><div class="grow"><div class="name">${esc(r.label)}</div><div class="meta">${dayList(r.days)} · ${r.start}–${r.end}${r.every > 1 ? ` · every ${r.every} weeks` : ''}</div></div><span class="go">Edit ›</span></button>`).join('') || '<div class="empty">None</div>'}</div>
      <div class="actions"><button class="btn small" data-rule="">+ Add regular hours</button></div>
    </div>
    <div class="actions" style="justify-content:space-between;margin-top:30px">
      <button class="btn quiet small" data-act-dlg="switch">Not you?</button>
      <button class="btn danger small" data-act-dlg="leave">Leave this calendar</button>
    </div>`, el => {
    const f = el.querySelector('#prof');
    f.onsubmit = async e => { e.preventDefault(); await op({ type: 'updateMember', memberId: m.id, name: f.name.value, color: f.color.value }); toast('Saved'); meDialog(); };
    el.querySelectorAll('[data-type]').forEach(b => b.onclick = () => typeDialog(m.shiftTypes.find(t => t.id === b.dataset.type)));
    el.querySelectorAll('[data-rule]').forEach(b => b.onclick = () => ruleDialog(m.recurring.find(r => r.id === b.dataset.rule)));
    el.querySelector('[data-act-dlg=switch]').onclick = () => { S.me = null; store.set('me:' + groupId, null); closeDialog(); render(); };
    el.querySelector('[data-act-dlg=leave]').onclick = async () => {
      if (!confirm('Leave this calendar? Your shifts here will be deleted.')) return;
      await op({ type: 'removeMember', memberId: m.id }); S.me = null; store.set('me:' + groupId, null); closeDialog(); render();
    };
  });
}

function typeDialog(t) {
  const m = me();
  const isNew = !t;
  t = t || { code: '', name: '', start: '09:00', end: '17:00', color: COLORS[5], off: false };
  const allDay = !t.start;
  openDialog(`${head(isNew ? 'New shift' : 'Edit shift')}
    <form id="tf">
      <div class="row"><div style="width:90px"><label for="tc">Code</label><input id="tc" name="code" value="${esc(t.code)}" maxlength="12" placeholder="N" required></div>
      <div class="grow"><label for="tn">Name</label><input id="tn" name="name" value="${esc(t.name)}" maxlength="30" placeholder="Night" required></div></div>
      ${emojiRow()}
      <div class="row" id="times" ${allDay ? 'hidden' : ''}><div class="grow"><label for="ts">Starts</label><input id="ts" type="time" name="start" value="${t.start || '09:00'}"></div><div class="grow"><label for="te">Ends</label><input id="te" type="time" name="end" value="${t.end || '17:00'}"></div></div>
      <label class="check"><input type="checkbox" name="allday" ${allDay ? 'checked' : ''}> All day</label>
      <label class="check"><input type="checkbox" name="off" ${t.off ? 'checked' : ''}> A day off (leave, holiday)</label>
      <label>Colour</label>${colorPicker('color', t.color)}
      <div class="actions">${isNew ? '' : '<button type="button" class="btn danger" data-del>Delete</button>'}<span class="grow"></span><button type="button" class="btn" data-back>Back</button><button class="btn primary">Save</button></div>
    </form>`, el => {
    const f = el.querySelector('#tf');
    f.allday.onchange = () => { el.querySelector('#times').hidden = f.allday.checked; };
    el.querySelector('[data-back]').onclick = meDialog;
    el.querySelector('[data-del]')?.addEventListener('click', async () => {
      if (!confirm(`Delete "${t.name}"? Days marked with it will be cleared.`)) return;
      await op({ type: 'deleteShiftType', memberId: m.id, typeId: t.id }); meDialog();
    });
    f.onsubmit = async e => {
      e.preventDefault();
      await op({ type: 'saveShiftType', memberId: m.id, shiftType: { id: t.id, code: f.code.value, name: f.name.value, start: f.allday.checked ? '' : f.start.value, end: f.allday.checked ? '' : f.end.value, off: f.off.checked, color: f.color.value } });
      meDialog();
    };
  });
}

function ruleDialog(r) {
  const m = me();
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
    el.querySelector('[data-back]').onclick = meDialog;
    el.querySelector('[data-del]')?.addEventListener('click', async () => { await op({ type: 'deleteRule', memberId: m.id, ruleId: r.id }); meDialog(); });
    f.onsubmit = async e => {
      e.preventDefault();
      const days = [...f.querySelectorAll('input[name=d]:checked')].map(i => Number(i.value));
      if (!days.length) return toast('Pick at least one day');
      await op({ type: 'saveRule', memberId: m.id, rule: { id: isNew ? undefined : r.id, label: f.label.value, days, start: f.start.value, end: f.end.value, every: Number(f.every.value), from: f.from.value, until: f.until.value } });
      meDialog();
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
      <label class="check"><input type="checkbox" name="busy" ${ev.busy ? 'checked' : ''}> I'm not free (show me as busy)</label>
      <label class="check"><input type="checkbox" name="private" ${ev.private ? 'checked' : ''}> Private. Friends just see "Busy"</label>
      <p class="field-hint" id="privnote" ${ev.private ? '' : 'hidden'}>The details stay on this phone only.</p>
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
      const sec = secrets(); delete sec[ev.id]; store.set('secrets', sec);
      closeDialog(); await op({ type: 'deleteEvent', memberId: m.id, eventId: ev.id });
    });
    f.onsubmit = async e => {
      e.preventDefault();
      if (f.until.value && f.until.value < f.date.value) return toast('"Until" must be after the start date');
      const priv = f.private.checked, sec = secrets();
      if (priv) sec[ev.id] = f.title.value.trim(); else delete sec[ev.id];
      store.set('secrets', sec);
      closeDialog();
      await op({ type: 'saveEvent', memberId: m.id, event: { id: ev.id, title: priv ? 'Busy' : f.title.value, date: f.date.value, until: f.until.value, start: f.allday.checked ? '' : f.start.value, end: f.allday.checked ? '' : f.end.value, busy: f.busy.checked, private: priv } });
      toast('Saved');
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

function groupDialog() {
  const g = S.group;
  openDialog(`${head('Calendar settings')}
    <form id="gf"><label for="gn">Calendar name</label><div class="row"><input id="gn" name="name" value="${esc(g.name)}" maxlength="50"><button class="btn small">Save</button></div></form>
    <div class="section"><h3>People</h3><p>Anyone with the link can see this calendar and join.</p><div class="list">${g.members.map(m => `<div class="item"><span class="dot" style="--c:${m.color}"></span><span class="grow name">${esc(m.name)}${m.id === S.me ? ' <span class="muted">(you)</span>' : ''}</span><button class="btn danger small" data-rm="${m.id}">Remove</button></div>`).join('') || '<div class="empty">No one yet</div>'}</div></div>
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
    return render();
  }
  if (d.paint !== undefined) { S.paint = d.paint || null; return render(); }
  if (d.view) { setView(d.view); return render(); }
  if (d.toggle) {
    S.hidden.has(d.toggle) ? S.hidden.delete(d.toggle) : S.hidden.add(d.toggle);
    if (S.hidden.size >= S.group.members.length) S.hidden.delete(d.toggle);
    store.set('hidden:' + groupId, [...S.hidden]); return render();
  }
  if (d.claim) {
    S.me = d.claim; store.set('me:' + groupId, d.claim);
    const m = me(); if (m && !getProfile()) saveProfile(profileFrom(m));
    toast(`Welcome back, ${m?.name}`); return render();
  }
  if (d.wiz) {
    if (d.wiz === 'cancel' || d.wiz === 'later') { S.wiz = null; return render(); }
    if (d.wiz === 'back') { if (S.wiz.step === 2) readStep(); S.wiz.step--; return render(); }
    if (d.wiz === 'edit') { S.wiz.step = 1; return render(); }
    if (d.wiz === 'addshift') {
      readStep();
      const used = new Set(S.wiz.draft.shiftTypes.map(t => t.color));
      S.wiz.draft.shiftTypes.push({ id: rid(), code: '', name: '', start: '09:00', end: '17:00', color: COLORS.find(c => !used.has(c)) || COLORS[0], off: false });
      render(); return [...document.querySelectorAll('.shift-edit [name=code]')].pop().focus();
    }
    if (d.wiz === 'join') { t.disabled = true; return joinGroup(groupId, S.wiz.draft); }
  }
  if (d.rm !== undefined && S.wiz) { readStep(); S.wiz.draft.shiftTypes.splice(+d.rm, 1); return render(); }
  if ('pick' in d) return pickDialog(S.selected);
  if (d.event) return eventDialog((me().events || []).find(x => x.id === d.event));
  switch (d.act) {
    case 'start': return startWizard();
    case 'profile': startWizard(); return;
    case 'join-as': t.disabled = true; return joinGroup(groupId, getProfile());
    case 'peek': S.peek = true; return render();
    case 'unpeek': S.peek = false; return render();
    case 'prev': S.month--; if (S.month < 0) { S.month = 11; S.year--; } return render();
    case 'next': S.month++; if (S.month > 11) { S.month = 0; S.year++; } return render();
    case 'today': S.year = now.getFullYear(); S.month = now.getMonth(); S.selected = today(); return render();
    case 'edit': S.paint = me().shiftTypes[0]?.id ?? null; S.year = parse(S.selected).getFullYear(); S.month = parse(S.selected).getMonth(); return render();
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

// keep in sync with friends (but don't redraw over a form you're filling in)
setInterval(() => !S.wiz && refresh(), 15000);
document.addEventListener('visibilitychange', () => !S.wiz && refresh());

if (groupId) { $('#app').innerHTML = '<p class="muted" style="padding:40px 4px">Loading…</p>'; refresh().then(welcome); } else render();
