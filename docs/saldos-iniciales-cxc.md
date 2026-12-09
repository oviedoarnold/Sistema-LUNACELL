# Saldos iniciales de cuentas por cobrar

Un saldo inicial es la deuda que un cliente ya tenía antes de usar LUNACELL, la que se llevaba en libros de control. Se registra **una por cliente y ubicación** y se cobra con el motor de cobros de siempre.

Registrarlo no crea:

- ventas ni facturas;
- correlativos;
- ISV;
- movimientos de inventario ni de caja.

Migración: `supabase/migrations/0058_saldos_iniciales_cuentas_por_cobrar.sql`. La instalación es manual, con su procedimiento (PASOS 1 a 5 y tres reversiones) fuera del repositorio, en `migraciones-0058-manual/`.

## Reglas

| Regla | Dónde se aplica |
|---|---|
| Solo el administrador registra, corrige o anula. | `registrar_saldo_inicial`, `corregir_saldo_inicial` y `anular_saldo_inicial` (base de datos). La sección solo se muestra al administrador. |
| La ubicación es obligatoria, la elige el administrador y debe estar activa. No se asigna sola. | LS002 en la base; la pantalla no preselecciona ninguna. |
| Un saldo vigente por cliente y ubicación. | Índice único parcial; LS004. |
| La fecha de corte es editable y no puede ser futura (hora de Honduras). No hay configuración global. | `check` en la base y validación en la pantalla. |
| Desde L 50,000.00 hace falta una confirmación adicional. | LS006 si no llega `p_confirmar_monto_alto`; aviso en la pantalla. |
| Toda corrección lleva motivo (5 a 500 caracteres) y queda en el historial. El monto nunca baja de lo abonado. | `cambios_saldo_inicial`; LS005. |
| Solo se anula un saldo sin abonos. | LS007. |
| Nada se borra: los abonos y los cambios son inmutables. | Disparadores `*_no_se_borra`, `*_no_se_vacia` y `*_no_cambia`. |
| El contador solo lee. | `impedir_escritura_del_contador`; la lectura sigue la regla de las facturas. |
| Los vendedores ven y cobran solo los saldos de su ubicación. | Política RLS (la misma de `ventas`) y alcance en `registrar_pago_cliente`. |

## El cobro

- La pantalla Cuentas por Cobrar muestra **una cuenta por cliente**. También aparecen los clientes que solo deben su saldo inicial.
- El saldo se reconoce por la etiqueta dorada «Saldo inicial».
- Un abono se reparte primero entre los saldos iniciales, por fecha de corte, y después entre las facturas, de la más antigua a la más nueva, dentro del alcance de quien cobra. La previa del modal enseña ese orden; el reparto que vale es el que devuelve la base.
- Los medios de pago y el porcentaje adicional funcionan igual que siempre. Cada medio se atribuye a la ubicación del saldo o de la factura que cubrió.
- **Reportes:** el diario, el de medios, el de ubicación y el de vendedor suman los abonos a saldos iniciales una sola vez. En la lista de abonos aparecen con «Saldo inicial» y «Corte dd/mm/aaaa» en lugar de la factura y su fecha.
- El indicador «Saldo por cobrar» del Dashboard suma los saldos iniciales pendientes.

## Devoluciones

El saldo inicial es deuda histórica, anterior a LUNACELL, e independiente de las facturas. Una devolución con ajuste de crédito solo rebaja la factura devuelta. Nunca reduce el saldo inicial, no cambia su monto original, no le genera abonos, no toca su historial y no altera el orden de cobro.

La 0058 reemplaza `registrar_devolucion_de_venta` (de la 0052) con un solo cambio. La deuda anterior y posterior que guarda el pago «ajuste» suma lo pendiente de los saldos iniciales vigentes del cliente, en todas sus ubicaciones, igual que las facturas.

Ejemplo: saldo de 15,000, factura de 5,000, abono de 3,000 al saldo y devolución de 2,000.

| Registro | Antes de la corrección | Con la 0058 |
|---|---|---|
| Pago «ajuste» | 5,000 → 3,000 | 17,000 → 15,000 |
| Abono de ajuste a la factura | 5,000 → 3,000 | 5,000 → 3,000 |
| Saldo inicial pendiente | 12,000 | 12,000 |

El resto de la función es idéntico: candados, permisos, idempotencia, inventario, reembolsos e impuestos. La prueba de migración lo comprueba texto contra texto.

## Compatibilidad con la versión anterior y la PWA

- El frontend nuevo cobra con `registrar_abono_de_cuenta`, que indica a la base que conoce los saldos iniciales.
- La versión anterior sigue llamando a `registrar_pago_con_medios`:
  - con un cliente **sin** saldo inicial, todo funciona igual que antes;
  - con un cliente que **tiene** saldo inicial pendiente en su alcance, la base responde LS010 y no cobra nada. Así ningún dispositivo cobra con un reparto distinto del que enseña. La versión anterior muestra un error genérico; se resuelve actualizando.
- No se modificaron el service worker, el manifiesto, IndexedDB, las cachés, la autenticación ni el modo sin conexión. Los saldos iniciales se consultan y se cobran solo con conexión.
- `version.json` dice qué versión se publicó, no qué versión tiene cada teléfono. Antes de registrar saldos hay que abrir la aplicación en cada dispositivo y comprobar que ya se actualizó.

## Propuesta para iniciar operaciones (solo documento; nada de esto está autorizado todavía)

1. Instalar la 0058 en producción con su procedimiento manual (PASOS 1, 1B, 2, 3 y 4).
2. Publicar el frontend y comprobar CI, SonarCloud y el despliegue.
3. Abrir LUNACELL en cada teléfono y computadora, y confirmar que cada uno tiene la versión nueva.
4. Decidir con el contador qué datos de prueba se conservan y cuáles se depuran, en una etapa aparte y autorizada.
5. Fijar la fecha de corte común (por ejemplo, el último día antes de operar con LUNACELL) y cerrar los libros a esa fecha.
6. Preparar, por libro, la lista de clientes con su deuda, su ubicación y la referencia del libro (libro y página).
7. Revisar la lista con el contador: sumas por ubicación cuadradas contra los libros.
8. Comprobar que cada cliente existe en LUNACELL, sin duplicados, y crear los que falten.
9. Confirmar que ninguna deuda de la lista ya está facturada a crédito en LUNACELL; la pantalla lo advierte.
10. Registrar los saldos desde Clientes, uno por cliente y ubicación. Los de L 50,000.00 o más piden confirmación.
11. Ejecutar el PASO 5 y conciliar: total registrado por ubicación contra los libros.
12. Corregir con motivo lo que no cuadre. Anular solo lo que se registró por error y no tiene abonos.
13. Hacer un cobro real pequeño a un cliente con saldo inicial y revisar el comprobante, el reporte diario y el de medios.
14. Enseñar a los vendedores a reconocer la etiqueta «Saldo inicial» y a explicar el reparto al cliente.
15. Durante la primera semana, ejecutar el PASO 5 cada día y conciliar los reportes de caja con el efectivo.

## Códigos de error

| Código | Significado |
|---|---|
| LS001 | Faltan datos o no son válidos (monto, fecha, motivo). |
| LS002 | La ubicación no existe, no es de la empresa o no está activa. |
| LS003 | La clave de idempotencia ya se usó para otra operación. |
| LS004 | Ya hay un saldo vigente para ese cliente y ubicación. |
| LS005 | El monto corregido sería menor que lo abonado. |
| LS006 | El monto alto no se confirmó. |
| LS007 | El saldo tiene abonos: no se puede anular. |
| LS008 | El saldo está anulado. |
| LS009 | La corrección no cambia el monto. |
| LS010 | La versión anterior de la aplicación intenta cobrar a un cliente con saldo inicial. |
