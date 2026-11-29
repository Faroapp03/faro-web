"""Demostración legible del ritmo adaptativo: sus escenarios contra el servidor simulado, con esperas virtuales.

Cada línea es un envío: la petición y su intento, el código que respondió el servidor, la pausa del servidor cuando
se envió, lo que se esperó antes de enviarlo y si era un reintento. Al final de cada petición, su resultado.

Uso: .venv/bin/python -m plataforma_datos.comun.pruebas.demostracion_ritmo
"""

import socket
from urllib.error import HTTPError, URLError

from plataforma_datos.comun import red
from plataforma_datos.comun.pruebas.servidor_simulado import RelojVirtual, Respuesta, ServidorSimulado, pausas_virtuales

OK = Respuesta()
ESCENARIOS: list[tuple[str, list[Respuesta], int]] = [
    ("(a) todo 200", [OK], 3),
    ("(b) un 429 con Retry-After: 1", [Respuesta(429, {"Retry-After": "1"}), OK], 2),
    ("(c) 429 sin Retry-After dos veces seguidas", [Respuesta(429), Respuesta(429), OK], 2),
    ("(d) 503 con Retry-After: 120", [Respuesta(503, {"Retry-After": "120"}), OK], 2),
    ("(e) 403 dos veces", [Respuesta(403), Respuesta(403), OK], 2),
    (
        "(f) 429 permanente con Retry-After: 300, hasta agotar el tope de espera",
        [Respuesta(429, {"Retry-After": "300"})],
        3,
    ),
    ("(g) 500 permanente", [Respuesta(500)], 3),
    ("(h) 429 con Retry-After: 0 permanente", [Respuesta(429, {"Retry-After": "0"})], 5),
    ("(i) 403 permanente", [Respuesta(403)], 4),
    (
        "(k) 503 con Retry-After: 3, seis 200 y un 429 ya en el último escalón",
        [Respuesta(503, {"Retry-After": "3"}), *[OK] * 6, Respuesta(429), OK],
        8,
    ),
    ("(l) 429 con Retry-After: 120 permanente", [Respuesta(429, {"Retry-After": "120"})], 5),
    ("(m) todo 200, ocho peticiones: la bajada hasta la pausa mínima", [OK], 8),
    (
        "(n) seis 200, un 429 sin Retry-After y cuatro 200: la protesta saca de la bajada",
        [*[OK] * 6, Respuesta(429), OK],
        10,
    ),
    ("(o) seis 200, un 500 y dos 200: la web caída devuelve a la pausa de partida", [*[OK] * 6, Respuesta(500), OK], 9),
]


def recorrer(titulo: str, guion: list[Respuesta], peticiones: int) -> list[str]:
    """Hace `peticiones` peticiones seguidas a una ruta con ese guion, en un servidor nuevo.

    Returns:
        Las líneas de la demostración del escenario.
    """
    reloj = RelojVirtual()
    esperas: dict[int, float] = {}
    lineas = [titulo]
    with ServidorSimulado({"/datos": guion}).en_marcha() as servidor, pausas_virtuales(reloj) as pausas:
        reloj.al_dormir = lambda segundos: esperas.__setitem__(
            len(servidor.recibidas), esperas.get(len(servidor.recibidas), 0.0) + segundos
        )
        for numero in range(1, peticiones + 1):
            primero = len(servidor.recibidas)
            try:
                red.descargar_url(servidor.url("/datos"))
                resultado = "correcta"
            except HTTPError as error:
                resultado = f"falla {error.code}, se propaga"
            except red.ServidorAplazado:
                resultado = "falla sin enviar: el servidor rendido sigue aplazado por su Retry-After"
            for intento, indice in enumerate(range(primero, len(servidor.recibidas)), 1):
                recibida = servidor.recibidas[indice]
                lineas.append(
                    f"  petición {numero} · intento {intento} · código {recibida.codigo} · "
                    f"pausa {recibida.pausa_s:.1f} s · espera previa {esperas.get(indice, 0.0):.1f} s · "
                    f"{'reintento' if intento > 1 else 'primer envío'}"
                )
            lineas.append(f"  petición {numero} → {resultado}")
        registro = pausas.registro.como_json(pausas._ritmos)["127.0.0.1"]
    lineas.append(
        f"  registro: {registro['peticiones']} envíos, códigos {registro['codigos']}, {registro['reintentos']} "
        f"reintentos, escalón final {registro['escalon_final_s']:.1f} s, {registro['segundos_esperados']:.1f} s "
        f"esperados, sin reintento {registro['sin_reintento']}"
    )
    return lineas


def puerto_cerrado(peticiones: int) -> list[str]:
    """Peticiones a un puerto de 127.0.0.1 en el que no escucha nadie.

    Returns:
        Las líneas de la demostración del escenario.
    """
    with socket.socket() as libre:
        libre.bind(("127.0.0.1", 0))
        puerto = libre.getsockname()[1]
    reloj = RelojVirtual()
    lineas = ["(j) puerto cerrado (sin conexión)"]
    with pausas_virtuales(reloj) as pausas:
        for numero in range(1, peticiones + 1):
            antes = len(reloj.esperas)
            try:
                red.descargar_url(f"http://127.0.0.1:{puerto}/datos")
            except URLError as error:
                espera = sum(reloj.esperas[antes:])
                lineas.append(
                    f"  petición {numero} · intento 1 · sin respuesta ({type(error.reason).__name__}) · "
                    f"espera previa {espera:.1f} s · primer envío"
                )
                lineas.append(f"  petición {numero} → falla sin conexión, se propaga")
        registro = pausas.registro.como_json(pausas._ritmos)["127.0.0.1"]
    lineas.append(
        f"  registro: {registro['peticiones']} envíos, códigos {registro['codigos']}, {registro['reintentos']} "
        f"reintentos, escalón final {registro['escalon_final_s']:.1f} s, {registro['segundos_esperados']:.1f} s "
        f"esperados"
    )
    return lineas


def principal() -> None:
    """Recorre los escenarios e imprime su secuencia."""
    for titulo, guion, peticiones in ESCENARIOS:
        print("\n".join(recorrer(titulo, guion, peticiones)))
        print()
    print("\n".join(puerto_cerrado(3)))


if __name__ == "__main__":
    principal()
