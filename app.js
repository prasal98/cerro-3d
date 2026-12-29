const $ = s => document.querySelector(s);
const DEM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const demSource = new mlcontour.DemSource({ url: DEM, encoding: 'terrarium', maxzoom: 14, worker: false }); // así las descargas pasan por la copia guardada
demSource.setupMaplibre(maplibregl);

// Capa de pendientes calculada en el teléfono a partir de la elevación.
maplibregl.addProtocol('slope', async ({ url }, abort) => {
  const [z, x, y] = url.split('//')[1].split('/').map(Number);
  const res = await fetch(DEM.replace('{z}', z).replace('{x}', x).replace('{y}', y), { signal: abort.signal });
  if (!res.ok) throw new Error('sin elevación');
  const img = await createImageBitmap(await res.blob());
  const n = img.width, c = new OffscreenCanvas(n, n), g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const src = g.getImageData(0, 0, n, n).data, out = g.createImageData(n, n);
  const h = (i, j) => { const k = (j * n + i) * 4; return src[k] * 256 + src[k + 1] + src[k + 2] / 256 - 32768; };
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 0.5) / 2 ** z)));
  const px = 40075016 * Math.cos(lat) / (2 ** z * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const l = Math.max(i - 1, 0), r = Math.min(i + 1, n - 1), t = Math.max(j - 1, 0), b = Math.min(j + 1, n - 1);
    const s = Math.atan(Math.hypot((h(r, j) - h(l, j)) / ((r - l) * px), (h(i, b) - h(i, t)) / ((b - t) * px))) * 180 / Math.PI;
    const col = s >= 45 ? [120, 30, 160] : s >= 35 ? [215, 40, 40] : s >= 30 ? [240, 130, 30] : s >= 25 ? [245, 210, 50] : null;
    if (col) out.data.set([...col, 170], (j * n + i) * 4);
  }
  g.putImageData(out, 0, 0);
  return { data: await (await c.convertToBlob()).arrayBuffer() };
});

// Nieve vista por satélite (NASA GIBS, MODIS, 500 m). Por defecto, hace dos días.
const isoDay = d => d.toISOString().slice(0, 10);
let snowDate = isoDay(new Date(Date.now() - 2 * 864e5));
const snowTiles = d => `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_NDSI_Snow_Cover/default/${d}/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png`;

const map = new maplibregl.Map({
  container: 'map', center: [-70.40, -33.42], zoom: 11.5, pitch: 60, maxPitch: 75,
  attributionControl: { compact: true },
  style: {
    version: 8,
    glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
    sources: {
      topo: { type: 'raster', tileSize: 256, maxzoom: 17, tiles: ['https://a.tile.opentopomap.org/{z}/{x}/{y}.png'],
        attribution: '© OpenStreetMap, SRTM | OpenTopoMap (CC-BY-SA)' },
      dem: { type: 'raster-dem', tiles: [DEM], tileSize: 256, maxzoom: 14, encoding: 'terrarium', attribution: 'Elevación: Mapzen / AWS' },
      slope: { type: 'raster', tiles: ['slope://{z}/{x}/{y}'], tileSize: 256, maxzoom: 14 },
      snow: { type: 'raster', tiles: [snowTiles(snowDate)], tileSize: 256, maxzoom: 8, attribution: 'Nieve: NASA GIBS' },
      contours: { type: 'vector', maxzoom: 15, tiles: [demSource.contourProtocolUrl({
        thresholds: { 9: [500, 1000], 11: [200, 1000], 12: [100, 500], 14: [50, 200], 15: [20, 100] },
        elevationKey: 'ele', levelKey: 'level', contourLayer: 'c' })] },
      grid: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      'grid-labels': { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      trails: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      marks: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      route: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } }
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#d9ded6' } },
      { id: 'topo', type: 'raster', source: 'topo' },
      { id: 'shade', type: 'hillshade', source: 'dem', paint: { 'hillshade-exaggeration': 0.35 } },
      { id: 'slope', type: 'raster', source: 'slope', layout: { visibility: 'none' } },
      { id: 'snow', type: 'raster', source: 'snow', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.75, 'raster-resampling': 'nearest' } },
      { id: 'contours', type: 'line', source: 'contours', 'source-layer': 'c',
        paint: { 'line-color': '#7a4f2a', 'line-width': ['match', ['get', 'level'], 1, 1.4, 0.5] } },
      { id: 'contour-labels', type: 'symbol', source: 'contours', 'source-layer': 'c', filter: ['>', ['get', 'level'], 0],
        layout: { 'symbol-placement': 'line', 'text-field': ['concat', ['to-string', ['get', 'ele']], ' m'], 'text-size': 11, 'text-font': ['Noto Sans Regular'] },
        paint: { 'text-halo-color': '#fff', 'text-halo-width': 1.5 } },
      { id: 'grid', type: 'line', source: 'grid', paint: { 'line-color': '#08215a', 'line-width': 1, 'line-opacity': 0.55 } },
      { id: 'grid-labels', type: 'symbol', source: 'grid-labels',
        layout: { 'text-field': ['get', 'name'], 'text-size': 11, 'text-font': ['Noto Sans Regular'] },
        paint: { 'text-halo-color': '#fff', 'text-halo-width': 1.5 } },
      { id: 'trails', type: 'line', source: 'trails', paint: { 'line-color': '#000', 'line-width': 3, 'line-dasharray': [2, 1] } },
      { id: 'marks', type: 'line', source: 'marks', paint: { 'line-color': '#e00000', 'line-width': 4, 'line-dasharray': [2, 1] } },
      { id: 'route-edge', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#000', 'line-width': 10 } },
      { id: 'route', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ff0000', 'line-width': 6 } }
    ],
    terrain: { source: 'dem', exaggeration: 1.3 }
  }
});

let msgTimer;
function say(t) { $('#msg').textContent = t; $('#msg').hidden = false; clearTimeout(msgTimer); msgTimer = setTimeout(() => $('#msg').hidden = true, 6000); }
function panel(html) { $('#body').innerHTML = html; $('#panel').hidden = false; }
$('#close').onclick = () => $('#panel').hidden = true;

/* Brújula: la aguja sigue el sensor del teléfono; sin sensor, sigue el giro del mapa. */
let sensor = false;
const NAMES = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
function showHeading(h) {
  $('#needle').setAttribute('transform', `rotate(${-h})`);
  h = (Math.round(h) + 360) % 360;
  $('#heading').textContent = `${NAMES[Math.round(h / 45) % 8]} ${h}°`;
}
map.on('rotate', () => { if (!sensor) showHeading(map.getBearing()); });
function onOrient(e) {
  let h = e.webkitCompassHeading; // iPhone
  if (h == null) { if (!e.absolute || e.alpha == null) return; h = 360 - e.alpha; }
  sensor = true;
  showHeading(h + (screen.orientation?.angle || 0));
}
$('#compass').onclick = async () => {
  map.easeTo({ bearing: 0 });
  if (window.DeviceOrientationEvent?.requestPermission && await DeviceOrientationEvent.requestPermission() !== 'granted')
    return say('No se dio permiso para la brújula.');
  addEventListener('ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation', onOrient);
};

/* Buscador (solo al enviar, para respetar las reglas de uso de Nominatim) */
$('#search').onsubmit = async e => {
  e.preventDefault();
  const q = $('#q').value.trim(), ul = $('#results');
  if (!q) return;
  try {
    const res = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=6&countrycodes=cl,ar&q=' + encodeURIComponent(q));
    if (!res.ok) throw 0;
    const list = await res.json();
    ul.replaceChildren(...list.map(r => {
      const li = document.createElement('li');
      li.textContent = r.display_name;
      li.onclick = () => { ul.hidden = true; fillPlan(r.display_name.split(',')[0], null, +r.lat, +r.lon); map.flyTo({ center: [+r.lon, +r.lat], zoom: 13, pitch: 65 }); };
      return li;
    }));
    ul.hidden = !list.length;
    if (!list.length) say('No encontré ese cerro.');
  } catch { say('No se pudo buscar. Revisa la señal.'); }
};

/* GPS y grabación */
// Si se movió el mapa a mano, no se vuelve solo a la posición.
let moved = false;
['dragstart', 'zoomstart', 'rotatestart'].forEach(ev => map.on(ev, e => { if (e.originalEvent) pauseCenter(); }));
function pauseCenter() {
  moved = true;
  if ($('#follow').classList.contains('on')) $('#center').hidden = false;
}
let watch = null, me = null, marker, recording = false, track = [];
try { track = JSON.parse(localStorage.track || '[]'); } catch {}
function startGPS() {
  if (watch !== null) return;
  if (!navigator.geolocation) return say('Este equipo no tiene GPS disponible.');
  watch = navigator.geolocation.watchPosition(p => {
    const c = p.coords, first = !me;
    me = c;
    showCoords();
    marker ||= new maplibregl.Marker({ element: Object.assign(document.createElement('div'), { className: 'me' }) });
    marker.setLngLat([c.longitude, c.latitude]).addTo(map);
    onPosition();
    if (first && !drawing && !moved) map.flyTo({ center: [c.longitude, c.latitude], zoom: 14 });
    if (recording && c.accuracy < 40) {
      const pt = [c.longitude, c.latitude, c.altitude ?? NaN], last = track.at(-1);
      if (!last || Geo.dist(last, pt) >= 5) {
        track.push(pt);
        localStorage.track = JSON.stringify(track);
        drawRoute(track, false);
      }
    }
  }, err => {
    navigator.geolocation.clearWatch(watch); watch = null;
    say(err.code === 1 ? 'Debes permitir la ubicación.' : 'No hay señal GPS todavía.');
  }, { enableHighAccuracy: true });
}

/* Rutas */
let route = [];
function drawRoute(pts, fit = true) {
  route = pts;
  localStorage.route = JSON.stringify(pts);
  if (!recording) window.routeFlag?.(pts);
  map.getSource('route')?.setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: pts.map(p => [p[0], p[1]]) } });
  if (fit && pts.length > 1) {
    const b = new maplibregl.LngLatBounds();
    pts.forEach(p => b.extend([p[0], p[1]]));
    map.fitBounds(b, { padding: { top: 90, left: 80, right: 80, bottom: Math.round(innerHeight * 0.55) }, pitch: 30, maxZoom: 15 });
  }
}
function showStats() {
  if (route.length < 2) return;
  const s = Geo.stats(route), m = v => v === null ? '—' : Math.round(v) + ' m';
  const h = Math.floor(s.hours), min = Math.round((s.hours - h) * 60);
  const tile = (label, value) => `<div><small>${label}</small><b>${value}</b></div>`;
  panel(`<h3>Ruta</h3><div class="stats">${tile('Distancia', s.km.toFixed(1) + ' km')}${tile('Tiempo de ida', `${h} h ${min} min`)}${tile('Subida', m(s.up))}${tile('Bajada', m(s.down))}${tile('Altura', `${s.min === null ? '—' : Math.round(s.min)} a ${m(s.max)}`)}${tile('Pendiente máx.', Math.round(s.maxSlope) + '°')}</div>
    <p class="note">Tiempo sin descansos ni efecto de la altura.</p><canvas width="600" height="160"></canvas><p><button data-r="summit">Desbloquear cumbre</button></p>`);
  if (s.profile.length < 2) return;
  const g = $('#body canvas').getContext('2d'), total = s.profile.at(-1)[0] || 1, span = s.max - s.min || 1;
  g.beginPath(); g.moveTo(0, 160);
  s.profile.forEach(p => g.lineTo(p[0] / total * 600, 150 - (p[1] - s.min) / span * 140));
  g.lineTo(600, 160); g.fillStyle = '#8fa0c8'; g.fill();
}
$('#file').onchange = async e => {
  const f = e.target.files[0];
  if (!f) return;
  const xml = new DOMParser().parseFromString(await f.text(), 'application/xml');
  let nodes = [...xml.getElementsByTagName('trkpt')];
  if (!nodes.length) nodes = [...xml.getElementsByTagName('rtept')];
  const pts = nodes.map(n => [+n.getAttribute('lon'), +n.getAttribute('lat'), parseFloat(n.getElementsByTagName('ele')[0]?.textContent)])
    .filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  e.target.value = '';
  if (pts.length < 2) return say('El archivo no trae un recorrido.');
  drawRoute(pts); showStats();
};
function exportGPX() {
  if (route.length < 2 && !flags.length) return say('No hay ruta ni banderas que guardar.');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([Geo.toGPX(route, flags)], { type: 'application/gpx+xml' }));
  a.download = `ruta-${new Date().toISOString().slice(0, 10)}.gpx`;
  a.click();
}
async function loadTrails() {
  if (map.getZoom() < 11) return say('Acércate más al cerro y vuelve a intentar.');
  const b = map.getBounds(), c = map.getCenter(), d = 0.08;
  const box = [Math.max(b.getSouth(), c.lat - d), Math.max(b.getWest(), c.lng - d), Math.min(b.getNorth(), c.lat + d), Math.min(b.getEast(), c.lng + d)];
  say('Buscando senderos…');
  try {
    const res = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST',
      body: new URLSearchParams({ data: `[out:json][timeout:25];way["highway"~"^(path|footway|track)$"](${box});out geom;` }) });
    if (!res.ok) throw 0;
    const ways = (await res.json()).elements;
    const trails = { type: 'FeatureCollection', features: ways.map(w => ({ type: 'Feature', properties: {},
      geometry: { type: 'LineString', coordinates: w.geometry.map(p => [p.lon, p.lat]) } })) };
    map.getSource('trails').setData(trails);
    localStorage.trails = JSON.stringify(trails);
    say(ways.length ? `${ways.length} tramos de sendero (línea negra).` : 'No hay senderos registrados aquí.');
  } catch { say('No se pudieron traer los senderos.'); }
}

/* Tocar el mapa: altura, pendiente y orientación del punto */
const tiles = new Map();
async function heightAt(lon, lat) {
  const z = 13, n = 2 ** z, r = lat * Math.PI / 180;
  const x = (lon + 180) / 360 * n, y = (1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * n;
  const url = DEM.replace('{z}', z).replace('{x}', Math.floor(x)).replace('{y}', Math.floor(y));
  if (!tiles.has(url)) tiles.set(url, fetch(url).then(async res => {
    if (!res.ok) throw new Error('sin elevación');
    const g = new OffscreenCanvas(256, 256).getContext('2d', { willReadFrequently: true });
    g.drawImage(await createImageBitmap(await res.blob()), 0, 0);
    return g;
  }).catch(err => { tiles.delete(url); throw err; }));
  const p = (await tiles.get(url)).getImageData(Math.floor(x % 1 * 256), Math.floor(y % 1 * 256), 1, 1).data;
  return p[0] * 256 + p[1] + p[2] / 256 - 32768;
}
let spot = null, pin, tap = 0;
map.on('click', e => pick(e.lngLat));
async function pick(lngLat) {
  $('#results').hidden = true;
  if (drawing) {
    const ele = await heightAt(lngLat.lng, lngLat.lat).catch(() => null);
    return addFlag({ lon: lngLat.lng, lat: lngLat.lat, ele });
  }
  const { lng, lat } = lngLat, d = 30, dLat = d / 111320, dLon = dLat / Math.cos(lat * Math.PI / 180), mine = ++tap;
  pin ||= new maplibregl.Marker({ color: '#08215a' });
  pin.setLngLat(lngLat).addTo(map);
  try {
    const [c, n, s, east, w] = await Promise.all([[lng, lat], [lng, lat + dLat], [lng, lat - dLat], [lng + dLon, lat], [lng - dLon, lat]].map(q => heightAt(...q)));
    if (mine !== tap) return;
    const a = Geo.slopeAspect(n, s, east, w, d);
    spot = { lon: lng, lat, ele: c };
    const near = nearPeak(spot);
    if (near) { fillPlan(near.name, near.ele, near.lat, near.lon); say(`${near.name} quedó en la ficha de salida.`); }
    panel(`<h3>${Math.round(c)} m de altura</h3><p>Pendiente aproximada: <b>${Math.round(a.slope)}°</b><br>
      La ladera mira hacia: <b>${a.aspect === null ? 'casi plano' : NAMES[Math.round(a.aspect / 45) % 8]}</b><br>
      ${lat.toFixed(5)}, ${lng.toFixed(5)}</p><button data-r="weather">Clima aquí</button><button data-r="dest">Usar como destino</button><button data-r="flag">🚩 Poner bandera</button><button data-r="keep">⭐ Guardar cerro</button>`);
  } catch { say('No hay datos de altura para ese punto sin señal.'); }
}

function fillPlan(name, ele, lat, lon) {
  plan.cerro = plan.auto = `${name}${ele ? ` (${Math.round(ele)} m)` : ''}`;
  plan.punto = `${lat.toFixed(5)},${lon.toFixed(5)}`;
  savePlan();
}

/* Pronóstico en el punto elegido (Open-Meteo) */
async function fetchForecast(at) {
  const res = await fetch('https://api.open-meteo.com/v1/forecast?' + new URLSearchParams({
    latitude: at.lat.toFixed(4), longitude: at.lon.toFixed(4), elevation: Math.round(at.ele), timezone: 'auto', forecast_days: 5,
    hourly: 'temperature_2m,wind_speed_10m,wind_gusts_10m,precipitation,snowfall,freezing_level_height' }));
  if (!res.ok) throw new Error('sin pronóstico');
  const saved = { at, days: Geo.daily((await res.json()).hourly), time: Date.now() };
  localStorage.forecast = JSON.stringify(saved);
  return saved;
}
function showForecast({ at, days, time }, offline) {
  const f = (v, dec = 0) => v == null ? '—' : v.toFixed(dec);
  panel(`<h3>Clima a ${Math.round(at.ele)} m</h3><p>${at.lat.toFixed(4)}, ${at.lon.toFixed(4)}</p>` +
    (offline ? `<p><b>⚠ Sin señal: este pronóstico se guardó el ${new Date(time).toLocaleString('es-CL')}.</b></p>` : '') +
    days.map(d => `<p class="day"><b>${new Date(d.date + 'T12:00').toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'short' })}</b><br>
      Temperatura: ${f(d.tmin)} a ${f(d.tmax)} °C<br>Viento: hasta ${f(d.wind)} km/h (ráfagas ${f(d.gust)})<br>
      Precipitación: ${f(d.rain, 1)} mm · Nieve: ${f(d.snow, 1)} cm<br>Isoterma 0: ${f(d.iso0min)} a ${f(d.iso0max)} m</p>`).join('') +
    '<p>Pronóstico de modelo (datos de <a href="https://open-meteo.com/">Open-Meteo</a>). En la montaña el viento puede ser bastante mayor: revisa también el pronóstico oficial.</p>');
}
async function weather(at = spot) {
  const mine = tap;
  panel('<p>Consultando el pronóstico…</p>');
  try {
    const fresh = await fetchForecast(at);
    if (mine === tap) showForecast(fresh);
  } catch {
    if (mine !== tap) return;
    let old = null;
    try { old = JSON.parse(localStorage.forecast); } catch {}
    if (old && Geo.dist([old.at.lon, old.at.lat], [at.lon, at.lat]) < 5000) showForecast(old, true);
    else panel('<p>No se pudo traer el pronóstico. Revisa la señal.</p>');
  }
}

// Botón Clima: usa el punto tocado o, si no hay, el centro del mapa.
$('#clima').onclick = async () => {
  if (!spot) {
    const c = map.getCenter(), mine = ++tap;
    panel('<p>Consultando el pronóstico…</p>');
    try {
      const ele = await heightAt(c.lng, c.lat);
      if (mine !== tap) return;
      return weather({ lon: c.lng, lat: c.lat, ele });
    } catch { return panel('<p>No se pudo traer el pronóstico. Revisa la señal.</p>'); }
  }
  weather(spot);
};

/* Ficha de salida */
const FIELDS = [['cerro', 'Cerro o destino', 'text'], ['ruta', 'Ruta', 'text'], ['lider', 'Coordinador de salida', 'text'],
  ['salida', 'Salida', 'datetime-local'], ['limite', 'Hora límite para devolverse', 'time'], ['vuelta', 'Aviso de regreso a más tardar', 'datetime-local'], ['correo', 'Correo del directorio', 'email']];
const MEMBER = [['nombre', 'Nombre completo'], ['rut', 'RUT'], ['fono', 'Teléfono'], ['contacto', 'Contacto de emergencia (nombre y parentesco)'],
  ['fonoe', 'Teléfono de emergencia'], ['sangre', 'Grupo sanguíneo'], ['salud', 'Enfermedades y alergias'], ['meds', 'Medicamentos'], ['prevision', 'Previsión o seguro']];
let plan = {};
try { plan = JSON.parse(localStorage.plan || '{}'); } catch {}
const savePlan = () => localStorage.plan = JSON.stringify(plan);
function planText() {
  const when = v => v ? v.replace(/(\d+)-(\d+)-(\d+)T/, '$3-$2-$1 ') : '';
  const lines = FIELDS.filter(f => f[0] !== 'correo' && plan[f[0]]).map(([k, label, type]) => `${label}: ${type === 'datetime-local' ? when(plan[k]) : plan[k]}`);
  if (plan.punto) lines.push(`Destino en el mapa: https://maps.google.com/?q=${plan.punto}`);
  const members = plan.members || [];
  if (members.length) lines.push('', `INTEGRANTES (${members.length})`);
  members.forEach((m, i) => lines.push('', `${i + 1}. ${m.nombre}`, ...MEMBER.slice(1).filter(f => m[f[0]]).map(([k, label]) => `${label.split(' (')[0]}: ${m[k]}`)));
  if (members.length) lines.push('', 'Datos personales y de salud: usar solo para emergencias de esta salida y borrar después.');
  return ['FICHA DE SALIDA', ...lines, plan.vuelta ? 'Si a esa hora no he avisado, llama al 136 (Socorro Andino).' : 'Emergencia en montaña: 136 (Socorro Andino).'].join('\n');
}
function planFile() {
  const when = v => v.replace(/(\d+)-(\d+)-(\d+)T/, '$3-$2-$1 ');
  const rows = [['FICHA DE SALIDA'], ...FIELDS.filter(f => f[0] !== 'correo').map(([k, label]) => [label, when(plan[k] || '')])];
  if (plan.punto) rows.push(['Destino en el mapa', `https://maps.google.com/?q=${plan.punto}`]);
  rows.push([], ['N°', ...MEMBER.map(f => f[1])], ...(plan.members || []).map((m, i) => [i + 1, ...MEMBER.map(([k]) => m[k])]),
    [], ['Datos personales y de salud: usar solo para emergencias de esta salida y borrar después.'], ['Emergencia en montaña: 136 (Socorro Andino)']);
  const name = (plan.cerro || 'salida').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '');
  return new File([Geo.csv(rows)], `ficha-${name}.csv`, { type: 'text/csv' });
}
// Comparte la planilla como adjunto; si el equipo no puede, la descarga.
function sendFile() {
  const file = planFile();
  if (plan.correo) navigator.clipboard?.writeText(plan.correo).catch(() => {});
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    a.click();
    say('Planilla descargada. Adjúntala en tu correo o en WhatsApp.');
  };
  if (!navigator.canShare?.({ files: [file] })) return download();
  navigator.share({ files: [file], title: 'Ficha de salida', text: 'Ficha de salida' + (plan.cerro ? ': ' + plan.cerro : '') })
    .catch(err => { if (err.name !== 'AbortError') download(); });
}

function showPlan() {
  panel('<h3>Ficha de salida</h3>' + FIELDS.map(([k, label, type]) => `<label>${label}<br><input data-f="${k}" type="${type}"></label>`).join('') +
    (plan.punto ? `<p>Destino marcado: ${plan.punto}</p>` : '<p>Para marcar el destino, toca el mapa y elige «Usar como destino».</p>') +
    '<h4 id="count"></h4><div id="members"></div><button data-r="me">+ Agregarme con mis datos</button><button data-r="member">+ Agregar integrante</button><h4>Enviar planilla Excel</h4>' +
    '<button data-r="file">📎 Enviar planilla (WhatsApp o correo)</button><p>Se abre el menú del teléfono: elige WhatsApp o tu correo. El correo del directorio queda copiado para que lo pegues.</p><h4>Enviar solo como texto</h4>' +
    '<button data-r="whatsapp">Enviar por WhatsApp</button><button data-r="mail">Enviar al directorio</button><button data-r="share">Compartir de otra forma</button>');
  document.querySelectorAll('[data-f]').forEach(i => i.value = plan[i.dataset.f] || '');
  const members = plan.members || [];
  $('#count').textContent = `Integrantes: ${members.length}`;
  $('#members').replaceChildren(...members.map((m, i) => {
    const b = document.createElement('button');
    b.textContent = `✎ ${m.nombre}`;
    b.onclick = () => showMember(i);
    return b;
  }));
}
function addMe() {
  const d = socioData();
  if (!d.nombre) return showSocio(() => { showPlan(); addMe(); });
  plan.members ||= [];
  const i = plan.members.findIndex(m => (d.rut && m.rut === d.rut) || m.nombre === d.nombre);
  i < 0 ? plan.members.push(d) : plan.members[i] = d;
  savePlan(); showPlan();
  say('✔ Quedaste en la ficha con tus datos.');
}
function showMember(i) {
  const old = plan.members?.[i];
  panel(`<h3>${old ? 'Editar' : 'Nuevo'} integrante</h3>` + MEMBER.map(([k, label]) => `<label>${label}<br><input data-m="${k}" autocomplete="off"></label>`).join('') +
    '<label><input type="checkbox" id="ok"> La persona autoriza guardar y compartir estos datos, incluidos los de salud, para emergencias de la salida</label>' +
    '<button id="savem">Guardar</button><button id="back">Volver</button>' + (old ? '<button id="delm">Quitar</button>' : ''));
  const inputs = [...document.querySelectorAll('[data-m]')];
  if (old) { inputs.forEach(x => x.value = old[x.dataset.m] || ''); $('#ok').checked = true; }
  $('#panel').scrollTop = 0;
  $('#back').onclick = showPlan;
  if (old) $('#delm').onclick = () => { if (confirm('¿Quitar a esta persona?')) { plan.members.splice(i, 1); savePlan(); showPlan(); } };
  $('#savem').onclick = () => {
    const m = Object.fromEntries(inputs.map(x => [x.dataset.m, x.value.trim()]));
    if (!m.nombre) return say('Falta el nombre.');
    if (!$('#ok').checked) return say('Falta la autorización de la persona.');
    if (m.rut && !Geo.rutOk(m.rut) && !confirm('El RUT no parece válido. ¿Guardar igual?')) return;
    plan.members ||= [];
    old ? plan.members[i] = m : plan.members.push(m);
    savePlan(); showPlan();
  };
}
$('#body').oninput = e => { const k = e.target.dataset.f; if (k) { plan[k] = e.target.value; savePlan(); } };

/* Paneles */
const LAYERS = { names: ['Nombres de cerros', []], grid: ['Paralelos y meridianos', ['grid', 'grid-labels']], topo: ['Mapa topográfico', ['topo']], contours: ['Curvas de nivel', ['contours', 'contour-labels']], slope: ['Pendientes', ['slope']], snow: ['Nieve (satélite)', ['snow']] };
const actions = {
  layers() {
    panel('<h3>Capas</h3>' + Object.entries(LAYERS).map(([k, [name, ids]]) =>
      `<label><input type="checkbox" data-l="${k}" ${(ids.length ? map.getLayoutProperty(ids[0], 'visibility') !== 'none' : showNames) ? 'checked' : ''}> ${name}</label>`).join('') +
      `<label>Fecha de la imagen de nieve<br><input type="date" id="snowdate" value="${snowDate}" min="2000-03-01" max="${isoDay(new Date())}"></label><p class="key">Nieve:<i style="background:#f0f080"></i>poca<i style="background:#f0b48c"></i>media<i style="background:#f08081"></i>mucha<i style="background:#ff0000"></i>cuadro cubierto</p><p>Muestra cuánto del suelo cubría la nieve ese día, en cuadros de 500 m. Sin color puede significar sin nieve, nubes o falta de dato: prueba otra fecha. No indica espesor ni estado de la nieve, ni riesgo de avalancha.</p>` +
      '<p class="key">Pendiente:<i style="background:#f5d232"></i>25-30°<i style="background:#f0821e"></i>30-35°<i style="background:#d72828"></i>35-45°<i style="background:#781ea0"></i>45° o más</p><p>Los colores salen de un modelo de elevación aproximado: no muestran escalones cortos, grietas ni el estado de la nieve.</p><h4>Cómo leer las curvas de nivel</h4><ul><li>Cada línea une puntos de igual altura. Las gruesas son las principales.</li><li>Líneas juntas: pendiente fuerte. Separadas: terreno suave.</li><li>Anillos cerrados uno dentro de otro: normalmente una cumbre.</li><li>Forma de V que apunta hacia arriba: quebrada. Que apunta hacia abajo: filo o lomo.</li><li>Un paso entre dos cumbres es un portezuelo.</li><li>La distancia en altura entre líneas cambia con el acercamiento.</li></ul>');
  },
  gps() {
    moved = false;
    startGPS();
    if (me) map.flyTo({ center: [me.longitude, me.latitude], zoom: 14 });
  },
  rec(btn) {
    recording = !recording;
    btn.classList.toggle('rec', recording);
    btn.querySelector('span').textContent = recording ? 'Detener' : 'Grabar';
    if (recording) { track = []; localStorage.track = '[]'; startGPS(); say('Grabando. Deja la pantalla encendida y la app abierta.'); }
    else showStats();
  },
  routes: () => showMine(),
  plan: showPlan,
  sos() {
    const here = me ? `${me.latitude.toFixed(5)}, ${me.longitude.toFixed(5)}` : null;
    const sun = me && Geo.sunset(new Date(), me.latitude, me.longitude);
    startGPS();
    panel(`<h3>Emergencia</h3><p><a class="b" href="tel:136">136 Socorro Andino</a><a class="b" href="tel:133">133 Carabineros</a><a class="b" href="tel:131">131 Ambulancia</a></p>
      <p>${here ? `<b>${here}</b><br>Altura GPS: ${me.altitude == null ? '—' : Math.round(me.altitude) + ' m'} · precisión ±${Math.round(me.accuracy)} m
      <br>Puesta de sol: ${sun ? sun.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }) : '—'}` : 'Buscando tu posición… vuelve a tocar SOS en unos segundos.'}</p>
      ${here ? `<a class="b" href="sms:?body=${encodeURIComponent('Necesito ayuda. Mi posición: ' + here + ' https://maps.google.com/?q=' + here.replace(' ', ''))}">Enviar posición por SMS</a>` : ''}
      <h4>Antes de salir</h4>${['Avisé mi ruta y hora de regreso', 'Revisé el pronóstico', 'Agua y comida', 'Abrigo y cortaviento', 'Linterna frontal', 'Botiquín y manta térmica', 'Bloqueador y lentes', 'Batería externa']
        .map(t => `<label><input type="checkbox"> ${t}</label>`).join('')}`);
  }
};
document.querySelector('nav').onclick = e => { const b = e.target.closest('[data-a]'); if (b) actions[b.dataset.a](b); };
$('#body').onclick = e => {
  const r = e.target.dataset.r;
  if (r === 'weather') weather();
  if (r === 'summit') summitForm(chosenSummit());
  if (r === 'keep') saveCerro(spot);
  if (r === 'draw') setDrawing(true);
  if (r === 'flags') flagRoute();
  if (r === 'flag') addFlag(spot);
  if (r === 'noflags' && confirm('¿Borrar todas las banderas?')) { flags = []; saveFlags(); say('Banderas borradas.'); }
  if (r === 'dest') {
    plan.punto = `${spot.lat.toFixed(5)},${spot.lon.toFixed(5)}`;
    const near = nearPeak(spot);
    if (near) fillPlan(near.name, near.ele, spot.lat, spot.lon);
    else if (plan.cerro === plan.auto) plan.cerro = plan.auto = '';
    savePlan();
    saveCerro(spot, plan.cerro || undefined);
    showPlan();
  }
  if (r === 'file') sendFile();
  if (r === 'member') showMember(plan.members?.length || 0);
  if (r === 'me') addMe();
  if (r === 'mail') {
    if (!plan.correo) return say('Escribe arriba el correo del directorio.');
    location.href = `mailto:${encodeURIComponent(plan.correo).replace('%40', '@')}?subject=${encodeURIComponent('Ficha de salida: ' + (plan.cerro || 'sin destino'))}&body=${encodeURIComponent(planText().replace(/\n/g, '\r\n'))}`;
  }
  if (r === 'whatsapp') location.href = 'https://wa.me/?text=' + encodeURIComponent(planText());
  if (r === 'share') {
    if (navigator.share) navigator.share({ text: planText() }).catch(() => {});
    else navigator.clipboard.writeText(planText()).then(() => say('Ficha copiada.'), () => say('No se pudo copiar.'));
  }
  if (r === 'open') $('#file').click();
  if (r === 'trails') { $('#panel').hidden = true; loadTrails(); }
  if (r === 'stats') route.length > 1 ? showStats() : say('Primero abre o graba una ruta.');
  if (r === 'save') exportGPX();
  if (r === 'last') { if (track.length > 1) { drawRoute(track); showStats(); } else say('No hay grabaciones.'); }
};
$('#body').onchange = e => {
  if (e.target.id === 'snowdate' && e.target.value) {
    snowDate = e.target.value;
    map.getSource('snow').setTiles([snowTiles(snowDate)]);
  }
  const l = e.target.dataset.l;
  if (l === 'names') { showNames = e.target.checked; drawPeaks(); if (showNames) loadPeaks(); }
  else if (l) LAYERS[l][1].forEach(id => map.setLayoutProperty(id, 'visibility', e.target.checked ? 'visible' : 'none'));
};

/* Coordenadas: tu posición si hay GPS; si no, el centro del mapa */
function showCoords() {
  const c = map.getCenter(), lat = me ? me.latitude : c.lat, lon = me ? me.longitude : c.lng;
  $('#coords').textContent = `${me ? 'Tú' : 'Centro'}: ${Geo.dms(lat, 'N', 'S')}  ${Geo.dms(lon, 'E', 'O')}` +
    (me && me.altitude != null ? ` · ${Math.round(me.altitude)} m` : '');
}
map.on('move', showCoords);
showCoords();

/* Grilla de paralelos y meridianos */
function drawGrid() {
  const z = map.getZoom(), step = z >= 13 ? 1 : z >= 11 ? 5 : z >= 9 ? 15 : 60; // minutos
  const c = map.getCenter(), lines = [], labels = [], k = 60 / step;
  const x0 = Math.round(c.lng * k), y0 = Math.round(c.lat * k), n = 12;
  const feature = (type, coordinates, name) => ({ type: 'Feature', properties: { name }, geometry: { type, coordinates } });
  for (let i = -n; i <= n; i++) {
    const x = (x0 + i) / k, y = (y0 + i) / k;
    lines.push(feature('LineString', [[x, (y0 - n) / k], [x, (y0 + n) / k]]), feature('LineString', [[(x0 - n) / k, y], [(x0 + n) / k, y]]));
    labels.push(feature('Point', [x, (y0 + 0.5) / k], Geo.dms(x, 'E', 'O')), feature('Point', [(x0 + 0.5) / k, y], Geo.dms(y, 'N', 'S')));
  }
  map.getSource('grid')?.setData({ type: 'FeatureCollection', features: lines });
  map.getSource('grid-labels')?.setData({ type: 'FeatureCollection', features: labels });
}

/* Nombres de cumbres (OpenStreetMap), como etiquetas que siempre miran de frente */
let showNames = true, peaks = [], peakMarkers = [], peakBox = null, loading = false;
try { peaks = JSON.parse(localStorage.peaks || '[]'); } catch {}
function drawPeaks() {
  peakMarkers.forEach(m => m.remove());
  peakMarkers = [];
  if (!showNames || map.getZoom() < 10) return;
  const b = map.getBounds();
  peakMarkers = peaks.filter(p => b.contains([p.lon, p.lat])).sort((a, c) => (c.ele || 0) - (a.ele || 0)).slice(0, 25).map(p => {
    const el = document.createElement('div');
    el.className = 'peak';
    el.textContent = `▲ ${p.name}${p.ele ? ` ${Math.round(p.ele)} m` : ''}`;
    // Tocar el letrero equivale a tocar la cumbre.
    el.onclick = e => { e.stopPropagation(); pick(new maplibregl.LngLat(p.lon, p.lat)); };
    return new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([p.lon, p.lat]).addTo(map);
  });
}
async function loadPeaks() {
  const c = map.getCenter();
  if (!showNames || loading || map.getZoom() < 10) return;
  if (peakBox && Math.abs(c.lat - peakBox[0]) < 0.08 && Math.abs(c.lng - peakBox[1]) < 0.08) return;
  loading = true;
  try {
    const box = [c.lat - 0.15, c.lng - 0.15, c.lat + 0.15, c.lng + 0.15];
    const res = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST',
      body: new URLSearchParams({ data: `[out:json][timeout:25];node["natural"~"^(peak|volcano)$"]["name"](${box});out;` }) });
    if (!res.ok) throw 0;
    const found = (await res.json()).elements.filter(e => Number.isFinite(e.lat) && e.tags?.name).map(e => ({ lat: e.lat, lon: e.lon, name: e.tags.name, ele: parseFloat(e.tags.ele) || null }));
    const all = new Map([...peaks, ...found].map(p => [`${p.lat},${p.lon}`, p]));
    peaks = [...all.values()].slice(-600);
    localStorage.peaks = JSON.stringify(peaks);
    peakBox = [c.lat, c.lng];
    drawPeaks();
  } catch {} // sin señal quedan los nombres ya guardados
  loading = false;
}
map.on('moveend', () => { drawGrid(); drawPeaks(); loadPeaks(); });
map.on('load', () => { drawGrid(); drawPeaks(); loadPeaks(); drawFlags(); });

/* Banderas para marcar por dónde vas */
let flags = [], flagMarkers = [];
try { flags = JSON.parse(localStorage.flags || '[]'); } catch {}
const saveFlags = () => { localStorage.flags = JSON.stringify(flags); drawFlags(); };
function drawFlags() {
  drawMarks();
  flagMarkers.forEach(m => m.remove());
  flagMarkers = flags.map((f, i) => {
    const el = document.createElement('div');
    el.className = 'flag';
    el.textContent = `🚩${i + 1}`;
    el.onclick = e => {
      e.stopPropagation();
      const far = me ? Geo.dist([me.longitude, me.latitude], [f.lon, f.lat]) : null;
      panel(`<h3>Bandera ${i + 1}</h3><p>${new Date(f.time).toLocaleString('es-CL')}<br>
        ${Geo.dms(f.lat, 'N', 'S')} ${Geo.dms(f.lon, 'E', 'O')}<br>${Number.isFinite(f.ele) ? Math.round(f.ele) + ' m de altura<br>' : ''}
        ${far === null ? '' : `A ${far < 1000 ? Math.round(far) + ' m' : (far / 1000).toFixed(1) + ' km'} de ti en línea recta`}</p>${shareButtons(f.lat, f.lon, `Bandera ${i + 1}`)}<button id="delflag">Borrar esta bandera</button>`);
      $('#delflag').onclick = () => { flags.splice(i, 1); saveFlags(); $('#panel').hidden = true; };
    };
    return new maplibregl.Marker({ element: el, anchor: 'bottom-left' }).setLngLat([f.lon, f.lat]).addTo(map);
  });
}
function addFlag(p) {
  flags.push({ lon: p.lon, lat: p.lat, ele: p.ele ?? null, time: Date.now() });
  saveFlags();
  say(`Bandera ${flags.length} puesta.`);
}
$('#flag').onclick = () => {
  if (!me) { startGPS(); return say('Buscando tu posición. Cuando aparezca, toca de nuevo. También puedes tocar el mapa y elegir «Poner bandera».'); }
  addFlag({ lon: me.longitude, lat: me.latitude, ele: me.altitude });
};

/* Check-in 3×3: condiciones, terreno y personas, en tres momentos */
const MOMENTS = ['En casa', 'Al llegar', 'Paso clave'];
const FACTORS = ['Condiciones', 'Terreno', 'Personas'];
const QUESTIONS = [
  [['Revisé el pronóstico: viento, temperatura, lluvia o nieve', 'Averigüé el estado de la ruta, la nieve y los ríos'],
   ['Conozco ruta, desnivel y pendientes', 'Definí hora límite y vía de escape'],
   ['Sé quiénes van, su experiencia y estado de salud', 'Equipo completo, ficha enviada y aviso de regreso']],
  [['El tiempo real coincide con el pronóstico', 'Sin señales de alerta: nubes, viento, nieve reciente, crecidas'],
   ['El terreno coincide con lo planificado', 'Se ve la ruta y la vía de escape'],
   ['Todos están en condiciones de seguir', 'Revisamos equipo y acordamos señales y orden de marcha']],
  [['La visibilidad y la superficie permiten pasar', 'No hay cambios recientes del tiempo ni de la nieve'],
   ['Evaluamos pendiente, exposición y caída de piedras', 'Hay forma de devolverse o rodear'],
   ['Cada uno puede y quiere pasar', 'Definimos quién va primero, distancias y puntos de reunión']]];
let checks = {}, moment = 0;
try { checks = JSON.parse(localStorage.checks || '{}'); } catch {}
const done = m => FACTORS.reduce((n, _, f) => n + QUESTIONS[m][f].filter((q, i) => checks[`${m}${f}${i}`]).length, 0);
function show33() {
  panel('<h3>Check-in 3×3</h3><div>' + MOMENTS.map((t, m) => `<button data-m3="${m}" class="${m === moment ? 'on' : ''}">${t} ${done(m)}/6</button>`).join('') + '</div>' +
    FACTORS.map((name, f) => `<h4>${name}</h4>` + QUESTIONS[moment][f].map((q, i) =>
      `<label><input type="checkbox" data-c="${moment}${f}${i}" ${checks[`${moment}${f}${i}`] ? 'checked' : ''}> ${q}</label>`).join('')).join('') +
    '<p><b>Si algo queda sin marcar, conversen antes de seguir: esperar, cambiar de ruta o devolverse.</b> Tener todo marcado no garantiza que sea seguro.</p><button id="reset33">Nueva salida</button>');
  document.querySelectorAll('[data-m3]').forEach(b => b.onclick = () => { moment = +b.dataset.m3; show33(); });
  document.querySelectorAll('[data-c]').forEach(c => c.onchange = () => {
    checks[c.dataset.c] = c.checked;
    localStorage.checks = JSON.stringify(checks);
    document.querySelectorAll('[data-m3]').forEach(b => b.textContent = `${MOMENTS[b.dataset.m3]} ${done(+b.dataset.m3)}/6`);
  });
  $('#reset33').onclick = () => { if (confirm('¿Borrar todas las marcas?')) { checks = {}; moment = 0; localStorage.checks = '{}'; show33(); } };
}
$('#check').onclick = show33;

/* Enviar una ubicación por WhatsApp o mensaje de texto */
function shareButtons(lat, lon, what, extra = '', phone = '') {
  const where = `${lat.toFixed(5)},${lon.toFixed(5)}`;
  const text = encodeURIComponent(`${what}: ${Geo.dms(lat, 'N', 'S')} ${Geo.dms(lon, 'E', 'O')} https://maps.google.com/?q=${where}${extra}`);
  return `<p><a class="b" href="https://wa.me/${phone}?text=${text}">Enviar por WhatsApp</a><a class="b" href="sms:${phone && '+' + phone}?body=${text}">Enviar por mensaje de texto</a></p>`;
}
/* Datos del socio para emergencias: quedan en este teléfono y acompañan «Enviar ubicación» */
function socioData() {
  try { return JSON.parse(localStorage.emergencia || '{}'); } catch { return {}; }
}
function socioText() {
  const d = socioData();
  const lines = MEMBER.filter(([k]) => d[k]).map(([k, label]) => `${label.split(' (')[0]}: ${d[k]}`);
  return lines.length ? `\n\nDATOS DE EMERGENCIA\n${lines.join('\n')}` : '';
}
const mailLink = (subject, body) => `mailto:${encodeURIComponent(plan.correo || '').replace('%40', '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.replace(/\n/g, '\r\n'))}`;
function showSocio(back) {
  const d = socioData();
  panel('<h3>Datos del socio para emergencias</h3><p>Quedan guardados en este teléfono y se agregan al mensaje cuando envías tu ubicación.</p>' +
    MEMBER.map(([k, label]) => `<label>${label}<br><input data-s="${k}" autocomplete="off"></label>`).join('') +
    '<button id="ssave">Guardar mis datos</button><button id="sdel">Borrar mis datos</button>' +
    '<h4>Enviar mis datos al directorio</h4><label>Correo del directorio<br><input type="email" id="smail"></label><button id="sbymail">Enviar por correo</button><button id="sbywa">Enviar por WhatsApp</button>');
  $('#smail').value = plan.correo || '';
  $('#smail').oninput = e => { plan.correo = e.target.value; savePlan(); };
  const mine = () => `DATOS DEL SOCIO${socioText().replace('DATOS DE EMERGENCIA', 'En caso de emergencia')}`;
  const ready = () => socioData().nombre || say('Primero guarda tus datos.');
  $('#sbymail').onclick = () => {
    if (!socioData().nombre) return ready();
    if (!plan.correo) return say('Escribe el correo del directorio.');
    location.href = mailLink('Datos de emergencia: ' + socioData().nombre, mine());
  };
  $('#sbywa').onclick = () => {
    if (!socioData().nombre) return ready();
    location.href = 'https://wa.me/?text=' + encodeURIComponent(mine());
  };
  $('#panel').scrollTop = 0;
  const inputs = [...document.querySelectorAll('[data-s]')];
  inputs.forEach(x => x.value = d[x.dataset.s] || '');
  $('#ssave').onclick = () => {
    const m = Object.fromEntries(inputs.map(x => [x.dataset.s, x.value.trim()]));
    if (!m.nombre) return say('Falta tu nombre completo.');
    if (m.rut && !Geo.rutOk(m.rut) && !confirm('El RUT no parece válido. ¿Guardar igual?')) return;
    localStorage.emergencia = JSON.stringify(m);
    localStorage.socio = m.nombre;
    navigator.storage?.persist?.().catch(() => {});
    say('✔ Datos guardados en este teléfono.');
    if (back) back();
  };
  $('#sdel').onclick = () => {
    if (!confirm('¿Borrar tus datos de emergencia de este teléfono?')) return;
    delete localStorage.emergencia;
    showSocio(back);
  };
}
$('#socio').onclick = () => showSocio();

// Número para WhatsApp y SMS: solo dígitos; a un celular chileno sin código se le agrega el 56.
function phoneNumber(value = '') {
  const n = value.replace(/\D/g, '');
  if (n.length === 9 && n[0] === '9') return '56' + n;
  return n.length >= 11 ? n : '';
}
function showLocation() {
  if (!me) { startGPS(); return say('Buscando tu posición. Cuando aparezca, toca de nuevo.'); }
  const data = socioText(), d = socioData(), phone = phoneNumber(d.fonoe);
  const share = (what, extra, to) => shareButtons(me.latitude, me.longitude, what, extra, to);
  const alert = '🚨 EMERGENCIA EN MONTAÑA. Necesito ayuda. Si no logran contactarme, llamen al 136 (Socorro Andino). Estoy en';
  panel(`<h3>Mi ubicación</h3><p>${Geo.dms(me.latitude, 'N', 'S')} ${Geo.dms(me.longitude, 'E', 'O')}<br>Precisión ±${Math.round(me.accuracy)} m</p>` +
    '<h4 style="color:#c62828">🚨 Emergencia</h4>' + (data ? '' : '<button id="sadd">Agregar mis datos de emergencia</button>') +
    (phone ? '<p><b id="who"></b></p>' + share(alert, data, phone) + '<p>A otra persona o grupo:</p>' : '') + share(alert, data) +
    '<p><a class="b" id="dirmail">Avisar al directorio por correo</a></p>' +
    '<p><a class="b" href="tel:136">Llamar al 136 (Socorro Andino)</a></p><h4>📍 Solo avisar dónde estoy</h4>' + share('Estoy aquí', ''));
  if (phone) $('#who').textContent = `A mi contacto: ${d.contacto || d.fonoe}`;
  $('#dirmail').href = mailLink('EMERGENCIA en montaña' + (d.nombre ? `: ${d.nombre}` : ''),
    `${alert} ${Geo.dms(me.latitude, 'N', 'S')} ${Geo.dms(me.longitude, 'E', 'O')} https://maps.google.com/?q=${me.latitude.toFixed(5)},${me.longitude.toFixed(5)}${data}`);
  if (!data) $('#sadd').onclick = () => showSocio(showLocation);
}
$('#send').onclick = showLocation;
loadPeaks();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
