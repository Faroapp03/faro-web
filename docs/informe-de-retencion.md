# Informe local de retención

Conservar en un directorio privado los controles archivados y sus huellas esperadas.
El informe coteja el índice, el recibo exacto, el acta de los dos servicios y el manifiesto
de cada entrega. También valida la referencia de la base, el inventario del lote y
los inventarios de retorno que enlaza el control de composición.

El plan JSON tiene `version: 1` y un `corteUtc` con sufijo `Z`. Cada ficha de archivo
tiene exactamente `ruta` y `sha256`. Las rutas se resuelven desde el plan, o se dan
absolutas, y deniegan enlaces simbólicos. Los manifiestos de generación se llaman
`manifiesto.json`.

| Campo | Pruebas que lo componen |
|---|---|
| `vigente`, `anterior` | Fichas `indice`, `recibo`, `acta` y `manifiesto` de cada entrega servida. |
| `base` | Fichas `referencia` y `manifiesto` de la base operativa. |
| `lote` | Fichas `acta` de recuperación del lote e `inventario` del lote archivado. |
| `retorno` | Fichas `control` y `tabla`, y ruta `inventarios`, con archivos `<sha256>.json`. |
| `otrasValidadas`, opcional | Fichas de manifiesto de validaciones citadas en la referencia o el índice de la entrega vigente. |

```sh
umask 077
.venv/bin/python -B -m plataforma_datos.orquestacion.informe_retencion /ruta/privada/plan.json
```

El resultado distingue rutas y huellas que aparecen en los archivos suministrados.
Una validación citada sin su manifiesto queda registrada como pendiente. El lote
queda ligado por identidad y base a su acta local; el SHA que figura en el plan
acredita esa copia. El informe conserva como raíces los inventarios de retorno
suministrados aunque haya caducado su ventana de reutilización.

El corte agrupa observaciones locales obtenidas en momentos distintos. Solo cubre
las entregas, el lote y el checkpoint que figuran en el plan. El cálculo de bytes
es lógico y no acredita tamaño físico, candidatos a borrado ni disponibilidad de todos
los cuerpos citados. El comando usa el disco local en modo de lectura y escribe el
informe en la salida estándar.

## Cortes parciales

Después de una publicación la base puede cambiar antes de que exista un lote o
un control de composición para ella. Para informar lo acreditado, el plan puede
indicar explícitamente `"parcial": true` y omitir `lote` o `retorno`, o indicar
`null`. Cada uno se muestra como `no-acreditado`: no se afirma que falte en el
almacén. Si se aporta una ficha, el archivo debe existir y todas sus huellas,
tamaños y controles deben coincidir; una prueba dañada sigue rechazándose.

Un lote o retorno aportado que esté sellado sobre otra base se valida y señala
como `archivado`. Sus inventarios se incluyen conservadoramente como
`loteArchivado` o `retornoArchivado`, pero esa clasificación no afirma que el
recuperador pueda usarlos sobre la base operativa actual. Los retornos aceptan
los controles nativos v1 y v2; el resultado v2 incluye su `revisionReserva`.
La vigencia indicada es temporal y no corrige una incompatibilidad de base.

El resultado parcial añade `cobertura: "parcial"` y `objetosBorrables: null`.
El marcado lógico es solo el de las raíces suministradas, puede omitir otras y
no permite deducir espacio recuperable. La ausencia de `parcial` mantiene la
exigencia de todas las fichas y la compatibilidad con la base actual.

## Evidencias en las generaciones operativas

Al crear una generación, el exportador verifica el catálogo admitido y conserva los
cuerpos citados por su procedencia y sus índices, junto con cada trozo necesario para
reconstruirlos. Un resto sin referencia bajo `evidencias/` permanece en origen y
queda fuera de la generación nueva. La restauración verifica todos los bytes del
manifiesto sellado, incluidos los sobrantes que pudiera contener una generación antigua.
El histórico de procedencia declarado por una fuente sigue siendo una referencia.

## Informe físico y ensayo de poda

El operador privado prepara una observación con el listado paginado de `blobs/`, las aristas físicas que
resolvieron los lectores, las entregas cotejadas y las lecturas íntegras de los punteros diarios y de
composición. Guarda también el SHA-256 de las lecturas originales y los cortes de la referencia de
mantenimiento. Este formato se refiere únicamente a los cuerpos direccionados por SHA-256. Los descriptores
y controles, necesarios para interpretar la traza histórica, siguen un contrato distinto.

```sh
python -m plataforma_datos.orquestacion.operar_poda observacion-1.json
python -m plataforma_datos.orquestacion.operar_poda observacion-1.json observacion-2.json
```

El primer comando escribe el conjunto alcanzable y su complemento. El segundo entrega el manifiesto con
la intersección exacta de dos observaciones independientes de la misma política y el mismo almacén. Exige
huellas de lecturas originales distintas e intervalos ordenados y completos. Sin cobertura de todos
los escritores y consumidores, produce una comparación parcial que carece de manifiesto autorizable. Cada comando trabaja sobre los archivos locales, sin conectarse a R2.

La observación incluye `version` (1), `almacen` y `politica` (SHA-256 de la identidad del almacén y
de la política aplicada), `lectura` (UUID de la captura), `sha256LecturasOriginales`, los instantes
`desde` y `hasta` en UTC con sufijo Z, y `referenciaInicial` y `referenciaFinal` con `reserva` y
`sha256`. El mapa `fisicos` asocia cada SHA-256 a sus bytes. El mapa `raices` hace lo mismo por clave
nativa. En `controles` van los cuerpos de los selectores de reanudación. Los indicadores
`coberturaCompleta` y `escritoresCubiertos` solo se acreditan desde el colector y la autoridad.
Una exportación de archivos por sí sola puede servir para el informe.

El documento `producto` aporta los índices de `vigente` y `anterior`, la ficha de `baseOperativa`,
`catalogoPorGeneracion` y las raíces fijadas en `pinesDeTrabajos`. El operador deriva sus consumidores
de estos datos. Protege ambas publicaciones, la base operativa, los cuerpos de traza y los puntos que
puede retomar el recuperador para cualquiera de las bases conservadas. Al aparecer un control v2 se
aplica la misma precedencia y caducidad que en producción. Los índices antiguos de transporte alcanzan
sus miembros únicamente mientras una raíz activa los necesite. Cualquier familia de consumo nueva
requiere incorporar su lector al inventario.

La aplicación física requiere un adaptador de autoridad compartido por **todos** los escritores y
lectores con trabajo abierto, desde antes de preparar o reutilizar datos hasta cerrar sus referencias.
El titular de la barrera debe poder impedir un efecto tardío de un titular anterior. La biblioteca
`tramitar` coteja el SHA-256 autorizado por el operador y vuelve a leer los consumidores e inventario
bajo esa exclusión. Al retirar cada objeto guarda primero la intención, exige la identidad y el tamaño al adaptador y avanza
un cursor duradero. Si se pierde la respuesta, el siguiente intento consulta el cursor y las existencias
antes de seguir. Un cambio ajeno al trabajo ya confirmado invalida la aprobación.

La suite ensaya el protocolo en un almacén local con una barrera de sistema operativo compartida,
un cursor persistente y escrituras individuales. El transporte R2 actual carece de esa barrera común.
El comando de arriba entrega informes y manifiestos y carece de una opción de retirada en producción.
