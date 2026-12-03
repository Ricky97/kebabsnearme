// Shared shift calendar. Zero dependencies: run with `node server.js`.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
fs.mkdirSync(DATA_DIR, { recursive: true });

// ---------- storage: one JSON file per group ----------
const cache = new Map();
const ID_RE = /^[A-Za-z0-9]{8,32}$/;

function newId(len = 10) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(len);
  return Array.from(bytes, b => chars[b % chars.length]).join('');
}
function fileFor(id) { return path.join(DATA_DIR, id + '.json'); }
function load(id) {
  if (!ID_RE.test(id)) return null;
  if (cache.has(id)) return cache.get(id);
  try {
    const g = JSON.parse(fs.readFileSync(fileFor(id), 'utf8'));
    cache.set(id, g);
    return g;
  } catch { return null; }
}
function save(g) {
  g.updatedAt = Date.now();
  const tmp = fileFor(g.id) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(g));
  fs.renameSync(tmp, fileFor(g.id));
  cache.set(g.id, g);
}

// ---------- validation helpers ----------
const str = (v, max = 40) => String(v ?? '').trim().slice(0, max);
const color = v => (/^#[0-9a-fA-F]{6}$/.test(v) ? v : '#3b82f6');
const time = (v, d) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : d);
const date = v => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

function defaultShiftTypes() {
  return [
    { id: newId(6), code: 'D', name: 'Day', start: '07:00', end: '15:00', color: '#f59e0b', off: false },
    { id: newId(6), code: 'A', name: 'Afternoon', start: '15:00', end: '23:00', color: '#f97316', off: false },
    { id: newId(6), code: 'N', name: 'Night', start: '23:00', end: '07:00', color: '#2563eb', off: false },
    { id: newId(6), code: 'L', name: 'Leave', start: '', end: '', color: '#16a34a', off: true },
  ];
}

function cleanShiftType(t) {
  const allDay = !t.start || !t.end;
  return {
    id: ID_RE.test(t.id || '') || /^[A-Za-z0-9]{6}$/.test(t.id || '') ? t.id : newId(6),
    code: str(t.code, 3).toUpperCase() || '?',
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
        shiftTypes: defaultShiftTypes(), recurring: [], shifts: {},
      };
      if (op.kind === 'office') m.recurring.push(cleanRule({ label: 'Work' }));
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

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const parts = url.pathname.split('/').filter(Boolean);
  try {
    if (parts[0] !== 'api') return serveStatic(res, url.pathname);

    // POST /api/g  -> create group
    if (req.method === 'POST' && parts.length === 2 && parts[1] === 'g') {
      const body = await readBody(req);
      const g = { id: newId(12), name: str(body.name, 50) || 'Our calendar', members: [], createdAt: Date.now() };
      save(g);
      return send(res, 201, g);
    }

    const g = parts[1] === 'g' && load(parts[2] || '');
    if (!g) return send(res, 404, { error: 'Calendar not found' });

    // GET /api/g/:id
    if (req.method === 'GET' && parts.length === 3) return send(res, 200, g);

    // POST /api/g/:id/op
    if (req.method === 'POST' && parts[3] === 'op') {
      const op = await readBody(req);
      const result = apply(g, op);
      save(g);
      return send(res, 200, { group: g, result });
    }
    send(res, 404, { error: 'Not found' });
  } catch (e) {
    send(res, 400, { error: e.message });
  }
}).listen(PORT, () => console.log(`Calendar running on http://localhost:${PORT}`));
