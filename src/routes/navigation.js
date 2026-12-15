import { PERMISSIONS } from "../context/permissions"

/*
  Ruta que protege cada permiso, en el
  mismo orden que las pestañas del menú.

  ProtectedRoute la recorre para saber a
  qué página mandar a un usuario que
  entró a una ruta que no tiene
  habilitada.
*/
export const NAV_ROUTES = [
  {
    path: "/dashboard",
    permission: PERMISSIONS.DASHBOARD,
  },
  {
    path: "/pos",
    permission: PERMISSIONS.POS,
  },
  {
    path: "/pedidos",
    permission: PERMISSIONS.POS,
  },
  {
    path: "/quotes",
    permission: PERMISSIONS.QUOTES,
  },
  {
    path: "/products",
    permission: PERMISSIONS.PRODUCTS_READ,
  },
  {
    path: "/inventory",
    permission: PERMISSIONS.INVENTORY_OWN,
  },
  {
    path: "/inventory/transfers",
    permission: PERMISSIONS.INVENTORY_OWN,
  },
  /*
    Reabastecimiento (0064) no depende de un permiso sino de la ubicación asignada:
    sin permiso aquí, nunca es el destino de una redirección.
  */
  {
    path: "/reabastecimiento",
    permission: null,
  },
  {
    path: "/clients",
    permission: PERMISSIONS.CLIENTS,
  },
  {
    path: "/suppliers",
    permission: PERMISSIONS.SUPPLIERS,
  },
  {
    path: "/sales-history",
    permission: PERMISSIONS.SALES_HISTORY,
  },
  {
    path: "/receivables",
    permission: PERMISSIONS.SALES_HISTORY,
  },
  {
    path: "/liquidaciones",
    permission: PERMISSIONS.SETTLEMENTS_VIEW,
  },
  {
    path: "/reports/regalias",
    permission: PERMISSIONS.SALES_HISTORY,
  },
  {
    path: "/locations",
    permission: PERMISSIONS.LOCATIONS,
  },
  {
    path: "/settings",
    permission: PERMISSIONS.SETTINGS,
  },
  {
    path: "/reconciliation",
    permission: PERMISSIONS.SETTINGS,
  },
  {
    path: "/reports",
    permission: PERMISSIONS.SETTINGS,
  },
]
