// @vitest-environment node
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { describe, it, expect } from "vitest"

/*
  Lo público que no pasa por React: la imagen al compartir un enlace, la
  página 404 y la de sin conexión. Venían de la plantilla de la ferretería
  (naranja #E8590C, carbón y una llave inglesa); ahora llevan el emblema de
  LUNACELL en negro y dorado. Esto impide que la identidad vieja vuelva.
*/
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const leer = (archivo) => readFileSync(path.join(RAIZ, archivo), "utf8")
const HEREDADO = /E8590C|23272A|🔧|ferreter/i

describe("identidad pública", () => {
  it("al compartir el enlace se usa una imagen PNG de 1200×630, con URL absoluta", () => {
    const html = leer("index.html")
    const imagen = readFileSync(path.join(RAIZ, "public", "og-image.png"))

    expect(imagen.subarray(1, 4).toString()).toBe("PNG")
    expect([imagen.readUInt32BE(16), imagen.readUInt32BE(20)]).toEqual([1200, 630])
    expect(html).toContain('<meta property="og:image" content="https://lunacell.oviedoarnold.lat/og-image.png" />')
    expect(html).toContain('<meta name="twitter:image" content="https://lunacell.oviedoarnold.lat/og-image.png" />')
    expect(html).not.toContain("og-image.svg")
    expect(existsSync(path.join(RAIZ, "public", "og-image.svg"))).toBe(false)
  })

  it("la página 404 lleva el emblema y conserva sus dos enlaces", () => {
    const html = leer("public/404.html")

    expect(html).not.toMatch(HEREDADO)
    expect(html).toContain('src="/brand/lunacell-emblema.png"')
    expect(html).toContain("<title>Página no encontrada · LUNACELL</title>")
    expect(html).toContain('href="/dashboard"')
    expect(html).toContain('href="/"')
  })

  it("la página sin conexión lleva el emblema dentro, para no depender de la caché", () => {
    const html = leer("public/offline.html")
    const emblema = readFileSync(path.join(RAIZ, "public", "brand", "lunacell-emblema.png")).toString("base64")

    expect(html).not.toMatch(HEREDADO)
    expect(html).toContain(`src="data:image/png;base64,${emblema}"`)
    expect(html).toContain("<title>Sin conexión · LUNACELL</title>")
    expect(html).toContain('onclick="location.reload()"')
  })

  it("el icono de la llave inglesa ya no está", () => {
    expect(existsSync(path.join(RAIZ, "public", "icons", "icono.svg"))).toBe(false)
  })
})
