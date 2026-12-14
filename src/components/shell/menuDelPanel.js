import {
  FaBalanceScale,
  FaBox,
  FaBoxes,
  FaChartBar,
  FaClipboardList,
  FaCashRegister,
  FaCog,
  FaExchangeAlt,
  FaFileAlt,
  FaGift,
  FaHandHoldingUsd,
  FaHistory,
  FaHome,
  FaInbox,
  FaMoneyBillWave,
  FaTruck,
  FaUsers,
  FaWarehouse,
} from "react-icons/fa"

import { PERMISSIONS } from "../../context/permissions"

/*
  El menú del panel: qué módulos hay, cómo se llaman y en qué grupo van.

  Es la única lista de este tipo en el sistema. La barra lateral la dibuja
  y la barra superior saca de ella el título de la página, de modo que el
  nombre de un módulo se escribe una sola vez.

  Los permisos no se deciden aquí: cada entrada nombra el suyo y quien
  dibuja el menú pregunta a hasPermission, igual que hacía la navegación
  anterior. Esto es una lista de presentación, no una regla de acceso.

  Los grupos son solo agrupación visual. Ninguno añade rutas: los módulos
  son exactamente los que ya existen en NAV_ROUTES, y una prueba comprueba
  que las dos listas no se separen.

  No se incluyen módulos que todavía no existen —kardex—: un
  menú con elementos muertos invita a pulsarlos.
*/

export const GRUPOS_DEL_MENU = [
  {
    titulo: "Principal",
    modulos: [
      {
        to: "/dashboard",
        label: "Dashboard",
        Icono: FaHome,
        permiso: PERMISSIONS.DASHBOARD,
      },
    ],
  },
  {
    titulo: "Operación",
    modulos: [
      {
        to: "/pos",
        label: "Facturar",
        Icono: FaCashRegister,
        permiso: PERMISSIONS.POS,
      },
      /*
        Los pedidos que otra ubicación entregó para facturar aquí, y los que
        salieron de aquí. Los factura quien factura: mismo permiso que el POS.
      */
      {
        to: "/pedidos",
        label: "Pedidos",
        Icono: FaInbox,
        permiso: PERMISSIONS.POS,
      },
      {
        to: "/quotes",
        label: "Cotizar",
        Icono: FaFileAlt,
        permiso: PERMISSIONS.QUOTES,
      },
    ],
  },
  {
    titulo: "Inventario",
    modulos: [
      {
        to: "/products",
        label: "Inventario",
        Icono: FaBox,
        permiso: PERMISSIONS.PRODUCTS_READ,
      },
      /*
        Existencias tiene su propio permiso y no comparte el del catálogo:
        administrar productos y saber cuánto hay en cada camión son dos
        concesiones distintas, y un vendedor necesita la segunda sin la
        primera.

        Basta con «ver el inventario de mi ubicación» para que la pestaña
        aparezca. Quien tenga «ver el de todas» también la ve, porque ese
        permiso ya incluye al otro: la implicación vive en
        concedePermiso(), no en dos marcas que haya que acordarse de
        poner juntas.

        Cuánto se ve dentro lo sigue decidiendo la base.
      */
      {
        to: "/inventory",
        label: "Existencias",
        Icono: FaBoxes,
        permiso: PERMISSIONS.INVENTORY_OWN,
      },
      {
        to: "/inventory/transfers",
        label: "Traslados",
        Icono: FaExchangeAlt,
        permiso: PERMISSIONS.INVENTORY_OWN,
        // Contador de traslados por recibir (0056).
        aviso: "traslados-por-recibir",
      },
      /*
        Reabastecimiento (0064) no cuelga de un permiso: lo tiene quien trabaja en una
        ubicación habilitada, y el administrador. Lo decide la base en cada consulta
        (resumen_de_reabastecimiento) y el menú solo lo pregunta con porUbicacion.
      */
      {
        to: "/reabastecimiento",
        label: "Reabastecimiento",
        Icono: FaClipboardList,
        permiso: null,
        porUbicacion: true,
        aviso: "reabastecimiento",
      },
      {
        to: "/locations",
        label: "Ubicaciones",
        Icono: FaWarehouse,
        permiso: PERMISSIONS.LOCATIONS,
      },
    ],
  },
  {
    titulo: "Comercial",
    modulos: [
      {
        to: "/clients",
        label: "Clientes",
        Icono: FaUsers,
        permiso: PERMISSIONS.CLIENTS,
      },
      {
        to: "/suppliers",
        label: "Proveedores",
        Icono: FaTruck,
        permiso: PERMISSIONS.SUPPLIERS,
      },
    ],
  },
  {
    titulo: "Control",
    modulos: [
      /*
        Cuentas por cobrar comparte el permiso del historial y no estrena
        uno propio: quien ve el historial ya ve todos los saldos, así que
        separarlos no protegería nada y sí dejaría a la mitad del equipo
        sin poder cobrar.
      */
      {
        to: "/receivables",
        label: "Por cobrar",
        Icono: FaHandHoldingUsd,
        permiso: PERMISSIONS.SALES_HISTORY,
      },
      /*
        El efectivo que una ubicación cobró para otra en los pedidos, y su
        entrega. Basta con consultar para verla; registrar y confirmar lo
        decide la base con settlements-manage.
      */
      {
        to: "/liquidaciones",
        label: "Liquidaciones",
        Icono: FaMoneyBillWave,
        permiso: PERMISSIONS.SETTLEMENTS_VIEW,
      },
      {
        to: "/sales-history",
        label: "Historial",
        Icono: FaHistory,
        permiso: PERMISSIONS.SALES_HISTORY,
      },
      /*
        Las regalías entregadas (0054). Con el permiso del historial: la base
        decide si ve todas las ubicaciones o la suya, y el costo solo lo da al
        administrador. Va antes de Reportes para que la barra superior la
        nombre por su ruta propia.
      */
      {
        to: "/reports/regalias",
        label: "Regalías",
        Icono: FaGift,
        permiso: PERMISSIONS.SALES_HISTORY,
      },
      {
        to: "/reports",
        label: "Reportes",
        Icono: FaChartBar,
        permiso: PERMISSIONS.SETTINGS,
        soloAdmin: true,
      },
    ],
  },
  {
    titulo: "Administración",
    modulos: [
      {
        to: "/settings",
        label: "Configuración",
        Icono: FaCog,
        permiso: PERMISSIONS.SETTINGS,
      },
      /*
        Conciliar y rescatar ventas sin conexión es solo de administradores
        (la base lo exige). Se cuelga del permiso de Configuración, que es
        el administrativo, y además solo se dibuja para un administrador.
      */
      {
        to: "/reconciliation",
        label: "Conciliación",
        Icono: FaBalanceScale,
        permiso: PERMISSIONS.SETTINGS,
        soloAdmin: true,
      },
    ],
  },
]

export const MODULOS_DEL_MENU = GRUPOS_DEL_MENU.flatMap(
  (grupo) => grupo.modulos
)

/*
  El título que muestra la barra superior. Sale de la misma etiqueta del
  menú para que no haya dos nombres para el mismo módulo.

  Si la ruta cae bajo dos módulos (/inventory/transfers está bajo
  Existencias, /inventory, y es Traslados), gana el más específico: el de
  ruta más larga. Una subruta propia de un módulo (/products/123) sigue
  siendo de ese módulo.
*/
export function tituloDeLaRuta(pathname) {
  const modulo = MODULOS_DEL_MENU.filter(
    (candidato) =>
      pathname === candidato.to || pathname.startsWith(`${candidato.to}/`)
  ).reduce(
    (elegido, candidato) =>
      !elegido || candidato.to.length > elegido.to.length ? candidato : elegido,
    null
  )

  return modulo?.label || ""
}

/*
  Si otro módulo del menú vive bajo la ruta de este (Existencias tiene
  debajo a Traslados; Reportes, a Regalías). Ese módulo solo se marca
  activo en su ruta exacta, para no marcarse junto con el de abajo.
*/
export const tieneModulosDebajo = (to) =>
  MODULOS_DEL_MENU.some((otro) => otro.to.startsWith(`${to}/`))

// Lo que oye el lector de pantalla junto al número de cada aviso.
const TEXTOS_DE_AVISO = {
  "traslados-por-recibir": ["por recibir", "por recibir"],
  reabastecimiento: ["producto por reabastecer", "productos por reabastecer"],
}

export function textoDelAviso(aviso, cantidad) {
  const [uno, varios] = TEXTOS_DE_AVISO[aviso] || ["pendiente", "pendientes"]

  return cantidad === 1 ? `1 ${uno}` : `${cantidad} ${varios}`
}
