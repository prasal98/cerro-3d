// Cálculos puros (sin DOM). Un punto es [lon, lat, ele].
const Geo = {
  dist(a, b) {
    const r = Math.PI / 180, dLat = (b[1] - a[1]) * r, dLon = (b[0] - a[0]) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLon / 2) ** 2;
    return 12742000 * Math.asin(Math.sqrt(h));
  },
  // Desnivel con umbral de 5 m para no sumar el ruido; pendiente en tramos de 50 m o más.
  stats(pts) {
    let d = 0, up = 0, down = 0, max = 0, ref = null, anchor = null, anchorD = 0;
    const profile = [];
    pts.forEach((p, i) => {
      if (i) d += Geo.dist(pts[i - 1], p);
      const e = p[2];
      if (!Number.isFinite(e)) return;
      profile.push([d, e]);
      if (ref === null) { ref = e; anchor = e; anchorD = d; return; }
      if (e - ref >= 5) { up += e - ref; ref = e; } else if (ref - e >= 5) { down += ref - e; ref = e; }
      if (d - anchorD >= 50) {
        max = Math.max(max, Math.atan(Math.abs(e - anchor) / (d - anchorD)) * 180 / Math.PI);
        anchor = e; anchorD = d;
      }
    });
    const eles = profile.map(p => p[1]);
    return { km: d / 1000, up, down, maxSlope: max, profile,
      min: eles.length ? Math.min(...eles) : null, max: eles.length ? Math.max(...eles) : null,
      // Regla de Naismith: 5 km/h más 1 hora por cada 600 m de subida.
      hours: d / 5000 + up / 600 };
  },
  // Puesta de sol (ecuación NOAA simplificada). Devuelve Date o null.
  sunset(date, lat, lon) {
    const r = Math.PI / 180;
    const day = Math.floor((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(date.getFullYear(), 0, 0)) / 864e5);
    const g = 2 * Math.PI / 365 * (day - 1);
    const eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
    const dec = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g);
    const c = Math.cos(90.833 * r) / (Math.cos(lat * r) * Math.cos(dec)) - Math.tan(lat * r) * Math.tan(dec);
    if (c < -1 || c > 1) return null;
    const min = 720 - 4 * (lon - Math.acos(c) / r) - eq;
    return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) + min * 6e4);
  },
  // Pendiente y orientación a partir de las alturas al norte, sur, este y oeste, a "d" metros.
  slopeAspect(n, s, e, w, d) {
    const dx = (e - w) / (2 * d), dy = (n - s) / (2 * d);
    const slope = Math.atan(Math.hypot(dx, dy)) * 180 / Math.PI;
    return { slope, aspect: slope < 3 ? null : (Math.atan2(-dx, -dy) * 180 / Math.PI + 360) % 360 };
  },
  // Resume por día el pronóstico horario de Open-Meteo.
  daily(h) {
    const days = new Map();
    h.time.forEach((t, i) => { const k = t.slice(0, 10); if (!days.has(k)) days.set(k, []); days.get(k).push(i); });
    return [...days].map(([date, ix]) => {
      const v = key => ix.map(i => h[key][i]).filter(x => x != null);
      const lo = a => a.length ? Math.min(...a) : null, hi = a => a.length ? Math.max(...a) : null;
      const sum = a => a.length ? a.reduce((x, y) => x + y, 0) : null;
      return { date, tmin: lo(v('temperature_2m')), tmax: hi(v('temperature_2m')), wind: hi(v('wind_speed_10m')),
        gust: hi(v('wind_gusts_10m')), rain: sum(v('precipitation')), snow: sum(v('snowfall')),
        iso0min: lo(v('freezing_level_height')), iso0max: hi(v('freezing_level_height')) };
    });
  },
  // Grados, minutos y segundos: paralelo (latitud) y meridiano (longitud).
  dms(v, pos, neg) {
    const t = Math.round(Math.abs(v) * 3600);
    return `${Math.floor(t / 3600)}°${String(Math.floor(t / 60) % 60).padStart(2, '0')}'${String(t % 60).padStart(2, '0')}"${v < 0 ? neg : pos}`;
  },
  // Dígito verificador del RUT (módulo 11).
  rutOk(rut) {
    const r = String(rut).replace(/[.\s-]/g, '').toUpperCase();
    if (!/^\d{6,8}[\dK]$/.test(r)) return false;
    let sum = 0, f = 2;
    for (let i = r.length - 2; i >= 0; i--) { sum += r[i] * f; f = f === 7 ? 2 : f + 1; }
    const v = 11 - sum % 11;
    return r.at(-1) === (v === 11 ? '0' : v === 10 ? 'K' : String(v));
  },
  toGPX(pts, flags = []) {
    return '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Cerro3D" xmlns="http://www.topografix.com/GPX/1/1">' +
      flags.map((f, i) => `<wpt lat="${f.lat}" lon="${f.lon}">${Number.isFinite(f.ele) ? `<ele>${f.ele.toFixed(1)}</ele>` : ''}<name>Bandera ${i + 1}</name></wpt>`).join('') +
      '<trk><trkseg>' +
      pts.map(p => `<trkpt lat="${p[1]}" lon="${p[0]}">${Number.isFinite(p[2]) ? `<ele>${p[2].toFixed(1)}</ele>` : ''}</trkpt>`).join('') +
      '</trkseg></trk></gpx>';
  }
};
if (typeof module !== 'undefined') module.exports = Geo;
