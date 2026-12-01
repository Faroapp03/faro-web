#!/usr/bin/env bash
# Prepara la imagen fija o ejecuta pruebas de navegador en ella, sin red dentro del contenedor.
set -euo pipefail
umask 077
: "${RUNNER_TEMP:?Falta el directorio temporal del runner}"
: "${GITHUB_WORKSPACE:?Falta el checkout}"
imagen='mcr.microsoft.com/playwright@sha256:bc72a8df40831ded821e3cbc79c318c21b44d6e51dff9fd89ace7a8249c5b462'
if [[ "${1:-}" == --preparar ]]; then
  if (($# != 1)); then echo 'Preparar no admite argumentos.' >&2; exit 2; fi
  docker image inspect "$imagen" >/dev/null 2>&1 || docker pull "$imagen"
  set -- herramientas/mantenimiento/comprobar-navegadores-imagen.mjs
fi
if (($# == 0)); then echo 'Falta la orden del navegador.' >&2; exit 2; fi
node_bin="$(readlink -f "${FARO_NODE_IMAGEN:-$(command -v node)}")"
for ruta in "$RUNNER_TEMP" "$GITHUB_WORKSPACE" "$node_bin"; do
  if [[ "$ruta" != /* || "$ruta" == *','* || "$ruta" == *$'\n'* ]]; then echo 'Ruta de montaje no válida.' >&2; exit 1; fi
done
privado="$(mktemp -d "$RUNNER_TEMP/contenedor-navegador.XXXXXX")"
mkdir "$privado/home"
export HOME="$privado/home" TMPDIR="$RUNNER_TEMP" PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
# Solo las variables que las pruebas precisan. La clave diaria solo llega cuando la raíz es de prueba.
variables=(HOME TMPDIR PLAYWRIGHT_BROWSERS_PATH NODE_OPTIONS MOZ_APP_DATA MOZ_LOCAL_APP_DATA FARO_RAIZ_DE_PRUEBA)
if [[ -n "${FARO_RAIZ_DE_PRUEBA:-}" ]]; then variables+=(FARO_FIRMA_DIARIA); fi
argumentos=()
for variable in "${variables[@]}"; do
  if printenv "$variable" >/dev/null; then argumentos+=(--env "$variable"); fi
done
cid="$privado/cid"
limpiar() {
  if [[ -s "$cid" ]]; then
    id="$(cat "$cid")"
    if [[ "$id" =~ ^[a-f0-9]{64}$ ]]; then docker rm -f "$id" >/dev/null 2>&1 || :; fi
  fi
}
trap limpiar EXIT
# Servidor y navegador comparten loopback dentro del contenedor; no se monta el socket Docker.
docker run --rm --init --pull=never --network=none --user "$(id -u):$(id -g)" \
  --cap-drop=ALL --security-opt=no-new-privileges --cidfile "$cid" \
  --mount "type=bind,src=$GITHUB_WORKSPACE,dst=$GITHUB_WORKSPACE" \
  --mount "type=bind,src=$RUNNER_TEMP,dst=$RUNNER_TEMP" \
  --mount "type=bind,src=$node_bin,dst=$node_bin,readonly" \
  --workdir "$GITHUB_WORKSPACE" --env "PATH=$(dirname "$node_bin"):/usr/local/bin:/usr/bin:/bin" \
  "${argumentos[@]}" --entrypoint "$node_bin" "$imagen" "$@"
