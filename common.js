/**
 * Numismática Popper — helpers compartidos por todas las páginas.
 *
 * Constantes de negocio (retención de vendidas, cartel "NUEVO", regla de la
 * Sala de Rarezas), precios y moneda (USD / ARS), estados de conservación,
 * imágenes (foto "A", miniaturas, reintentos), títulos y escapeo.
 *
 * Se carga con `defer` ANTES que el resto de los scripts de cada página.
 */

// ─── Preferencias del sistema ────────────────────────────────────────────────

// Se consulta en cada uso (no se cachea) porque el usuario puede cambiar la
// preferencia del sistema con la pestaña ya abierta.
function prefersReducedMotion() {
  return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// ─── Constantes de negocio ───────────────────────────────────────────────────

// Una moneda vendida sigue visible este tiempo antes de desaparecer del sitio.
// `mark_sold.js --purge` usa la misma ventana: si divergen, el script borra
// monedas que el sitio todavía muestra.
const SOLD_RETENTION_DAYS = 14;
const SOLD_RETENTION_MS   = SOLD_RETENTION_DAYS * 24 * 60 * 60 * 1000;

// Días que dura el cartelito "NUEVO" desde publishedAt.
const NEW_BADGE_DAYS = 7;

function isSoldExpired(coin) {
  return coin.status === 'sold' && coin.soldAt &&
    (Date.now() - new Date(coin.soldAt).getTime() > SOLD_RETENTION_MS);
}

// Una moneda no se muestra si está oculta a mano o si ya venció su ventana de
// vendida. El catálogo la filtra de la grilla; la ficha responde "no disponible".
function isCoinPubliclyVisible(coin) {
  return !!coin && !coin.hidden && !isSoldExpired(coin);
}

// ─── Precios ─────────────────────────────────────────────────────────────────

// `price` es el equivalente en dólares, como texto ("95 USD", "2,5 USD"); lo que
// se cobra sale de precioARS(). La coma es decimal en este dataset. El `g` importa: sin él, "1,200 USD" se leía como 1.2.
function parsePriceUSD(priceStr) {
  if (!priceStr) return Infinity;
  const n = parseFloat(String(priceStr).replace(/,/g, '.').replace(/[^\d.]/g, ''));
  return isNaN(n) ? Infinity : n;
}

// ─── Sala de Rarezas ─────────────────────────────────────────────────────────

// Entra sola todo el oro y toda pieza de SALA_MIN_USD o más. `sala: true` la
// fuerza y `sala: false` la saca, para curar a mano lo que la regla no ve (un
// blíster caro no es una rareza). build_large.py repite esta misma regla.
const SALA_MIN_USD = 100;

function isGoldCoin(coin) {
  const metal = String(coin && coin.metal || '').toLowerCase();
  return metal.startsWith('oro') && !metal.includes('nórdico');
}

function isSalaCoin(coin) {
  if (!coin || coin.hidden || coin.sala === false) return false;
  if (coin.sala === true || isGoldCoin(coin)) return true;
  const usd = parsePriceUSD(coin.price);
  return Number.isFinite(usd) && usd >= SALA_MIN_USD;
}

// Las piezas en exhibición: a la venta, de la más valiosa a la menos.
function getSalaCoins(coins) {
  return coins
    .filter(c => isSalaCoin(c) && c.status !== 'sold')
    .sort((a, b) => parsePriceUSD(b.price) - parsePriceUSD(a.price));
}

// "Pasaron por la Sala": las vendidas no vencen acá, a diferencia del catálogo.
function getSalaArchive(coins) {
  return coins
    .filter(c => isSalaCoin(c) && c.status === 'sold')
    .sort((a, b) => String(b.soldAt || '').localeCompare(String(a.soldAt || '')));
}

// Foto de ~1400px para la Sala (images-large/, generada por build_large.py).
function largeFor(src) {
  if (!src || !src.startsWith('images/') || /\.mp4$/i.test(src)) return src;
  const base = src.split('/').pop().replace(/\.[^.]+$/, '');
  return `images-large/${base}.webp`;
}

// La foto del reverso: la que termina en "B", o la segunda que no sea video.
function getReverseImage(coin) {
  const images = getImagesArray(coin).filter(img => !/\.mp4$/i.test(img));
  const imageB = images.find(img => /B\.[a-z]+$/i.test(img.split('/').pop() || ''));
  return imageB || images.find(img => img !== getPrimaryImage(coin)) || '';
}

// ─── Pesos y dólares ─────────────────────────────────────────────────────────
// Manda el precio en pesos (price_ars). Por debajo de $10.000 es fijo; desde ahí
// acompaña al blue, partiendo del dólar con el que se fijó (price_ars_ref, 1700
// si falta), redondeado por tramos. precios.py repite esta misma regla: si se
// toca una, se toca la otra.
const CURRENCY_STORAGE_KEY = 'popper_currency_pref';
const DOLAR_REF = 1700;
const DOLAR_FALLBACK_VENTA = DOLAR_REF;
const PRECIO_FIJO_HASTA = 10000;

let activeCurrency = 'ARS';
try {
  const saved = localStorage.getItem(CURRENCY_STORAGE_KEY);
  if (saved === 'ARS' || saved === 'USD') {
    activeCurrency = saved;
  }
} catch (_) {}

function getCurrency() {
  return activeCurrency;
}

function getBlueRate() {
  if (window.PopperCart && typeof window.PopperCart.getBlueRate === 'function') {
    const rate = window.PopperCart.getBlueRate();
    if (Number.isFinite(rate) && rate > 0) return rate;
  }
  return DOLAR_FALLBACK_VENTA;
}

function setCurrency(curr) {
  if (curr !== 'ARS' && curr !== 'USD') return;
  activeCurrency = curr;
  try {
    localStorage.setItem(CURRENCY_STORAGE_KEY, curr);
  } catch (_) {}
  window.dispatchEvent(new CustomEvent('popper:currency-changed', {
    detail: { currency: curr, rate: getBlueRate() }
  }));
}

function toggleCurrency() {
  const next = (activeCurrency === 'USD') ? 'ARS' : 'USD';
  setCurrency(next);
  return next;
}

// Múltiplos de 500 hasta 20.000, de 1.000 hasta 50.000, de 5.000 hasta 100.000
// y de 10.000 de ahí en más. Mínimo $500.
function roundPriceARS(amount) {
  const val = Number(amount);
  if (!Number.isFinite(val) || val <= 0) return 0;
  const paso = val <= 20000 ? 500 : val <= 50000 ? 1000 : val <= 100000 ? 5000 : 10000;
  return Math.max(500, Math.floor(val / paso + 0.5) * paso);
}

function formatPriceARS(amount) {
  return '$' + Math.round(Number(amount) || 0).toLocaleString('es-AR');
}

// "2.5 USD": el dato y la cuenta traen punto decimal; se muestra con coma.
function formatPriceUSD(amount) {
  return `${String(amount).replace('.', ',')} USD`;
}

// Tabla dictada por Ciru: pesos de cada precio pensado en USD (para una moneda sin price_ars).
const CONVERSION_USD = { 1: 1500, 1.5: 2000, 2: 2500, 2.5: 3000, 3: 4000, 3.5: 5000,
  4: 6000, 4.5: 6500, 5: 7500, 5.5: 8500 };

function pesosBase(coin) {
  const usd = parsePriceUSD(coin && coin.price);
  if (!Number.isFinite(usd) || usd <= 0) return NaN;
  const ars = Number(coin.price_ars);
  return ars > 0 ? ars : CONVERSION_USD[usd] || roundPriceARS(usd * DOLAR_REF);
}

function precioFijo(coin) {
  const ars = pesosBase(coin);
  return ars > 0 && ars < PRECIO_FIJO_HASTA;
}

// Pesos de hoy. Infinity si no tiene precio ("Consultar"), como parsePriceUSD.
function precioARS(coin, rate = getBlueRate()) {
  const ars = pesosBase(coin);
  if (!(ars > 0)) return Infinity;
  if (ars < PRECIO_FIJO_HASTA) return Math.round(ars);
  const ref = Number(coin.price_ars_ref) > 0 ? Number(coin.price_ars_ref) : DOLAR_REF;
  const hoy = roundPriceARS(ars * rate / ref);
  // Mientras no cambie de escalón se respeta el número exacto que se escribió.
  return hoy === roundPriceARS(ars) ? Math.round(ars) : hoy;
}

// Equivalente en dólares: el de precio fijo sale de los pesos, a 0,5.
function precioUSD(coin, rate = getBlueRate()) {
  const usd = parsePriceUSD(coin && coin.price);
  if (!Number.isFinite(usd) || usd <= 0) return Infinity;
  if (!precioFijo(coin)) return usd;
  return Math.max(0.5, Math.floor(pesosBase(coin) / rate * 2 + 0.5) / 2);
}

function precioEn(coin, currency = getCurrency()) {
  return currency === 'ARS' ? precioARS(coin) : precioUSD(coin);
}

function formatCoinPrice(coin, currency = getCurrency(), rate = getBlueRate()) {
  if (!coin) return '';
  if (coin.status === 'sold') return 'VENDIDO';
  const ars = currency === 'ARS';
  const actual = ars ? precioARS(coin, rate) : precioUSD(coin, rate);
  if (!Number.isFinite(actual)) return 'Consultar';
  const texto = ars ? formatPriceARS(actual) : formatPriceUSD(actual);

  const antes = parsePriceUSD(coin.original_price);
  if (Number.isFinite(antes) && antes > 0) {
    const tachado = ars ? formatPriceARS(roundPriceARS(antes * rate)) : formatPriceUSD(antes);
    return `<span class="price-original">${tachado}</span> <span class="price-current">${texto}</span>`;
  }
  return texto;
}

window.PopperCurrency = {
  get: getCurrency,
  set: setCurrency,
  toggle: toggleCurrency,
  getRate: getBlueRate,
  formatPrice: formatCoinPrice,
  formatARS: formatPriceARS,
  roundARS: roundPriceARS,
  ars: precioARS,
  usd: precioUSD,
};

// ─── Estado de conservación ──────────────────────────────────────────────────

const GRADE_RANK_MAP = {
  'R-':4,'R':5,'R+':6,
  'B-':7,'B':8,'B+':9,
  'MB-':10,'MB':11,'MB+':12,
  'EX-':13,'EBC-':13,
  'EX':14,'EBC':14,
  'EX+':15,'EBC+':15,
  'SC':16,'UNC':16,'FDC':16,'MS':16,
};

function gradeRank(coin) {
  // grade_short primero (es el campo confiable)
  const raw = String(coin.grade_short || '').trim().replace(/\s+/g, '').toUpperCase().replace(/\*+$/, '');
  if (raw && raw !== '-' && GRADE_RANK_MAP[raw] !== undefined) return GRADE_RANK_MAP[raw];

  // Si no, se parsea el texto completo del grado.
  const g = String(coin.grade || '').toUpperCase();
  const hasMinus = /[-]\s*$| -/.test(g);
  const hasPlus  = /[+]\s*$| \+/.test(g);
  const mod = hasMinus ? '-' : hasPlus ? '+' : '';
  if (/^SIN\s*CIRC|^SC\b|^UNC\b|^FDC\b/i.test(g))   return GRADE_RANK_MAP['SC'];
  if (/^EXCEL/i.test(g))  return GRADE_RANK_MAP['EX'  + mod] ?? GRADE_RANK_MAP['EX'];
  if (/^MUY\s*B/i.test(g)) return GRADE_RANK_MAP['MB' + mod] ?? GRADE_RANK_MAP['MB'];
  if (/^BUENO/i.test(g))  return GRADE_RANK_MAP['B'   + mod] ?? GRADE_RANK_MAP['B'];
  if (/^REGULAR/i.test(g)) return GRADE_RANK_MAP['R'  + mod] ?? GRADE_RANK_MAP['R'];
  return 0; // desconocido
}

function getGradeShort(coin) {
  return coin.grade_short || '';
}

// ─── Imágenes ────────────────────────────────────────────────────────────────

function getImagesArray(coin) {
  return Array.isArray(coin && coin.images) ? coin.images : [];
}

// La foto frontal es la que termina en "A" (ver README). No alcanza con
// images[0]: hay monedas cuyo array quedó reordenado.
function getPrimaryImage(coin) {
  const images = getImagesArray(coin);
  if (images.length > 0) {
    const imageA = images.find(img => {
      const fileName = img.split('/').pop()?.toUpperCase() || '';
      return fileName.includes('A.');
    });
    return imageA || images[0];
  }
  return '';
}

// Devuelve la miniatura WebP (~500px, generada por generate_thumbs.sh) en vez
// del original de ~2800px. Si el src no es una foto local de images/ lo devuelve
// tal cual. El original se sigue usando en la foto grande de la ficha y el zoom;
// si la miniatura no existiera, attachImgRetry cae al original automáticamente.
function thumbFor(src) {
  if (!src || !src.startsWith('images/') || src.startsWith('images/thumbs/')) return src;
  if (/\.mp4$/i.test(src)) return src; // los videos no tienen miniatura
  const base = src.split('/').pop().replace(/\.[^.]+$/, '');
  return `images/thumbs/${base}.webp`;
}

// Reintenta cargar una <img> que falló (hasta maxTries veces, con cache-buster).
// Cubre las peticiones abortadas al navegar y los errores transitorios de red,
// así el usuario nunca tiene que apretar F5 por una miniatura rota.
//
// El estado del reintento vive en el dataset y no en un closure: así la grilla
// puede atender las 448 imágenes con UN solo listener delegado en vez de uno por
// tarjeta. `attachImgRetry` sigue existiendo para la ficha, que tiene pocas.
function handleImgError(img, maxTries = 2) {
  const current = img.src.split('?')[0];
  // Si falló una miniatura WebP o una foto grande de la Sala (ej. moneda nueva
  // aún sin generar), caer al original una sola vez antes de reintentar con cache-buster.
  if (img.dataset.triedOriginal !== '1' && img.dataset.fullSrc && (current.includes('/thumbs/') || current.includes('/images-large/'))) {
    img.dataset.triedOriginal = '1';
    img.src = img.dataset.fullSrc;
    return;
  }
  const tries = Number(img.dataset.retryTries || 0);
  if (tries >= maxTries) return;
  img.dataset.retryTries = String(tries + 1);
  setTimeout(() => { img.src = `${current}?r=${Date.now()}`; }, 250 * (tries + 1));
}

function attachImgRetry(img, maxTries = 2) {
  if (!img) return;
  img.addEventListener('error', () => handleImgError(img, maxTries));
}

// ─── Títulos ─────────────────────────────────────────────────────────────────

// Separa "[valor facial] [año]" del texto extra de un título de moneda.
// Año = token de 4 dígitos (1500–2099) que aparezca DESPUÉS de una palabra
// (denominación), para no confundir el valor facial
// (ej. "2000 Pesos 1992" → base "2000 Pesos 1992").
function splitCoinTitle(rawTitle) {
  const title = String(rawTitle || '').trim();
  if (!title) return { base: '', extra: '' };
  const tokens = title.split(/\s+/);
  const isYear = (t) => /^\(?(1[5-9]\d{2}|20\d{2})\)?$/.test(t);
  const isAlpha = (t) => /[A-Za-zÀ-ÿ]/.test(t);

  let yearIndex = -1, sawAlpha = false;
  for (let i = 0; i < tokens.length; i++) {
    if (isYear(tokens[i]) && sawAlpha) yearIndex = i; // último año válido
    if (isAlpha(tokens[i])) sawAlpha = true;
  }

  let cut; // índice del último token que pertenece al base
  if (yearIndex >= 0) {
    cut = yearIndex;
  } else if (!/^\d/.test(tokens[0])) {
    // Sin año y sin valor facial numérico al inicio (nombres, "Medalla…",
    // "Catalogo…", "Troy Ounce", "Lote…"): todo el título es base, sin extra.
    cut = tokens.length - 1;
  } else {
    // Sin año pero con valor facial: base = hasta la denominación (primera
    // palabra), absorbiendo un año/fecha/rango pegado ("1854/40", "1861-1863").
    const firstAlpha = tokens.findIndex(isAlpha);
    cut = firstAlpha === -1 ? tokens.length - 1 : firstAlpha;
    while (cut + 1 < tokens.length && /\d{4}/.test(tokens[cut + 1])) cut++;
  }
  return {
    base: tokens.slice(0, cut + 1).join(' '),
    extra: tokens.slice(cut + 1).join(' '),
  };
}

// Setea el título en un elemento: base en crema, texto extra en dorado.
function applyCoinTitle(el, rawTitle) {
  if (!el) return;
  const { base, extra } = splitCoinTitle(rawTitle);
  el.textContent = base;
  if (extra) {
    if (base) el.appendChild(document.createTextNode(' '));
    const span = document.createElement('span');
    // "Ver años" = pieza que agrupa varios años (los años van en la descripción).
    span.className = /^ver\b/i.test(extra) ? 'coin-title-extra coin-title-ver' : 'coin-title-extra';
    span.textContent = extra;
    el.appendChild(span);
  }
}

// ─── Reveal ──────────────────────────────────────────────────────────────────

// Observador de aparición progresiva. Devuelve el observer para que quien lo
// llame pueda desconectarlo antes de rehacer el contenido.
function createRevealObserver(items) {
  if (!('IntersectionObserver' in window)) {
    items.forEach(item => item.classList.add('is-visible'));
    return null;
  }
  const observer = new IntersectionObserver((entries, obs) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('is-visible');
      obs.unobserve(entry.target);
    });
  }, { threshold: 0.12 });
  items.forEach(item => observer.observe(item));
  return observer;
}

// ─── Escapeo ─────────────────────────────────────────────────────────────────

// Los títulos vienen del catálogo, no del usuario, pero igual hay comillas
// dobles en los datos (la moneda 463 es `1 Dollar 2021 "Peace Dollar"`) y sin
// escapar rompen el atributo HTML donde se interpolan.
function escapeHTML(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ─── SVG ─────────────────────────────────────────────────────────────────────

const SVG_CHEVRON_LEFT  = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>`;
const SVG_CHEVRON_RIGHT = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>`;

// ─── Desplazamiento instantáneo (cross-browser / Firefox) ──────────────────────
// Firefox no siempre anula `html { scroll-behavior: smooth }` con `behavior: 'instant'`.
// Deshabilitar temporalmente el scroll suave en el elemento raíz asegura un salto
// inmediato sin animar miles de píxeles al restaurar la posición de la grilla.
function instantScrollTo(top = 0) {
  const html = document.documentElement;
  const prev = html.style.scrollBehavior;
  html.style.scrollBehavior = 'auto';
  window.scrollTo({ top, behavior: 'instant' });
  html.style.scrollBehavior = prev;
}

// ─── Arrancar arriba ─────────────────────────────────────────────────────────
// Al entrar a una página con un link (no con "atrás" ni a un #ancla) se
// arranca arriba de todo. Safari a veces abría la página nueva a la altura que
// tenía la anterior (fundido entre páginas + scroll-snap de las diapositivas),
// y como cada página se arma después de cargar, cada una lo vuelve a pedir al
// terminar. Si la persona ya empezó a moverse, no se la toca.
const ENTRADA_NUEVA = performance.getEntriesByType('navigation')[0]?.type === 'navigate' && !location.hash;
let yaSeMovio = false;
if (ENTRADA_NUEVA) {
  ['wheel', 'touchstart', 'keydown'].forEach(t =>
    window.addEventListener(t, () => { yaSeMovio = true; }, { once: true, passive: true }));
  window.addEventListener('load', () => arrancarArriba());
}

function arrancarArriba() {
  if (ENTRADA_NUEVA && !yaSeMovio && window.scrollY) instantScrollTo(0);
}
