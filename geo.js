// Cálculos puros de GPS e estatísticas (testáveis no Node).
const R = 6371008.8;
const rad = d => d * Math.PI / 180;

export function distance(a, b) {
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function bearing(a, b) {
  const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

export const MAX_ACCURACY = 35;   // m
export const MAX_SPEED = 35;      // m/s (126 km/h): acima disso é salto do GPS
export const MOVING_SPEED = 0.8;  // m/s
const ELE_STEP = 3;               // m: ignora ruído de altitude

export function newRide(now) {
  return { id: now, start: now, points: [], distance: 0, moving: 0, maxSpeed: 0, gain: 0, eleRef: null };
}

/**
 * Acrescenta um ponto {lat, lon, t, acc, ele} ao pedal. Devolve true se foi aceito.
 * `breakSegment` marca o primeiro ponto depois de uma pausa (não soma o trecho).
 */
export function addPoint(ride, p, breakSegment = false) {
  if (p.acc > MAX_ACCURACY) return false;
  const last = ride.points.at(-1);
  const q = { lat: p.lat, lon: p.lon, t: p.t, ele: p.ele ?? null, s: 0, b: breakSegment || !last };
  if (last && !q.b) {
    const d = distance(last, q), dt = (q.t - last.t) / 1000;
    if (dt <= 0) return false;
    // parado: o GPS "treme" alguns metros
    if (d < Math.max(3, Math.min(p.acc || 0, 15) * 0.5)) return false;
    const v = d / dt;
    if (v > MAX_SPEED) return false;
    q.s = v;
    ride.distance += d;
    if (v >= MOVING_SPEED) {
      ride.moving += dt;
      // média com o trecho anterior para não registrar picos
      ride.maxSpeed = Math.max(ride.maxSpeed, last.s ? (v + last.s) / 2 : v);
    }
  }
  if (q.ele != null) {
    if (ride.eleRef == null || q.b) ride.eleRef = q.ele;
    else if (q.ele - ride.eleRef >= ELE_STEP) { ride.gain += q.ele - ride.eleRef; ride.eleRef = q.ele; }
    else if (ride.eleRef - q.ele >= ELE_STEP) ride.eleRef = q.ele;
  }
  ride.points.push(q);
  return true;
}

export const avgSpeed = r => r.moving > 0 ? r.distance / r.moving : 0;

export function duration(sec) {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : String(m).padStart(2, '0')) + ':' + String(s).padStart(2, '0');
}

export function toGPX(ride) {
  let out = '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Pedal3D" xmlns="http://www.topografix.com/GPX/1/1">\n<trk><name>Pedal ' +
    new Date(ride.start).toISOString() + '</name>\n<trkseg>\n';
  ride.points.forEach((p, i) => {
    if (p.b && i) out += '</trkseg>\n<trkseg>\n';
    out += `<trkpt lat="${p.lat.toFixed(7)}" lon="${p.lon.toFixed(7)}">` +
      (p.ele != null ? `<ele>${p.ele.toFixed(1)}</ele>` : '') +
      `<time>${new Date(p.t).toISOString()}</time></trkpt>\n`;
  });
  return out + '</trkseg>\n</trk>\n</gpx>\n';
}
