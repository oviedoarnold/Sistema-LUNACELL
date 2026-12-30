export const PERMISSIONS = {
  DASHBOARD: "dashboard",
  POS: "pos",
  QUOTES: "quotes",
  PRODUCTS: "products",

  /*
    Consultar el catálogo, sin administrarlo. Aparte de `products`, que abre
    también las escrituras: esta no concede ninguna. Es del contador; quien
    tiene `products` ya consulta el catálogo (ver IMPLICA).
  */
  PRODUCTS_READ: "products-read",

  /*
    Eliminar productos (0072): desactivarlos desde Inventario. Aparte de
    `products` a propósito, para que nadie borre un producto por error; sirve
    solo junto con `products`. Nadie lo recibe solo, no se le ofrece al
    contador, y la base lo exige al pasar un producto de activo a inactivo.
  */
  PRODUCTS_DELETE: "products-delete",
  CLIENTS: "clients",
  SUPPLIERS: "suppliers",
  SALES_HISTORY: "sales-history",

  /*
    Anular ventas. Aparte del historial a propósito: ver y cobrar no es lo
    mismo que anular una venta ya cobrada. Al vendedor se le exigen las dos
    marcas, y la base lo comprueba en anular_venta(), no solo esta pantalla.
  */
  SALES_VOID: "sales-void",

  /*
    Registrar devoluciones de productos ya facturados (0052), en la ubicación
    que facturó y sin límite de día. Nadie lo recibe solo y no se le ofrece al
    contador; la base lo exige en registrar_devolucion_de_venta().
  */
  SALES_RETURN: "sales-return",

  /*
    Autorizar regalías (0054): entregar productos sin cargo junto con una
    venta, con cliente registrado y motivo. Nadie lo recibe solo y no se le
    ofrece al contador; la base lo exige en registrar_venta_con_regalias().
  */
  REGALIAS: "regalias",
  LOCATIONS: "locations",
  SETTINGS: "settings",

  /*
    Qué inventario puede consultar.

    Son dos y no uno porque son dos concesiones distintas: ver lo que lleva
    el camión propio lo necesita cualquiera que venda, y ver lo de todas las
    ubicaciones es una decisión aparte del administrador.

    Los nombres son los que la migración 0015 ya acepta en
    permisos_usuario.seccion. No se inventan aquí: cambiarlos obligaría a
    otra migración para que la base los admitiera.
  */
  INVENTORY_OWN: "inventory-own",
  INVENTORY_ALL: "inventory-all",

  /*
    Pedidos interubicación (0045). No abren ninguna pantalla: autorizan
    decisiones sobre pedidos de las ubicaciones del usuario, y la base las
    exige con usuario_puede_resolver_pedido() y
    usuario_puede_autorizar_cancelacion(). No se reparten solos: ni el
    vendedor nuevo ni el contador los reciben.
  */
  ORDERS_RESOLVE: "orders-resolve",
  ORDERS_CANCEL: "orders-cancel",

  /*
    Liquidaciones entre ubicaciones (0046). Consultar y operar van aparte:
    consultar abre la pantalla con los saldos de las ubicaciones del usuario;
    operar registra la entrega del efectivo (en la ubicación que lo cobró) y
    confirma o rechaza su recepción (en la que lo recibe). La base lo vuelve a
    comprobar en cada función. Nadie los recibe solos.
  */
  SETTLEMENTS_VIEW: "settlements-view",
  SETTLEMENTS_MANAGE: "settlements-manage",
}

/*
  Permisos que otro ya concede, para no tener que repartirlos dos veces.

  «Ver el inventario de todas las ubicaciones» incluye por definición ver el
  de la propia, así que exigir las dos marcas sería pedirle al administrador
  que diga lo mismo dos veces, y dejaría al usuario fuera de la pantalla el
  día que olvide una.

  Se deriva en vez de guardarse. La base ya razona igual —
  `usuario_ve_ubicacion()` trata `inventory-all` como suficiente por sí
  solo, sin mirar `inventory-own`— y guardar la implicación como dos filas
  abriría la puerta a que las dos reglas se separen: bastaría con escribir
  un permiso por SQL para que la pantalla y el motor dejaran de coincidir.
*/
const IMPLICA = {
  [PERMISSIONS.INVENTORY_ALL]: [PERMISSIONS.INVENTORY_OWN],
  [PERMISSIONS.PRODUCTS]: [PERMISSIONS.PRODUCTS_READ],
  [PERMISSIONS.SETTLEMENTS_MANAGE]: [PERMISSIONS.SETTLEMENTS_VIEW],
}

/*
  Si esa lista de permisos concede el que se pregunta, directamente o porque
  otro lo incluye. No sabe nada de roles: quién es administrador lo decide
  AuthContext, que es quien conoce al usuario.
*/
export function concedePermiso(permisos, permiso) {
  if (!Array.isArray(permisos)) {
    return false
  }

  if (permisos.includes(permiso)) {
    return true
  }

  return permisos.some((otro) => (IMPLICA[otro] || []).includes(permiso))
}

export const ADMIN_PERMISSIONS = Object.values(PERMISSIONS)

/*
  Los roles que acepta la base (0036). El contador consulta y no escribe:
  la base lo detiene en cada tabla, y estas pantallas solo le ahorran los
  botones que de todos modos fallarían.
*/
export const ROLES = {
  ADMIN: "admin",
  VENDEDOR: "vendedor",
  CONTADOR: "contador",
}

/*
  Las secciones que se le pueden habilitar a un contador: las que tienen
  algo que consultar. Las demás son operación pura —facturar, administrar
  el catálogo, anular, ubicaciones, configuración— y no se le ofrecen. Si
  alguien se las marcara por SQL, la pantalla tampoco las abre, y `products`
  no le abre la consulta del catálogo: esa solo la da `products-read`.
*/
export const CONTADOR_PERMISSIONS = [
  PERMISSIONS.DASHBOARD,
  PERMISSIONS.QUOTES,
  PERMISSIONS.PRODUCTS_READ,
  PERMISSIONS.CLIENTS,
  PERMISSIONS.SUPPLIERS,
  PERMISSIONS.SALES_HISTORY,
  PERMISSIONS.INVENTORY_OWN,
  PERMISSIONS.INVENTORY_ALL,
  PERMISSIONS.SETTLEMENTS_VIEW,
]

/*
  Lo que vale para un rol: todo para el administrador, lo consultable para
  el contador y, para los demás, lo suyo menos la consulta del catálogo, que
  no se les ofrece: a ellos se les da `products`.
*/
export function permisosDelRol(rol, permisos = []) {
  if (rol === ROLES.ADMIN) return ADMIN_PERMISSIONS
  if (rol === ROLES.CONTADOR) return permisos.filter((p) => CONTADOR_PERMISSIONS.includes(p))

  return permisos.filter((p) => p !== PERMISSIONS.PRODUCTS_READ)
}

/*
  Lo que se guarda en la base para un rol. Al administrador la base ya le
  concede «Eliminar productos» por su rol (usuario_tiene_permiso), así que
  no se guarda: así guardar o crear un administrador funciona igual con o
  sin la 0072, que es la que admite esa sección.
*/
export function permisosParaLaBase(rol, permisos = []) {
  const delRol = permisosDelRol(rol, permisos)

  return rol === ROLES.ADMIN ? delRol.filter((p) => p !== PERMISSIONS.PRODUCTS_DELETE) : delRol
}

/*
  Punto de partida para un vendedor nuevo.
  El administrador los ajusta uno por uno
  desde Configuración.

  Lleva el inventario de su propia ubicación porque un vendedor que no sabe
  qué lleva su camión no puede vender desde él.
*/
export const SELLER_PERMISSIONS = [
  PERMISSIONS.DASHBOARD,
  PERMISSIONS.POS,
  PERMISSIONS.QUOTES,
  PERMISSIONS.CLIENTS,
  PERMISSIONS.SALES_HISTORY,
  PERMISSIONS.INVENTORY_OWN,
]

/*
  Qué datos le tocan al usuario: su empresa, rol, ubicación y permisos. Los contextos
  que cargan listas filtradas por la base (clientes, ventas, cotizaciones) las vuelven
  a leer cuando esta clave cambia, por ejemplo al reasignar al vendedor a otra
  ubicación. null mientras no hay empresa.
*/
export const claveDeAlcance = (user) =>
  user?.empresa_id
    ? [user.empresa_id, user.role || "", user.locationId || "", [...(user.permissions || [])].map(String).sort((a, b) => a.localeCompare(b)).join(",")].join("|")
    : null

// Lo que, si cambia, cambia qué puede ver o hacer el usuario: el perfil se reemplaza.
export const alcanceDelPerfil = (perfil) =>
  JSON.stringify([claveDeAlcance(perfil) || "", Boolean(perfil?.debeCambiar), perfil?.name || ""])
