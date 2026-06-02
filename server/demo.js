// Demo data generator — used when DEMO is enabled or no NS_KEY is set, so the
// dashboard can be explored without a live NS subscription.
//
// It returns RAW NS-shaped objects (same field names as the real API), so the
// normalizers in index.js process this data on the exact same code path as live
// data. The only thing that changes is the source.

const DESTINATIONS = [
  'Amsterdam Centraal',
  'Rotterdam Centraal',
  'Den Haag Centraal',
  'Eindhoven Centraal',
  'Schiphol Airport',
  'Arnhem Centraal',
  'Nijmegen',
  "'s-Hertogenbosch",
  'Amersfoort Centraal',
  'Zwolle',
  'Groningen',
  'Maastricht',
  'Leiden Centraal',
  'Gouda',
  'Breda',
  'Tilburg',
  'Deventer',
  'Almere Centrum',
];

const TYPES = [
  { cat: 'IC', long: 'Intercity', op: 'NS' },
  { cat: 'SPR', long: 'Sprinter', op: 'NS' },
  { cat: 'IC', long: 'Intercity', op: 'NS' },
  { cat: 'ICD', long: 'Intercity Direct', op: 'NS' },
  { cat: 'SPR', long: 'Sprinter', op: 'NS' },
  { cat: 'ICE', long: 'ICE International', op: 'NS International' },
  { cat: 'IC', long: 'Intercity', op: 'NS' },
];

const TRACKS = ['5a', '7', '8', '11', '12', '14', '15', '18', '19', '20', '21'];

// Deterministic pseudo-random in [0,100) from an integer seed — keeps each
// schedule slot's details stable across polls (no visual reshuffle) while still
// looking varied.
function hash(n) {
  let x = (n * 2654435761) % 2147483647;
  if (x < 0) x += 2147483647;
  return x % 100;
}

// The schedule is anchored to a fixed start time, so trains genuinely roll off
// the board as real time passes and new ones appear — it looks live.
const START = Date.now();

function buildSchedule(kind) {
  const slots = [];
  let t = START - 4 * 60_000; // start a few minutes in the past
  for (let i = 0; i < 400; i++) {
    const spacing = [2, 3, 2, 4, 3][i % 5]; // 2–4 min between services
    t += spacing * 60_000;
    const r = hash(kind === 'arrivals' ? i + 500 : i);
    const place = DESTINATIONS[(i * 7 + (kind === 'arrivals' ? 3 : 0)) % DESTINATIONS.length];
    const type = TYPES[i % TYPES.length];
    const cancelled = r < 6;
    const delayMin = cancelled ? 0 : r < 26 ? (r % 8) + 1 : 0;
    slots.push({
      plannedMs: t,
      number: String(1400 + i * 2 + (kind === 'arrivals' ? 1 : 0)),
      place,
      type,
      track: TRACKS[(i * 3) % TRACKS.length],
      delayMin,
      cancelled,
    });
  }
  return slots;
}

const SCHEDULES = {
  departures: buildSchedule('departures'),
  arrivals: buildSchedule('arrivals'),
};

function slotToRaw(slot, kind, now) {
  const plannedISO = new Date(slot.plannedMs).toISOString();
  const actualISO = new Date(slot.plannedMs + slot.delayMin * 60_000).toISOString();
  const ms = slot.plannedMs - now;
  let status;
  if (ms <= 0) status = 'DEPARTED';
  else if (ms <= 90_000) status = 'ON_STATION';
  else status = 'INCOMING';

  const raw = {
    name: `${slot.type.cat} ${slot.number}`,
    plannedDateTime: plannedISO,
    actualDateTime: actualISO,
    plannedTrack: slot.track,
    actualTrack: slot.delayMin > 6 ? TRACKS[(Number(slot.number) + 1) % TRACKS.length] : slot.track,
    trainCategory: slot.type.cat,
    cancelled: slot.cancelled,
    product: {
      number: slot.number,
      operatorName: slot.type.op,
      shortCategoryName: slot.type.cat,
      longCategoryName: slot.type.long,
    },
    messages: slot.cancelled ? [{ message: 'Trein rijdt niet', style: 'WARNING' }] : [],
  };
  if (kind === 'arrivals') {
    raw.origin = slot.place;
    raw.arrivalStatus = status;
  } else {
    raw.direction = slot.place;
    raw.departureStatus = status;
  }
  return raw;
}

// Return the next ~14 services that haven't yet left the board.
function demoStops(kind) {
  const now = Date.now();
  return SCHEDULES[kind]
    .filter((s) => s.plannedMs > now - 60_000)
    .slice(0, 14)
    .map((s) => slotToRaw(s, kind, now));
}

export const demoDepartures = () => demoStops('departures');
export const demoArrivals = () => demoStops('arrivals');

// ---------------------------------------------------------------------------
// Live-positions simulation. Trains actually move between polls.
// ---------------------------------------------------------------------------
const CENTER = { lat: 52.089, lng: 5.11 };
// Keep simulated trains comfortably inside the server's bbox (52.0–52.2 / 5.0–5.2)
// so they always pass the filter.
const INNER = { minLat: 52.02, maxLat: 52.17, minLng: 5.02, maxLng: 5.19 };

function rand(min, max) {
  return min + Math.random() * (max - min);
}

function bearingTo(from, to) {
  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;
  const dLng = toRad(to.lng - from.lng);
  const y = Math.sin(dLng) * Math.cos(toRad(to.lat));
  const x =
    Math.cos(toRad(from.lat)) * Math.sin(toRad(to.lat)) -
    Math.sin(toRad(from.lat)) * Math.cos(toRad(to.lat)) * Math.cos(dLng);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

const MOVING_TYPES = ['IC', 'SPR', 'ICD', 'ICE', 'IC', 'SPR'];

const vehicles = [];
// Moving trains, scattered around Utrecht, each on a heading at line speed.
for (let i = 0; i < 7; i++) {
  vehicles.push({
    treinNummer: 2200 + i * 3,
    type: MOVING_TYPES[i % MOVING_TYPES.length],
    lat: rand(INNER.minLat + 0.02, INNER.maxLat - 0.02),
    lng: rand(INNER.minLng + 0.02, INNER.maxLng - 0.02),
    heading: rand(0, 360),
    speed: rand(45, 135),
    moving: true,
  });
}
// Stationary trains parked at the station, fanned out so markers don't overlap.
for (let i = 0; i < 5; i++) {
  vehicles.push({
    treinNummer: 3300 + i * 2,
    type: ['SPR', 'IC', 'SPR', 'ICD', 'IC'][i],
    lat: CENTER.lat + (i - 2) * 0.0016,
    lng: CENTER.lng + (i - 2) * 0.0011,
    heading: 90,
    speed: 0,
    moving: false,
  });
}

let lastTick = Date.now();

export function demoVehicles() {
  const now = Date.now();
  const dt = Math.min((now - lastTick) / 1000, 30); // seconds (capped)
  lastTick = now;

  for (const v of vehicles) {
    if (!v.moving || v.speed <= 0) continue;

    // Advance position along the current heading.
    const distKm = (v.speed * dt) / 3600;
    const hr = (v.heading * Math.PI) / 180;
    v.lat += (distKm / 111) * Math.cos(hr);
    v.lng += (distKm / (111 * Math.cos((v.lat * Math.PI) / 180))) * Math.sin(hr);

    // If a train wanders to the edge of the bbox, herd it back toward Utrecht.
    if (
      v.lat < INNER.minLat ||
      v.lat > INNER.maxLat ||
      v.lng < INNER.minLng ||
      v.lng > INNER.maxLng
    ) {
      v.heading = (bearingTo(v, CENTER) + rand(-20, 20) + 360) % 360;
      v.lat = Math.min(Math.max(v.lat, INNER.minLat), INNER.maxLat);
      v.lng = Math.min(Math.max(v.lng, INNER.minLng), INNER.maxLng);
    } else if (Math.random() < 0.15) {
      // Occasional gentle course/speed change so motion looks organic.
      v.heading = (v.heading + rand(-12, 12) + 360) % 360;
      v.speed = Math.min(Math.max(v.speed + rand(-8, 8), 40), 140);
    }
  }

  // Emit raw NS-vehicle-shaped objects.
  return vehicles.map((v) => ({
    treinNummer: v.treinNummer,
    ritId: String(v.treinNummer),
    type: v.type,
    lat: Number(v.lat.toFixed(5)),
    lng: Number(v.lng.toFixed(5)),
    snelheid: Math.round(v.speed),
    richting: Math.round(v.heading),
  }));
}
