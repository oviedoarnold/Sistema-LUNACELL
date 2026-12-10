import { useCallback, useEffect, useMemo, useState } from "react"

import { ClientsContext } from "./contexts"
import { useAuth } from "../hooks/useAuth"
import { claveDeAlcance } from "./permissions"

import {
  traerClientes,
  crearCliente,
  actualizarCliente,
} from "../lib/api/catalogos"
import { traerCarteras } from "../lib/api/carteras"

// Nunca rechaza: sin carteras la lista de clientes sigue funcionando.
const leerCarteras = () =>
  traerCarteras().catch((error) => {
    console.error("No se pudieron cargar las carteras de clientes:", error)

    return null
  })

function ClientsProvider({ children }) {
  const { user } = useAuth()

  const [clients, setClients] = useState([])
  const [empresaCargada, setEmpresaCargada] = useState(null)
  const [error, setError] = useState("")

  /*
    En qué ubicaciones está cada cliente (0059): { clienteId: [ubicacionId] }. null si
    no se pudo leer; entonces nada se filtra por cartera (la base ya decidió qué
    clientes llegan) y la pantalla no muestra ubicaciones.
  */
  const [carteras, setCarteras] = useState(null)

  const empresaId = user?.empresa_id

  /*
    Se deriva en lugar de encenderse dentro del efecto: mientras la empresa
    del usuario no coincida con la ya cargada, la pantalla está esperando.
  */
  // Se recarga también si cambia la ubicación, el rol o los permisos (claveDeAlcance).
  const alcance = claveDeAlcance(user)

  const cargando = Boolean(alcance) && empresaCargada !== alcance

  useEffect(() => {
    if (!alcance) {
      return
    }

    let vigente = true

    traerClientes()
      .then((lista) => {
        if (vigente) {
          setClients(lista)
          setError("")
        }
      })
      .catch((e) => {
        if (vigente) setError(e.message)
      })
      .finally(() => {
        if (vigente) setEmpresaCargada(alcance)
      })

    void leerCarteras().then((leidas) => {
      if (vigente) setCarteras(leidas)
    })

    return () => {
      vigente = false
    }
  }, [alcance])

  const refrescar = useCallback(async () => {
    const [lista, leidas] = await Promise.all([traerClientes(), leerCarteras()])

    setClients(lista)
    setCarteras(leidas)
  }, [])

  const addClient = useCallback(
    async (cliente, opciones) => {
      const creado = await crearCliente(cliente, opciones)

      await refrescar()

      return creado
    },
    [refrescar]
  )

  const updateClient = useCallback(
    async (id, cliente) => {
      await actualizarCliente(id, cliente, empresaId)
      await refrescar()
    },
    [empresaId, refrescar]
  )

  const getClientById = useCallback(
    (id) => clients.find((c) => String(c.id) === String(id)) || null,
    [clients]
  )

  const value = useMemo(
    () => ({
      clients,
      carteras,
      cargando,
      error,
      refrescarClientes: refrescar,

      addClient,
      updateClient,
      getClientById,
    }),
    [clients, carteras, cargando, error, refrescar, addClient, updateClient, getClientById]
  )

  return (
    <ClientsContext.Provider value={value}>
      {children}
    </ClientsContext.Provider>
  )
}

export default ClientsProvider
