/* Guardar la salida en el teléfono para usarla sin señal.
   Se descarga el relieve (datos públicos en AWS), del que salen el 3D, las curvas y las pendientes.
   El fondo topográfico de OpenTopoMap no se descarga en masa: queda solo lo que se haya visto. */
const tileX = (lon, z) => Math.floor((lon + 180) / 360 * 2 ** z);
const tileY = (lat, z) => Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** z);
function zoneUrls(points) {
  const lons = points.map(p => p[0]), lats = points.map(p => p[1]), pad = 0.015, urls = [];
  const w = Math.min(...lons) - pad, e = Math.max(...lons) + pad, s = Math.min(...lats) - pad, n = Math.max(...lats) + pad;
  for (let z = 6; z <= 14; z++)
    for (let x = tileX(w, z) - 1; x <= tileX(e, z) + 1; x++)
      for (let y = tileY(n, z) - 1; y <= tileY(s, z) + 1; y++)
        urls.push(DEM.replace('{z}', z).replace('{x}', x).replace('{y}', y));
  return urls;
}
async function saveOffline() {
  if (!window.caches) return say('Este navegador no permite guardar mapas.');
  const center = map.getCenter(), at = spot || { lon: center.lng, lat: center.lat };
  const points = [...route, ...flags.map(f => [f.lon, f.lat]), [at.lon, at.lat]];
  if (me) points.push([me.longitude, me.latitude]);
  const urls = zoneUrls(points);
  if (urls.length > 900) return panel('<h3>Guardar sin señal</h3><p>La zona es demasiado grande. Deja solo la ruta de esta salida y vuelve a intentar.</p>');
  panel('<h3>Guardar sin señal</h3><p id="saving">Preparando…</p>');
  const status = $('#saving');
  // Nombres de números de las curvas y de la grilla
  urls.push('https://demotiles.maplibre.org/font/Noto%20Sans%20Regular/0-255.pbf');
  navigator.storage?.persist?.().catch(() => {});
  const cache = await caches.open('tiles');
  let done = 0, failed = 0, next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < urls.length) {
      const url = urls[next++];
      try {
        if (!await cache.match(url)) {
          const res = await fetch(url);
          if (!res.ok) throw 0;
          await cache.put(url, res);
        }
      } catch { failed++; }
      status.textContent = `Guardando mapa: ${++done} de ${urls.length}`;
    }
  }));
  status.textContent = 'Guardando el clima…';
  let weatherOk = true;
  try {
    const ele = at.ele ?? await heightAt(at.lon, at.lat);
    await fetchForecast({ lon: at.lon, lat: at.lat, ele });
  } catch { weatherOk = false; }
  status.innerHTML = `${failed ? `⚠ Faltaron ${failed} partes del mapa. Vuelve a apretar con buena señal.` : '✔ Relieve, curvas y pendientes guardados.'}<br>
    ${route.length > 1 ? '✔ Ruta guardada.' : '⚠ No hay ruta elegida.'}<br>${weatherOk ? '✔ Clima guardado.' : '⚠ No se pudo guardar el clima.'}<br><br>
    El fondo topográfico se guarda solo donde lo hayas mirado: recorre y acerca tu ruta en el mapa.<br><br>
    <b>Antes de salir, pon el modo avión, cierra la app y ábrela para comprobar.</b> El GPS funciona sin señal.`;
}
$('#keep').onclick = saveOffline;

// Al abrir, vuelven la ruta, los senderos y las banderas, con o sin señal.
function restore() {
  if (!map.getSource('route')) return map.once('styledata', restore);
  try {
    const pts = JSON.parse(localStorage.route || '[]');
    if (pts.length > 1) drawRoute(pts, false);
    if (localStorage.trails) map.getSource('trails').setData(JSON.parse(localStorage.trails));
  } catch {}
  drawFlags();
  drawGrid();
}
restore();
