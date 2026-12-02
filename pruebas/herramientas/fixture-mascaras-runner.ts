import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const GUION_MASCARAS = 'herramientas/mantenimiento/mascaras-del-runner.py';
export const ENTORNO_RUNNER = { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted' };

/** Copia el protector real al checkout ficticio del paso y simula las variables fijas del runner. */
export function entornoParaMascaras(workspace: string) {
  const destino = join(workspace, GUION_MASCARAS);
  mkdirSync(dirname(destino), { recursive: true });
  copyFileSync(new URL(`../../${GUION_MASCARAS}`, import.meta.url), destino);
  return ENTORNO_RUNNER;
}
