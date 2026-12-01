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
