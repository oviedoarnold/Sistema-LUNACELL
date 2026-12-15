import {
  BrowserRouter,
  Routes,
  Route,
} from "react-router-dom"

import Landing from "../pages/Landing"
import NotFound from "../pages/NotFound"
import Demo from "../pages/Demo"
import Login from "../pages/Login"
import Dashboard from "../pages/Dashboard"
import Products from "../pages/Products"
import Inventory from "../pages/Inventory"
import Transfers from "../pages/Transfers"
import Reabastecimiento from "../pages/Reabastecimiento"
import POS from "../pages/POS"
import Pedidos from "../pages/Pedidos"
import Liquidaciones from "../pages/Liquidaciones"
import Quotes from "../pages/Quotes"
import SalesHistory from "../pages/SalesHistory"
import Reports from "../pages/Reports"
import ReporteDeRegalias from "../pages/ReporteDeRegalias"
import Receivables from "../pages/Receivables"
import Locations from "../pages/Locations"
import Clients from "../pages/Clients"
import Suppliers from "../pages/Suppliers"
import Settings from "../pages/Settings"
import Conciliacion from "../pages/Conciliacion"
import MainLayout from "../layouts/MainLayout"
import ProtectedRoute from "./ProtectedRoute"
import { PERMISSIONS } from "../context/permissions"

function AppRouter() {
  return (
    <BrowserRouter>
      <Routes>
        {/* LANDING */}
        <Route
          path="/"
          element={<Landing />}
        />

        {/* LOGIN */}
        <Route
          path="/login"
          element={<Login />}
        />

        {/* DEMOSTRACION GUIADA */}
        <Route
          path="/demo"
          element={<Demo />}
        />

        {/* DASHBOARD */}
        <Route
          path="/dashboard"
          element={
            <ProtectedRoute permission={PERMISSIONS.DASHBOARD}>
              <MainLayout>
                <Dashboard />
              </MainLayout>
            </ProtectedRoute>
          }
        />

        {/* PRODUCTOS */}
        <Route
          path="/products"
          element={
            <ProtectedRoute permission={PERMISSIONS.PRODUCTS_READ}>
              <MainLayout>
                <Products />
              </MainLayout>
            </ProtectedRoute>
          }
        />

        {/* EXISTENCIAS POR UBICACIÓN */}
        <Route
          path="/inventory"
          element={
            <ProtectedRoute permission={PERMISSIONS.INVENTORY_OWN}>
              <MainLayout>
                <Inventory />
              </MainLayout>
            </ProtectedRoute>
          }
        />

        {/*
          TRASLADOS ENTRE UBICACIONES. El mismo permiso que Existencias:
          quien ve su inventario puede trasladar desde su ubicación, y
          quien ve el de todas, entre cualquiera. La base lo vuelve a
          comprobar.
        */}
        <Route
          path="/inventory/transfers"
          element={
            <ProtectedRoute permission={PERMISSIONS.INVENTORY_OWN}>
              <MainLayout>
                <Transfers />
              </MainLayout>
            </ProtectedRoute>
          }
        />

        {/*
          REABASTECIMIENTO (0064). Sin permiso en la ruta: lo tiene quien trabaja en una
          ubicación habilitada, y lo decide la base. La página muestra el aviso de sin
          acceso a quien no lo tiene, y la base no le entrega nada.
        */}
        <Route
          path="/reabastecimiento"
          element={
            <ProtectedRoute>
              <MainLayout>
                <Reabastecimiento />
              </MainLayout>
            </ProtectedRoute>
          }
        />

        {/* CLIENTES */}
        <Route
          path="/clients"
          element={
            <ProtectedRoute permission={PERMISSIONS.CLIENTS}>
              <MainLayout>
                <Clients />
              </MainLayout>
            </ProtectedRoute>
          }
        />

        {/* FACTURAR */}
        <Route
          path="/pos"
          element={
            <ProtectedRoute permission={PERMISSIONS.POS}>
              <MainLayout>
                <POS />
              </MainLayout>
            </ProtectedRoute>
          }
        />

        {/* PEDIDOS INTERUBICACIÓN */}
        <Route
          path="/pedidos"
          element={
            <ProtectedRoute permission={PERMISSIONS.POS}>
              <MainLayout>
                <Pedidos />
              </MainLayout>
            </ProtectedRoute>
          }
        />

        {/* COTIZAR */}
        <Route
          path="/quotes"
          element={
            <ProtectedRoute permission={PERMISSIONS.QUOTES}>
              <MainLayout>
                <Quotes />
              </MainLayout>
            </ProtectedRoute>
          }
        />

        {/* HISTORIAL */}
        <Route
          path="/sales-history"
          element={
            <ProtectedRoute permission={PERMISSIONS.SALES_HISTORY}>
              <MainLayout>
                <SalesHistory />
              </MainLayout>
            </ProtectedRoute>
          }
        />

        {/* CUENTAS POR COBRAR */}
        <Route
          path="/receivables"
          element={
            <ProtectedRoute permission={PERMISSIONS.SALES_HISTORY}>
              <MainLayout>
                <Receivables />
              </MainLayout>
            </ProtectedRoute>
          }
        />

        {/* LIQUIDACIONES ENTRE UBICACIONES */}
        <Route
          path="/liquidaciones"
          element={
            <ProtectedRoute permission={PERMISSIONS.SETTLEMENTS_VIEW}>
              <MainLayout>
                <Liquidaciones />
              </MainLayout>
            </ProtectedRoute>
          }
        />

        {/* PROVEEDORES */}
        <Route
          path="/suppliers"
          element={
            <ProtectedRoute permission={PERMISSIONS.SUPPLIERS}>
              <MainLayout>
                <Suppliers />
              </MainLayout>
            </ProtectedRoute>
          }
        />

        {/* UBICACIONES */}
        <Route
          path="/locations"
          element={
            <ProtectedRoute permission={PERMISSIONS.LOCATIONS}>
              <MainLayout>
                <Locations />
              </MainLayout>
            </ProtectedRoute>
          }
        />

        {/* CONFIGURACIÓN */}
        <Route
          path="/settings"
          element={
            <ProtectedRoute permission={PERMISSIONS.SETTINGS}>
              <MainLayout>
                <Settings />
              </MainLayout>
            </ProtectedRoute>
          }
        />

        {/*
          CONCILIACIÓN DE VENTAS SIN CONEXIÓN. La página además exige ser
          administrador, igual que la base.
        */}
        <Route
          path="/reconciliation"
          element={
            <ProtectedRoute permission={PERMISSIONS.SETTINGS}>
              <MainLayout>
                <Conciliacion />
              </MainLayout>
            </ProtectedRoute>
          }
        />

        {/*
          Reporte diario: solo administradores. Igual que Conciliación, la
          ruta se cuelga del permiso administrativo; la pantalla y
          reporte_diario() exigen además el rol.
        */}
        <Route
          path="/reports"
          element={
            <ProtectedRoute permission={PERMISSIONS.SETTINGS}>
              <MainLayout>
                <Reports />
              </MainLayout>
            </ProtectedRoute>
          }
        />

        {/*
          Regalías entregadas (0054): con el permiso del historial. La base
          decide qué ubicaciones ve cada quien y a quién da el costo.
        */}
        <Route
          path="/reports/regalias"
          element={
            <ProtectedRoute permission={PERMISSIONS.SALES_HISTORY}>
              <MainLayout>
                <ReporteDeRegalias />
              </MainLayout>
            </ProtectedRoute>
          }
        />

        {/* 404 */}
        <Route
          path="*"
          element={<NotFound />}
        />
      </Routes>
    </BrowserRouter>
  )
}

export default AppRouter