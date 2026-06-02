# Utrecht Centraal — Live Train Dashboard 🚆

A single-page dashboard for **Utrecht Centraal** (NS station code `UT`) showing,
in real time:

1. **Live departures & arrivals** boards — time, destination/origin, platform,
   train type, delays, cancellations, and status.
2. **A real-time 3D model of the station** — the actual 16-track / 8-platform
   layout, with trains (modeled per NS type) arriving, dwelling, and departing,
   each carrying a floating destination card.

Built with **React + Vite** on the frontend and a tiny **Express** proxy on the
backend that keeps your NS API key secret and sidesteps browser CORS.

```
┌─────────────────────────────┐      ┌──────────────────┐      ┌──────────────┐
│  React + Vite (client)      │ ───► │  Express proxy   │ ───► │   NS API     │
│  boards + react-three-fiber │ /api │  injects NS_KEY  │      │   gateway    │
│  3D station                 │      │  normalizes data │      │              │
└─────────────────────────────┘      └──────────────────┘      └──────────────┘
```

---

## ⚡ Quick start (no API key needed)

The app ships with a **demo mode** that generates realistic, animated data, so
you can run the whole thing without signing up for anything:

```bash
git clone https://github.com/<your-user>/utrecht-train-dashboard.git
cd utrecht-train-dashboard

cp .env.example .env       # Windows PowerShell: copy .env.example .env
npm run install:all        # installs root + server + client deps
npm run dev                # runs the Express proxy + Vite dev server together
```

Then open **http://localhost:5173**. With no `NS_KEY` set, it automatically runs
in demo mode (look for the yellow **DEMO** badge in the header).

> Requires **Node.js 18+** (built and tested on Node 22).

To use **live NS data** instead, add a key (see below) and set `DEMO=false`.

---

## 🔑 Using live NS data

1. Sign up at **https://apiportal.ns.nl/**.
2. Subscribe to the **Ns-App** product (covers both the *Reisinformatie API*
   for departures/arrivals and the *Virtual Train API* for positions).
3. Open your profile and copy your **Primary key** (~32 characters).
4. Put it in `.env` and turn demo mode off:
   ```
   NS_KEY=your_primary_key_here
   DEMO=false
   ```
5. Restart `npm run dev`. The DEMO badge disappears and the boards + 3D station
   fill with real trains. Check `http://localhost:3001/api/health` — it should
   report `"hasKey": true`.

> The NS API **blocks browser CORS** and the key **must stay secret**, which is
> why the frontend never calls NS directly — it goes through the local proxy,
> which injects the `Ocp-Apim-Subscription-Key` header server-side.

---

## ✨ Features

### Departures & arrivals boards
- Planned time, plus **actual time + delay in red** when delayed.
- Destination (departures) / origin (arrivals), platform (`actualTrack`,
  highlighted when it differs from `plannedTrack`), train type, and a status
  badge (`departureStatus`, e.g. *on station*).
- **Cancellations** struck through and badged in red.

### 3D station (`react-three-fiber`)
- The **real Utrecht Centraal layout**: 8 island platforms, **16 tracks** with
  the station's actual (gapped) spoor numbers — `1,2,3,4,5,7,8,9,11,12,14,15,
  18,19,20,21` — and the 4 terminal *kopsporen* (tracks 1/2 & 20/21) with buffer
  stops where trains reverse out.
- A multi-span **barrel-vault train-shed roof** on support columns.
- Trains **modeled per NS type** — IC, Sprinter, Intercity Direct, and ICE each
  have distinct livery, length, and nose shape.
- Trains **arrive → dwell at the platform → depart**, driven by the live feed,
  each showing a floating card with destination, time, delay, type and spoor.
- **Drag to orbit, scroll to zoom.**

### Live updates & resilience
- Departures + arrivals poll every **30 s**; the data layer **keeps the last
  good values on screen** while fetching and on error — it never blanks out.
- A header shows a **"last updated" clock** (Europe/Amsterdam) and a pulse
  indicator while refreshing.
- If the NS API hiccups, the proxy serves the **last good response** with a
  `stale` flag instead of an error.

---

## How it works

### Proxy endpoints (`server/index.js`)

| Route             | Source                                                       |
| ----------------- | ------------------------------------------------------------ |
| `/api/departures` | NS `/reisinformatie-api/api/v2/departures?station=UT`        |
| `/api/arrivals`   | NS `/reisinformatie-api/api/v2/arrivals?station=UT`          |
| `/api/vehicles`   | NS `/virtual-train-api/api/vehicle` (filtered to a bbox)     |
| `/api/health`     | local health check (`{ ok, hasKey, demo }`)                  |

In demo mode the same routes serve generated data via `server/demo.js`, run
through the **same normalizers** so the frontend code path is identical.

The proxy **injects `NS_KEY`** on every request, **normalizes** NS JSON into
clean DTOs (accessing every field defensively — NS versions these APIs and field
names drift), logs each endpoint's raw shape **once** so drift is easy to spot,
and keeps a **last-good cache** per endpoint.

### Production build

```bash
npm run build     # builds the client into client/dist
npm start         # Express serves the API *and* the built client on :3001
```

---

## Project layout

```
.
├── package.json          # root: `concurrently` runs server + client
├── .env.example          # NS_KEY / DEMO template (copy to .env — .env is gitignored)
├── server/               # Express proxy
│   ├── index.js          #   routes, NS key injection, normalizers, last-good cache
│   └── demo.js           #   generated demo data (boards + animated positions)
└── client/               # React + Vite frontend
    ├── vite.config.js     # proxies /api → :3001
    └── src/
        ├── App.jsx
        ├── usePolling.js  # polling hook that keeps last good data
        ├── api.js
        ├── format.js
        └── components/
            ├── Board.jsx       # departures / arrivals board
            └── Station3D.jsx   # the 3D station scene
```

---

## Notes on the NS data shapes

Verified against the NS API portal / community implementations, but accessed
defensively in case of version drift:

- **Departures / arrivals:** envelope `payload.departures` / `payload.arrivals`;
  per item: `name`, `product.{number,operatorName}`, `trainCategory`,
  `plannedDateTime`, `actualDateTime`, `plannedTrack`, `actualTrack`,
  `direction` (departures) / `origin` (arrivals), `departureStatus`,
  `cancelled`, `messages[]`.
- **Vehicle positions:** envelope `payload.treinen`; per item: `treinNummer`,
  `ritId`, `type`, `lat`, `lng`, `snelheid` (km/h), `richting` (heading °).

If NS changes a field, check the server logs for the `[shape] …` line and
adjust the normalizers in `server/index.js`.

---

## License

MIT — see [LICENSE](LICENSE).

Train data © NS (Nederlandse Spoorwegen), used via their public API under their
[conditions for use](https://www.ns.nl/en/travel-information/ns-api/conditions-for-use-ns-api.html).
This project is not affiliated with or endorsed by NS.
