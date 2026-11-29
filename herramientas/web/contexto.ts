import type { ResumenDelGrafo } from './empaquetado.ts';

/** Entradas explícitas de una construcción web, estables durante su preparación y comprobación. */
export interface ContextoWeb {
  readonly web: string;
  readonly paquete: string;
  /**
   * Los bytes del motor que se publica, por rutas motor/…: en una construcción, los del empaquetado (empaquetado.ts),
   * nunca leídos de la salida que se comprueba.
   */
  readonly motor: ReadonlyMap<string, Uint8Array>;
  /**
   * Los bytes de cada archivo del paquete del navegador (empaquetado.ts), por su ruta desde web/: las entradas y los
   * trozos de las páginas, los diccionarios, el Worker del motor y el motor. Solo en una construcción.
   */
  readonly paqueteNavegador?: ReadonlyMap<string, Uint8Array>;
  /** El resumen del grafo emitido: por página, su entrada, sus trozos y sus bytes. Solo en una construcción. */
  readonly grafoEmitido?: ResumenDelGrafo;
  /**
   * Lo que la web lleva en firmas/ para la lista FIRMAS del service worker, cada ruta con su SHA-256: el manifiesto y,
   * la última, su firma (herramientas/firmas/firmar-manifiesto.ts). Vacía o ausente si la web no lleva raíz de firmas.
   */
  readonly firmas?: readonly (readonly [ruta: string, sha256: string])[];
  /**
   * La raíz de firmas que lleva esta web construida cuando no es la de las fuentes: una raíz de prueba
   * (herramientas/firmas/raiz-de-prueba.ts). Con ella se coteja su firma; ausente, con la raíz de las fuentes.
   */
  readonly raices?: readonly Readonly<{ algoritmo: string; id: string; publica: string }>[];
}
