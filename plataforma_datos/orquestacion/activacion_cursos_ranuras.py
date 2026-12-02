"""Publica Cursos doble con las fases nativas y reconcilia únicamente por inventario."""

from typing import Any

from plataforma_datos.orquestacion.activacion import _confirmar_cursos, _publicar
from plataforma_datos.orquestacion.adaptador_ranuras import AdaptadorRanuras
from plataforma_datos.orquestacion.consumidor_activacion import Consumidor
from plataforma_datos.orquestacion.contrato_activacion import exigir
from plataforma_datos.orquestacion.lectura_activacion import CURSOS


class _CursosDoble:
    def __init__(self, adaptador: AdaptadorRanuras) -> None:
        self.adaptador = adaptador

    def operar(self, operacion: str, *, servicio: str, **campos: object) -> dict[str, Any]:
        if operacion == "subir":
            exigir(servicio == "cursos" and not campos)
            return {"versionId": self.adaptador.subir_cursos()}
        return self.adaptador.base.operar(operacion, servicio=servicio, **campos)


def publicar_cursos_doble(consumidor: Consumidor, adaptador: AdaptadorRanuras, ancla: dict[str, Any]) -> None:
    """Reutiliza la máquina nativa; un resultado incierto se concilia sin repetir el efecto."""
    fase = consumidor.actual["fase"]
    if fase in ("preparada", "subiendo-cursos", CURSOS.subida):
        adaptador.comprobar_anterior(ancla, ancla["cursos"])
    if fase == "subiendo-cursos":
        versiones = adaptador.buscar_cursos()
        exigir(len(versiones) == 1)
        consumidor.transicion("paso", {"tipo": CURSOS.subida, CURSOS.version: versiones[0]})
    elif fase == "promoviendo-cursos":
        _confirmar_cursos(consumidor, adaptador.base)
    if consumidor.actual["fase"] in ("preparada", CURSOS.subida):
        _publicar(consumidor, _CursosDoble(adaptador), CURSOS, "preparada")
