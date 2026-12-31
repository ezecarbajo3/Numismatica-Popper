/**
 * Numismática Popper — manda los pedidos de la página desde el Gmail de la tienda.
 *
 * Va pegado en https://script.google.com con la cuenta de la tienda y publicado
 * como "Aplicación web" (Ejecutar como: Yo · Acceso: Cualquier usuario). La
 * dirección que da Google (termina en /exec) va en GMAIL_ENDPOINT de cart.js.
 *
 * Solo escribe a DESTINO, nunca a la dirección que pone el visitante: así nadie
 * puede usarlo para mandar mails a terceros.
 */
var DESTINO = 'numismaticapopper@gmail.com';
var MAX_LETRAS = 60000;

function doPost(e) {
  try {
    var crudo = (e && e.postData && e.postData.contents) || '';
    if (!crudo || crudo.length > MAX_LETRAS) return responder(false, 'pedido vacío o muy largo');
    var p = JSON.parse(crudo);
    var numero = String(p['Pedido N°'] || '');
    if (p._honey || !/^POP-\d{6}-[A-Z0-9]{4}$/.test(numero) || !p.Nombre) return responder(false, 'pedido inválido');

    // Si la página reintenta, el mismo pedido no llega dos veces.
    var candado = LockService.getScriptLock();
    candado.waitLock(10000);
    try {
      var cache = CacheService.getScriptCache();
      if (cache.get(numero)) return responder(true, 'ya enviado');
      var correo = {
        to: DESTINO,
        subject: String(p._subject || numero).replace(/[\r\n]+/g, ' ').slice(0, 240),
        body: enTexto(p),
        htmlBody: enTabla(p),
        name: 'Pedidos de la página',
      };
      if (/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(p.email || '')) correo.replyTo = p.email;
      MailApp.sendEmail(correo);
      cache.put(numero, '1', 21600);
    } finally {
      candado.releaseLock();
    }
    return responder(true, 'enviado');
  } catch (err) {
    console.error(err);
    return responder(false, 'error');
  }
}

/** Abrir la dirección en el navegador muestra que está funcionando. */
function doGet() {
  return responder(true, 'Pedidos de Numismática Popper: funcionando');
}

/** Ejecutar una vez a mano: Google pide el permiso y llega un mail de prueba. */
function probar() {
  MailApp.sendEmail(DESTINO, '[PRUEBA] Pedidos de la página', 'Si leés esto, el envío desde el Gmail de la tienda funciona.');
}

function campos(p) {
  return Object.keys(p).filter(function (k) { return k.charAt(0) !== '_'; });
}

function enTexto(p) {
  return campos(p).map(function (k) { return k + ': ' + p[k]; }).join('\n');
}

function escapar(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function enTabla(p) {
  var filas = campos(p).map(function (k) {
    var v = String(p[k]);
    var celda = /^https:\/\/mail\.google\.com\//.test(v)
      ? '<a href="' + escapar(v) + '">Abrir Gmail con el mail listo</a>'
      : escapar(v);
    return '<tr><td style="padding:8px;border:1px solid #ddd;font-weight:bold;vertical-align:top">' + escapar(k) +
      '</td><td style="padding:8px;border:1px solid #ddd">' + celda + '</td></tr>';
  });
  return '<table style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px">' + filas.join('') + '</table>';
}

function responder(ok, mensaje) {
  return ContentService.createTextOutput(JSON.stringify({ success: ok, message: mensaje }))
    .setMimeType(ContentService.MimeType.JSON);
}
