// Sonda ejecutada dentro de la imagen fijada: no descarga, instala ni abre conexiones exteriores.
import { readFileSync } from 'node:fs';
import { chromium, firefox, webkit } from 'playwright-core';

const version = JSON.parse(readFileSync('node_modules/playwright-core/package.json', 'utf8')).version;
if (version !== '1.64.0') {
  throw new Error('La versión instalada no corresponde a la imagen fijada');
}
for (const motor of [chromium, firefox, webkit]) {
  const navegador = await motor.launch({ headless: true });
  await navegador.close();
}
