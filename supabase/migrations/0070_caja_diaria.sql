-- Caja diaria: apertura, gastos, retiros y cierre, configurable por ubicación.
--
-- La caja NUNCA compromete las ventas: se vende igual con la caja abierta, cerrada
-- o sin abrir, y nada de lo que hace la caja puede impedir ni deshacer una venta.
-- La única excepción es un interruptor aparte, apagado en todas.
--
-- - `ubicaciones.usa_caja_diaria` y `ubicaciones.exige_apertura_de_caja`. Nacen en
--   falso en todas, también en las que se creen después. Solo los cambia un
--   administrador, y cada cambio queda en `cambios_de_caja_por_ubicacion` con quién,
--   cuándo, el valor anterior y el nuevo (patrón de la 0067 y la 0069). «Exigir»
--   solo puede encenderse donde «Usar» está encendido (CHECK), y
--   configurar_caja_de_ubicacion() lo apaga junto con él.
-- - Con los dos apagados nada cambia: ninguna función de venta lee la caja.
-- - Con «Exigir» encendido, registrar_venta_con_medios() rechaza (CJ001) la venta en
--   línea de esa ubicación si no hay caja abierta, antes de gastar número. La venta
--   sin conexión, su sincronización y los pedidos nunca se bloquean por la caja.
--   La función de la 0069 pasa a llamarse registrar_venta_con_medios_sin_caja()
--   (interna, sin cambios) y la de siempre la envuelve con la misma firma.
-- - `cajas`: una sola abierta por ubicación (índice único parcial y candado por
--   ubicación). Cada caja cubre [cubre_desde, cerrada_en): desde el inicio del día
--   en Honduras o desde el último cierre de la ubicación, lo que sea posterior.
--   Los intervalos no se solapan: cada movimiento de dinero cuenta en una sola caja.
-- - `movimientos_de_caja`: gastos y retiros de la caja abierta. No se borran: se
--   anulan con motivo mientras la caja está abierta. Un retiro no puede superar el
--   efectivo que debe haber (la fila de la caja se bloquea: dos retiros se ponen en
--   fila).
-- - El resumen lo calcula la base (resumen_de_caja_entre()) con lo que ya está
--   registrado: cobros_por_medio, pagos, reembolsos, liquidaciones y anulaciones.
--   No hay contabilidad paralela.
-- - Al cerrar se guarda la foto de los importes. Una caja cerrada no se modifica ni
--   se borra; lo que llegue después (venta sin conexión sincronizada tarde,
--   anulación, liquidación rechazada) se muestra como diferencia posterior. El
--   administrador puede agregar una corrección con motivo (`correcciones_de_caja`).
-- - Los tickets son documentos internos con su propio correlativo por ubicación
--   (caja y retiro). No gastan números de factura ni del documento interno de venta.
--
-- No cambia: ventas, facturas, numeración, CAI, rango, precios, existencias, cobros,
-- reportes ni configuración fiscal. No escribe en ninguna tabla existente salvo las
-- dos columnas nuevas de `ubicaciones`, que nacen apagadas.

-- ─────────────────────────────────────────────────────────
-- LOS DOS INTERRUPTORES DE CADA UBICACIÓN
-- ─────────────────────────────────────────────────────────
alter table public.ubicaciones
  add column if not exists usa_caja_diaria boolean not null default false;

alter table public.ubicaciones
  add column if not exists exige_apertura_de_caja boolean not null default false;

comment on column public.ubicaciones.usa_caja_diaria is
  'Si esta ubicación usa la caja diaria (0070). Solo lo cambia un administrador.';

comment on column public.ubicaciones.exige_apertura_de_caja is
  'Si en esta ubicación no se cobra en línea sin caja abierta (0070). Solo con usa_caja_diaria; nunca bloquea ventas sin conexión.';

alter table public.ubicaciones drop constraint if exists ubicaciones_exige_caja_solo_si_la_usa;
alter table public.ubicaciones add constraint ubicaciones_exige_caja_solo_si_la_usa
  check (not exige_apertura_de_caja or usa_caja_diaria);

/*
  Solo un administrador los cambia. Mismo criterio que la 0067 y la 0069: vigila a
  la aplicación (`authenticated`/`anon`), no al dueño ni a las funciones SECURITY
  DEFINER. Al crear, quien no es administrador solo puede dejar los valores por
  omisión.
*/
create or replace function public.ubicaciones_caja_solo_admin()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('authenticated', 'anon') or public.usuario_es_admin() then
    return new;
  end if;

  if (tg_op = 'INSERT' and (new.usa_caja_diaria is distinct from false or new.exige_apertura_de_caja is distinct from false))
     or (tg_op = 'UPDATE' and (new.usa_caja_diaria is distinct from old.usa_caja_diaria
                               or new.exige_apertura_de_caja is distinct from old.exige_apertura_de_caja)) then
    raise exception 'Solo un administrador decide si una ubicación usa la caja diaria'
      using errcode = '42501';
  end if;

  return new;
end $$;

drop trigger if exists ubicaciones_caja_solo_admin on public.ubicaciones;
create trigger ubicaciones_caja_solo_admin
  before insert or update on public.ubicaciones
  for each row execute function public.ubicaciones_caja_solo_admin();

revoke execute on function public.ubicaciones_caja_solo_admin() from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────
-- EL HISTORIAL DE LOS INTERRUPTORES
-- ─────────────────────────────────────────────────────────
create table if not exists public.cambios_de_caja_por_ubicacion (
  id                  bigint generated always as identity primary key,
  empresa_id          uuid not null references public.empresas (id),
  ubicacion_id        uuid not null references public.ubicaciones (id),
  propiedad           text not null check (propiedad in ('usa_caja_diaria', 'exige_apertura_de_caja')),
  anterior            boolean not null,
  nuevo               boolean not null,
  cambiado_por        uuid references public.usuarios (id),
  cambiado_por_nombre text not null,
  cambiado_en         timestamptz not null default now(),
  constraint cambios_de_caja_por_ubicacion_cambia check (anterior <> nuevo)
);

create index if not exists idx_cambios_de_caja_por_ubicacion
  on public.cambios_de_caja_por_ubicacion (ubicacion_id, cambiado_en);

/*
  Lo que no se modifica ni se borra en la caja: el historial de los interruptores,
  las correcciones, y en cajas y movimientos todo salvo las dos transiciones que
  vigilan sus propios disparadores.
*/
create or replace function public.registro_de_caja_inmutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Los registros de la caja diaria no se modifican ni se borran'
    using errcode = '42501';
end $$;

revoke execute on function public.registro_de_caja_inmutable() from public, anon, authenticated;

drop trigger if exists cambios_de_caja_por_ubicacion_inmutable on public.cambios_de_caja_por_ubicacion;
create trigger cambios_de_caja_por_ubicacion_inmutable
  before update or delete on public.cambios_de_caja_por_ubicacion
  for each row execute function public.registro_de_caja_inmutable();

drop trigger if exists cambios_de_caja_por_ubicacion_sin_vaciar on public.cambios_de_caja_por_ubicacion;
create trigger cambios_de_caja_por_ubicacion_sin_vaciar
  before truncate on public.cambios_de_caja_por_ubicacion
  for each statement execute function public.registro_de_caja_inmutable();

drop trigger if exists impedir_escritura_del_contador on public.cambios_de_caja_por_ubicacion;
create trigger impedir_escritura_del_contador
  before insert or update or delete or truncate on public.cambios_de_caja_por_ubicacion
  for each statement execute function public.impedir_escritura_del_contador();

alter table public.cambios_de_caja_por_ubicacion enable row level security;
revoke all on public.cambios_de_caja_por_ubicacion from public, anon, authenticated, service_role;
grant select on public.cambios_de_caja_por_ubicacion to authenticated, service_role;

drop policy if exists cambios_de_caja_por_ubicacion_lectura_admin on public.cambios_de_caja_por_ubicacion;
create policy cambios_de_caja_por_ubicacion_lectura_admin on public.cambios_de_caja_por_ubicacion
  for select to authenticated
  using (empresa_id = (select public.empresa_del_usuario()) and (select public.usuario_es_admin()));

-- Quién: el usuario de la sesión; fuera de la aplicación (SQL Editor) lo dice el nombre.
create or replace function public.anotar_cambio_de_caja()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_usuario public.usuarios;
begin
  select * into v_usuario from public.usuarios u
   where u.auth_id = auth.uid() and u.empresa_id = new.empresa_id
   limit 1;

  if old.usa_caja_diaria is distinct from new.usa_caja_diaria then
    insert into public.cambios_de_caja_por_ubicacion (empresa_id, ubicacion_id, propiedad, anterior, nuevo, cambiado_por, cambiado_por_nombre)
    values (new.empresa_id, new.id, 'usa_caja_diaria', old.usa_caja_diaria, new.usa_caja_diaria, v_usuario.id, coalesce(v_usuario.nombre, 'Fuera de la aplicación'));
  end if;

  if old.exige_apertura_de_caja is distinct from new.exige_apertura_de_caja then
    insert into public.cambios_de_caja_por_ubicacion (empresa_id, ubicacion_id, propiedad, anterior, nuevo, cambiado_por, cambiado_por_nombre)
    values (new.empresa_id, new.id, 'exige_apertura_de_caja', old.exige_apertura_de_caja, new.exige_apertura_de_caja, v_usuario.id, coalesce(v_usuario.nombre, 'Fuera de la aplicación'));
  end if;

  return null;
end $$;

revoke execute on function public.anotar_cambio_de_caja() from public, anon, authenticated;

drop trigger if exists anotar_cambio_de_caja on public.ubicaciones;
create trigger anotar_cambio_de_caja
  after update of usa_caja_diaria, exige_apertura_de_caja on public.ubicaciones
  for each row
  when (old.usa_caja_diaria is distinct from new.usa_caja_diaria
        or old.exige_apertura_de_caja is distinct from new.exige_apertura_de_caja)
  execute function public.anotar_cambio_de_caja();

-- ─────────────────────────────────────────────────────────
-- CAMBIARLOS
-- ─────────────────────────────────────────────────────────
/*
  Solo un administrador, para una ubicación de su empresa. Apagar «Usar» apaga
  también «Exigir». Errores: 42501, sin permiso (también el contador) o la
  ubicación no es de su empresa; 22023, sin valor; CJ009, exigir sin usar. Volver a
  pedir los valores que ya tiene no anota nada.
*/
create or replace function public.configurar_caja_de_ubicacion(p_ubicacion uuid, p_usa boolean, p_exige boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ubicacion public.ubicaciones;
  v_exige     boolean;
begin
  if not public.usuario_es_admin() then
    raise exception 'Solo un administrador decide si una ubicación usa la caja diaria' using errcode = '42501';
  end if;

  if p_usa is null then
    raise exception 'Indica si la ubicación usa la caja diaria' using errcode = '22023';
  end if;

  v_exige := case when p_usa then coalesce(p_exige, false) else false end;

  if coalesce(p_exige, false) and not p_usa then
    raise exception 'Para exigir la apertura primero se enciende «Usar caja diaria»' using errcode = 'CJ009';
  end if;

  select * into v_ubicacion from public.ubicaciones u
   where u.id = p_ubicacion and u.empresa_id = public.empresa_del_usuario()
   for update;

  if not found then
    raise exception 'La ubicación no existe en tu empresa' using errcode = '42501';
  end if;

  if v_ubicacion.usa_caja_diaria is distinct from p_usa or v_ubicacion.exige_apertura_de_caja is distinct from v_exige then
    update public.ubicaciones
       set usa_caja_diaria = p_usa, exige_apertura_de_caja = v_exige
     where id = v_ubicacion.id;
  end if;

  return jsonb_build_object(
    'ubicacion_id', v_ubicacion.id,
    'usaba', v_ubicacion.usa_caja_diaria, 'usa', p_usa,
    'exigia', v_ubicacion.exige_apertura_de_caja, 'exige', v_exige);
end $$;

revoke execute on function public.configurar_caja_de_ubicacion(uuid, boolean, boolean) from public, anon;
grant execute on function public.configurar_caja_de_ubicacion(uuid, boolean, boolean) to authenticated;

-- ─────────────────────────────────────────────────────────
-- QUIÉN VE Y QUIÉN OPERA
-- ─────────────────────────────────────────────────────────
/*
  Ver: el administrador y el contador, toda la empresa; quien factura (`pos`),
  solo su ubicación. Operar: el administrador en cualquier ubicación de su
  empresa; quien factura, solo en la suya. El contador nunca opera.
*/
create or replace function public.usuario_ve_caja(p_ubicacion uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    public.usuario_actual() is not null
    and exists (select 1 from public.ubicaciones u where u.id = p_ubicacion and u.empresa_id = public.empresa_del_usuario())
    and (public.usuario_es_admin() or public.usuario_es_contador()
         or (public.usuario_tiene_permiso('pos') and public.ubicacion_del_usuario() = p_ubicacion)),
    false
  )
$$;

create or replace function public.usuario_opera_caja(p_ubicacion uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    public.usuario_actual() is not null
    and not public.usuario_es_contador()
    and exists (select 1 from public.ubicaciones u where u.id = p_ubicacion and u.empresa_id = public.empresa_del_usuario())
    and (public.usuario_es_admin()
         or (public.usuario_tiene_permiso('pos') and public.ubicacion_del_usuario() = p_ubicacion)),
    false
  )
$$;

revoke execute on function public.usuario_ve_caja(uuid), public.usuario_opera_caja(uuid) from public, anon;
grant execute on function public.usuario_ve_caja(uuid), public.usuario_opera_caja(uuid) to authenticated;

-- ─────────────────────────────────────────────────────────
-- LAS CAJAS
-- ─────────────────────────────────────────────────────────
create table if not exists public.cajas (
  id                  uuid primary key default gen_random_uuid(),
  empresa_id          uuid not null references public.empresas (id),
  ubicacion_id        uuid not null,
  numero              bigint not null check (numero > 0),
  estado              text not null default 'abierta' check (estado in ('abierta', 'cerrada')),

  -- El día en Honduras de la apertura y desde cuándo cuenta.
  dia                 date not null,
  cubre_desde         timestamptz not null,

  abierta_en          timestamptz not null default now(),
  abierta_por         uuid not null references public.usuarios (id),
  abierta_por_nombre  text not null,
  efectivo_inicial    numeric(12,2) not null check (efectivo_inicial >= 0),
  nota_apertura       text not null default '' check (char_length(nota_apertura) <= 500),
  clave_apertura      text not null check (btrim(clave_apertura) <> ''),

  cerrada_en          timestamptz,
  cerrada_por         uuid references public.usuarios (id),
  cerrada_por_nombre  text,
  efectivo_contado    numeric(12,2) check (efectivo_contado >= 0),
  debe_haber          numeric(12,2),
  diferencia          numeric(12,2),
  nota_cierre         text check (char_length(nota_cierre) <= 500),
  resumen_cierre      jsonb,
  clave_cierre        text check (btrim(clave_cierre) <> ''),

  constraint cajas_de_una_ubicacion_de_la_empresa
    foreign key (ubicacion_id, empresa_id) references public.ubicaciones (id, empresa_id),
  constraint cajas_numero_unico unique (ubicacion_id, numero),
  constraint cajas_clave_apertura_unica unique (empresa_id, clave_apertura),
  constraint cajas_clave_cierre_unica unique (empresa_id, clave_cierre),
  constraint cajas_cierre_completo check (
    (estado = 'cerrada') = (cerrada_en is not null)
    and (cerrada_en is null) = (cerrada_por_nombre is null)
    and (cerrada_en is null) = (efectivo_contado is null)
    and (cerrada_en is null) = (debe_haber is null)
    and (cerrada_en is null) = (diferencia is null)
    and (cerrada_en is null) = (nota_cierre is null)
    and (cerrada_en is null) = (resumen_cierre is null)
    and (cerrada_en is null) = (clave_cierre is null)
  ),
  constraint cajas_cierre_despues_de_la_apertura check (cerrada_en is null or cerrada_en >= cubre_desde),
  constraint cajas_diferencia_exacta check (diferencia is null or diferencia = efectivo_contado - debe_haber),
  constraint cajas_diferencia_con_nota check (diferencia is null or diferencia = 0 or btrim(nota_cierre) <> '')
);

-- Una sola caja abierta por ubicación.
create unique index if not exists cajas_una_abierta_por_ubicacion
  on public.cajas (ubicacion_id) where estado = 'abierta';

create index if not exists idx_cajas_ubicacion_desde on public.cajas (ubicacion_id, cubre_desde);
create index if not exists idx_cajas_empresa_dia on public.cajas (empresa_id, dia);

/*
  Lo único que cambia en una caja es el cierre, una sola vez: de abierta a cerrada,
  sin tocar la apertura. Una caja cerrada no se modifica. Nada se borra.
*/
create or replace function public.caja_solo_se_cierra()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Una caja no se borra' using errcode = '42501';
  end if;

  if old.estado <> 'abierta' or new.estado <> 'cerrada'
     or (new.id, new.empresa_id, new.ubicacion_id, new.numero, new.dia, new.cubre_desde, new.abierta_en,
         new.abierta_por, new.abierta_por_nombre, new.efectivo_inicial, new.nota_apertura, new.clave_apertura)
        is distinct from
        (old.id, old.empresa_id, old.ubicacion_id, old.numero, old.dia, old.cubre_desde, old.abierta_en,
         old.abierta_por, old.abierta_por_nombre, old.efectivo_inicial, old.nota_apertura, old.clave_apertura) then
    raise exception 'Una caja solo se cierra una vez y una caja cerrada no se modifica' using errcode = 'CJ007';
  end if;

  return new;
end $$;

revoke execute on function public.caja_solo_se_cierra() from public, anon, authenticated;

drop trigger if exists cajas_solo_se_cierran on public.cajas;
create trigger cajas_solo_se_cierran
  before update or delete on public.cajas
  for each row execute function public.caja_solo_se_cierra();

drop trigger if exists cajas_sin_vaciar on public.cajas;
create trigger cajas_sin_vaciar
  before truncate on public.cajas
  for each statement execute function public.registro_de_caja_inmutable();

drop trigger if exists impedir_escritura_del_contador on public.cajas;
create trigger impedir_escritura_del_contador
  before insert or update or delete or truncate on public.cajas
  for each statement execute function public.impedir_escritura_del_contador();

-- ─────────────────────────────────────────────────────────
-- GASTOS Y RETIROS
-- ─────────────────────────────────────────────────────────
create table if not exists public.movimientos_de_caja (
  id                     uuid primary key default gen_random_uuid(),
  empresa_id             uuid not null references public.empresas (id),
  ubicacion_id           uuid not null,
  caja_id                uuid not null references public.cajas (id),
  tipo                   text not null check (tipo in ('gasto', 'retiro')),
  -- Correlativo por ubicación y tipo: el del retiro va en su ticket.
  numero                 bigint not null check (numero > 0),
  descripcion            text not null default '' check (char_length(descripcion) <= 300),
  motivo                 text check (motivo in ('deposito_banco', 'entrega_propietario', 'otro')),
  recibe                 text not null default '' check (char_length(recibe) <= 120),
  monto                  numeric(12,2) not null check (monto > 0),

  registrado_por         uuid not null references public.usuarios (id),
  registrado_por_nombre  text not null,
  registrado_en          timestamptz not null default now(),
  clave_idempotencia     text not null check (btrim(clave_idempotencia) <> ''),

  anulado_en             timestamptz,
  anulado_por            uuid references public.usuarios (id),
  anulado_por_nombre     text,
  motivo_anulacion       text check (char_length(motivo_anulacion) <= 300),

  constraint movimientos_de_caja_de_una_ubicacion_de_la_empresa
    foreign key (ubicacion_id, empresa_id) references public.ubicaciones (id, empresa_id),
  constraint movimientos_de_caja_numero_unico unique (ubicacion_id, tipo, numero),
  constraint movimientos_de_caja_clave_unica unique (empresa_id, clave_idempotencia),
  constraint movimientos_de_caja_gasto_con_descripcion check (
    tipo <> 'gasto' or (motivo is null and btrim(descripcion) <> '')
  ),
  constraint movimientos_de_caja_retiro_completo check (
    tipo <> 'retiro' or (motivo is not null and btrim(recibe) <> '' and (motivo <> 'otro' or btrim(descripcion) <> ''))
  ),
  constraint movimientos_de_caja_anulacion_completa check (
    (anulado_en is null) = (anulado_por_nombre is null)
    and (anulado_en is null) = (motivo_anulacion is null)
    and (motivo_anulacion is null or btrim(motivo_anulacion) <> '')
  )
);

create index if not exists idx_movimientos_de_caja_caja on public.movimientos_de_caja (caja_id, registrado_en);

/* Lo único que cambia en un movimiento es su anulación, una sola vez. Nada se borra. */
create or replace function public.movimiento_de_caja_solo_se_anula()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Un gasto o un retiro no se borra: se anula con motivo' using errcode = '42501';
  end if;

  if old.anulado_en is not null or new.anulado_en is null
     or (new.id, new.empresa_id, new.ubicacion_id, new.caja_id, new.tipo, new.numero, new.descripcion, new.motivo,
         new.recibe, new.monto, new.registrado_por, new.registrado_por_nombre, new.registrado_en, new.clave_idempotencia)
        is distinct from
        (old.id, old.empresa_id, old.ubicacion_id, old.caja_id, old.tipo, old.numero, old.descripcion, old.motivo,
         old.recibe, old.monto, old.registrado_por, old.registrado_por_nombre, old.registrado_en, old.clave_idempotencia) then
    raise exception 'Un gasto o un retiro solo se anula una vez y no se modifica' using errcode = 'CJ007';
  end if;

  return new;
end $$;

revoke execute on function public.movimiento_de_caja_solo_se_anula() from public, anon, authenticated;

drop trigger if exists movimientos_de_caja_solo_se_anulan on public.movimientos_de_caja;
create trigger movimientos_de_caja_solo_se_anulan
  before update or delete on public.movimientos_de_caja
  for each row execute function public.movimiento_de_caja_solo_se_anula();

drop trigger if exists movimientos_de_caja_sin_vaciar on public.movimientos_de_caja;
create trigger movimientos_de_caja_sin_vaciar
  before truncate on public.movimientos_de_caja
  for each statement execute function public.registro_de_caja_inmutable();

drop trigger if exists impedir_escritura_del_contador on public.movimientos_de_caja;
create trigger impedir_escritura_del_contador
  before insert or update or delete or truncate on public.movimientos_de_caja
  for each statement execute function public.impedir_escritura_del_contador();

-- ─────────────────────────────────────────────────────────
-- CORRECCIONES DE UNA CAJA CERRADA
-- ─────────────────────────────────────────────────────────
create table if not exists public.correcciones_de_caja (
  id                  bigint generated always as identity primary key,
  empresa_id          uuid not null references public.empresas (id),
  ubicacion_id        uuid not null,
  caja_id             uuid not null references public.cajas (id),
  motivo              text not null check (btrim(motivo) <> '' and char_length(motivo) <= 500),
  efectivo_contado    numeric(12,2) check (efectivo_contado >= 0),
  diferencia          numeric(12,2),
  corregida_por       uuid not null references public.usuarios (id),
  corregida_por_nombre text not null,
  corregida_en        timestamptz not null default now(),
  clave_idempotencia  text not null check (btrim(clave_idempotencia) <> ''),
  constraint correcciones_de_caja_de_una_ubicacion_de_la_empresa
    foreign key (ubicacion_id, empresa_id) references public.ubicaciones (id, empresa_id),
  constraint correcciones_de_caja_clave_unica unique (empresa_id, clave_idempotencia),
  constraint correcciones_de_caja_diferencia_con_contado check ((efectivo_contado is null) = (diferencia is null))
);

create index if not exists idx_correcciones_de_caja_caja on public.correcciones_de_caja (caja_id);

drop trigger if exists correcciones_de_caja_inmutables on public.correcciones_de_caja;
create trigger correcciones_de_caja_inmutables
  before update or delete on public.correcciones_de_caja
  for each row execute function public.registro_de_caja_inmutable();

drop trigger if exists correcciones_de_caja_sin_vaciar on public.correcciones_de_caja;
create trigger correcciones_de_caja_sin_vaciar
  before truncate on public.correcciones_de_caja
  for each statement execute function public.registro_de_caja_inmutable();

drop trigger if exists impedir_escritura_del_contador on public.correcciones_de_caja;
create trigger impedir_escritura_del_contador
  before insert or update or delete or truncate on public.correcciones_de_caja
  for each statement execute function public.impedir_escritura_del_contador();

-- ─────────────────────────────────────────────────────────
-- LECTURA: SOLO SELECT, CON RLS. LAS ESCRITURAS VAN POR LAS FUNCIONES.
-- ─────────────────────────────────────────────────────────
alter table public.cajas enable row level security;
alter table public.movimientos_de_caja enable row level security;
alter table public.correcciones_de_caja enable row level security;

revoke all on public.cajas, public.movimientos_de_caja, public.correcciones_de_caja from public, anon, authenticated, service_role;
grant select on public.cajas, public.movimientos_de_caja, public.correcciones_de_caja to authenticated, service_role;

drop policy if exists cajas_lectura on public.cajas;
create policy cajas_lectura on public.cajas
  for select to authenticated
  using (empresa_id = (select public.empresa_del_usuario()) and public.usuario_ve_caja(ubicacion_id));

drop policy if exists movimientos_de_caja_lectura on public.movimientos_de_caja;
create policy movimientos_de_caja_lectura on public.movimientos_de_caja
  for select to authenticated
  using (empresa_id = (select public.empresa_del_usuario()) and public.usuario_ve_caja(ubicacion_id));

drop policy if exists correcciones_de_caja_lectura on public.correcciones_de_caja;
create policy correcciones_de_caja_lectura on public.correcciones_de_caja
  for select to authenticated
  using (empresa_id = (select public.empresa_del_usuario()) and public.usuario_ve_caja(ubicacion_id));

-- ─────────────────────────────────────────────────────────
-- EL CÁLCULO
-- ─────────────────────────────────────────────────────────
-- El inicio del día en Honduras de un instante.
create or replace function public.inicio_del_dia_en_honduras(p_instante timestamptz)
returns timestamptz
language sql
immutable
set search_path = ''
as $$
  select ((p_instante at time zone 'America/Tegucigalpa')::date)::timestamp at time zone 'America/Tegucigalpa'
$$;

revoke execute on function public.inicio_del_dia_en_honduras(timestamptz) from public, anon, authenticated;

/*
  Lo que entró y salió por una ubicación en [p_desde, p_hasta), con lo que ya está
  registrado. Cada fuente cuenta una sola vez:

  - Ventas cobradas: cobros_por_medio de la venta (ubicación = la de la venta) y del
    pedido (ubicación = donde entró el dinero), por su fecha; la de una venta sin
    conexión es la original. Una venta anulada no cuenta, igual que en el reporte de
    medios de pago. La factura de un pedido no tiene cobros propios: su dinero ya
    está en los del pedido. Lo cobrado = monto + cargo; el cargo se muestra aparte,
    incluido, y nunca se suma dos veces.
  - Crédito: ventas a crédito de la ubicación, informativo; no se suma.
  - Abonos: cobros de pagos aplicados, por la ubicación donde entró el dinero
    (incluye los abonos a saldo inicial). Las primas de pedido no tienen cobros
    propios: ya están en los del pedido.
  - Otras entradas de efectivo: liquidaciones confirmadas que esta ubicación recibió
    en efectivo, cuando se confirmaron.
  - Otras salidas de efectivo: reembolsos en efectivo (venta y pedido) y
    liquidaciones que esta ubicación entregó (por confirmar o confirmadas, en
    efectivo o depositadas), cuando se registraron: el efectivo sale al
    entregarlo. Si después se rechaza, deja de restar.
  - Sin medio: ventas de contado y abonos aplicados sin medios registrados. Aviso.
  - Avisos: anulaciones con reembolso pendiente y ventas por conciliar pendientes.
*/
create or replace function public.resumen_de_caja_entre(p_empresa uuid, p_ubicacion uuid, p_desde timestamptz, p_hasta timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with
  ventas_cobradas as (
    select c.medio, c.monto + c.cargo as cobrado, c.cargo, c.pedido_id is not null as de_pedido
      from public.cobros_por_medio c
      left join public.ventas v on v.id = c.venta_id
     where c.empresa_id = p_empresa and c.ubicacion_id = p_ubicacion
       and c.fecha >= p_desde and c.fecha < p_hasta
       and (c.pedido_id is not null or (c.venta_id is not null and v.estado <> 'anulada'))
  ),
  abonos as (
    select c.medio, c.monto + c.cargo as cobrado
      from public.cobros_por_medio c
      join public.pagos p on p.id = c.pago_id
     where c.empresa_id = p_empresa and c.ubicacion_id = p_ubicacion
       and c.fecha >= p_desde and c.fecha < p_hasta
       and p.estado = 'aplicado'
  ),
  credito as (
    select count(*)::int as cantidad, coalesce(sum(v.total), 0) as total
      from public.ventas v
     where v.empresa_id = p_empresa and v.ubicacion_id = p_ubicacion
       and v.fecha >= p_desde and v.fecha < p_hasta
       and v.forma_pago = 'credito' and v.estado <> 'anulada'
       and v.pedido_id is null and v.consolidado_id is null
  ),
  sin_medio as (
    select 'venta' as tipo, v.total as monto
      from public.ventas v
     where v.empresa_id = p_empresa and v.ubicacion_id = p_ubicacion
       and v.fecha >= p_desde and v.fecha < p_hasta
       and v.forma_pago = 'contado' and v.estado <> 'anulada'
       and v.pedido_id is null and v.consolidado_id is null
       and not exists (select 1 from public.cobros_por_medio c where c.venta_id = v.id)
    union all
    select 'abono', p.monto
      from public.pagos p
     where p.empresa_id = p_empresa and p.ubicacion_id = p_ubicacion
       and p.fecha >= p_desde and p.fecha < p_hasta
       and p.estado = 'aplicado' and p.pedido_id is null
       and not exists (select 1 from public.cobros_por_medio c where c.pago_id = p.id)
  ),
  reembolsos as (
    select r.importe from public.reembolsos_de_venta r
     where r.empresa_id = p_empresa and r.ubicacion_id = p_ubicacion and r.medio = 'efectivo'
       and r.reembolsado_en >= p_desde and r.reembolsado_en < p_hasta
    union all
    select r.importe from public.reembolsos_de_pedido r
     where r.empresa_id = p_empresa and r.ubicacion_id = p_ubicacion and r.medio = 'efectivo'
       and r.reembolsado_en >= p_desde and r.reembolsado_en < p_hasta
  ),
  entregadas as (
    select l.monto from public.liquidaciones_ubicacion l
     where l.empresa_id = p_empresa and l.origen_id = p_ubicacion
       and l.estado in ('por_confirmar', 'confirmada')
       and l.registrada_en >= p_desde and l.registrada_en < p_hasta
  ),
  recibidas as (
    select l.monto from public.liquidaciones_ubicacion l
     where l.empresa_id = p_empresa and l.destino_id = p_ubicacion
       and l.estado = 'confirmada' and l.metodo = 'entrega_en_efectivo'
       and l.resuelta_en >= p_desde and l.resuelta_en < p_hasta
  ),
  anuladas as (
    select an.numero_documento, an.total, v.fecha < p_desde as de_otra_caja
      from public.anulaciones_venta an
      join public.ventas v on v.id = an.venta_id
     where an.empresa_id = p_empresa and an.ubicacion_venta = p_ubicacion
       and an.tratamiento_dinero = 'reembolso_pendiente'
       and an.anulada_en >= p_desde and an.anulada_en < p_hasta
  ),
  por_conciliar as (
    select count(*)::int as cantidad, coalesce(sum(vc.total_cobrado), 0) as total
      from public.ventas_por_conciliar vc
     where vc.empresa_id = p_empresa and vc.ubicacion_id = p_ubicacion
       and vc.estado = 'pendiente'
       and vc.registrada_en >= p_desde and vc.registrada_en < p_hasta
  ),
  v as (
    select coalesce(sum(cobrado) filter (where medio = 'efectivo'), 0) as efectivo,
           coalesce(sum(cobrado) filter (where medio = 'tarjeta'), 0) as tarjeta,
           coalesce(sum(cobrado) filter (where medio = 'transferencia'), 0) as transferencia,
           coalesce(sum(cobrado) filter (where medio = 'enlace'), 0) as enlace,
           coalesce(sum(cobrado), 0) as total,
           coalesce(sum(cargo), 0) as cargo,
           coalesce(sum(cobrado) filter (where de_pedido), 0) as de_pedidos
      from ventas_cobradas
  ),
  a as (
    select coalesce(sum(cobrado) filter (where medio = 'efectivo'), 0) as efectivo,
           coalesce(sum(cobrado) filter (where medio = 'tarjeta'), 0) as tarjeta,
           coalesce(sum(cobrado) filter (where medio = 'transferencia'), 0) as transferencia,
           coalesce(sum(cobrado) filter (where medio = 'enlace'), 0) as enlace,
           coalesce(sum(cobrado), 0) as total
      from abonos
  ),
  s as (
    select coalesce((select sum(importe) from reembolsos), 0) as reembolsos,
           coalesce((select sum(monto) from entregadas), 0) as liquidaciones_entregadas
  ),
  e as (
    select coalesce((select sum(monto) from recibidas), 0) as liquidaciones_recibidas
  )
  select jsonb_build_object(
    'desde', p_desde,
    'hasta', p_hasta,
    'ventas', (select to_jsonb(v) from v),
    'credito', (select to_jsonb(credito) from credito),
    'abonos', (select to_jsonb(a) from a),
    'entradas_efectivo', (select jsonb_build_object('liquidaciones_recibidas', e.liquidaciones_recibidas, 'total', e.liquidaciones_recibidas) from e),
    'salidas_efectivo', (select jsonb_build_object('reembolsos', s.reembolsos, 'liquidaciones_entregadas', s.liquidaciones_entregadas,
                                                   'total', s.reembolsos + s.liquidaciones_entregadas) from s),
    'sin_medio', jsonb_build_object(
      'ventas', coalesce((select sum(monto) from sin_medio where tipo = 'venta'), 0),
      'abonos', coalesce((select sum(monto) from sin_medio where tipo = 'abono'), 0),
      'total', coalesce((select sum(monto) from sin_medio), 0),
      'cantidad', (select count(*)::int from sin_medio)),
    'avisos', jsonb_build_object(
      'anulaciones_con_reembolso_pendiente', coalesce((select jsonb_agg(to_jsonb(anuladas) order by anuladas.numero_documento) from anuladas), '[]'::jsonb),
      'por_conciliar', (select to_jsonb(por_conciliar) from por_conciliar))
  )
$$;

revoke execute on function public.resumen_de_caja_entre(uuid, uuid, timestamptz, timestamptz) from public, anon, authenticated;

/*
  El resumen de una caja hasta un instante: lo de la ubicación, la apertura, los
  gastos y retiros vigentes y el cuadre.
    debe haber = apertura + ventas en efectivo + abonos en efectivo + otras entradas
                 − gastos − retiros − otras salidas
  Tarjeta, transferencia y enlace no entran en el cuadre del efectivo.
*/
create or replace function public.resumen_de_caja(p_caja uuid, p_hasta timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_caja    public.cajas;
  v_base    jsonb;
  v_gastos  numeric;
  v_retiros numeric;
  v_n_g     int;
  v_n_r     int;
  v_debe    numeric;
begin
  select * into v_caja from public.cajas c where c.id = p_caja;

  v_base := public.resumen_de_caja_entre(v_caja.empresa_id, v_caja.ubicacion_id, v_caja.cubre_desde, p_hasta);

  select coalesce(sum(m.monto) filter (where m.tipo = 'gasto'), 0),
         coalesce(sum(m.monto) filter (where m.tipo = 'retiro'), 0),
         count(*) filter (where m.tipo = 'gasto')::int,
         count(*) filter (where m.tipo = 'retiro')::int
    into v_gastos, v_retiros, v_n_g, v_n_r
    from public.movimientos_de_caja m
   where m.caja_id = p_caja and m.anulado_en is null;

  v_debe := v_caja.efectivo_inicial
          + (v_base #>> '{ventas,efectivo}')::numeric
          + (v_base #>> '{abonos,efectivo}')::numeric
          + (v_base #>> '{entradas_efectivo,total}')::numeric
          - v_gastos - v_retiros
          - (v_base #>> '{salidas_efectivo,total}')::numeric;

  return v_base || jsonb_build_object(
    'efectivo_inicial', v_caja.efectivo_inicial,
    'gastos', jsonb_build_object('total', v_gastos, 'cantidad', v_n_g),
    'retiros', jsonb_build_object('total', v_retiros, 'cantidad', v_n_r),
    'debe_haber', v_debe
  );
end $$;

revoke execute on function public.resumen_de_caja(uuid, timestamptz) from public, anon, authenticated;

-- Una caja como la ve la aplicación.
create or replace function public.caja_en_json(p_caja uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', c.id, 'ubicacion_id', c.ubicacion_id, 'ubicacion', u.nombre, 'numero', c.numero,
    'estado', c.estado, 'dia', c.dia, 'cubre_desde', c.cubre_desde,
    'abierta_en', c.abierta_en, 'abierta_por_nombre', c.abierta_por_nombre,
    'efectivo_inicial', c.efectivo_inicial, 'nota_apertura', c.nota_apertura,
    'cerrada_en', c.cerrada_en, 'cerrada_por_nombre', c.cerrada_por_nombre,
    'efectivo_contado', c.efectivo_contado, 'debe_haber', c.debe_haber,
    'diferencia', c.diferencia, 'nota_cierre', c.nota_cierre,
    'de_otro_dia', c.estado = 'abierta' and c.dia < (now() at time zone 'America/Tegucigalpa')::date)
    from public.cajas c
    join public.ubicaciones u on u.id = c.ubicacion_id
   where c.id = p_caja
$$;

revoke execute on function public.caja_en_json(uuid) from public, anon, authenticated;

create or replace function public.movimiento_de_caja_en_json(m public.movimientos_de_caja)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', m.id, 'caja_id', m.caja_id, 'tipo', m.tipo, 'numero', m.numero,
    'descripcion', m.descripcion, 'motivo', m.motivo, 'recibe', m.recibe, 'monto', m.monto,
    'registrado_por_nombre', m.registrado_por_nombre, 'registrado_en', m.registrado_en,
    'anulado', m.anulado_en is not null, 'anulado_en', m.anulado_en,
    'anulado_por_nombre', m.anulado_por_nombre, 'motivo_anulacion', m.motivo_anulacion)
$$;

revoke execute on function public.movimiento_de_caja_en_json(public.movimientos_de_caja) from public, anon, authenticated;

-- La ubicación que pide la aplicación, o la del usuario.
create or replace function public.ubicacion_de_caja(p_ubicacion uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(p_ubicacion, public.ubicacion_del_usuario())
$$;

revoke execute on function public.ubicacion_de_caja(uuid) from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────
-- EL ESTADO DE LA CAJA
-- ─────────────────────────────────────────────────────────
/*
  Para la barra de Facturar: los interruptores, la caja abierta con su resumen en
  vivo y, si no hay caja abierta, la última cerrada de hoy y lo que entró desde
  entonces (o desde el inicio del día): lo que contará la próxima apertura.
*/
create or replace function public.estado_de_caja(p_ubicacion uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_ubic     uuid := public.ubicacion_de_caja(p_ubicacion);
  v_u        public.ubicaciones;
  v_abierta  uuid;
  v_ultima   public.cajas;
  v_desde    timestamptz;
  v_hoy      timestamptz := public.inicio_del_dia_en_honduras(now());
begin
  if v_ubic is null or not public.usuario_ve_caja(v_ubic) then
    raise exception 'No puedes ver la caja de esa ubicación' using errcode = '42501';
  end if;

  select * into v_u from public.ubicaciones u where u.id = v_ubic;

  select c.id into v_abierta from public.cajas c where c.ubicacion_id = v_ubic and c.estado = 'abierta';

  select * into v_ultima from public.cajas c
   where c.ubicacion_id = v_ubic and c.estado = 'cerrada'
   order by c.cerrada_en desc limit 1;

  if v_abierta is not null then
    return jsonb_build_object(
      'ubicacion_id', v_ubic, 'ubicacion', v_u.nombre,
      'usa', v_u.usa_caja_diaria, 'exige', v_u.exige_apertura_de_caja,
      'puede_operar', public.usuario_opera_caja(v_ubic),
      'estado', 'abierta',
      'caja', public.caja_en_json(v_abierta) || jsonb_build_object('resumen', public.resumen_de_caja(v_abierta, now())),
      'ultima_cerrada', null,
      'sin_caja', null);
  end if;

  v_desde := greatest(v_hoy, coalesce(v_ultima.cerrada_en, v_hoy));

  return jsonb_build_object(
    'ubicacion_id', v_ubic, 'ubicacion', v_u.nombre,
    'usa', v_u.usa_caja_diaria, 'exige', v_u.exige_apertura_de_caja,
    'puede_operar', public.usuario_opera_caja(v_ubic),
    'estado', case when v_ultima.cerrada_en >= v_hoy then 'cerrada' else 'sin_abrir' end,
    'caja', null,
    'ultima_cerrada', case when v_ultima.id is null then null else public.caja_en_json(v_ultima.id) end,
    -- Lo que entró desde el inicio del día o desde el último cierre de hoy.
    'sin_caja', public.resumen_de_caja_entre(v_u.empresa_id, v_ubic, v_desde, now()));
end $$;

revoke execute on function public.estado_de_caja(uuid) from public, anon;
grant execute on function public.estado_de_caja(uuid) to authenticated;

-- ─────────────────────────────────────────────────────────
-- ABRIR
-- ─────────────────────────────────────────────────────────
/*
  Abre la caja de la ubicación del usuario (o la que indique el administrador).
  Si ya hay una abierta, la devuelve (`ya_abierta`): es compartida, también si dos
  personas la abren a la vez. La clave evita duplicar la apertura en un reintento.
  Errores: 42501, CJ002 (la ubicación no usa la caja), CJ003 (datos), CJ006 (clave
  usada con otros datos).
*/
create or replace function public.abrir_caja(
  p_efectivo_inicial   numeric,
  p_nota               text default '',
  p_clave_idempotencia text default null,
  p_ubicacion          uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ubic    uuid := public.ubicacion_de_caja(p_ubicacion);
  v_u       public.ubicaciones;
  v_usuario public.usuarios;
  v_previa  public.cajas;
  v_id      uuid;
  v_numero  bigint;
  v_desde   timestamptz;
begin
  if v_ubic is null or not public.usuario_opera_caja(v_ubic) then
    raise exception 'No puedes operar la caja de esa ubicación' using errcode = '42501';
  end if;

  if p_clave_idempotencia is null or btrim(p_clave_idempotencia) = '' then
    raise exception 'Falta la clave de la apertura' using errcode = 'CJ003';
  end if;

  select * into v_u from public.ubicaciones u where u.id = v_ubic;

  select * into v_previa from public.cajas c
   where c.empresa_id = v_u.empresa_id and c.clave_apertura = p_clave_idempotencia;

  if found then
    if v_previa.ubicacion_id <> v_ubic or v_previa.efectivo_inicial <> p_efectivo_inicial then
      raise exception 'La clave % ya se usó en otra apertura', p_clave_idempotencia using errcode = 'CJ006';
    end if;

    return public.caja_en_json(v_previa.id) || jsonb_build_object('repetida', true, 'ya_abierta', false);
  end if;

  if not v_u.usa_caja_diaria then
    raise exception '«%» no usa la caja diaria', v_u.nombre using errcode = 'CJ002';
  end if;

  if p_efectivo_inicial is null or p_efectivo_inicial < 0 or p_efectivo_inicial <> round(p_efectivo_inicial, 2) then
    raise exception 'El efectivo inicial debe ser cero o más, con dos decimales como máximo' using errcode = 'CJ003';
  end if;

  if char_length(coalesce(p_nota, '')) > 500 then
    raise exception 'La nota no puede pasar de 500 caracteres' using errcode = 'CJ003';
  end if;

  -- Una apertura a la vez por ubicación: la segunda ve la primera ya confirmada.
  perform pg_advisory_xact_lock(hashtextextended('caja:' || v_ubic::text, 0));

  select c.id into v_id from public.cajas c where c.ubicacion_id = v_ubic and c.estado = 'abierta';

  if v_id is not null then
    return public.caja_en_json(v_id) || jsonb_build_object('repetida', false, 'ya_abierta', true);
  end if;

  select * into v_usuario from public.usuarios u where u.id = public.usuario_actual();

  select coalesce(max(c.numero), 0) + 1, max(c.cerrada_en)
    into v_numero, v_desde
    from public.cajas c where c.ubicacion_id = v_ubic;

  v_desde := greatest(public.inicio_del_dia_en_honduras(now()), coalesce(v_desde, '-infinity'::timestamptz));

  insert into public.cajas (
    empresa_id, ubicacion_id, numero, dia, cubre_desde,
    abierta_por, abierta_por_nombre, efectivo_inicial, nota_apertura, clave_apertura)
  values (
    v_u.empresa_id, v_ubic, v_numero, (now() at time zone 'America/Tegucigalpa')::date, v_desde,
    v_usuario.id, v_usuario.nombre, p_efectivo_inicial, btrim(coalesce(p_nota, '')), p_clave_idempotencia)
  returning id into v_id;

  return public.caja_en_json(v_id) || jsonb_build_object('repetida', false, 'ya_abierta', false);
end $$;

revoke execute on function public.abrir_caja(numeric, text, text, uuid) from public, anon;
grant execute on function public.abrir_caja(numeric, text, text, uuid) to authenticated;

-- ─────────────────────────────────────────────────────────
-- GASTOS Y RETIROS
-- ─────────────────────────────────────────────────────────
/*
  Registra un gasto o un retiro en la caja abierta. La fila de la caja se bloquea:
  dos movimientos a la vez se ponen en fila, y un retiro se compara con el
  efectivo que debe haber después del anterior. Errores: 42501, CJ002, CJ003,
  CJ004 (el retiro supera el efectivo), CJ005 (no hay caja abierta), CJ006.
*/
create or replace function public.registrar_movimiento_de_caja(
  p_tipo        text,
  p_descripcion text,
  p_motivo      text,
  p_recibe      text,
  p_monto       numeric,
  p_clave       text,
  p_ubicacion   uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ubic    uuid := public.ubicacion_de_caja(p_ubicacion);
  v_u       public.ubicaciones;
  v_usuario public.usuarios;
  v_previo  public.movimientos_de_caja;
  v_caja    public.cajas;
  v_nuevo   public.movimientos_de_caja;
  v_debe    numeric;
  v_desc    text := btrim(coalesce(p_descripcion, ''));
  v_recibe  text := btrim(coalesce(p_recibe, ''));
  v_motivo  text := case when p_tipo = 'retiro' then p_motivo end;
begin
  if v_ubic is null or not public.usuario_opera_caja(v_ubic) then
    raise exception 'No puedes operar la caja de esa ubicación' using errcode = '42501';
  end if;

  if p_clave is null or btrim(p_clave) = '' then
    raise exception 'Falta la clave del movimiento' using errcode = 'CJ003';
  end if;

  select * into v_u from public.ubicaciones u where u.id = v_ubic;

  select * into v_previo from public.movimientos_de_caja m
   where m.empresa_id = v_u.empresa_id and m.clave_idempotencia = p_clave;

  if found then
    if (v_previo.ubicacion_id, v_previo.tipo, v_previo.monto, v_previo.descripcion, v_previo.motivo, v_previo.recibe)
       is distinct from (v_ubic, p_tipo, p_monto, v_desc, v_motivo, v_recibe) then
      raise exception 'La clave % ya se usó en otro movimiento', p_clave using errcode = 'CJ006';
    end if;

    return public.movimiento_de_caja_en_json(v_previo)
        || jsonb_build_object('repetida', true, 'debe_haber', (public.resumen_de_caja(v_previo.caja_id, now()))->'debe_haber');
  end if;

  if not v_u.usa_caja_diaria then
    raise exception '«%» no usa la caja diaria', v_u.nombre using errcode = 'CJ002';
  end if;

  if p_monto is null or p_monto <= 0 or p_monto <> round(p_monto, 2) or p_monto >= 10000000000 then
    raise exception 'El monto debe ser mayor que cero, con dos decimales como máximo' using errcode = 'CJ003';
  end if;

  if p_tipo = 'gasto' and v_desc = '' then
    raise exception 'Escribe en qué se gastó' using errcode = 'CJ003';
  end if;

  if p_tipo = 'retiro' then
    if v_motivo is null or v_motivo not in ('deposito_banco', 'entrega_propietario', 'otro') then
      raise exception 'Elige el motivo del retiro' using errcode = 'CJ003';
    end if;

    if v_motivo = 'otro' and v_desc = '' then
      raise exception 'Escribe el detalle del retiro' using errcode = 'CJ003';
    end if;

    if v_recibe = '' then
      raise exception 'Escribe quién recibe el efectivo' using errcode = 'CJ003';
    end if;
  end if;

  if char_length(v_desc) > 300 or char_length(v_recibe) > 120 then
    raise exception 'El texto es demasiado largo' using errcode = 'CJ003';
  end if;

  select * into v_caja from public.cajas c
   where c.ubicacion_id = v_ubic and c.estado = 'abierta'
   for update;

  if not found then
    raise exception 'No hay una caja abierta en «%»: ábrela primero', v_u.nombre using errcode = 'CJ005';
  end if;

  if p_tipo = 'retiro' then
    v_debe := (public.resumen_de_caja(v_caja.id, now())->>'debe_haber')::numeric;

    if p_monto > v_debe then
      raise exception 'El retiro (%) supera el efectivo que debe haber en la caja (%)',
        to_char(p_monto, 'FM999999999990.00'), to_char(greatest(v_debe, 0), 'FM999999999990.00')
        using errcode = 'CJ004';
    end if;
  end if;

  select * into v_usuario from public.usuarios u where u.id = public.usuario_actual();

  insert into public.movimientos_de_caja (
    empresa_id, ubicacion_id, caja_id, tipo, numero, descripcion, motivo, recibe, monto,
    registrado_por, registrado_por_nombre, clave_idempotencia)
  values (
    v_u.empresa_id, v_ubic, v_caja.id, p_tipo,
    (select coalesce(max(m.numero), 0) + 1 from public.movimientos_de_caja m where m.ubicacion_id = v_ubic and m.tipo = p_tipo),
    v_desc, v_motivo, case when p_tipo = 'retiro' then v_recibe else '' end, p_monto,
    v_usuario.id, v_usuario.nombre, p_clave)
  returning * into v_nuevo;

  return public.movimiento_de_caja_en_json(v_nuevo)
      || jsonb_build_object('repetida', false, 'debe_haber', (public.resumen_de_caja(v_caja.id, now()))->'debe_haber');
end $$;

revoke execute on function public.registrar_movimiento_de_caja(text, text, text, text, numeric, text, uuid) from public, anon, authenticated;

create or replace function public.registrar_gasto_de_caja(
  p_descripcion        text,
  p_monto              numeric,
  p_clave_idempotencia text,
  p_ubicacion          uuid default null
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select public.registrar_movimiento_de_caja('gasto', p_descripcion, null, '', p_monto, p_clave_idempotencia, p_ubicacion)
$$;

create or replace function public.registrar_retiro_de_caja(
  p_motivo             text,
  p_detalle            text,
  p_recibe             text,
  p_monto              numeric,
  p_clave_idempotencia text,
  p_ubicacion          uuid default null
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select public.registrar_movimiento_de_caja('retiro', p_detalle, p_motivo, p_recibe, p_monto, p_clave_idempotencia, p_ubicacion)
$$;

revoke execute on function public.registrar_gasto_de_caja(text, numeric, text, uuid) from public, anon;
grant execute on function public.registrar_gasto_de_caja(text, numeric, text, uuid) to authenticated;
revoke execute on function public.registrar_retiro_de_caja(text, text, text, numeric, text, uuid) from public, anon;
grant execute on function public.registrar_retiro_de_caja(text, text, text, numeric, text, uuid) to authenticated;

/*
  Anula un gasto o un retiro con motivo, mientras su caja está abierta. Queda
  visible y deja de restar. Repetir la anulación con el mismo motivo devuelve la
  misma. Errores: 42501, CJ003 (sin motivo), CJ007 (caja cerrada o ya anulado con
  otro motivo).
*/
create or replace function public.anular_movimiento_de_caja(p_movimiento uuid, p_motivo text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mov     public.movimientos_de_caja;
  v_caja    public.cajas;
  v_usuario public.usuarios;
  v_motivo  text := btrim(coalesce(p_motivo, ''));
begin
  select * into v_mov from public.movimientos_de_caja m
   where m.id = p_movimiento and m.empresa_id = public.empresa_del_usuario();

  if not found or not public.usuario_opera_caja(v_mov.ubicacion_id) then
    raise exception 'No puedes anular ese movimiento' using errcode = '42501';
  end if;

  if v_motivo = '' or char_length(v_motivo) > 300 then
    raise exception 'Escribe el motivo de la anulación' using errcode = 'CJ003';
  end if;

  select * into v_caja from public.cajas c where c.id = v_mov.caja_id for update;

  select * into v_mov from public.movimientos_de_caja m where m.id = p_movimiento;

  if v_mov.anulado_en is not null then
    if v_mov.motivo_anulacion = v_motivo then
      return public.movimiento_de_caja_en_json(v_mov) || jsonb_build_object('repetida', true);
    end if;

    raise exception 'Ese movimiento ya está anulado' using errcode = 'CJ007';
  end if;

  if v_caja.estado <> 'abierta' then
    raise exception 'La caja N.º % ya está cerrada: sus movimientos no se modifican', v_caja.numero using errcode = 'CJ007';
  end if;

  select * into v_usuario from public.usuarios u where u.id = public.usuario_actual();

  update public.movimientos_de_caja
     set anulado_en = now(), anulado_por = v_usuario.id, anulado_por_nombre = v_usuario.nombre, motivo_anulacion = v_motivo
   where id = v_mov.id
  returning * into v_mov;

  return public.movimiento_de_caja_en_json(v_mov) || jsonb_build_object('repetida', false);
end $$;

revoke execute on function public.anular_movimiento_de_caja(uuid, text) from public, anon;
grant execute on function public.anular_movimiento_de_caja(uuid, text) to authenticated;

-- ─────────────────────────────────────────────────────────
-- CERRAR
-- ─────────────────────────────────────────────────────────
/*
  Cierra la caja indicada con el efectivo contado. La venta que se esté cobrando en
  ese instante no espera ni falla: si confirma después del cierre con una fecha
  anterior, pertenece a esta caja y se ve como diferencia posterior; la próxima
  caja empieza en el cierre, así que no se cuenta dos veces. Una diferencia no
  impide cerrar, pero pide nota. Se puede cerrar aunque la ubicación haya dejado de
  usar la caja. Errores: 42501, CJ003, CJ006, CJ007 (ya cerrada), CJ008 (diferencia
  sin nota).
*/
create or replace function public.cerrar_caja(
  p_caja               uuid,
  p_efectivo_contado   numeric,
  p_nota               text default '',
  p_clave_idempotencia text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caja      public.cajas;
  v_usuario   public.usuarios;
  v_resumen   jsonb;
  v_debe      numeric;
  v_dif       numeric;
  v_nota      text := btrim(coalesce(p_nota, ''));
begin
  select * into v_caja from public.cajas c
   where c.id = p_caja and c.empresa_id = public.empresa_del_usuario();

  if not found or not public.usuario_opera_caja(v_caja.ubicacion_id) then
    raise exception 'No puedes cerrar esa caja' using errcode = '42501';
  end if;

  if p_clave_idempotencia is null or btrim(p_clave_idempotencia) = '' then
    raise exception 'Falta la clave del cierre' using errcode = 'CJ003';
  end if;

  if v_caja.estado = 'cerrada' then
    if v_caja.clave_cierre = p_clave_idempotencia then
      if v_caja.efectivo_contado <> p_efectivo_contado then
        raise exception 'La clave % ya se usó con otro conteo', p_clave_idempotencia using errcode = 'CJ006';
      end if;

      return public.caja_en_json(v_caja.id) || jsonb_build_object('repetida', true, 'resumen', v_caja.resumen_cierre);
    end if;

    raise exception 'La caja N.º % ya está cerrada', v_caja.numero using errcode = 'CJ007';
  end if;

  if p_efectivo_contado is null or p_efectivo_contado < 0 or p_efectivo_contado <> round(p_efectivo_contado, 2)
     or p_efectivo_contado >= 10000000000 then
    raise exception 'El efectivo contado debe ser cero o más, con dos decimales como máximo' using errcode = 'CJ003';
  end if;

  if char_length(v_nota) > 500 then
    raise exception 'La nota no puede pasar de 500 caracteres' using errcode = 'CJ003';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('caja:' || v_caja.ubicacion_id::text, 0));

  select * into v_caja from public.cajas c where c.id = p_caja for update;

  if v_caja.estado = 'cerrada' then
    if v_caja.clave_cierre = p_clave_idempotencia then
      return public.caja_en_json(v_caja.id) || jsonb_build_object('repetida', true, 'resumen', v_caja.resumen_cierre);
    end if;

    raise exception 'La caja N.º % ya está cerrada', v_caja.numero using errcode = 'CJ007';
  end if;

  v_resumen := public.resumen_de_caja(v_caja.id, now());
  v_debe    := (v_resumen->>'debe_haber')::numeric;
  v_dif     := p_efectivo_contado - v_debe;

  if v_dif <> 0 and v_nota = '' then
    raise exception 'El conteo % en %: escribe una nota para cerrar',
      case when v_dif < 0 then 'falta' else 'sobra' end,
      to_char(abs(v_dif), 'FM999999999990.00')
      using errcode = 'CJ008';
  end if;

  select * into v_usuario from public.usuarios u where u.id = public.usuario_actual();

  update public.cajas
     set estado = 'cerrada', cerrada_en = now(), cerrada_por = v_usuario.id, cerrada_por_nombre = v_usuario.nombre,
         efectivo_contado = p_efectivo_contado, debe_haber = v_debe, diferencia = v_dif,
         nota_cierre = v_nota, resumen_cierre = v_resumen, clave_cierre = p_clave_idempotencia
   where id = v_caja.id;

  return public.caja_en_json(v_caja.id) || jsonb_build_object('repetida', false, 'resumen', v_resumen);
end $$;

revoke execute on function public.cerrar_caja(uuid, numeric, text, text) from public, anon;
grant execute on function public.cerrar_caja(uuid, numeric, text, text) to authenticated;

/*
  Una corrección del administrador sobre una caja cerrada: motivo y, si hace falta,
  el conteo corregido. Queda aparte; la caja no cambia. Errores: 42501, CJ003,
  CJ006, CJ007 (la caja sigue abierta).
*/
create or replace function public.corregir_caja(
  p_caja               uuid,
  p_motivo             text,
  p_efectivo_contado   numeric default null,
  p_clave_idempotencia text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caja    public.cajas;
  v_usuario public.usuarios;
  v_previa  public.correcciones_de_caja;
  v_nueva   public.correcciones_de_caja;
  v_motivo  text := btrim(coalesce(p_motivo, ''));
begin
  if not public.usuario_es_admin() then
    raise exception 'Solo un administrador corrige una caja cerrada' using errcode = '42501';
  end if;

  select * into v_caja from public.cajas c
   where c.id = p_caja and c.empresa_id = public.empresa_del_usuario();

  if not found then
    raise exception 'La caja no existe en tu empresa' using errcode = '42501';
  end if;

  if p_clave_idempotencia is null or btrim(p_clave_idempotencia) = '' then
    raise exception 'Falta la clave de la corrección' using errcode = 'CJ003';
  end if;

  select * into v_previa from public.correcciones_de_caja k
   where k.empresa_id = v_caja.empresa_id and k.clave_idempotencia = p_clave_idempotencia;

  if found then
    if v_previa.caja_id <> p_caja or v_previa.motivo <> v_motivo or v_previa.efectivo_contado is distinct from p_efectivo_contado then
      raise exception 'La clave % ya se usó en otra corrección', p_clave_idempotencia using errcode = 'CJ006';
    end if;

    return to_jsonb(v_previa) || jsonb_build_object('repetida', true);
  end if;

  if v_caja.estado <> 'cerrada' then
    raise exception 'Solo se corrige una caja cerrada' using errcode = 'CJ007';
  end if;

  if v_motivo = '' or char_length(v_motivo) > 500 then
    raise exception 'Escribe el motivo de la corrección' using errcode = 'CJ003';
  end if;

  if p_efectivo_contado is not null and (p_efectivo_contado < 0 or p_efectivo_contado <> round(p_efectivo_contado, 2)
     or p_efectivo_contado >= 10000000000) then
    raise exception 'El efectivo corregido debe ser cero o más, con dos decimales como máximo' using errcode = 'CJ003';
  end if;

  select * into v_usuario from public.usuarios u where u.id = public.usuario_actual();

  insert into public.correcciones_de_caja (
    empresa_id, ubicacion_id, caja_id, motivo, efectivo_contado, diferencia,
    corregida_por, corregida_por_nombre, clave_idempotencia)
  values (
    v_caja.empresa_id, v_caja.ubicacion_id, v_caja.id, v_motivo, p_efectivo_contado,
    p_efectivo_contado - v_caja.debe_haber, v_usuario.id, v_usuario.nombre, p_clave_idempotencia)
  returning * into v_nueva;

  return to_jsonb(v_nueva) || jsonb_build_object('repetida', false);
end $$;

revoke execute on function public.corregir_caja(uuid, text, numeric, text) from public, anon;
grant execute on function public.corregir_caja(uuid, text, numeric, text) to authenticated;

-- ─────────────────────────────────────────────────────────
-- DETALLE E HISTORIAL
-- ─────────────────────────────────────────────────────────
/*
  Todo lo de una caja, para verla y reimprimir su ticket: la caja, sus gastos y
  retiros (también los anulados), el resumen (la foto si está cerrada, en vivo si
  está abierta), las correcciones y, si está cerrada, la diferencia posterior: el
  mismo intervalo recalculado hoy menos la foto.
*/
create or replace function public.detalle_de_caja(p_caja uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_caja      public.cajas;
  v_resumen   jsonb;
  v_hoy       jsonb;
  v_posterior jsonb := null;
begin
  select * into v_caja from public.cajas c
   where c.id = p_caja and c.empresa_id = public.empresa_del_usuario();

  if not found or not public.usuario_ve_caja(v_caja.ubicacion_id) then
    raise exception 'No puedes ver esa caja' using errcode = '42501';
  end if;

  if v_caja.estado = 'cerrada' then
    v_resumen := v_caja.resumen_cierre;
    v_hoy     := public.resumen_de_caja(v_caja.id, v_caja.cerrada_en);
    v_posterior := jsonb_build_object(
      'ventas', (v_hoy #>> '{ventas,total}')::numeric - (v_resumen #>> '{ventas,total}')::numeric,
      'efectivo', (v_hoy->>'debe_haber')::numeric - (v_resumen->>'debe_haber')::numeric,
      'credito', (v_hoy #>> '{credito,total}')::numeric - (v_resumen #>> '{credito,total}')::numeric,
      'abonos', (v_hoy #>> '{abonos,total}')::numeric - (v_resumen #>> '{abonos,total}')::numeric);
    v_posterior := v_posterior || jsonb_build_object(
      'hay', exists (select 1 from jsonb_each_text(v_posterior) x where x.value::numeric <> 0));
  else
    v_resumen := public.resumen_de_caja(v_caja.id, now());
  end if;

  return public.caja_en_json(v_caja.id) || jsonb_build_object(
    'empresa', (select e.nombre from public.empresas e where e.id = v_caja.empresa_id),
    'resumen', v_resumen,
    'posterior', v_posterior,
    'movimientos', coalesce((
      select jsonb_agg(public.movimiento_de_caja_en_json(m) order by m.registrado_en, m.numero)
        from public.movimientos_de_caja m where m.caja_id = v_caja.id), '[]'::jsonb),
    'correcciones', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', k.id, 'motivo', k.motivo, 'efectivo_contado', k.efectivo_contado, 'diferencia', k.diferencia,
               'corregida_por_nombre', k.corregida_por_nombre, 'corregida_en', k.corregida_en) order by k.id)
        from public.correcciones_de_caja k where k.caja_id = v_caja.id), '[]'::jsonb)
  );
end $$;

revoke execute on function public.detalle_de_caja(uuid) from public, anon;
grant execute on function public.detalle_de_caja(uuid) to authenticated;

/*
  Las cajas de un rango de días (en Honduras) y lo que quedó fuera de toda caja:
  los huecos entre el cierre de una caja y la siguiente de la misma ubicación (o
  hasta ahora, si no hay otra abierta), cuando entró o salió dinero en ellos. Antes
  de la primera caja de una ubicación no se cuenta nada. El administrador y el
  contador ven todas las ubicaciones (o la que pidan); quien factura, la suya.
*/
create or replace function public.historial_de_cajas(p_desde date, p_hasta date, p_ubicacion uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_empresa uuid := public.empresa_del_usuario();
  v_todas   boolean := coalesce(public.usuario_es_admin() or public.usuario_es_contador(), false);
  v_ubic    uuid;
  v_desde   timestamptz;
  v_hasta   timestamptz;
begin
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 366 then
    raise exception 'Indica un rango de fechas de hasta un año' using errcode = 'CJ003';
  end if;

  v_ubic := case when v_todas then p_ubicacion else public.ubicacion_del_usuario() end;

  if v_empresa is null or (v_ubic is not null and not public.usuario_ve_caja(v_ubic)) or (not v_todas and v_ubic is null) then
    raise exception 'No puedes ver el historial de cajas' using errcode = '42501';
  end if;

  v_desde := p_desde::timestamp at time zone 'America/Tegucigalpa';
  v_hasta := (p_hasta + 1)::timestamp at time zone 'America/Tegucigalpa';

  return jsonb_build_object(
    'cajas', coalesce((
      select jsonb_agg(public.caja_en_json(c.id) || jsonb_build_object(
               'ventas', coalesce((c.resumen_cierre #>> '{ventas,total}')::numeric, null),
               'gastos', coalesce((c.resumen_cierre #>> '{gastos,total}')::numeric, null),
               'retiros', coalesce((c.resumen_cierre #>> '{retiros,total}')::numeric, null),
               'correcciones', (select count(*) from public.correcciones_de_caja k where k.caja_id = c.id))
             order by c.cubre_desde desc, c.numero desc)
        from public.cajas c
       where c.empresa_id = v_empresa
         and (v_ubic is null or c.ubicacion_id = v_ubic)
         and c.dia between p_desde and p_hasta), '[]'::jsonb),
    'fuera_de_caja', coalesce((
      select jsonb_agg(h.fila order by h.desde desc)
        from (
          select g.desde, jsonb_build_object(
                   'ubicacion_id', g.ubicacion_id, 'ubicacion', u.nombre, 'desde', g.desde, 'hasta', g.hasta,
                   'resumen', r.resumen) as fila
            from (
              select c.ubicacion_id, c.cerrada_en as desde,
                     coalesce(lead(c.cubre_desde) over (partition by c.ubicacion_id order by c.cubre_desde), now()) as hasta
                from public.cajas c
               where c.empresa_id = v_empresa
                 and (v_ubic is null or c.ubicacion_id = v_ubic)
            ) g
            join public.ubicaciones u on u.id = g.ubicacion_id
            cross join lateral (select public.resumen_de_caja_entre(v_empresa, g.ubicacion_id, g.desde, g.hasta) as resumen) r
           where g.desde is not null and g.hasta > g.desde
             and g.desde < v_hasta and g.hasta > v_desde
             and ((r.resumen #>> '{ventas,total}')::numeric <> 0
                  or (r.resumen #>> '{abonos,total}')::numeric <> 0
                  or (r.resumen #>> '{credito,total}')::numeric <> 0
                  or (r.resumen #>> '{entradas_efectivo,total}')::numeric <> 0
                  or (r.resumen #>> '{salidas_efectivo,total}')::numeric <> 0
                  or (r.resumen #>> '{sin_medio,total}')::numeric <> 0)
        ) h), '[]'::jsonb)
  );
end $$;

revoke execute on function public.historial_de_cajas(date, date, uuid) from public, anon;
grant execute on function public.historial_de_cajas(date, date, uuid) to authenticated;

-- ─────────────────────────────────────────────────────────
-- «EXIGIR APERTURA PARA VENDER»
-- ─────────────────────────────────────────────────────────
/*
  registrar_venta_con_medios() de la 0069, sin cambios, con otro nombre: es la
  parte interna. La de siempre la envuelve con la misma firma y los mismos valores
  por omisión (también la usa registrar_venta_con_regalias()).
*/
do $$
begin
  if to_regprocedure('public.registrar_venta_con_medios_sin_caja(jsonb, text, jsonb, uuid, text, text, date, text, text, boolean, numeric)') is null then
    alter function public.registrar_venta_con_medios(jsonb, text, jsonb, uuid, text, text, date, text, text, boolean, numeric)
      rename to registrar_venta_con_medios_sin_caja;
  end if;
end $$;

revoke execute on function public.registrar_venta_con_medios_sin_caja(jsonb, text, jsonb, uuid, text, text, date, text, text, boolean, numeric)
from public, anon, authenticated;

/*
  Lee la marca de la ubicación del usuario: una fila por su clave, sin bloqueo ni
  escritura. Con «Exigir» apagado no hace nada más y llama a la interna. Encendido,
  si la ubicación no tiene caja abierta rechaza la venta (CJ001) antes de gastar
  número; un reintento de una venta ya registrada (misma clave) pasa siempre.
  Lo que pase después con la caja no deshace la venta.
*/
create or replace function public.registrar_venta_con_medios(
  p_items              jsonb,
  p_forma_pago         text,
  p_cobros             jsonb,
  p_cliente_id         uuid default null,
  p_nombre_cliente     text default null,
  p_rtn_comprador      text default '',
  p_fecha_vencimiento  date default null,
  p_nota               text default '',
  p_clave_idempotencia text default null,
  p_con_isv            boolean default true,
  p_total_visto        numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_exige     boolean;
  v_ubicacion uuid;
  v_empresa   uuid;
begin
  select ub.exige_apertura_de_caja, ub.id, ub.empresa_id
    into v_exige, v_ubicacion, v_empresa
    from public.usuarios u
    join public.ubicaciones ub on ub.id = u.ubicacion_id and ub.empresa_id = u.empresa_id
   where u.auth_id = auth.uid() and u.activo
   limit 1;

  if coalesce(v_exige, false) then
    if not exists (select 1 from public.cajas c where c.ubicacion_id = v_ubicacion and c.estado = 'abierta')
       and not (p_clave_idempotencia is not null
                and exists (select 1 from public.ventas v
                             where v.empresa_id = v_empresa and v.clave_idempotencia = p_clave_idempotencia)) then
      raise exception 'Abre la caja para vender: en esta ubicación se exige la apertura de caja'
        using errcode = 'CJ001';
    end if;
  end if;

  return public.registrar_venta_con_medios_sin_caja(
    p_items, p_forma_pago, p_cobros, p_cliente_id, p_nombre_cliente, p_rtn_comprador,
    p_fecha_vencimiento, p_nota, p_clave_idempotencia, p_con_isv, p_total_visto);
end $$;

revoke execute on function public.registrar_venta_con_medios(jsonb, text, jsonb, uuid, text, text, date, text, text, boolean, numeric) from public, anon;
grant execute on function public.registrar_venta_con_medios(jsonb, text, jsonb, uuid, text, text, date, text, text, boolean, numeric) to authenticated;
