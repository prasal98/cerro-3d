/* Ruta entre banderas, cerros guardados y rutas existentes */
const read = (k, d) => { try { return JSON.parse(localStorage[k]) || d; } catch { return d; } };
let saved = read('saved', []), drawing = false;
const storeSaved = () => localStorage.saved = JSON.stringify(saved);
const lineData = coords => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } });
function drawMarks() { map.getSource('marks')?.setData(lineData(flags.length > 1 ? flags.map(f => [f.lon, f.lat]) : [])); }
map.on('load', drawMarks);

// Agrega la altura del relieve a un trazado, con un punto cada 40 m o más.
async function withHeights(coords) {
  const pts = Geo.resample(coords, 40, 500);
  const ele = await Promise.all(pts.map(p => heightAt(p[0], p[1])));
  return pts.map((p, i) => [p[0], p[1], ele[i]]);
}
async function flagRoute() {
  if (flags.length < 2) return say('Pon al menos dos banderas.');
  try { drawRoute(await withHeights(flags.map(f => [f.lon, f.lat]))); showStats(); }
  catch { return say('No hay datos de altura sin señal.'); }
  $('#body').insertAdjacentHTML('beforeend', '<p>Une las banderas en línea recta: no es un sendero y puede cruzar quebradas o farellones.</p>');
}
function setDrawing(on) {
  drawing = on;
  $('#finish').hidden = !on;
  if (on) { $('#panel').hidden = true; say('Toca el mapa para ir poniendo banderas en orden.'); }
}
$('#finish').onclick = () => { setDrawing(false); flagRoute(); };

/* Mis cerros: guarda el punto con sus banderas y su ruta */
const nearPeak = s => peaks.map(p => ({ p, d: Geo.dist([s.lon, s.lat], [p.lon, p.lat]) })).filter(x => x.d < 400).sort((a, b) => a.d - b.d)[0]?.p;
function saveCerro(at, name) {
  name ||= nearPeak(at)?.name || prompt('Nombre para guardar este cerro:', '');
  if (!name) return;
  const old = saved.find(c => Geo.dist([c.lon, c.lat], [at.lon, at.lat]) < 100);
  const data = { name, lat: at.lat, lon: at.lon, ele: at.ele ?? null, flags, route: route.length > 1 ? Geo.resample(route, 0, 500) : [] };
  old ? Object.assign(old, data) : saved.push(data);
  storeSaved();
  say(`${name} quedó en «Mis cerros».`);
}
function openCerro(c) {
  if (flags.length && JSON.stringify(flags) !== JSON.stringify(c.flags) && !confirm('Se reemplazarán las banderas que hay en el mapa. ¿Continuar?')) return;
  flags = c.flags.slice(); saveFlags();
  drawRoute(c.route, false);
  spot = { lon: c.lon, lat: c.lat, ele: c.ele };
  $('#panel').hidden = true;
  map.flyTo({ center: [c.lon, c.lat], zoom: 13.5, pitch: 60 });
}

/* Pestañas del botón Rutas */
function button(text, click) {
  const b = document.createElement('button');
  b.textContent = text;
  b.onclick = click;
  return b;
}
function tabs(active) {
  panel('<div id="tabs"></div><div id="tab"></div>');
  $('#tabs').append(...[['mine', 'Mi ruta'], ['saved', 'Mis cerros'], ['exist', 'Rutas que existen']].map(([k, t]) => {
    const b = button(t, () => ({ mine: showMine, saved: showSaved, exist: showExisting })[k]());
    if (k === active) b.className = 'on';
    return b;
  }));
  return $('#tab');
}
function showMine() {
  const t = tabs('mine');
  t.innerHTML = '<button data-r="draw">Crear ruta tocando el mapa</button><button data-r="flags">Perfil entre banderas</button><button data-r="open">Abrir GPX</button><button data-r="stats">Ver perfil</button><button data-r="save">Guardar GPX</button><button data-r="last">Última grabación</button><button data-r="trails">Senderos de la zona</button><button data-r="noflags">Borrar banderas</button>';
}
function showSaved() {
  const t = tabs('saved');
  if (!saved.length) t.textContent = 'Aún no hay cerros guardados. Toca un cerro y elige «Guardar cerro».';
  saved.forEach((c, i) => {
    const p = document.createElement('p');
    p.append(Object.assign(document.createElement('b'), { textContent: c.name }), ` ${c.ele ? Math.round(c.ele) + ' m' : ''} · ${c.flags.length} banderas`,
      document.createElement('br'), button('Abrir', () => openCerro(c)),
      button('Actualizar', () => { saveCerro(c, c.name); showSaved(); }),
      button('Borrar', () => { if (confirm(`¿Borrar ${c.name}?`)) { saved.splice(i, 1); storeSaved(); showSaved(); } }));
    t.append(p);
  });
}
async function showExisting() {
  const t = tabs('exist');
  const at = spot || { lat: map.getCenter().lat, lon: map.getCenter().lng };
  const name = nearPeak(at)?.name || '';
  t.textContent = 'Buscando rutas a menos de 3 km…';
  let found = [];
  try {
    const around = `(around:3000,${at.lat},${at.lon})`;
    const res = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST',
      body: new URLSearchParams({ data: `[out:json][timeout:25];(relation["route"~"^(hiking|foot)$"]${around};way["highway"~"^(path|footway|track)$"]["name"]${around};);out geom;` }) });
    if (!res.ok) throw 0;
    found = Geo.osmRoutes((await res.json()).elements);
  } catch { if (t.isConnected) t.textContent = 'No se pudieron buscar las rutas. Revisa la señal.'; return; }
  if (!t.isConnected) return;
  t.textContent = found.length ? '' : 'OpenStreetMap no tiene rutas con nombre aquí.';
  found.forEach(r => t.append(button(`${r.name} · ${r.km.toFixed(1)} km`, async () => {
    if (r.parts.length === 1) {
      try { drawRoute(await withHeights(r.parts[0])); return showStats(); } catch {}
    }
    map.getSource('route').setData({ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: r.parts } });
    const b = new maplibregl.LngLatBounds();
    r.parts.flat().forEach(p => b.extend(p));
    map.fitBounds(b, { padding: 60 });
    $('#panel').hidden = true;
    say('Ruta dibujada. Viene en tramos separados, así que no hay perfil.');
  })));
  const q = encodeURIComponent((name || `${at.lat.toFixed(3)}, ${at.lon.toFixed(3)}`) + ' ruta');
  t.insertAdjacentHTML('beforeend', `<p>Solo aparece lo que alguien ha mapeado. Verifica la ruta antes de ir. Más reseñas:</p>
    <a class="b" target="_blank" rel="noopener" href="https://www.google.com/search?q=${q}+andeshandbook">Buscar en Andeshandbook</a>
    <a class="b" target="_blank" rel="noopener" href="https://www.google.com/search?q=${q}+wikiloc">Buscar en Wikiloc</a>`);
}

/* Mejores rutas hasta el cerro elegido, según los senderos de OpenStreetMap */
async function bestRoutes() {
  if (!spot) return panel('<h3>Mejores rutas</h3><p>Primero toca el cerro al que quieres ir (o su letrero) y vuelve a apretar este botón.</p>');
  const at = spot, peak = nearPeak(at), target = peak ? [peak.lon, peak.lat] : [at.lon, at.lat];
  const name = peak?.name || 'el punto elegido';
  panel('<h3>Mejores rutas</h3><div id="found">Buscando senderos…</div>');
  const box = $('#found');
  let routes;
  try {
    const around = `(around:7000,${target[1]},${target[0]})`;
    const res = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST',
      body: new URLSearchParams({ data: `[out:json][timeout:40];way["highway"~"^(path|footway|track|steps|bridleway|service|unclassified|residential|tertiary|secondary)$"]${around};out geom;` }) });
    if (!res.ok) throw 0;
    routes = Geo.trailRoutes((await res.json()).elements, target);
    routes = await Promise.all(routes.map(async r => {
      const pts = await withHeights(r.coords), s = Geo.stats(pts);
      return { ...r, pts, s };
    }));
  } catch { if (box.isConnected) box.textContent = 'No se pudo buscar. Revisa la señal e inténtalo de nuevo.'; return; }
  if (!box.isConnected) return;
  routes.sort((a, b) => a.s.hours - b.s.hours);
  box.textContent = routes.length ? `Hacia ${name}. La primera es la de menor tiempo estimado:` :
    `OpenStreetMap no tiene ningún sendero que llegue a ${name}. No invento uno: busca un recorrido hecho, descárgalo en GPX y ábrelo en «Rutas» → «Mi ruta».`;
  routes.forEach((r, i) => {
    const h = Math.floor(r.s.hours), min = Math.round((r.s.hours - h) * 60);
    box.append(button(`Ruta ${i + 1}: ${r.s.km.toFixed(1)} km · sube ${Math.round(r.s.up)} m · ${h} h ${min} min · hasta ${Math.round(r.s.maxSlope)}°`, () => {
      drawRoute(r.pts);
      plan.ruta = `Ruta ${i + 1} a ${name}, ${r.s.km.toFixed(1)} km`;
      savePlan();
      showStats();
      $('#body').insertAdjacentHTML('beforeend', `<p>${r.fromRoad ? 'Parte en un camino vehicular' : 'Parte donde comienza el sendero en el mapa'}${r.gap > 40 ? ` y termina a ${Math.round(r.gap)} m de la cumbre` : ''}. Puede haber portones o propiedad privada: confirma el acceso.</p><button data-r="save">Guardar GPX</button>`);
    }));
  });
  const q = encodeURIComponent((peak?.name || `${target[1].toFixed(3)}, ${target[0].toFixed(3)}`) + ' ruta');
  box.insertAdjacentHTML('beforeend', `<p>Calculadas con lo que hay mapeado; no consideran nieve, ríos ni permisos.</p>
    <a class="b" target="_blank" rel="noopener" href="https://www.google.com/search?q=${q}+andeshandbook">Buscar en Andeshandbook</a>
    <a class="b" target="_blank" rel="noopener" href="https://www.google.com/search?q=${q}+wikiloc">Buscar en Wikiloc</a>`);
}
$('#best').onclick = bestRoutes;
