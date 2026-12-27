# Códigos de producto automáticos (SKU)

Migraciones `0062_codigos_sku_por_categoria.sql`, `0063_categorias_y_marcas_desde_productos.sql` y `0068_categorias_y_marcas_desde_inventario.sql`.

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

Un bloque es de una sola categoría por empresa, así que los rangos no se solapan. En la ventana **Inventario → Categorías y marcas** se ve el siguiente bloque libre sugerido y se puede elegir otro. Desde el formulario de producto, el bloque se asigna solo (ver «Bloque de una categoría nueva»).

## Asignación inicial recomendada

Las migraciones no crean categorías ni marcas. Las registra quien tiene el permiso `products`, desde **Nuevo producto** o desde **Inventario → Categorías y marcas**.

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

- **Cables** conserva el bloque 2 aunque todavía no tenga productos. Desde el formulario de producto se respeta solo. En la ventana de Inventario se elige el bloque en lugar de aceptar el sugerido.
- **Categorías futuras.** Ejemplos: Baterías, Adaptadores, Soportes, Power banks, Pantallas, Repuestos o Celulares. Toman los bloques siguientes.
- **Vidrio.** «vidrio» y «vidrio templado» van, en los productos nuevos, a **Vidrios templados**. Las categorías de los productos ya registrados no cambian.
- **Productos sin marca.** Usan la marca «Genérica» (`GEN`). En «Nueva marca» hay un botón que la deja escrita.

## Bloque de una categoría nueva (0063)

Desde el formulario de producto no se elige el bloque: lo asigna la base.

1. Con uno de los prefijos de la tabla (`CAR`, `CAB`, `AUD`, `VID`, `COB` o `PAR`), la categoría toma su bloque recomendado si está libre.
2. Si no, toma el bloque libre más bajo que no esté guardado. Los bloques 1 a 6 quedan guardados para su prefijo mientras ese prefijo no exista en la empresa; si existe, aunque sea en otro bloque, el suyo se libera.
3. Si solo quedan bloques guardados, se usa el más bajo. No se pierde capacidad: siguen siendo 99 bloques de 9999 números.
4. Sin bloques libres, la base lo rechaza (SK005).

El formulario sugiere el prefijo por el nombre: el de la tabla para esas seis categorías, con o sin plural ni tildes, y las primeras letras para las demás. Si el prefijo está tomado, propone otro. Se puede cambiar antes de crear.

## Crear categorías y marcas desde el formulario de producto (0063)

En **Nuevo producto**, junto a Categoría y Marca, están «Nueva categoría» y «Nueva marca». Abren un panel dentro del mismo formulario. Lo que ya se escribió del producto no se pierde, y lo creado queda elegido, listo para «Generar código».

- **Nombre:** se quitan los espacios de más y no se distinguen mayúsculas.
- **Nombre que ya existe:** si está activo, se elige en lugar de crear otro. Si está desactivado, se avisa que se reactiva en **Inventario → Categorías y marcas**.
- **Nombre parecido** (por ejemplo, «Cargador» frente a «Cargadores»): se avisa y se ofrece usar el existente. No se fusiona nada.
- **Dos usuarios a la vez:**
  - Con el mismo nombre, solo uno crea. El otro recibe SK009, el formulario recarga el catálogo y elige el creado.
  - Con el mismo prefijo o abreviatura para otro nombre, el segundo no queda con el registro ajeno: se le sugiere otro código y vuelve a crear.
- **Doble clic:** pulsar varias veces «Crear» envía una sola vez.

Las funciones `crear_categoria_de_producto(nombre, prefijo)` y `crear_marca_de_producto(nombre, abreviatura)` solo crean registros nuevos y activos, a nombre de quien los crea. No reciben id, bloque ni estado, así que no cambian, desactivan ni reactivan nada. Al crear una categoría, como en la 0062, los códigos que ya tenían su prefijo quedan registrados; si alguno no encaja en el rango, la categoría no se crea (SK011).

## Administrar categorías y marcas desde Inventario (0068)

En **Inventario**, quien tiene el permiso `products` ve el botón **Categorías y marcas**. Abre una ventana con las categorías y las marcas: se crean, se corrigen, se desactivan y se reactivan, y se elimina una categoría sin códigos asignados.

- **Corregir el nombre de una categoría** lo lleva también a sus productos, en la misma operación. Los productos guardan la categoría como texto; se reconocen sin distinguir mayúsculas ni contar espacios de más, como en el formulario de producto. No cambian códigos, precios, costos, existencias, marcas ni ventas. La ventana dice cuántos productos pasaron al nombre nuevo.
- **Corregir el nombre de una marca** no toca los productos: la guardan por su id.
- **Al cerrar la ventana,** si algo cambió, la lista de Inventario se vuelve a leer y la búsqueda escrita se conserva. El formulario de producto lee el catálogo cada vez que se abre.
- **Dos usuarios a la vez** sobre la misma categoría: el segundo espera al primero y gana el último; los productos quedan con el nombre final.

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

- Quienes crean productos (permiso `products`), en cualquier ubicación, generan códigos y crean categorías y marcas nuevas. No hay permiso nuevo.
- Desde la 0068, todo usuario con `products` (el administrador incluido) cambia nombres, prefijos y bloques, desactiva o reactiva, borra categorías sin códigos y elige el bloque a mano, en **Inventario → Categorías y marcas**. Configuración ya no tiene ese apartado.
- Sin `products` no se ve el botón y la base rechaza el cambio (42501). El contador sigue sin escribir.
- Los costos siguen siendo solo del administrador.
- El contador no recibe permisos nuevos.
