// Firma el manifiesto de un artefacto de fixture con la cadena de prueba de su entorno, para las pruebas que no
// corren en Node (plataforma_datos/orquestacion/pruebas/firmas_de_prueba.py). El manifiesto llega por la entrada y la
// firma publicada (firmas/manifiesto.firma.json) sale por la salida. Solo firma con una cadena de prueba completa:
// sin FARO_RAIZ_DE_PRUEBA no firma, aunque el entorno traiga una clave diaria.
// Uso: node pruebas/ayudas/firmar-fixture.ts <versión del paquete> < manifiesto.json
import { readFileSync } from 'node:fs';
import { firmarManifiesto } from '../../herramientas/firmas/firmar-manifiesto.ts';
import { raizDeLaConstruccion } from '../../herramientas/firmas/raiz-de-prueba.ts';

const raiz = raizDeLaConstruccion();
const paquete = process.argv[2];
if (!raiz.dePrueba || !paquete) {
  throw new Error('Hace falta una cadena de prueba en el entorno y la versión del paquete como argumento');
}
const firma = firmarManifiesto(readFileSync(0), paquete, { raices: raiz.raices });
if (firma === null) {
  throw new Error('La cadena de prueba no lleva raíz');
}
process.stdout.write(firma);
