#!/usr/bin/env node
/*
 * Despacho · servidor HTTP
 * Node 22+, sin dependencias: node:http + node:sqlite.
 *   node server.js              → http://localhost:3000
 *   PORT=8080 SIMULATE=0 node server.js
 */
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const E = require('./src/engine.js');

const PORT = Number(process.env.PORT || 3000);
const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'despacho.db');
const SIMULATE = process.env.SIMULATE !== '0';
const MAX_BODY = 256 * 1024;

/* ---------- base de datos ---------- */
const db = new DatabaseSync(DB_FILE);
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, date TEXT NOT NULL, t INTEGER NOT NULL, zone TEXT NOT NULL, wh TEXT NOT NULL,
    items TEXT NOT NULL, total REAL NOT NULL, status TEXT NOT NULL, late INTEGER NOT NULL, source TEXT);
  CREATE INDEX IF NOT EXISTS orders_date ON orders(date);
  CREATE TABLE IF NOT EXISTS stock (key TEXT PRIMARY KEY, qty INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS purchase_orders (id TEXT PRIMARY KEY, data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS job_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, job TEXT, at TEXT, ms REAL, ok INTEGER, summary TEXT);
`);

const tx = (fn) => { db.exec('BEGIN'); try { fn(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } };
const insOrder = db.prepare('INSERT OR REPLACE INTO orders VALUES (?,?,?,?,?,?,?,?,?,?)');
const putStock = db.prepare('INSERT OR REPLACE INTO stock VALUES (?,?)');
const putPO = db.prepare('INSERT OR REPLACE INTO purchase_orders VALUES (?,?)');
const insJob = db.prepare('INSERT INTO job_runs (job, at, ms, ok, summary) VALUES (?,?,?,?,?)');
const saveOrder = (o) => insOrder.run(o.id, o.date, o.t, o.zone, o.wh, JSON.stringify(o.items), o.total, o.status, o.late ? 1 : 0, o.source || null);

if (db.prepare('SELECT COUNT(*) AS n FROM orders').get().n === 0) {
  const seed = E.generate({ seed: 42 });
  tx(() => {
    for (const o of seed.orders) saveOrder(o);
    for (const [k, q] of Object.entries(seed.stock)) putStock.run(k, q);
  });
  console.log(`Base inicializada con ${seed.orders.length} pedidos de ejemplo`);
}

const data = {
  meta: { city: E.CITY },
  orders: db.prepare('SELECT * FROM orders ORDER BY date, t').all().map((r) => ({ ...r, items: JSON.parse(r.items), late: !!r.late, source: r.source || undefined })),
  stock: Object.fromEntries(db.prepare('SELECT key, qty FROM stock').all().map((r) => [r.key, r.qty])),
  pos: db.prepare('SELECT data FROM purchase_orders').all().map((r) => JSON.parse(r.data)).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)),
};
const store = E.createStore(data);
const api = E.createApi(store);

/* cada evento del motor se persiste y se reenvía a los clientes SSE */
const clients = new Set();
store.on((e) => {
  if (e.type === 'order') tx(() => { saveOrder(e.order); for (const [sku] of e.order.items) putStock.run(sku + '|' + e.order.wh, store.stock[sku + '|' + e.order.wh]); });
  if (e.type === 'po') tx(() => { putPO.run(e.po.id, JSON.stringify(e.po)); putStock.run(e.po.sku + '|' + e.po.wh, store.stock[e.po.sku + '|' + e.po.wh]); });
  if (e.type === 'job') insJob.run(e.run.job, e.run.at, e.run.ms, e.run.ok ? 1 : 0, e.run.summary || null);
  const msg = `data: ${JSON.stringify(e)}\n\n`;
  for (const res of clients) res.write(msg);
});

/* ---------- jobs programados ---------- */
const every = (ms, fn) => setInterval(fn, ms).unref();
every(15 * 60e3, () => E.reorderJob(store));
every(60e3, () => E.receiveJob(store));
every(60 * 60e3, () => E.anomalyJob(store));
every(10e3, () => E.liveWatch(store));
every(5 * 60e3, () => {
  E.deliveryJob(store);
  tx(() => { for (const o of store.byDate.get(store.today()) || []) if (o.status === 'entregado') saveOrder(o); });
});
setTimeout(() => { E.reorderJob(store); E.anomalyJob(store); }, 1000).unref();
if (SIMULATE) {
  const r = E.rng(Date.now() & 0xffff);
  const tick = () => { E.simulateOrder(store, r); setTimeout(tick, (4000 + r() * 8000) / E.simRate(store)).unref(); };
  tick();
}

/* ---------- HTTP ---------- */
const page = () => {
  const built = path.join(__dirname, 'public', 'index.html');
  return fs.readFileSync(built, 'utf8').replace('<script>/*__REMOTE__*/</script>', '<script>window.DESPACHO_REMOTE=true</script>');
};
function send(res, status, body, headers = {}) {
  const json = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, { 'content-type': typeof body === 'string' ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8', 'access-control-allow-origin': '*', ...headers });
  res.end(json);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(new E.HttpError(413, 'Cuerpo demasiado grande')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve(undefined);
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new E.HttpError(400, 'JSON inválido')); }
    });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const t0 = process.hrtime.bigint();
  res.on('finish', () => console.log(`${req.method} ${url.pathname} ${res.statusCode} ${(Number(process.hrtime.bigint() - t0) / 1e6).toFixed(1)}ms`));
  try {
    if (req.method === 'OPTIONS') return send(res, 204, '', { 'access-control-allow-methods': 'GET,POST', 'access-control-allow-headers': 'content-type' });
    if (url.pathname === '/' && req.method === 'GET') return send(res, 200, page());
    if (url.pathname === '/api/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'access-control-allow-origin': '*' });
      res.write('retry: 3000\n\n');
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 25e3);
      req.on('close', () => { clearInterval(ping); clients.delete(res); });
      return;
    }
    if (url.pathname === '/api' || url.pathname === '/api/') return send(res, 200, { name: 'Despacho API', version: E.VERSION, routes: api.routes });
    if (!url.pathname.startsWith('/api/')) return send(res, 404, { error: 'No encontrado' });
    const body = req.method === 'POST' ? await readBody(req) : undefined;
    const out = api.handle({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body });
    send(res, out.status, out.body);
  } catch (e) {
    if (e instanceof E.HttpError) return send(res, e.status, { error: e.message });
    console.error(e);
    send(res, 500, { error: 'Error interno' });
  }
});

if (require.main === module) {
  server.listen(PORT, () => console.log(`Despacho escuchando en http://localhost:${PORT} · ${store.orders.length} pedidos · simulador ${SIMULATE ? 'encendido' : 'apagado'}`));
  const stop = () => { server.close(); db.close(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
module.exports = { server, store, db };
