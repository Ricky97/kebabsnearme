// Shared shift calendar. Zero dependencies: run with `node server.js`.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');

// ---------- storage ----------
// With DATABASE_URL set (e.g. Neon Postgres on Vercel) calendars live in Postgres.
// Without it they are saved as JSON files in DATA_DIR, handy for running locally.
const ID_RE = /^[A-Za-z0-9]{8,32}$/;

function newId(len = 10) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(len);
  return Array.from(bytes, b => chars[b % chars.length]).join('');
}

const DB_URL = process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_PRISMA_URL;
const storage = DB_URL ? postgresStorage(DB_URL)
  : process.env.VERCEL ? { get: noDb, create: noDb, update: noDb } // Vercel has no lasting disk
  : fileStorage(DATA_DIR);
async function noDb() { throw new Error('No database connected yet. Set DATABASE_URL.'); }

function fileStorage(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = id => path.join(dir, id + '.json');
  const get = async id => { try { return JSON.parse(fs.readFileSync(file(id), 'utf8')); } catch { return null; } };
  const put = async g => { fs.writeFileSync(file(g.id) + '.tmp', JSON.stringify(g)); fs.renameSync(file(g.id) + '.tmp', file(g.id)); };
  return {
    get, create: put,
    async update(id, fn) { const g = await get(id); if (!g) return null; const r = fn(g); g.updatedAt = Date.now(); await put(g); return { g, r }; },
  };
}

function postgresStorage(url) {
  const { Pool } = require('pg');
  // Hosted databases (Supabase, Neon) need SSL. Drop sslmode from the URL so our ssl setting applies.
  const local = /localhost|127\.0\.0\.1/.test(url);
  const clean = url.replace(/([?&])sslmode=[^&]*&?/, '$1').replace(/[?&]$/, '');
  const pool = new Pool({ connectionString: clean, max: 3, ssl: local ? false : { rejectUnauthorized: false } });
  let ready;
  // Row level security with no policies blocks Supabase's public API from the table. The app's own role owns it, so it still has access.
  const init = () => ready ||= pool.query(`CREATE TABLE IF NOT EXISTS calendars (id text PRIMARY KEY, doc jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
    ALTER TABLE calendars ENABLE ROW LEVEL SECURITY;`).catch(e => { ready = null; throw e; });
  return {
    async get(id) { await init(); const { rows } = await pool.query('SELECT doc FROM calendars WHERE id = $1', [id]); return rows[0]?.doc || null; },
    async create(g) { await init(); await pool.query('INSERT INTO calendars (id, doc) VALUES ($1, $2)', [g.id, g]); },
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
  };
}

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
  };
}

// Life events: a dinner, a birthday, a trip. Private ones are stored as "Busy";
// the real title only stays on the owner's phone.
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
  };
}

// ---------- operations ----------
function member(g, id) {
  const m = g.members.find(m => m.id === id);
  if (!m) throw new Error('Unknown member');
  return m;
}

function apply(g, op) {
  switch (op.type) {
    case 'rename':
      g.name = str(op.name, 50) || g.name; break;
    case 'addMember': {
      if (g.members.length >= 30) throw new Error('Group is full');
      const m = {
        id: newId(8), name: str(op.name, 24) || 'Friend', color: color(op.color),
        kind: ['shift', 'office', 'none'].includes(op.kind) ? op.kind : 'shift',
        shiftTypes: Array.isArray(op.shiftTypes) && op.shiftTypes.length ? op.shiftTypes.slice(0, 12).map(cleanShiftType) : defaultShiftTypes(),
        recurring: Array.isArray(op.recurring) ? op.recurring.slice(0, 10).map(cleanRule) : [],
        shifts: {}, events: [],
      };
      if (op.kind === 'office' && !m.recurring.length) m.recurring.push(cleanRule({ label: 'Work' }));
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
      for (const d in m.shifts) if (m.shifts[d] === op.typeId) delete m.shifts[d];
      break;
    }
    case 'setShifts': {
      const m = member(g, op.memberId);
      const dates = (Array.isArray(op.dates) ? op.dates : []).map(date).filter(Boolean).slice(0, 400);
      const valid = op.typeId && m.shiftTypes.some(t => t.id === op.typeId);
      for (const d of dates) {
        if (valid) m.shifts[d] = op.typeId; else delete m.shifts[d];
      }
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

// ---------- http ----------
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 100_000) { reject(new Error('Too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('Bad JSON')); } });
  });
}

function serveStatic(res, urlPath) {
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

    // POST /api/g/:id/op
    if (req.method === 'POST' && parts[3] === 'op') {
      const op = await readBody(req);
      const out = await storage.update(id, g => apply(g, op));
      return out ? send(res, 200, { group: out.g, result: out.r }) : send(res, 404, { error: 'Calendar not found' });
    }
    send(res, 404, { error: 'Not found' });
  } catch (e) {
    console.error(e);
    send(res, 400, { error: e.message });
  }
}

module.exports = handler;
if (require.main === module) {
  http.createServer(handler).listen(PORT, () => console.log(`Calendar running on http://localhost:${PORT}`));
}
