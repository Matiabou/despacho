'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../src/engine.js');

const NOW = new Date(2026, 11, 16, 18, 0, 0).getTime();
const fresh = () => {
  const s = E.createStore(E.generate({ seed: 42, now: NOW }), { clock: () => NOW });
  return { s, api: E.createApi(s, { leadMs: 1000 }) };
};

test('el generador es determinístico con la misma semilla', () => {
  const a = E.generate({ seed: 7, now: NOW }), b = E.generate({ seed: 7, now: NOW });
  assert.equal(a.orders.length, b.orders.length);
  assert.deepEqual(a.orders.at(-1), b.orders.at(-1));
  assert.deepEqual(a.stock, b.stock);
});

test('Holt-Winters recupera una serie estacional limpia', () => {
  const y = Array.from({ length: 70 }, (_, t) => 100 + t * 2 + [0, 10, 20, 15, 5, -20, -30][t % 7]);
  const { forecast, model } = E.holtWinters(y, { horizon: 7 });
  const truth = Array.from({ length: 7 }, (_, k) => 100 + (70 + k) * 2 + [0, 10, 20, 15, 5, -20, -30][(70 + k) % 7]);
  forecast.forEach((f, k) => assert.ok(Math.abs(f.value - truth[k]) < 6, `día ${k}: ${f.value} vs ${truth[k]}`));
  assert.ok(model.mape < 5);
});

test('Holt-Winters rechaza series demasiado cortas', () => {
  assert.throws(() => E.holtWinters([1, 2, 3]), (e) => e.status === 422);
});

test('el detector encuentra las anomalías sembradas y nada más', () => {
  const { s } = fresh();
  const found = E.anomalies(s, { days: 30 }).map((a) => `${a.kind}:${a.zone}`).sort();
  assert.deepEqual(found, ['servicio:z5', 'servicio:z7', 'volumen:z1', 'volumen:z4', 'volumen:z6']);
});

test('punto de pedido y EOQ siguen las fórmulas', () => {
  const { s } = fresh();
  for (const r of E.inventory(s)) {
    assert.ok(r.reorderPoint >= Math.floor(r.dailyDemand * r.leadDays));
    assert.ok(r.safetyStock >= 0 && r.eoq > 0);
    if (r.stock <= r.safetyStock) assert.equal(r.status, 'crítico');
  }
});

test('el job de reposición emite una orden por faltante y no duplica', () => {
  const { s, api } = fresh();
  const short = E.inventory(s).filter((r) => r.status !== 'ok').length;
  const first = api.handle({ method: 'POST', path: '/api/jobs/reorder' });
  assert.equal(first.body.result.created.length, short);
  const again = api.handle({ method: 'POST', path: '/api/jobs/reorder' });
  assert.equal(again.body.result.created.length, 0);
});

test('POST /api/orders crea el pedido y descuenta stock', () => {
  const { s, api } = fresh();
  const before = s.stock['ALM-01|CEN'];
  const r = api.handle({ method: 'POST', path: '/api/orders', body: { zone: 'z4', items: [{ sku: 'ALM-01', qty: 2 }] } });
  assert.equal(r.status, 201);
  assert.equal(r.body.wh, 'CEN');
  assert.equal(s.stock['ALM-01|CEN'], before - 2);
});

test('POST /api/orders valida con 422 y detalla los campos', () => {
  const { api } = fresh();
  const r = api.handle({ method: 'POST', path: '/api/orders', body: { zone: 'x', items: [{ sku: 'ALM-01', qty: 0 }] } });
  assert.equal(r.status, 422);
  assert.deepEqual(r.body.details.map((d) => d.field), ['zone', 'items[0].qty']);
});

test('sin stock en ningún depósito responde 409', () => {
  const { s, api } = fresh();
  for (const k in s.stock) if (k.startsWith('FRE-03')) s.stock[k] = 1;
  const r = api.handle({ method: 'POST', path: '/api/orders', body: { zone: 'z1', items: [{ sku: 'FRE-03', qty: 5 }] } });
  assert.equal(r.status, 409);
});

test('rutas desconocidas y métodos equivocados', () => {
  const { api } = fresh();
  assert.equal(api.handle({ path: '/api/nada' }).status, 404);
  assert.equal(api.handle({ method: 'DELETE', path: '/api/orders' }).status, 405);
  assert.equal(api.handle({ path: '/api/forecast', query: { horizon: '99' } }).status, 400);
});

test('/api/analyze pronostica un CSV propio', () => {
  const { api } = fresh();
  const csv = ['fecha,valor', ...Array.from({ length: 35 }, (_, i) => E.addDays('2026-10-01', i) + ',' + (100 + (i % 7) * 5))].join('\n');
  const r = api.handle({ method: 'POST', path: '/api/analyze', body: { csv } });
  assert.equal(r.status, 200);
  assert.equal(r.body.forecast.length, 14);
  assert.equal(api.handle({ method: 'POST', path: '/api/analyze', body: { csv: 'a,b\n1,2' } }).status, 422);
});

test('escenario promo: el monitor en vivo detecta el pico', () => {
  let now = NOW;
  const s = E.createStore(E.generate({ seed: 42, now: NOW }), { clock: () => now });
  const api = E.createApi(s);
  assert.equal(api.handle({ method: 'POST', path: '/api/scenarios', body: { name: 'promo' } }).status, 202);
  const r = E.rng(3);
  let found = [];
  for (let i = 0; i < 40 && !found.length; i++) { now += 1500; E.simulateOrder(s, r); found = E.liveWatch(s); }
  assert.ok(found.some((a) => a.kind === 'volumen' && a.zone === 'z4'));
});

test('escenario corte: los pedidos de la zona llegan tarde', () => {
  let now = NOW;
  const s = E.createStore(E.generate({ seed: 42, now: NOW }), { clock: () => now });
  E.startScenario(s, 'corte');
  const o = E.createOrder(s, { zone: 'z7', items: [{ sku: 'BEB-01', qty: 1 }] });
  assert.equal(o.delayed, true);
  now += 120e3; E.deliveryJob(s);
  assert.equal(o.late, true);
});

test('escenario mayorista: dispara una compra al instante', () => {
  const { api } = fresh();
  const r = api.handle({ method: 'POST', path: '/api/scenarios', body: { name: 'mayorista' } });
  assert.equal(r.status, 202);
  assert.match(r.body.reorder, /órdenes de compra emitidas/);
  assert.equal(api.handle({ method: 'POST', path: '/api/scenarios', body: { name: 'x' } }).status, 400);
});
