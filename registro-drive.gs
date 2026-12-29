/* Registro de cumbres del club en Google Drive (se pega en script.google.com).
   1. Cambia la CLAVE por una que solo conozcan los socios.
   2. Ejecuta "configurar" una vez y acepta los permisos.
   3. Implementar > Nueva implementación > Aplicación web
      Ejecutar como: Yo.  Quién tiene acceso: Cualquier persona. */
const CLAVE = 'CAMBIAR';

function configurar() {
  const r = recursos();
  Logger.log('Planilla: ' + r.hoja.getParent().getUrl());
  Logger.log('Carpeta de fotos: ' + r.carpeta.getUrl());
}

function recursos() {
  const p = PropertiesService.getScriptProperties();
  let libro, carpeta;
  if (p.getProperty('libro')) libro = SpreadsheetApp.openById(p.getProperty('libro'));
  else {
    libro = SpreadsheetApp.create('Registro de cumbres - Club Andino Águila Azul');
    libro.getSheets()[0].appendRow(['Código', 'Cumbre', 'Altura (m)', 'Socio', 'Fecha', 'Hora', 'Relato', 'Foto', 'Recibido']);
    p.setProperty('libro', libro.getId());
  }
  if (p.getProperty('carpeta')) carpeta = DriveApp.getFolderById(p.getProperty('carpeta'));
  else {
    carpeta = DriveApp.createFolder('Fotos de cumbres');
    p.setProperty('carpeta', carpeta.getId());
  }
  return { hoja: libro.getSheets()[0], carpeta: carpeta };
}

const responder = obj => ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
// Impide que un texto se ejecute como fórmula en la planilla.
const texto = v => { const t = String(v == null ? '' : v).slice(0, 1000); return /^[=+\-@]/.test(t) ? "'" + t : t; };

function doPost(e) {
  const candado = LockService.getScriptLock();
  candado.waitLock(20000);
  try {
    const d = JSON.parse(e.postData.contents);
    if (CLAVE === 'CAMBIAR' || d.clave !== CLAVE) return responder({ ok: false, error: 'clave' });
    if (!d.cumbre || !d.socio || String(d.foto || '').length > 7000000) return responder({ ok: false, error: 'datos' });
    const r = recursos(), codigo = texto(d.codigo);
    const filas = r.hoja.getDataRange().getValues();
    if (filas.some(f => String(f[0]) === codigo)) return responder({ ok: true, repetido: true });
    let foto = '';
    if (d.foto) {
      const nombre = [d.fecha, d.cumbre, d.socio].join(' - ').slice(0, 150) + '.jpg';
      foto = r.carpeta.createFile(Utilities.newBlob(Utilities.base64Decode(d.foto), 'image/jpeg', nombre)).getUrl();
    }
    r.hoja.appendRow([codigo, texto(d.cumbre), Number(d.altura) || '', texto(d.socio), texto(d.fecha), texto(d.hora), texto(d.relato), foto, new Date()]);
    return responder({ ok: true });
  } catch (err) {
    return responder({ ok: false, error: 'servidor' });
  } finally {
    candado.releaseLock();
  }
}
