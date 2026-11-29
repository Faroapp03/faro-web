# Firmas híbridas de Faro

Faro firma con dos algoritmos a la vez, uno clásico y uno poscuántico, y una firma solo vale si valen las dos
(`web/scripts/firmas/firmas.js`). Con ellas se comprueba quién publica el software y los datos que Faro distribuye.
Este documento describe el esquema, qué cubre la firma y qué compara el dispositivo, cómo se generan las claves, cómo
firma la construcción, cómo se activa y cómo se rota, se retira y se recupera una clave. El contrato exacto está en el
código que comprueba: `web/scripts/firmas/` en el dispositivo y `src/api/mcp/firma-de-respuesta.ts` en el servidor MCP.

## Esquema

| Clave | Algoritmos | Dónde vive | Qué firma |
| --- | --- | --- | --- |
| Raíz | Ed25519 + SLH-DSA-SHAKE-192s (FIPS 205) | Sin conexión. Sus públicas, en `web/scripts/firmas/claves-raiz.js` | El certificado de cada clave diaria |
| Diaria | Ed25519 + ML-DSA-65 (FIPS 204) | En el secreto de quien construye la web que se publica (`FARO_FIRMA_DIARIA`) | La declaración del manifiesto de cada web construida |
| MCP | Ed25519 + ML-DSA-65 (FIPS 204) | En el secreto del servidor (`FARO_FIRMA_MCP_CLAVES`) | Cada respuesta del servidor MCP |

La cadena del dispositivo es raíz → clave diaria → declaración → manifiesto → archivos:

- La raíz certifica la clave diaria: un sobre de tipo `application/vnd.faro.clave-diaria+json` cuyo contenido es
  `{ formato: 1, claves, valida_desde, caduca }`, con las dos públicas de la clave diaria.
- La clave diaria firma la declaración: un sobre de tipo `application/vnd.faro.manifiesto-del-dispositivo+json` cuyo
  contenido es `{ formato: 1, paquete, manifiesto: { bytes, sha256 }, firmada, caduca }`.
- El manifiesto (`firmas/manifiesto.json` de la web construida) nombra, con su SHA-256, todo lo que publica la web: el
  motor (`motor/`), el paquete de datos (`paquete/<versión>/`) y el resto de sus archivos. Solo quedan fuera
  `service-worker.js` y la carpeta `firmas/`: el service worker lleva la huella del manifiesto y de su firma, así que no
  pueden nombrarse a sí mismos. Su campo `sin_copia` lista lo publicado que no se sirve a cualquiera tal cual (acceso,
  administración, metadatos del servidor y la página de una dirección que no existe).
- La firma publicada (`firmas/manifiesto.firma.json`) es `{ formato: 1, certificado, declaracion }`: los dos sobres.

Formatos comunes a todo el esquema:

- Un sobre es `{ tipo, contenido, firmas }`: el contenido en base64 y una firma por clave,
  `{ algoritmo, clave, firma }`. Lo firmado es la PAE de DSSE del tipo y el contenido (`src/comun/sobre-dsse.ts`),
  así que la firma de un certificado no vale como firma de un manifiesto ni de una respuesta MCP.
- Una clave pública es `{ algoritmo, id, publica }`: `publica` son sus bytes crudos en base64 («raw» en Ed25519,
  «raw-public» en ML-DSA) e `id` es la SHA-256 de esos bytes, en hexadecimal. El campo `clave` de cada firma es ese id.
  No hay otra forma de identificar una clave: `clavesPublicas` rechaza un id que no sea esa huella.
- Una clave con su privada es `{ algoritmo, publica, privada }`, con la privada en PKCS #8 y en base64: la misma forma
  en la raíz, en la clave diaria y en `FARO_FIRMA_MCP_CLAVES`.

## Qué cubre la firma y qué compara el dispositivo

La firma cubre todo lo que nombra el manifiesto: el software y los datos que la web distribuye. Quién compara cada
archivo con él, y cuándo:

| Qué | Quién lo compara con el manifiesto firmado | Cuándo |
| --- | --- | --- |
| El certificado, la declaración y el propio manifiesto | El Worker del motor (`web/scripts/motor-local/worker.js`) y «Faro verificable» | Cada vez que arranca el motor, antes de usar nada; al abrir la página |
| El motor (`motor/`) | El Worker del motor, todos sus archivos | Cada vez que arranca el motor, antes de ejecutarlo |
| El paquete de datos (`paquete/<versión>/`) | El Worker del motor | En cada lectura del paquete |
| El resto de la web (páginas, estilos, guiones, imágenes, tipografías) | «Faro verificable» (`web/scripts/verificable/comprobacion.js`), lo que el servidor sirve a ese dispositivo | Cuando la persona abre la página |
| Lo que el manifiesto marca `sin_copia` | El cotejo del artefacto antes de desplegar; un tercero con las públicas de la raíz | Antes de publicar; cuando se quiera |
| `service-worker.js` y `firmas/` | No están en el manifiesto. El service worker guarda el manifiesto y su firma por su huella (`FIRMAS`) | Al instalar cada versión |

Además, el service worker sigue guardando y sirviendo cada archivo de su copia solo si cuadra con la huella de su
`CATALOGO` ([construcción web](construccion-web.md)): esas huellas no van firmadas, pero son las de la misma
construcción que el manifiesto. El Worker del motor no compara por sí solo el resto de la web con el manifiesto
firmado: eso lo hace «Faro verificable» a petición.

Antes de desplegar, el cotejo del artefacto (`herramientas/cloudflare/artefacto.ts`) exige que el manifiesto nombre
toda la web del artefacto, archivo por archivo y con su huella, y que su firma valga con la raíz de las fuentes.

La fecha con que el dispositivo comprueba es la suya. Para que un reloj atrasado no rechace una web recién publicada,
la construcción fecha el comienzo de cada firma (`firmada`) 24 horas antes de construir, o en el comienzo del
certificado de la clave diaria si este tiene menos de un día: el dispositivo exige que la firma quede dentro del
certificado. A eso se suman los cinco minutos de tolerancia del dispositivo. Un dispositivo con más atraso, o que
abra la web el mismo día en que se estrena una clave diaria con el reloj atrasado, la rechaza con el motivo
`fuera-de-vigencia`, y el mensaje del rechazo nombra el comienzo de la firma y la hora del dispositivo. La página no
tiene un aviso propio para el reloj: el Worker del motor solo comunica a la página una lista cerrada de fallos
(`web/scripts/motor-local/worker.js`), y la persona ve el aviso general de que Faro no ha podido responder. Conviene
generar la clave diaria al menos un día antes de ponerla en uso.

## Generar las claves

`npm run firmas:generar` (`herramientas/firmas/generar-claves.ts`) crea un juego de claves en la carpeta que se le
indique. Crea la carpeta con permisos 700 y cada archivo con 600, escribe las privadas y las públicas en archivos
distintos y no sobrescribe nada: si alguno de los archivos ya existe, no escribe ninguno. Una carpeta que ya existe
solo se usa si es una carpeta propia sin permisos para el grupo ni para los demás. Por la salida solo van las
públicas, sus ids y los nombres de los archivos.

| Orden | Archivo privado | Archivo público |
| --- | --- | --- |
| `npm run firmas:generar -- raiz --destino <carpeta>` | `raiz.privada.json`: `{ formato, claves }` | `raiz.publica.json`: la lista que va en `CLAVES_RAIZ` |
| `npm run firmas:generar -- diaria --destino <carpeta> --raiz <raiz.privada.json> [--dias 365]` | `diaria.privada.json`: `{ formato, claves, certificado }`, el valor de `FARO_FIRMA_DIARIA` | `diaria.publica.json`: las públicas y el certificado |
| `npm run firmas:generar -- mcp --destino <carpeta>` | `mcp.privada.json`: el valor de `FARO_FIRMA_MCP_CLAVES` | `mcp.publica.json`: las públicas con su id |

Las claves las crea y las usa OpenSSL, el de Node 24, que trae los tres algoritmos; cada par se contrasta al crearlo
con noble (`web/terceros/noble`), la biblioteca del dispositivo. Antes de escribir, el certificado pasa por la cadena
del dispositivo y las claves MCP por el firmador del servidor.

La raíz se genera en un equipo sin conexión, con una copia del repositorio y sus dependencias, y su carpeta se guarda
en un soporte cifrado que no se conecta a la red: la privada va en un archivo sin contraseña propia. La clave diaria se
genera en ese mismo equipo, porque necesita la privada de la raíz; de él solo salen `raiz.publica.json` y la carpeta
de la clave diaria.

## Firma al construir

Mientras `CLAVES_RAIZ` está vacía, ni la construcción firma ni el dispositivo exige firma, y `FIRMAS` queda vacía en
el service worker.

Con las públicas de la raíz en `web/scripts/firmas/claves-raiz.js`, toda construcción de la web
(`npm run construir`, `npm run web:preparar`, la exportación del artefacto y lo que las use) firma el manifiesto
(`herramientas/firmas/firmar-manifiesto.ts`), cuando la web ya tiene todos sus bytes finales salvo el service worker:

1. Escribe el manifiesto de toda la web y lo lee con el lector del dispositivo: una ruta publicada que este no
   admitiría hace fallar la construcción.
2. Lee la clave diaria y su certificado de `FARO_FIRMA_DIARIA`. Si falta, falla y no hay web.
3. Comprueba el certificado contra la raíz de la web, su vigencia y las claves retiradas, como lo hará el dispositivo.
   Con un certificado caducado, de otra raíz o de una clave retirada, falla y no hay web.
4. Firma la declaración y escribe `firmas/manifiesto.firma.json` junto al manifiesto.
5. Comprueba el resultado con la cadena del dispositivo, ahora y como valdrá al acabar el margen mínimo de tres días:
   no se firma lo que caduca antes.
6. Escribe en `FIRMAS` del service worker el manifiesto y su firma, con sus huellas: el service worker los guarda al
   instalar, con el resto de lo comprobado, y solo los sirve de su copia.

El cotejo de la candidata (`herramientas/web/comprobar-artefactos.ts`) y el del artefacto del alojamiento
(`herramientas/cloudflare/artefacto.ts`) exigen entonces la firma y la vuelven a comprobar con la fecha del momento y
el mismo margen: un artefacto cuya firma ha caducado, o está a punto, después de construirse no se despliega. Sin
raíz, los dos siguen rechazando una firma que no es de esa construcción.

| Variable | Contenido | Quién la recibe |
| --- | --- | --- |
| `FARO_FIRMA_DIARIA` | El contenido de `diaria.privada.json`, en una línea (unos 29 KB) | Solo quien construye la web que se publica: en el ciclo, el motor para su orden `web:preparar` y la exportación del artefacto ([actualización remota](actualizacion-remota.md)); en una publicación a mano, la terminal de quien construye |
| `FARO_FIRMA_DIARIA_DIAS` | Opcional: los días que vale la firma de cada manifiesto, un entero de 4 en adelante | Los mismos; sin ella, la firma vale hasta que caduca el certificado |

Por omisión cada firma vale hasta que caduca el certificado de la clave diaria: prioriza que la web no quede
inservible. Una vigencia más corta acota cuánto tiempo sirve una web antigua y obliga a publicar antes de que venza.
Con menos de 4 días la construcción falla al leer la variable y lo dice: la firma tiene que seguir valiendo al acabar
el margen de tres días.

Una firma no se reutiliza: cada construcción firma la suya, y dos construcciones de las mismas fuentes dan firmas
distintas (ML-DSA no es determinista y la declaración lleva su hora). El nombre de la copia sin conexión lleva la
huella de la firma, así que cada web publicada instala una copia nueva de la web aunque su contenido no haya
cambiado. El paquete de datos tiene su propia copia y no se vuelve a bajar.

## Construir sin publicar: la raíz de prueba

Quien construye sin publicar no recibe la clave diaria: firma con una cadena de prueba efímera, raíz y clave diaria
(`herramientas/firmas/raiz-de-prueba.ts`). Con `FARO_RAIZ_DE_PRUEBA` en el entorno, la construcción pone esas públicas
en la copia de `claves-raiz.js` de la web que construye, lo avisa por la salida de errores y firma con la clave
diaria de prueba. El resto de la web es el mismo.

- `npm run verificar`, `npm test` y `npm run verificar:datos`: si las fuentes llevan raíz, todos sus pasos y pruebas
  construyen con una cadena de prueba. El ciclo lanza `verificar:datos` sin la clave diaria.
- `npm run servir`: la web local se construye igual, y se reconstruye cuando su firma caduca.
- Ninguno de ellos firma con la clave diaria de lo publicado aunque esté en su entorno: solo se respeta una cadena de
  prueba completa (`FARO_RAIZ_DE_PRUEBA` con su clave); una clave diaria sin raíz de prueba se sustituye por la de
  prueba en el entorno de la construcción.
- La calidad del repositorio construye con `node herramientas/firmas/raiz-de-prueba.ts npm run construir`, que ejecuta
  la orden tal cual mientras las fuentes no lleven raíz.
- A mano: `npm run firmas:prueba -- [--siempre] <orden>` ejecuta una orden con la cadena de prueba en su entorno;
  `--siempre`, aunque las fuentes no lleven raíz.

Una web con raíz de prueba no se puede publicar con las herramientas de Faro: el ciclo no deja pasar
`FARO_RAIZ_DE_PRUEBA` a su construcción, y la orden que admite un artefacto para desplegarlo
(`node herramientas/cloudflare/artefacto.ts comprobar`) solo acepta la raíz de las fuentes. El traslado local de una
salida recién construida (`dist/`) comprueba su identidad y sus bytes, sin juzgar de quién es la firma.

## Aviso de caducidad

Cuando caduca el certificado de la clave diaria, o la firma de la web publicada, todos los dispositivos rechazan la
web, también la copia sin conexión: el motor no arranca y la persona ve el aviso general de que Faro no ha podido
responder. Hay cuatro avisos antes de llegar ahí:

| Días que quedan | Qué pasa | Dónde se ve |
| --- | --- | --- |
| Menos de 60 | La construcción lo avisa, y el supervisor del ciclo lo anota | La salida de errores de la construcción y el diario del ciclo (`firma-diaria`, estado `preaviso`, con sus días) |
| 30 o menos | Aviso | El diario del ciclo (`firma-diaria`, estado `aviso`, con sus días), una anotación de aviso en la ejecución del ciclo y el panel de administración |
| 7 o menos | Alarma | Lo mismo, con estado `alarma` y anotación de error |
| Menos de 3 | La construcción se niega a firmar y el ciclo falla | El aviso de fallo del ciclo, que abre su incidencia |

El supervisor del ciclo (`plataforma_datos/orquestacion/vigencia_de_la_firma.py`) mide el certificado de la clave que
recibe y lo cuenta con un estado de lista cerrada: `vigente`, `preaviso`, `aviso`, `alarma`, `caducada` o `ilegible`.
Los días van al diario privado; a la salida pública del supervisor, solo el estado. El supervisor mide el certificado,
no la declaración de la web ya publicada; esa la mide el panel de administración, que lo calcula por su cuenta con la
firma de la web publicada y avisa aunque el ciclo no se ejecute.

Si la web de la revisión lleva la raíz y el ciclo no ha recibido `FARO_FIRMA_DIARIA`, el supervisor se detiene al
empezar, antes de restaurar la base y de descargar ninguna fuente, y lo dice por la salida de errores.

## Activación

El orden importa, porque en cuanto la web lleva raíz ninguna construcción que se publique sale sin firma:

1. Generar la raíz y la clave diaria sin conexión, y las claves MCP si se van a firmar las respuestas.
2. Crear el secreto `FARO_FIRMA_DIARIA` del repositorio con el contenido de `diaria.privada.json`. Lo reciben solo los
   dos pasos del trabajo `candidato` que construyen. `FARO_FIRMA_DIARIA_DIAS` es una variable del repositorio y es
   opcional.
3. Poner las dos públicas de `raiz.publica.json` en `CLAVES_RAIZ`, conservando la forma de su declaración
   (`export const CLAVES_RAIZ = [ … ];`), y pasar `npm run verificar`, que construye con una cadena de prueba.
4. Ensayar en navegador la web firmada antes de publicarla (`npm run probar:firmas`): instalación limpia, uso sin
   conexión, actualización desde la web sin raíz y rechazo de una web mal firmada.
5. Publicar por el ciclo. Cada dispositivo recibe la raíz, el Worker que exige la firma, el manifiesto y su firma en la
   misma copia, que se instala entera o no se instala: si falta la firma o no cuadra con su huella, sigue la copia
   anterior.
6. Comprobar lo publicado: «Faro verificable» dice que la firma está comprobada con las claves raíz y que los archivos
   coinciden, y el panel de administración muestra los días que le quedan a la firma.

Una pestaña abierta con la versión anterior sigue con su Worker, que no exige firma, hasta que se recarga. Para
desactivar las firmas basta publicar una web con `CLAVES_RAIZ` vacía: el ancla viaja con la web.

## Vuelta atrás

Al recuperar un artefacto conservado, el cotejo (`plataforma_datos/orquestacion/almacen_artefactos.py`) comprueba su
firma con la raíz del código desde el que se recupera, la de `web/scripts/firmas/claves-raiz.js` de ese checkout, no
con la raíz con que se construyó el artefacto. Por eso no se puede volver atrás recuperando un artefacto anterior a
un cambio de la raíz, ni uno construido sin firma cuando el código ya la lleva, o al revés: el cotejo lo rechaza.
Volver atrás exige un ciclo completo nuevo desde la revisión a la que se vuelve, que construye y firma su propio
artefacto con la raíz de esa revisión. Lo mismo vale para un artefacto cuya firma ha caducado o le queda menos que el
margen.

## Rotación anual de la clave diaria

El certificado de la clave diaria vale 365 días por omisión. Se renueva cuando salta el primer aviso, sin esperar a
la alarma:

1. Llevar al equipo sin conexión una copia del repositorio y sus dependencias, y conectar el soporte cifrado de la
   raíz.
2. Generar allí una clave diaria nueva, en una carpeta nueva:
   `npm run firmas:generar -- diaria --destino <carpeta nueva> --raiz <soporte>/raiz.privada.json`.
3. Desconectar y guardar el soporte de la raíz. Del equipo solo sale la carpeta de la clave diaria nueva.
4. Sustituir el secreto `FARO_FIRMA_DIARIA` por el contenido del `diaria.privada.json` nuevo y dejar que el ciclo
   publique. No hay que tocar el código: la clave nueva llega a cada dispositivo dentro del certificado de la firma.
5. Comprobar en el panel de administración y en «Faro verificable» que la web publicada ya lleva la firma nueva.
6. Destruir la carpeta de la clave anterior. Deja de valer sola al caducar su certificado; si se quiere que deje de
   valer antes, se retira.

Los dispositivos que no se conecten entre la última publicación y la caducidad de su firma dejan de poder usar el
motor hasta que se actualicen.

## Retirada de una clave diaria

Si una clave diaria se pierde o se ve comprometida antes de caducar:

1. Generar y poner en uso una clave diaria nueva, como en la rotación.
2. Añadir los dos ids de la clave retirada (`diaria.publica.json`) a `CLAVES_DIARIAS_RETIRADAS` en
   `web/scripts/firmas/claves-raiz.js`.
3. Publicar. La web nueva deja de aceptar la clave retirada; una que siga abierta con la versión anterior la acepta
   hasta que se actualice. La construcción se niega a firmar con una clave retirada.

## Pérdida o compromiso de una clave

| Clave | Si se pierde | Si se ve comprometida |
| --- | --- | --- |
| Diaria | Generar otra con la raíz y sustituir el secreto. Lo ya publicado sigue valiendo hasta que caduque su firma. | Retirarla (apartado anterior) y publicar. |
| Raíz | Lo publicado y la clave diaria vigente siguen valiendo hasta que caduque su certificado. Antes de esa fecha hay que generar una raíz nueva, una clave diaria nueva y publicar una web con las públicas nuevas en `CLAVES_RAIZ`. | Lo mismo, de inmediato: la web nueva solo confía en la raíz nueva. Una web anterior sigue confiando en la antigua hasta que se actualiza. |
| MCP | Generar otras, sustituir `FARO_FIRMA_MCP_CLAVES` y distribuir las públicas nuevas. | Lo mismo; quien comprueba deja de aceptar las públicas anteriores. |

Cambiar la raíz es publicar una versión de la web: el ancla de confianza va en su código y el dispositivo la recibe
por el mismo canal que el resto. Las firmas no protegen frente a quien pueda publicar una web completa con otra raíz;
protegen lo que la web distribuye frente a un cambio que no pase por la construcción, y permiten a un tercero
comprobar una publicación con las públicas de la raíz obtenidas aparte.

## Las claves MCP

Las claves del servidor MCP son un juego aparte, sin certificado de la raíz. Viven en el secreto de un servidor en
línea, y el certificado de una clave diaria no distingue usos: una clave certificada por la raíz podría firmar un
manifiesto. Por eso quien comprueba una respuesta MCP lo hace con las públicas de `mcp.publica.json`, que se
distribuyen aparte, y la clave diaria no sale nunca de quien construye la web.

## Pruebas

- `pruebas/web-firmas/generador-de-claves.test.ts`, `pruebas/web-firmas/firma-al-construir.test.ts` y
  `pruebas/web-firmas/raiz-de-prueba.test.ts` usan solo claves efímeras: generan una raíz y una clave diaria, ponen las
  públicas de esa raíz en una copia de `claves-raiz.js`, firman como la construcción y dejan decidir al código real
  del dispositivo, incluido el Worker del motor.
- `pruebas/web-motor/manifiesto-de-toda-la-web.test.ts` y `pruebas/web-diagnostico/verificable-toda-la-web.test.ts`
  fijan qué nombra el manifiesto y qué compara «Faro verificable».
- `pruebas/navegadores/firmas-en-el-navegador.mjs` (`npm run probar:firmas`) lo ensaya en navegadores reales con una
  raíz de prueba.
- Las pruebas que necesitan un artefacto que el cotejo del despliegue admita lo firman con una cadena de prueba y
  ejecutan ese cotejo con la raíz de la cadena en el lugar de la de las fuentes, solo dentro de su proceso
  (`pruebas/ayudas/fuentes-con-raiz-de-prueba.ts`; desde Python,
  `plataforma_datos/orquestacion/pruebas/firmas_de_prueba.py`). El producto no cambia: la orden `comprobar` sigue sin
  aceptar una raíz de prueba, y `pruebas/cloudflare/cloudflare-artefacto.test.ts` lo fija.
