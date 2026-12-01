#!/usr/bin/env bash
# Comprueba los motores preinstalados de una imagen fijada; no descarga ni instala bibliotecas.
set -euo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.."
: "${RUNNER_TEMP:?Falta el directorio temporal del runner}"
: "${GITHUB_ENV:?Falta el registro del entorno del job}"
: "${FARO_RUTA_NAVEGADORES_IMAGEN:?Falta la ruta de los navegadores de la imagen}"
if [[ "$FARO_RUTA_NAVEGADORES_IMAGEN" != /* || ! -d "$FARO_RUTA_NAVEGADORES_IMAGEN" ]]; then
  echo 'La carpeta de navegadores de la imagen no es absoluta o no existe.' >&2
  exit 1
fi
privado="$(mktemp -d "$RUNNER_TEMP/navegadores-imagen.XXXXXX")"
mkdir "$privado/home" "$privado/tmp"
nodo="$(command -v node)"
env -i PATH="$PATH" HOME="$privado/home" TMPDIR="$privado/tmp" LANG=C.UTF-8 \
  PLAYWRIGHT_BROWSERS_PATH="$FARO_RUTA_NAVEGADORES_IMAGEN" "$nodo" --input-type=module -e '
    import { readFileSync } from "node:fs";
    import * as playwright from "playwright-core";
    const version = JSON.parse(readFileSync("node_modules/playwright-core/package.json", "utf8")).version;
    if (version !== "1.64.0") throw new Error("La versión instalada no corresponde a la imagen fijada");
    for (const nombre of ["chromium", "firefox", "webkit"]) {
      const navegador = await playwright[nombre].launch({ headless: true });
      await navegador.close();
    }
  '
printf 'PLAYWRIGHT_BROWSERS_PATH=%s\n' "$FARO_RUTA_NAVEGADORES_IMAGEN" >> "$GITHUB_ENV"
