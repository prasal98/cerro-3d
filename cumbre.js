/* Registro de cumbres: se desbloquea con el GPS y guarda nombre, fecha, relato y foto */
const RADIUS = 100; // metros desde la cumbre
let unlocked = null, summits = [], flagsUp = [];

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

// Cumbre en la que se está ahora, según el GPS.
function summitHere() {
  if (!me || me.accuracy > 50) return null;
  const pos = [me.longitude, me.latitude];
  const near = peaks.map(p => ({ ...p, d: Geo.dist(pos, [p.lon, p.lat]) })).filter(p => p.d <= RADIUS).sort((a, b) => a.d - b.d)[0];
  if (near) return near;
  if (spot && Geo.dist(pos, [spot.lon, spot.lat]) <= RADIUS) {
    const peak = nearPeak(spot);
    return { name: peak?.name || plan.cerro || 'Cumbre', ele: peak?.ele || spot.ele, lat: spot.lat, lon: spot.lon };
  }
  return null;
}
function checkSummit() {
  const here = summitHere();
  if (here && !unlocked) {
    unlocked = here;
    $('#summit').classList.add('gold');
    navigator.vibrate?.([200, 100, 200, 100, 400]);
    say(`🏔 ¡Cumbre desbloqueada: ${here.name}! Toca «Cumbre».`);
  } else if (here) unlocked = here;
}

function summitPanel() {
  startGPS();
  checkSummit();
  const target = spot && (nearPeak(spot) || spot);
  let status;
  if (unlocked) status = `<img src="logo.png" alt="" style="width:120px"><h3>¡Cumbre desbloqueada!</h3><p><b id="sname"></b></p><button id="register">Poner el banderín del club</button>`;
  else {
    const far = me && target ? Geo.dist([me.longitude, me.latitude], [target.lon, target.lat]) : null;
    status = `<h3>🔒 Cumbre</h3><p>El banderín se desbloquea a menos de ${RADIUS} m de una cumbre, con GPS.${far === null ? '' : ` Te faltan ${km(far)} en línea recta.`}</p>
      <button id="manual">Registrar sin GPS</button>`;
  }
  panel(status + '<button id="mine">Mis cumbres</button>');
  if (unlocked) {
    $('#sname').textContent = `${unlocked.name}${unlocked.ele ? ` · ${Math.round(unlocked.ele)} m` : ''}`;
    $('#register').onclick = () => summitForm(unlocked, true);
  } else $('#manual').onclick = () => {
    if (!target) return say('Primero toca en el mapa la cumbre que quieres registrar.');
    summitForm({ name: nearPeak(spot)?.name || plan.cerro || 'Cumbre', ele: nearPeak(spot)?.ele || spot.ele, lat: target.lat, lon: target.lon }, false);
  };
  $('#mine').onclick = listSummits;
}
$('#summit').onclick = summitPanel;

function summitForm(peak, gps) {
  const today = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  panel(`<h3>Banderín de cumbre</h3><label>Cumbre<br><input id="cpeak"></label><label>Tu nombre<br><input id="cname"></label>
    <label>Fecha<br><input type="date" id="cdate"></label><label>Relato breve<br><textarea id="cstory" rows="4" maxlength="600"></textarea></label>
    <label>Foto de cumbre<br><input type="file" id="cphoto" accept="image/*"></label><button id="csave">Guardar en mi registro</button>`);
  $('#panel').scrollTop = 0;
  $('#cpeak').value = peak.name;
  $('#cname').value = localStorage.socio || '';
  $('#cdate').value = today;
  $('#csave').onclick = async () => {
    const name = $('#cname').value.trim(), title = $('#cpeak').value.trim(), file = $('#cphoto').files[0];
    if (!name || !title) return say('Faltan tu nombre o el de la cumbre.');
    $('#csave').disabled = true;
    try {
      const entry = { id: Date.now(), peak: title, ele: peak.ele ?? null, lat: peak.lat, lon: peak.lon, gps, name,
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
  line(longDate(e.date), 270, 36);
  line(e.gps ? '✔ Verificada con GPS' : 'Registro sin verificación GPS', 325, 28);
  return new File([await toJpeg(c)], `cumbre-${e.id}.jpg`, { type: 'image/jpeg' });
}
async function showSummit(e) {
  panel('<div id="card"></div>');
  $('#panel').scrollTop = 0;
  const file = await card(e);
  const img = Object.assign(new Image(), { src: URL.createObjectURL(file), style: 'width:100%' });
  const story = Object.assign(document.createElement('p'), { textContent: e.story });
  const text = `🏔 ${e.name} hizo cumbre en ${e.peak}${e.ele ? ` (${Math.round(e.ele)} m)` : ''} el ${longDate(e.date)}.\n${e.story}\nClub Andino Águila Azul`;
  const download = () => {
    Object.assign(document.createElement('a'), { href: img.src, download: file.name }).click();
    say('Imagen descargada. Adjúntala en WhatsApp o en el correo.');
  };
  const send = button('Enviar al club (WhatsApp o correo)', () => {
    navigator.clipboard?.writeText(plan.correo ? plan.correo : text).catch(() => {});
    if (!navigator.canShare?.({ files: [file] })) return download();
    navigator.share({ files: [file], title: `Cumbre ${e.peak}`, text }).catch(err => { if (err.name !== 'AbortError') download(); });
  });
  const mail = Object.assign(document.createElement('label'), { textContent: 'Correo del club (queda copiado al enviar)' });
  const input = Object.assign(document.createElement('input'), { type: 'email', value: plan.correo || '' });
  input.oninput = () => { plan.correo = input.value; savePlan(); };
  mail.append(document.createElement('br'), input);
  const del = button('Borrar', async () => {
    if (!confirm('¿Borrar este registro y su foto?')) return;
    await store('readwrite', s => s.delete(e.id));
    await loadSummits();
    listSummits();
  });
  $('#card')?.append(img, story, mail, send, button('Descargar imagen', download), button('Mis cumbres', listSummits), del);
}
function listSummits() {
  panel('<h3>Mis cumbres</h3><div id="list"></div>');
  if (!summits.length) $('#list').textContent = 'Todavía no hay cumbres registradas.';
  summits.slice().sort((a, b) => b.date.localeCompare(a.date)).forEach(e =>
    $('#list').append(button(`${e.peak} · ${longDate(e.date)} · ${e.name}`, () => showSummit(e))));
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
