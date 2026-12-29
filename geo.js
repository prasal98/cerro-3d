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
  // Intercala puntos cada "step" metros (0 = no intercalar) y no pasa de "max" puntos.
  resample(pts, step, max) {
    const out = [];
    pts.forEach((p, i) => {
      if (i && step) {
        const a = pts[i - 1], n = Math.floor(Geo.dist(a, p) / step);
        for (let j = 1; j < n; j++) out.push([a[0] + (p[0] - a[0]) * j / n, a[1] + (p[1] - a[1]) * j / n]);
      }
      out.push(p);
    });
    if (out.length <= max) return out;
    return Array.from({ length: max }, (_, i) => out[Math.round(i * (out.length - 1) / (max - 1))]);
  },
  // Une los tramos que comparten un extremo.
  chain(segments) {
    const rest = segments.filter(s => s.length > 1).map(s => s.slice()), out = [];
    const same = (a, b) => a[0] === b[0] && a[1] === b[1];
    while (rest.length) {
      let line = rest.shift(), joined = true;
      while (joined) {
        joined = false;
        for (let i = 0; i < rest.length; i++) {
          let s = rest[i];
          if (same(line.at(-1), s[0])) line = line.concat(s.slice(1));
          else if (same(line.at(-1), s.at(-1))) line = line.concat(s.slice().reverse().slice(1));
          else if (same(line[0], s.at(-1))) line = s.concat(line.slice(1));
          else if (same(line[0], s[0])) line = s.slice().reverse().concat(line.slice(1));
          else continue;
          rest.splice(i, 1); joined = true; break;
        }
      }
      out.push(line);
    }
    return out;
  },
  // Rutas de senderismo y senderos con nombre a partir de la respuesta de Overpass.
  osmRoutes(elements) {
    const groups = new Map();
    for (const e of elements) {
      if (e.type !== 'way' && e.type !== 'relation') continue;
      const name = e.tags?.name || (e.type === 'relation' ? e.tags?.ref || 'Ruta sin nombre' : null);
      if (!name) continue;
      const ways = e.type === 'relation' ? (e.members || []).filter(m => m.type === 'way' && m.geometry) : [e];
      const key = e.type === 'relation' ? `r${e.id}` : `w${name}`;
      const g = groups.get(key) || { name, segments: [] };
      ways.forEach(w => g.segments.push(w.geometry.map(p => [p.lon, p.lat])));
      groups.set(key, g);
    }
    return [...groups.values()].map(g => {
      const parts = Geo.chain(g.segments);
      return { name: g.name, parts, km: parts.reduce((t, l) => t + l.reduce((s, p, i) => i ? s + Geo.dist(l[i - 1], p) : 0, 0), 0) / 1000 };
    }).filter(r => r.parts.length).sort((a, b) => b.km - a.km).slice(0, 20);
  },
  // Caminos por los senderos mapeados desde un acceso (camino vehicular) hasta la cumbre.
  trailRoutes(ways, target) {
    const nodes = new Map(), road = new Set();
    const node = p => {
      const k = `${p.lon},${p.lat}`;
      if (!nodes.has(k)) nodes.set(k, { k, p: [p.lon, p.lat], next: [] });
      return nodes.get(k);
    };
    for (const w of ways) {
      if (w.type !== 'way' || !w.geometry) continue;
      const isRoad = !/^(path|footway|track|steps|bridleway)$/.test(w.tags?.highway);
      w.geometry.forEach((g, i) => {
        const b = node(g);
        if (isRoad) road.add(b.k);
        if (!i) return;
        const a = node(w.geometry[i - 1]), d = Geo.dist(a.p, b.p);
        a.next.push([b, d]); b.next.push([a, d]);
      });
    }
    let top = null, gap = 500; // el sendero debe llegar a menos de 500 m de la cumbre
    for (const n of nodes.values()) {
      if (road.has(n.k)) continue;
      const d = Geo.dist(n.p, target);
      if (d < gap) { gap = d; top = n; }
    }
    if (!top) return [];
    // Dijkstra desde la cumbre; al tocar un camino vehicular se detiene esa rama.
    const best = new Map([[top.k, 0]]), from = new Map(), done = new Set(), heap = [[0, top]], access = [];
    const push = item => {
      let i = heap.push(item) - 1;
      while (i && heap[(i - 1) >> 1][0] > item[0]) { heap[i] = heap[(i - 1) >> 1]; i = (i - 1) >> 1; }
      heap[i] = item;
    };
    const pop = () => {
      const first = heap[0], last = heap.pop();
      if (heap.length) {
        let i = 0;
        for (;;) {
          let c = 2 * i + 1;
          if (c >= heap.length) break;
          if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
          if (heap[c][0] >= last[0]) break;
          heap[i] = heap[c]; i = c;
        }
        heap[i] = last;
      }
      return first;
    };
    let far = [0, top];
    while (heap.length) {
      const [d, n] = pop();
      if (done.has(n.k)) continue;
      done.add(n.k);
      if (road.has(n.k)) { access.push([d, n]); continue; }
      if (d > far[0]) far = [d, n];
      for (const [m, len] of n.next) {
        if (d + len < (best.get(m.k) ?? Infinity)) { best.set(m.k, d + len); from.set(m.k, n); push([d + len, m]); }
      }
    }
    const chosen = [];
    for (const a of access) {
      if (chosen.every(c => Geo.dist(c[1].p, a[1].p) > 700)) chosen.push(a);
      if (chosen.length === 3) break;
    }
    const fromRoad = chosen.length > 0;
    if (!fromRoad && far[0] > 200) chosen.push(far);
    return chosen.map(([d, n]) => {
      const coords = [n.p];
      while (from.has(n.k)) { n = from.get(n.k); coords.push(n.p); }
      return { coords, km: d / 1000, gap, fromRoad };
    });
  },
  // Avance sobre una ruta: metros recorridos, distancia al trazado y subida que queda.
  // "prev" evita saltar de la ida a la vuelta cuando pasan por el mismo lugar.
  progress(route, pos, prev = 0) {
    const kx = 111320 * Math.cos(pos[1] * Math.PI / 180), ky = 111320, spots = [];
    let done = 0;
    for (let i = 1; i < route.length; i++) {
      const a = route[i - 1], b = route[i], len = Geo.dist(a, b);
      const bx = (b[0] - a[0]) * kx, by = (b[1] - a[1]) * ky, px = (pos[0] - a[0]) * kx, py = (pos[1] - a[1]) * ky;
      const t = Math.max(0, Math.min(1, (px * bx + py * by) / (bx * bx + by * by || 1)));
      spots.push({ off: Math.hypot(px - t * bx, py - t * by), done: done + t * len, i });
      done += len;
    }
    const min = Math.min(...spots.map(s => s.off));
    const best = spots.filter(s => s.off <= min + 20).sort((a, b) => Math.abs(a.done - prev) - Math.abs(b.done - prev))[0];
    const rest = route.slice(best.i).filter(p => Number.isFinite(p[2]));
    return { done: best.done, total: done, off: best.off, up: rest.length > 1 ? Geo.stats(rest).up : null };
  },
  // Texto CSV para Excel en español (separado por punto y coma).
  csv(rows) {
    const cell = v => {
      let t = String(v ?? '');
      // Evita que Excel tome un dato como fórmula o convierta un teléfono en número.
      if (/^[=+\-@]/.test(t) || /^\d{8,}$/.test(t)) t = '\t' + t;
      return `"${t.replace(/"/g, '""')}"`;
    };
    return '\ufeff' + rows.map(r => r.map(cell).join(';')).join('\r\n');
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
