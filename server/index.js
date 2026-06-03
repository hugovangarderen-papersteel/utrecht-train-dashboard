// Express proxy for the NS (Nederlandse Spoorwegen) API.
//
// Why a proxy?
//   - The NS API blocks browser CORS, so the frontend can't call it directly.
//   - The subscription key must stay secret (server-side only).
// This server injects `Ocp-Apim-Subscription-Key` on every upstream request,
// normalizes the (defensively-accessed) NS JSON into clean DTOs for the client,
// and keeps the last good response so a transient NS hiccup never blanks the UI.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import dotenv from 'dotenv';
import { demoDepartures, demoArrivals, demoVehicles } from './demo.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// .env lives at the repo root (one level up from /server).
dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

const NS_KEY = process.env.NS_KEY;
const PORT = process.env.PORT || 3001;

// Demo mode: serve generated, animated data instead of calling NS. Enabled
// explicitly via DEMO=1/true, or automatically when no NS_KEY is configured so
// the dashboard is never blank just because a key isn't set up yet.
const DEMO = /^(1|true|yes)$/i.test(process.env.DEMO || '') || !NS_KEY;
const NS_BASE = 'https://gateway.apiportal.ns.nl';
const STATION = 'UT'; // Utrecht Centraal

// Bounding box around Utrecht for the live map (lat 52.0–52.2 N, lng 5.0–5.2 E).
const BBOX = { minLat: 52.0, maxLat: 52.2, minLng: 5.0, maxLng: 5.2 };

if (DEMO) {
  console.log(
    '\n[DEMO MODE] Serving generated demo data (no NS calls).\n' +
      '            Set a valid NS_KEY and DEMO=false in .env for live data.\n'
  );
} else if (!NS_KEY) {
  console.warn(
    '\n[WARN] NS_KEY is not set. Copy .env.example to .env and add your key.\n' +
      '       Requests to the NS API will fail with 401 until you do.\n'
  );
}

const app = express();

// ---------------------------------------------------------------------------
// Upstream fetch helper — injects the secret key on EVERY request.
// ---------------------------------------------------------------------------
async function nsFetch(pathAndQuery) {
  if (!NS_KEY) {
    const err = new Error('NS_KEY is not configured on the server.');
    err.status = 503;
    throw err;
  }
  const url = `${NS_BASE}${pathAndQuery}`;
  const res = await fetch(url, {
    headers: {
      'Ocp-Apim-Subscription-Key': NS_KEY,
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(
      `NS API ${res.status} ${res.statusText} for ${pathAndQuery}: ${body.slice(0, 300)}`
    );
    err.status = res.status;
    throw err;
  }
  return res.json();
}

// Log the raw shape of a payload exactly once per key (NS versions these and
// field names differ — this makes drift easy to spot in the logs).
const loggedShapes = new Set();
function logShapeOnce(key, sample) {
  if (loggedShapes.has(key) || sample == null) return;
  loggedShapes.add(key);
  try {
    const keys = Array.isArray(sample) ? Object.keys(sample[0] || {}) : Object.keys(sample);
    console.log(`[shape] ${key} ->`, JSON.stringify(keys));
  } catch {
    /* ignore logging errors */
  }
}

// ---------------------------------------------------------------------------
// Defensive normalizers. NS occasionally renames/omits fields, so every access
// is optional-chained with sensible fallbacks.
// ---------------------------------------------------------------------------
// NS returns offsets like "+0200"; normalize to ISO "+02:00" so every browser's
// Date parser accepts it (the 3D scene depends on parsing these reliably).
function isoFix(s) {
  return typeof s === 'string' ? s.replace(/([+-]\d{2})(\d{2})$/, '$1:$2') : s;
}

function minutesBetween(planned, actual) {
  if (!planned || !actual) return 0;
  const p = Date.parse(planned);
  const a = Date.parse(actual);
  if (Number.isNaN(p) || Number.isNaN(a)) return 0;
  return Math.round((a - p) / 60000);
}

function normalizeStop(item, kind) {
  const product = item?.product || {};
  const planned = item?.plannedDateTime ?? null;
  const actual = item?.actualDateTime ?? planned;
  return {
    name: item?.name ?? product?.number ?? '',
    number: product?.number ?? item?.name ?? '',
    category: item?.trainCategory ?? product?.shortCategoryName ?? product?.categoryCode ?? '',
    operator: product?.operatorName ?? '',
    // departures carry `direction` (destination); arrivals carry `origin`.
    place: kind === 'arrivals' ? (item?.origin ?? item?.direction ?? '') : (item?.direction ?? ''),
    plannedDateTime: isoFix(planned),
    actualDateTime: isoFix(actual),
    delayMinutes: minutesBetween(planned, actual),
    plannedTrack: item?.plannedTrack ?? null,
    actualTrack: item?.actualTrack ?? item?.plannedTrack ?? null,
    status: item?.departureStatus ?? item?.arrivalStatus ?? null,
    cancelled: Boolean(item?.cancelled),
    messages: Array.isArray(item?.messages)
      ? item.messages.map((m) => m?.message).filter(Boolean)
      : [],
  };
}

function normalizeVehicle(v) {
  const lat = Number(v?.lat);
  const lng = Number(v?.lng);
  const speed = Number(v?.snelheid);
  return {
    number: v?.treinNummer ?? v?.ritId ?? null,
    ritId: v?.ritId ?? null,
    type: v?.type ?? '',
    lat,
    lng,
    speed: Number.isFinite(speed) ? Math.round(speed) : 0,
    heading: Number.isFinite(Number(v?.richting)) ? Number(v.richting) : null,
  };
}

// ---------------------------------------------------------------------------
// Last-good cache: if NS fails, serve the previous good payload with stale:true
// rather than an empty/error response, so the dashboard never goes blank.
// ---------------------------------------------------------------------------
const lastGood = new Map();

function serveWithFallback(cacheKey, res, payload, error) {
  if (payload) {
    lastGood.set(cacheKey, payload);
    return res.json({ ...payload, lastUpdated: new Date().toISOString(), stale: false });
  }
  const cached = lastGood.get(cacheKey);
  if (cached) {
    return res.json({
      ...cached,
      stale: true,
      error: error?.message || 'Upstream error; serving last good data.',
    });
  }
  return res.status(error?.status || 502).json({
    error: error?.message || 'Failed to reach the NS API.',
  });
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, hasKey: Boolean(NS_KEY), demo: DEMO, station: STATION });
});

app.get('/api/departures', async (_req, res) => {
  try {
    let raw;
    if (DEMO) {
      raw = demoDepartures();
    } else {
      const data = await nsFetch(`/reisinformatie-api/api/v2/departures?station=${STATION}`);
      raw = data?.payload?.departures ?? data?.departures ?? [];
    }
    logShapeOnce('departures', raw);
    serveWithFallback('departures', res, {
      departures: raw.map((d) => normalizeStop(d, 'departures')),
      demo: DEMO,
    });
  } catch (error) {
    console.error('[departures]', error.message);
    serveWithFallback('departures', res, null, error);
  }
});

app.get('/api/arrivals', async (_req, res) => {
  try {
    let raw;
    if (DEMO) {
      raw = demoArrivals();
    } else {
      const data = await nsFetch(`/reisinformatie-api/api/v2/arrivals?station=${STATION}`);
      raw = data?.payload?.arrivals ?? data?.arrivals ?? [];
    }
    logShapeOnce('arrivals', raw);
    serveWithFallback('arrivals', res, {
      arrivals: raw.map((a) => normalizeStop(a, 'arrivals')),
      demo: DEMO,
    });
  } catch (error) {
    console.error('[arrivals]', error.message);
    serveWithFallback('arrivals', res, null, error);
  }
});

app.get('/api/vehicles', async (_req, res) => {
  try {
    let raw;
    if (DEMO) {
      raw = demoVehicles();
    } else {
      const data = await nsFetch('/virtual-train-api/api/vehicle');
      raw = data?.payload?.treinen ?? data?.treinen ?? data?.payload ?? [];
    }
    logShapeOnce('vehicles', raw);
    const trains = (Array.isArray(raw) ? raw : [])
      .map(normalizeVehicle)
      .filter(
        (t) =>
          Number.isFinite(t.lat) &&
          Number.isFinite(t.lng) &&
          t.lat >= BBOX.minLat &&
          t.lat <= BBOX.maxLat &&
          t.lng >= BBOX.minLng &&
          t.lng <= BBOX.maxLng
      );
    serveWithFallback('vehicles', res, { trains, bbox: BBOX, demo: DEMO });
  } catch (error) {
    console.error('[vehicles]', error.message);
    serveWithFallback('vehicles', res, null, error);
  }
});

// Optionally serve the built client in production (npm run build && npm start).
const clientDist = path.resolve(__dirname, '..', 'client', 'dist');
app.use(express.static(clientDist));
app.get('*', (_req, res, next) => {
  res.sendFile(path.join(clientDist, 'index.html'), (err) => {
    if (err) next();
  });
});

const server = app.listen(PORT, () => {
  console.log(
    `NS proxy listening on http://localhost:${PORT}  (station=${STATION}${DEMO ? ', DEMO' : ''})`
  );
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(
      `\n[ERROR] Port ${PORT} is already in use — an old server is probably still running.\n` +
        `        Stop it, or set a different PORT in .env, then restart.\n` +
        `        Windows:  netstat -ano | findstr :${PORT}    then    taskkill /PID <pid> /F\n`
    );
  } else {
    console.error('[ERROR] Server failed to start:', err.message);
  }
  process.exit(1);
});
