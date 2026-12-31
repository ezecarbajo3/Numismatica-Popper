/**
 * Pruebas del carrito: hace compras de punta a punta en un navegador de verdad.
 *
 *   npm i --no-save playwright && npx playwright install chromium   (una vez)
 *   node tests/carrito.test.js            todas
 *   node tests/carrito.test.js descuento  solo las que tengan "descuento" en el nombre
 *
 * No manda mails ni toca el catálogo: FormSubmit, la cotización, coins.json y
 * discounts.json se reemplazan por respuestas de mentira.
 */
'use strict';
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const RATE = 1500;
const PC = { viewport: { width: 1280, height: 800 } };
const CELU = { viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true };
const CHICO = { viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true };
const ACOSTADO = { viewport: { width: 667, height: 375 }, isMobile: true, hasTouch: true };

const MONEDAS = [
  { id: 'T1', title: '1 Peso 1960', country: 'Argentina', year: '1960', price: '2.5 USD', price_ars: 3800, metal: 'Níquel', grade_short: 'EX', images: ['images/T1A.jpeg'] },
  { id: 'T2', title: '5 "Francos" 1873 <b>', country: 'Francia', year: '1873', price: '60 USD', price_ars: 90000, price_ars_ref: 1500, metal: 'Plata', grade_short: 'MB', images: ['images/T2A.jpeg'], cantidad: 1 },
  { id: 'T3', title: 'Cartoncitos', country: 'Insumos', price: '1 USD', price_ars: 1500, images: ['images/T3A.jpeg'], cantidad: 5 },
  { id: 77, title: '10 Centavos 1950', country: 'Argentina', year: '1950', price: '3 USD', price_ars: 4500, images: ['images/77A.jpeg'] },
  { id: 'T4', title: '20 Pesos 1910', country: 'Argentina', year: '1910', price: 'Consultar', images: ['images/T4A.jpeg'] },
];
const CODIGOS = {
  _ayuda: 'x',
  POPPER10: { percent: 10, highPrice: { overUSD: 50, percent: 5 }, active: true, expires: '2099-01-01' },
  VIEJO: { percent: 10, active: true, expires: '2020-01-01' },
  APAGADO: { percent: 10, active: false },
};

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

function servidor() {
  return new Promise(ok => {
    const s = http.createServer((req, res) => {
      const f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
      if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': TIPOS[path.extname(f)] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(res);
    }).listen(0, '127.0.0.1', () => ok(s));
  });
}

const clon = x => JSON.parse(JSON.stringify(x));

/** Un cliente: su navegador, con el mundo exterior de mentira en `m`. */
async function cliente(browser, base, opts = {}) {
  const ctx = await browser.newContext({ ...(opts.pantalla || PC), locale: 'es-AR', reducedMotion: 'reduce', serviceWorkers: 'block' });
  const m = {
    monedas: clon(opts.monedas || MONEDAS), codigos: clon(CODIGOS), cotizacion: RATE,
    mail: 'ok', mails: [], por: [], gmail: null, errores: [], demoraMail: 0,
  };
  await ctx.route('**/*', async route => {
    const u = new URL(route.request().url());
    if (u.pathname === '/cart.js' && (opts.gmail || process.env.GMAIL)) {
      const js = fs.readFileSync(path.join(ROOT, 'cart.js'), 'utf8')
        .replace(/const GMAIL_ENDPOINT = '[^']*'/, "const GMAIL_ENDPOINT = 'https://script.google.com/macros/s/x/exec'");
      return route.fulfill({ contentType: 'text/javascript', body: js });
    }
    if (u.hostname === 'formsubmit.co' || u.hostname === 'script.google.com') {
      m.por.push(u.hostname);
      const cuerpo = route.request().postDataJSON();
      m.mails.push(cuerpo);
      if (m.demoraMail) await new Promise(r => setTimeout(r, m.demoraMail));
      const modo = u.hostname === 'script.google.com' && m.gmail ? m.gmail : typeof m.mail === 'function' ? m.mail(m.mails.length) : m.mail;
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (modo === 'ok') return route.fulfill({ headers: cors, json: { success: u.hostname === 'script.google.com' ? true : 'true' } });
      if (modo === 'rechazo') return route.fulfill({ headers: cors, json: { success: 'false', message: 'no' } });
      if (modo === 'html') return route.fulfill({ status: 503, headers: cors, contentType: 'text/html', body: '<html>Just a moment</html>' });
      if (modo === 'error500') return route.fulfill({ status: 500, headers: cors, json: { message: 'Server Error' } });
      return route.abort();
    }
    if (u.hostname === 'dolarapi.com') {
      if (m.cotizacion == null) return route.abort();
      return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { venta: m.cotizacion } });
    }
    if (u.origin !== base) return route.abort();
    if (u.pathname === '/coins.json') return m.monedas ? route.fulfill({ json: m.monedas }) : route.abort();
    if (u.pathname === '/discounts.json') return m.codigos ? route.fulfill({ json: m.codigos }) : route.abort();
    if (u.pathname.startsWith('/images')) return route.fulfill({ contentType: 'image/png', body: PIXEL });
    return route.continue();
  });
  if (opts.antes) await ctx.addInitScript(opts.antes);
  const p = await ctx.newPage();
  p.setDefaultTimeout(6000);
  p.on('pageerror', e => m.errores.push(String(e)));
  m.ctx = ctx; m.p = p; m.base = base;
  return m;
}

// ─── Pasos que hace un comprador ─────────────────────────────────────────────
const D = '#cartDrawer ';
const JUAN = { nombre: 'Juan Pérez', tel: '11 2345 6789', mail: 'juan@ejemplo.com', dni: '38123456', ciudad: 'Rosario, Santa Fe', cp: '2000', dir: 'San Martín 1234' };

async function agregar(m, ids) {
  await m.p.goto(`${m.base}/catalogo.html?ver=todo`);
  for (const id of ids) await m.p.click(`.ficha__agregar[data-coin-id="${id}"]`);
}
async function abrir(m) { await m.p.click('#floatingCartBtn'); await m.p.waitForSelector(D + '.cart-drawer__header'); }
async function aEntrega(m, ids = ['T1']) { await agregar(m, ids); await abrir(m); await m.p.click('#cartStartCheckoutBtn'); }
async function completar(m, entrega, datos = {}) {
  const d = { ...JUAN, ...datos };
  await m.p.click(`${D}label:has(input[value="${entrega}"])`);
  await m.p.fill('#inputFullName', d.nombre);
  await m.p.fill('#inputWhatsApp', d.tel);
  await m.p.fill('#inputEmail', d.mail);
  if (entrega === 'sucursal' || entrega === 'domicilio') {
    await m.p.fill('#inputDni', d.dni);
    await m.p.fill('#inputCity', d.ciudad);
    await m.p.fill('#inputCp', d.cp);
    await m.p.fill('#inputBranchOrAddress', d.dir);
  }
}
async function seguir(m) { await m.p.click('#checkoutSubmitBtn'); }
async function aPago(m, ids, entrega = 'parque', datos) {
  await aEntrega(m, ids); await completar(m, entrega, datos); await seguir(m);
  await m.p.waitForSelector('#confirmAndPayBtn');
}
async function pagarCon(m, medio) { await m.p.click(`${D}label:has(input[value="${medio}"])`); }
const total = m => m.p.innerText(D + '.order-spec-total-val');
const texto = (m, s) => m.p.innerText(D + s);
const guardado = m => m.p.evaluate(() => JSON.parse(localStorage.getItem('popper_cart_items_v1') || '[]'));
async function confirmado(m) { await m.p.waitForSelector(D + '.payment-total-callout'); }
const ars = n => '$' + n.toLocaleString('es-AR');

// ─── Pruebas ─────────────────────────────────────────────────────────────────
const pruebas = [];
const prueba = (nombre, fn, opts) => pruebas.push({ nombre, fn, opts });

const ENVIO = { parque: 1000, sucursal: 10000, domicilio: 14000, acumular: 0 };
for (const [disp, pantalla] of [['compu', PC], ['celular', CELU], ['celular chico', CHICO], ['celular acostado', ACOSTADO]]) {
  for (const entrega of Object.keys(ENVIO)) {
    for (const medio of ['pesos', 'usd', 'deposito_mp']) {
      prueba(`compra completa · ${disp} · ${entrega} · ${medio}`, async m => {
        await aPago(m, ['T1', 'T2'], entrega);
        await pagarCon(m, medio);
        // 2,5 USD = $3.800 (redondeado) · 60 USD = $90.000
        const enPesos = 93800 + ENVIO[entrega];
        const enUSD = 62.5 + Number((ENVIO[entrega] / RATE).toFixed(1));
        const usdTxt = enUSD.toLocaleString('es-AR', { maximumFractionDigits: 2 }) + ' USD';
        const esperado = medio === 'usd' ? usdTxt : ars(enPesos);
        assert.strictEqual((await total(m)).trim(), esperado);
        await m.p.click('#confirmAndPayBtn');
        await confirmado(m);
        assert.strictEqual((await texto(m, '.callout-val')).trim(), esperado);
        assert.strictEqual(m.mails.length, 1);
        const mail = m.mails[0];
        assert.strictEqual(mail['TOTAL A PAGAR'], `${ars(enPesos)} / ${usdTxt}`);
        assert.match(mail['Moneda 1'], /ID #T1 /);
        assert.match(mail['Moneda 2'], /ID #T2 /);
        assert.strictEqual(mail.Nombre, JUAN.nombre);
        if (ENVIO[entrega] > 1000) assert.match(mail['Localidad y CP'], /Rosario.*2000/);
        const banco = await texto(m, '.bank-spec');
        assert.match(banco, medio === 'usd' ? /1430001714004473420025/ : medio === 'pesos' ? /0000003100081217918159/ : /97148 98714/);
        assert.deepStrictEqual(await guardado(m), []);
      }, { pantalla });
    }
  }
}

prueba('compra desde la ficha de la moneda', async m => {
  await m.p.goto(`${m.base}/detalle.html?id=T1`);
  await m.p.click('#detailAddToCart');
  await m.p.click('#cartStartCheckoutBtn');
  await completar(m, 'acumular'); await seguir(m);
  await m.p.click('#confirmAndPayBtn'); await confirmado(m);
}, { pantalla: CELU });

// Las fichas moneda/<id>.html son las que se abren desde Google y WhatsApp.
const FICHA = JSON.parse(fs.readFileSync(path.join(ROOT, 'coins.json'), 'utf8'))
  .find(c => c.status !== 'sold' && !c.hidden && !c.group_id && /^[\d.]+ USD$/.test(c.price) && c.cantidad !== 0 && fs.existsSync(path.join(ROOT, `moneda/${c.id}.html`)));
prueba('compra desde un link compartido (moneda/<id>.html)', async m => {
  await m.p.goto(`${m.base}/moneda/${FICHA.id}.html`);
  await m.p.click('#detailAddToCart'); await m.p.click('#cartStartCheckoutBtn');
  await completar(m, 'parque'); await seguir(m);
  const pedido = m.p.waitForRequest(r => /coins\.json\?t=/.test(r.url()));
  await m.p.click('#confirmAndPayBtn');
  assert.strictEqual(new URL((await pedido).url()).pathname, '/coins.json');
  await confirmado(m);
}, { pantalla: CELU, monedas: [...MONEDAS, FICHA] });

for (const pag of ['index', 'sala', 'catalogo', 'detalle', 'sobre-mi', 'como-comprar', 'conservacion', 'envios-y-devoluciones', 'terminos', 'privacidad', 'arrepentimiento', 'gracias']) {
  prueba(`se puede comprar abriendo el carrito en ${pag}.html`, async m => {
    await agregar(m, ['T1']);
    await m.p.goto(`${m.base}/${pag}.html${pag === 'detalle' ? '?id=T2' : ''}`);
    await abrir(m); await m.p.click('#cartStartCheckoutBtn');
    await completar(m, 'parque'); await seguir(m);
    await m.p.click('#confirmAndPayBtn'); await confirmado(m);
  }, { pantalla: CELU });
}

prueba('precios en pesos: mismo total', async m => {
  await m.p.goto(`${m.base}/catalogo.html?ver=todo`);
  await m.p.click('[data-moneda="ARS"]');
  await aPago(m, ['T1', 77], 'acumular');
  assert.strictEqual((await total(m)).trim(), ars(3800 + 4500));
});

prueba('cantidades: suma, tope de stock y total', async m => {
  await agregar(m, ['T3']); await abrir(m);
  for (let i = 0; i < 4; i++) await m.p.click('[data-qty-inc="T3"]');
  assert.ok(await m.p.isDisabled('[data-qty-inc="T3"]'));
  await m.p.click('[data-qty-dec="T3"]');
  await m.p.click('#cartStartCheckoutBtn'); await completar(m, 'acumular'); await seguir(m);
  assert.strictEqual((await total(m)).trim(), ars(6000));
  await m.p.click('#confirmAndPayBtn'); await confirmado(m);
  assert.match(m.mails[0].Moneda, /4 × \$1\.500/);
});

prueba('quitar piezas y vaciar', async m => {
  await agregar(m, ['T1', 'T2', 'T3']); await abrir(m);
  await m.p.click('[data-remove-id="T1"]');
  assert.strictEqual((await guardado(m)).length, 2);
  await m.p.click('#cartClearBtn'); await m.p.click('#cartClearBtn');
  assert.match(await texto(m, '.cart-drawer__body'), /vacío/i);
});

// Teléfonos, mails, DNI y códigos postales como los escribe la gente
for (const tel of ['11 2345 6789', '+54 9 11 2345-6789', '(011) 15-2345-6789', '\u202A+54 9 11 2345‑6789\u202C', '11/23456789', '1123456789 ', '223 542–9132', 'tel: 1123456789']) {
  prueba(`acepta el teléfono ${JSON.stringify(tel)}`, async m => { await aPago(m, ['T1'], 'parque', { tel }); });
}
for (const [mail, queda] of [['Juan@Gmail.com ', 'juan@gmail.com'], ['juan@gmail.com.', 'juan@gmail.com'], ['juan@gmail.com,', 'juan@gmail.com'], ['\u200Bjuan@gmail.com', 'juan@gmail.com'], ['mailto:juan@gmail.com', 'juan@gmail.com'], ['juan@gmail,com', 'juan@gmail.com']]) {
  prueba(`corrige el mail ${JSON.stringify(mail)}`, async m => {
    await aPago(m, ['T1'], 'parque', { mail });
    await m.p.click('#confirmAndPayBtn'); await confirmado(m);
    assert.strictEqual(m.mails[0].email, queda);
  });
}
for (const dni of ['38.123.456', '38 123 456', '38-123-456', '5123456', 'DNI 38123456', '20-38123456-3']) {
  prueba(`acepta el DNI ${dni}`, async m => { await aPago(m, ['T1'], 'domicilio', { dni }); });
}
for (const cp of ['7600', 'B7600ABC', 'b7600', 'CP 7600', '7600 ']) {
  prueba(`acepta el código postal ${JSON.stringify(cp)}`, async m => { await aPago(m, ['T1'], 'sucursal', { cp }); });
}
prueba('avisa qué falta, campo por campo, y después deja seguir', async m => {
  await aEntrega(m);
  const falta = async re => { await seguir(m); assert.match(await texto(m, '.field-error'), re); assert.ok(await m.p.isVisible('.field-error')); };
  await falta(/nombre/); await m.p.fill('#inputFullName', 'Ana Paz');
  await falta(/teléfono/); await m.p.fill('#inputWhatsApp', '1123456789');
  await falta(/correo/); await m.p.fill('#inputEmail', 'ana@x.com');
  await falta(/recibir/); await m.p.click(`${D}label:has(input[value="domicilio"])`);
  await falta(/DNI/); await m.p.fill('#inputDni', '123'); await falta(/7 u 8/); await m.p.fill('#inputDni', '38123456');
  await falta(/ciudad/); await m.p.fill('#inputCity', 'Salta');
  await falta(/postal/); await m.p.fill('#inputCp', '4400');
  await falta(/dirección/); await m.p.fill('#inputBranchOrAddress', 'Belgrano 1');
  await seguir(m); await m.p.waitForSelector('#confirmAndPayBtn');
}, { pantalla: CELU });
prueba('cambiar la forma de entrega no borra ni traba nada', async m => {
  await aEntrega(m); await completar(m, 'domicilio', { dni: '12' });
  await m.p.click(`${D}label:has(input[value="acumular"])`);
  await seguir(m);
  await m.p.waitForSelector('#confirmAndPayBtn');
});
prueba('Enter en el último campo avanza', async m => {
  await aEntrega(m); await completar(m, 'acumular');
  await m.p.press('#inputEmail', 'Enter'); await m.p.waitForSelector('#confirmAndPayBtn');
});
prueba('ir y volver entre pasos conserva los datos', async m => {
  await aPago(m, ['T1'], 'domicilio');
  await m.p.click('#paymentBackBtn');
  assert.strictEqual(await m.p.inputValue('#inputBranchOrAddress'), JUAN.dir);
  await m.p.click('#checkoutBackBtn'); await m.p.click('#cartStartCheckoutBtn');
  assert.strictEqual(await m.p.inputValue('#inputFullName'), JUAN.nombre);
});
prueba('recargar la página o tocar "atrás" a mitad de la compra conserva los datos', async m => {
  await aEntrega(m); await completar(m, 'sucursal');
  await m.p.reload(); await abrir(m); await m.p.click('#cartStartCheckoutBtn');
  assert.strictEqual(await m.p.inputValue('#inputFullName'), JUAN.nombre);
  assert.strictEqual(await m.p.inputValue('#inputBranchOrAddress'), JUAN.dir);
  await seguir(m); await m.p.waitForSelector('#confirmAndPayBtn');
}, { pantalla: CELU });

// Descuentos
prueba('descuento: aplica, baja al 5% en piezas caras y llega al mail', async m => {
  await aPago(m, ['T1', 'T2'], 'parque');
  await m.p.fill('#inputDiscount', ' popper10 '); await m.p.click(D + '.discount-apply');
  await m.p.waitForSelector(D + '.discount-applied');
  assert.strictEqual((await total(m)).trim(), ars(93800 - 4900 + 1000)); // 380 + 4.500 = 4.880 → 4.900
  await m.p.click('#confirmAndPayBtn'); await confirmado(m);
  assert.match(m.mails[0]['Código de descuento'], /POPPER10/);
});
prueba('descuento: quitarlo vuelve al total original', async m => {
  await aPago(m, ['T1'], 'acumular');
  await m.p.fill('#inputDiscount', 'POPPER10'); await m.p.press('#inputDiscount', 'Enter');
  await m.p.click('#discountRemoveBtn');
  assert.strictEqual((await total(m)).trim(), ars(3800));
});
for (const [cod, re] of [['VIEJO', /venció/], ['APAGADO', /no es válido/], ['NADA', /no es válido/], ['', /Ingresá/]]) {
  prueba(`descuento inválido "${cod}": avisa y deja comprar igual`, async m => {
    await aPago(m, ['T1'], 'acumular');
    await m.p.fill('#inputDiscount', cod); await m.p.click(D + '.discount-apply');
    await m.p.waitForFunction(() => /\S/.test(document.querySelector('#discountMsg').textContent));
    assert.match(await texto(m, '#discountMsg'), re);
    await m.p.click('#confirmAndPayBtn'); await confirmado(m);
  });
}
prueba('descuento sin conexión: avisa y deja comprar igual', async m => {
  await aPago(m, ['T1'], 'acumular'); m.codigos = null;
  await m.p.fill('#inputDiscount', 'POPPER10'); await m.p.click(D + '.discount-apply');
  await m.p.waitForFunction(() => /No pudimos/.test(document.querySelector('#discountMsg').textContent));
  await m.p.click('#confirmAndPayBtn'); await confirmado(m);
});

// Stock y precios que cambian en el medio
prueba('se vendió una pieza durante la compra: avisa, la saca y deja seguir', async m => {
  await aPago(m, ['T1', 'T2'], 'acumular');
  m.monedas[1].status = 'sold';
  await m.p.click('#confirmAndPayBtn'); await m.p.waitForSelector(D + '.cart-notice');
  assert.strictEqual(m.mails.length, 0);
  await m.p.click('#confirmAndPayBtn'); await confirmado(m);
  assert.match(m.mails[0].Moneda, /T1/);
});
prueba('se vendió todo: avisa y vuelve al carrito vacío', async m => {
  await aPago(m, ['T1'], 'acumular'); m.monedas[0].status = 'sold';
  await m.p.click('#confirmAndPayBtn'); await m.p.waitForSelector(D + '.cart-empty-state');
  assert.match(await texto(m, '.cart-notice'), /ya no está disponible/);
});
prueba('cambió el precio: avisa antes de confirmar', async m => {
  await aPago(m, ['T1'], 'acumular'); m.monedas[0].price = '4 USD'; m.monedas[0].price_ars = 6000;
  await m.p.click('#confirmAndPayBtn'); await m.p.waitForSelector(D + '.cart-notice');
  assert.strictEqual((await total(m)).trim(), ars(6000));
  await m.p.click('#confirmAndPayBtn'); await confirmado(m);
});
prueba('una pieza en subasta no se puede comprar', async m => {
  await agregar(m, ['T1']); m.monedas[0].subasta = { hasta: '2099-01-01', url: 'x' };
  await m.p.reload(); await m.p.waitForFunction(() => !window.PopperCart.has('T1'));
  assert.strictEqual(await m.p.evaluate(c => window.PopperCart.add(c), m.monedas[0]), false);
});
prueba('no se puede verificar el stock: la compra sale igual', async m => {
  await aPago(m, ['T1'], 'acumular'); m.monedas = null;
  await m.p.click('#confirmAndPayBtn'); await confirmado(m);
});

// Cotización
for (const c of [null, 0, 'x', 999999]) {
  prueba(`cotización caída o rara (${c}): se puede comprar igual`, async m => {
    m.cotizacion = c;
    await aPago(m, ['T1'], 'acumular'); await m.p.click('#confirmAndPayBtn'); await confirmado(m);
    assert.match(m.mails[0]['Cotización usada'], /REFERENCIAL/);
  });
}
prueba('sin cotización, una pieza cara no sale más barata que su precio cargado', async m => {
  m.cotizacion = null;
  await aPago(m, ['T5'], 'acumular');
  assert.strictEqual((await total(m)).trim(), ars(170000));
}, { monedas: [...MONEDAS, { id: 'T5', title: '1 Dólar 1890', country: 'Estados Unidos', year: '1890', price: '100 USD', price_ars: 170000, price_ars_ref: 1700, images: ['images/T5A.jpeg'] }] });
prueba('la cotización cambia mientras se envía: el mail lleva el total que se vio', async m => {
  await aPago(m, ['T2'], 'acumular');
  const visto = (await total(m)).trim();
  await m.p.route('**/coins.json*', async r => { await new Promise(x => setTimeout(x, 500)); r.fulfill({ json: m.monedas }); });
  await m.p.click('#confirmAndPayBtn');
  await m.p.evaluate(() => {
    localStorage.setItem('popper_blue_rate_v1', JSON.stringify({ rate: 1700, at: Date.now() }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'popper_blue_rate_v1' }));
  });
  await confirmado(m);
  assert.strictEqual((await texto(m, '.callout-val')).trim(), visto);
});

// El mail del pedido no sale
for (const modo of ['corte', 'html', 'rechazo', 'error500']) {
  prueba(`falla el envío del pedido (${modo}): se termina por WhatsApp`, async m => {
    m.mail = modo;
    await aPago(m, ['T1', 'T2'], 'domicilio');
    await m.p.click('#confirmAndPayBtn');
    const link = m.p.locator('#fallbackWppBtn'); await link.waitFor();
    assert.ok(await link.evaluate(e => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), 'el botón de WhatsApp tiene que quedar a la vista');
    const msg = new URL(await link.getAttribute('href')).searchParams.get('text');
    for (const x of ['T1', 'T2', JUAN.nombre, JUAN.dir, 'Rosario', JUAN.dni, 'Pesos', ars(107800)]) assert.ok(msg.includes(x), `falta ${x} en el WhatsApp`);
    assert.strictEqual((await guardado(m)).length, 2);
    await link.click();
    await confirmado(m); // ve los datos para pagar
    assert.deepStrictEqual(await guardado(m), []);
  }, { pantalla: CELU });
}
prueba('el envío tarda mucho pero llega: espera y confirma sola', async m => {
  m.demoraMail = 18000;
  await aPago(m, ['T1'], 'acumular'); await m.p.click('#confirmAndPayBtn');
  await m.p.waitForSelector('#fallbackWppBtn', { timeout: 13000 });
  assert.match(await texto(m, '.submit-error'), /tardando/);
  await m.p.waitForSelector(D + '.payment-total-callout', { timeout: 13000 });
  assert.match(await texto(m, '.confirmed-title'), /Recibimos/i);
  assert.strictEqual(m.mails.length, 1);
}, { pantalla: CELU });
prueba('el envío tarda mucho: se manda por WhatsApp sin esperar', async m => {
  m.demoraMail = 16000;
  await aPago(m, ['T1'], 'acumular'); await m.p.click('#confirmAndPayBtn');
  await m.p.click('#fallbackWppBtn', { timeout: 13000 }); await confirmado(m);
  assert.match(await texto(m, '.confirmed-title'), /WhatsApp/i);
  assert.deepStrictEqual(await guardado(m), []);
  await m.p.click('#backToCatalogBtn'); // se puede cerrar y seguir comprando
  await m.p.click('.ficha__agregar[data-coin-id="T2"]');
  await m.p.waitForTimeout(7000);
  assert.strictEqual((await guardado(m)).length, 1); // el mail tardío no borra lo nuevo
  await abrir(m); await m.p.click('#cartLastOrderBtn');
  assert.match(await texto(m, '.confirmed-title'), /Recibimos/i);
}, { pantalla: CELU });
for (const falla of ['corte', 'error500']) {
  prueba(`una falla pasajera del envío (${falla}) se reintenta sola`, async m => {
    m.mail = n => (n === 1 ? falla : 'ok');
    await aPago(m, ['T1'], 'acumular'); await m.p.click('#confirmAndPayBtn'); await confirmado(m);
    assert.strictEqual(m.mails[0]['Pedido N°'], m.mails[1]['Pedido N°']);
  });
}
prueba('reintentar a mano manda el mismo número de pedido', async m => {
  m.mail = 'corte';
  await aPago(m, ['T1'], 'acumular'); await m.p.click('#confirmAndPayBtn');
  await m.p.waitForSelector('#fallbackWppBtn'); m.mail = 'ok';
  await m.p.click('#confirmAndPayBtn'); await confirmado(m);
  assert.strictEqual(new Set(m.mails.map(x => x['Pedido N°'])).size, 1);
});
prueba('tocar varias veces "Confirmar" manda un solo pedido', async m => {
  await aPago(m, ['T1'], 'acumular'); m.demoraMail = 300;
  await m.p.evaluate(() => { const b = document.getElementById('confirmAndPayBtn'); b.click(); b.click(); b.click(); });
  await confirmado(m); assert.strictEqual(m.mails.length, 1);
});

// Gmail de la tienda (pedidos_gmail.gs), con FormSubmit de respaldo
prueba('Gmail: el pedido sale una sola vez y por ahí', async m => {
  await aPago(m, ['T1'], 'acumular'); await m.p.click('#confirmAndPayBtn'); await confirmado(m);
  assert.deepStrictEqual(m.por, ['script.google.com']);
}, { gmail: true });
for (const modo of ['corte', 'html', 'rechazo']) {
  prueba(`Gmail falla (${modo}): sale por FormSubmit con el mismo número`, async m => {
    m.gmail = modo;
    await aPago(m, ['T1'], 'acumular'); await m.p.click('#confirmAndPayBtn'); await confirmado(m);
    assert.deepStrictEqual(m.por, ['script.google.com', 'formsubmit.co']);
    assert.strictEqual(m.mails[0]['Pedido N°'], m.mails[1]['Pedido N°']);
  }, { gmail: true });
}
prueba('pedidos_gmail.gs: manda solo a la tienda, sin duplicar y sin dejar pasar HTML', async () => {
  const enviados = [], cache = {};
  const g = {
    console: { error() {} },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; } }) },
    MailApp: { sendEmail: c => { if (g.falla) throw new Error('cuota'); enviados.push(c); } },
    ContentService: { MimeType: { JSON: 'j' }, createTextOutput: t => ({ setMimeType: () => JSON.parse(t) }) },
  };
  require('vm').runInNewContext(fs.readFileSync(path.join(ROOT, 'pedidos_gmail.gs'), 'utf8'), g);
  const mandar = o => g.doPost({ postData: { contents: typeof o === 'string' ? o : JSON.stringify(o) } }).success;
  const pedido = { _subject: 'Hola\r\nBcc: x@x.com', email: 'a@b.com', 'Pedido N°': 'POP-261230-AB12', Nombre: '<script>x</script>' };
  g.falla = true; assert.strictEqual(mandar(pedido), false); g.falla = false;
  assert.ok(mandar(pedido)); assert.ok(mandar(pedido));
  assert.strictEqual(enviados.length, 1);
  assert.strictEqual(enviados[0].to, 'numismaticapopper@gmail.com');
  assert.strictEqual(enviados[0].replyTo, 'a@b.com');
  assert.ok(!/[\r\n]/.test(enviados[0].subject) && !enviados[0].htmlBody.includes('<script'));
  for (const malo of ['', 'x', {}, { ...pedido, 'Pedido N°': 'otro' }, { ...pedido, 'Pedido N°': 'POP-261230-AB13', _honey: 'bot' }]) assert.strictEqual(mandar(malo), false);
  assert.strictEqual(enviados.length, 1);
});

// Navegador
prueba('navegador que no deja guardar datos: se puede comprar en la ficha', async m => {
  await m.p.goto(`${m.base}/detalle.html?id=T1`);
  await m.p.click('#detailAddToCart'); await m.p.click('#cartStartCheckoutBtn');
  await completar(m, 'parque'); await seguir(m); await m.p.click('#confirmAndPayBtn'); await confirmado(m);
}, { antes: () => { for (const k of ['localStorage', 'sessionStorage']) Object.defineProperty(window, k, { get() { throw new DOMException('no', 'SecurityError'); } }); } });
prueba('datos viejos o rotos guardados no traban el carrito', async m => {
  await agregar(m, ['T2']); await abrir(m); await m.p.click('#cartStartCheckoutBtn');
  await completar(m, 'parque'); await seguir(m); await m.p.click('#confirmAndPayBtn'); await confirmado(m);
}, { antes: () => {
  if (sessionStorage.x) return; sessionStorage.x = 1;
  localStorage.popper_cart_items_v1 = '[null,{"id":"T1"},{"id":"T1","priceUSD":2.5,"title":"1 Peso (1960","year":"(1960","qty":"9"}]';
  localStorage.popper_last_order_v1 = JSON.stringify({ orderId: 'POP-1', date: new Date().toISOString() });
  sessionStorage.popper_checkout_draft_v1 = '{"fullName":5,"deliveryType":"nave"}';
} });
prueba('último pedido viejo sin datos: no rompe', async m => {
  await m.p.goto(`${m.base}/index.html`); await abrir(m);
  if (await m.p.isVisible('#cartLastOrderBtn')) { await m.p.click('#cartLastOrderBtn'); await m.p.waitForSelector(D + '.cart-drawer__header'); }
}, { antes: () => { localStorage.popper_last_order_v1 = JSON.stringify({ orderId: 'POP-1', date: new Date().toISOString() }); } });
prueba('año con paréntesis no impide abrir el carrito', async m => {
  await aPago(m, ['T9'], 'parque'); await m.p.click('#confirmAndPayBtn'); await confirmado(m);
}, { monedas: [...MONEDAS, { id: 'T9', title: '1 Yuan ND (1914', year: 'ND (1914', country: 'China', price: '9 USD', images: ['images/T9A.jpeg'] }] });
prueba('los datos para pagar siguen a mano después de cerrar, también con otra pieza en el carrito', async m => {
  await aPago(m, ['T1'], 'acumular'); await m.p.click('#confirmAndPayBtn'); await confirmado(m);
  await m.p.click('#backToCatalogBtn'); await abrir(m); await m.p.click('#cartLastOrderBtn'); await confirmado(m);
  await m.p.click('#finishCloseBtn');
  await agregar(m, ['T2']); await abrir(m);
  assert.ok(await m.p.isVisible('#cartStartCheckoutBtn'));
  await m.p.click('#cartLastOrderBtn'); await confirmado(m);
});
prueba('segunda compra seguida', async m => {
  await aPago(m, ['T1'], 'acumular'); await m.p.click('#confirmAndPayBtn'); await confirmado(m);
  await aPago(m, ['T2'], 'parque'); await m.p.click('#confirmAndPayBtn'); await confirmado(m);
  assert.notStrictEqual(m.mails[0]['Pedido N°'], m.mails[1]['Pedido N°']);
});
prueba('dos pestañas: lo que se compra en una desaparece de la otra', async m => {
  await aPago(m, ['T1'], 'acumular');
  const p2 = await m.ctx.newPage(); await p2.goto(`${m.base}/catalogo.html`);
  await m.p.click('#confirmAndPayBtn'); await confirmado(m);
  await p2.waitForFunction(() => window.PopperCart.getItems().length === 0);
});
prueba('agrandar la pantalla con los dedos no achica el carrito', async m => {
  await agregar(m, ['T1']); await abrir(m);
  const cdp = await m.ctx.newCDPSession(m.p);
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
  await m.p.waitForTimeout(200);
  assert.ok(await m.p.evaluate(() => document.getElementById('cartDrawer').getBoundingClientRect().height) > 600);
}, { pantalla: CELU });

// El catálogo publicado de verdad: cada pieza a la venta tiene que poder comprarse.
prueba('catálogo real: todas las piezas a la venta entran al carrito y al pedido', async m => {
  await m.p.goto(`${m.base}/catalogo.html?ver=todo`);
  await m.p.waitForFunction(() => window.PopperCart);
  const r = await m.p.evaluate(coins => {
    const C = window.PopperCart, mal = []; let n = 0;
    for (const c of coins) {
      const venta = c.status !== 'sold' && !c.hidden && !c.subasta && !(typeof c.cantidad === 'number' && c.cantidad <= 0) && !/consultar/i.test(c.price || 'consultar');
      if (!venta) continue;
      n++;
      try {
        if (!C.add(c, null, { silent: true })) { mal.push([c.id, 'no se agrega']); continue; }
        C.open();
        const t = document.querySelector('#cartDrawer .cart-item__title');
        if (!t || t.textContent.trim() !== c.title.trim()) mal.push([c.id, 'no se ve']);
        if (!document.getElementById('cartStartCheckoutBtn')) mal.push([c.id, 'sin botón de comprar']);
        C.close(); C.clear();
      } catch (e) { mal.push([c.id, String(e)]); }
    }
    return { n, mal };
  }, m.monedas);
  assert.ok(r.n > 0); assert.deepStrictEqual(r.mal, []);
}, { monedas: JSON.parse(fs.readFileSync(path.join(ROOT, 'coins.json'), 'utf8')) });

// ─── Corredor ────────────────────────────────────────────────────────────────
(async () => {
  const filtro = (process.argv[2] || '').toLowerCase();
  const cola = pruebas.filter(t => t.nombre.toLowerCase().includes(filtro));
  const srv = await servidor();
  const base = `http://127.0.0.1:${srv.address().port}`;
  const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  const fallas = [];
  const inicio = Date.now(); const cuantas = cola.length;
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let t; (t = cola.shift());) {
      const m = await cliente(browser, base, t.opts);
      try {
        await t.fn(m);
        assert.deepStrictEqual(m.errores, [], 'errores de JavaScript en la página');
      } catch (e) {
        fallas.push(t.nombre);
        console.log(`✗ ${t.nombre}\n    ${String(e.message).split('\n').slice(0, 6).join('\n    ')}`);
      }
      await m.ctx.close();
    }
  }));
  await browser.close(); srv.close();
  console.log(`\n${cuantas - fallas.length} de ${cuantas} pruebas bien (${((Date.now() - inicio) / 1000).toFixed(0)} s)`);
  process.exit(fallas.length ? 1 : 0);
})();
