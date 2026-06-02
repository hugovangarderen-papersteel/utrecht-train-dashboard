// Thin client for the Express proxy. All NS access goes through /api/*.

async function getJSON(path) {
  const res = await fetch(path, { headers: { Accept: 'application/json' } });
  if (!res.ok) {
    let detail = '';
    try {
      detail = (await res.json())?.error || '';
    } catch {
      /* ignore */
    }
    throw new Error(detail || `Request to ${path} failed (${res.status})`);
  }
  return res.json();
}

export const fetchDepartures = () => getJSON('/api/departures');
export const fetchArrivals = () => getJSON('/api/arrivals');
export const fetchVehicles = () => getJSON('/api/vehicles');
