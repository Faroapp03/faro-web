/**
 * Perfiles cerrados de la configuración de cada Worker que publica la activación. Una configuración con un campo de
 * otro perfil se rechaza antes de invocar Wrangler: así el Worker de Cursos nunca recibe la web, los almacenes ni los
 * enlaces del principal, y el principal nunca se sube sin ellos.
 */
import { leerCronDiario } from '../../src/administracion/configuracion-programada.ts';
import { banderasDeCursos, banderasDelPrincipal } from './compatibilidad.ts';
import { cerrado, ErrorVersionesCloudflare, exigir, objeto, texto } from './contrato-versiones.ts';
import { cursosDelPrincipal } from './pareja-de-workers.ts';
import { comprobarMigraciones, type PerfilEntorno, perfilRuntimeDeInstalacion } from './preparar-despliegue.ts';

export type ServicioCloudflare = 'principal' | 'cursos';
export const SERVICIOS_CLOUDFLARE: readonly ServicioCloudflare[] = ['principal', 'cursos'];
const CAMPOS_PRINCIPAL = new Set([
  '$schema',
  'name',
  'account_id',
  'main',
  'base_dir',
  'compatibility_date',
  'compatibility_flags',
  'workers_dev',
  'preview_urls',
  'version_metadata',
  'assets',
  'rules',
  'durable_objects',
  'migrations',
  'vars',
  'secrets',
  'kv_namespaces',
  'd1_databases',
  'r2_buckets',
  'services',
  'queues',
  'send_email',
  'analytics_engine_datasets',
  'ai',
  'browser',
  'images',
  'vectorize',
  'hyperdrive',
  'limits',
  'placement',
  'observability',
  'logpush',
  'tail_consumers',
  'streaming_tail_consumers',
  'routes',
  'route',
  'triggers',
]);
// Cursos solo calcula con el paquete que lleva dentro y responde al principal por el binding: sin web, sin almacenes,
// sin rutas públicas, sin variables ni tareas programadas. Tampoco `limits`, que la publicación a mano no admite: la
// activación nunca deja un Worker que esa publicación no pueda reproducir.
const CAMPOS_CURSOS = new Set([
  '$schema',
  'name',
  'account_id',
  'main',
  'base_dir',
  'compatibility_date',
  'compatibility_flags',
  'workers_dev',
  'preview_urls',
  'rules',
  'assets',
  'durable_objects',
  'migrations',
  'version_metadata',
  'placement',
  'observability',
]);
function comprobarAssets(valor: unknown): void {
  exigir(
    cerrado(valor, 'directory,binding,run_worker_first,html_handling,not_found_handling'),
    'configuracion-incompatible',
  );
  exigir(typeof valor.directory === 'string' && valor.binding === 'ASSETS', 'configuracion-incompatible');
  exigir(
    valor.run_worker_first === true && valor.html_handling === 'none' && valor.not_found_handling === 'none',
    'configuracion-incompatible',
  );
}
function comprobarDurables(valor: unknown, servicio: ServicioCloudflare, compacto: boolean): void {
  exigir(cerrado(valor, 'bindings') && Array.isArray(valor.bindings), 'configuracion-incompatible');
  const esperados = new Map<string, string>();
  if (servicio === 'principal') {
    esperados.set('REGISTRO_SOCIOS', 'AccesoPublicoDurable');
    if (compacto) {
      esperados.set('CALCULO_CONSULTAS', 'ConsultasDurable');
    }
  } else {
    esperados.set('CALCULO_CURSOS', 'CursosDurable');
  }
  exigir(valor.bindings.length === esperados.size, 'configuracion-incompatible');
  for (const binding of valor.bindings) {
    exigir(cerrado(binding, 'name,class_name') && typeof binding.name === 'string', 'configuracion-incompatible');
    exigir(
      esperados.get(binding.name) === binding.class_name && esperados.delete(binding.name),
      'configuracion-incompatible',
    );
  }
}
function comprobarReglas(valor: unknown): void {
  exigir(Array.isArray(valor) && valor.length === 1, 'configuracion-incompatible');
  const regla: unknown = valor[0];
  exigir(cerrado(regla, 'type,globs,fallthrough'), 'configuracion-incompatible');
  exigir(regla.type === 'Data' && regla.fallthrough === true, 'configuracion-incompatible');
  exigir(
    Array.isArray(regla.globs) && regla.globs.length === 1 && regla.globs[0] === '**/datos/*.json',
    'configuracion-incompatible',
  );
}
function comprobarProgramacion(valor: unknown): void {
  if (valor === undefined) {
    return;
  }
  exigir(
    cerrado(valor, 'crons') && Array.isArray(valor.crons) && valor.crons.length <= 1,
    'configuracion-incompatible',
  );
  try {
    if (valor.crons.length === 1) {
      leerCronDiario(valor.crons[0]);
    }
  } catch {
    throw new ErrorVersionesCloudflare('configuracion-incompatible');
  }
}
/**
 * Lo que exigen los dos perfiles: identidad, fecha de compatibilidad, sin URL públicas de prueba, datos como módulos y
 * las banderas de su servicio: el principal, con la de la firma MCP; el de Cursos, sin ella.
 */
function comprobarComun(
  valor: Record<string, unknown>,
  campos: ReadonlySet<string>,
  banderas: (flags: unknown) => boolean,
): void {
  exigir(
    Object.keys(valor).every((k) => campos.has(k)),
    'configuracion-incompatible',
  );
  exigir(
    texto(valor.name, /^[a-z0-9][a-z0-9_-]{0,62}$/) && texto(valor.account_id, /^[0-9a-f]{32}$/),
    'configuracion-incompatible',
  );
  exigir(
    typeof valor.main === 'string' && texto(valor.compatibility_date, /^\d{4}-\d{2}-\d{2}$/),
    'configuracion-incompatible',
  );
  exigir(valor.workers_dev === false && valor.preview_urls === false, 'configuracion-incompatible');
  comprobarReglas(valor.rules);
  exigir(banderas(valor.compatibility_flags), 'configuracion-incompatible');
}
export function perfilCompacto(valor: Record<string, unknown>, servicio: ServicioCloudflare): boolean {
  if (servicio === 'cursos') {
    return valor.assets !== undefined;
  }
  const durable = valor.durable_objects;
  return objeto(durable) && Array.isArray(durable.bindings) && durable.bindings.length === 2;
}
function comprobarMigracionDeCalculo(valor: unknown, clase: string): void {
  exigir(Array.isArray(valor) && valor.length > 0, 'configuracion-incompatible');
  const final: unknown = valor.at(-1);
  exigir(
    cerrado(final, 'tag,new_sqlite_classes') && texto(final.tag, /^[a-z0-9][a-z0-9._-]{0,126}$/),
    'configuracion-incompatible',
  );
  const clases = final.new_sqlite_classes;
  exigir(Array.isArray(clases), 'configuracion-incompatible');
  if (clase === 'CursosDurable') {
    exigir(valor.length === 1 && clases.length === 1 && clases[0] === clase, 'configuracion-incompatible');
  } else {
    exigir(
      (clases.length === 1 && clases[0] === clase) ||
        (valor.length === 1 && clases.length === 2 && clases[0] === 'AccesoPublicoDurable' && clases[1] === clase),
      'configuracion-incompatible',
    );
  }
}
function comprobarVersionMetadata(valor: unknown): void {
  exigir(cerrado(valor, 'binding') && valor.binding === 'CF_VERSION_METADATA', 'configuracion-incompatible');
}
export function configuracionDe(valor: unknown, servicio: ServicioCloudflare): Record<string, unknown> {
  exigir(objeto(valor), 'configuracion-incompatible');
  if (servicio === 'cursos') {
    comprobarComun(valor, CAMPOS_CURSOS, banderasDeCursos);
    if (perfilCompacto(valor, servicio)) {
      comprobarAssets(valor.assets);
      comprobarVersionMetadata(valor.version_metadata);
      comprobarDurables(valor.durable_objects, servicio, true);
      comprobarMigracionDeCalculo(valor.migrations, 'CursosDurable');
    } else {
      exigir(
        valor.durable_objects === undefined && valor.migrations === undefined && valor.version_metadata === undefined,
        'configuracion-incompatible',
      );
    }
    return valor;
  }
  comprobarComun(valor, CAMPOS_PRINCIPAL, banderasDelPrincipal);
  comprobarVersionMetadata(valor.version_metadata);
  comprobarAssets(valor.assets);
  const compacto = perfilCompacto(valor, servicio);
  comprobarDurables(valor.durable_objects, servicio, compacto);
  if (compacto) {
    comprobarMigracionDeCalculo(valor.migrations, 'ConsultasDurable');
  }
  comprobarProgramacion(valor.triggers);
  return valor;
}
/** Las dos configuraciones son la pareja de la misma instalación, con la regla de la publicación a mano. */
export function comprobarPareja(principal: Record<string, unknown>, cursos: Record<string, unknown>): void {
  exigir(
    principal.account_id === cursos.account_id && cursosDelPrincipal(principal, cursos),
    'configuracion-incompatible',
  );
  const compacto = perfilCompacto(principal, 'principal');
  exigir(compacto === perfilCompacto(cursos, 'cursos'), 'configuracion-incompatible');
  if (compacto) {
    exigir(!Object.hasOwn(principal, 'vars') && !Object.hasOwn(principal, 'secrets'), 'configuracion-incompatible');
  }
}

/** Deriva el perfil de una instalación existente. Solo prepara la declaración local de sus recursos. */
export function perfilParaArtefactoCompacto(perfiles: PerfilEntorno): PerfilEntorno {
  const { principal } = perfiles;
  if (perfilCompacto(principal, 'principal')) {
    return perfiles;
  }
  try {
    const etiquetas = comprobarMigraciones(principal.migrations, principal.name as string);
    const derivado = perfilRuntimeDeInstalacion(perfiles);
    const ultima = (derivado.principal.migrations as readonly { tag: string }[]).at(-1);
    exigir(ultima && !etiquetas.includes(ultima.tag), 'configuracion-incompatible');
    comprobarPareja(configuracionDe(derivado.principal, 'principal'), configuracionDe(derivado.cursos, 'cursos'));
    return derivado;
  } catch {
    throw new ErrorVersionesCloudflare('configuracion-incompatible');
  }
}
