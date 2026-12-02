import { useEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import {
  FaBoxes,
  FaCashRegister,
  FaExchangeAlt,
  FaFileAlt,
  FaGift,
  FaHandHoldingUsd,
} from "react-icons/fa"

import LogoLunacell from "../components/LogoLunacell"
import {
  CabeceraPublica,
  LlamadaAIngresar,
  PiePublico,
  LEMA,
} from "../components/PaginaPublica"

import "../styles/landing.css"

/*
  Página pública de LUNACELL & ASOCS.

  Solo describe lo que el sistema hace hoy. No lleva teléfonos, direcciones,
  número de clientes, años de operación ni cifras de ventas: nada de eso se
  ha definido, e inventarlo para llenar la página convertiría la portada en
  una promesa que el sistema no respalda.

  Tampoco enseña nombres de ubicaciones ni otros datos de operación: es una
  página pública. La portada la ocupa el emblema oficial, el mismo del
  Sidebar, en negro y dorado.
*/

const MODULOS = [
  {
    Icono: FaCashRegister,
    title: "Punto de venta y facturación",
    text: "Ventas al contado o al crédito, en efectivo, con tarjeta o por enlace de pago. La numeración y el descuento de existencias los resuelve el sistema, y cada documento sale en PDF o impreso.",
  },
  {
    Icono: FaFileAlt,
    title: "Cotizaciones",
    text: "Cotizaciones con fecha de vigencia, exportables en PDF y convertibles en venta sin volver a capturar los productos.",
  },
  {
    Icono: FaBoxes,
    title: "Inventario por ubicación",
    text: "Un solo catálogo con existencias propias en cada bodega, tienda y ruta. El sistema avisa de lo que está bajo mínimo o agotado.",
  },
  {
    Icono: FaExchangeAlt,
    title: "Traslados y pedidos",
    text: "La mercadería viaja entre ubicaciones con número de traslado y el destino confirma lo que recibe. Los pedidos entre ubicaciones quedan registrados con su liquidación.",
  },
  {
    Icono: FaHandHoldingUsd,
    title: "Clientes y cobros",
    text: "RTN y datos de cada cliente, precios por cliente y ventas al crédito con su saldo a la vista. Cada abono lo descuenta.",
  },
  {
    Icono: FaGift,
    title: "Regalías y reportes",
    text: "Lo que se entrega sin cargo queda registrado con su motivo y su valor comercial, y el reporte diario resume lo vendido en el día.",
  },
]

const PASOS = [
  {
    n: "1",
    title: "Registra tus ubicaciones",
    text: "La bodega, la tienda y cada ruta quedan dadas de alta como puntos de inventario independientes.",
  },
  {
    n: "2",
    title: "Carga el catálogo",
    text: "Productos con su precio, su costo y su existencia inicial. Es el paso que toma tiempo, y se hace una sola vez.",
  },
  {
    n: "3",
    title: "Vende y cobra",
    text: "Tu equipo factura y cotiza; el inventario se descuenta solo y el panel resume el día, el mes y lo que falta por cobrar.",
  },
]

function Landing() {
  const rootRef = useRef(null)
  const [stuck, setStuck] = useState(false)

  // Revela los bloques conforme entran en pantalla.
  useEffect(() => {
    const root = rootRef.current
    if (!root) return

    const nodes = root.querySelectorAll("[data-reveal]")
    if (!nodes.length) return

    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches

    if (reduced || !("IntersectionObserver" in window)) {
      nodes.forEach((node) => node.classList.add("is-visible"))
      return
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return
          entry.target.classList.add("is-visible")
          observer.unobserve(entry.target)
        })
      },
      { threshold: 0.15, rootMargin: "0px 0px -60px 0px" }
    )

    nodes.forEach((node) => observer.observe(node))
    return () => observer.disconnect()
  }, [])

  // Sombra del nav una vez que la página se desplaza.
  useEffect(() => {
    const onScroll = () => setStuck(window.scrollY > 12)
    onScroll()
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
  }, [])

  return (
    <div className="landing" ref={rootRef}>
      <CabeceraPublica fija={stuck}>
        <a href="#modulos">Módulos</a>
        <a href="#como-funciona">Cómo funciona</a>
      </CabeceraPublica>

      <header className="lp-hero">
        <div className="wrap">
          <div>
            <span className="lp-eyebrow" data-rise style={{ "--d": "0s" }}>
              {LEMA}
            </span>

            <h1 data-rise style={{ "--d": ".07s" }}>
              Todo LUNACELL, <em>ordenado</em> de la bodega a la ruta.
            </h1>

            <p className="lead" data-rise style={{ "--d": ".14s" }}>
              Inventario, facturación, cotizaciones, clientes y cobros en un
              solo sistema, con cada bodega, tienda y ruta registrada como su
              propio punto de inventario.
            </p>

            <div className="lp-cta-row" data-rise style={{ "--d": ".21s" }}>
              <Link to="/login" className="btn btn-primary btn-lg">
                INGRESAR AL SISTEMA
              </Link>
              <Link to="/demo" className="btn btn-secondary btn-lg">
                Ver los módulos
              </Link>
            </div>

            <p className="lp-note" data-rise style={{ "--d": ".28s" }}>
              Corre en el navegador · Precios en lempiras · Formato RTN
            </p>
          </div>

          <div className="lp-emblema">
            <LogoLunacell variante="emblemaGrande" className="lp-emblema-img" />
          </div>
        </div>
      </header>

      <section className="lp-features" id="modulos">
        <div className="wrap">
          <div className="lp-head" data-reveal>
            <span className="kicker">Módulos</span>
            <h2>Lo que el sistema hace hoy</h2>
            <p>
              Cada módulo resuelve una tarea concreta del día a día de LUNACELL,
              sin funciones de más que nadie usa.
            </p>
          </div>

          <div className="lp-grid">
            {MODULOS.map(({ Icono, title, text }, index) => (
              <article
                className="lp-card"
                key={title}
                data-reveal
                style={{ "--d": `${index * 0.07}s` }}
              >
                <div className="ico ico-marca" aria-hidden="true">
                  <Icono />
                </div>
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="lp-steps" id="como-funciona">
        <div className="wrap">
          <div className="lp-head" data-reveal>
            <span className="kicker">Cómo funciona</span>
            <h2>Tres pasos y estás operando</h2>
            <p>
              No hay nada que instalar: el sistema se abre en el navegador y los
              datos viven en la nube.
            </p>
          </div>

          <div className="lp-grid">
            {PASOS.map((paso, index) => (
              <div
                className="lp-step"
                key={paso.n}
                data-reveal
                style={{ "--d": `${index * 0.1}s` }}
              >
                <span className="n">{paso.n}</span>
                <h3>{paso.title}</h3>
                <p>{paso.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <LlamadaAIngresar
        titulo="Entra a LUNACELL"
        texto="Accede con tu usuario y encuentra el inventario, las ventas y los clientes donde deben estar."
      />

      <PiePublico />
    </div>
  )
}

export default Landing
