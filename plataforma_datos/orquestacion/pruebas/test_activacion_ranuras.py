"""El supervisor de la fachada intermedia concilia cortes y nunca cambia el selector."""

import copy
import unittest
from typing import Any

from plataforma_datos.orquestacion.activacion_ranuras import preparar_intermedia
from plataforma_datos.orquestacion.contrato_activacion import ErrorActivacion, exigir

VERSION = "00000000-0000-0000-0000-000000000001"
DEPLOYMENT = "00000000-0000-0000-0000-000000000002"
NUEVA = "00000000-0000-0000-0000-000000000003"
DEPLOYMENT_NUEVO = "00000000-0000-0000-0000-000000000004"
ANTERIOR = {"revisionCodigo": "1" * 40, "huellaPaquete": "2" * 16, "sha256Artefacto": "3" * 64}
CANDIDATO = {"revisionCodigo": "1" * 40, "huellaPaquete": "4" * 16, "sha256Artefacto": "5" * 64}
ANCLA = {
    "ranura": "A",
    "principal": {"versionId": VERSION, "deploymentId": DEPLOYMENT},
    "cursos": {"versionId": VERSION, "deploymentId": DEPLOYMENT},
    "artefacto": ANTERIOR,
    "candidato": CANDIDATO,
    "sha256Pareja": "6" * 64,
    "sha256ManifiestoPaquete": "4" * 64,
    "generacionAnterior": {"revisionCodigo": "1" * 40, "sha256Manifiesto": "a" * 64},
    "actaAnterior": {
        "solicitudId": "11111111-1111-4111-8111-111111111111",
        "revisionReserva": 1,
        "runId": "122",
        "huellaRecibo": "b" * 64,
    },
}
REFERENCIA = {"solicitudId": "11111111-1111-4111-8111-111111111111", "revisionReserva": 1}
CURSOS = {"versionId": NUEVA, "deploymentId": DEPLOYMENT_NUEVO}


class Autoridad:
    """Doble CAS con fases y pérdida opcional del acuse posterior a la escritura."""

    def __init__(self) -> None:
        self.progreso: dict[str, Any] = {
            "version": 1,
            "revision": 0,
            "fase": "reservada",
            "versionIntermedia": None,
            "deploymentIntermedio": None,
            "ultimoPaso": None,
        }
        self.perder: str | None = None
        self.sondas = 0

    def leer(self, _referencia: dict) -> dict:
        """Entrega una copia del estado durable.

        Returns:
            Ancla y progreso.
        """
        return copy.deepcopy({"ancla": ANCLA, "progreso": self.progreso})

    def paso(self, _referencia: dict, revision: int, paso: dict) -> dict:
        """Guarda una intención antes de devolver permiso para su efecto.

        Returns:
            Acuse aplicado.

        Raises:
            OSError: Si se pierde un acuse ya aplicado.
        """
        exigir(revision == self.progreso["revision"])
        self.progreso |= {"revision": revision + 1, "fase": paso["tipo"], "ultimoPaso": paso}
        if "versionId" in paso:
            self.progreso["versionIntermedia"] = paso["versionId"]
        if "deploymentId" in paso:
            self.progreso["deploymentIntermedio"] = paso["deploymentId"]
        if self.perder == paso["tipo"]:
            self.perder = None
            raise OSError("acuse perdido")
        return {"estado": "aplicado", "progreso": copy.deepcopy(self.progreso)}

    def comprobar_reserva(self, _referencia: dict, esperada: dict) -> dict:
        """Simula la prueba OIDC fija.

        Returns:
            Respuesta cerrada de prueba.
        """
        self.sondas += 1
        return {"version": 1, **esperada}


class Proveedor:
    """Doble con estado de versiones y cortes posteriores al efecto."""

    def __init__(self) -> None:
        self.subidas: list[str] = []
        self.activo = VERSION
        self.efectos: list[str] = []
        self.perder: str | None = None

    def comprobar_anterior(self, ancla: dict, cursos: dict) -> None:
        """No permite cambiar una fachada ajena o una pareja de Cursos distinta."""
        exigir(ancla == ANCLA and cursos == CURSOS and self.activo == VERSION)

    def subir_intermedio(self) -> str:
        """Registra una subida y puede perder su acuse.

        Returns:
            UUID subido.

        Raises:
            OSError: Si se pierde el acuse.
        """
        self.efectos.append("subir")
        self.subidas.append(NUEVA)
        if self.perder == "subir":
            self.perder = None
            raise OSError("acuse perdido")
        return NUEVA

    def buscar_intermedio(self) -> list[str]:
        """Lista solo la identidad de la intención.

        Returns:
            Versiones coincidentes.
        """
        return list(self.subidas)

    def promover_intermedio(self, version: str, deployment_anterior: str) -> None:
        """Promueve una única vez la fachada con el selector anterior.

        Raises:
            OSError: Si se pierde el acuse del despliegue.
        """
        exigir(version == NUEVA and deployment_anterior == DEPLOYMENT and self.activo == VERSION)
        self.efectos.append("promover")
        self.activo = version
        if self.perder == "promover":
            self.perder = None
            raise OSError("acuse perdido")

    def observar_intermedio(self, version: str, cursos: dict) -> str:
        """Comprueba la pareja de versiones efectivamente servida.

        Returns:
            UUID de despliegue de la fachada.
        """
        exigir(self.activo == version == NUEVA and cursos == CURSOS)
        return DEPLOYMENT_NUEVO


class ActivacionRanurasTest(unittest.TestCase):
    """Usa dobles locales con la misma frontera que el supervisor."""

    def test_camino_y_cortes_de_efecto_no_repiten_ni_cambian_selector(self) -> None:
        """Subida y promoción perdidas se concilian sin efectuar una segunda llamada."""
        for corte in (None, "subir", "promover"):
            with self.subTest(corte=corte):
                autoridad, proveedor = Autoridad(), Proveedor()
                proveedor.perder = corte
                if corte:
                    with self.assertRaises(OSError):
                        preparar_intermedia(autoridad, proveedor, REFERENCIA, ANCLA, CURSOS)
                prueba = preparar_intermedia(autoridad, proveedor, REFERENCIA, ANCLA, CURSOS)
                self.assertEqual(proveedor.efectos, ["subir", "promover"])
                self.assertEqual(prueba["versionId"], NUEVA)
                self.assertEqual(autoridad.sondas, 1)

    def test_intencion_sin_efecto_no_se_repite_a_ciegas(self) -> None:
        """Una intención confirmada y sin subida observable se detiene sin volver a subir."""
        autoridad, proveedor = Autoridad(), Proveedor()
        autoridad.perder = "subiendo-intermedio"
        with self.assertRaises(OSError):
            preparar_intermedia(autoridad, proveedor, REFERENCIA, ANCLA, CURSOS)
        with self.assertRaises(ErrorActivacion):
            preparar_intermedia(autoridad, proveedor, REFERENCIA, ANCLA, CURSOS)
        self.assertEqual(proveedor.efectos, [])

    def test_sube_una_sola_version_y_detiene_ante_cambio_ajeno(self) -> None:
        """La búsqueda ambigua o un principal distinto detienen la recuperación."""
        autoridad, proveedor = Autoridad(), Proveedor()
        autoridad.perder = "subiendo-intermedio"
        with self.assertRaises(OSError):
            preparar_intermedia(autoridad, proveedor, REFERENCIA, ANCLA, CURSOS)
        proveedor.subidas = [NUEVA, NUEVA]
        with self.assertRaises(ErrorActivacion):
            preparar_intermedia(autoridad, proveedor, REFERENCIA, ANCLA, CURSOS)
        proveedor.subidas = [NUEVA]
        proveedor.activo = DEPLOYMENT_NUEVO
        with self.assertRaises(ErrorActivacion):
            preparar_intermedia(autoridad, proveedor, REFERENCIA, ANCLA, CURSOS)
        self.assertEqual(proveedor.efectos, [])
