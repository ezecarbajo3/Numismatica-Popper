#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Regla ÚNICA de precios (Ciru, 30/12/2026): manda el precio en pesos.

En coins.json cada moneda lleva:
  price_ars      precio en pesos, tal cual se escribió.
  price_ars_ref  dólar blue con el que se fijó (sólo desde $10.000; sin la clave = 1700).
  price          equivalente en dólares ("3 USD"), redondeado a 0,5. "Consultar" = sin precio.

  Menos de $10.000   precio FIJO: no se mueve con el dólar.
  $10.000 o más      se mueve con el blue: price_ars x blue / price_ars_ref, redondeado a
                     500 (hasta 20.000), 1.000 (hasta 50.000), 5.000 (hasta 100.000) o
                     10.000 (más de 100.000). Mientras el redondeo no cambie de escalón se
                     muestra el número exacto que se escribió.

common.js repite esta misma regla en la página (precioARS / precioUSD): si se toca una, se
toca la otra. Lo importan ml_*.py, generate_coin_pages.py y, por
~/.gemini/skills/_shared/precios.py, las skills y el widget.

Uso:
    python3 precios.py --tabla              # cómo quedaría la conversión inicial, sin tocar nada
    python3 precios.py --migrar             # agrega price_ars a las monedas que no lo tienen
"""
import json
import math
import os
import re
import sys

DOLAR_REF = 1700
FIJO_HASTA = 10000            # por debajo no es sensible al dólar
ESCALONES = ((20000, 500), (50000, 1000), (100000, 5000), (None, 10000))
# Tabla dictada por Ciru (30/12/2026): lo que vale en pesos cada precio pensado en dólares, sin
# importar la cotización. De 6 USD en adelante (y lo que no está acá) va por dólar y redondeo.
CONVERSION_USD = {1: 1500, 1.5: 2000, 2: 2500, 2.5: 3000, 3: 4000, 3.5: 5000,
                  4: 6000, 4.5: 6500, 5: 7500, 5.5: 8500}


def _num(v):
    try:
        n = float(v)
    except (TypeError, ValueError):
        return None
    return n if math.isfinite(n) and n > 0 else None


def _entero(n):
    return int(n) if float(n).is_integer() else n


def redondear_ars(monto):
    """Al múltiplo más cercano que toca por tramo (la mitad justa sube). Mínimo $500."""
    v = _num(monto)
    if v is None:
        return 0
    paso = next(p for hasta, p in ESCALONES if hasta is None or v <= hasta)
    return max(500, int(math.floor(v / paso + 0.5)) * paso)


def redondear_usd(monto):
    """Dólares al 0,5 más cercano, mínimo 0,5."""
    v = _num(monto)
    if v is None:
        return None
    return _entero(max(0.5, math.floor(v * 2 + 0.5) / 2))


def texto_usd(usd):
    return f"{_entero(usd)} USD"


def usd_publicado(coin):
    """El número de `price` ('2.5 USD' -> 2.5); None si es 'Consultar'."""
    m = re.match(r"^\s*(\d+(?:[.,]\d+)?)\s*(?:USD)?\s*$", str((coin or {}).get("price") or ""), re.I)
    return _entero(float(m.group(1).replace(",", "."))) if m and _num(m.group(1).replace(",", ".")) else None


def _base(coin):
    """price_ars; si a la moneda todavía le falta, el que le pondría --migrar."""
    usd = usd_publicado(coin)
    if usd is None:
        return None
    return _num(coin.get("price_ars")) or float(conversion_inicial(usd))


def es_fijo(coin):
    ars = _base(coin)
    return ars is not None and ars < FIJO_HASTA


def precio_ars(coin, blue=None):
    """Precio en pesos de hoy (int) o None si no tiene. Sin `blue`, al dólar de referencia."""
    if usd_publicado(coin) is None:
        return None
    blue = _num(blue) or DOLAR_REF
    ars = _base(coin)
    if ars < FIJO_HASTA:
        return int(round(ars))
    ref = _num(coin.get("price_ars_ref")) or DOLAR_REF
    hoy = redondear_ars(ars * blue / ref)
    return int(round(ars)) if hoy == redondear_ars(ars) else hoy


def precio_usd(coin, blue=None):
    """Equivalente en dólares. El de precio fijo sale de los pesos de hoy; el resto, de `price`."""
    if usd_publicado(coin) is None:
        return None
    if es_fijo(coin):
        return redondear_usd(_base(coin) / (_num(blue) or DOLAR_REF))
    return usd_publicado(coin)


def desde_usd(usd, blue=None):
    """Pesos que corresponden a un precio pensado en dólares: la tabla, o el dólar con redondeo."""
    return CONVERSION_USD.get(float(usd)) or redondear_ars(float(usd) * (_num(blue) or DOLAR_REF))


def campos(ars, blue=None, usd=None):
    """Los campos de coins.json para un precio en pesos: los pesos exactos, el USD redondeado.
    `usd` = lo que se escribió, si el precio se pensó en dólares (usd_tipeado)."""
    blue = _num(blue) or DOLAR_REF
    ars = int(round(float(ars)))
    out = {"price": texto_usd(redondear_usd(usd or ars / blue)), "price_ars": ars}
    if ars >= FIJO_HASTA:
        out["price_ars_ref"] = _entero(blue)
    return out


def fijar(coin, ars, blue=None, usd=None):
    """Escribe el precio en la moneda (en el lugar de `price`, para que el diff se lea)."""
    nuevo = campos(ars, blue, usd)
    viejo = [(k, v) for k, v in coin.items() if k not in ("price_ars", "price_ars_ref")]
    coin.clear()
    for k, v in viejo:
        if k == "price":
            coin.update(nuevo)
        else:
            coin[k] = v
    if "price" not in coin:
        coin.update(nuevo)
    return coin


def usd_tipeado(texto):
    """El número en dólares si el texto está en dólares ('15 usd', '15'); si no, None."""
    leido = _leer(texto)
    return leido[0] if leido and leido[1] else None


def interpretar(texto, blue=None):
    """Lo que se tipea como precio de venta -> pesos (int) o None.

    '3500', '3.500', '$3500', '800 pesos' -> esos pesos, exactos. '15 usd' o un número
    suelto menor que 1000 -> dólares, pasados a pesos con el redondeo de la página."""
    leido = _leer(texto)
    if not leido:
        return None
    n, es_usd = leido
    return desde_usd(n, blue) if es_usd else int(round(n))


def _leer(texto):
    """(número, es_usd) o None."""
    s = str(texto if texto is not None else "").strip().lower()
    m = re.search(r"\d[\d.,]*", s)
    if not m or re.search(r"-\s*\$?\s*\d", s):
        return None
    t = m.group().rstrip(".,")
    if re.fullmatch(r"\d{1,3}(?:\.\d{3})+(?:,\d+)?", t):
        t = t.replace(".", "").replace(",", ".")
    elif re.fullmatch(r"\d{1,3}(?:,\d{3})+(?:\.\d+)?", t):
        t = t.replace(",", "")
    else:
        t = t.replace(",", ".")
    n = _num(t)
    if n is None:
        return None
    es_usd = bool(re.search(r"usd|u\$s|us\$|d[oó]lar", s))
    es_ars = bool(re.search(r"\bars\b|pesos?\b", s))
    return n, es_usd or (n < 1000 and not es_ars)


def formato_ars(n):
    return "$" + f"{int(round(n)):,}".replace(",", ".")


def conversion_inicial(usd):
    return desde_usd(usd)


def migrar(coins):
    """Agrega price_ars (a 1700) a las que tienen precio y todavía no lo llevan. El `price` en
    dólares no se toca. Devuelve cuántas cambiaron."""
    n = 0
    for coin in coins:
        usd = usd_publicado(coin)
        if usd is None or coin.get("price_ars") is not None:
            continue
        price = coin["price"]
        fijar(coin, conversion_inicial(usd), DOLAR_REF)
        coin["price"] = price
        n += 1
    return n


def main():
    ruta = os.environ.get("POPPER_COINS_JSON") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "coins.json")
    with open(ruta, encoding="utf-8") as f:
        crudo = f.read()
    coins = json.loads(crudo)
    if "--tabla" in sys.argv:
        cuenta = {}
        for c in coins:
            u = usd_publicado(c)
            if u is not None and c.get("status") != "sold" and not c.get("hidden"):
                cuenta[u] = cuenta.get(u, 0) + 1
        for u in sorted(cuenta):
            p = conversion_inicial(u)
            print(f"{texto_usd(u):>10}  {formato_ars(p):>12}  {'fijo' if p < FIJO_HASTA else 'se mueve'}  {cuenta[u]}")
        return
    if "--migrar" in sys.argv:
        n = migrar(coins)
        if n:
            tmp = ruta + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                f.write(json.dumps(coins, ensure_ascii=False, indent=2) + ("\n" if crudo.endswith("\n") else ""))
            os.replace(tmp, ruta)
        print(f"{n} monedas con precio en pesos agregado.")
        return
    sys.exit(__doc__)


if __name__ == "__main__":
    main()
