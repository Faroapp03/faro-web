# Preparar una pareja de despliegue de Faro

Una pareja contiene dos entregas v2 del mismo código y tres recursos de Cloudflare. `principal/A` y `principal/B` tienen las mismas entradas y configuraciones. Solo cambia `worker/selector.mjs`. `cursos` expone `ServicioA` y `ServicioB` como enlaces privados. En el primer relevo, la entrada privada por defecto de Cursos sigue atendiendo A para el principal anterior.

## Candidato que ya está en servicio

Si el recibo es válido y su revisión, paquete y SHA-256 del artefacto coinciden con la ranura activa, el supervisor comprueba el selector y los despliegues de ambos servicios al 100 %. Confirma la versión del principal por el dominio del servicio y vuelve a leer los dos despliegues. La autoridad coteja el último recibo, las versiones y la revisión esperada en una sola transacción. Conserva la última publicación efectiva y retira la marca de ese candidato. Ante una activación parcial o una discrepancia se mantiene la vía de recuperación correspondiente.

El diario registra `fase: omitida` y `resultado: sin-cambio`. La reserva terminada cuenta como una ejecución. SQLite guarda el último acuse y R2 conserva el comprobante inmutable de cada ejecución bajo `sin-cambio-activacion/v1/<solicitud>/<reserva>/<run>.json`. Un reintento de esa reserva concilia la operación con la misma identidad. Una prueba de continuidad durante un despliegue necesita un cambio real de versión.

## Construcción y verificación

Las dos entregas deben estar completas y firmadas con una cadena admitida por la raíz del producto. Indica el SHA-256 completo de cada `artefacto.json`. Usa los dos perfiles de versiones de la instalación, con la misma cuenta. Se admiten los perfiles v1 existentes y los perfiles v2 compactos; los primeros se derivan localmente con el validador del producto para declarar los tres Durable Objects SQLite. Las configuraciones versionables se generan sin secretos ni variables. El principal mantiene su programación y sus bindings de la instalación. Las rutas de dominio se administran fuera de la subida de versiones de código.

```sh
node herramientas/cloudflare/dos-ranuras.ts preparar \
  --a "$entrega_a" --sha-a "$sha_a" \
  --b "$entrega_b" --sha-b "$sha_b" \
  --perfil-principal "$perfil_principal" --perfil-cursos "$perfil_cursos" \
  --destino "$directorio_nuevo"

node herramientas/cloudflare/dos-ranuras.ts verificar \
  --destino "$directorio_nuevo" --sha256 "$sha_pareja"
```

La primera orden serializa en `pareja.json` el SHA completo y la identidad de ambas entregas, junto con la huella de cada inventario montado. Registra el `sha256Pareja` que devuelve antes de usar la segunda orden. La carpeta debe ser nueva. Si la construcción se interrumpe antes del manifiesto, se debe repetir en otra carpeta nueva. Cada `wrangler.json` se interpreta desde su recurso. El montaje conserva los módulos ESM y los Data de ambos paquetes, la web firmada del principal y el despiece privado de cada servicio. Respeta las cotas por recurso de 20.000 activos y 3 MiB comprimidos para el Worker. Comprueba en un secado de Wrangler que figuran `A/worker.mjs`, `B/worker.mjs`, `ranuras.mjs`, y, en el principal, `selector.mjs` y los dos módulos de nombres.

`ASSETS` tiene `run_worker_first` y las redirecciones automáticas están apagadas. Una petición pública tampoco puede usar los prefijos físicos de las ranuras. Las peticiones ordinarias pasan por la autorización del Worker seleccionado. El registro SQLite de autoridad y sesión permanece único. Solo los actores de cálculo tienen IDs separados. Conserva la misma `FARO_EPOCA_CALCULO` y confirma sus bindings al publicar versiones con `--keep-vars`. Cambiar la época indica una instalación incompatible. Los perfiles de entrada declaran el historial de migraciones. Verifica que las migraciones SQLite ya están aplicadas antes de usar este montaje para subir versiones.

## Relevo y vuelta

1. En un primer relevo desde un principal de una ranura, asigna el artefacto actualmente servido a A. Instala y coteja Cursos doble con el principal anterior todavía vigente. Conserva la ruta normal de A y sus respuestas durante el cambio.
2. Prepara el principal doble con selector A y coteja su versión y sus bindings. Selecciona A en la prueba de la ruta habitual y guarda su UUID para volver. Antes de promover B, la operación de mantenimiento comprueba la reserva por el binding privado, bajo la intención activa y la autorización OIDC de la ejecución. El tráfico ordinario sigue en A.
3. Promueve la versión de principal con selector B y verifica por las rutas normales la huella y el dato servido. Mantén Cursos doble. Si necesitas volver, restaura el UUID del principal con selector A manteniendo el mismo Cursos doble. Las dos versiones del principal continúan usando su cálculo, sus activos y su enlace privado durante el relevo. Comprueba cualquier desajuste antes de activar otro par.
4. Para la actualización siguiente, conserva la entrega activa en su misma ranura y sustituye la otra, tras confirmar que ha acabado el relevo anterior. Cursos se actualiza primero. El puente por defecto de Cursos está reservado al principal histórico y sirve A. Una migración de SQLite o una pareja con distintas revisiones de código requiere otro procedimiento.

Estas órdenes preparan y verifican archivos. La autorización del despliegue, los UUID activos, la instalación y la promoción quedan bajo el procedimiento de operación de la instalación.

## Comprobación de la reserva

La operación OIDC existente de lectura admite `GET /mantenimiento/construccion?prueba=reserva&solicitudId=<uuid>&revisionReserva=<entero>`. La autoridad SQLite debe reconocer la ejecución y el intento exactos y confirmar la fase de principal intermedio. El puerto prueba la ranura opuesta al selector del principal. Pide a ambos actores de cálculo que cotejen sus bloques con el artefacto sellado. El principal coteja también el manifiesto canónico del paquete servido. Cada actor declara el UUID vigente de su propio Worker. Los UUID, los SHA del manifiesto y del artefacto, y la huella corta deben coincidir con la autorización durable. Se vuelve a leer la autorización después del cotejo.

La respuesta confirmada devuelve `version`, `versionId`, `versionIdCursos`, `huellaPaquete`, `sha256ManifiestoPaquete` y `sha256Artefacto`. Una fase, reserva o versión ajenas cierran la consulta. La operación es de solo lectura y usa las cuotas propias de los objetos de cálculo para cotejar los archivos. Los actores prueban sus recursos con la ruta interna fija y el sitio nunca ofrece acceso a esa ruta. Las respuestas habituales de la API, MCP o A2A siguen pasando por sus permisos y cuotas.

Esta prueba y la del puente (`?prueba=puente`) leen y resumen el paquete completo de cada ranura, unos 26 MB por sonda. Una ranura que no sirve tráfico responde en frío y una sola sonda puede tardar más de diez segundos. Por eso el receptor les concede `PLAZO_PRUEBA_RANURAS_MS` (45 segundos con la verificación OIDC), en lugar del plazo de la prueba del manifiesto, y el cliente del job espera un poco más que ese plazo.

## Activación diaria

Tras acreditar el primer traspaso de ambos servicios y que la entrega vigente lleva el mismo código que la candidata, el ciclo puede habilitarse con la variable de repositorio `FARO_ACTIVACION_DOS_RANURAS=si`. Con la variable vacía se mantiene la vía anterior; cualquier otro valor se rechaza. Antes de cada reserva, una marca inmutable por ejecución fija el protocolo mediante creación condicionada y relectura. Esa marca requiere un control pequeño en el almacén por cada ciclo validado. Una recuperación anterior sin marca solo puede continuar por la vía nativa; un trabajo doble abandonado no se reintenta automáticamente por ella.

La marca no protege frente a un ejecutor anterior que no la conoce. Antes de habilitar o cambiar el modo, hay que acreditar que los intentos anteriores han terminado o están cercados por la autoridad. El cambio de código, la primera provisión y la vuelta a un UUID anterior a una migración SQLite exigen procedimientos propios; el ciclo diario no los realiza. La restauración del selector A en el banco local no acredita por sí sola el retorno operativo automático ni el comportamiento de Cloudflare.
