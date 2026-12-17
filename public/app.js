{
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf0 = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 });
const usd = (v) => 'US$ ' + nf0.format(v);
const usd2 = (v) => 'US$ ' + new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
const pd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const dm = (s) => pd(s).toLocaleDateString('es-AR', { day: 'numeric', month: 'short' }).replace('.', '');
const hm = (iso) => new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const icon = (n, cls = 'i') => `<svg class="${cls}"><use href="#i-${n}"/></svg>`;
const E = window.Despacho;
const REMOTE = window.DESPACHO_REMOTE === true;
const REDUCE = matchMedia('(prefers-reduced-motion: reduce)').matches;
const WH = Object.fromEntries(E.WAREHOUSES.map((w) => [w.id, w]));
const ZN = Object.fromEntries(E.ZONES.map((z) => [z.id, z]));
let speed = 1;

/* ---------- transporte: servidor real o motor local ---------- */
let local = null;
const listeners = [];
function boot() {
  if (REMOTE) {
    const es = new EventSource('/api/stream');
    es.onmessage = (m) => { try { const e = JSON.parse(m.data); listeners.forEach((f) => f(e)); } catch (_) {} };
    return;
  }
  const store = E.createStore(E.generate({ seed: 42 }));
  const api = E.createApi(store, { leadMs: 40000 });
  local = { store, api };
  store.on((e) => listeners.forEach((f) => f(JSON.parse(JSON.stringify(e)))));
  const r = E.rng(Date.now() & 0xffff);
  const tick = () => { E.simulateOrder(store, r); setTimeout(tick, (900 + r() * 1600) / speed / E.simRate(store)); };
  setTimeout(tick, 1800);
  setTimeout(() => E.reorderJob(store, { leadMs: 40000 }), 3500);
  setInterval(() => E.reorderJob(store, { leadMs: 40000 }), 20000);
  setInterval(() => E.receiveJob(store), 2000);
  setInterval(() => E.deliveryJob(store), 6000);
  setInterval(() => E.liveWatch(store), 2000);
  setInterval(() => E.anomalyJob(store), 60000);
  setTimeout(() => E.anomalyJob(store), 1200);
}
async function call(method, path, body) {
  const t0 = performance.now();
  if (REMOTE) {
    const res = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json(), ms: performance.now() - t0 };
  }
  const [p, qs] = path.split('?');
  const out = local.api.handle({ method, path: p, query: Object.fromEntries(new URLSearchParams(qs || '')), body: body ? JSON.parse(JSON.stringify(body)) : undefined });
  return { status: out.status, body: JSON.parse(JSON.stringify(out.body)), ms: performance.now() - t0 };
}
const get = async (p) => (await call('GET', p)).body;

/* ---------- utilidades de animación ---------- */
function tween(el, to, fmt, ms = 700) {
  const from = Number(el.dataset.v ?? to);
  el.dataset.v = to;
  if (REDUCE || from === to) { el.textContent = fmt(to); return; }
  const t0 = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - t0) / ms), e = 1 - (1 - k) ** 3;
    el.textContent = fmt(from + (to - from) * e);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  const card = el.closest('.kpi');
  if (card && Math.round(from) !== Math.round(to)) { card.classList.remove('fl'); void card.offsetWidth; card.classList.add('fl'); }
}
function toast(icn, title, text, kind = '') {
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.innerHTML = `<span class="ic">${icon(icn)}</span><div><b>${esc(title)}</b><p>${esc(text)}</p></div>`;
  $('toasts').prepend(t);
  while ($('toasts').children.length > 3) $('toasts').lastChild.remove();
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 400); }, 6000);
}
const steps = () => document.querySelectorAll('.flow .step');
let evCount = [];
function pulse() {
  evCount.push(Date.now());
  if (REDUCE) return;
  steps().forEach((s, i) => setTimeout(() => { s.classList.add('hit'); setTimeout(() => s.classList.remove('hit'), 380); }, i * 140));
}

/* ---------- mapa ---------- */
const NS = 'http://www.w3.org/2000/svg';
const map = $('map');
const X = (x) => x * 1000, Y = (y) => y * 620;
const PORT = { x: 0.985, y: 0.18 };
const routeD = (a, b) => { const mx = (X(a.x) + X(b.x)) / 2 + (Y(b.y) - Y(a.y)) * 0.18, my = (Y(a.y) + Y(b.y)) / 2 - (X(b.x) - X(a.x)) * 0.18; return `M${X(a.x)},${Y(a.y)} Q${mx},${my} ${X(b.x)},${Y(b.y)}`; };
const blocked = {};
function drawMap() {
  const land = 'M-900,-700 H905 L905,-20 C880,60 930,120 900,190 C870,250 920,300 935,350 C950,420 890,470 905,540 C912,580 890,610 880,640 L880,1400 H-900 Z';
  const coast = 'M905,-120 L905,-20 C880,60 930,120 900,190 C870,250 920,300 935,350 C950,420 890,470 905,540 C912,580 890,610 880,640 L880,760';
  const contours = [[360, 96, 60, 34], [360, 96, 105, 60], [360, 96, 150, 88], [170, 390, 55, 40], [170, 390, 100, 70]];
  const streets = [];
  for (let i = -10; i < 13; i++) streets.push(`M${i * 80},-700 V1400`);
  for (let i = -8; i < 17; i++) streets.push(`M-900,${i * 80} H1000`);
  const routes = E.ZONES.map((z) => `<path id="r-${z.wh}-${z.id}" class="route" d="${routeD(WH[z.wh], z)}"/>`).join('');
  const supply = E.WAREHOUSES.map((w) => `<path id="s-${w.id}" class="sroute" d="${routeD(PORT, w)}"/>`).join('');
  map.innerHTML = `
    <defs><clipPath id="landclip"><path d="${land}"/></clipPath>
      <radialGradient id="heat"><stop offset="0" stop-color="var(--mag)" stop-opacity=".45"/><stop offset="1" stop-color="var(--mag)" stop-opacity="0"/></radialGradient></defs>
    <rect x="-900" y="-700" width="2800" height="2100" fill="var(--sea)"/>
    ${[40, 80, 120].map((o, i) => `<g class="wave" style="animation-delay:${i * -2}s"><path d="${coast}" transform="translate(${o} 0)" fill="none" stroke="color-mix(in srgb,var(--ink) 12%,transparent)" stroke-width="1.2"/></g>`).join('')}
    <ellipse cx="965" cy="300" rx="26" ry="14" fill="var(--land)" stroke="var(--brown)" stroke-width="1"/>
    <path d="${land}" fill="var(--land)"/>
    <path class="draw" pathLength="1" d="${coast}" fill="none" stroke="var(--brown)" stroke-width="2.5"/>
    <g clip-path="url(#landclip)" stroke="color-mix(in srgb,var(--ink) 7%,transparent)" stroke-width="1">${streets.map((d) => `<path d="${d}"/>`).join('')}</g>
    <g fill="none" stroke="var(--brown)" stroke-width="1.2" opacity=".55">${contours.map(([x, y, rx, ry], i) => `<ellipse class="draw" pathLength="1" style="animation-delay:${0.3 + i * 0.15}s" cx="${x}" cy="${y}" rx="${rx}" ry="${ry}"/>`).join('')}</g>
    <path d="M520,-700 L520,-10 C540,120 470,200 520,320 C560,420 500,520 540,640 L540,1400" fill="none" stroke="var(--sea)" stroke-width="9" clip-path="url(#landclip)"/>
    <g id="heatmap">${E.ZONES.map((z) => `<circle id="zh-${z.id}" cx="${X(z.x)}" cy="${Y(z.y)}" r="0" fill="url(#heat)"/>`).join('')}</g>
    <g id="sroutes">${supply}</g>
    <g id="mroutes">${routes}</g>
    <g id="blocks"></g>
    <g transform="translate(${X(PORT.x)} ${Y(PORT.y)})" class="pop" style="animation-delay:1.2s"><circle r="16" fill="var(--sea)" stroke="var(--ink)" stroke-width="2"/><path d="M0 -8v15M-7 2a7 7 0 0 0 14 0M-4 -5h8" stroke="var(--ink)" stroke-width="2" fill="none" stroke-linecap="round"/><text class="lb" x="-22" y="6" text-anchor="end" font-weight="800" fill="var(--ink)" paint-order="stroke" stroke="var(--sea)" stroke-width="5">Proveedores</text></g>
    <g id="mzones">${E.ZONES.map((z, i) => `<g class="zone" tabindex="0" role="button" aria-label="Ver ${esc(z.name)}" data-z="${z.id}" transform="translate(${X(z.x)} ${Y(z.y)})"><g class="pop" style="animation-delay:${0.9 + i * 0.08}s"><circle class="hit" r="34" fill="transparent"/><circle id="zc-${z.id}" r="14" fill="color-mix(in srgb,var(--brown) 22%,var(--land))" stroke="var(--brown)" stroke-width="2"/><text class="lb" y="34" text-anchor="middle" font-weight="700" fill="var(--ink)" paint-order="stroke" stroke="var(--land)" stroke-width="5">${esc(z.name)}</text><text id="zt-${z.id}" y="5" text-anchor="middle" font-size="12" font-weight="800" fill="var(--ink)"></text></g></g>`).join('')}</g>
    <g id="mwh">${E.WAREHOUSES.map((w, i) => `<g transform="translate(${X(w.x)} ${Y(w.y)})"><g class="pop" style="animation-delay:${0.6 + i * 0.12}s"><rect id="wr-${w.id}" x="-15" y="-15" width="30" height="30" rx="5" fill="var(--ink)"/><path d="M-7 3h14M-7 -3h14" stroke="var(--land)" stroke-width="2.5"/><text class="lb" x="22" y="6" font-weight="800" fill="var(--ink)" paint-order="stroke" stroke="var(--land)" stroke-width="5">${esc(w.name)}</text></g></g>`).join('')}</g>
    <g id="trips"></g>
    <g transform="translate(965 200)" fill="none" stroke="var(--ink)" stroke-width="1.5"><circle r="22"/><path d="M0 -30 L6 0 L0 30 L-6 0 Z" fill="var(--ink)"/><text y="-36" text-anchor="middle" font-size="14" font-weight="800" fill="var(--ink)" stroke="none">N</text></g>
    <g transform="translate(40 700)" font-size="12" fill="var(--ink)"><path d="M0 0h120" stroke="var(--ink)" stroke-width="3"/><path d="M0 0h60" stroke="var(--land)" stroke-width="3"/><text y="-8">0</text><text x="112" y="-8">2 km</text></g>`;
}
const todayCount = {};
function vehicle(color) {
  const g = document.createElementNS(NS, 'g');
  g.innerHTML = `<g class="veh"><rect x="-11" y="-6" width="15" height="12" rx="2.5" fill="${color}" stroke="var(--land)" stroke-width="1.5"/><rect x="4" y="-4.5" width="7" height="9" rx="2" fill="var(--ink)" stroke="var(--land)" stroke-width="1.5"/></g>`;
  $('trips').appendChild(g);
  return g;
}
function drive(path, g, dur, { stallAt, stallUntil, done } = {}) {
  const len = path.getTotalLength();
  let t0 = performance.now(), held = 0;
  const step = (now) => {
    let k = REDUCE ? 1 : Math.min(1, (now - t0 - held) / dur);
    if (stallAt && k >= stallAt && stallUntil() > Date.now()) { held = now - t0 - stallAt * dur; k = stallAt; g.classList.add('stuck'); }
    else g.classList.remove('stuck');
    const e = k < 0.5 ? 2 * k * k : 1 - ((-2 * k + 2) ** 2) / 2;
    const p = path.getPointAtLength(len * e), q = path.getPointAtLength(Math.min(len, len * e + 2));
    const ang = Math.atan2(q.y - p.y, q.x - p.x) * 180 / Math.PI;
    g.setAttribute('transform', `translate(${p.x} ${p.y}) rotate(${ang})`);
    if (k < 1) requestAnimationFrame(step); else { g.remove(); done && done(); }
  };
  requestAnimationFrame(step);
}
function routePath(id, a, b, cls) {
  let path = document.getElementById(id);
  if (!path) {
    path = document.createElementNS(NS, 'path');
    path.id = id; path.setAttribute('d', routeD(a, b)); path.setAttribute('class', cls);
    $('mroutes').appendChild(path);
  }
  return path;
}
function trip(o) {
  const path = routePath(`r-${o.wh}-${o.zone}`, WH[o.wh], ZN[o.zone], 'route alt');
  const g = vehicle(o.source === 'api' || o.source === 'mayorista' ? 'var(--brown)' : 'var(--mag)');
  if (o.source === 'api') g.classList.add('big');
  drive(path, g, 2600 / speed, { stallAt: o.delayed ? 0.55 : 0, stallUntil: () => blocked[o.zone] || 0, done: () => arrive(o.zone) });
}
function supplyTrip(po) {
  const path = $('s-' + po.wh);
  const g = vehicle('var(--sea)');
  g.classList.add('supply');
  const dur = Math.max(2500, Date.parse(po.eta) - Date.now());
  drive(path, g, dur);
}
function arrive(zone) {
  todayCount[zone] = (todayCount[zone] || 0) + 1;
  ring(ZN[zone], 'var(--mag)');
  paintZone(zone);
}
function ring(pt, color) {
  if (REDUCE) return;
  const c = document.createElementNS(NS, 'circle');
  c.setAttribute('cx', X(pt.x)); c.setAttribute('cy', Y(pt.y)); c.setAttribute('r', 14); c.setAttribute('fill', 'none'); c.setAttribute('stroke', color); c.setAttribute('stroke-width', 3);
  $('trips').appendChild(c);
  c.animate([{ r: 14, opacity: 1 }, { r: 44, opacity: 0 }], { duration: 900, easing: 'ease-out' }).onfinish = () => c.remove();
}
function paintZone(zone) {
  const n = todayCount[zone] || 0;
  const max = Math.max(1, ...Object.values(todayCount));
  const t = $('zt-' + zone); if (t) t.textContent = n || '';
  const zc = $('zc-' + zone); if (zc) zc.setAttribute('r', Math.min(26, 13 + Math.sqrt(n)));
  for (const z of E.ZONES) { const h = $('zh-' + z.id); if (h) h.setAttribute('r', 30 + 70 * ((todayCount[z.id] || 0) / max)); }
}
function drawBlocks() {
  $('blocks').innerHTML = Object.entries(blocked).filter(([, u]) => u > Date.now()).map(([z]) => {
    const p = $(`r-${ZN[z].wh}-${z}`), m = p.getPointAtLength(p.getTotalLength() * 0.55);
    return `<g transform="translate(${m.x} ${m.y})" class="pop"><circle r="15" fill="var(--mag)"/><path d="M-6 -6l12 12M6 -6l-12 12" stroke="#fff" stroke-width="3" stroke-linecap="round"/></g>`;
  }).join('');
  for (const z of E.ZONES) { const p = $(`r-${z.wh}-${z.id}`); if (p) p.classList.toggle('cut', (blocked[z.id] || 0) > Date.now()); }
}

/* ficha de zona al tocar el mapa */
async function zoneCard(zone, el) {
  const zs = (await get('/api/zones')).items.find((z) => z.zone === zone);
  const card = $('zcard');
  const max = Math.max(...zs.daily, 1);
  card.innerHTML = `<button class="x" aria-label="Cerrar">×</button><span class="kicker">${esc(WH[zs.warehouse].name)}</span><h3>${esc(zs.name)}</h3>
    ${zs.promo ? '<span class="pill p-crit">promo activa</span> ' : ''}${zs.blocked ? '<span class="pill p-crit">ruta cortada</span>' : ''}
    <div class="zstats"><div><b>${nf0.format(zs.today)}</b><span>pedidos hoy</span></div><div><b>${nf1.format(zs.onTimeRate)}%</b><span>a tiempo, 14 días</span></div><div><b>${usd2(zs.avgTicket)}</b><span>ticket medio</span></div></div>
    <div class="zbars" aria-label="Pedidos por día, últimos 14 días">${zs.daily.map((v, i) => `<i style="height:${(v / max) * 100}%;animation-delay:${i * 25}ms" title="${v} pedidos"></i>`).join('')}</div><small>Pedidos por día, últimas dos semanas</small>`;
  const box = $('mapwrap').getBoundingClientRect(), r = el.getBoundingClientRect();
  card.hidden = false;
  const w = card.offsetWidth, h = card.offsetHeight;
  let left = r.left - box.left + r.width / 2 + 24, top = r.top - box.top - h / 2;
  if (left + w > box.width - 12) left = r.left - box.left - w - 24 + r.width / 2;
  card.style.left = Math.max(12, left) + 'px'; card.style.top = Math.min(Math.max(12, top), box.height - h - 12) + 'px';
  card.querySelector('.x').onclick = () => { card.hidden = true; };
}
$('map').addEventListener('click', (e) => { const z = e.target.closest('.zone'); if (z) zoneCard(z.dataset.z, z); else $('zcard').hidden = true; });
$('map').addEventListener('keydown', (e) => { const z = e.target.closest('.zone'); if (z && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); zoneCard(z.dataset.z, z); } });

/* ---------- sala de control: velocidad y escenarios ---------- */
$('speed').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  speed = +b.dataset.sp;
  for (const x of $('speed').children) x.setAttribute('aria-pressed', x === b);
});
let active = null;
const SC_TEXT = {
  promo: { wait: 'Llueven pedidos de bebidas en Microcentro. Esperando que el monitor lo note…', icn: 'bolt' },
  corte: { wait: 'Los camiones hacia Villa Sol quedan frenados. Esperando que el monitor lo note…', icn: 'alert' },
  mayorista: { wait: 'Un cliente se lleva casi toda la yerba del Depósito Norte…', icn: 'box' },
};
function result(html, done) { $('sc-result').innerHTML = html; $('sc-result').className = 'result on' + (done ? ' done' : ''); }
$('scn').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b || b.disabled) return;
  const name = b.dataset.sc;
  b.disabled = true; setTimeout(() => { b.disabled = false; }, 8000);
  active = { name, t0: performance.now(), zone: E.SCENARIOS[name].zone };
  result(`<span class="spin"></span>${esc(SC_TEXT[name].wait)}`);
  const r = await call('POST', '/api/scenarios', { name });
  show('POST', '/api/scenarios', r, { name });
  if (r.status !== 202) { result(esc(r.body.error)); active = null; return; }
  if (name === 'mayorista') {
    const ms = performance.now() - active.t0;
    result(`${icon('check')}<div><b>Reaccionó en ${nf1.format(ms)} ms</b><p>Entró ${esc(r.body.order?.id || 'el pedido')}, la yerba cruzó el stock de seguridad y el job ya emitió la compra al proveedor. Mirá el camión saliendo del puerto.</p></div>`, true);
    active = null;
  }
});
listeners.push((e) => {
  if (e.type === 'scenario') {
    if (e.name === 'corte') { blocked[e.zone] = Date.parse(e.until); drawBlocks(); setTimeout(drawBlocks, Date.parse(e.until) - Date.now() + 50); }
    toast(SC_TEXT[e.name].icn, e.title, 'Escenario en marcha durante 45 segundos.', 'warn');
  }
  if (e.type === 'alert') {
    liveAlerts.unshift(e.alert); renderAlerts();
    toast(e.alert.kind === 'servicio' ? 'clock' : 'up', 'Alerta automática', e.alert.message, 'hot');
    if (active && active.zone === e.alert.zone) {
      const s = (performance.now() - active.t0) / 1000;
      result(`${icon('check')}<div><b>Lo detectó solo en ${nf1.format(s)} s</b><p>${esc(e.alert.message)}. Sin que nadie mire una planilla: el aviso quedó en Alertas y en el registro.</p></div>`, true);
      active = null;
    }
  }
});

/* ---------- KPIs, ritmo y feed ---------- */
function delta(v, unit = '%') {
  if (v == null) return '';
  const up = v >= 0;
  return `<span class="delta ${up ? 'up' : 'down'}">${icon(up ? 'up' : 'down')}${up ? '+' : ''}${nf1.format(v)}${unit}</span>`;
}
const K = [
  ['orders', 'Pedidos hoy', (v) => nf0.format(v)],
  ['revenue', 'Facturación hoy', (v) => usd(v)],
  ['ontime', 'Entregas a tiempo, 7 días', (v) => nf1.format(v) + '%'],
  ['alerts', 'SKUs en alerta', (v) => nf0.format(v)],
];
$('kpis').innerHTML = K.map(([id, l]) => `<div class="kpi"><span>${esc(l)}</span><b id="k-${id}">…</b><span id="kd-${id}"></span></div>`).join('') +
  '<div class="kpi foot"><span id="k-foot"></span></div>';
async function loadKpis() {
  const k = await get('/api/kpis');
  const vals = { orders: k.orders.value, revenue: k.revenue.value, ontime: k.onTimeRate7d.value, alerts: k.stockAlerts.critical + k.stockAlerts.reorder };
  for (const [id, , fmt] of K) tween($('k-' + id), vals[id], fmt);
  $('kd-orders').innerHTML = delta(k.orders.changePct);
  $('kd-revenue').innerHTML = delta(k.revenue.changePct);
  $('kd-ontime').innerHTML = delta(k.onTimeRate7d.changePts, ' pts');
  $('kd-alerts').innerHTML = `<span class="delta">${nf0.format(k.stockAlerts.openPOs)} compras en camino</span>`;
  $('k-foot').textContent = `Contra el ${dm(k.comparedWith.slice(0, 10))} a la misma hora · ${nf0.format(k.inRoute)} pedidos en ruta ahora`;
}
const beats = [];
function drawRate() {
  const now = Date.now(), B = 24, size = 5000;
  const buckets = Array.from({ length: B }, (_, i) => beats.filter((t) => t > now - (B - i) * size && t <= now - (B - i - 1) * size).length);
  const max = Math.max(3, ...buckets);
  const pts = buckets.map((v, i) => `${(i / (B - 1)) * 200},${38 - (v / max) * 34}`);
  $('rate').innerHTML = `<polygon points="0,40 ${pts.join(' ')} 200,40" fill="color-mix(in srgb,var(--mag) 18%,transparent)"/><polyline points="${pts.join(' ')}" fill="none" stroke="var(--mag)" stroke-width="2" vector-effect="non-scaling-stroke"/>`;
  tween($('rate-n'), beats.filter((t) => t > now - 60e3).length, (v) => nf0.format(v), 400);
  while (beats.length && beats[0] < now - B * size) beats.shift();
}
setInterval(drawRate, 1000);
const feedItems = [];
function feed(icn, text, ts, kind = '') {
  feedItems.unshift({ icn, text, ts, kind });
  feedItems.length = Math.min(feedItems.length, 5);
  $('feed').innerHTML = feedItems.map((f, i) => `<li class="${f.kind}${i ? ' old' : ''}">${icon(f.icn)}<span class="t">${esc(f.text)}</span><small>${esc(hm(f.ts))}</small></li>`).join('');
}

/* ---------- pronóstico ---------- */
function drawChart(svg, d, animate) {
  const w = svg.clientWidth || 600, h = svg.clientHeight || 300;
  const m = { l: 56, r: 26, t: 14, b: 28 };
  const pts = [...d.history.map((p) => ({ date: p.date, v: p.value, f: p.fitted })), ...d.forecast.map((p) => ({ date: p.date, fc: p.value, lo: p.lo, hi: p.hi }))];
  const max = Math.max(...pts.map((p) => Math.max(p.v ?? 0, p.hi ?? 0))) * 1.08 || 1;
  const x = (i) => m.l + (i / (pts.length - 1)) * (w - m.l - m.r);
  const y = (v) => h - m.b - (v / max) * (h - m.t - m.b);
  const n = d.history.length;
  const line = (arr, key) => arr.map((p, i) => (p[key] == null ? null : `${x(i)},${y(p[key])}`)).filter(Boolean).join(' ');
  const fc = pts.slice(n - 1).map((p, i) => ({ ...p, fc: i === 0 ? p.v : p.fc, lo: i === 0 ? p.v : p.lo, hi: i === 0 ? p.v : p.hi }));
  const band = fc.map((p, i) => `${x(n - 1 + i)},${y(p.hi)}`).join(' ') + ' ' + fc.map((p, i) => `${x(n - 1 + i)},${y(p.lo)}`).reverse().join(' ');
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((k) => max * k);
  const every = w < 520 ? 14 : 7;
  const xl = pts.map((p, i) => ({ p, i })).filter(({ i }) => (pts.length - 1 - i) % every === 0);
  const fmt = max > 5000 ? (v) => nf0.format(v / 1000) + ' k' : (v) => nf0.format(v);
  const a = animate && !REDUCE ? ' anim' : '';
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.innerHTML = `
    ${ticks.map((t) => `<line x1="${m.l}" x2="${w - m.r}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line)"/><text x="${m.l - 8}" y="${y(t) + 4}" text-anchor="end" font-size="12" fill="var(--mute)">${fmt(t)}</text>`).join('')}
    <rect x="${x(n - 1)}" y="${m.t}" width="${w - m.r - x(n - 1)}" height="${h - m.t - m.b}" fill="color-mix(in srgb,var(--mag) 5%,transparent)"/>
    <text x="${x(n - 1) + 8}" y="${m.t + 14}" font-size="13" font-weight="700" fill="var(--mag)">Pronóstico</text>
    <polygon class="band${a}" points="${band}" fill="color-mix(in srgb,var(--mag) 16%,transparent)"/>
    ${d.history.some((p) => p.fitted != null) ? `<polyline class="fit${a}" points="${line(d.history, 'fitted')}" fill="none" stroke="var(--brown)" stroke-width="1.5" stroke-dasharray="4 4"/>` : ''}
    <polyline class="ln${a}" pathLength="1" points="${line(d.history, 'value')}" fill="none" stroke="var(--ink)" stroke-width="2.2" stroke-linejoin="round"/>
    <polyline class="ln fc${a}" pathLength="1" points="${fc.map((p, i) => `${x(n - 1 + i)},${y(p.fc)}`).join(' ')}" fill="none" stroke="var(--mag)" stroke-width="2.6" stroke-linejoin="round"/>
    ${(d.anomalies || []).map((an) => { const i = d.history.findIndex((p) => p.date === an.date); return i < 0 ? '' : `<circle cx="${x(i)}" cy="${y(an.value)}" r="6" fill="none" stroke="var(--mag)" stroke-width="2.5"/>`; }).join('')}
    ${xl.map(({ p, i }) => `<text x="${x(i)}" y="${h - 8}" text-anchor="middle" font-size="12" fill="var(--mute)">${esc(dm(p.date))}</text>`).join('')}
    <g class="cross" opacity="0"><line y1="${m.t}" y2="${h - m.b}" stroke="var(--ink)" stroke-dasharray="3 3"/><circle r="5" fill="var(--land)" stroke="var(--mag)" stroke-width="2.5"/></g>
    <rect class="hov" x="${m.l}" y="${m.t}" width="${w - m.l - m.r}" height="${h - m.t - m.b}" fill="transparent"/>`;
  const tip = svg.parentElement.querySelector('.tip');
  if (!tip) return;
  const cross = svg.querySelector('.cross');
  const hov = svg.querySelector('.hov');
  hov.onpointermove = (ev) => {
    const r = svg.getBoundingClientRect();
    const i = Math.max(0, Math.min(pts.length - 1, Math.round(((ev.clientX - r.left - m.l) / (w - m.l - m.r)) * (pts.length - 1))));
    const p = pts[i], v = p.v ?? p.fc;
    cross.setAttribute('opacity', 1);
    cross.querySelector('line').setAttribute('x1', x(i)); cross.querySelector('line').setAttribute('x2', x(i));
    cross.querySelector('circle').setAttribute('cx', x(i)); cross.querySelector('circle').setAttribute('cy', y(v));
    tip.hidden = false;
    tip.innerHTML = `<b>${esc(pd(p.date).toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'short' }))}</b>${p.v != null ? `Real ${usd(p.v)}${p.f != null ? `<br><small>El modelo esperaba ${usd(p.f)}</small>` : ''}` : `Pronóstico ${usd(p.fc)}<br><small>Entre ${usd(p.lo)} y ${usd(p.hi)}</small>`}`;
    const left = x(i) + 14 + tip.offsetWidth > w ? x(i) - tip.offsetWidth - 14 : x(i) + 14;
    tip.style.left = left + svg.offsetLeft + 'px'; tip.style.top = Math.max(0, y(v) - 30 + svg.offsetTop) + 'px';
  };
  hov.onpointerleave = () => { cross.setAttribute('opacity', 0); tip.hidden = true; };
}
let fcData = null, fcCat = '';
async function loadForecast(animate) {
  fcData = await get('/api/forecast' + (fcCat ? '?cat=' + fcCat : ''));
  const ch = ((fcData.next7 - fcData.last7) / fcData.last7) * 100;
  const catName = fcCat ? E.CATEGORIES.find((c) => c.id === fcCat).name.toLowerCase() : '';
  $('fc-title').textContent = `La semana que viene se esperan ${usd(fcData.next7)}${catName ? ' en ' + catName : ''}, ${ch >= 0 ? '+' : ''}${nf1.format(ch)}% contra esta`;
  const peak = fcData.forecast.slice(0, 7).reduce((a, b) => (b.value > a.value ? b : a));
  $('fc-facts').innerHTML = `
    <div class="fact"><b>${nf1.format(fcData.model.mape)}%</b><span>Error medio del modelo (MAPE) en los días que ya pasaron</span></div>
    <div class="fact"><b>${esc(pd(peak.date).toLocaleDateString('es-AR', { weekday: 'long' }))}</b><span>Día más fuerte de la semana que viene, con ${usd(peak.value)} esperados</span></div>
    <div class="fact"><b>±${usd(fcData.forecast[6].hi - fcData.forecast[6].value)}</b><span>Margen al 95% a 7 días; se abre a medida que el horizonte se aleja</span></div>
    <details><summary>Cómo se calcula</summary><p>${esc(fcData.model.method)} con estacionalidad de ${fcData.model.season} días (α ${fcData.model.alpha}, β ${fcData.model.beta}, γ ${fcData.model.gamma}). La línea punteada marrón es lo que el modelo esperaba cada día; la negra, lo que pasó. Pasá el mouse por el gráfico para ver cada día.</p></details>`;
  drawChart($('fc-chart'), fcData, animate);
}
$('cats').innerHTML = [{ id: '', name: 'Todas' }, ...E.CATEGORIES].map((c) => `<button class="chip" data-cat="${c.id}" aria-pressed="${c.id === ''}">${esc(c.name)}</button>`).join('');
$('cats').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  fcCat = b.dataset.cat;
  for (const x of $('cats').children) x.setAttribute('aria-pressed', x === b);
  loadForecast(true);
});

/* ---------- stock ---------- */
const pill = (s) => `<span class="pill ${s === 'crítico' ? 'p-crit' : s === 'reponer' ? 'p-rep' : 'p-ok'}">${esc(s)}</span>`;
let stockSeen = false;
async function loadStock() {
  const inv = await get('/api/inventory');
  const pos = await get('/api/purchase-orders');
  const bad = inv.items.filter((r) => r.status !== 'ok');
  const open = pos.items.filter((p) => p.status === 'en camino').length;
  $('st-title').textContent = bad.length ? `${bad.length} productos por debajo del punto de pedido; ${open} compras ya en camino` : 'Todo el stock está por encima del punto de pedido';
  const rows = (bad.length ? bad : inv.items).slice(0, 10);
  const tb = $('st-table').tBodies[0];
  const prev = Object.fromEntries([...tb.rows].map((r) => [r.dataset.k, r.querySelector('.bar i')?.style.width]));
  tb.innerHTML = rows.map((r) => {
    const max = Math.max(r.reorderPoint * 1.6, r.stock, 1), k = r.sku + '|' + r.wh, wpct = (r.stock / max) * 100 + '%';
    return `<tr data-k="${esc(k)}"><td><b>${esc(r.name)}</b><br><small style="color:var(--mute)">${esc(r.sku)} · ${nf1.format(r.dailyDemand)} u/día</small></td><td>${esc(WH[r.wh].name.replace('Depósito ', ''))}</td>
    <td><div class="bar" title="${r.stock} unidades, punto de pedido ${r.reorderPoint}"><i data-w="${wpct}" style="width:${stockSeen ? prev[k] || '0%' : '0%'};background:${r.status === 'crítico' ? 'var(--mag)' : 'var(--brown)'}"></i><u style="left:${(r.reorderPoint / max) * 100}%"></u></div><small style="color:var(--mute)">${nf0.format(r.stock)} de ${nf0.format(r.reorderPoint)}</small></td>
    <td>${r.coverDays == null ? '–' : nf1.format(r.coverDays) + ' días'}</td><td>${pill(r.status)}${r.openPO ? `<br><small style="color:var(--mute)">${esc(r.openPO)}</small>` : ''}</td></tr>`;
  }).join('');
  if (stockSeen || $('stock').classList.contains('seen')) { stockSeen = true; requestAnimationFrame(() => tb.querySelectorAll('.bar i').forEach((i) => { i.style.width = i.dataset.w; })); }
  $('pos').innerHTML = pos.items.length ? pos.items.slice(0, 12).map((p) => `<li data-c="${esc(p.createdAt)}" data-e="${esc(p.eta)}" class="${p.status === 'recibida' ? 'got' : ''}">${icon(p.status === 'recibida' ? 'check' : 'truck')}<b>${esc(p.id)} · ${esc(p.name)}</b><span class="pill ${p.status === 'recibida' ? 'p-ok' : 'p-way'}">${esc(p.status)}</span>
    <small>${nf0.format(p.qty)} u a ${esc(WH[p.wh].name)} · ${usd(p.cost)} · ${esc(p.reason)}</small><small class="eta">${p.status === 'recibida' ? 'llegó ' + esc(hm(p.receivedAt)) : ''}</small>
    ${p.status === 'recibida' ? '' : '<div class="prog"><i></i><svg class="i"><use href="#i-truck"/></svg></div>'}</li>`).join('') : '<li class="empty">El job todavía no emitió órdenes.</li>';
  tickPOs();
}
function tickPOs() {
  for (const li of document.querySelectorAll('#pos li:not(.got)')) {
    const c = Date.parse(li.dataset.c), e = Date.parse(li.dataset.e); if (!c) continue;
    const k = Math.min(1, (Date.now() - c) / (e - c));
    const pr = li.querySelector('.prog'); if (pr) { pr.querySelector('i').style.width = k * 100 + '%'; pr.querySelector('svg').style.left = `calc(${k * 100}% - 9px)`; }
    const left = Math.max(0, Math.round((e - Date.now()) / 1000));
    li.querySelector('.eta').textContent = left > 120 ? 'llega ' + hm(li.dataset.e) : `llega en ${left} s`;
  }
}
setInterval(tickPOs, 500);
$('run-reorder').addEventListener('click', async () => {
  const b = $('run-reorder'); b.disabled = true;
  const r = await call('POST', '/api/jobs/reorder');
  show('POST', '/api/jobs/reorder', r);
  b.disabled = false;
  b.lastChild.textContent = r.body.result && r.body.result.created.length ? `Emitió ${r.body.result.created.length} órdenes` : 'Sin faltantes nuevos';
  setTimeout(() => { b.lastChild.textContent = 'Correr el job ahora'; }, 3000);
  loadStock(); loadKpis();
});

/* ---------- alertas ---------- */
const spark = (vals) => {
  const max = Math.max(...vals, 1), w = 240, h = 44;
  const pts = vals.map((v, i) => `${(i / (vals.length - 1)) * (w - 8) + 4},${h - 4 - (v / max) * (h - 10)}`);
  const last = pts[pts.length - 1].split(',');
  return `<svg class="sp" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><polyline points="${pts.join(' ')}" fill="none" stroke="var(--mute)" stroke-width="2" vector-effect="non-scaling-stroke"/><circle cx="${last[0]}" cy="${last[1]}" r="4" fill="var(--mag)"/></svg>`;
};
const liveAlerts = [];
let histAlerts = [];
function renderAlerts() {
  $('an-title').textContent = `${histAlerts.length + liveAlerts.length} anomalías en los últimos 30 días${liveAlerts.length ? `, ${liveAlerts.length} recién detectadas` : ''}`;
  $('alerts').innerHTML = liveAlerts.map((x) => `<article class="alert alta live"><div class="ah"><span class="ic">${icon(x.kind === 'servicio' ? 'clock' : 'up')}</span><span>Ahora, ${esc(hm(x.at))} · ${esc(x.kind)} · monitor en vivo</span></div><p>${esc(x.message)}</p><small style="color:var(--mute)">Detectado mientras mirabas, en la ventana de los últimos segundos.</small></article>`).join('') +
    histAlerts.map((x, i) => `<article class="alert ${esc(x.severity)}" style="--d:${i * 70}ms"><div class="ah"><span class="ic">${icon(x.kind === 'servicio' ? 'clock' : x.direction === 'alza' ? 'up' : 'down')}</span><span>${esc(dm(x.date))} · ${esc(x.kind)} · severidad ${esc(x.severity)}</span></div>
    <p>${esc(x.message)}</p>${spark(x.spark)}<small style="color:var(--mute)">${x.kind === 'servicio' ? 'Entregas tarde (%) en las dos semanas previas' : 'Pedidos por día en las dos semanas previas'} · z = ${nf1.format(x.z)}</small></article>`).join('');
}
async function loadAlerts() {
  histAlerts = (await get('/api/anomalies?days=30')).items;
  renderAlerts();
  const zs = await get('/api/zones');
  $('zones').innerHTML = zs.items.map((z) => `<div class="zrow"><span>${esc(z.name)}</span><div class="bar"><i data-w="${Math.max(0, (z.onTimeRate - 80) / 20) * 100}%" style="width:0;background:${z.onTimeRate < 90 ? 'var(--mag)' : 'var(--ink)'}"></i></div><b>${nf1.format(z.onTimeRate)}%</b></div>`).join('') +
    '<small style="color:var(--mute)">La barra arranca en 80%. En fucsia, las zonas por debajo de 90%.</small>';
}

/* ---------- consola de la API ---------- */
const ROUTES = E.createApi(E.createStore({ meta: {}, orders: [], stock: {} })).routes;
const examples = { '/api/forecast': '/api/forecast?cat=beb&horizon=7', '/api/inventory': '/api/inventory?status=crítico', '/api/orders': '/api/orders?limit=5', '/api/anomalies': '/api/anomalies?days=14' };
const bodies = { '/api/orders': { zone: 'z4', items: [{ sku: 'BEB-02', qty: 2 }, { sku: 'ALM-01', qty: 1 }] }, '/api/scenarios': { name: 'promo' } };
$('eps').innerHTML = ROUTES.map((r, i) => `<button class="ep" data-i="${i}" aria-pressed="${i === 0}"><span class="m ${r.method}">${r.method}</span><code>${esc(r.path)}</code><small>${esc(r.doc)}</small></button>`).join('');
function hl(json) {
  return esc(json).replace(/(&quot;(?:[^&]|&(?!quot;))*?&quot;)(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)/g, (m, s, colon, b, n) => s ? `<span class="${colon ? 'j-k' : 'j-s'}">${s}</span>${colon || ''}` : b ? `<span class="j-b">${b}</span>` : `<span class="j-n">${n}</span>`);
}
let typing = 0;
function show(method, path, r, body) {
  $('c-m').className = 'm ' + method; $('c-m').textContent = method; $('c-m').style.padding = '3px 8px';
  $('c-path').textContent = path;
  $('c-st').textContent = r.status; $('c-st').className = 'st s' + String(r.status)[0];
  $('c-ms').textContent = `${nf1.format(r.ms)} ms ${REMOTE ? '' : 'en tu navegador'}`;
  let txt = JSON.stringify(r.body, null, 2);
  if (txt.length > 60000) txt = txt.slice(0, 60000) + '\n…';
  const out = $('c-out'), id = ++typing;
  const lines = txt.split('\n');
  if (REDUCE || lines.length > 400) out.innerHTML = hl(txt);
  else {
    let n = 0;
    const step = () => { if (id !== typing) return; n = Math.min(lines.length, n + 6); out.innerHTML = hl(lines.slice(0, n).join('\n')) + (n < lines.length ? '<span class="caret"></span>' : ''); if (n < lines.length) requestAnimationFrame(step); };
    step();
  }
  const host = REMOTE ? location.origin : 'http://localhost:3000';
  $('c-curl').textContent = `curl ${method === 'POST' ? '-X POST -H "content-type: application/json" ' : ''}${body ? `-d '${JSON.stringify(body)}' ` : ''}"${host}${encodeURI(path).replace(/%25/g, '%')}"`;
  pulse();
}
$('eps').addEventListener('click', async (e) => {
  const b = e.target.closest('.ep'); if (!b) return;
  for (const x of $('eps').children) x.setAttribute('aria-pressed', x === b);
  const r = ROUTES[+b.dataset.i];
  const path = examples[r.path] && r.method === 'GET' ? examples[r.path] : r.path;
  let body = r.method === 'POST' ? bodies[r.path] : undefined;
  if (r.path === '/api/analyze') body = { csv: sampleCSV() };
  const res = await call(r.method, path, body);
  show(r.method, path, res, r.path === '/api/analyze' ? { csv: '…' } : body);
});
$('c-copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('c-curl').textContent); $('c-copy').textContent = 'Copiado'; } catch (_) { $('c-copy').textContent = 'No se pudo'; } setTimeout(() => { $('c-copy').textContent = 'Copiar'; }, 1600); });
$('f-zone').innerHTML = E.ZONES.map((z) => `<option value="${z.id}">${esc(z.name)}</option>`).join('');
$('f-sku').innerHTML = E.PRODUCTS.map((p) => `<option value="${p.sku}">${esc(p.name)}</option>`).join('');
$('order-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = { zone: $('f-zone').value, items: [{ sku: $('f-sku').value, qty: Number($('f-qty').value) }] };
  const r = await call('POST', '/api/orders', body);
  show('POST', '/api/orders', r, body);
  if (r.status === 201) toast('truck', `${r.body.id} creado`, `Sale de ${WH[r.body.wh].name} hacia ${ZN[r.body.zone].name}. Buscalo en el mapa: es el camión marrón grande.`);
  for (const x of $('eps').children) x.setAttribute('aria-pressed', ROUTES[+x.dataset.i].method === 'POST' && ROUTES[+x.dataset.i].path === '/api/orders');
});

/* ---------- arquitectura, jobs y CSV ---------- */
async function loadJobs() {
  const j = await get('/api/jobs');
  $('jobs').tBodies[0].innerHTML = j.items.slice(0, 8).map((r) => `<tr><td>${esc(r.job)}</td><td>${esc(hm(r.at))}</td><td>${r.ms < 1 ? '< 1' : nf1.format(r.ms)} ms</td><td>${r.ok ? '' : '<span class="pill p-crit">error</span> '}${esc(r.summary || '')}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">Esperando la primera ejecución…</td></tr>';
}
async function loadStats() {
  const h = await get('/api/health');
  const perMin = evCount.filter((t) => t > Date.now() - 60e3).length;
  evCount = evCount.filter((t) => t > Date.now() - 60e3);
  const items = [['orders', h.orders, 'pedidos en la base'], ['ev', perMin, 'eventos en el último minuto'], ['ep', ROUTES.length, 'endpoints REST + 1 stream'], ['deps', 0, 'dependencias externas'], ['tests', 14, 'tests automáticos']];
  if (!$('stats').children.length) $('stats').innerHTML = items.map(([id, , s]) => `<div><b id="st-${id}">0</b><span>${esc(s)}</span></div>`).join('');
  if ($('arquitectura').classList.contains('seen')) for (const [id, v] of items) tween($('st-' + id), v, (x) => nf0.format(x), 900);
}
function sampleCSV() {
  const r = E.rng(7), out = ['fecha,ventas'];
  const base = new Date(); base.setDate(base.getDate() - 70);
  for (let i = 0; i < 70; i++) {
    const d = new Date(base); d.setDate(base.getDate() + i);
    let v = 900 + i * 6 + [-180, 40, 60, 80, 120, 260, 90][d.getDay()] + (r() - 0.5) * 120;
    if (i === 52) v *= 1.9;
    out.push(`${E.dstr(d)},${Math.round(v)}`);
  }
  return out.join('\n');
}
$('csv-sample').addEventListener('click', () => { $('csv').value = sampleCSV(); $('csv').dispatchEvent(new Event('input', { bubbles: true })); });
$('csv-run').addEventListener('click', async () => {
  const r = await call('POST', '/api/analyze', { csv: $('csv').value });
  const c = $('csv-chart');
  if (r.status !== 200) { $('csv-msg').textContent = `${r.status}: ${r.body.error}`; c.style.display = 'none'; return; }
  const sum = r.body.forecast.slice(0, 7).reduce((a, f) => a + f.value, 0);
  $('csv-msg').textContent = `${r.body.rows} filas leídas. Próximos 7 días: ${nf0.format(sum)} en total. Error medio ${nf1.format(r.body.model.mape)}%. ${r.body.anomalies.length ? `Valores fuera de lo normal: ${r.body.anomalies.map((a) => dm(a.date)).join(', ')}.` : 'Sin valores fuera de lo normal.'}`;
  c.style.display = 'block';
  drawChart(c, r.body, true);
  pulse();
});

/* ---------- aparición al hacer scroll y navegación activa ---------- */
const revealIO = new IntersectionObserver((entries) => {
  for (const en of entries) {
    if (!en.isIntersecting) continue;
    en.target.classList.add('on');
    revealIO.unobserve(en.target);
  }
}, { threshold: 0.12 });
document.querySelectorAll('section .head, section .panel, section .facts, .flow .step, .stats, .alerts, details').forEach((el, i) => { el.classList.add('rv'); revealIO.observe(el); });
const seenIO = new IntersectionObserver((entries) => {
  for (const en of entries) {
    if (!en.isIntersecting || en.target.classList.contains('seen')) continue;
    en.target.classList.add('seen');
    if (en.target.id === 'pronostico' && fcData) drawChart($('fc-chart'), fcData, true);
    if (en.target.id === 'stock') { stockSeen = true; document.querySelectorAll('#st-table .bar i').forEach((i) => { i.style.width = i.dataset.w; }); }
    if (en.target.id === 'alertas') document.querySelectorAll('#zones .bar i').forEach((i, k) => setTimeout(() => { i.style.width = i.dataset.w; }, k * 80));
    if (en.target.id === 'arquitectura') loadStats();
  }
}, { threshold: 0.25 });
document.querySelectorAll('section').forEach((s) => seenIO.observe(s));
const navIO = new IntersectionObserver((entries) => {
  for (const en of entries) if (en.isIntersecting) for (const a of document.querySelectorAll('nav a')) a.classList.toggle('on', a.getAttribute('href') === '#' + en.target.id);
}, { rootMargin: '-45% 0px -50% 0px' });
document.querySelectorAll('section[id]').forEach((s) => navIO.observe(s));

/* ---------- arranque ---------- */
let pending = null;
const soon = (fn, ms = 700) => { if (!pending) pending = setTimeout(() => { pending = null; fn(); }, ms); };
const refresh = () => { loadKpis(); loadStock(); loadJobs(); };
listeners.push((e) => {
  if (e.type === 'order') { trip(e.order); beats.push(Date.now()); feed('cart', `${e.order.id} · ${ZN[e.order.zone].name} · ${usd2(e.order.total)}`, new Date(e.ts).toISOString(), e.order.source === 'promo' ? 'hot' : ''); pulse(); soon(refresh); }
  else if (e.type === 'po') {
    if (e.po.status === 'en camino') supplyTrip(e.po); else { ring(WH[e.po.wh], 'var(--brown)'); }
    feed(e.po.status === 'recibida' ? 'check' : 'truck', e.po.status === 'recibida' ? `Llegó ${e.po.id}: ${e.po.qty} u de ${e.po.name}` : `Compra ${e.po.id}: ${e.po.qty} u de ${e.po.name}`, new Date(e.ts).toISOString());
    pulse(); soon(refresh);
  }
  else if (e.type === 'stock') { feed('alert', e.message, new Date(e.ts).toISOString(), 'hot'); const w = $('wr-' + e.wh); if (w && !REDUCE) w.animate([{ fill: 'var(--mag)' }, { fill: 'var(--ink)' }], { duration: 1200 }); }
  else if (e.type === 'job') soon(refresh);
});
drawMap();
boot();
(async () => {
  const today = E.dstr(new Date());
  if (!REMOTE) for (const o of local.store.byDate.get(today) || []) todayCount[o.zone] = (todayCount[o.zone] || 0) + 1;
  else for (const z of (await get('/api/zones')).items) todayCount[z.zone] = z.today;
  setTimeout(() => E.ZONES.forEach((z) => paintZone(z.id)), 1400);
  await Promise.all([loadKpis(), loadForecast(), loadStock(), loadAlerts(), loadJobs(), loadStats()]);
  $('api-mode').textContent = REMOTE ? 'Conectado al servidor Node: cada respuesta sale de SQLite.' : 'Responde el mismo motor del servidor, corriendo en tu navegador. Con node server.js responde desde SQLite.';
  $('eps').children[1].click();
})();
const fcRO = new ResizeObserver(() => fcData && drawChart($('fc-chart'), fcData));
fcRO.observe($('fc-chart'));
setInterval(() => { $('clock').textContent = 'En vivo · ' + new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }); }, 1000);
setInterval(loadStats, 5000);
}
