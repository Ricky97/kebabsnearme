// Shared shift calendar. Zero dependencies: run with `node server.js`.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');

// ---------- storage ----------
// With DATABASE_URL set (e.g. Neon Postgres on Vercel) calendars and accounts live in Postgres.
// Without it they are saved as JSON files in DATA_DIR, handy for running locally.
// User records look like { id, username, pass, name, color, kind, shiftTypes, recurring, secrets, calendars: [ids], createdAt }.
// Getters add `first: true` to the earliest user, who is admin when ADMIN_USERS isn't set.
const ID_RE = /^[A-Za-z0-9]{8,32}$/;

function newId(len = 10) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(len);
  return Array.from(bytes, b => chars[b % chars.length]).join('');
}

const DB_URL = process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_PRISMA_URL;
const storage = DB_URL ? postgresStorage(DB_URL)
  : process.env.VERCEL ? new Proxy({}, { get: () => noDb }) // Vercel has no lasting disk
  : fileStorage(DATA_DIR);
async function noDb() { throw new Error('No database connected yet. Set DATABASE_URL.'); }

function fileStorage(dir) {
  const sub = name => { const d = path.join(dir, name); fs.mkdirSync(d, { recursive: true }); return d; };
  const usersDir = sub('users'), sessionsDir = sub('sessions'), codesDir = sub('codes');
  const read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
  const write = (f, v) => { fs.writeFileSync(f + '.tmp', JSON.stringify(v)); fs.renameSync(f + '.tmp', f); };
  const drop = f => fs.rmSync(f, { force: true });
  const jsonFiles = d => fs.readdirSync(d).filter(f => /^[A-Za-z0-9]+\.json$/.test(f)).map(f => path.join(d, f));
  // Calendars sit at the top of DATA_DIR as <id>.json, users in users/<id>.json,
  // sessions in sessions/<sha256 of token>.json and sign-in codes in codes/<CODE>.json.
  const file = id => path.join(dir, id + '.json');
  const ufile = id => path.join(usersDir, id + '.json');
  const get = async id => (ID_RE.test(id) ? read(file(id)) : null);
  const put = async g => write(file(g.id), g);
  const allUsers = () => jsonFiles(usersDir).map(read).filter(Boolean).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
  // Add the `first` flag to a user record.
  const mark = u => { if (!u) return null; const f = allUsers()[0]; return { ...u, first: f?.id === u.id }; };
  const userById = async id => (ID_RE.test(id || '') ? mark(read(ufile(id))) : null);
  return {
    get, create: put,
    async update(id, fn) { const g = await get(id); if (!g) return null; const r = fn(g); g.updatedAt = Date.now(); await put(g); return { g, r }; },
    async list() { return jsonFiles(dir).map(read).filter(Boolean); },
    async names(ids) { return ids.map(id => ID_RE.test(id) && read(file(id))).filter(Boolean).map(g => ({ id: g.id, name: g.name })); },
    // Delete a calendar and drop it from every user's list.
    async remove(id) {
      if (!(await get(id))) return false;
      drop(file(id));
      for (const u of allUsers()) if (u.calendars?.includes(id)) write(ufile(u.id), { ...u, calendars: u.calendars.filter(c => c !== id) });
      return true;
    },

    userById,
    async userByName(name) { return mark(allUsers().find(u => u.username === name)); },
    async userBySession(hash) { const s = read(path.join(sessionsDir, hash + '.json')); return s ? userById(s.userId) : null; },
    async users() { return allUsers().map((u, i) => ({ ...u, first: i === 0 })); },
    async createUser(u) { if (allUsers().some(x => x.username === u.username)) return false; write(ufile(u.id), u); return true; },
    // Shallow-merge `set` into the user and merge `secrets` (null values delete keys).
    async patchUser(id, set, secrets = {}) {
      const u = read(ufile(id)); if (!u) return null;
      Object.assign(u, set);
      u.secrets = { ...u.secrets, ...secrets };
      for (const k in u.secrets) if (u.secrets[k] === null) delete u.secrets[k];
      write(ufile(id), u);
      return mark(u);
    },
    // Add (on = true) or remove a calendar id in a user's list.
    async linkCal(userId, calId, on) {
      const u = read(ufile(userId)); if (!u) return;
      const has = (u.calendars ||= []).includes(calId);
      if (on && !has) u.calendars.push(calId);
      else if (!on && has) u.calendars = u.calendars.filter(c => c !== calId);
      else return;
      write(ufile(userId), u);
    },
    async deleteUser(id) {
      drop(ufile(id));
      for (const d of [sessionsDir, codesDir]) for (const f of jsonFiles(d)) if (read(f)?.userId === id) drop(f);
    },

    async addSession(hash, userId) { write(path.join(sessionsDir, hash + '.json'), { userId, createdAt: Date.now() }); },
    async dropSession(hash) { drop(path.join(sessionsDir, hash + '.json')); },
    // Delete all of a user's sessions except `keep` (a token hash, or null for all).
    async dropSessions(userId, keep = null) {
      for (const f of jsonFiles(sessionsDir)) if (read(f)?.userId === userId && path.basename(f, '.json') !== keep) drop(f);
    },
    async addCode(code, userId, expiresAt) {
      for (const f of jsonFiles(codesDir)) if (read(f)?.expiresAt < Date.now()) drop(f); // tidy old ones
      write(path.join(codesDir, code + '.json'), { userId, expiresAt });
    },
    // Use up a code. Returns the user id, or null if it's unknown or expired.
    async takeCode(code) {
      const f = path.join(codesDir, code + '.json'); const c = read(f);
      if (!c) return null;
      drop(f);
      return c.expiresAt > Date.now() ? c.userId : null;
    },
  };
}

function postgresStorage(url) {
  const { Pool } = require('pg');
  // Hosted databases (Supabase, Neon) need SSL. Drop sslmode from the URL so our ssl setting applies.
  const local = /localhost|127\.0\.0\.1/.test(url);
  const clean = url.replace(/([?&])sslmode=[^&]*&?/, '$1').replace(/[?&]$/, '');
  const pool = new Pool({ connectionString: clean, max: 3, ssl: local ? false : { rejectUnauthorized: false } });
  let ready;
  // Row level security with no policies blocks Supabase's public API from the tables. The app's own role owns them, so it still has access.
  const init = () => ready ||= pool.query(`CREATE TABLE IF NOT EXISTS calendars (id text PRIMARY KEY, doc jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
    ALTER TABLE calendars ENABLE ROW LEVEL SECURITY;
    CREATE TABLE IF NOT EXISTS users (id text PRIMARY KEY, username text UNIQUE NOT NULL, doc jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
    ALTER TABLE users ENABLE ROW LEVEL SECURITY;
    CREATE TABLE IF NOT EXISTS sessions (token_hash text PRIMARY KEY, user_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
    CREATE INDEX IF NOT EXISTS sessions_user_id ON sessions (user_id);
    ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
    CREATE TABLE IF NOT EXISTS codes (code text PRIMARY KEY, user_id text NOT NULL, expires_at timestamptz NOT NULL);
    ALTER TABLE codes ENABLE ROW LEVEL SECURITY;`).catch(e => { ready = null; throw e; });
  const q = async (sql, params) => { await init(); return (await pool.query(sql, params)).rows; };
  // Select a user's doc plus whether they are the earliest user, in one round trip.
  const FIRST = `u.id = (SELECT id FROM users ORDER BY created_at, id LIMIT 1) AS first`;
  const user = rows => (rows[0] ? { ...rows[0].doc, first: rows[0].first } : null);
  const json = v => JSON.stringify(v);
  return {
    async get(id) { return (await q('SELECT doc FROM calendars WHERE id = $1', [id]))[0]?.doc || null; },
    async create(g) { await q('INSERT INTO calendars (id, doc) VALUES ($1, $2::jsonb)', [g.id, json(g)]); },
    // Lock the row so two friends saving at once don't overwrite each other.
    // Statements are batched into two round trips to keep saves quick. The id is checked against ID_RE first.
    async update(id, fn) {
      await init();
      if (!ID_RE.test(id)) return null;
      const c = await pool.connect();
      try {
        const res = await c.query(`BEGIN; SELECT doc FROM calendars WHERE id = '${id}' FOR UPDATE;`);
        const row = res[1].rows[0];
        if (!row) { await c.query('ROLLBACK'); return null; }
        const g = row.doc; const r = fn(g); g.updatedAt = Date.now();
        await c.query(`UPDATE calendars SET doc = ${c.escapeLiteral(JSON.stringify(g))}::jsonb, updated_at = now() WHERE id = '${id}'; COMMIT;`);
        return { g, r };
      } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
    },
    async list() { return (await q('SELECT doc FROM calendars ORDER BY updated_at DESC')).map(r => r.doc); },
    async names(ids) {
      const rows = await q(`SELECT id, doc->>'name' AS name FROM calendars WHERE id = ANY($1::text[])`, [ids]);
      return ids.map(id => rows.find(r => r.id === id)).filter(Boolean);
    },
    // Delete a calendar and drop it from every user's list in one statement.
    async remove(id) {
      const rows = await q(`WITH d AS (DELETE FROM calendars WHERE id = $1::text RETURNING id),
        u AS (UPDATE users SET doc = jsonb_set(doc, '{calendars}', (doc->'calendars') - $1::text) WHERE doc->'calendars' ? $1::text)
        SELECT count(*)::int AS n FROM d`, [id]);
      return rows[0].n > 0;
    },

    async userById(id) { return user(await q(`SELECT u.doc, ${FIRST} FROM users u WHERE u.id = $1`, [id])); },
    async userByName(name) { return user(await q(`SELECT u.doc, ${FIRST} FROM users u WHERE u.username = $1`, [name])); },
    async userBySession(hash) {
      return user(await q(`SELECT u.doc, ${FIRST} FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1`, [hash]));
    },
    async users() { return (await q(`SELECT u.doc, ${FIRST} FROM users u ORDER BY u.created_at, u.id`)).map(r => ({ ...r.doc, first: r.first })); },
    async createUser(u) {
      return (await q('INSERT INTO users (id, username, doc) VALUES ($1, $2, $3::jsonb) ON CONFLICT (username) DO NOTHING RETURNING id', [u.id, u.username, json(u)])).length > 0;
    },
    // Merge in one atomic statement, so two saves at once don't lose each other's changes.
    async patchUser(id, set, secrets = {}) {
      return user(await q(`UPDATE users u SET doc = u.doc || $2::jsonb
          || jsonb_build_object('secrets', jsonb_strip_nulls(COALESCE(u.doc->'secrets', '{}'::jsonb) || $3::jsonb))
        WHERE u.id = $1 RETURNING u.doc, ${FIRST}`, [id, json(set), json(secrets)]));
    },
    async linkCal(userId, calId, on) {
      if (on) await q(`UPDATE users SET doc = jsonb_set(doc, '{calendars}', COALESCE(doc->'calendars', '[]'::jsonb) || to_jsonb($2::text))
        WHERE id = $1 AND NOT COALESCE(doc->'calendars' ? $2::text, false)`, [userId, calId]);
      else await q(`UPDATE users SET doc = jsonb_set(doc, '{calendars}', (doc->'calendars') - $2::text)
        WHERE id = $1 AND doc->'calendars' ? $2::text`, [userId, calId]);
    },
    async deleteUser(id) {
      await q(`WITH s AS (DELETE FROM sessions WHERE user_id = $1::text), c AS (DELETE FROM codes WHERE user_id = $1::text)
        DELETE FROM users WHERE id = $1::text`, [id]);
    },

    async addSession(hash, userId) { await q('INSERT INTO sessions (token_hash, user_id) VALUES ($1, $2)', [hash, userId]); },
    async dropSession(hash) { await q('DELETE FROM sessions WHERE token_hash = $1', [hash]); },
    async dropSessions(userId, keep = null) { await q('DELETE FROM sessions WHERE user_id = $1 AND token_hash IS DISTINCT FROM $2::text', [userId, keep]); },
    async addCode(code, userId, expiresAt) {
      await q(`WITH old AS (DELETE FROM codes WHERE expires_at < now())
        INSERT INTO codes (code, user_id, expires_at) VALUES ($1, $2, to_timestamp($3::double precision / 1000))`, [code, userId, expiresAt]);
    },
    async takeCode(code) {
      const rows = await q('DELETE FROM codes WHERE code = $1 RETURNING user_id, expires_at > now() AS ok', [code]);
      return rows[0]?.ok ? rows[0].user_id : null;
    },
  };
}

// ---------- validation helpers ----------
const str = (v, max = 40) => String(v ?? '').trim().slice(0, max);
// Keep up to n visible characters, so an emoji like 🏖️ isn't cut in half.
const seg = new Intl.Segmenter();
const chars = (v, n) => [...seg.segment(String(v ?? '').trim())].slice(0, n).map(x => x.segment).join('');
const color = v => (/^#[0-9a-fA-F]{6}$/.test(v) ? v : '#2e4a6b');
const time = (v, d) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : d);
const date = v => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

function defaultShiftTypes() {
  return [
    { id: newId(6), code: 'D', name: 'Day', start: '07:00', end: '15:00', color: '#e0a73a', off: false },
    { id: newId(6), code: 'A', name: 'Afternoon', start: '15:00', end: '23:00', color: '#d9703c', off: false },
    { id: newId(6), code: 'N', name: 'Night', start: '23:00', end: '07:00', color: '#2e4a6b', off: false },
    { id: newId(6), code: 'L', name: 'Leave', start: '', end: '', color: '#2f7d79', off: true },
  ];
}

function cleanShiftType(t) {
  const allDay = !t.start || !t.end;
  return {
    id: ID_RE.test(t.id || '') || /^[A-Za-z0-9]{6}$/.test(t.id || '') ? t.id : newId(6),
    code: chars(t.code, 3).toUpperCase() || '?',
    name: str(t.name, 30) || 'Shift',
    start: allDay ? '' : time(t.start, '09:00'),
    end: allDay ? '' : time(t.end, '17:00'),
    color: color(t.color),
    off: !!t.off,
    placeId: /^[A-Za-z0-9]{6}$/.test(t.placeId || '') ? t.placeId : '',
  };
}

// Workplaces: a person can work at more than one. Shifts and regular hours can say which.
const cleanPlace = p => ({ id: /^[A-Za-z0-9]{6}$/.test(p.id || '') ? p.id : newId(6), name: str(p.name, 30) || 'Work' });
const cleanPlaces = v => (Array.isArray(v) ? v.slice(0, 6).map(cleanPlace) : []);

// Holidays: a stretch of days off. While one runs it replaces your shifts and regular hours.
function cleanHoliday(h) {
  const from = date(h.from) || new Date().toISOString().slice(0, 10);
  const to = date(h.to);
  return {
    id: /^[A-Za-z0-9]{6,32}$/.test(h.id || '') ? h.id : newId(6),
    title: str(h.title, 40),
    from, to: to && to >= from ? to : from,
  };
}
const cleanHolidays = v => (Array.isArray(v) ? v.slice(-100).map(cleanHoliday) : []);

function cleanRule(r) {
  const days = Array.isArray(r.days) ? [...new Set(r.days.map(Number).filter(d => d >= 0 && d <= 6))] : [];
  return {
    id: /^[A-Za-z0-9]{6,32}$/.test(r.id || '') ? r.id : newId(6),
    label: str(r.label, 30) || 'Work',
    days: days.length ? days : [1, 2, 3, 4, 5],
    start: time(r.start, '09:00'),
    end: time(r.end, '17:00'),
    every: [1, 2, 3, 4].includes(Number(r.every)) ? Number(r.every) : 1,
    from: date(r.from) || new Date().toISOString().slice(0, 10),
    until: date(r.until) || '',
    placeId: /^[A-Za-z0-9]{6}$/.test(r.placeId || '') ? r.placeId : '',
  };
}

// Life events: a dinner, a birthday, a trip. Private ones are stored as "Busy";
// the real title only stays on the owner's phone.
const REPEATS = ['daily', 'weekly', 'fortnightly', 'monthly', 'yearly'];
function cleanEvent(e) {
  const d = date(e.date) || new Date().toISOString().slice(0, 10);
  const until = date(e.until);
  const timed = e.start && e.end;
  return {
    id: /^[A-Za-z0-9]{6,32}$/.test(e.id || '') ? e.id : newId(6),
    title: e.private ? 'Busy' : (str(e.title, 60) || 'Event'),
    date: d,
    until: until && until > d ? until : '',
    start: timed ? time(e.start, '') : '',
    end: timed ? time(e.end, '') : '',
    busy: !!e.busy,
    private: !!e.private,
    // Repeats: every day/week/2 weeks/month/year, optionally stopping on a date. "skip" holds deleted repeats.
    repeat: REPEATS.includes(e.repeat) ? e.repeat : '',
    repeatUntil: REPEATS.includes(e.repeat) && date(e.repeatUntil) > d ? date(e.repeatUntil) : '',
    skip: REPEATS.includes(e.repeat) && Array.isArray(e.skip) ? [...new Set(e.skip.map(date).filter(Boolean))].slice(-200) : [],
    // People from the calendar who are invited: member id -> '' (no answer yet), 'yes' or 'no'.
    guests: e.private || !e.guests || typeof e.guests !== 'object' ? {} : Object.fromEntries(Object.entries(e.guests)
      .filter(([id]) => ID_RE.test(id) || /^[A-Za-z0-9]{8}$/.test(id)).slice(0, 30).map(([id, a]) => [id, ['yes', 'no'].includes(a) ? a : ''])),
  };
}

// Profile fields shared by calendar members and user accounts.
function cleanProfile(p, fallbackName = 'Friend') {
  const kind = ['shift', 'office', 'none'].includes(p.kind) ? p.kind : 'shift';
  const recurring = Array.isArray(p.recurring) ? p.recurring.slice(0, 10).map(cleanRule) : [];
  if (kind === 'office' && !recurring.length) recurring.push(cleanRule({ label: 'Work' }));
  return {
    name: str(p.name, 24) || fallbackName, color: color(p.color), kind,
    shiftTypes: Array.isArray(p.shiftTypes) && p.shiftTypes.length ? p.shiftTypes.slice(0, 12).map(cleanShiftType) : defaultShiftTypes(),
    recurring, places: cleanPlaces(p.places), holidays: cleanHolidays(p.holidays),
  };
}

// ---------- operations ----------
function member(g, id) {
  const m = g.members.find(m => m.id === id);
  if (!m) throw new Error('Unknown member');
  return m;
}

// A day's shifts: stored as one id, or a list when someone works two places that day.
const shiftIds = (m, d) => [].concat(m.shifts[d] || []);
function putShifts(m, d, ids) {
  ids = [...new Set(ids)].filter(id => m.shiftTypes.some(t => t.id === id)).slice(0, 3);
  if (!ids.length) delete m.shifts[d]; else m.shifts[d] = ids.length === 1 ? ids[0] : ids;
}

function apply(g, op) {
  switch (op.type) {
    case 'rename':
      g.name = str(op.name, 50) || g.name; break;
    case 'addMember': {
      if (g.members.length >= 30) throw new Error('Group is full');
      const m = { id: newId(8), ...cleanProfile(op), shifts: {}, events: [] };
      g.members.push(m);
      return m.id;
    }
    case 'updateMember': {
      const m = member(g, op.memberId);
      if (op.name !== undefined) m.name = str(op.name, 24) || m.name;
      if (op.color !== undefined) m.color = color(op.color);
      break;
    }
    case 'removeMember':
      g.members = g.members.filter(m => m.id !== op.memberId); break;
    case 'saveShiftType': {
      const m = member(g, op.memberId);
      const t = cleanShiftType(op.shiftType || {});
      const i = m.shiftTypes.findIndex(x => x.id === t.id);
      if (i >= 0) m.shiftTypes[i] = t;
      else if (m.shiftTypes.length < 12) m.shiftTypes.push(t);
      break;
    }
    case 'deleteShiftType': {
      const m = member(g, op.memberId);
      m.shiftTypes = m.shiftTypes.filter(t => t.id !== op.typeId);
      for (const d in m.shifts) putShifts(m, d, shiftIds(m, d).filter(id => id !== op.typeId));
      break;
    }
    case 'setShifts': {
      // A day holds one shift per workplace (and a day off clears the rest).
      // typeId sets that shift; no typeId with removeId takes one off; no typeId at all clears the day.
      const m = member(g, op.memberId);
      const dates = (Array.isArray(op.dates) ? op.dates : []).map(date).filter(Boolean).slice(0, 400);
      const t = op.typeId && m.shiftTypes.find(t => t.id === op.typeId);
      for (const d of dates) {
        let ids = shiftIds(m, d);
        if (t) {
          ids = t.off ? [] : ids.filter(id => { const o = m.shiftTypes.find(x => x.id === id); return o && !o.off && (o.placeId || '') !== (t.placeId || ''); });
          ids.push(t.id);
        } else ids = op.removeId ? ids.filter(id => id !== op.removeId) : [];
        putShifts(m, d, ids);
      }
      break;
    }
    case 'savePlaces': {
      const m = member(g, op.memberId);
      m.places = cleanPlaces(op.places);
      const ok = new Set(m.places.map(p => p.id));
      for (const t of m.shiftTypes) if (t.placeId && !ok.has(t.placeId)) t.placeId = '';
      for (const r of m.recurring) if (r.placeId && !ok.has(r.placeId)) r.placeId = '';
      break;
    }
    case 'saveHoliday': {
      const m = member(g, op.memberId);
      m.holidays ||= [];
      const h = cleanHoliday(op.holiday || {});
      const i = m.holidays.findIndex(x => x.id === h.id);
      if (i >= 0) m.holidays[i] = h; else m.holidays.push(h);
      m.holidays = m.holidays.sort((a, b) => a.from.localeCompare(b.from)).slice(-100);
      return h.id;
    }
    case 'deleteHoliday': {
      const m = member(g, op.memberId);
      m.holidays = (m.holidays || []).filter(h => h.id !== op.holidayId);
      break;
    }
    case 'saveRule': {
      const m = member(g, op.memberId);
      const r = cleanRule(op.rule || {});
      const i = m.recurring.findIndex(x => x.id === r.id);
      if (i >= 0) m.recurring[i] = r;
      else if (m.recurring.length < 10) m.recurring.push(r);
      break;
    }
    case 'saveEvent': {
      const m = member(g, op.memberId);
      m.events ||= [];
      const ev = cleanEvent(op.event || {});
      const i = m.events.findIndex(x => x.id === ev.id);
      if (i >= 0) m.events[i] = ev;
      else if (m.events.length < 500) m.events.push(ev);
      else throw new Error('Too many events. Delete some old ones first.');
      return ev.id;
    }
    case 'rsvp': {
      // A guest answers an invite. memberId is the guest, so only they (or an admin) can answer.
      member(g, op.memberId);
      const ev = (member(g, op.ownerId).events || []).find(e => e.id === op.eventId);
      if (!ev || !(op.memberId in (ev.guests || {}))) throw new Error('That invite is gone');
      ev.guests[op.memberId] = ['yes', 'no'].includes(op.answer) ? op.answer : '';
      break;
    }
    case 'deleteEvent': {
      const m = member(g, op.memberId);
      m.events = (m.events || []).filter(x => x.id !== op.eventId);
      break;
    }
    case 'deleteRule': {
      const m = member(g, op.memberId);
      m.recurring = m.recurring.filter(r => r.id !== op.ruleId);
      break;
    }
    default:
      throw new Error('Unknown operation');
  }
}

// ---------- accounts ----------
// An error with an HTTP status, e.g. fail(403, 'Admins only').
const fail = (status, msg) => Object.assign(new Error(msg), { status });
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const scrypt = (pw, salt) => new Promise((ok, no) => crypto.scrypt(pw, salt, 64, (e, k) => (e ? no(e) : ok(k))));

async function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + (await scrypt(pw, salt)).toString('hex');
}
async function checkPassword(pw, stored) {
  const [salt, hash] = String(stored || 'x:').split(':');
  const key = await scrypt(String(pw ?? ''), salt);
  const want = Buffer.from(hash, 'hex');
  return want.length === key.length && crypto.timingSafeEqual(want, key);
}

const USERNAME_RE = /^[a-z0-9_.-]{3,24}$/;
const username = v => String(v ?? '').trim().toLowerCase();
function checkNewPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 6) throw fail(400, 'Passwords need at least 6 characters');
  if (pw.length > 200) throw fail(400, 'That password is too long');
}

// Admins are listed in ADMIN_USERS. If it's empty, the first person to sign up is admin.
const ADMINS = (process.env.ADMIN_USERS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const isAdmin = u => (ADMINS.length ? ADMINS.includes(u.username) : !!u.first);

// Sign-in codes for adding another phone: 6 easy-to-read characters, single use, 10 minutes.
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
async function makeCode(userId) {
  const code = Array.from(crypto.randomBytes(6), b => CODE_CHARS[b % CODE_CHARS.length]).join('');
  const expiresAt = Date.now() + 10 * 60_000;
  await storage.addCode(code, userId, expiresAt);
  return { code, expiresAt };
}

// Failed sign-in tries per key, kept in memory: at most 10 per 15 minutes.
const tries = new Map();
function tooMany(key) {
  const recent = (tries.get(key) || []).filter(t => t > Date.now() - 15 * 60_000);
  tries.set(key, recent);
  if (recent.length >= 10) throw fail(429, 'Too many tries. Wait a few minutes.');
}
const failed = key => tries.get(key).push(Date.now());

// The user as the app sees it: no password, calendar ids turned into { id, name }.
async function publicUser(u) {
  const ids = u.calendars || [];
  return {
    id: u.id, username: u.username, name: u.name, color: u.color, kind: u.kind,
    shiftTypes: u.shiftTypes, recurring: u.recurring, places: u.places || [], holidays: u.holidays || [], secrets: u.secrets || {},
    calendars: ids.length ? await storage.names(ids) : [], isAdmin: isAdmin(u), createdAt: u.createdAt,
  };
}

async function signIn(u) {
  const token = crypto.randomBytes(32).toString('hex');
  await storage.addSession(sha(token), u.id);
  return { token, user: await publicUser(u) };
}

const tokenOf = req => /^Bearer ([0-9a-f]{64})$/.exec(req.headers.authorization || '')?.[1] || null;
async function currentUser(req) { const t = tokenOf(req); return t ? storage.userBySession(sha(t)) : null; }
async function needUser(req) { const u = await currentUser(req); if (!u) throw fail(401, 'Signed out'); return u; }

// Run fn on every calendar in the user's list (e.g. to update their members).
const eachCalendar = (u, fn) => Promise.all((u.calendars || []).map(id => storage.update(id, fn)));

// Delete a user, their sessions and codes, and their members in every calendar.
async function removeUser(u) {
  await eachCalendar(u, g => { g.members = g.members.filter(m => m.userId !== u.id); });
  await storage.deleteUser(u.id);
}

// ---------- Roster import: read a screenshot with Claude ----------
let anthropic;
const importUse = new Map(); // userId -> [timestamps]
const ROSTER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['entries', 'note'],
  properties: {
    note: { type: 'string', description: 'Empty, or one short sentence if the picture is not a roster or is hard to read.' },
    entries: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['date', 'label', 'color'],
        properties: {
          date: { type: 'string', description: 'YYYY-MM-DD' },
          label: { type: 'string', description: 'The text code shown, or a 1 to 3 word description of the icon, like "orange sun"' },
          color: { type: 'string', description: 'Main colour of the marker as #rrggbb' },
        },
      },
    },
  },
};

async function readRoster(u, body) {
  if (!process.env.ANTHROPIC_API_KEY) throw fail(503, 'Screenshot import is not set up yet. Ask the admin to add an ANTHROPIC_API_KEY.');
  const m = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(String(body.image || ''));
  if (!m) throw fail(400, 'That file did not look like a picture');
  const now = Date.now();
  const recent = (importUse.get(u.id) || []).filter(t => now - t < 3600_000);
  if (recent.length >= 30) throw fail(429, 'That is a lot of imports. Try again in an hour.');
  importUse.set(u.id, [...recent, now]);

  const types = (Array.isArray(body.types) ? body.types : []).slice(0, 30)
    .map(t => `- ${str(t.code, 8)} = ${str(t.name, 30)}`).join('\n');
  const today = new Date().toISOString().slice(0, 10);
  const prompt = `This is a screenshot of someone's work roster calendar. Today is ${today}.

List every day in the main month shown that has a shift marker on it.
- Use the month and year from the screenshot's header. If no year is shown, use the next time that month comes around (or this month).
- Skip faded days that belong to the month before or after.
- Skip days with no marker. If a day has two markers, give the main (largest) one.
- label: if the day shows a text code (like PDL, EVE, DAY), give that code exactly. If it shows an icon, describe it in 1 to 3 words with its colour, like "yellow sun", "orange sun", "moon", "green star". Use the same wording every time the same icon appears.
- color: the main colour of that marker.
${types ? `\nThis person's shift codes, in case the roster uses the same ones:\n${types}\n` : ''}
If this is not a roster, return no entries and say why in note.`;

  anthropic ||= new (require('@anthropic-ai/sdk'))();
  let r;
  try {
    r = await anthropic.beta.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: ROSTER_SCHEMA } },
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } },
        { type: 'text', text: prompt },
      ] }],
    });
  } catch (e) {
    console.error('import', e.status, e.message);
    throw fail(502, e.status === 429 ? 'The scanner is busy. Try again in a minute.' : 'Could not read that picture. Try again.');
  }
  if (r.stop_reason === 'refusal') throw fail(422, 'Could not read that picture.');
  const text = r.content.filter(b => b.type === 'text').map(b => b.text).join('');
  let out;
  try { out = JSON.parse(text); } catch { throw fail(502, 'Could not read that picture. Try again.'); }
  const seen = new Set();
  const entries = (Array.isArray(out.entries) ? out.entries : [])
    .map(e => ({ date: date(e.date), label: str(e.label, 30), color: /^#[0-9a-f]{6}$/i.test(e.color) ? e.color.toLowerCase() : '#8a7f72' }))
    .filter(e => e.date && e.label && !seen.has(e.date) && seen.add(e.date))
    .sort((a, b) => a.date.localeCompare(b.date));
  return { entries, note: str(out.note, 200) };
}

async function accountRoute(req, route, body) {
  switch (route) {
    case 'POST auth/register': {
      const name = username(body.username);
      if (!USERNAME_RE.test(name)) throw fail(400, 'Usernames need 3 to 24 letters or numbers (_ . - are ok too)');
      checkNewPassword(body.password);
      const u = { id: newId(12), username: name, pass: await hashPassword(body.password), ...cleanProfile(body, name), secrets: {}, calendars: [], createdAt: Date.now() };
      if (!(await storage.createUser(u))) throw fail(409, 'That username is taken');
      return [201, await signIn(await storage.userById(u.id))];
    }
    case 'POST auth/login': {
      const name = username(body.username);
      tooMany(name);
      const u = await storage.userByName(name);
      // Check a password even for unknown names so both take the same time.
      if (!(await checkPassword(body.password, u?.pass)) || !u) { failed(name); throw fail(401, 'Wrong username or password'); }
      tries.delete(name);
      return [200, await signIn(u)];
    }
    case 'POST auth/code': {
      const key = 'code:' + (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
      tooMany(key);
      const code = String(body.code ?? '').trim().toUpperCase();
      const userId = /^[A-Z0-9]{6}$/.test(code) ? await storage.takeCode(code) : null;
      const u = userId && await storage.userById(userId);
      if (!u) { failed(key); throw fail(401, "That code didn't work. Make a new one."); }
      return [200, await signIn(u)];
    }
    case 'POST auth/logout':
      await needUser(req);
      await storage.dropSession(sha(tokenOf(req)));
      return [200, { ok: true }];
    case 'GET me':
      return [200, { user: await publicUser(await needUser(req)) }];
    case 'POST me': {
      const u = await needUser(req);
      const set = {};
      if (body.name !== undefined) set.name = str(body.name, 24) || u.name;
      if (body.color !== undefined) set.color = color(body.color);
      if (body.kind !== undefined) set.kind = ['shift', 'office', 'none'].includes(body.kind) ? body.kind : u.kind;
      if (Array.isArray(body.shiftTypes)) set.shiftTypes = body.shiftTypes.slice(0, 12).map(cleanShiftType);
      if (Array.isArray(body.recurring)) set.recurring = body.recurring.slice(0, 10).map(cleanRule);
      if (Array.isArray(body.places)) set.places = cleanPlaces(body.places);
      if (Array.isArray(body.holidays)) set.holidays = cleanHolidays(body.holidays);
      // Real titles of private events, keyed by event id. null removes one.
      const secrets = {};
      if (body.secrets && typeof body.secrets === 'object') {
        for (const [k, v] of Object.entries(body.secrets)) {
          if (/^[A-Za-z0-9]{6,32}$/.test(k)) secrets[k] = v === null ? null : str(v, 60);
        }
        const count = Object.keys({ ...u.secrets, ...secrets }).length;
        if (count > 3000) throw fail(400, 'Too many private events saved');
      }
      const nu = await storage.patchUser(u.id, set, secrets);
      // Your profile and hours are the same in every calendar you've joined, so copy changes to each one.
      const keys = ['name', 'color', 'kind', 'shiftTypes', 'recurring', 'places', 'holidays'].filter(k => k in set && JSON.stringify(set[k]) !== JSON.stringify(u[k]));
      if (keys.length) {
        await eachCalendar(nu, g => {
          for (const m of g.members) if (m.userId === u.id) {
            for (const k of keys) m[k] = structuredClone(nu[k]);
            // Days marked with a shift that no longer exists are cleared.
            if (keys.includes('shiftTypes')) for (const d in m.shifts) putShifts(m, d, shiftIds(m, d));
          }
        });
      }
      return [200, { user: await publicUser(nu) }];
    }
    case 'POST me/password': {
      const u = await needUser(req);
      if (!(await checkPassword(body.current, u.pass))) throw fail(403, 'Wrong password');
      checkNewPassword(body.next);
      await storage.patchUser(u.id, { pass: await hashPassword(body.next) });
      await storage.dropSessions(u.id, sha(tokenOf(req)));
      return [200, { ok: true }];
    }
    case 'POST me/code':
      return [200, await makeCode((await needUser(req)).id)];
    case 'POST me/delete': {
      const u = await needUser(req);
      if (!(await checkPassword(body.password, u.pass))) throw fail(403, 'Wrong password');
      await removeUser(u);
      return [200, { ok: true }];
    }
    case 'GET admin/overview':
      await needAdmin(req);
      return [200, await overview()];
    case 'POST admin/op':
      await needAdmin(req);
      return [200, { ok: true, ...await adminOp(body) }];
  }
  return null;
}

async function needAdmin(req) { const u = await needUser(req); if (!isAdmin(u)) throw fail(403, 'Admins only'); return u; }

async function overview() {
  const [users, cals] = await Promise.all([storage.users(), storage.list()]);
  const names = new Map(cals.map(g => [g.id, g.name]));
  return {
    users: users.map(u => ({
      id: u.id, username: u.username, name: u.name, color: u.color, createdAt: u.createdAt, isAdmin: isAdmin(u),
      calendars: (u.calendars || []).filter(id => names.has(id)).map(id => ({ id, name: names.get(id) })),
    })),
    calendars: cals.map(g => ({
      id: g.id, name: g.name, createdAt: g.createdAt, updatedAt: g.updatedAt,
      members: g.members.map(m => ({ id: m.id, name: m.name, color: m.color, userId: m.userId || null })),
    })),
  };
}

async function adminOp(op) {
  const calNotFound = () => fail(404, 'Calendar not found');
  const user = async () => { const u = await storage.userById(String(op.userId ?? '')); if (!u) throw fail(404, 'User not found'); return u; };
  switch (op.type) {
    case 'renameCalendar':
      if (!(await storage.update(String(op.calendarId ?? ''), g => { g.name = str(op.name, 50) || g.name; }))) throw calNotFound();
      return {};
    case 'deleteCalendar':
      if (!(await storage.remove(String(op.calendarId ?? '')))) throw calNotFound();
      return {};
    case 'removeMember': {
      let gone = null;
      const out = await storage.update(String(op.calendarId ?? ''), g => {
        gone = g.members.find(m => m.id === op.memberId);
        g.members = g.members.filter(m => m.id !== op.memberId);
      });
      if (!out) throw calNotFound();
      if (gone?.userId) await storage.linkCal(gone.userId, out.g.id, false);
      return {};
    }
    case 'deleteUser':
      await removeUser(await user());
      return {};
    case 'resetPassword': {
      const u = await user();
      const password = newId(8);
      await storage.patchUser(u.id, { pass: await hashPassword(password) });
      await storage.dropSessions(u.id);
      return { password };
    }
    case 'signInCode':
      return makeCode((await user()).id);
  }
  throw fail(400, 'Unknown operation');
}

// Calendar ops that change one member. Members linked to an account can only be changed by that person or an admin.
const MEMBER_OPS = new Set(['updateMember', 'removeMember', 'saveShiftType', 'deleteShiftType', 'setShifts', 'saveRule', 'deleteRule', 'saveEvent', 'deleteEvent', 'savePlaces', 'saveHoliday', 'deleteHoliday', 'rsvp']);

// Apply an op as user u (or null when signed out). Returns the op result plus who to link or unlink.
function applyAs(g, op, u, admin) {
  if (op.type === 'claimMember') {
    const m = member(g, op.memberId);
    if (m.userId && m.userId !== u.id) throw fail(403, 'That person is already linked to an account');
    m.userId = u.id;
    return { r: m.id, link: true };
  }
  if (op.type === 'addMember' && u) {
    const mine = g.members.find(m => m.userId === u.id);
    if (mine) return { r: mine.id, link: true };
    const r = apply(g, op);
    member(g, r).userId = u.id;
    return { r, link: true };
  }
  const m = MEMBER_OPS.has(op.type) && g.members.find(m => m.id === op.memberId);
  if (m?.userId && m.userId !== u?.id && !admin) throw fail(403, 'You can only change your own calendar');
  return { r: apply(g, op), unlink: op.type === 'removeMember' && m?.userId };
}

// ---------- http ----------
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req, max = 100_000) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > max) { reject(new Error('Too large')); req.destroy(); } });
    req.on('end', () => { try { const v = data ? JSON.parse(data) : {}; resolve(v && typeof v === 'object' ? v : {}); } catch { reject(new Error('Bad JSON')); } });
  });
}

function serveStatic(res, urlPath) {
  if (/^\/admin\/?$/.test(urlPath)) urlPath = '/admin.html';
  let file = path.normalize(path.join(PUBLIC_DIR, urlPath));
  if (!file.startsWith(PUBLIC_DIR)) return send(res, 404, 'Not found', 'text/plain');
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUBLIC_DIR, 'index.html');
  send(res, 200, fs.readFileSync(file), MIME[path.extname(file)] || 'application/octet-stream');
}

async function handler(req, res) {
  const url = new URL(req.url, 'http://x');
  const route = url.searchParams.get('route'); // set by the Vercel rewrite
  const pathname = route !== null ? '/api/' + route : url.pathname;
  const parts = pathname.split('/').filter(Boolean);
  try {
    if (parts[0] !== 'api') return serveStatic(res, pathname);

    // Accounts and admin: /api/auth/*, /api/me*, /api/admin/*
    if (['auth', 'me', 'admin'].includes(parts[1])) {
      const body = req.method === 'POST' ? await readBody(req) : {};
      const out = await accountRoute(req, req.method + ' ' + parts.slice(1).join('/'), body);
      return out ? send(res, ...out) : send(res, 404, { error: 'Not found' });
    }

    // POST /api/import  -> read a roster screenshot (signed in)
    if (req.method === 'POST' && parts[1] === 'import' && parts.length === 2) {
      const u = await needUser(req);
      return send(res, 200, await readRoster(u, await readBody(req, 4_000_000)));
    }

    // POST /api/g  -> create calendar
    if (req.method === 'POST' && parts.length === 2 && parts[1] === 'g') {
      const body = await readBody(req);
      const g = { id: newId(12), name: str(body.name, 50) || 'Our calendar', members: [], createdAt: Date.now(), updatedAt: Date.now() };
      await storage.create(g);
      return send(res, 201, g);
    }

    const id = parts[1] === 'g' && ID_RE.test(parts[2] || '') ? parts[2] : null;
    if (!id) return send(res, 404, { error: 'Not found' });

    // GET /api/g/:id
    if (req.method === 'GET' && parts.length === 3) {
      const g = await storage.get(id);
      return g ? send(res, 200, g) : send(res, 404, { error: 'Calendar not found' });
    }

    // POST /api/g/:id/op  (signed in or not; see applyAs for who may change what)
    if (req.method === 'POST' && parts[3] === 'op') {
      const op = await readBody(req);
      const u = await currentUser(req);
      if (op.type === 'claimMember' && !u) throw fail(401, 'Signed out');
      let link, unlink;
      const out = await storage.update(id, g => { const a = applyAs(g, op, u, u && isAdmin(u)); ({ link, unlink } = a); return a.r; });
      if (!out) return send(res, 404, { error: 'Calendar not found' });
      if (link && !u.calendars?.includes(id)) await storage.linkCal(u.id, id, true);
      // A holiday is yours, not one calendar's: copy it to your other calendars too.
      if (u && (op.type === 'saveHoliday' || op.type === 'deleteHoliday') && out.g.members.find(m => m.id === op.memberId)?.userId === u.id) {
        await eachCalendar(u, g2 => { if (g2.id === id) return; const m2 = g2.members.find(m => m.userId === u.id); if (m2) apply(g2, { ...op, memberId: m2.id }); });
      }
      if (unlink) await storage.linkCal(unlink, id, false);
      return send(res, 200, { group: out.g, result: out.r });
    }
    send(res, 404, { error: 'Not found' });
  } catch (e) {
    if (!e.status) console.error(e);
    send(res, e.status || 400, { error: e.message });
  }
}

module.exports = handler;
if (require.main === module) {
  http.createServer(handler).listen(PORT, () => console.log(`Calendar running on http://localhost:${PORT}`));
}
