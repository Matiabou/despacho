# Despacho · backend de operaciones para una distribuidora

Demo en vivo: https://claude.ai/artifact/7Gaezk4dsBqp5NibH6QBmL

Backend completo para una distribuidora ficticia (Bahía Clara: 3 depósitos, 8 zonas, 15 productos) con un tablero que lo consume en tiempo real.

## Qué hace

- **API REST** (12 endpoints) con validación y errores claros: 400, 404, 405, 409, 413, 422.
- **Pedidos**: `POST /api/orders` valida, asigna el depósito con stock más cercano y descuenta inventario.
- **Pronóstico de demanda**: Holt-Winters aditivo con estacionalidad semanal y banda al 95%.
- **Detección de anomalías**: volumen por zona (residuo contra las 3 semanas previas, sigma robusta por MAD) y nivel de servicio (test binomial sobre entregas tarde).
- **Reposición automática**: stock de seguridad, punto de pedido y lote económico (EOQ); el job emite órdenes de compra y otro las recibe.
- **Tiempo real**: stream SSE (`/api/stream`) con cada pedido, compra y ejecución de job.
- **Escenarios en vivo**: `POST /api/scenarios` dispara una promo, un corte de ruta o un pedido mayorista, y el monitor en vivo los detecta solo en segundos.
- **Tu propia serie**: `POST /api/analyze` recibe un CSV y devuelve pronóstico y outliers.

## Cómo correrlo

Requiere Node 22.13 o superior. No tiene dependencias.

```bash
npm start          # arma el tablero y levanta http://localhost:3000
npm test           # 14 tests con node:test
```

Variables: `PORT` (3000), `DB_FILE` (./despacho.db), `SIMULATE=0` para apagar el simulador de pedidos.

## Estructura

```
src/engine.js        motor: datos, analítica, jobs y router (corre en Node y en el navegador)
server.js            HTTP + SQLite (node:sqlite) + jobs programados + SSE
public/template.html tablero: HTML y estilos
public/app.js        tablero: mapa animado, sala de control, gráficos y consola
scripts/build.js     genera public/index.html y dist/demo.html
test/                tests del motor y de la API
```

La demo publicada es `dist/demo.html`: el mismo motor corre en el navegador con datos simulados de semilla fija. Servido por `server.js`, el tablero usa la API real y el stream SSE.

## Endpoints

| Método | Ruta | Para qué |
|---|---|---|
| GET | /api/health | Estado del servicio |
| GET | /api/kpis | Indicadores del día contra la semana pasada a la misma hora |
| GET | /api/forecast?cat=beb&horizon=7 | Pronóstico de facturación |
| GET | /api/anomalies?days=14 | Anomalías de volumen y de servicio |
| GET | /api/inventory?status=crítico | Stock, punto de pedido y EOQ |
| GET | /api/zones | Entregas a tiempo por zona |
| GET | /api/orders?limit=5 | Últimos pedidos |
| POST | /api/orders | Crear pedido `{ zone, items: [{ sku, qty }] }` |
| GET | /api/purchase-orders | Órdenes de compra |
| POST | /api/jobs/reorder | Correr la reposición ahora |
| GET | /api/jobs | Últimas ejecuciones de jobs |
| POST | /api/scenarios | Escenario en vivo `{ name: promo \| corte \| mayorista }` |
| POST | /api/analyze | Pronóstico de un CSV propio `{ csv }` |
| GET | /api/stream | Eventos en tiempo real (SSE) |

---
Hecho por Matías Aboudara · matiasaboudara@gmail.com · [LinkedIn](https://www.linkedin.com/in/mat%C3%ADas-aboudara/)
