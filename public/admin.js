// Admin page: see everyone and every calendar, and help people who are stuck.
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeColor = c => (/^#[0-9a-f]{3,8}$/i.test(c || '') ? c : '#999');
const dot = c => `<span class="dot" style="--c:${safeColor(c)}"></span>`;
const fmtDate = t => {
  if (!t) return 'unknown';
  const d = new Date(t);
  return isNaN(d) ? 'unknown' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};

// The token is shared with the main app (localStorage "token").
const getToken = () => { try { return localStorage.getItem('token') || ''; } catch { return ''; } };
const setToken = t => { try { t ? localStorage.setItem('token', t) : localStorage.removeItem('token'); } catch {} };

class SignedOut extends Error {}
async function api(path, body) {
  const headers = { Authorization: 'Bearer ' + getToken() };
  if (body) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch('/api' + path, body ? { method: 'POST', headers, body: JSON.stringify(body) } : { headers });
  } catch { throw new Error("Can't reach the server. Check your internet."); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/auth/login') throw new SignedOut(data.error || 'Signed out');
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}

function toast(msg, bad) {
  const t = $('#toast'); t.textContent = msg; t.classList.toggle('bad', !!bad); t.classList.add('show');
  // A popover, so it shows on top of an open dialog too.
  if (t.showPopover) { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); }
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { t.classList.remove('show'); if (t.hidePopover && t.matches(':popover-open')) t.hidePopover(); }, bad ? 4000 : 2400);
}

const S = { me: null, data: null, tab: 'people', q: '' };
const app = $('#app');

// ---------- start ----------
async function start() {
  if (!getToken()) return renderSignIn();
  try {
    S.me = (await api('/me')).user;
  } catch (e) {
    if (e instanceof SignedOut) { setToken(''); return renderSignIn(); }
    app.innerHTML = `<div class="card gate"><h1>Can't load</h1><p class="err">${esc(e.message)}</p><div class="actions"><button class="btn primary" id="retry">Try again</button></div></div>`;
    $('#retry').onclick = start;
    return;
  }
  if (!S.me.isAdmin) return renderNotAdmin();
  await load();
}

function renderSignIn(msg) {
  app.innerHTML = `
    <form class="card signin" id="login">
      <div class="kicker">Admin</div>
      <h1>Sign in</h1>
      <p class="muted">Use your Shift Calendar username and password.</p>
      <label for="u">Username</label>
      <input id="u" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required>
      <label for="p">Password</label>
      <input id="p" name="password" type="password" autocomplete="current-password" required>
      ${msg ? `<p class="err">${esc(msg)}</p>` : ''}
      <div class="actions"><a class="btn quiet" href="/">Back to the app</a><button class="btn primary">Sign in</button></div>
    </form>`;
  const f = $('#login');
  f.username.focus();
  f.onsubmit = async e => {
    e.preventDefault();
    const btn = f.querySelector('.btn.primary'); btn.disabled = true;
    try {
      const r = await api('/auth/login', { username: f.username.value.trim(), password: f.password.value });
      setToken(r.token);
      start();
    } catch (err) { renderSignIn(err.message); }
  };
}

function renderNotAdmin() {
  app.innerHTML = `
    <div class="card gate">
      <div class="kicker">Admin</div>
      <h1>This page is for admins only</h1>
      <p class="muted">You're signed in as ${esc(S.me.name || S.me.username)} (${esc(S.me.username)}).</p>
      <div class="actions"><button class="btn quiet" id="out">Sign in as someone else</button><a class="btn primary" href="/">Back to the app</a></div>
    </div>`;
  $('#out').onclick = signOut;
}

async function signOut() {
  try { await api('/auth/logout', {}); } catch {}
  setToken(''); S.me = null; S.data = null;
  renderSignIn();
}

// ---------- overview ----------
async function load() {
  try {
    S.data = await api('/admin/overview');
  } catch (e) {
    if (e instanceof SignedOut) { setToken(''); return renderSignIn('You were signed out. Please sign in again.'); }
    if (!S.data) {
      app.innerHTML = `<div class="card gate"><h1>Can't load</h1><p class="err">${esc(e.message)}</p><div class="actions"><button class="btn primary" id="retry">Try again</button></div></div>`;
      $('#retry').onclick = start;
      return;
    }
    toast(e.message, true);
  }
  render();
}

function render() {
  const { users, calendars } = S.data;
  const focused = document.activeElement?.id === 'q';
  app.innerHTML = `
    <header class="appbar">
      <div class="title"><span class="kicker">Admin</span><b>Shift Calendar</b></div>
      <a class="btn quiet small" href="/">Open app</a>
      <button class="btn quiet small" id="out">Sign out</button>
    </header>
    <div class="stats">
      <div class="card"><b>${users.length}</b><span>${users.length === 1 ? 'person' : 'people'}</span></div>
      <div class="card"><b>${calendars.length}</b><span>${calendars.length === 1 ? 'calendar' : 'calendars'}</span></div>
    </div>
    <div class="toggle" role="group" aria-label="Show">
      <button aria-pressed="${S.tab === 'people'}" data-tab="people">People</button>
      <button aria-pressed="${S.tab === 'calendars'}" data-tab="calendars">Calendars</button>
    </div>
    <input class="search" id="q" type="search" placeholder="Search names, usernames, calendars" value="${esc(S.q)}" autocomplete="off" aria-label="Search">
    <div id="list"></div>`;
  $('#out').onclick = signOut;
  app.querySelectorAll('[data-tab]').forEach(b => (b.onclick = () => { S.tab = b.dataset.tab; render(); }));
  const q = $('#q');
  q.oninput = () => { S.q = q.value; renderList(); };
  if (focused) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
  renderList();
}

const has = (q, ...vals) => vals.some(v => String(v ?? '').toLowerCase().includes(q));

function renderList() {
  const q = S.q.trim().toLowerCase();
  const list = $('#list');
  if (S.tab === 'people') {
    const users = S.data.users.filter(u => !q || has(q, u.name, u.username, ...u.calendars.map(c => c.name)));
    list.innerHTML = users.map(personCard).join('') || `<p class="empty">${q ? 'Nobody matches that search.' : 'No one has signed up yet.'}</p>`;
  } else {
    const cals = S.data.calendars.filter(c => !q || has(q, c.name, c.id, ...c.members.map(m => m.name)));
    list.innerHTML = cals.map(calendarCard).join('') || `<p class="empty">${q ? 'No calendar matches that search.' : 'No calendars yet.'}</p>`;
  }
}

function personCard(u) {
  const you = S.me && u.id === S.me.id;
  return `
    <section class="card entry">
      <div class="head">${dot(u.color)}
        <div class="grow">
          <h2>${esc(u.name || u.username)}${u.isAdmin ? '<span class="tag">Admin</span>' : ''}${you ? '<span class="tag soft">You</span>' : ''}</h2>
          <div class="sub">${esc(u.username)} · <span class="nw">joined ${fmtDate(u.createdAt)}</span></div>
        </div>
      </div>
      ${u.calendars.length
        ? `<div class="links">${u.calendars.map(c => `<a href="/g/${encodeURIComponent(c.id)}">${esc(c.name || 'Untitled')}</a>`).join('')}</div>`
        : '<p class="sub" style="margin-top:8px">Not in any calendar</p>'}
      <div class="row-btns">
        <button class="btn small" data-act="code" data-id="${esc(u.id)}">Get a sign-in code</button>
        <button class="btn small" data-act="reset" data-id="${esc(u.id)}">Reset password</button>
        ${you ? '' : `<button class="btn danger small" data-act="delUser" data-id="${esc(u.id)}">Delete</button>`}
      </div>
    </section>`;
}

function calendarCard(c) {
  const members = c.members.map(m => `
    <li>${dot(m.color)}
      <span class="grow">${esc(m.name || 'No name')}${m.userId ? '' : ' <span class="tag soft">no account</span>'}</span>
      <button class="btn danger small" data-act="removeMember" data-id="${esc(c.id)}" data-member="${esc(m.id)}">Remove</button>
    </li>`).join('');
  return `
    <section class="card entry">
      <div class="head">
        <div class="grow">
          <h2>${esc(c.name || 'Untitled')}</h2>
          <div class="sub"><span class="nw">Made ${fmtDate(c.createdAt)}</span> · <span class="nw">changed ${fmtDate(c.updatedAt)}</span></div>
        </div>
        <a class="btn small" href="/g/${encodeURIComponent(c.id)}">Open</a>
      </div>
      ${members ? `<ul class="members">${members}</ul>` : '<p class="sub" style="margin-top:8px">Nobody in it yet</p>'}
      <div class="row-btns">
        <button class="btn small" data-act="rename" data-id="${esc(c.id)}">Rename</button>
        <button class="btn danger small" data-act="delCal" data-id="${esc(c.id)}">Delete calendar</button>
      </div>
    </section>`;
}

// ---------- dialogs ----------
const dlg = $('#dlg');
const head = title => `<div class="dlg-head"><h2>${title}</h2><button class="icon-btn" data-close aria-label="Close">✕</button></div>`;
function openDialog(html) {
  $('#dlg-body').innerHTML = html;
  dlg.querySelectorAll('[data-close]').forEach(b => (b.onclick = () => dlg.close()));
  if (!dlg.open) dlg.showModal();
  return $('#dlg-body');
}
dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });

// Run an admin action, then reload. Errors show inside the dialog when one is open.
async function run(body, done) {
  try {
    const r = await api('/admin/op', body);
    await load();
    done(r);
    return r;
  } catch (e) {
    if (e instanceof SignedOut) { dlg.close(); setToken(''); return renderSignIn('You were signed out. Please sign in again.'); }
    const box = dlg.open && $('#dlg-body .err-slot');
    if (box) box.innerHTML = `<p class="err">${esc(e.message)}</p>`;
    else toast(e.message, true);
  }
}

// A simple "are you sure" dialog. If `typeThis` is set, the button only works after typing it.
function confirmDialog({ title, text, button, typeThis, danger = true, onYes }) {
  const body = openDialog(`${head(esc(title))}
    <form>
      <p>${text}</p>
      ${typeThis ? `<label for="confirm">Type <b>${esc(typeThis)}</b> to confirm</label>
        <input id="confirm" autocomplete="off" autocapitalize="none" spellcheck="false">` : ''}
      <div class="err-slot"></div>
      <div class="actions">
        <button type="button" class="btn quiet" data-close>Cancel</button>
        <button class="btn ${danger ? 'red' : 'primary'}" ${typeThis ? 'disabled' : ''}>${esc(button)}</button>
      </div>
    </form>`);
  const f = body.querySelector('form');
  const go = f.querySelector('.btn.red, .btn.primary');
  f.querySelectorAll('[data-close]').forEach(b => (b.onclick = () => dlg.close()));
  if (typeThis) {
    const box = f.querySelector('#confirm');
    box.oninput = () => (go.disabled = box.value.trim().toLowerCase() !== typeThis.trim().toLowerCase());
    box.focus();
  }
  f.onsubmit = async e => {
    e.preventDefault();
    if (go.disabled) return;
    go.disabled = true;
    await onYes();
    if (dlg.open) go.disabled = false;
  };
}

const userById = id => S.data.users.find(u => u.id === id);
const calById = id => S.data.calendars.find(c => c.id === id);

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied'); }
  catch { prompt('Copy this', text); }
}

const actions = {
  async code(id) {
    const u = userById(id);
    await run({ type: 'signInCode', userId: id }, r => {
      openDialog(`${head('Sign-in code')}
        <p>For <b>${esc(u.name || u.username)}</b>. On their phone they tap <b>Sign in</b>, then <b>Sign in with a code</b>, and type:</p>
        <div class="big-code">${esc(r.code)}</div>
        <p class="muted center">Works once, for 10 minutes.</p>
        <div class="actions"><button class="btn" id="cp">Copy</button><button class="btn primary" data-close>Done</button></div>`);
      $('#cp').onclick = () => copy(r.code);
      toast('Code made');
    });
  },
  reset(id) {
    const u = userById(id);
    confirmDialog({
      title: 'Reset password?',
      text: `<b>${esc(u.name || u.username)}</b> gets a new password and is signed out everywhere. Their old password stops working.`,
      button: 'Reset password',
      onYes: () => run({ type: 'resetPassword', userId: id }, r => {
        openDialog(`${head('New password')}
          <p>New password for <b>${esc(u.username)}</b>:</p>
          <div class="big-code pw">${esc(r.password)}</div>
          <p class="muted">Send it to them. They can change it in the app later. You won't see it again after you close this.</p>
          <div class="actions"><button class="btn" id="cp">Copy</button><button class="btn primary" data-close>Done</button></div>`);
        $('#cp').onclick = () => copy(r.password);
        toast('Password reset');
      }),
    });
  },
  delUser(id) {
    const u = userById(id);
    const n = u.calendars.length;
    confirmDialog({
      title: 'Delete this person?',
      text: `This deletes <b>${esc(u.name || u.username)}</b>'s account${n ? ` and removes them from ${n} ${n === 1 ? 'calendar' : 'calendars'}` : ''}. You can't undo this.`,
      button: 'Delete for good',
      typeThis: u.username,
      onYes: () => run({ type: 'deleteUser', userId: id }, () => { dlg.close(); toast('Deleted'); }),
    });
  },
  rename(id) {
    const c = calById(id);
    const body = openDialog(`${head('Rename calendar')}
      <form>
        <label for="nm">Name</label>
        <input id="nm" name="name" value="${esc(c.name)}" maxlength="60" required>
        <div class="err-slot"></div>
        <div class="actions"><button type="button" class="btn quiet" data-close>Cancel</button><button class="btn primary">Save</button></div>
      </form>`);
    const f = body.querySelector('form');
    f.querySelectorAll('[data-close]').forEach(b => (b.onclick = () => dlg.close()));
    f.name.select();
    f.onsubmit = async e => {
      e.preventDefault();
      const name = f.name.value.trim();
      if (!name) return;
      await run({ type: 'renameCalendar', calendarId: id, name }, () => { dlg.close(); toast('Renamed'); });
    };
  },
  removeMember(id, memberId) {
    const c = calById(id);
    const m = c.members.find(m => m.id === memberId);
    confirmDialog({
      title: 'Remove from calendar?',
      text: `<b>${esc(m.name || 'This person')}</b> and all their shifts will be taken out of <b>${esc(c.name || 'this calendar')}</b>.${m.userId ? ' Their account stays.' : ''}`,
      button: 'Remove',
      onYes: () => run({ type: 'removeMember', calendarId: id, memberId }, () => { dlg.close(); toast('Removed'); }),
    });
  },
  delCal(id) {
    const c = calById(id);
    confirmDialog({
      title: 'Delete this calendar?',
      text: `This deletes <b>${esc(c.name || 'this calendar')}</b> and all the shifts in it${c.members.length ? ` (${c.members.length} ${c.members.length === 1 ? 'person' : 'people'})` : ''}. You can't undo this.`,
      button: 'Delete for good',
      typeThis: c.name || 'Untitled',
      onYes: () => run({ type: 'deleteCalendar', calendarId: id }, () => { dlg.close(); toast('Calendar deleted'); }),
    });
  },
};

app.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (b) actions[b.dataset.act](b.dataset.id, b.dataset.member);
});

start();
