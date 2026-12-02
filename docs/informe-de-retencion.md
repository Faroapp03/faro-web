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
