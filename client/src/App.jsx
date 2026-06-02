import { usePolling } from './usePolling.js';
import { fetchDepartures, fetchArrivals, fetchVehicles } from './api.js';
import { formatClock } from './format.js';
import Board from './components/Board.jsx';
import Station3D from './components/Station3D.jsx';

const BOARD_INTERVAL = 30_000; // departures + arrivals: every 30s
const MAP_INTERVAL = 7_000; // live positions: every 7s

export default function App() {
  const departures = usePolling(fetchDepartures, BOARD_INTERVAL);
  const arrivals = usePolling(fetchArrivals, BOARD_INTERVAL);
  const vehicles = usePolling(fetchVehicles, MAP_INTERVAL);

  // Most recent update across all three feeds drives the header clock.
  const lastUpdated = [departures, arrivals, vehicles]
    .map((s) => s.lastUpdated)
    .filter(Boolean)
    .sort()
    .at(-1);

  const anyFetching = departures.isFetching || arrivals.isFetching || vehicles.isFetching;
  const anyStale = departures.stale || arrivals.stale || vehicles.stale;
  const isDemo =
    departures.data?.demo || arrivals.data?.demo || vehicles.data?.demo || false;

  return (
    <div className="app">
      <header className="app__header">
        <div className="app__title">
          <h1>Utrecht&nbsp;Centraal</h1>
          <span className="app__subtitle">live departures · arrivals · trains</span>
          {isDemo && (
            <span className="demo-badge" title="Showing simulated data (no NS key required)">
              DEMO
            </span>
          )}
        </div>
        <div className="app__meta">
          <span className={`pulse${anyFetching ? ' pulse--on' : ''}`} aria-hidden="true" />
          <span className="updated">
            {anyStale ? 'last good ' : 'updated '}
            <time>{formatClock(lastUpdated)}</time>
          </span>
        </div>
      </header>

      <main className="app__grid">
        <div className="app__boards">
          <Board
            kind="departures"
            rows={departures.data?.departures}
            error={departures.error}
            stale={departures.stale}
          />
          <Board
            kind="arrivals"
            rows={arrivals.data?.arrivals}
            error={arrivals.error}
            stale={arrivals.stale}
          />
        </div>

        <div className="app__map">
          <div className="map__legend">
            <span className="legend-item"><span className="legend-swatch" style={{ background: '#ffd21e' }} /> IC</span>
            <span className="legend-item"><span className="legend-swatch" style={{ background: '#ffd21e', boxShadow: 'inset 0 -3px 0 #1b4ea0' }} /> SPR</span>
            <span className="legend-item"><span className="legend-swatch" style={{ background: '#ffd21e', boxShadow: 'inset 0 -3px 0 #d2122e' }} /> ICD</span>
            <span className="legend-item"><span className="legend-swatch" style={{ background: '#f3f5f8', boxShadow: 'inset 0 -3px 0 #e2001a' }} /> ICE</span>
            <span className="legend-hint">drag to orbit · scroll to zoom</span>
          </div>
          <Station3D
            departures={departures.data?.departures ?? []}
            arrivals={arrivals.data?.arrivals ?? []}
          />
        </div>
      </main>
    </div>
  );
}
