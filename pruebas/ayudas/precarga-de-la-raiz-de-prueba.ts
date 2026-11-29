// Precarga de un proceso hijo de una prueba (node --import=…): sustituye la raíz de las fuentes por la de prueba que
// trae FARO_RAIZ_DE_PRUEBA, antes de que la orden del producto cargue nada (pruebas/ayudas/fuentes-con-raiz-de-prueba.ts).
// Solo la usan las pruebas, que la nombran al lanzar el hijo; ninguna orden del producto la carga.
import { type Raices, sustituirLaRaizDeLasFuentes } from './fuentes-con-raiz-de-prueba.ts';

const texto = process.env.FARO_RAIZ_DE_PRUEBA;
if (!texto?.trim()) {
  throw new Error('La precarga de la raíz de prueba necesita FARO_RAIZ_DE_PRUEBA');
}
sustituirLaRaizDeLasFuentes(JSON.parse(texto) as Raices);
