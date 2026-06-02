import { formatTime } from '../format.js';

// Shared departures/arrivals board. `kind` is 'departures' | 'arrivals' and only
// changes the column label (destination vs origin) and the heading.
export default function Board({ kind, rows, error, stale }) {
  const placeLabel = kind === 'arrivals' ? 'From' : 'To';
  const title = kind === 'arrivals' ? 'Arrivals' : 'Departures';

  return (
    <section className="board" aria-label={title}>
      <header className="board__head">
        <h2>{title}</h2>
        {error && (
          <span className="board__error" title={error}>
            ⚠ {stale ? 'stale data' : 'error'}
          </span>
        )}
      </header>

      <div className="board__rows" role="table">
        <div className="row row--header" role="row">
          <span className="col col--time">Time</span>
          <span className="col col--place">{placeLabel}</span>
          <span className="col col--track">Plat</span>
          <span className="col col--type">Type</span>
          <span className="col col--status">Status</span>
        </div>

        {(!rows || rows.length === 0) && (
          <div className="row row--empty">No {title.toLowerCase()} right now…</div>
        )}

        {rows?.map((r, i) => {
          const delayed = r.delayMinutes > 0;
          const trackChanged =
            r.actualTrack && r.plannedTrack && r.actualTrack !== r.plannedTrack;
          return (
            <div
              key={`${r.number}-${r.plannedDateTime}-${i}`}
              className={`row${r.cancelled ? ' row--cancelled' : ''}`}
              role="row"
            >
              <span className="col col--time">
                <span className="time-planned">{formatTime(r.plannedDateTime)}</span>
                {delayed && !r.cancelled && (
                  <span className="time-actual">{formatTime(r.actualDateTime)}</span>
                )}
                {delayed && !r.cancelled && (
                  <span className="delay">+{r.delayMinutes}</span>
                )}
              </span>

              <span className="col col--place" title={r.place}>
                {r.place || '—'}
              </span>

              <span
                className={`col col--track${trackChanged ? ' track--changed' : ''}`}
                title={trackChanged ? `was ${r.plannedTrack}` : ''}
              >
                {r.actualTrack || '·'}
              </span>

              <span className="col col--type" title={r.operator}>
                {r.category || r.type || '—'}
              </span>

              <span className="col col--status">
                {r.cancelled ? (
                  <span className="badge badge--cancel">CANCELLED</span>
                ) : (
                  r.status && (
                    <span className="badge">{prettyStatus(r.status)}</span>
                  )
                )}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function prettyStatus(s) {
  return String(s).replace(/_/g, ' ').toLowerCase();
}
