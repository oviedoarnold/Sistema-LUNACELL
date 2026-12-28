/*
  Los importes cuando el precio ya trae el ISV (0069), con la misma regla que
  incluir_isv_en_precios() y entregar_pedido() en la base:

  - total = suma de precio final × cantidad, exacto;
  - precio de la línea = precio final × 100 ÷ (100 + tasa), a dos decimales;
  - importe gravado = suma de las líneas; ISV = total − gravado.

  Todo en centavos y con enteros, para que la pantalla muestre antes de cobrar
  exactamente lo que guardará la base. La tasa es la de la empresa.
*/

const aCentavos = (valor) => Math.round(Number(valor || 0) * 100)

// El precio sin ISV de un precio final, en centavos, redondeado como round(…, 2) de PostgreSQL.
function centavosSinIsv(centavos, tasa) {
  const base = 10000 + Math.round(Number(tasa || 0) * 100)
  const numerador = centavos * 10000

  return Math.floor((2 * numerador + base) / (2 * base))
}

export function precioSinIsv(precioFinal, tasa) {
  return centavosSinIsv(aCentavos(precioFinal), tasa) / 100
}

/*
  `renglones`: [{ precio, cantidad }] con el precio final. Devuelve el gravado
  (`subtotal`), el ISV y el total, como calculateCartTotals().
*/
export function totalesConIsvIncluido(renglones, tasa) {
  let total = 0
  let gravado = 0

  for (const { precio, cantidad } of renglones || []) {
    const centavos = aCentavos(precio)
    const unidades = Number(cantidad || 0)

    total += centavos * unidades
    gravado += centavosSinIsv(centavos, tasa) * unidades
  }

  return { subtotal: gravado / 100, tax: (total - gravado) / 100, total: total / 100 }
}
