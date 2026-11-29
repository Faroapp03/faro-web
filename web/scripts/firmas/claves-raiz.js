// Las claves públicas de la raíz de las firmas del manifiesto: van en
// el código de la web, así que solo cambian con una versión nueva de Faro. La raíz firma una vez al año la clave
// diaria, y la clave diaria firma cada manifiesto; el dispositivo no usa nada que no llegue hasta aquí.
// Mientras la lista esté vacía, ni la construcción firma ni el dispositivo exige firma (motor-local/worker.js): el
// motor y el paquete se usan comprobados solo contra sus huellas sin firmar (las del service worker y la del manifiesto
// del paquete). En cuanto lleva claves, el Worker no usa nada que no llegue firmado hasta ellas. Se rellena con las
// públicas de la raíz real, creada sin conexión. Se conserva la forma escrita de la declaración para los generadores
// (`export const CLAVES_RAIZ = [ … ];`): por eso la lista se declara así y se congela
// en la sentencia siguiente, con cada clave, y no dentro de la declaración.

/** @type {{ algoritmo: string, id: string, publica: string }[]} */
export const CLAVES_RAIZ = [
  {
    algoritmo: 'ed25519',
    id: 'd7688833220979c390b490a901085667e41ac2f58d1174b777cb4549ab10b97b',
    publica: 'KAxaHdNeBaA6CLLo/5o4k1WhahwPN3uXNIvWCsVCMQI=',
  },
  {
    algoritmo: 'slh-dsa-shake-192s',
    id: '5558413efa7be74c84eb0a1178f71fd0320e919d1f098d54e25c650cf04d36b8',
    publica: 'RVEMi0wCO5bnTRdO53O3ViOb69PToIRqubpw1ul6bRrOQ2KIpEnitt5pnuKj8NUZ',
  },
];
// Las anclas de confianza no se pueden cambiar en ejecución: ni la lista ni cada clave.
Object.freeze(CLAVES_RAIZ);
for (const clave of CLAVES_RAIZ) {
  Object.freeze(clave);
}

/**
 * Los ids de claves diarias retiradas antes de que caduque su certificado (una clave perdida o robada): la web deja de
 * aceptarlas desde la versión que las añade aquí; la que siga abierta con una versión anterior las acepta hasta que se
 * actualice. Para retirarla, incluir aquí su id y publicar la nueva versión.
 * @type {readonly string[]}
 */
export const CLAVES_DIARIAS_RETIRADAS = Object.freeze([]);
