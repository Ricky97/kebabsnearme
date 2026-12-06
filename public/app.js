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
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const COLORS = ['#e11d48', '#f97316', '#ca8a04', '#16a34a', '#0891b2', '#2563eb', '#7c3aed', '#db2777', '#64748b'];

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 1800);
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
const isFree = (m, ds) => entries(m, ds).every(e => e.off);
const hours = e => (e.start && e.end ? `${e.start}–${e.end}` : 'All day');

// ---------- state ----------
const groupId = (location.pathname.match(/^\/g\/([A-Za-z0-9]+)/) || [])[1];
const now = new Date();
const S = {
  group: null,
  year: now.getFullYear(), month: now.getMonth(),
  selected: today(),
  me: groupId ? store.get('me:' + groupId, null) : null,
  hidden: new Set(groupId ? store.get('hidden:' + groupId, []) : []),
  paint: undefined, // undefined = not editing, null = eraser, string = shift type id
};
const me = () => S.group?.members.find(m => m.id === S.me);

// Saves can overlap when you tap quickly. Only the last reply updates the screen,
// so an older reply never hides a day you've just tapped.
let pending = 0;
async function op(body) {
  pending++;
  try {
    const { group, result } = await api(`/g/${groupId}/op`, body);
    if (pending === 1) { S.group = group; render(); }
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
    render();
  } catch (e) {
    if (!S.group) $('#app').innerHTML = `<div class="landing"><section class="plate"><div class="plate-inner"><h1>Not found</h1><p class="lede">${esc(e.message)}</p><a class="btn primary" href="/">Start a new calendar</a></div></section></div>`;
  } finally { refresh.busy = false; }
}

// ---------- rendering ----------
function render() {
  if (!groupId) return renderLanding();
  if (!S.group) return;
  const g = S.group, you = me();
  const painting = S.paint !== undefined && you;
  const visible = painting ? [you] : g.members.filter(m => !S.hidden.has(m.id));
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
      if (e) inner = `<div class="big ${e.off ? 'offday' : ''}" style="--c:${e.color}">${esc(e.code)}</div>${e.kind === 'rule' ? `<div class="small-time">${esc(hours(e))}</div>` : ''}`;
    } else {
      const pills = [];
      for (const m of visible) for (const e of entries(m, ds)) {
        pills.push(`<span class="pill ${e.off ? 'offday' : ''}" style="--c:${m.color}">${esc(short[m.id])} ${esc(e.kind === 'rule' ? e.name.slice(0, 1).toUpperCase() : e.code)}</span>`);
      }
      inner = `<div class="pills">${pills.slice(0, 4).join('')}${pills.length > 4 ? `<span class="more">+${pills.length - 4}</span>` : ''}</div>`;
    }
    grid += `<button class="${cls}" data-day="${ds}"><span class="num">${d.getDate()}</span>${inner}</button>`;
  }

  // month tally for one person, like "N 4 · D 2"
  let tally = '';
  if (single) {
    const counts = new Map();
    for (let day = 1; day <= last.getDate(); day++) {
      for (const e of entries(single, ymd(new Date(S.year, S.month, day)))) {
        const k = e.code + e.color; const c = counts.get(k) || { e, n: 0 }; c.n++; counts.set(k, c);
      }
    }
    tally = [...counts.values()].map(({ e, n }) => `<span class="tally"><span class="badge ${e.off ? 'offday' : ''}" style="--c:${e.color}">${esc(e.code)}</span>${n}</span>`).join('');
  }

  // day panel
  const sel = parse(S.selected);
  const daysAway = Math.round((sel - parse(today())) / 864e5);
  const when = daysAway === 0 ? 'Today' : daysAway === 1 ? 'Tomorrow' : daysAway === -1 ? 'Yesterday' : daysAway > 0 ? `In ${daysAway} days` : `${-daysAway} days ago`;
  const free = visible.filter(m => isFree(m, S.selected));
  const freeLine = visible.length < 2 ? '' :
    free.length === visible.length ? 'Everyone is free' :
    free.length ? `Free: <b>${free.map(m => esc(m.name)).join(', ')}</b>` : 'Nobody is free';
  const rows = visible.map(m => {
    const es = entries(m, S.selected);
    const mine = m.id === S.me;
    const body = es.length ? es.map(e => `<span class="badge ${e.off ? 'offday' : ''}" style="--c:${e.color}">${esc(e.code)}</span><div class="grow"><div class="serif">${esc(e.name)}</div><div class="mono sub">${esc(m.name)} · ${esc(hours(e))}</div></div>`).join('')
      : `<span class="badge offday" style="--c:${m.color}">–</span><div class="grow"><div class="serif">Free</div><div class="mono sub">${esc(m.name)}</div></div>`;
    return `<${mine ? 'button data-pick' : 'div'} class="item"><span class="dot" style="--c:${m.color}"></span>${body}${mine ? '<span class="mono sub">EDIT</span>' : ''}</${mine ? 'button' : 'div'}>`;
  }).join('');

  // bottom bar
  let bar;
  if (painting) {
    bar = you.shiftTypes.map(t => `<button class="paint ${S.paint === t.id ? 'on' : ''} ${t.off ? 'offday' : ''}" style="--c:${t.color}" data-paint="${t.id}"><b>${esc(t.code)}</b><span>${esc(t.name)}</span></button>`).join('') +
      `<button class="paint erase ${S.paint === null ? 'on' : ''}" data-paint=""><b>✕</b><span>Clear</span></button>`;
  } else if (you) {
    bar = `<button class="btn primary" data-act="edit">✎ Add my shifts</button><button class="btn ghost" data-act="me"><span class="dot" style="--c:${you.color}"></span>${esc(you.name)}</button>`;
  } else {
    bar = `<button class="btn primary" data-act="who">Add yourself to edit</button>`;
  }
  const cur = painting && you.shiftTypes.find(t => t.id === S.paint);
  const hint = painting ? (cur ? `Tap or drag across every <b style="color:${cur.color}">${esc(cur.name)}</b> shift you have. Tap again to remove.` : 'Tap or drag across days to clear them.') : '';

  $('#app').innerHTML = `
    <div class="hud mono"><span class="frame">ROSTER</span><span>${pad(S.month + 1)}/${S.year}</span><span class="grow"></span><span class="live">● LIVE</span></div>
    <header class="top">
      <button class="brand" data-act="group"><span class="seal">✦</span><span class="brand-text"><b class="serif">${esc(g.name)}</b><small class="mono">${g.members.length} ${g.members.length === 1 ? 'PERSON' : 'PEOPLE'} · SHARED ROSTER</small></span></button>
      <span class="grow"></span>
      <button class="tag" data-act="share">Share</button>
    </header>
    <section class="plate ${painting ? 'painting' : ''}">
      <div class="plate-inner">
        <div class="row"><span class="eyebrow mono"><span class="dot" style="--c:${painting ? you.color : 'var(--moss)'}"></span>${painting ? `EDITING · ${esc(you.name.toUpperCase())}` : `ROSTER · ${visible.length} OF ${g.members.length} SHOWN`}</span><span class="grow"></span>${painting ? '<button class="btn primary small" data-act="done">✓ Done</button>' : ''}</div>
        <div class="month-row">
          <h1 class="serif grow">${MONTHS[S.month]} <em>${S.year}</em></h1>
          <button class="nav" data-act="prev" aria-label="Previous month">‹</button>
          <button class="nav today-btn mono" data-act="today">TODAY</button>
          <button class="nav" data-act="next" aria-label="Next month">›</button>
        </div>
        ${!painting && g.members.length > 1 ? `<div class="chips">${g.members.map(m => `<button class="chip mono ${S.hidden.has(m.id) ? 'off' : ''}" data-toggle="${m.id}"><span class="dot" style="--c:${m.color}"></span>${esc(m.name)}</button>`).join('')}</div>` : ''}
        ${hint ? `<p class="hint">${hint}</p>` : ''}
        <div class="dow mono">${['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].map(d => `<div>${d}</div>`).join('')}</div>
        <div class="grid">${grid}</div>
        ${tally ? `<div class="tallies"><span class="mono sub">${MONTHS[S.month].toUpperCase()} TOTALS</span>${tally}</div>` : ''}
      </div>
    </section>
    ${painting ? '' : `<section class="panel">
      <div class="panel-head"><div><span class="mono eyebrow-dark">DAY LOG · ${esc(when.toUpperCase())}</span><h2 class="serif">${sel.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</h2></div></div>
      ${freeLine ? `<div class="free-line">${freeLine}</div>` : ''}
      <div class="list">${rows || `<div class="empty">No one here yet. Share the link with your friends.</div>`}</div>
    </section>`}
    <div class="bar"><div class="bar-inner ${painting ? 'wide' : ''}">${bar}</div></div>`;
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

function renderLanding() {
  const recent = store.get('recent', []);
  $('#app').innerHTML = `
    <div class="hud mono"><span class="frame">ROSTER</span><span>SHARED · NO SIGN UP</span></div>
    <div class="landing">
      <section class="plate"><div class="plate-inner">
        <span class="eyebrow mono"><span class="dot" style="--c:var(--moss)"></span>SHIFTS · OFFICE HOURS · FREE TIME</span>
        <h1>See who's on.<span>See who's free.</span></h1>
        <p class="lede">One shared calendar for your friends. Shift workers set their own day, afternoon and night shifts. Office workers set their hours once.</p>
        <form id="create">
          <label for="gname">Calendar name</label>
          <input id="gname" placeholder="e.g. The crew" maxlength="50" required>
          <div class="actions"><button class="btn primary">Create calendar</button></div>
        </form>
      </div></section>
      ${recent.length ? `<section class="panel"><span class="mono eyebrow-dark">YOUR CALENDARS</span><div class="list">${recent.map(r => `<a class="item" href="/g/${esc(r.id)}"><span class="grow">${esc(r.name)}</span><span class="mono sub">OPEN ›</span></a>`).join('')}</div></section>` : ''}
      <p class="fine">Anyone with the link can view and add themselves, so only share it with your group.</p>
    </div>`;
  $('#create').onsubmit = async e => {
    e.preventDefault();
    try {
      const g = await api('/g', { name: $('#gname').value });
      location.href = '/g/' + g.id;
    } catch (err) { toast(err.message); }
  };
}

// ---------- dialogs ----------
const dlg = $('#dlg');
function openDialog(html, mount) {
  $('#dlg-body').innerHTML = html;
  if (!dlg.open) dlg.showModal();
  mount?.($('#dlg-body'));
}
const closeDialog = () => dlg.close();
dlg.addEventListener('click', e => { if (e.target === dlg) closeDialog(); });
const head = title => `<div class="dlg-head"><h2>${title}</h2><button class="icon-btn" data-close aria-label="Close">✕</button></div>`;
dlg.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeDialog(); });

function colorPicker(name, value) {
  return `<div class="row" style="flex-wrap:wrap">${COLORS.map(c => `<label style="margin:0"><input type="radio" name="${name}" value="${c}" ${c === value ? 'checked' : ''} style="display:none"><span class="dot" style="--c:${c};width:30px;height:30px;display:block;cursor:pointer;${c === value ? 'outline:3px solid var(--text);outline-offset:2px' : ''}"></span></label>`).join('')}<input type="color" name="${name}-custom" value="${value}"></div>`;
}
function readColor(form, name) {
  const custom = form[name + '-custom'].value;
  const picked = form.querySelector(`input[name=${name}]:checked`)?.value;
  return form.dataset.customTouched ? custom : (picked || custom);
}
function wireColor(form, name) {
  form.querySelectorAll(`input[name=${name}]`).forEach(r => r.onchange = () => {
    form.querySelectorAll(`input[name=${name}] + .dot`).forEach(d => d.style.outline = '');
    r.nextElementSibling.style.outline = '3px solid var(--text)'; r.nextElementSibling.style.outlineOffset = '2px';
    form[name + '-custom'].value = r.value; delete form.dataset.customTouched;
  });
  form[name + '-custom'].oninput = () => { form.dataset.customTouched = 1; };
}

function whoDialog() {
  const g = S.group;
  const used = new Set(g.members.map(m => m.color));
  const color = COLORS.find(c => !used.has(c)) || COLORS[0];
  openDialog(`${head('Who are you?')}
    ${g.members.length ? `<div class="list">${g.members.map(m => `<button class="item" data-me="${m.id}"><span class="dot" style="--c:${m.color}"></span>${esc(m.name)}</button>`).join('')}</div><div class="section"><h3>Or add yourself</h3></div>` : ''}
    <form id="join">
      <label>Your name</label><input name="name" maxlength="24" required>
      <label>How do you work?</label>
      <div class="seg">
        <label><input type="radio" name="kind" value="shift" checked><span>Shifts</span></label>
        <label><input type="radio" name="kind" value="office"><span>Set hours</span></label>
        <label><input type="radio" name="kind" value="none"><span>Not working</span></label>
      </div>
      <label>Colour</label>${colorPicker('color', color)}
      <div class="actions"><button class="btn primary">Join</button></div>
    </form>`, el => {
    el.querySelectorAll('[data-me]').forEach(b => b.onclick = () => setMe(b.dataset.me));
    const f = el.querySelector('#join'); wireColor(f, 'color');
    f.onsubmit = async e => {
      e.preventDefault();
      const id = await op({ type: 'addMember', name: f.name.value, kind: f.kind.value, color: readColor(f, 'color') });
      if (id) { setMe(id); meDialog(); }
    };
  });
}
function setMe(id) { S.me = id; store.set('me:' + groupId, id); closeDialog(); render(); }

function meDialog() {
  const m = me(); if (!m) return whoDialog();
  openDialog(`${head('My settings')}
    <form id="prof">
      <label>Name</label><input name="name" value="${esc(m.name)}" maxlength="24">
      <label>Colour</label>${colorPicker('color', m.color)}
      <div class="actions"><button class="btn small">Save</button></div>
    </form>
    <div class="section"><h3>My shifts</h3>
      <p>Set what each shift means for you. Tick "counts as free" for things like leave or days off.</p>
      <div class="list">${m.shiftTypes.map(t => `<button class="item" data-type="${t.id}"><span class="badge ${t.off ? 'offday' : ''}" style="--c:${t.color}">${esc(t.code)}</span><div class="grow">${esc(t.name)}<div class="mono sub">${esc(hours(t))}${t.off ? ' · counts as free' : ''}</div></div><span class="muted">›</span></button>`).join('')}</div>
      <div class="actions"><button class="btn small" data-type="">+ Add shift</button></div>
    </div>
    <div class="section"><h3>Regular hours</h3>
      <p>For a set weekly schedule, like office hours. A shift on a day replaces these.</p>
      <div class="list">${m.recurring.map(r => `<button class="item" data-rule="${r.id}"><div class="grow">${esc(r.label)}<div class="mono sub">${r.days.slice().sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map(d => DOW[d]).join(', ')} · ${r.start}–${r.end}${r.every > 1 ? ` · every ${r.every} weeks` : ''}</div></div><span class="muted">›</span></button>`).join('') || '<div class="empty">None</div>'}</div>
      <div class="actions"><button class="btn small" data-rule="">+ Add regular hours</button></div>
    </div>
    <div class="actions" style="justify-content:space-between">
      <button class="btn danger small" data-act-dlg="switch">Not you?</button>
      <button class="btn danger small" data-act-dlg="leave">Remove me</button>
    </div>`, el => {
    const f = el.querySelector('#prof'); wireColor(f, 'color');
    f.onsubmit = async e => { e.preventDefault(); await op({ type: 'updateMember', memberId: m.id, name: f.name.value, color: readColor(f, 'color') }); toast('Saved'); meDialog(); };
    el.querySelectorAll('[data-type]').forEach(b => b.onclick = () => typeDialog(m.shiftTypes.find(t => t.id === b.dataset.type)));
    el.querySelectorAll('[data-rule]').forEach(b => b.onclick = () => ruleDialog(m.recurring.find(r => r.id === b.dataset.rule)));
    el.querySelector('[data-act-dlg=switch]').onclick = () => { S.me = null; store.set('me:' + groupId, null); whoDialog(); render(); };
    el.querySelector('[data-act-dlg=leave]').onclick = async () => {
      if (!confirm('Remove yourself and all your shifts from this calendar?')) return;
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
      <div class="row"><div style="width:90px"><label>Short code</label><input name="code" value="${esc(t.code)}" maxlength="3" placeholder="N" required></div>
      <div class="grow"><label>Name</label><input name="name" value="${esc(t.name)}" maxlength="30" placeholder="Night" required></div></div>
      <label><input type="checkbox" name="allday" ${allDay ? 'checked' : ''}> All day</label>
      <div class="row" id="times" ${allDay ? 'hidden' : ''}><div class="grow"><label>Starts</label><input type="time" name="start" value="${t.start || '09:00'}"></div><div class="grow"><label>Ends</label><input type="time" name="end" value="${t.end || '17:00'}"></div></div>
      <label><input type="checkbox" name="off" ${t.off ? 'checked' : ''}> Counts as free (leave, day off)</label>
      <label>Colour</label>${colorPicker('color', t.color)}
      <div class="actions">${isNew ? '' : '<button type="button" class="btn danger" data-del>Delete</button>'}<span class="grow"></span><button type="button" class="btn" data-back>Back</button><button class="btn primary">Save</button></div>
    </form>`, el => {
    const f = el.querySelector('#tf'); wireColor(f, 'color');
    f.allday.onchange = () => { el.querySelector('#times').hidden = f.allday.checked; };
    el.querySelector('[data-back]').onclick = meDialog;
    el.querySelector('[data-del]')?.addEventListener('click', async () => {
      if (!confirm(`Delete "${t.name}"? Days marked with it will be cleared.`)) return;
      await op({ type: 'deleteShiftType', memberId: m.id, typeId: t.id }); meDialog();
    });
    f.onsubmit = async e => {
      e.preventDefault();
      await op({ type: 'saveShiftType', memberId: m.id, shiftType: { id: t.id, code: f.code.value, name: f.name.value, start: f.allday.checked ? '' : f.start.value, end: f.allday.checked ? '' : f.end.value, off: f.off.checked, color: readColor(f, 'color') } });
      meDialog();
    };
  });
}

function ruleDialog(r) {
  const m = me();
  const isNew = !r;
  r = r || { label: 'Work', days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00', every: 1, from: today(), until: '' };
  const order = [1, 2, 3, 4, 5, 6, 0];
  openDialog(`${head(isNew ? 'Regular hours' : 'Edit regular hours')}
    <form id="rf">
      <label>Label</label><input name="label" value="${esc(r.label)}" maxlength="30" required>
      <label>Days</label>
      <div class="days">${order.map(d => `<label><input type="checkbox" name="d" value="${d}" ${r.days.includes(d) ? 'checked' : ''}><span>${DOW[d].slice(0, 2)}</span></label>`).join('')}</div>
      <div class="row"><div class="grow"><label>Starts</label><input type="time" name="start" value="${r.start}"></div><div class="grow"><label>Ends</label><input type="time" name="end" value="${r.end}"></div></div>
      <label>Repeats</label>
      <select name="every">${[1, 2, 3, 4].map(n => `<option value="${n}" ${r.every === n ? 'selected' : ''}>${n === 1 ? 'Every week' : `Every ${n} weeks`}</option>`).join('')}</select>
      <div class="row"><div class="grow"><label>From</label><input type="date" name="from" value="${r.from}" required></div><div class="grow"><label>Until (optional)</label><input type="date" name="until" value="${r.until}"></div></div>
      <div class="actions">${isNew ? '' : '<button type="button" class="btn danger" data-del>Delete</button>'}<span class="grow"></span><button type="button" class="btn" data-back>Back</button><button class="btn primary">Save</button></div>
    </form>`, el => {
    const f = el.querySelector('#rf');
    el.querySelector('[data-back]').onclick = meDialog;
    el.querySelector('[data-del]')?.addEventListener('click', async () => { await op({ type: 'deleteRule', memberId: m.id, ruleId: r.id }); meDialog(); });
    f.onsubmit = async e => {
      e.preventDefault();
      const days = [...f.querySelectorAll('input[name=d]:checked')].map(i => Number(i.value));
      if (!days.length) return toast('Pick at least one day');
      await op({ type: 'saveRule', memberId: m.id, rule: { id: r.id, label: f.label.value, days, start: f.start.value, end: f.end.value, every: Number(f.every.value), from: f.from.value, until: f.until.value } });
      meDialog();
    };
  });
}

function pickDialog(ds) {
  const m = me();
  openDialog(`${head(parse(ds).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }))}
    <div class="list">${m.shiftTypes.map(t => `<button class="item" data-set="${t.id}"><span class="badge ${t.off ? 'offday' : ''}" style="--c:${t.color}">${esc(t.code)}</span><div class="grow">${esc(t.name)}<div class="mono sub">${esc(hours(t))}</div></div>${m.shifts[ds] === t.id ? '✓' : ''}</button>`).join('')}
    <button class="item" data-set=""><span class="badge offday" style="--c:var(--muted)">–</span><div class="grow">Clear${m.recurring.length ? ' (back to regular hours)' : ''}</div></button></div>`, el => {
    el.querySelectorAll('[data-set]').forEach(b => b.onclick = async () => {
      closeDialog();
      await op({ type: 'setShifts', memberId: m.id, dates: [ds], typeId: b.dataset.set || null });
    });
  });
}

function groupDialog() {
  const g = S.group;
  openDialog(`${head('Calendar')}
    <form id="gf"><label>Name</label><div class="row"><input name="name" value="${esc(g.name)}" maxlength="50"><button class="btn small">Save</button></div></form>
    <div class="section"><h3>People</h3><div class="list">${g.members.map(m => `<div class="item"><span class="dot" style="--c:${m.color}"></span><span class="grow">${esc(m.name)}${m.id === S.me ? ' <span class="muted">(you)</span>' : ''}</span><button class="btn danger small" data-rm="${m.id}">Remove</button></div>`).join('') || '<div class="empty">No one yet</div>'}</div></div>
    <div class="actions" style="justify-content:space-between"><a class="btn small" href="/">All calendars</a><button class="btn primary small" data-share>Share link</button></div>`, el => {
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
  if (navigator.share) { try { await navigator.share({ title: S.group.name, text: 'Our shared calendar', url }); return; } catch {} }
  try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch { prompt('Copy this link', url); }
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
  if (d.toggle) {
    S.hidden.has(d.toggle) ? S.hidden.delete(d.toggle) : S.hidden.add(d.toggle);
    if (S.hidden.size >= S.group.members.length) S.hidden.delete(d.toggle);
    store.set('hidden:' + groupId, [...S.hidden]); return render();
  }
  if ('pick' in d) return pickDialog(S.selected);
  switch (d.act) {
    case 'prev': S.month--; if (S.month < 0) { S.month = 11; S.year--; } return render();
    case 'next': S.month++; if (S.month > 11) { S.month = 0; S.year++; } return render();
    case 'today': S.year = now.getFullYear(); S.month = now.getMonth(); S.selected = today(); return render();
    case 'edit': S.paint = me().shiftTypes[0]?.id ?? null; S.year = parse(S.selected).getFullYear(); S.month = parse(S.selected).getMonth(); return render();
    case 'done': S.paint = undefined; return render();
    case 'me': return meDialog();
    case 'who': return whoDialog();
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

// keep in sync with friends
setInterval(() => refresh(), 15000);
document.addEventListener('visibilitychange', () => refresh());

if (groupId) { $('#app').innerHTML = '<div class="hud mono"><span class="frame">ROSTER</span><span>LOADING…</span></div>'; refresh(); } else render();
