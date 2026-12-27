import { useEffect, useState } from "react"

/*
  El logotipo para una impresora térmica: una sola tinta, negro o nada.

  La impresora de tickets no imprime grises: el dorado del logo saldría como
  una trama de puntos. Cada píxel visible y no claro pasa a negro; el blanco
  y lo transparente quedan sin tinta. El resultado es una imagen como datos,
  así que la impresión y el PDF no la vuelven a pedir a la red.
*/
export const UMBRAL_DE_CLARO = 215

export function aUnaTinta(pixeles) {
  for (let i = 0; i < pixeles.length; i += 4) {
    const luz = 0.299 * pixeles[i] + 0.587 * pixeles[i + 1] + 0.114 * pixeles[i + 2]
    const tinta = pixeles[i + 3] > 127 && luz < UMBRAL_DE_CLARO

    pixeles[i] = 0
    pixeles[i + 1] = 0
    pixeles[i + 2] = 0
    pixeles[i + 3] = tinta ? 255 : 0
  }

  return pixeles
}

export function logoEnUnaTinta(imagen, documento = globalThis.document) {
  try {
    const lienzo = documento.createElement("canvas")
    lienzo.width = imagen.naturalWidth
    lienzo.height = imagen.naturalHeight
    const contexto = lienzo.getContext("2d")
    if (!contexto || !lienzo.width) return null

    contexto.drawImage(imagen, 0, 0)
    const datos = contexto.getImageData(0, 0, lienzo.width, lienzo.height)
    aUnaTinta(datos.data)
    contexto.putImageData(datos, 0, 0)

    return lienzo.toDataURL("image/png")
  } catch {
    // Sin lienzo (pruebas) o con la imagen bloqueada: se queda el logo con el filtro gris.
    return null
  }
}

export function useLogoEnUnaTinta(src) {
  const [datos, setDatos] = useState(null)

  useEffect(() => {
    if (typeof Image !== "function") return undefined

    let vigente = true
    const imagen = new Image()
    imagen.onload = () => {
      if (vigente) setDatos(logoEnUnaTinta(imagen))
    }
    imagen.src = src

    return () => {
      vigente = false
    }
  }, [src])

  return datos
}
