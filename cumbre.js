/* Registro de cumbres: nombre, fecha, hora, relato y foto (opcional). No necesita GPS. */
let summits = [], flagsUp = [];
// Dirección del programa del club en Google (registro-drive.gs). Vacía hasta que se publique.
const CLUB_URL = '';
const clubUrl = () => CLUB_URL || localStorage.clubUrl || '';

const base64 = blob => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(r.result.split(',')[1]);
  r.onerror = () => no(r.error);
  r.readAsDataURL(blob);
});
// Anota la cumbre en la planilla del Drive del club.
async function upload(e) {
  const url = clubUrl();
  if (!url) return say('Falta conectar el registro del club: pega abajo su dirección.');
  const key = localStorage.clubKey || prompt('Clave del club para el registro:', '');
  if (!key) return;
  say('Subiendo al registro del club…');
  try {
    const res = await fetch(url, { method: 'POST', body: JSON.stringify({ clave: key, codigo: `C${e.id}`, cumbre: e.peak, altura: e.ele ? Math.round(e.ele) : '',
      socio: e.name, fecha: e.date, hora: e.hour, relato: e.story, foto: e.photo ? await base64(e.photo) : '' }) });
    const answer = await res.json();
    if (!answer.ok) {
      if (answer.error === 'clave') localStorage.removeItem('clubKey');
      return say(answer.error === 'clave' ? 'La clave no es correcta. Vuelve a intentar.' : 'El registro del club no pudo guardar. Intenta más tarde.');
    }
    localStorage.clubKey = key;
    e.sent = true;
    await store('readwrite', s => s.put(e));
    await loadSummits();
    say('✔ Quedó anotada en el registro del club.');
  } catch {
    say('No se pudo subir. Tu registro sigue en el teléfono: reintenta con señal.');
  }
}

const db = new Promise((ok, no) => {
  const r = indexedDB.open('cerro3d', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('cumbres', { keyPath: 'id' });
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
async function store(mode, work) {
  const t = (await db).transaction('cumbres', mode), req = work(t.objectStore('cumbres'));
  return new Promise((ok, no) => { t.oncomplete = () => ok(req.result); t.onerror = t.onabort = () => no(t.error); });
}

// La cumbre elegida; si no hay, el punto más alto de la ruta o el centro del mapa.
function chosenSummit() {
  if (spot) {
    const peak = nearPeak(spot);
    return { name: peak?.name || plan.cerro || '', ele: peak?.ele || spot.ele, lat: spot.lat, lon: spot.lon };
  }
  const top = route.reduce((a, p) => !a || (p[2] || 0) > (a[2] || 0) ? p : a, null);
  const c = map.getCenter(), lon = top ? top[0] : c.lng, lat = top ? top[1] : c.lat;
  const peak = nearPeak({ lon, lat });
  return { name: peak?.name || plan.cerro || '', ele: peak?.ele || top?.[2] || null, lat, lon };
}
function summitPanel() {
  const ready = route.length > 1;
  panel(`<img src="logo.png" alt="" style="width:120px"><h3>Cumbre</h3>` +
    (ready ? '<p>Cuando llegues arriba, desbloquéala y pon el banderín del club.</p><button id="register">🏔 Desbloquear cumbre</button>'
      : '<p>Primero elige o crea una ruta: ahí aparece «Desbloquear cumbre».</p>') + '<button id="mine">Registro de cumbres</button>');
  if (ready) $('#register').onclick = () => summitForm(chosenSummit());
  $('#mine').onclick = listSummits;
}
$('#summit').onclick = summitPanel;

function summitForm(peak) {
  const local = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString();
  const today = local.slice(0, 10), hour = local.slice(11, 16);
  panel(`<h3>Banderín de cumbre</h3><label>Cumbre<br><input id="cpeak"></label><label>Tu nombre<br><input id="cname"></label>
    <label>Fecha<br><input type="date" id="cdate"></label><label>Hora de cumbre<br><input type="time" id="chour"></label><label>Relato breve<br><textarea id="cstory" rows="4" maxlength="600"></textarea></label>
    <label>Foto de cumbre (si quieres)<br><input type="file" id="cphoto" accept="image/*"></label><button id="csave">Guardar mi registro</button>`);
  $('#panel').scrollTop = 0;
  $('#cpeak').value = peak.name;
  $('#cname').value = localStorage.socio || '';
  $('#cdate').value = today;
  $('#chour').value = hour;
  $('#csave').onclick = async () => {
    const name = $('#cname').value.trim(), title = $('#cpeak').value.trim(), file = $('#cphoto').files[0];
    if (!name || !title) return say('Faltan tu nombre o el de la cumbre.');
    $('#csave').disabled = true;
    try {
      const entry = { id: Date.now(), peak: title, ele: peak.ele ?? null, lat: peak.lat, lon: peak.lon, name, hour: $('#chour').value || hour,
        date: $('#cdate').value || today, story: $('#cstory').value.trim(), photo: file ? await shrink(file) : null };
      await store('readwrite', s => s.put(entry));
      localStorage.socio = name;
      navigator.storage?.persist?.().catch(() => {});
      await loadSummits();
      showSummit(entry);
    } catch {
      $('#csave').disabled = false;
      say('No se pudo guardar. Prueba con otra foto.');
    }
  };
}
const toJpeg = canvas => new Promise((ok, no) => canvas.toBlob(b => b ? ok(b) : no(new Error('imagen')), 'image/jpeg', 0.85));
async function shrink(file) {
  const img = await createImageBitmap(file), k = Math.min(1, 1600 / Math.max(img.width, img.height));
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return toJpeg(c);
}
const longDate = d => new Date(d + 'T12:00').toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' });

// Imagen para compartir: la foto con el banderín del club debajo.
async function card(e) {
  const photo = e.photo ? await createImageBitmap(e.photo) : null, logo = new Image();
  logo.src = 'logo.png';
  await logo.decode();
  const W = 1080, H = photo ? Math.round(Math.min(1350, W * photo.height / photo.width)) : 0;
  const c = Object.assign(document.createElement('canvas'), { width: W, height: H + 360 }), g = c.getContext('2d');
  g.fillStyle = '#f7f7f7';
  g.fillRect(0, 0, W, c.height);
  if (photo) {
    const k = Math.max(W / photo.width, H / photo.height);
    g.save(); g.beginPath(); g.rect(0, 0, W, H); g.clip();
    g.drawImage(photo, (W - photo.width * k) / 2, (H - photo.height * k) / 2, photo.width * k, photo.height * k);
    g.restore();
  }
  g.drawImage(logo, 30, H + 60, 260, 260 * logo.height / logo.width);
  g.fillStyle = '#0b2257';
  const line = (text, y, size, bold) => { g.font = `${bold ? 'bold ' : ''}${size}px system-ui, sans-serif`; g.fillText(text, 330, H + y, W - 360); };
  line('CUMBRE', 75, 34, true);
  line(`${e.peak}${e.ele ? ` · ${Math.round(e.ele)} m` : ''}`, 145, 58, true);
  line(e.name, 215, 44);
  line(`${longDate(e.date)} · ${e.hour} h`, 270, 36);
  return new File([await toJpeg(c)], `cumbre-${e.id}.jpg`, { type: 'image/jpeg' });
}
async function showSummit(e) {
  panel('<div id="card"></div>');
  $('#panel').scrollTop = 0;
  const file = await card(e);
  const img = Object.assign(new Image(), { src: URL.createObjectURL(file), style: 'width:100%' });
  const story = Object.assign(document.createElement('p'), { textContent: e.story });
  const text = `🏔 ${e.name} hizo cumbre en ${e.peak}${e.ele ? ` (${Math.round(e.ele)} m)` : ''} el ${longDate(e.date)} a las ${e.hour} h.\n${e.story}\nClub Andino Águila Azul`;
  const download = () => {
    Object.assign(document.createElement('a'), { href: img.src, download: file.name }).click();
    say('Imagen descargada. Adjúntala en WhatsApp o en el correo.');
  };
  const toDrive = button(e.sent ? '✔ Ya está en el registro del club' : '☁ Subir al registro del club', () => upload(e));
  const link = Object.assign(document.createElement('label'), { textContent: 'Dirección del registro del club' });
  const linkInput = Object.assign(document.createElement('input'), { type: 'url', value: localStorage.clubUrl || '' });
  linkInput.oninput = () => { localStorage.clubUrl = linkInput.value.trim().startsWith('https://script.google.com/') ? linkInput.value.trim() : ''; };
  link.append(document.createElement('br'), linkInput);
  const send = button('Enviar al directorio del club', () => {
    if (clubUrl() && !e.sent) upload(e);
    navigator.clipboard?.writeText(plan.correo ? plan.correo : text).catch(() => {});
    if (!navigator.canShare?.({ files: [file] })) return download();
    navigator.share({ files: [file], title: `Cumbre ${e.peak}`, text }).catch(err => { if (err.name !== 'AbortError') download(); });
  });
  const mail = Object.assign(document.createElement('label'), { textContent: 'Correo del directorio (queda copiado al enviar)' });
  const input = Object.assign(document.createElement('input'), { type: 'email', value: plan.correo || '' });
  input.oninput = () => { plan.correo = input.value; savePlan(); };
  mail.append(document.createElement('br'), input);
  const del = button('Borrar', async () => {
    if (!confirm('¿Borrar este registro y su foto?')) return;
    await store('readwrite', s => s.delete(e.id));
    await loadSummits();
    listSummits();
  });
  const byMail = button('Correo al directorio (solo texto)', () => {
    if (!plan.correo) return say('Escribe el correo del directorio.');
    location.href = `mailto:${encodeURIComponent(plan.correo).replace('%40', '@')}?subject=${encodeURIComponent('Registro de cumbre: ' + e.peak)}&body=${encodeURIComponent(text.replace(/\n/g, '\r\n'))}`;
  });
  $('#card')?.append(img, story, toDrive, ...(CLUB_URL ? [] : [link]), mail, send, byMail, button('Descargar imagen', download), button('Registro de cumbres', listSummits), del);
}
function listSummits() {
  panel('<h3>Registro de cumbres</h3><div id="list"></div>');
  if (!summits.length) $('#list').textContent = 'Todavía no hay cumbres registradas.';
  summits.slice().sort((a, b) => b.date.localeCompare(a.date)).forEach(e =>
    $('#list').append(button(`${e.sent ? '☁ ' : ''}${e.peak} · ${longDate(e.date)} · ${e.name}`, () => showSummit(e))));
}
// Banderín del club sobre cada cumbre registrada.
async function loadSummits() {
  try { summits = await store('readonly', s => s.getAll()); } catch { return; }
  flagsUp.forEach(m => m.remove());
  flagsUp = summits.map(e => {
    const el = Object.assign(document.createElement('div'), { className: 'pennant' });
    el.append(Object.assign(new Image(), { src: 'logo.png', alt: `Cumbre ${e.peak}` }));
    el.onclick = ev => { ev.stopPropagation(); showSummit(e); };
    return new maplibregl.Marker({ element: el, anchor: 'bottom-left' }).setLngLat([e.lon, e.lat]).addTo(map);
  });
}
loadSummits();

/* Banderín del club en la cumbre de la ruta elegida: tocarlo abre el registro */
let goal = null;
window.routeFlag = pts => {
  goal?.remove();
  goal = null;
  if (pts.length < 2) return;
  // El punto más alto del trazado; si hay una cumbre con nombre al lado, se usa su posición.
  const top = pts.reduce((a, p) => (p[2] || 0) > (a[2] || 0) ? p : a, pts.at(-1));
  const peak = nearPeak({ lon: top[0], lat: top[1] });
  const at = peak || { name: plan.cerro || '', ele: top[2] || null, lon: top[0], lat: top[1] };
  const el = Object.assign(document.createElement('div'), { className: 'pennant goal' });
  el.append(Object.assign(new Image(), { src: 'logo.png', alt: 'Banderín del club: registrar cumbre' }));
  el.onclick = ev => {
    ev.stopPropagation();
    panel('<img src="logo.png" alt="" style="width:120px"><h3 id="gname"></h3><p>Cuando llegues arriba, pon tu banderín.</p><button id="register">🏔 Desbloquear cumbre</button><button id="mine">Registro de cumbres</button>');
    $('#gname').textContent = at.name || 'Cumbre';
    $('#register').onclick = () => summitForm(at);
    $('#mine').onclick = listSummits;
  };
  goal = new maplibregl.Marker({ element: el, anchor: 'bottom-left' }).setLngLat([at.lon, at.lat]).addTo(map);
};
window.routeFlag(route);
