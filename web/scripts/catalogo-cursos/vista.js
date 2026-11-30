/** Una carga validada y una vista que aplica los límites publicados con el reloj, también sin conexión. */
import {
  CAMPOS_FILTRO,
  consultarListado,
  esperaHastaCierre,
  RelojAtrasado,
  TEMAS_CURSOS,
} from '../../recursos/catalogo-cursos/lector.js';
import { conectarDesplegables } from '../desplegable-con-recuento.js';
import { PaginaIncompleta } from '../dom.js';
import { alCambiarIdioma, escribir } from '../idioma.js';
import { idiomaActual, texto, traducible } from '../textos.js';
import { diaDeCurso } from './fechas-de-curso.js';
import { actualizarCuentas, leerFiltros, montarDesplegable, seleccionar } from './filtros.js';
import { POR_PAGINA, pintarPaginas } from './paginacion.js';
import { leerParametros, urlConFiltros } from './parametros.js';
import { pintarOfertas } from './pintar.js';

/** @import { ListadoCursos } from '../../recursos/catalogo-cursos/lector.js' */
/** @import { Desplegable } from '../desplegable-con-recuento.js' */
/** @param {HTMLElement} raiz @param {string} selector */
function parte(raiz, selector) {
  const nodo = raiz.querySelector(selector);
  if (!(nodo instanceof HTMLElement)) {
    throw new PaginaIncompleta(`Falta una pieza de Cursos: ${selector}`);
  }
  return nodo;
}
/** @param {HTMLElement} raiz */
function piezas(raiz) {
  const busqueda = parte(raiz, '[data-consulta]');
  if (!(busqueda instanceof HTMLInputElement)) {
    throw new PaginaIncompleta('Falta la búsqueda de Cursos');
  }
  return {
    busqueda,
    formulario: parte(raiz, '[data-filtros]'),
    grupos: parte(raiz, '[data-grupos]'),
    orden: parte(raiz, '[data-orden]'),
    lista: parte(raiz, '[data-lista]'),
    cuenta: parte(raiz, '[data-cuenta]'),
    recuento: parte(raiz, '[data-recuento]'),
    actualizado: parte(raiz, '[data-actualizado]'),
    fecha: parte(raiz, '[data-fecha]'),
    vacio: parte(raiz, '[data-vacio]'),
    paginas: parte(raiz, '[data-paginas]'),
    listaDePaginas: parte(raiz, '[data-paginas-lista]'),
    quitar: parte(raiz, '[data-quitar]'),
    quitarVacio: parte(raiz, '[data-quitar-vacio]'),
    limpiar: parte(raiz, '[data-limpiar]'),
  };
}
/** Fecha del archivo validado; no es un indicador de salud ni depende de cuántas ofertas conserva.
 * @param {ReturnType<typeof piezas>} ui @param {ListadoCursos} catalogo */
function actualizarFecha(ui, catalogo) {
  const actualizado = diaDeCurso(catalogo.corte_proyeccion_utc, idiomaActual());
  ui.actualizado.hidden = false;
  escribir(ui.fecha, traducible('catalogo.actualizado', { fecha: actualizado }));
}
/** @param {HTMLElement} raiz @param {ListadoCursos} catalogo */
export function iniciarVista(raiz, catalogo) {
  const ui = piezas(raiz);
  const inicial = leerParametros(new URL(location.href));
  const controles = CAMPOS_FILTRO.map((campo) => montarDesplegable(ui.grupos, campo));
  controles.push(montarDesplegable(ui.orden, 'orden'));
  seleccionar(controles, inicial);
  ui.busqueda.value = inicial.texto;
  /** @type {EstadoVista} */
  const estado = { pagina: 0, paginas: 1, pendiente: undefined, ir: () => undefined };
  const actualizar = crearActualizacion(ui, catalogo, controles, estado);
  function cambiar() {
    estado.pagina = 0;
    actualizar();
  }
  // Otra página: la vista no salta (se corrige lo justo para que el panel quede donde estaba) y el foco va al número
  // de la página nueva, como en la Biblioteca.
  estado.ir = (pagina) => {
    if (pagina === estado.pagina || pagina < 0 || pagina >= estado.paginas) {
      return;
    }
    const antes = ui.paginas.getBoundingClientRect().top;
    estado.pagina = pagina;
    actualizar();
    const despues = ui.paginas.getBoundingClientRect().top;
    if (despues !== antes) {
      window.scrollBy({ top: despues - antes, behavior: 'instant' });
    }
    const actual = ui.listaDePaginas.querySelector('[aria-current="page"]');
    if (actual instanceof HTMLElement) {
      actual.focus();
    }
  };
  conectar(ui, controles, cambiar);
  ui.formulario.hidden = false;
  ui.orden.hidden = false;
  conectarReloj(actualizar, () => clearTimeout(estado.pendiente));
  alCambiarIdioma(actualizar);
  actualizar();
}
/**
 * La página que se ve (desde 0), cuántas hay, la espera del reloj y el paso a otra página.
 * @typedef {{ pagina: number, paginas: number, pendiente: ReturnType<typeof setTimeout> | undefined,
 *   ir: (pagina: number) => void }} EstadoVista
 */
/** @param {ReturnType<typeof piezas>} ui @param {ListadoCursos} catalogo
 * @param {Desplegable[]} controles @param {EstadoVista} estado */
function crearActualizacion(ui, catalogo, controles, estado) {
  function actualizar() {
    clearTimeout(estado.pendiente);
    try {
      const filtros = leerFiltros(controles, ui.busqueda.value);
      const contexto = {
        idioma: idiomaActual(),
        nombresTemas: new Map(TEMAS_CURSOS.map((tema) => [tema, texto(`catalogo.tema.${tema}`)])),
      };
      const ahora = Date.now();
      const consulta = consultarListado(catalogo, filtros, ahora, contexto);
      estado.paginas = Math.max(1, Math.ceil(consulta.ofertas.length / POR_PAGINA));
      estado.pagina = Math.min(estado.pagina, estado.paginas - 1);
      const desde = estado.pagina * POR_PAGINA;
      pintarOfertas(ui.lista, consulta.ofertas.slice(desde, desde + POR_PAGINA), filtros.texto);
      actualizarCuentas(controles, consulta);
      actualizarFecha(ui, catalogo);
      const filtrando = Boolean(filtros.texto || CAMPOS_FILTRO.some((campo) => filtros[campo]));
      escribir(
        ui.recuento,
        traducible(filtrando ? 'catalogo.recuento' : claveTotal(consulta.total), {
          vistas: consulta.ofertas.length,
          total: consulta.total,
        }),
      );
      escribir(
        ui.cuenta,
        traducible(claveEstado(consulta.total, consulta.ofertas.length), { n: consulta.ofertas.length }),
      );
      ui.cuenta.className = consulta.total ? 'lecturas-cuenta' : '';
      ui.vacio.hidden = consulta.total === 0 || consulta.ofertas.length !== 0;
      ui.quitar.hidden = !filtrando;
      ui.limpiar.hidden = !filtros.texto;
      pintarPaginas({ panel: ui.paginas, lista: ui.listaDePaginas }, estado);
      history.replaceState(null, '', urlConFiltros(new URL(location.href), filtros));
      const espera = esperaHastaCierre(catalogo.ofertas, ahora);
      estado.pendiente = espera === null ? undefined : setTimeout(actualizar, espera);
    } catch (error) {
      fallar(ui, error);
    }
  }
  return actualizar;
}
/** Con el reloj atrasado, la explicación del recorrido (la misma que en el informe y en la formación): qué corregir.
 * @param {unknown} error */
function explicarFallo(error) {
  return traducible(error instanceof RelojAtrasado ? 'recorrido.error.reloj-atrasado' : 'catalogo.error');
}
/** @param {ReturnType<typeof piezas>} ui @param {unknown} error */
function fallar(ui, error) {
  ui.lista.replaceChildren();
  ui.actualizado.hidden = true;
  ui.paginas.hidden = true;
  ui.vacio.hidden = true;
  ui.cuenta.className = '';
  escribir(ui.recuento, traducible('catalogo.titulo'));
  escribir(ui.cuenta, explicarFallo(error));
  console.error('No se puede presentar Cursos con el reloj y la entrega actuales', error);
}
/** @param {ReturnType<typeof piezas>} ui @param {Desplegable[]} controles @param {()=>void} cambiar */
function conectar(ui, controles, cambiar) {
  const control = { desplegables: controles, conFlechas: false };
  const raiz = ui.formulario.closest('main');
  if (!(raiz instanceof HTMLElement)) {
    throw new PaginaIncompleta('Falta el contenedor de Cursos');
  }
  conectarDesplegables(control, raiz, cambiar);
  ui.formulario.addEventListener('submit', (evento) => evento.preventDefault());
  ui.busqueda.addEventListener('input', cambiar);
  ui.limpiar.addEventListener('click', () => {
    ui.busqueda.value = '';
    cambiar();
    ui.busqueda.focus();
  });
  const quitar = () => {
    seleccionar(controles, { texto: '', idioma: '', modalidad: '', nivel: '', tema: '', orden: 'proximos' });
    ui.busqueda.value = '';
    cambiar();
    ui.busqueda.focus();
  };
  ui.quitar.addEventListener('click', quitar);
  ui.quitarVacio.addEventListener('click', quitar);
}
/** @param {()=>void} actualizar @param {()=>void} detener */
function conectarReloj(actualizar, detener) {
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      actualizar();
    }
  });
  window.addEventListener('pageshow', (evento) => {
    if (evento.persisted !== false) {
      actualizar();
    }
  });
  window.addEventListener('pagehide', detener);
  window.addEventListener('popstate', () => location.reload());
}

/** @param {number} total */
function claveTotal(total) {
  return total === 1 ? 'catalogo.uno' : 'catalogo.total';
}
/** @param {number} total @param {number} vistas */
function claveEstado(total, vistas) {
  if (total === 0) {
    return 'catalogo.sin-ofertas';
  }
  return vistas === 1 ? 'catalogo.estado-uno' : 'catalogo.estado';
}
