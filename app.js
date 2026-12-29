const $ = s => document.querySelector(s);
const DEM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const demSource = new mlcontour.DemSource({ url: DEM, encoding: 'terrarium', maxzoom: 14, worker: true });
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
      contours: { type: 'vector', maxzoom: 15, tiles: [demSource.contourProtocolUrl({
        thresholds: { 9: [500, 1000], 11: [200, 1000], 12: [100, 500], 14: [50, 200], 15: [20, 100] },
        elevationKey: 'ele', levelKey: 'level', contourLayer: 'c' })] },
      trails: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      route: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } }
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#d9ded6' } },
      { id: 'topo', type: 'raster', source: 'topo' },
      { id: 'shade', type: 'hillshade', source: 'dem', paint: { 'hillshade-exaggeration': 0.35 } },
      { id: 'slope', type: 'raster', source: 'slope', layout: { visibility: 'none' } },
      { id: 'contours', type: 'line', source: 'contours', 'source-layer': 'c',
        paint: { 'line-color': '#7a4f2a', 'line-width': ['match', ['get', 'level'], 1, 1.4, 0.5] } },
      { id: 'contour-labels', type: 'symbol', source: 'contours', 'source-layer': 'c', filter: ['>', ['get', 'level'], 0],
        layout: { 'symbol-placement': 'line', 'text-field': ['concat', ['to-string', ['get', 'ele']], ' m'], 'text-size': 11, 'text-font': ['Noto Sans Regular'] },
        paint: { 'text-halo-color': '#fff', 'text-halo-width': 1.5 } },
      { id: 'trails', type: 'line', source: 'trails', paint: { 'line-color': '#1565c0', 'line-width': 3, 'line-dasharray': [2, 1] } },
      { id: 'route', type: 'line', source: 'route', paint: { 'line-color': '#d500f9', 'line-width': 5 } }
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
      li.onclick = () => { ul.hidden = true; map.flyTo({ center: [+r.lon, +r.lat], zoom: 13, pitch: 65 }); };
      return li;
    }));
    ul.hidden = !list.length;
    if (!list.length) say('No encontré ese cerro.');
  } catch { say('No se pudo buscar. Revisa la señal.'); }
};

/* GPS y grabación */
let watch = null, me = null, marker, recording = false, track = [];
try { track = JSON.parse(localStorage.track || '[]'); } catch {}
function startGPS() {
  if (watch !== null) return;
  if (!navigator.geolocation) return say('Este equipo no tiene GPS disponible.');
  watch = navigator.geolocation.watchPosition(p => {
    const c = p.coords, first = !me;
    me = c;
    marker ||= new maplibregl.Marker({ color: '#e5484d' });
    marker.setLngLat([c.longitude, c.latitude]).addTo(map);
    if (first) map.flyTo({ center: [c.longitude, c.latitude], zoom: 14 });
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
  map.getSource('route')?.setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: pts.map(p => [p[0], p[1]]) } });
  if (fit && pts.length > 1) {
    const b = new maplibregl.LngLatBounds();
    pts.forEach(p => b.extend([p[0], p[1]]));
    map.fitBounds(b, { padding: 60, pitch: 50 });
  }
}
function showStats() {
  if (route.length < 2) return;
  const s = Geo.stats(route), m = v => v === null ? '—' : Math.round(v) + ' m';
  const h = Math.floor(s.hours), min = Math.round((s.hours - h) * 60);
  panel(`<h3>Ruta</h3><p>Distancia: <b>${s.km.toFixed(1)} km</b><br>Subida: <b>${m(s.up)}</b> · Bajada: <b>${m(s.down)}</b><br>
    Altura: ${m(s.min)} a ${m(s.max)}<br>Pendiente máxima del camino: ${Math.round(s.maxSlope)}°<br>
    Tiempo estimado de ida: ${h} h ${min} min (sin descansos ni efecto de la altura)</p><canvas width="600" height="160"></canvas>`);
  if (s.profile.length < 2) return;
  const g = $('#body canvas').getContext('2d'), total = s.profile.at(-1)[0] || 1, span = s.max - s.min || 1;
  g.beginPath(); g.moveTo(0, 160);
  s.profile.forEach(p => g.lineTo(p[0] / total * 600, 150 - (p[1] - s.min) / span * 140));
  g.lineTo(600, 160); g.fillStyle = '#8fae8b'; g.fill();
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
  if (route.length < 2) return say('No hay ruta que guardar.');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([Geo.toGPX(route)], { type: 'application/gpx+xml' }));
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
    map.getSource('trails').setData({ type: 'FeatureCollection', features: ways.map(w => ({ type: 'Feature', properties: {},
      geometry: { type: 'LineString', coordinates: w.geometry.map(p => [p.lon, p.lat]) } })) });
    say(ways.length ? `${ways.length} tramos de sendero (línea azul).` : 'No hay senderos registrados aquí.');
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
map.on('click', async e => {
  $('#results').hidden = true;
  const { lng, lat } = e.lngLat, d = 30, dLat = d / 111320, dLon = dLat / Math.cos(lat * Math.PI / 180), mine = ++tap;
  pin ||= new maplibregl.Marker({ color: '#14211c' });
  pin.setLngLat(e.lngLat).addTo(map);
  try {
    const [c, n, s, east, w] = await Promise.all([[lng, lat], [lng, lat + dLat], [lng, lat - dLat], [lng + dLon, lat], [lng - dLon, lat]].map(q => heightAt(...q)));
    if (mine !== tap) return;
    const a = Geo.slopeAspect(n, s, east, w, d);
    spot = { lon: lng, lat, ele: c };
    panel(`<h3>${Math.round(c)} m de altura</h3><p>Pendiente aproximada: <b>${Math.round(a.slope)}°</b><br>
      La ladera mira hacia: <b>${a.aspect === null ? 'casi plano' : NAMES[Math.round(a.aspect / 45) % 8]}</b><br>
      ${lat.toFixed(5)}, ${lng.toFixed(5)}</p><button data-r="weather">Clima aquí</button><button data-r="dest">Usar como destino</button>`);
  } catch { say('No hay datos de altura para ese punto sin señal.'); }
});

/* Pronóstico en el punto elegido (Open-Meteo) */
async function weather(at = spot) {
  const mine = tap;
  panel('<p>Consultando el pronóstico…</p>');
  try {
    const res = await fetch('https://api.open-meteo.com/v1/forecast?' + new URLSearchParams({
      latitude: at.lat.toFixed(4), longitude: at.lon.toFixed(4), elevation: Math.round(at.ele), timezone: 'auto', forecast_days: 5,
      hourly: 'temperature_2m,wind_speed_10m,wind_gusts_10m,precipitation,snowfall,freezing_level_height' }));
    if (!res.ok) throw 0;
    const days = Geo.daily((await res.json()).hourly);
    if (mine !== tap) return;
    const f = (v, dec = 0) => v == null ? '—' : v.toFixed(dec);
    panel(`<h3>Clima a ${Math.round(at.ele)} m</h3><p>${at === spot ? 'Punto que tocaste' : 'Centro del mapa (toca un punto para elegir otro)'}: ${at.lat.toFixed(4)}, ${at.lon.toFixed(4)}</p>` + days.map(d => `<p><b>${new Date(d.date + 'T12:00').toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'short' })}</b><br>
      Temperatura: ${f(d.tmin)} a ${f(d.tmax)} °C<br>Viento: hasta ${f(d.wind)} km/h (ráfagas ${f(d.gust)})<br>
      Precipitación: ${f(d.rain, 1)} mm · Nieve: ${f(d.snow, 1)} cm<br>Isoterma 0: ${f(d.iso0min)} a ${f(d.iso0max)} m</p>`).join('') +
      '<p>Pronóstico de modelo (datos de <a href="https://open-meteo.com/">Open-Meteo</a>). En la montaña el viento puede ser bastante mayor: revisa también el pronóstico oficial.</p>');
  } catch { if (mine === tap) panel('<p>No se pudo traer el pronóstico. Revisa la señal.</p>'); }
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
const FIELDS = [['cerro', 'Cerro o destino', 'text'], ['ruta', 'Ruta', 'text'], ['gente', 'Integrantes', 'text'],
  ['salida', 'Salida', 'datetime-local'], ['limite', 'Hora límite para devolverse', 'time'], ['vuelta', 'Aviso de regreso a más tardar', 'datetime-local']];
let plan = {};
try { plan = JSON.parse(localStorage.plan || '{}'); } catch {}
const savePlan = () => localStorage.plan = JSON.stringify(plan);
function planText() {
  const when = v => v ? v.replace(/(\d+)-(\d+)-(\d+)T/, '$3-$2-$1 ') : '';
  const lines = FIELDS.filter(f => plan[f[0]]).map(([k, label, type]) => `${label}: ${type === 'datetime-local' ? when(plan[k]) : plan[k]}`);
  if (plan.punto) lines.push(`Destino en el mapa: https://maps.google.com/?q=${plan.punto}`);
  return ['FICHA DE SALIDA', ...lines, plan.vuelta ? 'Si a esa hora no he avisado, llama al 136 (Socorro Andino).' : 'Emergencia en montaña: 136 (Socorro Andino).'].join('\n');
}
function showPlan() {
  panel('<h3>Ficha de salida</h3>' + FIELDS.map(([k, label, type]) => `<label>${label}<br><input data-f="${k}" type="${type}"></label>`).join('') +
    (plan.punto ? `<p>Destino marcado: ${plan.punto}</p>` : '<p>Para marcar el destino, toca el mapa y elige «Usar como destino».</p>') +
    '<button data-r="whatsapp">Enviar por WhatsApp</button><button data-r="share">Compartir de otra forma</button>');
  document.querySelectorAll('[data-f]').forEach(i => i.value = plan[i.dataset.f] || '');
}
$('#body').oninput = e => { const k = e.target.dataset.f; if (k) { plan[k] = e.target.value; savePlan(); } };

/* Paneles */
const LAYERS = { topo: ['Mapa topográfico', ['topo']], contours: ['Curvas de nivel', ['contours', 'contour-labels']], slope: ['Pendientes', ['slope']] };
const actions = {
  layers() {
    panel('<h3>Capas</h3>' + Object.entries(LAYERS).map(([k, [name, ids]]) =>
      `<label><input type="checkbox" data-l="${k}" ${map.getLayoutProperty(ids[0], 'visibility') !== 'none' ? 'checked' : ''}> ${name}</label>`).join('') +
      '<p class="key">Pendiente:<i style="background:#f5d232"></i>25-30°<i style="background:#f0821e"></i>30-35°<i style="background:#d72828"></i>35-45°<i style="background:#781ea0"></i>45° o más</p><p>Los colores salen de un modelo de elevación aproximado: no muestran escalones cortos, grietas ni el estado de la nieve.</p><h4>Cómo leer las curvas de nivel</h4><ul><li>Cada línea une puntos de igual altura. Las gruesas son las principales.</li><li>Líneas juntas: pendiente fuerte. Separadas: terreno suave.</li><li>Anillos cerrados uno dentro de otro: normalmente una cumbre.</li><li>Forma de V que apunta hacia arriba: quebrada. Que apunta hacia abajo: filo o lomo.</li><li>Un paso entre dos cumbres es un portezuelo.</li><li>La distancia en altura entre líneas cambia con el acercamiento.</li></ul>');
  },
  gps() {
    startGPS();
    if (me) map.flyTo({ center: [me.longitude, me.latitude], zoom: 14 });
  },
  rec(btn) {
    recording = !recording;
    btn.classList.toggle('rec', recording);
    btn.textContent = recording ? 'Detener' : 'Grabar';
    if (recording) { track = []; localStorage.track = '[]'; startGPS(); say('Grabando. Deja la pantalla encendida y la app abierta.'); }
    else showStats();
  },
  routes() {
    panel(`<h3>Rutas</h3><button data-r="open">Abrir GPX</button><button data-r="trails">Senderos de la zona</button>
      <button data-r="stats">Ver perfil</button><button data-r="save">Guardar GPX</button><button data-r="last">Última grabación</button>`);
  },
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
document.querySelector('nav').onclick = e => { const a = e.target.dataset.a; if (a) actions[a](e.target); };
$('#body').onclick = e => {
  const r = e.target.dataset.r;
  if (r === 'weather') weather();
  if (r === 'dest') { plan.punto = `${spot.lat.toFixed(5)},${spot.lon.toFixed(5)}`; savePlan(); showPlan(); }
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
  const l = e.target.dataset.l;
  if (l) LAYERS[l][1].forEach(id => map.setLayoutProperty(id, 'visibility', e.target.checked ? 'visible' : 'none'));
};

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
