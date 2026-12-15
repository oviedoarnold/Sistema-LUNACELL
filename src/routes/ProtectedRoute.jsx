import {
  Navigate,
  useLocation,
} from "react-router-dom"

import { useAuth } from "../hooks/useAuth"
import CambiarContrasena from "../pages/CambiarContrasena"
import { NAV_ROUTES } from "./navigation"

/*
  Pantalla para el usuario al que el
  administrador no le habilitó ninguna
  página. Sin esto la redirección
  entraría en bucle.
*/
function NoAccess() {
  const { user, logout } =
    useAuth()

  return (
    <div id="login-screen">
      <div className="login-card">
        <div
          style={{
            fontSize: 36,
            marginBottom: 10,
          }}
        >
          🔒
        </div>

        <h2>Sin acceso</h2>

        {/*
          Con el perfil sin conexión solo se factura: decir que no tiene
          ninguna sección sería falso.
        */}
        <p className="sub">
          {user?.sinConexion
            ? "Sin conexión solo se puede facturar, y tu usuario no tiene permiso para el punto de venta. Vuelve a entrar cuando haya conexión."
            : `${user?.name || "Tu usuario"} no tiene ninguna sección habilitada. Pídele al administrador que te asigne permisos.`}
        </p>

        <button
          type="button"
          className="btn btn-primary btn-lg btn-block"
          onClick={logout}
        >
          Cerrar sesión
        </button>
      </div>
    </div>
  )
}

function ComprobandoSesion() {
  return (
    <div id="login-screen">
      <div
        className="login-card"
        style={{ textAlign: "center" }}
      >
        <div
          style={{
            fontSize: 32,
            marginBottom: 10,
          }}
        >
          📱
        </div>

        <p
          style={{
            margin: 0,
            color: "var(--steel)",
            fontSize: 15,
          }}
        >
          Comprobando tu sesión…
        </p>
      </div>
    </div>
  )
}

function ProtectedRoute({
  children,
  permission = null,
}) {
  const {
    user,
    cargando,
    hasPermission,
  } = useAuth()

  const location =
    useLocation()

  /*
    Mientras se resuelve la sesión no se decide nada. Redirigir aquí
    expulsaría al usuario en cada refresco, porque la consulta a Supabase
    todavía no ha respondido.
  */
  if (cargando) {
    return <ComprobandoSesion />
  }

  if (!user) {
    return (
      <Navigate
        to="/login"
        replace
        state={{
          from: location.pathname,
        }}
      />
    )
  }

  /*
    Con contraseña temporal no se muestra ninguna pantalla: la base ya no
    le deja operar (USR-1), y lo único que puede hacer es cambiarla.
  */
  if (user.debeCambiar) {
    return <CambiarContrasena />
  }

  if (
    permission &&
    !hasPermission(permission)
  ) {
    /*
      Se manda a la primera página que
      sí tenga habilitada, en vez de
      asumir que el dashboard lo está.
    */
    const fallback =
      NAV_ROUTES.find(
        (route) =>
          route.permission &&
          hasPermission(
            route.permission
          )
      )

    if (
      !fallback ||
      fallback.path ===
        location.pathname
    ) {
      return <NoAccess />
    }

    return (
      <Navigate
        to={fallback.path}
        replace
      />
    )
  }

  return children
}

export default ProtectedRoute
