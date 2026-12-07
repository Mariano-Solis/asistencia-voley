# Retoma operativa JNN · 07/12/2026

Objetivo solicitado: evaluación para el 08/12/2026. La fecha anterior del 23/11 ya pasó. Este documento conserva los criterios de `VOLEY-JNN-ACEPTACION.md` y la comparación histórica C18; no redefine la paridad ni aprueba requisitos sin ensayos reales.

## Estado verificado en esta sesión

- Rama comercial sincronizada con remoto en `12b3977fa273a851c8ce25e65c7014cc52451950` antes del cambio de esta sesión; `main` y producción municipal no se modificaron. Se conservó referencia local de seguridad `pilot/local-c18-equivalent-20261207` para el checkout anterior, con el mismo árbol.
- Preview comercial C18 `https://voley-comercial-junin-piloto-1kahwqmzx-miga-mia.vercel.app/`, `dpl_CTPEzCfgjLevwuWfrAexWMAGeruU`, READY y protegida por SSO de Vercel. Configuración Preview: URL y clave publicable del Supabase comercial; banderas de asistencia avanzada y paridad de jugador apagadas. No se navegó hoy una sesión autenticada.
- El proyecto **comercial** `savptjiwzaypisayulwp` estaba `INACTIVE` (pausado). La organización figura con plan `free`. Se solicitó restauración usando el conector del proyecto comercial; pasó por `COMING_UP` y `RESTORING` y finalmente quedó **`ACTIVE_HEALTHY`**. No se modificó el proyecto de San Martín.
- Consulta de solo lectura después de restaurar: JNN y Club Ficticio B están institucionalmente `active` con **una membresía activa cada uno**, pero sus licencias de ensayo `active` vencieron el **24/11/2026 23:59:59 de Argentina** (`license_current=false`). Hay **tres cuentas Auth con correo confirmado** y **un propietario**. Únicamente el propietario autenticado puede renovar las licencias mediante su panel y RPC autorizado. No se alteraron las licencias ni se efectuó Auth con contraseñas.
- Las **12 tablas públicas** tienen RLS activado; la última migración registrada es `pilot_016_attendance_activity_and_atomic_save`. Los buckets `pilot-branding` y `pilot-player-photos` siguen privados, con límite 2 MiB y **cero objetos**; hay siete políticas de `storage.objects`. Esto es inspección de catálogo, no prueba cruzada con JWT.
- Suite comercial local **46/46** tras añadir la prueba del estado de licencia; compilación piloto **104 módulos**, general **199 módulos** y smoke HTTP local correctos. La compilación piloto usó una clave pública ficticia de compilación. Estas pruebas no usan dos JWT reales ni prueban acceso autenticado actual a Supabase.
- El panel del propietario ahora distingue una licencia con `status=active` pero fecha pasada como **vencida** y no ofrece emitir códigos mientras no esté vigente. Es un ajuste de interfaz; el servidor conserva sus restricciones.

## Camino crítico de la entrega

1. **Completado el 07/12:** el propietario accedió al panel y renovó ambas licencias de ensayo con fecha controlada; comprobar de nuevo su vigencia antes de ensayos posteriores. No activar al administrador definitivo.
3. Recuperar de modo oficial el acceso a las dos cuentas de ensayo, cada una en una sesión independiente. El SSO de Vercel protege la Preview, y Supabase Auth controla la cuenta de la aplicación; son pasos diferentes.
4. Ejecutar `scripts/pilot-jwt-isolation.mjs` o el panel `?qa=1` con **dos JWT Auth institucionales reales**: GET, POST, PATCH, DELETE y Storage ajeno/propio. Comprobar RLS y limpiar únicamente sus fixtures. No guardar JWT en logs ni en Git. Sin esto, las filas 17–18 siguen bloqueadas.
5. Ensayar el recorrido autenticado de comprador en escritorio y Android: categoría, jugador, asistencia, historial, filtros, CSV y cierre. Registrar evidencia de cada fila de aceptación. No declarar prueba física si se usa emulación.
6. Reanudar bloques históricos originales de programación, estadísticas, planificación y pagos en adaptadores comerciales con persistencia y permisos. La Preview C18 no tiene equivalencia de esos módulos. No ofrecerla como equivalente a San Martín.

## Dictamen provisional

**C — ENTREGA NO AUTORIZABLE como equivalente al original.** C18 registró **0/10 bloques de paridad completa** y **8/20 (40 %) de aceptación**. El build verde y la reactivación de Supabase no alteran esos valores. Puede mostrarse un avance técnico acotado bajo acceso protegido si se explica su alcance, pero la entrega comprometida como aplicación equivalente requiere los módulos y ensayos anteriores.

## Renovación de ensayos verificada el 07/12

El propietario informó que renovó las dos licencias desde el panel. Una consulta de solo lectura en el proyecto comercial comprobó que `jnn` y `club-ficticio-b-20261122` siguen institucionalmente `active`, cada uno con una membresía activa y una licencia `active`, vigente hasta **10/12/2026 02:59:59 UTC = 09/12/2026 23:59:59 Argentina**. `license_current=true` en ambos casos. El historial registra una operación `license_activated` del 07/12 para cada club y el actor coincide con `platform_owners`; no se registran UID ni correos en este informe. No se generaron códigos nuevos ni se tocaron las cuentas definitivas.

Esta evidencia verifica el estado de las licencias y la autoría administrativa de las renovaciones; **no verifica** el acceso real de los dos administradores, ni PostgREST/Storage con dos JWT. La matriz original queda en **8/20 (40 %)** y la paridad completa en **0/10** hasta ejecutar los recorridos correspondientes.

## Acceso de ensayo y carga inicial

El titular mostró el panel autenticado de JNN con rol Administrador, pero el selector de categorías aparecía inicialmente vacío. Consulta de solo lectura en el proyecto comercial: JNN y Club Ficticio B conservan **una categoría activa, un jugador activo y una jornada cada uno**. La imagen aislada no determina si se trató de carga en curso o de un error de lectura. La nueva interfaz mantiene la sección deportiva oculta hasta concluir la carga de categorías, jugadores, jornadas y permisos; si falla, muestra un error recuperable con «Reintentar carga». Además descarta resultados tardíos al cambiar de sesión o institución. Se preparó un caso Chromium con respuestas de Supabase simuladas y categoría retrasada; **no se ejecutó en el navegador local**, porque el wrapper `/usr/bin/chromium` apunta a `/usr/lib/chromium/chromium`, ausente en este entorno. Debe aprobar en CI y verificarse luego con sesión real.

La casilla temporal original de Club Ficticio B ya no es accesible para el titular. **No se enviaron correos a esa casilla ni se cambiaron sus credenciales o su membresía.** El titular autorizó una variante de su propia casilla Gmail, eligió personalmente la contraseña, confirmó el correo de la nueva cuenta mediante Supabase Auth y canjeó un código emitido por el propietario desde su panel. La consulta real comprobó **una membresía activa `super_admin` solo para Club Ficticio B**, un único código consumido, ninguno pendiente y un evento de canje auditado. La cuenta antigua y los registros deportivos se conservaron. Es evidencia de alta y canje real; aún faltan solicitudes cruzadas de PostgREST y Storage con ambas sesiones.

El panel `?qa=1` ahora exporta únicamente seis identificadores de datos **ficticios** propios en una ficha para copiar y pegar en la otra sesión. El importador elimina campos adicionales, valida que pertenezca a otro club y mantiene la edición individual como alternativa. Nunca incorpora contraseñas, JWT ni códigos. Cada club debe crear sus datos con «Preparar datos propios», intercambiar las fichas en su dispositivo, ejecutar las denegaciones desde ambas sesiones y limpiar sus propios datos. Antes de contabilizar denegaciones a rutas ajenas, corroborar desde administración **solo lectura** que las dos fichas y objetos privados existen; un 404 de un objeto inexistente puede dar una falsa sensación de aislamiento. Ninguna fila de aislamiento se aprueba antes de observar los resultados reales.

La versión de este panel quedó publicada en `a7ecaa2`; [CI 47826847353](https://github.com/Mariano-Solis/asistencia-voley/actions/runs/47826847353) aprobó con respuestas simuladas, incluidas las nuevas validaciones puras de la ficha. La Preview `dpl_EEHr4nNdp6qeNcyq2V5D2CwMVKSL` está `READY` en `https://voley-comercial-junin-piloto-b7s6tm4l5-miga-mia.vercel.app/` y Vercel SSO sigue activo para todos los despliegues. Falta ejecutar desde las dos sesiones Auth reales y registrar resultados.

Esta revisión aprobó **46/46** tests locales, compilación piloto **104 módulos**, compilación general **199 módulos** y smoke HTTP local. Las filas 17–18 de la matriz continúan pendientes.

La primera ejecución CI de Chromium del commit `ce02e9c` aprobó seis recorridos básicos (incluido el retraso de categorías) y dos de paridad ampliada, pero falló en la descarga XLSX avanzada: la prueba seleccionaba una fecha fija del 23/11 aunque su jornada ficticia se creaba con la fecha actual. Se corrigió el período de ensayo para usar la fecha efectiva de esa jornada. La repetición [CI 47825823324](https://github.com/Mariano-Solis/asistencia-voley/actions/runs/47825823324) terminó `success` con los tres recorridos; el código `65c6721` quedó en la Preview protegida `dpl_146VMEgQnA2ngYJV8M1a2BnPW29w`, `READY`, `https://voley-comercial-junin-piloto-jnsxme5uc-miga-mia.vercel.app/`. Esto prueba navegación **con backend simulado**, no descarga con Supabase real ni aislamiento JWT.

## Punto de retorno

Verificar el estado del proyecto comercial con `supabase_get_project` antes de nuevas pruebas. El punto exacto actual es `ACTIVE_HEALTHY`, licencias de ensayo vigentes hasta el 09/12 y ninguna sesión JWT de las cuentas de ensayo en este entorno. Revisar la rama remota y la Preview comercial antes de cualquier nuevo despliegue.
