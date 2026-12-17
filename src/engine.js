/*
 * Despacho · motor de operaciones
 * Un solo módulo, sin dependencias, que corre igual en Node (server.js) y en el navegador (demo).
 * Contiene: generador de datos con semilla, store en memoria con eventos, analítica
 * (Holt-Winters, detección de anomalías, punto de pedido + EOQ), jobs y el router de la API REST.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Despacho = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VERSION = '2.0.0';

  /* ---------- utilidades ---------- */
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function gauss(r) {
    let u = 0;
    while (!u) u = r();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
  }
  const pad = (n) => String(n).padStart(2, '0');
  const dstr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseDay = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (s, k) => { const d = parseDay(s); d.setDate(d.getDate() + k); return dstr(d); };
  const midnight = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const round = (x, k = 2) => Math.round(x * 10 ** k) / 10 ** k;
  const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
  const std = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
  const median = (a) => { const b = [...a].sort((x, y) => x - y); const h = b.length >> 1; return b.length % 2 ? b[h] : (b[h - 1] + b[h]) / 2; };

  class HttpError extends Error {
    constructor(status, message, details) { super(message); this.status = status; this.details = details; }
  }

  /* ---------- catálogo (ciudad ficticia) ---------- */
  const CITY = 'Bahía Clara';
  const CATEGORIES = [
    { id: 'alm', name: 'Almacén' },
    { id: 'beb', name: 'Bebidas' },
    { id: 'lim', name: 'Limpieza' },
    { id: 'fre', name: 'Frescos' },
  ];
  const WAREHOUSES = [
    { id: 'NOR', name: 'Depósito Norte', x: 0.26, y: 0.26 },
    { id: 'CEN', name: 'Depósito Centro', x: 0.52, y: 0.52 },
    { id: 'SUR', name: 'Depósito Sur', x: 0.30, y: 0.80 },
  ];
  const ZONES = [
    { id: 'z1', name: 'Puerto', x: 0.70, y: 0.22, wh: 'NOR', w: 1.15, late: 0.06 },
    { id: 'z2', name: 'Barrio Alto', x: 0.12, y: 0.14, wh: 'NOR', w: 0.8, late: 0.05 },
    { id: 'z3', name: 'Las Lomas', x: 0.42, y: 0.12, wh: 'NOR', w: 0.9, late: 0.07 },
    { id: 'z4', name: 'Microcentro', x: 0.74, y: 0.40, wh: 'CEN', w: 1.45, late: 0.05 },
    { id: 'z5', name: 'Ribera', x: 0.80, y: 0.66, wh: 'CEN', w: 1.0, late: 0.08 },
    { id: 'z6', name: 'Parque Industrial', x: 0.14, y: 0.52, wh: 'CEN', w: 0.7, late: 0.12 },
    { id: 'z7', name: 'Villa Sol', x: 0.56, y: 0.86, wh: 'SUR', w: 1.0, late: 0.07 },
    { id: 'z8', name: 'Costanera', x: 0.10, y: 0.86, wh: 'SUR', w: 0.85, late: 0.06 },
  ];
  // sku, nombre, categoría, precio, costo, lead time (días), popularidad
  const PRODUCTS = [
    ['ALM-01', 'Yerba mate 1 kg', 'alm', 4.9, 3.1, 4, 1.4],
    ['ALM-02', 'Fideos secos 500 g', 'alm', 1.6, 0.9, 3, 1.2],
    ['ALM-03', 'Aceite de girasol 1,5 L', 'alm', 3.8, 2.6, 5, 0.9],
    ['ALM-04', 'Arroz largo fino 1 kg', 'alm', 1.9, 1.1, 4, 0.8],
    ['BEB-01', 'Agua mineral 2 L', 'beb', 1.2, 0.5, 2, 1.5],
    ['BEB-02', 'Gaseosa cola 2,25 L', 'beb', 2.7, 1.5, 3, 1.3],
    ['BEB-03', 'Jugo en polvo x10', 'beb', 2.1, 1.2, 6, 0.6],
    ['BEB-04', 'Cerveza lata 473 ml', 'beb', 1.8, 1.0, 4, 1.1],
    ['LIM-01', 'Detergente 750 ml', 'lim', 2.4, 1.3, 7, 0.7],
    ['LIM-02', 'Lavandina 2 L', 'lim', 1.5, 0.7, 5, 0.7],
    ['LIM-03', 'Papel higiénico x4', 'lim', 3.2, 1.9, 6, 0.9],
    ['FRE-01', 'Leche entera 1 L', 'fre', 1.3, 0.8, 1, 1.6],
    ['FRE-02', 'Yogur bebible 1 L', 'fre', 2.2, 1.3, 2, 0.8],
    ['FRE-03', 'Queso cremoso 1 kg', 'fre', 8.5, 5.6, 3, 0.5],
    ['FRE-04', 'Huevos x12', 'fre', 3.4, 2.2, 2, 1.0],
  ].map(([sku, name, cat, price, cost, lead, pop]) => ({ sku, name, cat, price, cost, lead, pop }));

  const WEEKDAY = [0.62, 1.04, 0.98, 1.0, 1.07, 1.22, 0.86]; // domingo..sábado

  function pickWeighted(r, list, key) {
    const total = list.reduce((s, x) => s + x[key], 0);
    let u = r() * total;
    for (const x of list) { u -= x[key]; if (u <= 0) return x; }
    return list[list.length - 1];
  }
  function randomItems(r) {
    const lines = 1 + Math.floor(r() * r() * 4.2);
    const items = new Map();
    for (let i = 0; i < lines; i++) {
      const p = pickWeighted(r, PRODUCTS, 'pop');
      items.set(p.sku, (items.get(p.sku) || 0) + 1 + Math.floor(r() * 3));
    }
    return [...items];
  }
  const P = Object.fromEntries(PRODUCTS.map((p) => [p.sku, p]));
  const orderTotal = (items) => round(items.reduce((s, [sku, q]) => s + P[sku].price * q, 0));

  /* ---------- generador de historia ---------- */
  function generate(opts = {}) {
    const seed = opts.seed ?? 42;
    const days = opts.days ?? 75;
    const now = opts.now ?? Date.now();
    const r = rng(seed);
    const today = dstr(new Date(now));
    const msNow = now - midnight(now);
    const sumW = ZONES.reduce((s, z) => s + z.w, 0);
    // anomalías sembradas a propósito (para que el detector tenga algo real que encontrar)
    const volume = { [`${days - 4}|z4`]: 2.3, [`${days - 12}|z6`]: 0.2, [`${days - 24}|z1`]: 2.1 };
    const service = { [`${days - 7}|z7`]: 0.42, [`${days - 18}|z5`]: 0.38 };
    const orders = [];
    let n = 0;
    for (let d = 0; d < days; d++) {
      const date = addDays(today, d - (days - 1));
      const isToday = d === days - 1;
      const base = 205 * (1 + 0.0032 * d) * WEEKDAY[parseDay(date).getDay()];
      for (const z of ZONES) {
        const m = (base * z.w) / sumW * (volume[`${d}|${z.id}`] || 1);
        const count = Math.max(0, Math.round(m + gauss(r) * Math.sqrt(m)));
        const lateP = service[`${d}|${z.id}`] || z.late;
        for (let i = 0; i < count; i++) {
          const u = (r() + r() + r()) / 3;
          const t = Math.round((7.5 + 15 * u) * 3600e3);
          const items = randomItems(r);
          const late = r() < lateP;
          if (isToday && t > msNow) continue;
          const delivered = !isToday || msNow - t > 3 * 3600e3;
          orders.push({
            id: 'PD-' + (100000 + ++n), date, t, zone: z.id, wh: z.wh, items,
            total: orderTotal(items), status: delivered ? 'entregado' : 'en ruta', late: delivered ? late : false,
          });
        }
      }
    }
    orders.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.t - b.t));
    // stock inicial: la mayoría cómodo, algunos ya cerca o por debajo del punto de pedido
    const from = addDays(today, -28);
    const units = {};
    for (const o of orders) if (o.date >= from && o.date < today) for (const [sku, q] of o.items) units[sku + '|' + o.wh] = (units[sku + '|' + o.wh] || 0) + q;
    const stock = {};
    for (const p of PRODUCTS) for (const w of WAREHOUSES) {
      const k = p.sku + '|' + w.id;
      const daily = (units[k] || 0) / 28;
      const cover = r() < 0.22 ? 0.8 + r() * (p.lead + 0.6) : p.lead + 4 + r() * 18;
      stock[k] = Math.round(daily * cover);
    }
    return { meta: { seed, days, today, city: CITY, generatedAt: new Date(now).toISOString() }, orders, stock, pos: [] };
  }

  /* ---------- store ---------- */
  function createStore(data, opts = {}) {
    const listeners = new Set();
    const s = {
      meta: data.meta, orders: data.orders, stock: data.stock, pos: data.pos || [],
      jobs: [], clock: opts.clock || (() => Date.now()), byDate: new Map(), started: Date.now(), cache: {},
      on(f) { listeners.add(f); return () => listeners.delete(f); },
      emit(type, payload) { const e = { type, ts: s.clock(), ...payload }; for (const f of listeners) { try { f(e); } catch (_) { /* un listener roto no tumba el store */ } } },
      today() { return dstr(new Date(s.clock())); },
      add(o) { s.orders.push(o); if (!s.byDate.has(o.date)) s.byDate.set(o.date, []); s.byDate.get(o.date).push(o); },
      seq: { order: 100000, po: 5000 }, mods: { boost: {}, blocked: {} }, alerted: {},
    };
    for (const o of s.orders) {
      if (!s.byDate.has(o.date)) s.byDate.set(o.date, []);
      s.byDate.get(o.date).push(o);
      const k = +o.id.slice(3); if (k > s.seq.order) s.seq.order = k;
    }
    for (const p of s.pos) { const k = +p.id.slice(3); if (k > s.seq.po) s.seq.po = k; }
    return s;
  }
  function dates(s) {
    const first = s.orders.length ? s.orders[0].date : s.today();
    const out = []; let d = first; const t = s.today();
    while (d <= t) { out.push(d); d = addDays(d, 1); }
    return out;
  }

  /* ---------- analítica ---------- */
  function holtWinters(y, opts = {}) {
    const m = opts.season ?? 7, h = opts.horizon ?? 14;
    const a = opts.alpha ?? 0.32, b = opts.beta ?? 0.03, g = opts.gamma ?? 0.28;
    if (y.length < 2 * m) throw new HttpError(422, `Se necesitan al menos ${2 * m} puntos para estimar la estacionalidad`);
    let L = mean(y.slice(0, m));
    let T = (mean(y.slice(m, 2 * m)) - L) / m;
    const S = y.slice(0, m).map((v) => v - L);
    const fitted = new Array(m).fill(null);
    let sse = 0, ape = 0, cnt = 0;
    for (let t = m; t < y.length; t++) {
      const st = S[t - m];
      const f = L + T + st;
      fitted.push(f);
      const e = y[t] - f; sse += e * e; cnt++;
      if (y[t]) ape += Math.abs(e / y[t]);
      const Lp = L;
      L = a * (y[t] - st) + (1 - a) * (L + T);
      T = b * (L - Lp) + (1 - b) * T;
      S[t] = g * (y[t] - L) + (1 - g) * st;
    }
    const rmse = Math.sqrt(sse / cnt);
    const n = y.length;
    const forecast = [];
    for (let k = 1; k <= h; k++) {
      const v = L + k * T + S[n - m + ((k - 1) % m)];
      const band = 1.96 * rmse * Math.sqrt(1 + (k - 1) * 0.12);
      forecast.push({ value: Math.max(0, v), lo: Math.max(0, v - band), hi: v + band });
    }
    return { fitted, forecast, model: { method: 'Holt-Winters aditivo', alpha: a, beta: b, gamma: g, season: m, rmse: round(rmse), mape: round((ape / cnt) * 100, 1) } };
  }

  function seriesBy(s, { metric = 'revenue', zone, cat } = {}) {
    const ds = dates(s);
    return ds.map((date) => {
      let v = 0;
      for (const o of s.byDate.get(date) || []) {
        if (zone && o.zone !== zone) continue;
        if (metric === 'orders') { v += 1; continue; }
        if (metric === 'late') { v += o.late ? 1 : 0; continue; }
        for (const [sku, q] of o.items) if (!cat || P[sku].cat === cat) v += metric === 'units' ? q : P[sku].price * q;
      }
      return { date, value: round(v) };
    });
  }

  function forecast(s, { cat, horizon = 14 } = {}) {
    const all = seriesBy(s, { metric: 'revenue', cat });
    const full = all.slice(0, -1); // hoy todavía no terminó
    const res = holtWinters(full.map((p) => p.value), { horizon });
    const last = full[full.length - 1].date;
    const hist = full.slice(-42);
    const off = full.length - hist.length;
    return {
      metric: 'facturación diaria (USD)', category: cat || 'todas',
      history: hist.map((p, i) => ({ ...p, fitted: res.fitted[off + i] == null ? null : round(res.fitted[off + i]) })),
      forecast: res.forecast.map((f, i) => ({ date: addDays(last, i + 1), value: round(f.value), lo: round(f.lo), hi: round(f.hi) })),
      next7: round(res.forecast.slice(0, 7).reduce((x, f) => x + f.value, 0)),
      last7: round(full.slice(-7).reduce((x, p) => x + p.value, 0)),
      model: res.model,
    };
  }

  function detectVolume(values, { threshold = 3.5 } = {}) {
    // esperado = promedio de los mismos días de las 3 semanas anteriores; sigma robusta (MAD)
    const res = [];
    for (let t = 21; t < values.length; t++) {
      const exp = (values[t - 7] + values[t - 14] + values[t - 21]) / 3;
      res.push({ t, exp, r: values[t] - exp });
    }
    const med = median(res.map((x) => x.r));
    const sigma = 1.4826 * median(res.map((x) => Math.abs(x.r - med))) || 1;
    return res.map((x) => ({ ...x, z: (x.r - med) / sigma })).filter((x) => Math.abs(x.z) >= threshold);
  }

  function anomalies(s, { days = 30 } = {}) {
    const ds = dates(s).slice(0, -1);
    const since = ds.length - days;
    const out = [];
    for (const z of ZONES) {
      const counts = ds.map((d) => (s.byDate.get(d) || []).filter((o) => o.zone === z.id).length);
      const lates = ds.map((d) => (s.byDate.get(d) || []).filter((o) => o.zone === z.id && o.late).length);
      for (const a of detectVolume(counts)) {
        if (a.t < since) continue;
        const up = a.r > 0;
        const pct = Math.round((a.r / a.exp) * 100);
        out.push({
          id: `vol-${z.id}-${ds[a.t]}`, date: ds[a.t], zone: z.id, zoneName: z.name, kind: 'volumen', direction: up ? 'alza' : 'baja',
          value: counts[a.t], expected: round(a.exp, 1), z: round(a.z, 1), severity: Math.abs(a.z) > 5 ? 'alta' : 'media',
          message: up ? `Pico de pedidos en ${z.name}: ${pct > 0 ? '+' : ''}${pct}% sobre lo esperado` : `Caída de pedidos en ${z.name}: ${pct}% contra lo esperado`,
          spark: counts.slice(Math.max(0, a.t - 13), a.t + 1),
        });
      }
      const n = counts.reduce((x, y) => x + y, 0), l = lates.reduce((x, y) => x + y, 0);
      const p0 = l / n;
      for (let t = Math.max(0, since); t < ds.length; t++) {
        if (counts[t] < 8) continue;
        const p = lates[t] / counts[t];
        const zz = (p - p0) / Math.sqrt((p0 * (1 - p0)) / counts[t]);
        if (zz >= 4 && lates[t] >= 4) {
          out.push({
            id: `srv-${z.id}-${ds[t]}`, date: ds[t], zone: z.id, zoneName: z.name, kind: 'servicio', direction: 'alza',
            value: round(p * 100, 1), expected: round(p0 * 100, 1), z: round(zz, 1), severity: zz > 6 ? 'alta' : 'media',
            message: `Entregas tarde en ${z.name}: ${Math.round(p * 100)}% (lo normal es ${Math.round(p0 * 100)}%)`,
            spark: lates.slice(Math.max(0, t - 13), t + 1).map((x, i) => { const c = counts[Math.max(0, t - 13) + i]; return c ? round((x / c) * 100) : 0; }),
          });
        }
      }
    }
    return out.sort((a, b) => (a.date < b.date ? 1 : -1));
  }

  function demandStats(s) {
    const today = s.today();
    if (s.cache.demand && s.cache.demand.day === today) return s.cache.demand.v;
    const ds = dates(s).slice(0, -1).slice(-28);
    const v = {};
    for (const p of PRODUCTS) for (const w of WAREHOUSES) v[p.sku + '|' + w.id] = ds.map(() => 0);
    ds.forEach((d, i) => { for (const o of s.byDate.get(d) || []) for (const [sku, q] of o.items) v[sku + '|' + o.wh][i] += q; });
    const out = {};
    for (const k in v) out[k] = { mean: mean(v[k]), std: std(v[k]) };
    s.cache.demand = { day: today, v: out };
    return out;
  }

  const SERVICE_Z = 1.65, ORDER_COST = 45, HOLDING = 0.25;
  function inventory(s) {
    const st = demandStats(s);
    const rows = [];
    for (const p of PRODUCTS) for (const w of WAREHOUSES) {
      const k = p.sku + '|' + w.id;
      const d = st[k].mean, sd = st[k].std;
      const ss = Math.ceil(SERVICE_Z * sd * Math.sqrt(p.lead));
      const rop = Math.ceil(d * p.lead + ss);
      const eoq = Math.sqrt((2 * d * 365 * ORDER_COST) / (p.cost * HOLDING));
      const stock = s.stock[k] || 0;
      const open = s.pos.find((o) => o.sku === p.sku && o.wh === w.id && o.status === 'en camino');
      rows.push({
        sku: p.sku, name: p.name, cat: p.cat, wh: w.id, stock, dailyDemand: round(d, 1), leadDays: p.lead,
        safetyStock: ss, reorderPoint: rop, eoq: Math.ceil(eoq), coverDays: d ? round(stock / d, 1) : null,
        status: stock <= ss ? 'crítico' : stock <= rop ? 'reponer' : 'ok', openPO: open ? open.id : null,
      });
    }
    const rank = { 'crítico': 0, reponer: 1, ok: 2 };
    return rows.sort((a, b) => rank[a.status] - rank[b.status] || (a.coverDays ?? 0) - (b.coverDays ?? 0));
  }

  function kpis(s) {
    const now = s.clock();
    const today = s.today();
    const tNow = now - midnight(now);
    const weekAgo = addDays(today, -7);
    const upTo = (d) => (s.byDate.get(d) || []).filter((o) => o.t <= tNow);
    const a = upTo(today), b = upTo(weekAgo);
    const rev = (l) => l.reduce((x, o) => x + o.total, 0);
    const onTime = (from, to) => {
      let n = 0, ok = 0;
      for (let d = from; d <= to; d = addDays(d, 1)) for (const o of s.byDate.get(d) || []) if (o.status === 'entregado') { n++; if (!o.late) ok++; }
      return n ? ok / n : 1;
    };
    const ot = onTime(addDays(today, -7), addDays(today, -1)), otPrev = onTime(addDays(today, -14), addDays(today, -8));
    const inv = inventory(s);
    const change = (x, y) => (y ? round(((x - y) / y) * 100, 1) : null);
    return {
      date: today, asOf: new Date(now).toISOString(), comparedWith: `${weekAgo} a la misma hora`,
      orders: { value: a.length, changePct: change(a.length, b.length) },
      revenue: { value: round(rev(a)), changePct: change(rev(a), rev(b)) },
      avgTicket: { value: a.length ? round(rev(a) / a.length) : 0, changePct: change(a.length ? rev(a) / a.length : 0, b.length ? rev(b) / b.length : 0) },
      onTimeRate7d: { value: round(ot * 100, 1), changePts: round((ot - otPrev) * 100, 1) },
      inRoute: (s.byDate.get(today) || []).filter((o) => o.status === 'en ruta').length,
      stockAlerts: { critical: inv.filter((r) => r.status === 'crítico').length, reorder: inv.filter((r) => r.status === 'reponer').length, openPOs: s.pos.filter((p) => p.status === 'en camino').length },
    };
  }

  function zoneService(s, { days = 14 } = {}) {
    const today = s.today();
    return ZONES.map((z) => {
      let n = 0, late = 0, rev = 0; const daily = [];
      for (let d = addDays(today, -days); d < today; d = addDays(d, 1)) { let c = 0; for (const o of s.byDate.get(d) || []) if (o.zone === z.id) { n++; c++; rev += o.total; if (o.late) late++; } daily.push(c); }
      const todayN = (s.byDate.get(today) || []).filter((o) => o.zone === z.id).length;
      return { zone: z.id, name: z.name, warehouse: z.wh, orders: n, today: todayN, onTimeRate: n ? round((1 - late / n) * 100, 1) : null, avgTicket: n ? round(rev / n) : 0, daily,
        blocked: !!(s.mods.blocked[z.id] > s.clock()), promo: !!(s.mods.boost[z.id] > s.clock()) };
    }).sort((a, b) => a.onTimeRate - b.onTimeRate);
  }

  /* ---------- operaciones y jobs ---------- */
  function createOrder(s, body) {
    if (!body || typeof body !== 'object') throw new HttpError(400, 'El cuerpo tiene que ser un objeto JSON');
    const errors = [];
    const zone = ZONES.find((z) => z.id === body.zone);
    if (!zone) errors.push({ field: 'zone', error: `zona desconocida; válidas: ${ZONES.map((z) => z.id).join(', ')}` });
    if (!Array.isArray(body.items) || !body.items.length || body.items.length > 10) errors.push({ field: 'items', error: 'entre 1 y 10 ítems' });
    const items = [];
    (Array.isArray(body.items) ? body.items : []).forEach((it, i) => {
      if (!it || !P[it.sku]) errors.push({ field: `items[${i}].sku`, error: 'SKU inexistente' });
      else if (!Number.isInteger(it.qty) || it.qty < 1 || it.qty > 50) errors.push({ field: `items[${i}].qty`, error: 'entero entre 1 y 50' });
      else items.push([it.sku, it.qty]);
    });
    if (errors.length) throw new HttpError(422, 'Pedido inválido', errors);
    // asigna el depósito de la zona; si no tiene stock, el más cercano que sí tenga
    const byDist = [...WAREHOUSES].sort((a, b) => Math.hypot(a.x - zone.x, a.y - zone.y) - Math.hypot(b.x - zone.x, b.y - zone.y));
    const home = WAREHOUSES.find((w) => w.id === zone.wh);
    const wh = [home, ...byDist.filter((w) => w !== home)].find((w) => items.every(([sku, q]) => (s.stock[sku + '|' + w.id] || 0) >= q));
    if (!wh) throw new HttpError(409, 'Sin stock suficiente en ningún depósito', items.map(([sku]) => ({ sku, stock: Object.fromEntries(WAREHOUSES.map((w) => [w.id, s.stock[sku + '|' + w.id] || 0])) })));
    const now = s.clock();
    const inv = Object.fromEntries(inventory(s).map((r) => [r.sku + '|' + r.wh, r]));
    for (const [sku, q] of items) s.stock[sku + '|' + wh.id] -= q;
    const o = { id: 'PD-' + ++s.seq.order, date: s.today(), t: now - midnight(now), zone: zone.id, wh: wh.id, items, total: orderTotal(items), status: 'en ruta', late: false, source: body.source || 'api' };
    if (s.mods.blocked[zone.id] > now) o.delayed = true;
    s.add(o);
    s.emit('order', { order: o, from: { x: wh.x, y: wh.y }, to: { x: zone.x, y: zone.y } });
    for (const [sku] of items) {
      const k = sku + '|' + wh.id, r = inv[k];
      if (r && r.stock > r.reorderPoint && s.stock[k] <= r.reorderPoint) s.emit('stock', { sku, wh: wh.id, stock: s.stock[k], reorderPoint: r.reorderPoint, message: `${P[sku].name} en ${wh.name} cruzó el punto de pedido` });
    }
    return o;
  }

  function runJob(s, name, fn) {
    const t0 = (typeof performance !== 'undefined' ? performance : Date).now();
    let result, ok = true;
    try { result = fn(); } catch (e) { ok = false; result = { error: e.message }; }
    const ms = round((typeof performance !== 'undefined' ? performance : Date).now() - t0, 1);
    const run = { job: name, at: new Date(s.clock()).toISOString(), ms, ok, summary: result && result.summary };
    s.jobs.unshift(run); s.jobs.length = Math.min(s.jobs.length, 60);
    s.emit('job', { run });
    return { ...run, result };
  }

  function reorderJob(s, { leadMs } = {}) {
    return runJob(s, 'reposicion-automatica', () => {
      const created = [];
      for (const r of inventory(s)) {
        if (r.status === 'ok' || r.openPO) continue;
        const qty = Math.max(r.eoq, r.reorderPoint - r.stock + Math.ceil(r.dailyDemand * r.leadDays));
        const po = {
          id: 'OC-' + ++s.seq.po, sku: r.sku, name: r.name, wh: r.wh, qty, cost: round(qty * P[r.sku].cost),
          createdAt: new Date(s.clock()).toISOString(), eta: new Date(s.clock() + (leadMs ?? r.leadDays * 864e5)).toISOString(),
          status: 'en camino', reason: r.status === 'crítico' ? 'por debajo del stock de seguridad' : 'cruzó el punto de pedido',
        };
        s.pos.unshift(po); created.push(po);
        s.emit('po', { po });
      }
      return { created, summary: created.length ? `${created.length} órdenes de compra emitidas` : 'sin faltantes' };
    });
  }

  function receiveJob(s) {
    return runJob(s, 'recepcion-de-compras', () => {
      const now = s.clock(), got = [];
      for (const po of s.pos) if (po.status === 'en camino' && Date.parse(po.eta) <= now) {
        po.status = 'recibida'; po.receivedAt = new Date(now).toISOString();
        s.stock[po.sku + '|' + po.wh] = (s.stock[po.sku + '|' + po.wh] || 0) + po.qty;
        got.push(po); s.emit('po', { po });
      }
      return { received: got, summary: got.length ? `${got.length} compras ingresadas al stock` : 'nada para recibir' };
    });
  }

  function anomalyJob(s) {
    return runJob(s, 'deteccion-de-anomalias', () => {
      const list = anomalies(s, { days: 7 });
      return { found: list, summary: `${list.length} anomalías en los últimos 7 días` };
    });
  }

  function deliveryJob(s) {
    // marca como entregados los pedidos en ruta que ya cumplieron su ventana
    return runJob(s, 'cierre-de-entregas', () => {
      const now = s.clock(), t = now - midnight(now);
      let n = 0;
      for (const o of s.byDate.get(s.today()) || []) if (o.status === 'en ruta' && t - o.t > (o.source ? 90e3 : 3 * 3600e3)) { o.status = 'entregado'; if (o.delayed) o.late = true; n++; }
      return { summary: `${n} entregas cerradas` };
    });
  }

  function simulateOrder(s, r) {
    const now = s.clock();
    const zs = ZONES.map((z) => ({ id: z.id, w: z.w * (s.mods.boost[z.id] > now ? 6 : 1) }));
    const z = pickWeighted(r, zs, 'w');
    let items = randomItems(r);
    if (s.mods.boost[z.id] > now) items = [['BEB-02', 2 + Math.floor(r() * 4)], ['BEB-04', 4 + Math.floor(r() * 6)]];
    try { return createOrder(s, { zone: z.id, items: items.map(([sku, qty]) => ({ sku, qty })), source: s.mods.boost[z.id] > now ? 'promo' : 'simulador' }); } catch (_) { return null; }
  }

  /* ---------- escenarios y monitor en vivo ---------- */
  const SCENARIOS = {
    promo: { zone: 'z4', title: 'Promo de bebidas en Microcentro', ms: 45e3 },
    corte: { zone: 'z7', title: 'Corte de ruta hacia Villa Sol', ms: 45e3 },
    mayorista: { zone: 'z1', title: 'Pedido mayorista en Puerto', ms: 0 },
  };
  function startScenario(s, name, opts = {}) {
    const sc = SCENARIOS[name];
    if (!sc) throw new HttpError(400, 'escenario inválido', Object.keys(SCENARIOS));
    const now = s.clock(), until = now + (opts.ms ?? sc.ms);
    let order = null;
    if (name === 'promo') s.mods.boost[sc.zone] = until;
    if (name === 'corte') s.mods.blocked[sc.zone] = until;
    if (name === 'mayorista') {
      // vacía casi todo el stock de yerba del depósito Norte: el job de reposición tiene que reaccionar
      const k = 'ALM-01|NOR', qty = Math.max(1, Math.min(50, (s.stock[k] || 0) - 3));
      order = createOrder(s, { zone: sc.zone, items: [{ sku: 'ALM-01', qty }], source: 'mayorista' });
    }
    delete s.alerted[`${name === 'corte' ? 'servicio' : 'volumen'}|${sc.zone}`];
    s.emit('scenario', { name, title: sc.title, zone: sc.zone, until: new Date(until).toISOString() });
    return { name, title: sc.title, zone: sc.zone, until: new Date(until).toISOString(), order };
  }
  function liveWatch(s, { windowMs = 30e3 } = {}) {
    // monitor de corto plazo: compara la participación de cada zona en los últimos segundos contra su peso habitual
    const now = s.clock(), t = now - midnight(now), sumW = ZONES.reduce((x, z) => x + z.w, 0);
    const recent = (s.byDate.get(s.today()) || []).filter((o) => o.source && t - o.t <= windowMs);
    const out = [];
    for (const z of ZONES) {
      const mine = recent.filter((o) => o.zone === z.id);
      const exp = (recent.length * z.w) / sumW;
      const delayed = (s.byDate.get(s.today()) || []).filter((o) => o.zone === z.id && o.delayed && t - o.t <= 60e3);
      const checks = [
        ['volumen', mine.length >= 5 && mine.length > 2.5 * exp, `Pico de pedidos en ${z.name}: ${mine.length} en ${Math.round(windowMs / 1000)} s (lo normal son ${Math.max(1, Math.round(exp))})`],
        ['servicio', delayed.length >= 2, `Entregas demoradas en ${z.name}: ${delayed.length} pedidos frenados en la ruta`],
      ];
      for (const [kind, hit, message] of checks) {
        const key = kind + '|' + z.id;
        if (!hit || (s.alerted[key] && now - s.alerted[key] < 60e3)) continue;
        s.alerted[key] = now;
        const a = { id: `live-${key}-${now}`, kind, zone: z.id, zoneName: z.name, message, at: new Date(now).toISOString() };
        out.push(a); s.emit('alert', { alert: a });
      }
    }
    return out;
  }
  // ritmo del simulador: durante una promo entran pedidos tres veces más rápido
  const simRate = (s) => (Object.values(s.mods.boost).some((u) => u > s.clock()) ? 3 : 1);
  function watchJob(s) {
    return runJob(s, 'monitor-en-vivo', () => { const found = liveWatch(s); return { found, summary: found.length ? found.map((a) => a.message).join(' · ') : 'todo normal' }; });
  }

  /* ---------- análisis de una serie propia (CSV) ---------- */
  function analyzeCSV(text) {
    if (typeof text !== 'string' || !text.trim()) throw new HttpError(400, 'Mandá el CSV en el campo "csv"');
    const rows = text.trim().split(/\r?\n/).map((l) => l.split(/[;,\t]/).map((c) => c.trim()));
    if (rows.length && isNaN(parseFloat(rows[0][1]))) rows.shift();
    const pts = rows.filter((r) => r.length >= 2 && /^\d{4}-\d{2}-\d{2}$/.test(r[0]) && !isNaN(parseFloat(r[1]))).map((r) => ({ date: r[0], value: parseFloat(r[1]) }));
    if (pts.length < 14) throw new HttpError(422, `Encontré ${pts.length} filas válidas (fecha AAAA-MM-DD, valor). Hacen falta al menos 14.`);
    if (pts.length > 2000) throw new HttpError(413, 'Máximo 2000 filas');
    pts.sort((a, b) => (a.date < b.date ? -1 : 1));
    const y = pts.map((p) => p.value);
    const hw = holtWinters(y, { horizon: 14 });
    const last = pts[pts.length - 1].date;
    const outliers = y.length >= 28 ? detectVolume(y, { threshold: 3 }).map((a) => ({ date: pts[a.t].date, value: y[a.t], expected: round(a.exp, 2), z: round(a.z, 1) })) : [];
    return {
      rows: pts.length, history: pts.slice(-42).map((p) => ({ ...p, fitted: null })),
      forecast: hw.forecast.map((f, i) => ({ date: addDays(last, i + 1), value: round(f.value), lo: round(f.lo), hi: round(f.hi) })),
      model: hw.model, anomalies: outliers,
    };
  }

  /* ---------- API REST ---------- */
  function createApi(s, opts = {}) {
    const int = (v, d, lo, hi) => { const n = v == null || v === '' ? d : Number(v); if (!Number.isInteger(n) || n < lo || n > hi) throw new HttpError(400, `parámetro fuera de rango (${lo}-${hi})`); return n; };
    const routes = [
      { method: 'GET', path: '/api/health', doc: 'Estado del servicio', fn: () => ({ status: 'ok', version: VERSION, today: s.today(), orders: s.orders.length, uptimeSec: Math.round((Date.now() - s.started) / 1000) }) },
      { method: 'GET', path: '/api/kpis', doc: 'Indicadores del día contra la semana pasada a la misma hora', fn: () => kpis(s) },
      { method: 'GET', path: '/api/forecast', doc: 'Pronóstico de facturación (Holt-Winters) · ?cat=beb&horizon=7', fn: (q) => {
        if (q.cat && !CATEGORIES.some((c) => c.id === q.cat)) throw new HttpError(400, 'categoría inválida', CATEGORIES.map((c) => c.id));
        return forecast(s, { cat: q.cat, horizon: int(q.horizon, 14, 1, 28) });
      } },
      { method: 'GET', path: '/api/anomalies', doc: 'Anomalías de volumen y de servicio por zona · ?days=14', fn: (q) => { const list = anomalies(s, { days: int(q.days, 30, 1, 60) }); return { count: list.length, items: list }; } },
      { method: 'GET', path: '/api/inventory', doc: 'Stock, punto de pedido y EOQ por SKU y depósito · ?status=crítico', fn: (q) => { const rows = inventory(s).filter((r) => !q.status || r.status === q.status); return { count: rows.length, items: rows }; } },
      { method: 'GET', path: '/api/zones', doc: 'Nivel de servicio por zona (últimos 14 días)', fn: () => ({ items: zoneService(s) }) },
      { method: 'GET', path: '/api/orders', doc: 'Últimos pedidos · ?limit=5', fn: (q) => ({ items: s.orders.slice(-int(q.limit, 10, 1, 100)).reverse() }) },
      { method: 'POST', path: '/api/orders', doc: 'Crea un pedido, asigna depósito y descuenta stock', fn: (q, b) => ({ __status: 201, ...createOrder(s, b) }) },
      { method: 'GET', path: '/api/purchase-orders', doc: 'Órdenes de compra generadas por el job de reposición', fn: () => ({ items: s.pos.slice(0, 50) }) },
      { method: 'POST', path: '/api/jobs/reorder', doc: 'Corre ahora el job de reposición automática', fn: () => reorderJob(s, opts) },
      { method: 'POST', path: '/api/scenarios', doc: 'Dispara un escenario: promo, corte o mayorista', fn: (q, b) => { const r = startScenario(s, b && b.name); if (r.name === 'mayorista') r.reorder = reorderJob(s, opts).result.summary; return { __status: 202, ...r }; } },
      { method: 'GET', path: '/api/jobs', doc: 'Últimas ejecuciones de los jobs programados', fn: () => ({ items: s.jobs.slice(0, 20) }) },
      { method: 'POST', path: '/api/analyze', doc: 'Pronóstico y outliers para tu propia serie en CSV', fn: (q, b) => analyzeCSV(b && b.csv) },
    ];
    function handle({ method = 'GET', path, query = {}, body } = {}) {
      const route = routes.find((r) => r.path === path && r.method === method);
      if (!route) {
        const other = routes.filter((r) => r.path === path).map((r) => r.method);
        return other.length ? { status: 405, body: { error: 'Método no permitido', allow: other } } : { status: 404, body: { error: 'Ruta inexistente', path } };
      }
      try {
        const out = route.fn(query, body);
        const status = out.__status || 200; delete out.__status;
        return { status, body: out };
      } catch (e) {
        if (e instanceof HttpError) return { status: e.status, body: { error: e.message, details: e.details } };
        return { status: 500, body: { error: 'Error interno' } };
      }
    }
    return { routes: routes.map(({ method, path, doc }) => ({ method, path, doc })), handle };
  }

  return {
    VERSION, CITY, CATEGORIES, WAREHOUSES, ZONES, PRODUCTS, HttpError,
    rng, generate, createStore, createApi, holtWinters, detectVolume, analyzeCSV,
    forecast, anomalies, inventory, kpis, zoneService, createOrder, simulateOrder,
    reorderJob, receiveJob, anomalyJob, deliveryJob, dstr, addDays, SCENARIOS, startScenario, liveWatch, watchJob, simRate,
  };
});
