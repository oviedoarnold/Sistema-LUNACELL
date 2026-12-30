/*
  0071 contra PostgreSQL de verdad: marcas_para_buscar_productos() da a cualquier
  usuario activo de la empresa (también al vendedor sin «products» y al contador) el
  nombre de la marca de cada producto activo, para el filtro de los buscadores. Nada de
  otra empresa, nada para el inactivo, el que debe cambiar la contraseña ni anon. Solo
  lee: no cambia productos, marcas ni ninguna otra tabla.
*/

import { describe, it, expect } from "vitest"

import { crearEmpresa, crearVendedor } from "./fixtures.mjs"
import { usarBaseDePrueba } from "./ayudantes.mjs"

let db = null

const { como } = usarBaseDePrueba((b) => {
  db = b.admin
})

const MARCAS = "select id, marca from public.marcas_para_buscar_productos() order by marca nulls last, id"

async function rechazo(promesa) {
  try {
    await promesa
  } catch (error) {
    return error.code
  }

  throw new Error("Se esperaba un error y la consulta pasó")
}

const insertar = async (consulta, valores) => (await db.query(consulta, valores)).rows[0].id

/*
  Una empresa con dos marcas (una desactivada), cuatro productos (uno sin marca y uno
  inactivo), un vendedor de ruta solo con «pos» y un contador.
*/
async function empresa(nombre = "Marcas") {
  const admin = await crearEmpresa(db, nombre)
  const id = admin.empresa
  const marca = (nombreMarca, abreviatura, activa = true) =>
    insertar("insert into marcas_producto (empresa_id, nombre, abreviatura, activa) values ($1, $2, $3, $4) returning id", [
      id,
      nombreMarca,
      abreviatura,
      activa,
    ])
  const producto = (codigo, marcaId, activo = true) =>
    insertar(
      "insert into productos (empresa_id, codigo, nombre, categoria, precio, marca_id, activo) values ($1, $2, $3, 'Cargador', 100, $4, $5) returning id",
      [id, codigo, `Producto ${codigo}`, marcaId, activo]
    )

  const samsung = await marca("Samsung", "SAM")
  const vieja = await marca("Marca vieja", "VIE", false)

  const conMarca = await producto("P-1", samsung)
  const deMarcaDesactivada = await producto("P-2", vieja)
  const sinMarca = await producto("P-3", null)
  const inactivo = await producto("P-4", samsung, false)

  const ruta = await insertar("insert into ubicaciones (empresa_id, nombre, tipo) values ($1, 'Ruta', 'camion') returning id", [id])
  const vendedor = await crearVendedor(db, { empresa: id, ubicacion: ruta, permisos: ["pos"] })
  const contador = await crearVendedor(db, { empresa: id, permisos: ["products-read", "inventory-all"] })

  await db.query("update usuarios set rol = 'contador' where auth_id = $1", [contador.authId])

  return { admin, id, vendedor, contador, conMarca, deMarcaDesactivada, sinMarca, inactivo }
}

const esperadas = (e) =>
  [
    { id: e.deMarcaDesactivada, marca: "Marca vieja" },
    { id: e.conMarca, marca: "Samsung" },
    { id: e.sinMarca, marca: null },
  ]

describe("0071: cualquier usuario activo de la empresa ve la marca de cada producto", () => {
  it("administrador, vendedor sin «products» y contador: cada producto activo con su marca; la desactivada sale y el inactivo no", async () => {
    const e = await empresa()

    for (const quien of [e.admin, e.vendedor, e.contador]) {
      expect((await como(quien.authId, MARCAS)).rows).toEqual(esperadas(e))
    }
  })

  it("devuelve solo el id y el nombre de la marca", async () => {
    const e = await empresa()
    const { fields } = await como(e.vendedor.authId, MARCAS)

    expect(fields.map((f) => f.name)).toEqual(["id", "marca"])
  })
})

describe("0071: los demás no ven nada", () => {
  it("inactivo, con contraseña por cambiar y anon: rechazados con 42501", async () => {
    const e = await empresa()
    const inactivo = await crearVendedor(db, { empresa: e.id, permisos: ["pos"], activo: false })
    const porCambiar = await crearVendedor(db, { empresa: e.id, permisos: ["pos"] })

    await db.query("update usuarios set debe_cambiar_contrasena = true where auth_id = $1", [porCambiar.authId])

    for (const quien of [inactivo, porCambiar]) {
      expect(await rechazo(como(quien.authId, MARCAS))).toBe("42501")
    }

    expect(await rechazo(como(null, MARCAS))).toBe("42501")
  })

  it("un usuario de otra empresa solo ve sus productos, nunca los ajenos", async () => {
    const e = await empresa("Una")
    const otra = await empresa("Otra")

    for (const quien of [otra.admin, otra.vendedor]) {
      const ids = (await como(quien.authId, MARCAS)).rows.map((r) => r.id)

      expect(ids.sort()).toEqual([otra.conMarca, otra.deMarcaDesactivada, otra.sinMarca].sort())
      expect(ids).not.toContain(e.conMarca)
    }
  })

  it("las tablas de marcas siguen cerradas a la sesión", async () => {
    const e = await empresa()

    expect(await rechazo(como(e.vendedor.authId, "select * from marcas_producto"))).toBe("42501")
  })
})

describe("0071: solo lee", () => {
  it("es stable, security definer, con search_path vacío y ejecutable solo por authenticated", async () => {
    const { rows } = await db.query(
      `select p.provolatile, p.prosecdef, p.proconfig,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as authenticated
         from pg_proc p
        where p.oid = 'public.marcas_para_buscar_productos()'::regprocedure`
    )

    expect(rows).toEqual([{ provolatile: "s", prosecdef: true, proconfig: ['search_path=""'], anon: false, authenticated: true }])
  })

  it("consultarla no cambia productos ni marcas", async () => {
    const e = await empresa()
    const foto = async () =>
      (
        await db.query(
          `select (select md5(string_agg(t::text, '|' order by t.id)) from productos t where empresa_id = $1) as productos,
                  (select md5(string_agg(t::text, '|' order by t.id)) from marcas_producto t where empresa_id = $1) as marcas`,
          [e.id]
        )
      ).rows[0]

    const antes = await foto()
    await como(e.vendedor.authId, MARCAS)
    await como(e.contador.authId, MARCAS)

    expect(await foto()).toEqual(antes)
  })
})
