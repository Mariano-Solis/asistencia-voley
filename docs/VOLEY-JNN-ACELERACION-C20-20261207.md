# C20 · punto de retorno · 07/12/2026

Rama `feature/voley-comercial-junin-piloto`, HEAD inicial `95124b3`. Proyecto comercial `savptjiwzaypisayulwp` comprobado `ACTIVE_HEALTHY`. No se modificaron `main`, San Martín, usuarios ni datos. Preview de código `acef42f` protegida: https://voley-comercial-junin-piloto-nw113h7pn-miga-mia.vercel.app/ .

Aceptación estricta 11/20 y paridad completa 0/10, según las matrices existentes. Los dos ensayos JWT de aislamiento en las superficies previas permanecen aprobados; no habilitan automáticamente `VITE_PILOT_PLAYER_PARITY` ni `VITE_PILOT_ADVANCED_ATTENDANCE`.

La revisión de inicio confirmó que ambos módulos están detrás de banderas de compilación en `src/pilot/main.jsx`. Los ensayos pendientes con Auth real son las RPC de asistencia avanzada, permisos por categoría y el bucket `pilot-player-photos`, incluidos rechazos cruzados. Sin esas pruebas, mantener las banderas apagadas. La consulta de vigencia de licencias no se repitió en esta iteración; su última comprobación figura en `VOLEY-JNN-RETOMA-20261207.md`.

Próximo bloque: ejecutar con las dos sesiones institucionales autorizadas los recorridos específicos de jugador ampliado y asistencia atómica; verificar Storage propio/ajeno de fotografías, conflictos y cambios de institución; luego activar cada bandera por separado en una Preview protegida, compilar y recorrerla. Los módulos históricos de competencia, estadísticas, planificación y pagos siguen pendientes; no existe candidata equivalente para vender el 08/12.
