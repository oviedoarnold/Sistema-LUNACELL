/*
  Los estilos del ticket viajan dentro del propio ticket (una etiqueta
  <style> en su raíz). Así la ventana de impresión recibe el HTML con todo lo
  que necesita, sin depender de las hojas de la aplicación ni de la red, y la
  pantalla muestra exactamente lo mismo que se imprime.

  Todo es negro sobre blanco: una impresora térmica no tiene otra tinta. La
  letra se mide en puntos y no cambia con el número de productos: un ticket
  largo crece hacia abajo, no se encoge. El ancho es el área imprimible
  (72 mm en papel de 80, 48 mm en papel de 58) y llega por --tk-ancho. Empieza
  en el borde de la página (margin: 0): la página ya mide el área imprimible.
  Dentro quedan --tk-margen (1 mm) por lado de seguridad: el contenido ocupa
  70 y 46 mm. Lo que no cabe baja de línea (overflow-wrap); los importes no
  se parten (nowrap) y van en su propia línea si hace falta.

  .tk-cai: el número de autorización completo en una línea en 80 mm. A 8 pt
  en negrita cabe en 70 mm aun con el más ancho posible (37 caracteres, todo
  letras de la A a la D, las más anchas). En 58 mm puede usar dos líneas.

  .tk-firma: 16 mm sobre la línea, para que queden al menos 15 libres para
  firmar. Solo existe en las facturas al crédito.

  @media print: al imprimir, 1 mm arriba en lugar de 3. La impresora ya deja
  en blanco lo que hay entre el cabezal y la cuchilla; la pantalla y el PDF
  conservan los 3 mm.

  :where(.tk) p no suma especificidad, así los márgenes de cada clase (firma,
  letras, ejemplar) sí se aplican. La negrita se fija en 700: dentro de un
  bloque ya en negrita, «bolder» subía a 900 y Windows usaba Arial Black.

  Los comentarios van aquí y no dentro del texto: la hoja viaja dentro del
  ticket y su texto forma parte del documento.
*/
export const ESTILOS_DEL_TICKET = `
.tk {
  --tk-ancho: 72mm;
  --tk-margen: 1mm;
  box-sizing: border-box;
  width: var(--tk-ancho);
  margin: 0;
  padding: 3mm var(--tk-margen) 4mm;
  background: #fff;
  color: #000;
  font-family: Arial, Helvetica, sans-serif;
  font-size: 9pt;
  line-height: 1.25;
  text-align: left;
  overflow-wrap: anywhere;
}
.tk *, .tk *::before, .tk *::after { box-sizing: border-box; color: #000; }
:where(.tk) p { margin: 0; }
.tk b, .tk strong { font-weight: 700; }
.tk-entero { white-space: nowrap; }
.tk-centro { text-align: center; }
.tk-logo { display: block; height: 14mm; width: auto; margin: 0 auto 1.5mm; }
.tk-logo-gris { filter: grayscale(1) contrast(1.6); }
.tk-comercial { font-size: 15pt; font-weight: 700; line-height: 1.1; text-align: center; }
.tk-razon { font-weight: 700; text-align: center; margin-top: 1mm; }
.tk-dato { text-align: center; }
.tk-sep { border: 0; border-top: 0.3mm dashed #000; margin: 2mm 0; height: 0; }
.tk-cai { font-size: 8pt; font-weight: 700; text-align: center; white-space: nowrap; letter-spacing: 0; }
.tk[data-ancho-de-papel="58"] .tk-cai { white-space: normal; }
.tk-titulo { font-size: 12pt; font-weight: 700; text-align: center; letter-spacing: 0.5pt; }
.tk-numero { font-size: 11pt; font-weight: 700; text-align: center; }
.tk-fila { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; column-gap: 2mm; }
.tk-fila > span { flex: 0 1 auto; }
.tk-fila > b { flex: 0 0 auto; margin-left: auto; text-align: right; white-space: nowrap; }
.tk-fila > b.tk-largo { flex: 0 1 auto; white-space: normal; }
.tk-encabezado { font-weight: 700; border-bottom: 0.3mm solid #000; padding-bottom: 0.5mm; margin-bottom: 1mm; }
.tk-renglon { padding: 0.8mm 0; }
.tk-producto { font-weight: 700; text-transform: uppercase; }
.tk-detalle > span { white-space: normal; }
.tk-total { font-size: 14pt; font-weight: 700; margin-top: 1mm; }
.tk-letras { font-size: 8pt; margin-top: 0.8mm; text-transform: uppercase; }
.tk-saldo { font-size: 12pt; font-weight: 700; margin-top: 1mm; }
.tk-sello { border: 0.5mm solid #000; text-align: center; font-weight: 700; padding: 1.2mm 1mm; margin: 2mm 0; }
.tk-sello span { display: block; font-weight: 400; font-size: 8pt; margin-top: 0.5mm; }
.tk-leyenda { border: 0.5mm dashed #000; text-align: center; font-weight: 700; padding: 1mm; margin-bottom: 2mm; }
.tk-subtitulo { font-weight: 700; margin-bottom: 0.5mm; }
.tk-nota { font-size: 8pt; }
.tk-subtotal { font-weight: 700; }
.tk-firma { margin-top: 16mm; border-top: 0.3mm solid #000; padding-top: 0.8mm; text-align: center; font-size: 8pt; }
.tk-ejemplar { font-weight: 700; text-align: center; margin-top: 2mm; }
.tk-gracias { text-align: center; margin-top: 1mm; }
@media print {
  .tk { padding-top: 1mm; }
}
`
