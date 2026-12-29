import { newRide, addPoint, avgSpeed, duration, distance, bearing, toGPX, MAX_ACCURACY, MOVING_SPEED } from './geo.js';
import { cyclistLayer } from './cyclist.js';

const $ = id => document.getElementById(id);
const STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const DEM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const CITY = [-54.708, -2.443];             // Santarém, Pará
const num = (x, n = 1) => x.toFixed(n).replace('.', ',');

const state = { pos: null, heading: 0, speed: 0 };
let ride = null, mode = 'idle';          // idle | recording | paused | replay | demo
let watch = null, timer = null, wake = null, needBreak = false, lastFix = 0;
let clock = 0, clockFrom = 0;            // tempo gravado, sem pausas (ms)
let cameraMode = 0;
const CAMERAS = [['Seguir', 17.2, 68], ['Alto', 16, 45], ['Livre']];

/* ---------- mapa ---------- */
const map = new maplibregl.Map({
  container: 'map', style: STYLE, center: CITY, zoom: 14, pitch: 65, maxPitch: 80,
  attributionControl: false,
});
// créditos no topo, para não ficarem atrás do painel
map.addControl(new maplibregl.AttributionControl({ compact: true }), 'top-left');
// créditos recolhidos no botão (i)
map.once('load', () => document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'));
let ready = false;
map.on('style.load', () => {
  map.addSource('dem', { type: 'raster-dem', tiles: [DEM], encoding: 'terrarium', tileSize: 256, maxzoom: 14,
    attribution: 'Relevo: Terrain Tiles (AWS Open Data)' });
  map.setTerrain({ source: 'dem', exaggeration: 1.2 });
  map.addSource('dem-shade', { type: 'raster-dem', tiles: [DEM], encoding: 'terrarium', tileSize: 256, maxzoom: 14 });
  map.addLayer({ id: 'relevo', type: 'hillshade', source: 'dem-shade', paint: { 'hillshade-exaggeration': 0.35 } },
    map.getStyle().layers.find(l => l.type === 'symbol')?.id);
  map.setSky({ 'sky-color': '#7ab8ee', 'horizon-color': '#dceafa', 'fog-color': '#dceafa', 'sky-horizon-blend': 0.6 });
  // prédios translúcidos, para não esconderem o trajeto
  if (map.getLayer('building-3d')) map.setPaintProperty('building-3d', 'fill-extrusion-opacity', 0.55);
  map.addSource('track', { type: 'geojson', data: trackData() });
  // o trajeto entra antes dos prédios; depois deles o relevo 3D o esconderia por completo
  const below = map.getLayer('building-3d') ? 'building-3d' : undefined;
  map.addLayer({ id: 'track-casing', type: 'line', source: 'track', layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': '#fff', 'line-width': 9 } }, below);
  map.addLayer({ id: 'track', type: 'line', source: 'track', layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': '#ff5a1f', 'line-width': 5 } }, below);
  map.addLayer(cyclistLayer(maplibregl, state));
  ready = true;
});
map.on('error', e => { if (!ready) status('Sem acesso ao mapa. Verifique a internet.'); console.warn(e.error?.message || e); });
map.on('dragstart', () => setCamera(2));
// o relevo chega depois da câmera: quando carregar, reposiciona na altura do terreno
map.on('idle', () => {
  if (!state.pos || !map.getTerrain()) return;
  const ground = map.queryTerrainElevation(state.pos);
  if (ground != null && Math.abs(ground - map.getCenterElevation()) > 2) follow(0);
});

function trackData() {
  const lines = [];
  for (const p of ride?.points ?? []) {
    if (p.b || !lines.length) lines.push([]);
    lines.at(-1).push([p.lon, p.lat]);
  }
  return { type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: lines.filter(l => l.length > 1) } };
}
const drawTrack = () => ready && map.getSource('track').setData(trackData());

function setCamera(i) {
  cameraMode = i;
  $('camera').textContent = CAMERAS[i][0];
}
function follow(ms = 900) {
  const [, zoom, pitch] = CAMERAS[cameraMode];
  if (!zoom || !state.pos) return;
  const view = { center: state.pos, zoom, pitch, bearing: state.heading,
    padding: { bottom: innerHeight > 520 ? 240 : 0, top: 0, left: 0, right: 0 } };
  // só o jumpTo ajusta a altura da câmera ao relevo quando não há animação
  if (ms) map.easeTo({ ...view, duration: ms, easing: t => t });
  else map.jumpTo(view);
}
// ao girar o celular, recentraliza o ciclista
map.on('resize', () => follow(0));
$('camera').onclick = () => { setCamera((cameraMode + 1) % CAMERAS.length); follow(600); };

/* ---------- posição ---------- */
const status = text => $('status').textContent = text;

function moveTo(p, speed) {
  const prev = state.pos && { lon: state.pos[0], lat: state.pos[1] };
  if (prev && distance(prev, p) > 3) state.heading = bearing(prev, p);
  if (!prev || distance(prev, p) > 3 || speed > MOVING_SPEED) state.pos = [p.lon, p.lat];
  state.speed = speed;
  follow();
  map.triggerRepaint();
}

// só vale depois que o relevo carregou; antes disso o mapa responde 0
const groundEle = p => ready && map.getTerrain() && map.isSourceLoaded('dem') ? map.queryTerrainElevation([p.lon, p.lat]) : null;

function onFix({ coords: c, timestamp }) {
  if (mode === 'demo' || mode === 'replay') return;
  lastFix = Date.now();
  const good = c.accuracy <= MAX_ACCURACY;
  status(good ? `GPS ok · ±${Math.round(c.accuracy)} m` : `GPS fraco · ±${Math.round(c.accuracy)} m`);
  if (!good && state.pos) return;
  const dem = groundEle({ lat: c.latitude, lon: c.longitude });
  // altitude do relevo é mais estável que a do GPS
  // sem relevo fica sem altitude: misturar as duas fontes criaria subidas falsas
  const ele = dem != null ? dem / 1.2 : null;
  const p = { lat: c.latitude, lon: c.longitude, t: timestamp, acc: c.accuracy, ele };
  let speed = c.speed ?? 0;
  if (mode === 'recording' && addPoint(ride, p, needBreak)) {
    needBreak = false;
    if (c.speed == null) speed = ride.points.at(-1).s;
    drawTrack();
    save();
  }
  moveTo(p, speed < MOVING_SPEED ? 0 : speed);
  $('ele').textContent = ele != null ? Math.round(ele) + ' m' : '–';
  render();
}
function startGPS() {
  if (watch != null) return;
  if (!navigator.geolocation) return status('Este navegador não tem GPS.');
  watch = navigator.geolocation.watchPosition(onFix, e => {
    status(e.code === 1 ? 'Permita o acesso à localização.' : 'Sem sinal de GPS.');
    if (e.code === 1) { navigator.geolocation.clearWatch(watch); watch = null; }
  }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
}

/* ---------- gravação ---------- */
const elapsed = () => (clock + (mode === 'recording' ? Date.now() - clockFrom : 0)) / 1000;

function render() {
  const r = ride;
  $('v').textContent = num(state.speed * 3.6);
  $('d').textContent = num((r?.distance ?? 0) / 1000, 2) + ' km';
  $('t').textContent = duration(mode === 'demo' || mode === 'replay' ? r.moving : elapsed());
  $('avg').textContent = num(r ? avgSpeed(r) * 3.6 : 0);
  $('max').textContent = num((r?.maxSpeed ?? 0) * 3.6);
  $('gain').textContent = Math.round(r?.gain ?? 0) + ' m';
}

async function keepAwake() {
  try { wake = await navigator.wakeLock?.request('screen'); } catch { /* bateria fraca ou não suportado */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && mode === 'recording') keepAwake();
});

function setMode(m) {
  mode = m;
  $('main').textContent = { idle: 'Iniciar', recording: 'Pausar', paused: 'Continuar', demo: 'Parar', replay: 'Parar' }[m];
  $('stop').hidden = !(m === 'recording' || m === 'paused');
  $('demo').hidden = m !== 'idle';
  clearInterval(timer);
  if (m === 'recording') timer = setInterval(() => {
    if (Date.now() - lastFix > 5000) state.speed = 0;
    render();
  }, 1000);
}

function record() {
  clockFrom = Date.now();
  needBreak = true;
  setMode('recording');
  startGPS();
  keepAwake();
}
function pause() {
  clock += Date.now() - clockFrom;
  setMode('paused');
  wake?.release().catch(() => {});
  save();
}
$('main').onclick = () => {
  if (mode === 'idle') { ride = newRide(Date.now()); clock = 0; drawTrack(); setCamera(0); record(); }
  else if (mode === 'recording') pause();
  else if (mode === 'paused') record();
  else stopPlayback();
  render();
};
$('stop').onclick = () => {
  if (mode === 'recording') pause();
  if (ride.points.length > 1) {
    const all = rides().filter(r => r.id !== ride.id);
    all.unshift({ ...ride, time: clock / 1000 });
    if (!store('pedal3d.rides', all)) return status('Memória cheia: exporte e apague pedais antigos.');
    status('Pedal salvo.');
  } else status('Pedal sem trajeto: não foi salvo.');
  localStorage.removeItem('pedal3d.current');
  setMode('idle');
};

/* ---------- armazenamento ---------- */
function store(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}
function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
const rides = () => load('pedal3d.rides', []);
const save = () => store('pedal3d.current', { ride, clock: elapsed() * 1000 });

/* ---------- replay e demonstração ---------- */
let playTimer = null;
function play(points, kind, speedUp) {
  clearInterval(playTimer);
  ride = newRide(points[0].t);
  state.pos = null;
  setCamera(0);
  setMode(kind);
  drawTrack();
  let i = 0, simTime = points[0].t;
  const step = () => {
    simTime += 500 * speedUp;
    let p;
    while (i < points.length && points[i].t <= simTime) {
      p = points[i++];
      addPoint(ride, { ...p, acc: 5 }, p.b);
    }
    if (p) {
      moveTo(p, p.s ?? ride.points.at(-1)?.s ?? 0);
      $('ele').textContent = p.ele != null ? Math.round(p.ele) + ' m' : '–';
      drawTrack();
      render();
    }
    if (i >= points.length) { clearInterval(playTimer); state.speed = 0; render(); status('Fim do trajeto.'); }
  };
  step();
  playTimer = setInterval(step, 500);
}
function stopPlayback() {
  clearInterval(playTimer);
  ride = null;
  clock = 0;
  state.speed = 0;
  drawTrack();
  setMode('idle');
  status(Date.now() - lastFix < 30000 ? 'GPS ok' : watch == null ? 'Pronto.' : 'Procurando GPS…');
}

$('demo').onclick = () => {
  const c = state.pos ?? CITY;
  const t0 = Date.now(), pts = [];
  let prev = null;
  for (let i = 0; i <= 600; i++) {
    const a = i / 600 * Math.PI * 2, r = 650 + 140 * Math.sin(a * 5);
    const lat = c[1] + r * Math.sin(a) / 111320, lon = c[0] + r * Math.cos(a) / (111320 * Math.cos(c[1] * Math.PI / 180));
    const s = 6 + 2 * Math.sin(a * 3);
    const p = { lat, lon, s, ele: 20 + 25 * Math.sin(a * 2) ** 2 };
    p.t = prev ? prev.t + distance(prev, p) / s * 1000 : t0;
    pts.push(prev = p);
  }
  status('Demonstração (trajeto simulado)');
  play(pts, 'demo', 2);
};

/* ---------- histórico ---------- */
function download(r) {
  const name = `pedal-${new Date(r.start).toISOString().slice(0, 10)}.gpx`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([toGPX(r)], { type: 'application/gpx+xml' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function button(text, onClick) {
  const b = document.createElement('button');
  b.textContent = text;
  b.onclick = onClick;
  return b;
}
function showList() {
  const all = rides(), ul = $('rides');
  ul.replaceChildren(...all.map(r => {
    const li = document.createElement('li'), title = document.createElement('b'), info = document.createElement('small');
    title.textContent = new Date(r.start).toLocaleString('pt-BR', { dateStyle: 'medium', timeStyle: 'short' });
    info.textContent = `${num(r.distance / 1000, 2)} km · ${duration(r.time)} · média ${num(avgSpeed(r) * 3.6)} km/h · subida ${Math.round(r.gain)} m`;
    li.append(title, info,
      button('Rever em 3D', () => {
        if (mode !== 'idle') return alert('Finalize o pedal atual antes de rever outro.');
        $('list').close();
        status('Revendo o pedal (10×)');
        play(r.points, 'replay', 10);
      }),
      button('GPX', () => download(r)),
      button('Apagar', () => {
        if (!confirm('Apagar este pedal?')) return;
        store('pedal3d.rides', rides().filter(x => x.id !== r.id));
        showList();
      }));
    return li;
  }));
  if (!all.length) ul.textContent = 'Nenhum pedal salvo ainda.';
}
$('history').onclick = () => { showList(); $('list').showModal(); };
$('close').onclick = () => $('list').close();

$('import').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  const xml = new DOMParser().parseFromString(await file.text(), 'application/xml');
  let r = null;
  for (const seg of xml.getElementsByTagName('trkseg')) {
    let first = true;
    for (const el of seg.getElementsByTagName('trkpt')) {
      const time = Date.parse(el.getElementsByTagName('time')[0]?.textContent);
      const ele = parseFloat(el.getElementsByTagName('ele')[0]?.textContent);
      const p = { lat: +el.getAttribute('lat'), lon: +el.getAttribute('lon'), t: time, ele: Number.isNaN(ele) ? null : ele, acc: 5 };
      if (Number.isNaN(time) || !Number.isFinite(p.lat) || !Number.isFinite(p.lon)) continue;
      r ??= newRide(time);
      if (addPoint(r, p, first)) first = false;
    }
  }
  e.target.value = '';
  if (!r || r.points.length < 2) return alert('GPX sem trajeto com horários.');
  store('pedal3d.rides', [{ ...r, time: r.moving }, ...rides().filter(x => x.id !== r.id)]);
  showList();
};

/* ---------- início ---------- */
const current = load('pedal3d.current', null);
if (current?.ride?.points.length) {
  // o app foi fechado no meio de um pedal
  ride = current.ride;
  clock = current.clock;
  setMode('paused');
  const p = ride.points.at(-1);
  state.pos = [p.lon, p.lat];
  map.once('idle', () => { drawTrack(); follow(0); });
  render();
  status('Pedal recuperado. Toque em Continuar.');
}
startGPS();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
