import { vi } from "vitest"

/*
  Doble de Supabase para las pruebas.

  Guarda las tablas en memoria y responde a las mismas cadenas de llamadas
  que usa la aplicación. Evita depender de la red y permite provocar casos
  que contra la base real serían difíciles de montar, como una cuenta
  válida que nadie invitó.
*/

/*
  Las fechas se comparan como instantes y no como texto: la base guarda
  "2026-10-01T10:00:00Z" y la consulta puede pedir "2026-10-01T06:00:00.000Z",
  que como texto no se ordenan bien entre sí.
*/
const comoComparable = (valor) => {
  if (typeof valor === "string" && valor.includes("T") && !Number.isNaN(Date.parse(valor))) {
    return Date.parse(valor)
  }

  return valor
}

const COMPARADORES = {
  eq: (a, b) => a === b,
  in: (a, b) => b.includes(a),
  gt: (a, b) => comoComparable(a) > comoComparable(b),
  gte: (a, b) => comoComparable(a) >= comoComparable(b),
  lt: (a, b) => comoComparable(a) < comoComparable(b),
  // `or` llega como lista de [columna, valor] y basta con que uno coincida.
  or: (fila, condiciones) => condiciones.some(([c, v]) => fila[c] === v),
}

function aplicarFiltros(filas, filtros) {
  return filas.filter((fila) =>
    filtros.every(([columna, valor, operador = "eq"]) =>
      operador === "or"
        ? COMPARADORES.or(fila, valor)
        : COMPARADORES[operador](fila[columna], valor)
    )
  )
}

/*
  Solo entiende lo que usa la aplicación: "col.eq.valor,col.eq.valor".
  Cualquier otra cosa es un error de la prueba, no un caso a simular.
*/
function leerOr(expresion) {
  return expresion.split(",").map((parte) => {
    const [columna, operador, ...resto] = parte.split(".")

    if (operador !== "eq") throw new Error(`or() no soporta "${parte}"`)

    return [columna, resto.join(".")]
  })
}

const compararPor = (orden) => (a, b) => {
  for (const [columna, ascendente] of orden) {
    const diferencia = String(a[columna]).localeCompare(String(b[columna]))

    if (diferencia !== 0) return ascendente ? diferencia : -diferencia
  }

  return 0
}

/*
  Con qué columna apunta una tabla hija a su padre. Va explícito y no
  deducido del plural: "cotizaciones" quitándole la s da "cotizacione",
  y el detalle quedaba sin enlazar sin que nada avisara.
*/
const LLAVE_HACIA = {
  empresas: "empresa_id",
  usuarios: "usuario_id",
  productos: "producto_id",
  clientes: "cliente_id",
  proveedores: "proveedor_id",
  ventas: "venta_id",
  cotizaciones: "cotizacion_id",
  traslados: "traslado_id",
  saldos_iniciales_cliente: "saldo_inicial_id",
}

function llaveHacia(tablaPadre) {
  const llave = LLAVE_HACIA[tablaPadre]

  if (!llave) {
    throw new Error(
      `El doble de Supabase no sabe con qué columna se enlaza ${tablaPadre}.`
    )
  }

  return llave
}

/*
  Pares de tablas unidos por más de una llave foránea en la base real. Ahí
  PostgREST no adivina: si la consulta no dice cuál usar
  (`tabla!llave(...)`), responde PGRST201 y no devuelve ninguna fila.

  permisos_usuario apunta a usuarios por usuario_id y, desde 0021, también
  por (usuario_id, empresa_id).
*/
const RELACIONES_AMBIGUAS = {
  "usuarios>permisos_usuario": ["permisos_usuario_usuario_id_fkey", "permisos_usuario_de_un_usuario_de_mi_empresa"],
}

function errorDeRelacionAmbigua(tablaPadre, tablaHija) {
  return {
    code: "PGRST201",
    message: `Could not embed because more than one relationship was found for '${tablaPadre}' and '${tablaHija}'`,
  }
}

// Separa por comas de primer nivel: las de dentro de un embebido `tabla (a, b)` no cortan.
function partesDeLaSeleccion(columnas) {
  const partes = []
  let profundidad = 0
  let actual = ""

  for (const caracter of columnas) {
    if (caracter === "(") profundidad += 1
    if (caracter === ")") profundidad -= 1

    if (caracter === "," && profundidad === 0) {
      partes.push(actual)
      actual = ""
    } else {
      actual += caracter
    }
  }

  return [...partes, actual].map((c) => c.trim()).filter(Boolean)
}

/*
  Columnas que la base no concede a `authenticated` (privilegios de columna).
  Pedirlas, también con `*`, hace fallar toda la consulta, como en PostgREST.
*/
const COLUMNAS_NO_CONCEDIDAS = {
  regalias_venta: ["costo_unitario", "precio_unitario"],
}

// Las columnas que agrega la 0072 a traslados (ver la opción sinMigraciones).
const COLUMNAS_DE_LA_0072 = ["cancelado_por", "cancelado_por_nombre", "cancelado_en", "cancelado_lado", "motivo_cancelacion"]

function exigirColumnasConcedidas(tabla, lista) {
  const cerradas = COLUMNAS_NO_CONCEDIDAS[tabla] || []

  if (cerradas.length && lista.some((c) => c === "*" || cerradas.includes(c))) {
    throw Object.assign(new Error("columna no concedida"), {
      respuesta: { code: "42501", message: `permission denied for table ${tabla}` },
    })
  }
}

function proyectar(fila, columnas, tablas, tablaPadre) {
  const listaDeColumnas = partesDeLaSeleccion(columnas || "*")

  exigirColumnasConcedidas(tablaPadre, listaDeColumnas)

  const salida = listaDeColumnas.includes("*") ? { ...fila } : {}

  for (const parte of listaDeColumnas) {
    if (parte === "*") continue

    const anidada = parte.match(/^(\w+)(?:!(\w+))?\s*\(([\s\S]*)\)$/)

    if (anidada) {
      const [, tablaHija, llaveElegida, columnasHijas] = anidada
      const posibles = RELACIONES_AMBIGUAS[`${tablaPadre}>${tablaHija}`]

      if (posibles && !posibles.includes(llaveElegida)) {
        throw Object.assign(new Error("relación ambigua"), {
          respuesta: errorDeRelacionAmbigua(tablaPadre, tablaHija),
        })
      }

      exigirColumnasConcedidas(tablaHija, partesDeLaSeleccion(columnasHijas))

      const llave = llaveHacia(tablaPadre)

      const hijas = (tablas[tablaHija] || []).filter(
        (h) => h[llave] === fila.id
      )

      salida[tablaHija] = hijas.map((h) =>
        proyectar(h, columnasHijas, tablas, tablaHija)
      )

      continue
    }

    salida[parte] = fila[parte]
  }

  return salida
}

/*
  Las vistas de la base se recalculan en cada consulta, igual que en
  PostgreSQL. Así una prueba que registra un movimiento ve el stock nuevo
  sin tener que actualizar dos lugares a mano.
*/
const VISTAS = {
  // Sin el costo, como la vista desde la 0035.
  productos_con_stock: (datos) =>
    (datos.productos || []).map((fila) => {
      const producto = { ...fila }
      delete producto.costo

      return producto
    }).map((producto) => ({
      ...producto,
      stock: (datos.movimientos_inventario || [])
        .filter((m) => m.producto_id === producto.id)
        .reduce((suma, m) => suma + Number(m.cantidad), 0),
    })),

  stock_actual: (datos) =>
    VISTAS.productos_con_stock(datos).map((p) => ({
      producto_id: p.id,
      empresa_id: p.empresa_id,
      codigo: p.codigo,
      nombre: p.nombre,
      stock_minimo: p.stock_minimo,
      stock: p.stock,
    })),

  /*
    La existencia por ubicación, igual que en la base: parte de las
    UBICACIONES activas y no de las celdas, así que una ubicación sin celda
    para un producto sale con 0.

    Lo que este doble NO reproduce es la visibilidad: en PostgreSQL la vista
    filtra por usuario_ve_ubicacion(), y eso se prueba contra el motor real
    en pruebas-sql, donde se puede autenticar a alguien. Aquí las filas que
    se siembran SON las que el usuario vería, que es precisamente lo que la
    pantalla tiene que respetar sin añadir ni quitar.
  */
  existencias_por_ubicacion: (datos) => {
    const filas = []

    for (const u of datos.ubicaciones || []) {
      if (u.activa === false) continue

      for (const p of datos.productos || []) {
        if (p.activo === false) continue
        if (p.empresa_id !== u.empresa_id) continue

        const celda = (datos.inventario_ubicacion || []).find(
          (c) => c.ubicacion_id === u.id && c.producto_id === p.id
        )

        filas.push({
          empresa_id: u.empresa_id,
          ubicacion_id: u.id,
          ubicacion: u.nombre,
          ubicacion_tipo: u.tipo,
          producto_id: p.id,
          codigo: p.codigo,
          producto: p.nombre,
          cantidad: celda ? Number(celda.cantidad) : 0,
        })
      }
    }

    return filas
  },
}

/*
  Los identificadores se numeran con un contador y no con la hora.

  Antes eran `nuevo-${Date.now()}-${i}`, y dos inserciones dentro del mismo
  milisegundo recibían el mismo id. Lo que se rompía no era la inserción
  sino la lectura posterior: quien buscaba el registro recién creado por su
  id encontraba el anterior, y una prueba de dos facturas seguidas comparaba
  la primera consigo misma. Pasaba solo en máquinas rápidas.
*/
let ultimoId = 0

const siguienteId = () => `fila-${++ultimoId}`

/*
  Columnas que la base rellena sola. El código de la aplicación no las
  envía porque el esquema las declara con default now(); sin esto llegan
  sin fecha y cualquier orden por fecha queda al azar.
*/
const COLUMNA_DE_FECHA = {
  ventas: "fecha",
  cotizaciones: "fecha",
  abonos: "fecha",
  movimientos_inventario: "fecha",
  productos: "creado_en",
  clientes: "creado_en",
  proveedores: "creado_en",
  ubicaciones: "creada_en",
}

/*
  Otras columnas con default en el esquema. Misma razón que las fechas: la
  aplicación no las envía porque la base las rellena, y sin esto la fila
  recién insertada vuelve sin ellas. Se agregan solo las que alguna prueba
  necesita; declararlas todas obligaría a mantener aquí una copia del
  esquema.
*/
const VALORES_POR_OMISION = {
  ubicaciones: { activa: true },
}

function valoresPorOmision(tabla) {
  const columna = COLUMNA_DE_FECHA[tabla]

  return {
    ...(columna ? { [columna]: new Date().toISOString() } : {}),
    ...(VALORES_POR_OMISION[tabla] || {}),
  }
}

export function crearSupabaseFalso({
  tablas = {},
  cuentas = [],
  sesionInicial = null,
  fallarEn = {},
  fallarAlmacenamiento = {},
  funciones = {},
  /*
    RPC que una prueba quiere simular por su cuenta (por ejemplo las del
    modo sin conexión): { nombre: (argumentos, { datos, sesion }) => respuesta }.
  */
  rpcsExtra = {},
  /*
    Migraciones que la prueba quiere como NO instaladas, por ejemplo ["0072"]:
    sus columnas pedidas por nombre fallan con 42703 y sus funciones no existen,
    como en una base que todavía no la tiene.
  */
  sinMigraciones = [],
} = {}) {
  const datos = JSON.parse(JSON.stringify(tablas))
  let sesion = sesionInicial
  const suscriptores = []

  /*
    Devuelve el error configurado para esa tabla, si lo hay. Acepta tanto
    { productos: error } como { productos: { insert: error } }, para poder
    romper solo una operacion.
  */
  const fallaDe = (nombreTabla, accion) => {
    const configurada = fallarEn[nombreTabla]

    if (!configurada) return null

    if (configurada.message || configurada.code) return configurada

    return configurada[accion] || null
  }

  const consulta = (nombreTabla) => {
    const estado = {
      accion: "select",
      columnas: "*",
      filtros: [],
      registro: null,
      orden: [],
      saltar: 0,
      tope: null,
    }

    /*
      Lo que devuelve supabase-js: las filas, o el error de PostgREST si la
      consulta misma no se puede resolver (como una relación ambigua).
    */
    const resultadoDeLaConsulta = () => {
      try {
        return { data: ejecutar(), error: null }
      } catch (falla) {
        if (falla.respuesta) return { data: null, error: falla.respuesta }
        throw falla
      }
    }

    const ejecutar = () => {
      const vista = VISTAS[nombreTabla]
      const filas = vista ? vista(datos) : datos[nombreTabla] || []

      if (estado.accion === "select") {
        if (sinMigraciones.includes("0072") && nombreTabla === "traslados" && partesDeLaSeleccion(estado.columnas).some((c) => COLUMNAS_DE_LA_0072.includes(c))) {
          throw Object.assign(new Error("columna inexistente"), {
            respuesta: { code: "42703", message: "column traslados.cancelado_en does not exist" },
          })
        }

        const encontradas = aplicarFiltros(filas, estado.filtros).map((f) =>
          proyectar(f, estado.columnas, datos, nombreTabla)
        )

        if (estado.orden.length > 0) {
          encontradas.sort(compararPor(estado.orden))
        }

        return estado.tope === null
          ? encontradas.slice(estado.saltar)
          : encontradas.slice(estado.saltar, estado.saltar + estado.tope)
      }

      if (estado.accion === "insert") {
        const nuevos = (
          Array.isArray(estado.registro) ? estado.registro : [estado.registro]
        ).map((r) => ({
          id: r.id || siguienteId(),
          ...valoresPorOmision(nombreTabla),
          // Como el disparador de la 0059: la cotización nueva es de la ubicación de quien la crea.
          ...(nombreTabla === "cotizaciones" ? { ubicacion_id: usuarioDeLaSesion()?.ubicacion_id || null } : {}),
          ...r,
        }))

        datos[nombreTabla] = [...filas, ...nuevos]

        return nuevos
      }

      if (estado.accion === "update") {
        const objetivo = aplicarFiltros(filas, estado.filtros)

        // Como el disparador de la 0072: desactivar un producto exige «Eliminar productos».
        if (!sinMigraciones.includes("0072") && nombreTabla === "productos" && estado.registro?.activo === false && objetivo.some((f) => f.activo !== false)) {
          const quien = usuarioDeLaSesion()
          const puede =
            !quien ||
            quien.rol === "admin" ||
            (datos.permisos_usuario || []).some((p) => p.usuario_id === quien.id && p.seccion === "products-delete")

          if (!puede) {
            throw Object.assign(new Error("sin permiso"), { respuesta: { code: "42501", message: "No tienes permiso para eliminar productos" } })
          }
        }

        datos[nombreTabla] = filas.map((f) =>
          objetivo.includes(f) ? { ...f, ...estado.registro } : f
        )

        return objetivo.map((f) => ({ ...f, ...estado.registro }))
      }

      if (estado.accion === "delete") {
        const objetivo = aplicarFiltros(filas, estado.filtros)

        datos[nombreTabla] = filas.filter((f) => !objetivo.includes(f))

        return objetivo
      }

      return []
    }

    const constructor = {
      select(columnas) {
        estado.columnas = columnas || "*"
        if (estado.accion === "select") estado.accion = "select"
        return constructor
      },
      insert(registro) {
        estado.accion = "insert"
        estado.registro = registro
        return constructor
      },
      update(registro) {
        estado.accion = "update"
        estado.registro = registro
        return constructor
      },
      delete() {
        estado.accion = "delete"
        return constructor
      },
      eq(columna, valor) {
        estado.filtros.push([columna, valor])
        return constructor
      },
      in(columna, valores) {
        estado.filtros.push([columna, valores, "in"])
        return constructor
      },
      gt(columna, valor) {
        estado.filtros.push([columna, valor, "gt"])
        return constructor
      },
      gte(columna, valor) {
        estado.filtros.push([columna, valor, "gte"])
        return constructor
      },
      lt(columna, valor) {
        estado.filtros.push([columna, valor, "lt"])
        return constructor
      },
      or(expresion) {
        estado.filtros.push([null, leerOr(expresion), "or"])
        return constructor
      },
      // Como PostgREST: se ordena por cada columna en el orden en que se pide.
      order(columna, { ascending = true } = {}) {
        estado.orden.push([columna, ascending])
        return constructor
      },
      limit(cantidad) {
        estado.tope = cantidad
        return constructor
      },
      // Los dos extremos incluidos, igual que range() de supabase-js.
      range(desde, hasta) {
        estado.saltar = desde
        estado.tope = hasta - desde + 1
        return constructor
      },
      /*
        fallarEn permite provocar el error que devolveria la base. Sin esto
        no habia forma de comprobar que la aplicacion avisa cuando algo
        falla, que es justo lo que el usuario ve cuando algo se rompe.
      */
      maybeSingle() {
        const falla = fallaDe(nombreTabla, estado.accion)
        if (falla) return Promise.resolve({ data: null, error: falla })

        const { data: filas, error } = resultadoDeLaConsulta()
        if (error) return Promise.resolve({ data: null, error })

        return Promise.resolve({ data: filas[0] || null, error: null })
      },
      single() {
        const falla = fallaDe(nombreTabla, estado.accion)
        if (falla) return Promise.resolve({ data: null, error: falla })

        const { data: filas, error } = resultadoDeLaConsulta()
        if (error) return Promise.resolve({ data: null, error })

        return Promise.resolve(
          filas.length
            ? { data: filas[0], error: null }
            : { data: null, error: { message: "sin filas" } }
        )
      },
      then(resolver) {
        const falla = fallaDe(nombreTabla, estado.accion)

        return Promise.resolve(
          falla ? { data: null, error: falla } : resultadoDeLaConsulta()
        ).then(resolver)
      },
    }

    return constructor
  }

  const avisar = () => {
    suscriptores.forEach((cb) => cb("CAMBIO", sesion))
  }

  /*
    La numeración vive en la base, así que el doble la imita: entrega el
    número guardado y aparta el siguiente.
  */
  // Como precio_de_venta() (0059): el de la ubicación de la sesión, el general y el del catálogo.
  const precioDeVenta = (producto, clienteId) => {
    const ubicacion = usuarioDeLaSesion()?.ubicacion_id
    const deUbicacion = (datos.precios_por_ubicacion || []).find(
      (e) => e.cliente_id === clienteId && e.producto_id === producto.id && e.ubicacion_id === ubicacion
    )
    const especial = (datos.precios_por_cliente || []).find(
      (e) => e.cliente_id === clienteId && e.producto_id === producto.id
    )

    return Number(deUbicacion?.precio ?? especial?.precio ?? producto.precio)
  }

  const siguienteCorrelativo = (tipo) => {
    const columna =
      tipo === "factura"
        ? "proximo_correlativo_factura"
        : "proximo_correlativo_cotizacion"

    const empresa = (datos.empresas || [])[0]

    if (!empresa) {
      return { data: null, error: { message: "sin empresa" } }
    }

    const numero = empresa[columna]

    empresa[columna] = numero + 1

    return { data: numero, error: null }
  }

  /*
    La venta por ubicación, como registrar_venta_ubicacion() desde la 0017:
    la ubicación sale del usuario de la sesión, los importes del catálogo y
    de la empresa, y el número del contador que corresponde. Escribe la
    venta, su detalle, la salida en el libro y el descuento de la celda, o
    nada.

    No reproduce candados ni RLS: eso se prueba contra el motor real en
    pruebas-sql. Sí reproduce los rechazos con sus códigos, porque son lo
    que la pantalla tiene que traducir.
  */
  const rechazo = (code, message) => ({ data: null, error: { code, message } })

  const redondear = (n) => Math.round(Number(n) * 100) / 100

  /*
    Como cargo_de_cobros_distinto() de la 0044: tarjeta y enlace tienen que venir
    con el porcentaje vigente de la empresa y su cargo. Sin cargo ni tasa es una
    versión anterior y pasa.
  */
  const cargoDistinto = (cobros) => {
    const empresa = (datos.empresas || [])[0] || {}
    // Desde la 0067, en la ubicación de quien cobra: donde no se cobra, rige 0.
    const usuario = (datos.usuarios || []).find((u) => u.auth_id === sesion?.user?.id)
    const ubicacion = (datos.ubicaciones || []).find((u) => u.id === usuario?.ubicacion_id)
    const cobra = ubicacion?.cobra_cargo !== false

    for (const c of cobros || []) {
      if (c.medio !== "tarjeta" && c.medio !== "enlace") continue
      if (c.tasa === undefined && c.cargo === undefined) continue

      const rige = cobra ? Number(empresa[`tasa_cargo_${c.medio}`]) : 0
      const cargo = Math.round((Math.round(Number(c.monto) * 100) * Math.round(rige * 100)) / 10000) / 100

      if ((c.tasa !== undefined && Number(c.tasa) !== rige) || (c.cargo !== undefined && Number(c.cargo) !== cargo)) {
        const etiqueta = c.medio === "tarjeta" ? "Tarjeta" : "Enlace de pago"

        return cobra
          ? `El porcentaje adicional de ${etiqueta} es ${rige} %. Revisa el total y vuelve a confirmar.`
          : `En ${ubicacion.nombre} no se cobra porcentaje adicional por ${etiqueta.toLowerCase()}. Revisa el total y vuelve a confirmar.`
      }
    }

    return null
  }

  const tasaUnica = (cobros) => {
    const tasas = new Set((cobros || []).filter((c) => c.medio === "tarjeta" || c.medio === "enlace").map((c) => c.tasa))

    return tasas.size === 1 ? ([...tasas][0] ?? null) : null
  }

  const soloDigitos = (valor, ancho) =>
    String(valor ?? "").replace(/\D/g, "").padStart(ancho, "0").slice(-ancho)

  const huellaDe = (forma, cliente, renglones) =>
    `${forma}|${cliente || "-"}|` +
    renglones
      .map((r) => `${r.producto_id}x${r.cantidad}`)
      .sort()
      .join(",")

  const venderEnUbicacion = ({
    p_items,
    p_forma_pago,
    p_cliente_id = null,
    p_nombre_cliente = null,
    p_rtn_comprador = "",
    p_fecha_vencimiento = null,
    p_nota = "",
    p_clave_idempotencia = null,
  }) => {
    const usuario = (datos.usuarios || []).find(
      (u) => u.auth_id === sesion?.user?.id && u.activo !== false
    )

    if (!usuario) {
      return rechazo("42501", "Solo un usuario activo de una empresa puede registrar ventas")
    }

    if (!usuario.ubicacion_id) {
      return rechazo(
        "LV001",
        "No tienes una ubicación operativa asignada. Pide que te asignen desde dónde trabajas antes de facturar."
      )
    }

    const empresa = (datos.empresas || []).find((e) => e.id === usuario.empresa_id)
    const ubicacion = (datos.ubicaciones || []).find(
      (u) => u.id === usuario.ubicacion_id && u.empresa_id === usuario.empresa_id
    )

    if (!empresa || !ubicacion) {
      return rechazo("42501", "La ubicación operativa no pertenece a tu empresa")
    }

    if (ubicacion.activa === false) {
      return rechazo("LV002", `La ubicación «${ubicacion.nombre}» está desactivada y no puede facturar.`)
    }

    if (ubicacion.vende === false) {
      return rechazo("LV008", `La ubicación «${ubicacion.nombre}» no está habilitada para vender.`)
    }

    const forma = p_forma_pago || "contado"

    if (!Array.isArray(p_items) || p_items.length === 0) {
      return rechazo("LV003", "La venta no tiene renglones")
    }

    if (!["contado", "credito"].includes(forma)) {
      return rechazo("LV003", `Forma de pago desconocida: ${forma}`)
    }

    if (forma === "credito" && !p_cliente_id) {
      return rechazo("LV004", "Para una venta a crédito debes seleccionar un cliente registrado")
    }

    // Mismo producto en dos renglones: se suman antes de comprobar nada.
    const agrupado = new Map()

    for (const item of p_items) {
      agrupado.set(
        item.producto_id,
        (agrupado.get(item.producto_id) || 0) + Number(item.cantidad)
      )
    }

    const pedido = [...agrupado].map(([producto_id, cantidad]) => ({ producto_id, cantidad }))

    if (pedido.some((r) => !(r.cantidad > 0))) {
      return rechazo("LV003", "La cantidad de cada producto debe ser mayor que cero")
    }

    if (p_clave_idempotencia) {
      const previa = (datos.ventas || []).find(
        (v) => v.empresa_id === empresa.id && v.clave_idempotencia === p_clave_idempotencia
      )

      if (previa) {
        const renglonesPrevios = (datos.detalle_venta || []).filter(
          (d) => d.venta_id === previa.id
        )

        if (
          huellaDe(previa.forma_pago, previa.cliente_id, renglonesPrevios) !==
          huellaDe(forma, p_cliente_id, pedido)
        ) {
          return rechazo(
            "LV005",
            `La clave ${p_clave_idempotencia} ya se usó para una venta distinta de esta empresa`
          )
        }

        return {
          data: {
            venta_id: previa.id,
            numero_factura: previa.numero_factura,
            correlativo: previa.correlativo,
            ubicacion_id: previa.ubicacion_id,
            es_fiscal: Boolean(previa.es_fiscal),
            subtotal: previa.subtotal,
            isv: previa.isv,
            total: previa.total,
            repetida: true,
          },
          error: null,
        }
      }
    }

    const celdas = datos.inventario_ubicacion || []
    let subtotal = 0

    for (const renglon of pedido) {
      const producto = (datos.productos || []).find(
        (p) => p.id === renglon.producto_id && p.empresa_id === empresa.id && p.activo !== false
      )

      if (!producto) {
        return rechazo("LV006", "Uno de los productos no existe o está inactivo")
      }

      const celda = celdas.find(
        (c) => c.ubicacion_id === ubicacion.id && c.producto_id === renglon.producto_id
      )
      const disponible = celda ? Number(celda.cantidad) : 0

      if (disponible < renglon.cantidad) {
        return rechazo(
          "LV007",
          `No hay suficiente «${producto.nombre}» en ${ubicacion.nombre}: hay ${disponible}, se piden ${renglon.cantidad}`
        )
      }

      renglon.producto = producto
      subtotal += redondear(precioDeVenta(producto, p_cliente_id) * renglon.cantidad)
    }

    const tasa = empresa.tasa_isv ?? 15
    subtotal = redondear(subtotal)
    const isv = redondear((subtotal * tasa) / 100)
    const total = redondear(subtotal + isv)

    const fiscal =
      ubicacion.emite_fiscal === true &&
      String(empresa.cai || "").trim() !== "" &&
      Number(empresa.rango_hasta || 0) > 0 &&
      Boolean(empresa.fecha_limite_emision)

    // Cada documento consume su propio contador, y solo si la venta entra.
    const columna = fiscal ? "proximo_correlativo_factura" : "proximo_correlativo_interno"
    const correlativo = Number(empresa[columna] ?? 1)

    empresa[columna] = correlativo + 1

    const numero = fiscal
      ? [
          soloDigitos(empresa.establecimiento, 3),
          soloDigitos(empresa.punto_emision, 3),
          soloDigitos(empresa.tipo_documento, 2),
          soloDigitos(correlativo, 8),
        ].join("-")
      : `VTA-${String(correlativo).padStart(6, "0")}`

    const credito = forma === "credito"

    const venta = {
      id: siguienteId(),
      ...valoresPorOmision("ventas"),
      empresa_id: empresa.id,
      cliente_id: p_cliente_id,
      usuario_id: usuario.id,
      ubicacion_id: ubicacion.id,
      numero_factura: numero,
      correlativo,
      es_fiscal: fiscal,
      nombre_cliente: String(p_nombre_cliente || "").trim() || "Consumidor Final",
      rtn_comprador: p_rtn_comprador || "",
      subtotal,
      isv,
      tasa_isv: tasa,
      total,
      forma_pago: forma,
      fecha_vencimiento: credito ? p_fecha_vencimiento : null,
      estado: credito ? "pendiente" : "pagada",
      cai_emision: fiscal ? empresa.cai || "" : "",
      rango_desde_emision: fiscal ? empresa.rango_desde : null,
      rango_hasta_emision: fiscal ? empresa.rango_hasta : null,
      fecha_limite_emision_emision: fiscal ? empresa.fecha_limite_emision : null,
      nota: p_nota || "",
      clave_idempotencia: p_clave_idempotencia,
    }

    datos.ventas = [...(datos.ventas || []), venta]

    for (const renglon of pedido) {
      const { producto, producto_id, cantidad } = renglon

      datos.detalle_venta = [
        ...(datos.detalle_venta || []),
        {
          id: siguienteId(),
          empresa_id: empresa.id,
          venta_id: venta.id,
          producto_id,
          nombre: producto.nombre,
          codigo: producto.codigo || "",
          cantidad,
          precio: precioDeVenta(producto, p_cliente_id),
          subtotal: redondear(precioDeVenta(producto, p_cliente_id) * cantidad),
        },
      ]

      datos.inventario_ubicacion = (datos.inventario_ubicacion || []).map((c) =>
        c.ubicacion_id === ubicacion.id && c.producto_id === producto_id
          ? { ...c, cantidad: Number(c.cantidad) - cantidad }
          : c
      )

      datos.movimientos_inventario = [
        ...(datos.movimientos_inventario || []),
        {
          id: siguienteId(),
          ...valoresPorOmision("movimientos_inventario"),
          empresa_id: empresa.id,
          producto_id,
          usuario_id: usuario.id,
          venta_id: venta.id,
          ubicacion_id: ubicacion.id,
          tipo: "salida",
          cantidad: -cantidad,
          motivo: "Venta",
        },
      ]
    }

    return {
      data: {
        venta_id: venta.id,
        numero_factura: numero,
        correlativo,
        ubicacion_id: ubicacion.id,
        es_fiscal: fiscal,
        subtotal,
        isv,
        total,
        repetida: false,
      },
      error: null,
    }
  }

  /*
    El envío de un traslado, como registrar_traslado() desde la 0056:
    descuenta el origen, guarda cabecera y detalle, anota la salida y deja el
    traslado pendiente; el destino suma al confirmar la recepción
    (confirmarRecepcionTraslado). O no hace nada.

    Reproduce los rechazos que la pantalla tiene que traducir. Los permisos
    y los candados se prueban contra el motor real en pruebas-sql.
  */
  const trasladarEntreUbicaciones = ({
    p_origen,
    p_destino,
    p_items,
    p_nota = "",
    p_clave_idempotencia = null,
  }) => {
    const usuario = (datos.usuarios || []).find(
      (u) => u.auth_id === sesion?.user?.id && u.activo !== false
    )

    if (!usuario) {
      return rechazo("42501", "Solo un usuario activo de una empresa puede trasladar inventario")
    }

    if (!p_origen || !p_destino || !Array.isArray(p_items) || p_items.length === 0) {
      return rechazo("LT003", "Los renglones del traslado no son válidos")
    }

    if (p_origen === p_destino) {
      return rechazo("LT001", "El origen y el destino del traslado son la misma ubicación")
    }

    const agrupado = new Map()

    for (const item of p_items) {
      agrupado.set(item.producto_id, (agrupado.get(item.producto_id) || 0) + Number(item.cantidad))
    }

    const pedido = [...agrupado]
      .map(([producto_id, cantidad]) => ({ producto_id, cantidad }))
      .sort((a, b) => String(a.producto_id).localeCompare(String(b.producto_id)))

    const huella = `${p_origen}>${p_destino}|` +
      pedido.map((r) => `${r.producto_id}x${r.cantidad}`).join(",")

    if (p_clave_idempotencia) {
      const previo = (datos.traslados || []).find(
        (t) => t.clave_idempotencia === p_clave_idempotencia
      )

      if (previo) {
        if (previo.huella !== huella) {
          return rechazo("LT006", `La clave ${p_clave_idempotencia} ya se usó para un traslado distinto de esta empresa`)
        }

        return {
          data: { traslado_id: previo.id, origen_id: previo.origen_id, destino_id: previo.destino_id, estado: previo.estado, items: pedido, repetida: true },
          error: null,
        }
      }
    }

    const nombreDe = (id) => (datos.ubicaciones || []).find((u) => u.id === id)?.nombre || id
    const celda = (ubicacion, producto) =>
      (datos.inventario_ubicacion || []).find(
        (c) => c.ubicacion_id === ubicacion && c.producto_id === producto
      )

    for (const r of pedido) {
      const disponible = Number(celda(p_origen, r.producto_id)?.cantidad ?? 0)

      if (disponible < r.cantidad) {
        const producto = (datos.productos || []).find((p) => p.id === r.producto_id)

        return rechazo(
          "LT005",
          `No hay suficiente «${producto?.nombre || r.producto_id}» en ${nombreDe(p_origen)}: hay ${disponible}, se trasladan ${r.cantidad}`
        )
      }
    }

    // El número lo da la base al insertar la cabecera (disparador de la 0053).
    const correlativo =
      Math.max(0, ...(datos.traslados || []).filter((t) => t.empresa_id === usuario.empresa_id).map((t) => t.correlativo || 0)) + 1

    const traslado = {
      id: siguienteId(),
      empresa_id: usuario.empresa_id,
      correlativo,
      numero: `TR-${String(correlativo).padStart(6, "0")}`,
      origen_id: p_origen,
      destino_id: p_destino,
      usuario_id: usuario.id,
      estado: "pendiente",
      nota: String(p_nota || "").trim(),
      clave_idempotencia: p_clave_idempotencia,
      creado_en: new Date().toISOString(),
      unidades: pedido.reduce((suma, r) => suma + r.cantidad, 0),
      recibido_por: null,
      recibido_por_nombre: null,
      recibido_en: null,
      confirmacion_administrativa: false,
      observacion_recepcion: null,
      incidencia: null,
      incidencia_por_nombre: null,
      incidencia_en: null,
      huella,
    }

    datos.traslados = [...(datos.traslados || []), traslado]

    for (const r of pedido) {
      datos.traslado_detalle = [
        ...(datos.traslado_detalle || []),
        { traslado_id: traslado.id, empresa_id: usuario.empresa_id, ...r },
      ]

      datos.inventario_ubicacion = datos.inventario_ubicacion.map((c) =>
        c.producto_id === r.producto_id && c.ubicacion_id === p_origen ? { ...c, cantidad: Number(c.cantidad) - r.cantidad } : c
      )

      const movimiento = (ubicacion_id, tipo, cantidad, motivo) => ({
        id: siguienteId(),
        ...valoresPorOmision("movimientos_inventario"),
        empresa_id: usuario.empresa_id,
        producto_id: r.producto_id,
        usuario_id: usuario.id,
        venta_id: null,
        traslado_id: traslado.id,
        ubicacion_id,
        tipo,
        cantidad,
        motivo,
      })

      datos.movimientos_inventario = [
        ...(datos.movimientos_inventario || []),
        movimiento(p_origen, "traslado_salida", -r.cantidad, `Traslado a ${nombreDe(p_destino)}`),
      ]
    }

    return {
      data: { traslado_id: traslado.id, origen_id: p_origen, destino_id: p_destino, estado: "pendiente", items: pedido, repetida: false },
      error: null,
    }
  }

  /*
    Quién puede recibir un traslado, como receptor_de_traslado() de la 0056:
    el administrador; o un usuario activo del destino, con permiso de
    inventario, que no lo envió. Nunca el contador.
  */
  const receptorDelTraslado = (traslado) => {
    const usuario = (datos.usuarios || []).find((u) => u.auth_id === sesion?.user?.id && u.activo !== false)

    if (!usuario || usuario.rol === "contador" || usuario.empresa_id !== traslado.empresa_id) {
      return { error: { code: "42501", message: "No tienes permiso para recibir traslados" } }
    }

    if (usuario.rol === "admin") return { usuario }

    const permisos = (datos.permisos_usuario || []).filter((p) => p.usuario_id === usuario.id).map((p) => p.seccion)

    if (usuario.ubicacion_id !== traslado.destino_id) {
      return { error: { code: "42501", message: "Solo recibe este traslado alguien de su ubicación de destino" } }
    }

    if (!permisos.includes("inventory-own") && !permisos.includes("inventory-all")) {
      return { error: { code: "42501", message: "Necesitas permiso de inventario para recibir traslados" } }
    }

    if (usuario.id === traslado.usuario_id) {
      return { error: { code: "42501", message: "Quien envía un traslado no puede confirmar su recepción" } }
    }

    return { usuario }
  }

  const respuestaDeRecepcion = (traslado, repetida) => ({
    data: {
      traslado_id: traslado.id, numero: traslado.numero, estado: traslado.estado, recibido_en: traslado.recibido_en,
      recibido_por_nombre: traslado.recibido_por_nombre, confirmacion_administrativa: traslado.confirmacion_administrativa,
      unidades: traslado.unidades, repetida,
    },
    error: null,
  })

  // La recepción, como confirmar_recepcion_traslado() de la 0056.
  const confirmarRecepcionTraslado = ({ p_traslado, p_observacion = null }) => {
    const traslado = (datos.traslados || []).find((t) => t.id === p_traslado)

    if (!traslado) return rechazo("LT010", "No se encontró el traslado")

    const { usuario, error } = receptorDelTraslado(traslado)

    if (error) return { data: null, error }

    if (traslado.estado === "recibido") return respuestaDeRecepcion(traslado, true)

    if (traslado.estado === "cancelado") {
      return rechazo("LT020", `El traslado ${traslado.numero} fue cancelado por ${traslado.cancelado_por_nombre}: ya no se puede recibir`)
    }

    if (traslado.estado !== "pendiente" && traslado.estado !== "con_incidencia") {
      return rechazo("LT011", `El traslado ${traslado.numero} se aplicó antes del control de recepción y no necesita confirmación`)
    }

    const administrativa = usuario.rol === "admin" && (usuario.ubicacion_id !== traslado.destino_id || usuario.id === traslado.usuario_id)
    const observacion = String(p_observacion || "").trim()

    if (administrativa && (observacion.length < 5 || observacion.length > 500)) {
      return rechazo("LT013", "Una confirmación administrativa necesita una observación de 5 a 500 caracteres que explique el motivo")
    }

    const origen = (datos.ubicaciones || []).find((u) => u.id === traslado.origen_id)?.nombre || traslado.origen_id

    for (const r of (datos.traslado_detalle || []).filter((d) => d.traslado_id === traslado.id)) {
      const existe = (datos.inventario_ubicacion || []).some((c) => c.ubicacion_id === traslado.destino_id && c.producto_id === r.producto_id)

      datos.inventario_ubicacion = existe
        ? datos.inventario_ubicacion.map((c) =>
            c.ubicacion_id === traslado.destino_id && c.producto_id === r.producto_id ? { ...c, cantidad: Number(c.cantidad) + Number(r.cantidad) } : c
          )
        : [...(datos.inventario_ubicacion || []), { empresa_id: traslado.empresa_id, ubicacion_id: traslado.destino_id, producto_id: r.producto_id, cantidad: Number(r.cantidad) }]

      datos.movimientos_inventario = [
        ...(datos.movimientos_inventario || []),
        {
          id: siguienteId(), ...valoresPorOmision("movimientos_inventario"), empresa_id: traslado.empresa_id, producto_id: r.producto_id,
          usuario_id: usuario.id, venta_id: null, traslado_id: traslado.id, ubicacion_id: traslado.destino_id,
          tipo: "traslado_entrada", cantidad: Number(r.cantidad), motivo: `Traslado desde ${origen}`,
        },
      ]
    }

    Object.assign(traslado, {
      estado: "recibido",
      recibido_por: usuario.id,
      recibido_por_nombre: usuario.nombre,
      recibido_en: new Date().toISOString(),
      confirmacion_administrativa: administrativa,
      observacion_recepcion: administrativa ? observacion : null,
    })

    return respuestaDeRecepcion(traslado, false)
  }

  // La incidencia, como reportar_incidencia_traslado() de la 0056.
  const reportarIncidenciaTraslado = ({ p_traslado, p_nota }) => {
    const traslado = (datos.traslados || []).find((t) => t.id === p_traslado)

    if (!traslado) return rechazo("LT010", "No se encontró el traslado")

    const { usuario, error } = receptorDelTraslado(traslado)

    if (error) return { data: null, error }

    const nota = String(p_nota || "").trim()

    if (traslado.estado === "cancelado") {
      return rechazo("LT020", `El traslado ${traslado.numero} fue cancelado por ${traslado.cancelado_por_nombre}: ya no admite incidencias`)
    }

    if (traslado.estado === "con_incidencia") return rechazo("LT015", `El traslado ${traslado.numero} ya tiene una incidencia`)
    if (traslado.estado !== "pendiente") return rechazo("LT011", `El traslado ${traslado.numero} no está pendiente de recepción`)
    if (nota.length < 5 || nota.length > 500) return rechazo("LT016", "Describe la incidencia en 5 a 500 caracteres")

    Object.assign(traslado, {
      estado: "con_incidencia",
      incidencia: nota,
      incidencia_por: usuario.id,
      incidencia_por_nombre: usuario.nombre,
      incidencia_en: new Date().toISOString(),
    })

    return {
      data: { traslado_id: traslado.id, numero: traslado.numero, estado: traslado.estado, incidencia: nota, incidencia_en: traslado.incidencia_en, repetida: false },
      error: null,
    }
  }

  /*
    La cancelación, como cancelar_traslado() de la 0072: quién y desde qué lado,
    el motivo, el origen activo y la devolución al origen, una sola vez. Candados
    y huella se prueban contra el motor real en pruebas-sql.
  */
  const canceladorDelTraslado = (traslado) => {
    const usuario = usuarioDeLaSesion()

    if (!usuario || usuario.rol === "contador" || usuario.empresa_id !== traslado.empresa_id) {
      return { error: { code: "42501", message: "No tienes permiso para cancelar traslados" } }
    }

    if (usuario.rol === "admin") return { usuario, lado: "administrador" }
    if (usuario.id === traslado.usuario_id) return { usuario, lado: "origen" }

    const { error } = receptorDelTraslado(traslado)

    if (error) {
      return { error: { code: "42501", message: "Solo cancelan este traslado quien lo envió, quien puede recibirlo o el administrador" } }
    }

    return { usuario, lado: "destino" }
  }

  const respuestaDeCancelacion = (traslado, repetida) => ({
    data: {
      traslado_id: traslado.id, numero: traslado.numero, estado: traslado.estado, cancelado_en: traslado.cancelado_en,
      cancelado_por_nombre: traslado.cancelado_por_nombre, cancelado_lado: traslado.cancelado_lado,
      motivo_cancelacion: traslado.motivo_cancelacion, unidades: traslado.unidades, repetida,
    },
    error: null,
  })

  const cancelarTraslado = ({ p_traslado, p_motivo }) => {
    const traslado = (datos.traslados || []).find((t) => t.id === p_traslado)

    if (!traslado) return rechazo("LT010", "No se encontró el traslado")

    const { usuario, lado, error } = canceladorDelTraslado(traslado)

    if (error) return { data: null, error }

    const motivo = String(p_motivo || "").trim()

    if (traslado.estado === "cancelado") {
      if (traslado.cancelado_por === usuario.id && traslado.motivo_cancelacion === motivo) return respuestaDeCancelacion(traslado, true)

      return rechazo("LT017", `El traslado ${traslado.numero} ya fue cancelado por ${traslado.cancelado_por_nombre}`)
    }

    if (traslado.estado === "recibido") return rechazo("LT011", `El traslado ${traslado.numero} ya se recibió en su destino: no se puede cancelar`)
    if (traslado.estado !== "pendiente" && traslado.estado !== "con_incidencia") {
      return rechazo("LT011", `El traslado ${traslado.numero} se aplicó antes del control de recepción: no se puede cancelar`)
    }
    if (motivo.length < 5 || motivo.length > 500) return rechazo("LT018", "Escribe el motivo de la cancelación en 5 a 500 caracteres")

    const origen = (datos.ubicaciones || []).find((u) => u.id === traslado.origen_id)

    if (origen && origen.activa === false) {
      return rechazo("LT019", `La ubicación «${origen.nombre}» está desactivada: reactívala para cancelar el traslado ${traslado.numero}`)
    }

    for (const r of (datos.traslado_detalle || []).filter((d) => d.traslado_id === traslado.id)) {
      const existe = (datos.inventario_ubicacion || []).some((c) => c.ubicacion_id === traslado.origen_id && c.producto_id === r.producto_id)

      datos.inventario_ubicacion = existe
        ? datos.inventario_ubicacion.map((c) =>
            c.ubicacion_id === traslado.origen_id && c.producto_id === r.producto_id ? { ...c, cantidad: Number(c.cantidad) + Number(r.cantidad) } : c
          )
        : [...(datos.inventario_ubicacion || []), { empresa_id: traslado.empresa_id, ubicacion_id: traslado.origen_id, producto_id: r.producto_id, cantidad: Number(r.cantidad) }]

      datos.movimientos_inventario = [
        ...(datos.movimientos_inventario || []),
        {
          id: siguienteId(), ...valoresPorOmision("movimientos_inventario"), empresa_id: traslado.empresa_id, producto_id: r.producto_id,
          usuario_id: usuario.id, venta_id: null, traslado_id: traslado.id, ubicacion_id: traslado.origen_id,
          tipo: "traslado_cancelado", cantidad: Number(r.cantidad), motivo: `Cancelación del traslado ${traslado.numero}`,
        },
      ]
    }

    Object.assign(traslado, {
      estado: "cancelado",
      cancelado_por: usuario.id,
      cancelado_por_nombre: usuario.nombre,
      cancelado_en: new Date().toISOString(),
      cancelado_lado: lado,
      motivo_cancelacion: motivo,
    })

    return respuestaDeCancelacion(traslado, false)
  }

  /*
    Códigos SKU (0062): lo que la pantalla necesita ver. El catálogo sale de las tablas
    categorias_producto y marcas_producto de la prueba; la sugerencia no consume; el
    alta rechaza con SK004 un código que ya no es el siguiente y repite el producto con
    la misma clave. Candados, permisos y el registro permanente se prueban contra el
    motor real en pruebas-sql.
  */
  const siguienteDeCategoria = (c) => (c.ultimo_numero ?? c.bloque * 10000) + 1
  const altasConCodigo = new Map()

  const rechazoDeCodigo = (code, message, details = null) => ({ data: null, error: { code, message, details } })

  const categoriaYMarca = ({ p_categoria, p_marca }) => {
    const categoria = (datos.categorias_producto || []).find((c) => c.id === p_categoria)
    const marca = (datos.marcas_producto || []).find((m) => m.id === p_marca)

    if (!categoria || !marca) return { error: rechazoDeCodigo("SK002", "Elige una categoría y una marca del catálogo") }
    if (!categoria.activa || !marca.activa) return { error: rechazoDeCodigo("SK003", "La categoría o la marca está desactivada") }
    if (siguienteDeCategoria(categoria) > categoria.bloque * 10000 + 9999) {
      return { error: rechazoDeCodigo("SK005", `La categoría «${categoria.nombre}» agotó su rango`) }
    }

    return { categoria, marca, codigo: `LC-${categoria.prefijo}-${marca.abreviatura}-${siguienteDeCategoria(categoria)}` }
  }

  const guardarEnCatalogo = (tabla, a, fila) => {
    const filas = datos[tabla] || []
    const id = a.p_id || siguienteId()

    datos[tabla] = a.p_id ? filas.map((f) => (f.id === id ? { ...f, ...fila } : f)) : [...filas, { id, ...fila }]

    return { data: { id }, error: null }
  }

  const codigosDeProducto = {
    catalogo_de_codigos: () => {
      const categorias = datos.categorias_producto || []

      return {
        data: {
          categorias: categorias.map((c) => ({
            id: c.id, nombre: c.nombre, prefijo: c.prefijo, bloque: c.bloque, activa: c.activa,
            rango_desde: c.bloque * 10000 + 1, rango_hasta: c.bloque * 10000 + 9999,
            siguiente: siguienteDeCategoria(c), libres: c.bloque * 10000 + 10000 - siguienteDeCategoria(c),
            asignados: c.ultimo_numero ? c.ultimo_numero - c.bloque * 10000 : 0,
          })),
          marcas: (datos.marcas_producto || []).map((m) => ({ id: m.id, nombre: m.nombre, abreviatura: m.abreviatura, activa: m.activa, usada: Boolean(m.usada) })),
          bloques_libres: Array.from({ length: 99 }, (_, i) => i + 1).filter((b) => !categorias.some((c) => c.bloque === b)),
        },
        error: null,
      }
    },

    sugerir_codigo_de_producto: (a) => {
      const { error, categoria, marca, codigo } = categoriaYMarca(a)

      return error || { data: { codigo, categoria: categoria.nombre, marca: marca.nombre, libres: 9999 }, error: null }
    },

    crear_producto_con_codigo: (a) => {
      const previa = altasConCodigo.get(a.p_clave)

      if (previa) return { data: { ...previa, repetido: true }, error: null }

      const { error, categoria, marca, codigo } = categoriaYMarca(a)

      if (error) return error
      if (a.p_codigo !== codigo) {
        return rechazoDeCodigo("SK004", `El código ${a.p_codigo} ya no está disponible. El siguiente disponible es ${codigo}.`, codigo)
      }

      const id = siguienteId()

      datos.productos = [
        ...(datos.productos || []),
        {
          id, ...valoresPorOmision("productos"), empresa_id: (datos.empresas || [])[0]?.id ?? null, codigo, nombre: a.p_nombre,
          categoria: categoria.nombre, precio: a.p_precio, costo: a.p_costo ?? 0, stock_minimo: a.p_stock_minimo,
          proveedor_id: a.p_proveedor, marca_id: marca.id, activo: true, imagen_url: null,
        },
      ]
      datos.categorias_producto = datos.categorias_producto.map((c) => (c === categoria ? { ...c, ultimo_numero: siguienteDeCategoria(c) } : c))

      if (a.p_existencia > 0) {
        moverInventario({ p_producto_id: id, p_ubicacion_id: a.p_ubicacion, p_tipo: "entrada", p_cantidad: a.p_existencia, p_motivo: "Existencia inicial" })
      }

      const alta = { producto_id: id, codigo, numero: siguienteDeCategoria(categoria) }

      altasConCodigo.set(a.p_clave, alta)

      return { data: { ...alta, repetido: false }, error: null }
    },

    /*
      Como la 0068: corregir el nombre lo lleva a los productos que usaban el anterior
      (sin mayúsculas ni espacios de más) y dice cuántos fueron.
    */
    guardar_categoria_de_producto: (a) => {
      const anterior = a.p_id ? (datos.categorias_producto || []).find((c) => c.id === a.p_id) : null
      const nombre = String(a.p_nombre || "").trim().replace(/\s+/g, " ")
      const respuesta = guardarEnCatalogo("categorias_producto", a, {
        nombre, prefijo: String(a.p_prefijo).toUpperCase(), activa: a.p_activa !== false,
        bloque: a.p_bloque ?? Array.from({ length: 99 }, (_, i) => i + 1).find((b) => !(datos.categorias_producto || []).some((c) => c.bloque === b)),
      })
      const comoNombre = (texto) => String(texto || "").trim().replace(/\s+/g, " ").toLowerCase()
      let productos = 0

      if (anterior && anterior.nombre !== nombre) {
        datos.productos = (datos.productos || []).map((p) => {
          if (comoNombre(p.categoria) !== comoNombre(anterior.nombre) || p.categoria === nombre) return p

          productos += 1

          return { ...p, categoria: nombre }
        })
      }

      return { data: { ...respuesta.data, productos }, error: null }
    },

    guardar_marca_de_producto: (a) =>
      guardarEnCatalogo("marcas_producto", a, { nombre: a.p_nombre, abreviatura: String(a.p_abreviatura).toUpperCase(), activa: a.p_activa !== false }),

    /*
      Las altas de la 0063: solo crean, activas. Un nombre o un código repetido da
      SK009 con qué se repite en el detalle, como la base. El bloque sigue la asignación
      recomendada; el reparto exacto bajo concurrencia se prueba en pruebas-sql.
    */
    crear_categoria_de_producto: ({ p_nombre, p_prefijo }) => {
      const categorias = datos.categorias_producto || []
      const nombre = String(p_nombre || "").trim().replace(/\s+/g, " ")
      const prefijo = String(p_prefijo || "").trim().toUpperCase()
      const igual = categorias.find((c) => c.nombre.toLowerCase() === nombre.toLowerCase())
      const recomendado = { CAR: 1, CAB: 2, AUD: 3, VID: 4, COB: 5, PAR: 6 }[prefijo]
      const libre = (b) => !categorias.some((c) => c.bloque === b)

      if (!nombre || !/^[A-Z]{2,4}$/.test(prefijo)) return rechazoDeCodigo("SK001", "El prefijo lleva de 2 a 4 letras, sin tildes ni cifras")
      if (igual) return rechazoDeCodigo("SK009", `Ya hay una categoría llamada «${igual.nombre}»`, "nombre")

      const otra = categorias.find((c) => c.prefijo === prefijo)

      if (otra) return rechazoDeCodigo("SK009", `El prefijo ${prefijo} ya es de la categoría «${otra.nombre}». Elige otro.`, "prefijo")

      const bloque = recomendado && libre(recomendado) ? recomendado : Array.from({ length: 93 }, (_, i) => i + 7).find(libre)
      const id = siguienteId()

      datos.categorias_producto = [...categorias, { id, nombre, prefijo, bloque, activa: true, ultimo_numero: null }]

      return { data: { id, nombre, prefijo, bloque, rango_desde: bloque * 10000 + 1, rango_hasta: bloque * 10000 + 9999 }, error: null }
    },

    crear_marca_de_producto: ({ p_nombre, p_abreviatura }) => {
      const marcas = datos.marcas_producto || []
      const nombre = String(p_nombre || "").trim().replace(/\s+/g, " ")
      const abreviatura = String(p_abreviatura || "").trim().toUpperCase()
      const igual = marcas.find((m) => m.nombre.toLowerCase() === nombre.toLowerCase())
      const otra = marcas.find((m) => m.abreviatura === abreviatura)

      if (!nombre || !/^[A-Z0-9]{2,4}$/.test(abreviatura)) return rechazoDeCodigo("SK001", "La abreviatura lleva de 2 a 4 letras o cifras, sin tildes")
      if (igual) return rechazoDeCodigo("SK009", `Ya hay una marca llamada «${igual.nombre}»`, "nombre")
      if (otra) return rechazoDeCodigo("SK009", `La abreviatura ${abreviatura} ya es de la marca «${otra.nombre}». Elige otra.`, "abreviatura")

      const id = siguienteId()

      datos.marcas_producto = [...marcas, { id, nombre, abreviatura, activa: true }]

      return { data: { id, nombre, abreviatura }, error: null }
    },

    eliminar_categoria_de_producto: ({ p_id }) => {
      datos.categorias_producto = (datos.categorias_producto || []).filter((c) => c.id !== p_id)

      return { data: null, error: null }
    },
  }

  /*
    Entradas y ajustes por ubicación, como registrar_movimiento_ubicacion():
    mueve la celda y escribe el movimiento con su ubicación, y rechaza con
    LI003 lo que dejaría la celda en negativo.

    No reproduce permisos, empresa ni candados: eso se prueba contra el
    motor real en pruebas-sql. Aquí basta con que la pantalla vea lo mismo
    que vería después de la llamada.
  */
  const moverInventario = ({
    p_producto_id,
    p_ubicacion_id,
    p_tipo,
    p_cantidad,
    p_motivo,
  }) => {
    const celdas = datos.inventario_ubicacion || []
    const celda = celdas.find(
      (c) => c.ubicacion_id === p_ubicacion_id && c.producto_id === p_producto_id
    )

    const anterior = celda ? Number(celda.cantidad) : 0
    const nueva = anterior + Number(p_cantidad)

    if (nueva < 0) {
      return {
        data: null,
        error: {
          code: "LI003",
          message: `No hay suficiente existencia: hay ${anterior}, el ajuste quita ${Math.abs(p_cantidad)}`,
        },
      }
    }

    const empresaId =
      (datos.productos || []).find((p) => p.id === p_producto_id)?.empresa_id ??
      (datos.empresas || [])[0]?.id ??
      null

    datos.inventario_ubicacion = celda
      ? celdas.map((c) => (c === celda ? { ...c, cantidad: nueva } : c))
      : [
          ...celdas,
          {
            empresa_id: empresaId,
            ubicacion_id: p_ubicacion_id,
            producto_id: p_producto_id,
            cantidad: nueva,
          },
        ]

    const movimiento = {
      id: siguienteId(),
      ...valoresPorOmision("movimientos_inventario"),
      empresa_id: empresaId,
      producto_id: p_producto_id,
      usuario_id: null,
      venta_id: null,
      ubicacion_id: p_ubicacion_id,
      tipo: p_tipo,
      cantidad: Number(p_cantidad),
      motivo: p_motivo || "",
    }

    datos.movimientos_inventario = [
      ...(datos.movimientos_inventario || []),
      movimiento,
    ]

    return {
      data: {
        movimiento_id: movimiento.id,
        producto_id: p_producto_id,
        ubicacion_id: p_ubicacion_id,
        tipo: p_tipo,
        cantidad: Number(p_cantidad),
        existencia_anterior: anterior,
        existencia_nueva: nueva,
      },
      error: null,
    }
  }

  /*
    Almacenamiento en memoria. Guarda las rutas subidas para poder
    comprobar que la imagen queda en la carpeta de su empresa, que es de
    donde sale el aislamiento entre ferreterías.

    fallarAlmacenamiento provoca el error que devolvería el servicio, por
    operación: { upload: error } o { remove: error }.
  */
  const archivos = new Map()

  const cubeta = (nombreCubeta) => ({
    upload: vi.fn((ruta, archivo) => {
      if (fallarAlmacenamiento.upload) {
        return Promise.resolve({ data: null, error: fallarAlmacenamiento.upload })
      }

      archivos.set(nombreCubeta + "/" + ruta, {
        tipo: archivo?.type || "",
        tamano: archivo?.size || 0,
      })

      return Promise.resolve({ data: { path: ruta }, error: null })
    }),

    remove: vi.fn((rutas) => {
      if (fallarAlmacenamiento.remove) {
        return Promise.resolve({ data: null, error: fallarAlmacenamiento.remove })
      }

      rutas.forEach((r) => archivos.delete(nombreCubeta + "/" + r))

      return Promise.resolve({ data: [], error: null })
    }),

    getPublicUrl: vi.fn((ruta) => ({
      data: {
        publicUrl:
          "https://ejemplo.supabase.co/storage/v1/object/public/" +
          nombreCubeta +
          "/" +
          ruta,
      },
    })),
  })

  /*
    La Edge Function `acceso` (USR-1), con el mismo contrato que la real: en
    un fallo, supabase-js entrega un FunctionsHttpError cuya respuesta trae
    { error }. funciones.acceso permite reemplazarla en una prueba.
  */
  const respuestaDeFuncion = (data) => ({ data, error: null })
  const fallaDeFuncion = (status, mensaje) => ({
    data: null,
    error: { name: "FunctionsHttpError", context: { status, json: async () => ({ error: mensaje }) } },
  })
  const usuarioDeLaSesion = () =>
    (datos.usuarios || []).find((u) => sesion?.user && u.auth_id === sesion.user.id)

  /*
    Regalías (0054): lo que la pantalla necesita ver de la base. Un cliente
    registrado, el permiso, y que en la ubicación alcance lo vendido más lo
    regalado. Lo demás (motivo, factura fiscal, candados) lo prueba
    pruebas-sql/regalias.test.mjs contra PostgreSQL.
  */
  const problemaDeRegalias = ({ p_items = [], p_regalias = [], p_cliente_id = null, p_clave_idempotencia = null }) => {
    const usuario = usuarioDeLaSesion()
    const permitido =
      usuario?.rol === "admin" ||
      (usuario?.rol !== "contador" && (datos.permisos_usuario || []).some((p) => p.usuario_id === usuario?.id && p.seccion === "regalias"))

    if (!permitido) return rechazo("42501", "No tienes permiso para autorizar regalías")
    if (!p_cliente_id) return rechazo("RG003", "Una venta con regalías necesita un cliente registrado")

    // Un reintento de una venta ya registrada no vuelve a mirar la existencia.
    if ((datos.ventas || []).some((v) => p_clave_idempotencia && v.clave_idempotencia === p_clave_idempotencia)) return null

    for (const regalia of p_regalias) {
      const celda = (datos.inventario_ubicacion || []).find(
        (c) => c.ubicacion_id === usuario.ubicacion_id && c.producto_id === regalia.producto_id
      )
      const vendido = p_items.filter((i) => i.producto_id === regalia.producto_id).reduce((suma, i) => suma + Number(i.cantidad), 0)
      const hay = Number(celda?.cantidad || 0)

      if (hay < vendido + Number(regalia.cantidad)) {
        return rechazo("RG007", `No hay suficiente para regalar: hay ${hay}, y entre lo vendido (${vendido}) y lo regalado (${regalia.cantidad}) se piden ${vendido + Number(regalia.cantidad)}`)
      }
    }

    return null
  }

  const registrarRegalias = (venta, { p_regalias, p_motivo_regalia, p_detalle_motivo = "", p_cliente_id }) => {
    const usuario = usuarioDeLaSesion()

    for (const { producto_id, cantidad } of p_regalias) {
      const producto = (datos.productos || []).find((p) => p.id === producto_id)

      datos.regalias_venta = [
        ...(datos.regalias_venta || []),
        {
          id: siguienteId(),
          empresa_id: venta.empresa_id,
          venta_id: venta.id,
          cliente_id: p_cliente_id,
          producto_id,
          nombre: producto?.nombre || "",
          codigo: producto?.codigo || "",
          cantidad: Number(cantidad),
          ubicacion_id: venta.ubicacion_id,
          usuario_id: usuario.id,
          usuario_nombre: usuario.nombre || "",
          motivo: p_motivo_regalia,
          detalle_motivo: p_detalle_motivo || "",
          costo_unitario: Number(producto?.costo || 0),
          // 0055: el disparador copia el precio general del catálogo.
          precio_unitario: Number(producto?.precio || 0),
          creado_en: venta.fecha,
        },
      ]
      datos.inventario_ubicacion = (datos.inventario_ubicacion || []).map((c) =>
        c.ubicacion_id === venta.ubicacion_id && c.producto_id === producto_id ? { ...c, cantidad: Number(c.cantidad) - Number(cantidad) } : c
      )
      datos.movimientos_inventario = [
        ...(datos.movimientos_inventario || []),
        {
          id: siguienteId(),
          ...valoresPorOmision("movimientos_inventario"),
          empresa_id: venta.empresa_id,
          producto_id,
          usuario_id: usuario.id,
          venta_id: venta.id,
          ubicacion_id: venta.ubicacion_id,
          tipo: "regalia",
          cantidad: -Number(cantidad),
          motivo: `Regalía en ${venta.numero_factura}`,
        },
      ]
    }
  }

  /*
    El reporte de la base: el costo solo para el administrador; el precio y el
    valor comercial (0055) para todos, nulos si la regalía no tiene precio.
  */
  const reporteDeRegalias = ({ p_ubicacion = null } = {}) => {
    const usuario = usuarioDeLaSesion()
    const admin = usuario?.rol === "admin"

    return (datos.regalias_venta || [])
      .filter((r) => admin || usuario?.rol === "contador" || r.ubicacion_id === usuario?.ubicacion_id)
      .filter((r) => !p_ubicacion || r.ubicacion_id === p_ubicacion)
      .map((r) => {
        const venta = (datos.ventas || []).find((v) => v.id === r.venta_id) || {}
        const ubicacion = (datos.ubicaciones || []).find((u) => u.id === r.ubicacion_id)

        return {
          regalia_id: r.id,
          fecha: r.creado_en,
          venta_id: r.venta_id,
          numero_factura: venta.numero_factura,
          estado_factura: venta.estado,
          cliente_id: r.cliente_id,
          cliente: venta.nombre_cliente,
          producto_id: r.producto_id,
          producto: r.nombre,
          codigo: r.codigo,
          cantidad: r.cantidad,
          ubicacion_id: r.ubicacion_id,
          ubicacion: ubicacion?.nombre || "",
          usuario: r.usuario_nombre,
          motivo: r.motivo,
          detalle_motivo: r.detalle_motivo,
          costo_unitario: admin ? r.costo_unitario : null,
          costo_total: admin ? redondear(r.costo_unitario * r.cantidad) : null,
          precio_unitario: r.precio_unitario ?? null,
          valor_comercial: r.precio_unitario === null || r.precio_unitario === undefined ? null : redondear(r.precio_unitario * r.cantidad),
        }
      })
  }

  const accesoPorOmision = ({ accion, ...cuerpo }) => {
    if (accion === "iniciar") {
      const ident = String(cuerpo.identificador || "").trim().toLowerCase()
      const cuenta = cuentas.find(
        (c) => (c.email === ident || c.usuario === ident) && c.password === cuerpo.contrasena
      )

      return cuenta
        ? respuestaDeFuncion({ access_token: `tok:${cuenta.id}`, refresh_token: "renovar" })
        : fallaDeFuncion(401, "Usuario o contraseña incorrectos.")
    }

    if (accion === "crear") {
      const admin = usuarioDeLaSesion()
      const id = siguienteId()

      datos.usuarios = [
        ...(datos.usuarios || []),
        {
          id,
          auth_id: `auth-${id}`,
          empresa_id: admin?.empresa_id,
          email: String(cuerpo.email).trim().toLowerCase(),
          nombre: cuerpo.nombre,
          nombre_usuario: cuerpo.usuario,
          rol: cuerpo.rol,
          activo: cuerpo.activo !== false,
          ubicacion_id: cuerpo.ubicacion || null,
          debe_cambiar_contrasena: true,
          entro_en: null,
        },
      ]
      datos.permisos_usuario = [
        ...(datos.permisos_usuario || []),
        ...(cuerpo.secciones || []).map((seccion) => ({ usuario_id: id, empresa_id: admin?.empresa_id, seccion })),
      ]

      return respuestaDeFuncion({ usuario_id: id, contrasena_temporal: "Temporal#2026abc" })
    }

    if (accion === "restablecer") {
      datos.usuarios = (datos.usuarios || []).map((u) =>
        u.id === cuerpo.usuario_id ? { ...u, debe_cambiar_contrasena: true } : u
      )
      datos.bloqueos_de_acceso = (datos.bloqueos_de_acceso || []).map((b) =>
        b.usuario_id === cuerpo.usuario_id ? { ...b, intentos: 0, bloqueado_hasta: null } : b
      )

      return respuestaDeFuncion({ contrasena_temporal: "Temporal#2026xyz" })
    }

    if (accion === "cambiar") {
      const cuenta = cuentas.find((c) => sesion?.user && c.id === sesion.user.id)

      if (!cuenta || cuenta.password !== cuerpo.actual) {
        return fallaDeFuncion(401, "La contraseña actual no es correcta.")
      }

      cuenta.password = cuerpo.nueva
      datos.usuarios = (datos.usuarios || []).map((u) =>
        u.auth_id === cuenta.id ? { ...u, debe_cambiar_contrasena: false } : u
      )

      return respuestaDeFuncion({ ok: true })
    }

    return fallaDeFuncion(400, "Acción desconocida.")
  }

  // marcas_para_buscar_productos() (0071): encadenable como la consulta que pagina traerTodo().
  const marcasParaBuscar = () => {
    let desde = null
    let limite = Infinity

    const resolver = () => {
      const falla = fallaDe("marcas_para_buscar_productos", "rpc")
      if (falla) return Promise.resolve({ data: null, error: falla })

      const quien = usuarioDeLaSesion()
      if (!quien) return Promise.resolve({ data: null, error: { code: "42501", message: "No tienes acceso a las marcas de los productos" } })

      const nombres = new Map(datos.marcas_producto.filter((m) => m.empresa_id === quien.empresa_id).map((m) => [m.id, m.nombre]))
      const filas = (datos.productos || [])
        .filter((p) => p.empresa_id === quien.empresa_id && p.activo !== false)
        .map((p) => ({ id: p.id, marca: nombres.get(p.marca_id) ?? null }))
        .sort((a, b) => String(a.id).localeCompare(String(b.id)))
        .filter((f) => desde === null || String(f.id) > String(desde))
        .slice(0, limite)

      return Promise.resolve({ data: filas, error: null })
    }

    // Una promesa real: se resuelve después de que el código síncrono encadene order/limit/gt.
    const consulta = Object.assign(new Promise((alResolver) => queueMicrotask(() => alResolver(resolver()))), {
      order: () => consulta,
      limit: (n) => {
        limite = n
        return consulta
      },
      gt: (_columna, valor) => {
        desde = valor
        return consulta
      },
    })

    return consulta
  }

  return {
    datos,
    archivos,

    functions: {
      invoke: vi.fn((nombre, { body } = {}) => {
        if (funciones[nombre]) return Promise.resolve(funciones[nombre](body || {}))
        if (nombre === "acceso") return Promise.resolve(accesoPorOmision(body || {}))

        return Promise.resolve(fallaDeFuncion(404, "función desconocida"))
      }),
    },

    storage: { from: vi.fn(cubeta) },

    from: vi.fn(consulta),

    rpc: vi.fn((nombre, argumentos = {}) => {
      /*
        Las marcas para buscar (0071), como en la base: los productos activos de la
        empresa con el nombre de su marca, paginables por id como cualquier consulta.
        Solo si la prueba siembra `marcas_producto`: sin ella es una base anterior a la
        0071 y la función no existe.
      */
      if (nombre === "marcas_para_buscar_productos" && datos.marcas_producto) {
        return marcasParaBuscar()
      }

      if (rpcsExtra[nombre]) {
        const falla = fallaDe(nombre, "rpc")
        if (falla) return Promise.resolve({ data: null, error: falla })

        return Promise.resolve(rpcsExtra[nombre](argumentos, { datos, sesion }))
      }

      /* Como en la base (0035): el costo solo para un administrador; a cualquier otro, un rechazo. */
      if (nombre === "costos_de_productos") {
        const falla = fallaDe(nombre, "rpc")
        if (falla) return Promise.resolve({ data: null, error: falla })

        if (usuarioDeLaSesion()?.rol !== "admin") {
          return Promise.resolve({
            data: null,
            error: { code: "42501", message: "Solo un administrador puede consultar los costos" },
          })
        }

        return Promise.resolve({
          data: (datos.productos || []).map((p) => ({ producto_id: p.id, costo: p.costo ?? 0 })),
          error: null,
        })
      }

      /*
        Como crear_cliente() (0059): el cliente nace en la empresa de quien lo registra
        y queda en la cartera de su ubicación (o la que elige el administrador).
      */
      if (nombre === "crear_cliente") {
        const falla = fallaDe(nombre, "rpc")
        if (falla) return Promise.resolve({ data: null, error: falla })

        const usuario = usuarioDeLaSesion()
        const cliente = {
          id: siguienteId(),
          empresa_id: usuario?.empresa_id,
          nombre: argumentos.p_nombre,
          rtn: argumentos.p_rtn || "",
          telefono: argumentos.p_telefono || "",
          direccion: argumentos.p_direccion || "",
          email: argumentos.p_email || "",
        }
        const ubicacion = (usuario?.rol === "admin" && argumentos.p_ubicacion) || usuario?.ubicacion_id || null

        datos.clientes = [...(datos.clientes || []), cliente]

        if (ubicacion) {
          datos.clientes_ubicaciones = [
            ...(datos.clientes_ubicaciones || []),
            { id: siguienteId(), empresa_id: cliente.empresa_id, cliente_id: cliente.id, ubicacion_id: ubicacion, origen: "alta", activa: true },
          ]
        }

        return Promise.resolve({ data: cliente, error: null })
      }

      if (nombre === "guardar_permisos_usuario") {
        const falla = fallaDe(nombre, "rpc")
        if (falla) return Promise.resolve({ data: null, error: falla })

        const usuario = (datos.usuarios || []).find((u) => u.id === argumentos.p_usuario)
        datos.permisos_usuario = [
          ...(datos.permisos_usuario || []).filter((p) => p.usuario_id !== argumentos.p_usuario),
          ...[...new Set(argumentos.p_secciones || [])].map((seccion) => ({
            usuario_id: argumentos.p_usuario,
            empresa_id: usuario?.empresa_id,
            seccion,
          })),
        ]

        return Promise.resolve({ data: null, error: null })
      }

      if (nombre === "desbloquear_usuario") {
        const falla = fallaDe(nombre, "rpc")
        if (falla) return Promise.resolve({ data: null, error: falla })

        datos.bloqueos_de_acceso = (datos.bloqueos_de_acceso || []).map((b) =>
          b.usuario_id === argumentos.p_usuario ? { ...b, intentos: 0, bloqueado_hasta: null } : b
        )

        return Promise.resolve({ data: null, error: null })
      }

      if (nombre === "siguiente_correlativo") {
        return Promise.resolve(siguienteCorrelativo(argumentos.p_tipo))
      }

      if (nombre === "reporte_de_regalias") {
        const falla = fallaDe(nombre, "rpc")

        return Promise.resolve(falla ? { data: null, error: falla } : { data: reporteDeRegalias(argumentos), error: null })
      }

      // Los medios los valida la base (0039); aquí vende igual que sin ellos.
      const conRegalias = nombre === "registrar_venta_con_regalias"

      if (nombre === "registrar_venta_ubicacion" || nombre === "registrar_venta_con_medios" || conRegalias) {
        const falla = fallaDe(nombre, "rpc")

        if (falla) return Promise.resolve({ data: null, error: falla })

        // Regalías (0054): se revisan antes de vender, porque aquí no hay transacción que deshacer.
        const problema = conRegalias ? problemaDeRegalias(argumentos) : null

        if (problema) return Promise.resolve(problema)

        // Un cargo calculado con otro porcentaje que el vigente se rechaza, como desde la 0044.
        const distinto = cargoDistinto(argumentos.p_cobros)

        if (distinto) return Promise.resolve(rechazo("LM007", distinto))

        const respuesta = venderEnUbicacion(argumentos)
        const venta = respuesta.data && datos.ventas.find((v) => v.id === respuesta.data.venta_id)

        if (venta && !respuesta.data.repetida && nombre !== "registrar_venta_ubicacion") {
          // El precio negociado, como aplicar_precios_negociados() desde la 0043.
          for (const item of argumentos.p_items.filter((i) => i.precio_negociado !== undefined)) {
            const precio = Number(item.precio_negociado)

            if (!(precio > 0)) return Promise.resolve(rechazo("LN001", "El precio negociado no es válido"))

            const renglon = datos.detalle_venta.find((d) => d.venta_id === venta.id && d.producto_id === item.producto_id)

            Object.assign(renglon, {
              precio_referencia: renglon.precio,
              precio,
              subtotal: redondear(precio * renglon.cantidad),
              motivo_negociacion: item.motivo_negociacion ?? null,
              negociado_en: "2026-11-05T12:00:00.000Z",
            })
          }

          const renglones = datos.detalle_venta.filter((d) => d.venta_id === venta.id)

          venta.subtotal = redondear(renglones.reduce((suma, d) => suma + d.subtotal, 0))
          venta.isv = redondear((venta.subtotal * venta.tasa_isv) / 100)
          venta.total = redondear(venta.subtotal + venta.isv)
        }

        // 0069: donde los precios incluyen el ISV, se saca del precio, como incluir_isv_en_precios().
        const ubicacionDeLaVenta = venta && (datos.ubicaciones || []).find((u) => u.id === venta.ubicacion_id)

        if (venta && !respuesta.data.repetida && ubicacionDeLaVenta?.precios_incluyen_isv === true && venta.tasa_isv > 0) {
          if (nombre === "registrar_venta_ubicacion") {
            return Promise.resolve(rechazo("II003", "En esta ubicación los precios ya incluyen el ISV: actualiza la aplicación y vuelve a cobrar"))
          }

          const renglones = datos.detalle_venta.filter((d) => d.venta_id === venta.id)

          for (const d of renglones) {
            const neto = Math.round((d.precio * 100 * 100) / (100 + venta.tasa_isv)) / 100

            Object.assign(d, { precio_con_isv: d.precio, precio: neto, subtotal: redondear(neto * d.cantidad) })
          }

          venta.subtotal = redondear(renglones.reduce((suma, d) => suma + d.subtotal, 0))
          venta.total = redondear(renglones.reduce((suma, d) => suma + d.precio_con_isv * d.cantidad, 0))
          venta.isv = redondear(venta.total - venta.subtotal)
        }

        if (venta && typeof argumentos.p_total_visto === "number" && !respuesta.data.repetida && argumentos.p_total_visto !== venta.total) {
          return Promise.resolve(
            rechazo("II002", `El total cambió: viste ${argumentos.p_total_visto.toFixed(2)}, y con la configuración actual de la ubicación el total es ${venta.total.toFixed(2)}. Revisa el carrito y vuelve a cobrar`)
          )
        }

        if (venta) {
          venta.cargo_por_medio = (argumentos.p_cobros || []).reduce((suma, c) => suma + (c.cargo || 0), 0)
          venta.tasa_cargo = tasaUnica(argumentos.p_cobros)

          if (argumentos.p_con_isv === false) {
            venta.isv = 0
            venta.tasa_isv = 0
            venta.total = venta.subtotal
          }
        }

        if (venta && conRegalias) {
          if (!respuesta.data.repetida) registrarRegalias(venta, argumentos)

          respuesta.data.regalias = argumentos.p_regalias
        }

        return Promise.resolve(respuesta)
      }

      // configurar_cargo_de_ubicacion() (0067): solo un administrador, y cada cambio al historial.
      if (nombre === "configurar_cargo_de_ubicacion") {
        const falla = fallaDe(nombre, "rpc")

        if (falla) return Promise.resolve({ data: null, error: falla })

        const usuario = (datos.usuarios || []).find((u) => u.auth_id === sesion?.user?.id && u.activo !== false)

        if (usuario?.rol !== "admin") {
          return Promise.resolve(rechazo("42501", "Solo un administrador decide dónde se cobra el porcentaje adicional"))
        }

        const ubicacion = (datos.ubicaciones || []).find((u) => u.id === argumentos.p_ubicacion)

        if (!ubicacion) return Promise.resolve(rechazo("42501", "La ubicación no existe en tu empresa"))

        const cobraba = ubicacion.cobra_cargo !== false

        datos.cambios_de_cargo_por_ubicacion = datos.cambios_de_cargo_por_ubicacion || []

        if (cobraba !== argumentos.p_cobra) {
          datos.cambios_de_cargo_por_ubicacion.push({
            id: datos.cambios_de_cargo_por_ubicacion.length + 1,
            ubicacion_id: ubicacion.id,
            cobraba,
            cobra: argumentos.p_cobra,
            cambiado_por_nombre: usuario.nombre,
            cambiado_en: "2026-12-28T15:00:00.000Z",
          })
        }

        ubicacion.cobra_cargo = argumentos.p_cobra

        return Promise.resolve({ data: { ubicacion_id: ubicacion.id, cobraba, cobra: argumentos.p_cobra }, error: null })
      }

      // configurar_isv_incluido_de_ubicacion() (0069): solo un administrador, solo en la ubicación fiscal.
      if (nombre === "configurar_isv_incluido_de_ubicacion") {
        const falla = fallaDe(nombre, "rpc")

        if (falla) return Promise.resolve({ data: null, error: falla })

        const usuario = (datos.usuarios || []).find((u) => u.auth_id === sesion?.user?.id && u.activo !== false)

        if (usuario?.rol !== "admin") {
          return Promise.resolve(rechazo("42501", "Solo un administrador decide si los precios incluyen el ISV"))
        }

        const ubicacion = (datos.ubicaciones || []).find((u) => u.id === argumentos.p_ubicacion)

        if (!ubicacion) return Promise.resolve(rechazo("42501", "La ubicación no existe en tu empresa"))

        if (argumentos.p_incluye && ubicacion.emite_fiscal !== true) {
          return Promise.resolve(rechazo("II001", `«${ubicacion.nombre}» no emite factura fiscal`))
        }

        const incluia = ubicacion.precios_incluyen_isv === true

        datos.cambios_de_isv_incluido_por_ubicacion = datos.cambios_de_isv_incluido_por_ubicacion || []

        if (incluia !== argumentos.p_incluye) {
          datos.cambios_de_isv_incluido_por_ubicacion.push({
            id: datos.cambios_de_isv_incluido_por_ubicacion.length + 1,
            ubicacion_id: ubicacion.id,
            incluia,
            incluye: argumentos.p_incluye,
            cambiado_por_nombre: usuario.nombre,
            cambiado_en: "2026-12-28T15:00:00.000Z",
          })
        }

        ubicacion.precios_incluyen_isv = argumentos.p_incluye

        return Promise.resolve({ data: { ubicacion_id: ubicacion.id, incluia, incluye: argumentos.p_incluye }, error: null })
      }

      // configurar_cargos_por_medio() (0044): solo un administrador, y cada cambio al historial.
      if (nombre === "configurar_cargos_por_medio") {
        const falla = fallaDe(nombre, "rpc")

        if (falla) return Promise.resolve({ data: null, error: falla })

        const usuario = (datos.usuarios || []).find((u) => u.auth_id === sesion?.user?.id && u.activo !== false)

        if (usuario?.rol !== "admin") {
          return Promise.resolve(rechazo("42501", "Solo un administrador cambia el porcentaje adicional"))
        }

        const empresa = (datos.empresas || [])[0]
        const nuevas = { tarjeta: Number(argumentos.p_tarjeta), enlace: Number(argumentos.p_enlace) }

        datos.cambios_de_cargo_por_medio = datos.cambios_de_cargo_por_medio || []

        for (const medio of ["tarjeta", "enlace"]) {
          const anterior = Number(empresa[`tasa_cargo_${medio}`])

          if (anterior !== nuevas[medio]) {
            datos.cambios_de_cargo_por_medio.push({
              id: datos.cambios_de_cargo_por_medio.length + 1,
              medio,
              tasa_anterior: anterior,
              tasa_nueva: nuevas[medio],
              cambiado_por_nombre: usuario.nombre,
              cambiado_en: "2026-11-16T15:00:00.000Z",
            })
          }

          empresa[`tasa_cargo_${medio}`] = nuevas[medio]
        }

        return Promise.resolve({ data: nuevas, error: null })
      }

      if (nombre === "guardar_precios_de_cliente") {
        const falla = fallaDe(nombre, "rpc")

        if (falla) return Promise.resolve({ data: null, error: falla })

        const { p_cliente, p_precios } = argumentos

        datos.precios_por_cliente = [
          ...(datos.precios_por_cliente || []).filter((e) => e.cliente_id !== p_cliente),
          ...p_precios.map((e, i) => ({ id: `pc-${p_cliente}-${i}`, cliente_id: p_cliente, ...e })),
        ]

        return Promise.resolve({ data: p_precios.length, error: null })
      }

      if (nombre === "guardar_precios_especiales") {
        const falla = fallaDe(nombre, "rpc")

        if (falla) return Promise.resolve({ data: null, error: falla })

        const { p_cliente, p_ubicacion, p_precios } = argumentos
        const tabla = p_ubicacion ? "precios_por_ubicacion" : "precios_por_cliente"
        const delAlcance = (e) => e.cliente_id === p_cliente && (!p_ubicacion || e.ubicacion_id === p_ubicacion)

        datos[tabla] = [
          ...(datos[tabla] || []).filter((e) => !delAlcance(e)),
          ...p_precios.map((e, i) => ({
            id: `${tabla}-${p_cliente}-${p_ubicacion || "general"}-${i}`,
            cliente_id: p_cliente,
            ...(p_ubicacion ? { ubicacion_id: p_ubicacion } : {}),
            ...e,
          })),
        ]

        return Promise.resolve({ data: p_precios.length, error: null })
      }

      if (nombre === "registrar_traslado") {
        const falla = fallaDe(nombre, "rpc")

        return Promise.resolve(
          falla ? { data: null, error: falla } : trasladarEntreUbicaciones(argumentos)
        )
      }

      if (nombre === "cancelar_traslado" && !sinMigraciones.includes("0072")) {
        const falla = fallaDe(nombre, "rpc")

        return Promise.resolve(falla ? { data: null, error: falla } : cancelarTraslado(argumentos))
      }

      if (nombre === "confirmar_recepcion_traslado" || nombre === "reportar_incidencia_traslado") {
        const falla = fallaDe(nombre, "rpc")
        const hacer = nombre === "confirmar_recepcion_traslado" ? confirmarRecepcionTraslado : reportarIncidenciaTraslado

        return Promise.resolve(falla ? { data: null, error: falla } : hacer(argumentos))
      }

      if (codigosDeProducto[nombre]) {
        const falla = fallaDe(nombre, "rpc")

        return Promise.resolve(falla ? { data: null, error: falla } : codigosDeProducto[nombre](argumentos))
      }

      if (nombre === "registrar_movimiento_ubicacion") {
        const falla = fallaDe(nombre, "rpc")

        return Promise.resolve(
          falla ? { data: null, error: falla } : moverInventario(argumentos)
        )
      }

      /*
        Como nombres_de_usuarios() de la 0022: solo id y nombre, solo de la
        empresa de quien llama —que tiene que estar activo— y sin repetir.
      */
      if (nombre === "nombres_de_usuarios") {
        const falla = fallaDe(nombre, "rpc")
        if (falla) return Promise.resolve({ data: null, error: falla })

        const ids = argumentos.p_ids || []
        if (ids.length > 100) {
          return Promise.resolve({
            data: null,
            error: { code: "22023", message: "Se pidieron más de 100 usuarios" },
          })
        }

        const quien = (datos.usuarios || []).find(
          (u) => u.auth_id === sesion?.user?.id && u.activo !== false
        )
        const pedidos = new Set(ids)

        return Promise.resolve({
          data: quien
            ? (datos.usuarios || [])
                .filter((u) => pedidos.has(u.id) && u.empresa_id === quien.empresa_id)
                .map((u) => ({ id: u.id, nombre: u.nombre }))
            : [],
          error: null,
        })
      }

      return Promise.resolve({
        data: null,
        error: { message: "función desconocida: " + nombre },
      })
    }),

    auth: {
      getSession: vi.fn(() =>
        Promise.resolve({ data: { session: sesion }, error: null })
      ),

      onAuthStateChange: vi.fn((cb) => {
        suscriptores.push(cb)

        return {
          data: {
            subscription: {
              unsubscribe: () => {
                const i = suscriptores.indexOf(cb)
                if (i >= 0) suscriptores.splice(i, 1)
              },
            },
          },
        }
      }),

      signInWithPassword: vi.fn(({ email, password }) => {
        const cuenta = cuentas.find(
          (c) => c.email === email && c.password === password
        )

        if (!cuenta) {
          return Promise.resolve({
            data: { user: null },
            error: { message: "Invalid login credentials" },
          })
        }

        sesion = { user: { id: cuenta.id, email: cuenta.email } }
        avisar()

        return Promise.resolve({ data: { user: sesion.user }, error: null })
      }),

      setSession: vi.fn(({ access_token } = {}) => {
        const id = String(access_token || "").replace(/^tok:/, "")
        const cuenta = cuentas.find((c) => c.id === id)

        if (!cuenta) {
          return Promise.resolve({ data: { user: null, session: null }, error: { message: "Invalid token" } })
        }

        sesion = { user: { id: cuenta.id, email: cuenta.email } }
        avisar()

        return Promise.resolve({ data: { user: sesion.user, session: sesion }, error: null })
      }),

      signOut: vi.fn(() => {
        sesion = null
        avisar()

        return Promise.resolve({ error: null })
      }),
    },
  }
}
