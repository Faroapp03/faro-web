#!/usr/bin/env bash
# La interfaz del contenedor está activa para los navegadores. Su puente privado no llega al host ni a internet.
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
cidfile="$privado/cid"
etiqueta='org.faro.calidad.navegadores'
nombre="${privado##*/}"
red=''
es_id_docker() { [[ "$1" =~ ^[a-f0-9]{64}$ ]]; }
limpiar() {
  local estado=$? id='' propietario=''
  if [[ -s "$cidfile" ]]; then
    id="$(cat "$cidfile")"
    if es_id_docker "$id"; then
      propietario="$(docker container inspect --format "{{index .Config.Labels \"$etiqueta\"}}" "$id" 2>/dev/null || :)"
      if [[ "$propietario" == "$nombre" ]]; then docker rm -f "$id" >/dev/null 2>&1 || :; fi
    fi
  fi
  if es_id_docker "$red"; then
    propietario="$(docker network inspect --format "{{index .Labels \"$etiqueta\"}}" "$red" 2>/dev/null || :)"
    if [[ "$propietario" == "$nombre" ]] && docker network rm "$red" >/dev/null 2>&1; then return; fi
    echo 'Docker no retiró el puente privado de esta ejecución.' >&2
    if ((estado == 0)); then exit 1; fi
  fi
}
trap limpiar EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
red="$(docker network create --driver=bridge --internal --ipv6=false \
  --opt com.docker.network.bridge.gateway_mode_ipv4=isolated --label "$etiqueta=$nombre" "$nombre")"
if ! es_id_docker "$red"; then echo 'Docker no identificó la red privada.' >&2; exit 1; fi
formato='{{.Driver}} {{.Internal}} {{.EnableIPv6}} {{index .Options "com.docker.network.bridge.gateway_mode_ipv4"}}'
formato+=" {{index .Labels \"$etiqueta\"}}"
formato+=' {{len .Containers}}'
if [[ "$(docker network inspect --format "$formato" "$red")" != "bridge true false isolated $nombre 0" ]]; then
  echo 'Docker no confirmó un puente interno aislado y vacío.' >&2
  exit 1
fi

# La espera impide ejecutar Node o leer el checkout antes de bloquear las rutas no locales.
lista="$privado/red-lista"
contenedor="$(docker create --init --pull=never --network "$red" --dns=127.0.0.1 \
  --sysctl net.ipv6.conf.all.disable_ipv6=1 --sysctl net.ipv6.conf.default.disable_ipv6=1 \
  --user "$(id -u):$(id -g)" --label "$etiqueta=$nombre" --cap-drop=ALL --security-opt=no-new-privileges --cidfile "$cidfile" \
  --mount "type=bind,src=$GITHUB_WORKSPACE,dst=$GITHUB_WORKSPACE" \
  --mount "type=bind,src=$RUNNER_TEMP,dst=$RUNNER_TEMP" \
  --mount "type=bind,src=$node_bin,dst=$node_bin,readonly" \
  --workdir "$GITHUB_WORKSPACE" --env "PATH=$(dirname "$node_bin"):/usr/local/bin:/usr/bin:/bin" \
  "${argumentos[@]}" --entrypoint /bin/bash "$imagen" -c '
    set -e
    for ((intento=0; intento<300; intento++)); do
      if [[ -f "$1" ]]; then
        "$2" herramientas/mantenimiento/comprobar-red-navegadores.mjs
        shift
        exec "$@"
      fi
      sleep 0.1
    done
    echo "Venció la espera de la política de red privada." >&2
    exit 1
  ' bash "$lista" "$node_bin" "$@")"
if ! es_id_docker "$contenedor" || [[ "$(cat "$cidfile")" != "$contenedor" ]]; then
  echo 'Docker no identificó el contenedor privado.' >&2
  exit 1
fi

docker start "$contenedor" >/dev/null
formato='{{.State.Pid}} {{.State.Running}}'
formato+=" {{index .Config.Labels \"$etiqueta\"}}"
formato+=' {{len .NetworkSettings.Networks}} {{range .NetworkSettings.Networks}}{{.NetworkID}}{{end}}'
read -r pid activo propietario redes red_contenedor <<<"$(docker container inspect --format "$formato" "$contenedor")"
if [[ ! "$pid" =~ ^[1-9][0-9]*$ || "$pid" == 1 || "$activo" != true ||
      "$propietario" != "$nombre" || "$redes" != 1 || "$red_contenedor" != "$red" ]]; then
  echo 'Docker no confirmó el espacio de red del contenedor privado.' >&2
  exit 1
fi

# Solo 127/8 puede consultar la tabla local. La regla prohibit bloquea el resto, incluso el broadcast.
# WebKit puede ver la ruta de main por la interfaz activa. Su siguiente salto es una dirección de documentación.
# Solo ip entra con privilegios al espacio de red. El contenedor conserva cap-drop=ALL.
ip_privada=(sudo -n /usr/bin/nsenter --target "$pid" --net -- /usr/sbin/ip -4)
"${ip_privada[@]}" rule add priority 50 to 127.0.0.0/8 lookup local
"${ip_privada[@]}" rule add priority 100 type prohibit
"${ip_privada[@]}" rule del priority 0
"${ip_privada[@]}" route add default via 192.0.2.1 dev eth0 onlink
reglas="$("${ip_privada[@]}" rule show)"
esperadas=$'50: from all to 127.0.0.0/8 lookup local\n100: from all prohibit\n32766: from all lookup main\n32767: from all lookup default'
if [[ "$(awk '{$1=$1; print}' <<<"$reglas")" != "$esperadas" ]] ||
   "${ip_privada[@]}" route get 192.0.2.2 >/dev/null 2>&1; then
  echo 'El espacio de red no tiene la política que bloquea todo destino externo.' >&2
  exit 1
fi
: >"$lista"
docker logs --follow "$contenedor"
estado="$(docker wait "$contenedor")"
if [[ ! "$estado" =~ ^[0-9]{1,3}$ ]] || ((10#$estado > 255)); then
  echo 'Docker no devolvió un estado válido del contenedor privado.' >&2
  exit 1
fi
exit "$estado"
