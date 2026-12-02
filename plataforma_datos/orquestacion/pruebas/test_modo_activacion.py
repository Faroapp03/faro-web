"""El protocolo de una ejecución se fija con CAS antes de cualquier efecto del proveedor."""

import unittest
from types import SimpleNamespace

from plataforma_datos.orquestacion.contrato_activacion import ErrorActivacion
from plataforma_datos.orquestacion.controles_confirmados import ConflictoReferencia
from plataforma_datos.orquestacion.modo_activacion import fijar_modo
from plataforma_datos.orquestacion.pruebas.test_almacen_trabajos import SOLICITUD, Memoria

REFERENCIA = {"solicitudId": SOLICITUD, "revisionReserva": 1, "runId": "123"}
CLAVE = f"modo-activacion/v1/{SOLICITUD}/1/123.json"


class ModoActivacionTest(unittest.TestCase):
    """El almacén simulado conserva respuestas perdidas y condiciones de carrera."""

    def setUp(self) -> None:
        """Prepara una autoridad sin activación previa y un almacén independiente."""
        self.almacen = Memoria()
        self.consumidor = SimpleNamespace(estado={"ultimaActivacion": None}, referencia=lambda: REFERENCIA)

    def test_ambos_cruces_se_rechazan_y_mismo_modo_es_idempotente(self) -> None:
        """Una reserva nunca cambia de protocolo entre intentos."""
        for doble in (False, True):
            with self.subTest(doble=doble):
                almacen = Memoria()
                fijar_modo(self.consumidor, almacen, doble=doble, modo="activar")
                original = almacen.objetos[CLAVE]
                fijar_modo(self.consumidor, almacen, doble=doble, modo="recuperar")
                with self.assertRaises(ErrorActivacion):
                    fijar_modo(self.consumidor, almacen, doble=not doble, modo="recuperar")
                self.assertEqual(almacen.objetos[CLAVE], original)
                self.assertEqual(sum(evento == ("control", CLAVE) for evento in almacen.eventos), 1)

    def test_acuse_perdido_se_coteja_y_sin_efecto_no_se_inventa(self) -> None:
        """Solo una lectura exacta permite continuar tras perder la respuesta de escritura."""
        self.almacen.corte = (CLAVE, "despues")
        fijar_modo(self.consumidor, self.almacen, doble=True, modo="activar")
        self.assertIn(CLAVE, self.almacen.objetos)
        otro = Memoria()
        otro.corte = (CLAVE, "antes")
        with self.assertRaises(ConflictoReferencia):
            fijar_modo(self.consumidor, otro, doble=True, modo="activar")
        self.assertNotIn(CLAVE, otro.objetos)

    def test_legacy_sin_marca_solo_continua_en_modo_nativo(self) -> None:
        """Una reserva anterior no puede convertirse en doble ni perder su vía histórica."""
        self.consumidor.estado["ultimaActivacion"] = {"trabajo": REFERENCIA, "fase": "preparada"}
        fijar_modo(self.consumidor, self.almacen, doble=False, modo="recuperar")
        with self.assertRaises(ErrorActivacion):
            fijar_modo(self.consumidor, self.almacen, doble=True, modo="recuperar")
        self.assertEqual(self.almacen.objetos, {})

    def test_recuperacion_doble_sin_marca_se_detiene(self) -> None:
        """No se fabrica una intención doble al reanudar un resultado desconocido."""
        with self.assertRaises(ErrorActivacion):
            fijar_modo(self.consumidor, self.almacen, doble=True, modo="recuperar")
        self.assertEqual(self.almacen.objetos, {})

    def test_competencia_de_modos_no_acepta_la_marca_del_otro(self) -> None:
        """Si otro modo gana la creación entre GET y PUT, la relectura no autoriza continuar."""
        for doble in (False, True):
            with self.subTest(doble=doble):
                ganador = Memoria()
                fijar_modo(self.consumidor, ganador, doble=not doble, modo="activar")
                ajeno = ganador.objetos[CLAVE]
                almacen = Memoria()

                def carrera(
                    clave: str, _contenido: bytes, _etag: str | None, almacen: Memoria = almacen, ajeno: bytes = ajeno
                ) -> bool:
                    almacen.objetos[clave] = ajeno
                    almacen.etags[clave] = '"competidor"'
                    return False

                almacen.guardar_control = carrera
                with self.assertRaises(ConflictoReferencia):
                    fijar_modo(self.consumidor, almacen, doble=doble, modo="activar")
                self.assertEqual(almacen.objetos[CLAVE], ajeno)

    def test_clave_cerrada_es_admitida_por_el_transporte(self) -> None:
        """El transporte admite la marca con límites enteros y rechaza variantes abiertas."""
        from plataforma_datos.orquestacion.claves_almacen_s3 import _control
        from plataforma_datos.orquestacion.configuracion_almacen_s3 import AlmacenS3Invalido

        self.assertEqual(_control(CLAVE), 8192)
        for clave in (CLAVE + "/otro", CLAVE.replace("/1/123.json", "/0/123.json")):
            with self.subTest(clave=clave), self.assertRaises(AlmacenS3Invalido):
                _control(clave)

    def test_reintento_nativo_no_adopta_un_trabajo_doble_abandonado(self) -> None:
        """El trabajo de origen determina el protocolo incluso cuando lo reintenta otro run."""
        from plataforma_datos.orquestacion.modo_activacion import comprobar_reintento_nativo

        comprobar_reintento_nativo(REFERENCIA, self.almacen)
        fijar_modo(self.consumidor, self.almacen, doble=True, modo="activar")
        with self.assertRaises(ErrorActivacion):
            comprobar_reintento_nativo(REFERENCIA, self.almacen)
