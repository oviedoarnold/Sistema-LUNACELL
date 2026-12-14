# Códigos de producto automáticos (SKU)

Migración `0062_codigos_sku_por_categoria.sql`.

## Formato

`LC-CAR-SAM-10001`

| Parte | Significado |
|---|---|
| `LC` | LUNACELL |
| `CAR` | prefijo de la categoría (2 a 4 letras) |
| `SAM` | abreviatura de la marca (2 a 4 letras o cifras) |
| `10001` | correlativo de la categoría |

El correlativo es de la categoría y lo comparten todas sus marcas: `LC-CAR-SAM-10001`, `LC-CAR-APP-10002`, `LC-CAR-GEN-10003`. Cada categoría lleva el suyo: `LC-CAB-SAM-20001`.

## Bloques

Cada categoría ocupa un bloque de 10 000 números. El bloque *n* va de *n*·10000+1 a *n*·10000+9999:

- bloque 1: 10001–19999;
- bloque 10: 100001–109999.

Un bloque es de una sola categoría por empresa, así que los rangos no se solapan. Al crear una categoría se sugiere el siguiente bloque libre, y el administrador puede elegir otro.

## Asignación inicial recomendada

La migración no crea categorías ni marcas. El administrador las registra en **Configuración → Categorías y marcas**.

| Bloque | Categoría | Prefijo | Rango |
|---|---|---|---|
| 1 | Cargadores | CAR | 10001–19999 |
| 2 | Cables | CAB | 20001–29999 |
| 3 | Auriculares | AUD | 30001–39999 |
| 4 | Vidrios templados | VID | 40001–49999 |
| 5 | Cobertores | COB | 50001–59999 |
| 6 | Parlantes | PAR | 60001–69999 |
| 7–99 | Libres para categorías futuras | — | — |

Notas sobre la asignación:

- **Cables** conserva el bloque 2 aunque todavía no tenga productos. Para respetarlo, elige el bloque al crear cada categoría, en lugar de aceptar el sugerido.
- **Categorías futuras.** Ejemplos: Baterías, Adaptadores, Soportes, Power banks, Pantallas, Repuestos o Celulares. Toman los bloques siguientes.
- **Vidrio.** «vidrio» y «vidrio templado» van, en los productos nuevos, a **Vidrios templados**. Las categorías de los productos ya registrados no cambian.
- **Productos sin marca.** Usan la marca «Genérica» (`GEN`), que también registra el administrador.

## Reglas

**Generación**

- **La sugerencia no consume.** Abrir el formulario, pulsar varias veces «Generar código», cambiar la categoría o la marca, o cancelar no gasta números.
- **El número se asigna al guardar,** en la base, con la categoría bajo candado. Si otro usuario lo tomó antes, el alta se rechaza y se ofrece el siguiente; nunca se sustituye solo.
- **Un reintento con la misma clave de formulario** devuelve el producto ya creado, sin duplicarlo ni consumir otro número.

**Números asignados**

- **Un número asignado no se vuelve a usar.** Ni si el producto cambia de código, ni si se desactiva o se borra, ni cambiando la marca. Queda en `codigos_de_producto_asignados`, que no se edita ni se borra.
- **Los códigos manuales siguen permitidos.** Un código manual con el formato de una categoría configurada debe ir en mayúsculas, dentro de su rango y con un número libre; queda registrado y la generación lo salta.

**Categorías y marcas**

- **Prefijo y bloque fijos.** No cambian una vez asignado el primer código.
- **Categorías con códigos.** No se borran: se desactivan, y conservan su prefijo y su rango para siempre.
- **Rango agotado.** Si una categoría agota su rango, se avisa. No se extiende sola.
- **Marcas usadas.** Una marca usada conserva su abreviatura.

**Productos existentes**

- **Lo histórico no se toca.** Los productos existentes conservan su código y su categoría.
- **Cambiar la marca de un producto** no cambia su código.

## Permisos

- Generan códigos quienes hoy crean productos (permiso `products`).
- Solo el administrador configura categorías, marcas, prefijos y bloques.
- El contador no recibe permisos nuevos.
