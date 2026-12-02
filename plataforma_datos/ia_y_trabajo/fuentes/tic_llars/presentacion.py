"""Descarta solo menús de navegación y redes sociales en la plantilla conocida del Idescat."""

import re

# Se compara byte a byte todo lo demás, incluidos la fecha del pie, el título, las unidades, la población, las dos
# tablas completas, sus notas y los enlaces a la edición. El original acreditado siempre queda en disco.
MARCAS = (
    b'<header class="es">',
    b"<nav>",
    b"</nav>",
    b"</header>",
    b"<main>",
    b"</main>",
    b'<footer id="Peu" role="contentinfo" class="eines">',
    b'<ul id="xarxes">',
    b"</footer>",
)
TAGS_MENU = {b"ul", b"li", b"a", b"strong", b"h2", b"h3", b"div", b"form", b"label", b"input"}
TAGS_REDES = {b"li", b"a", b"img"}


def _contenido_estadistico(pagina: bytes) -> tuple[bytes, bytes, bytes] | None:
    if any(pagina.count(marca) != 1 for marca in MARCAS):
        return None
    posiciones = [pagina.index(marca) for marca in MARCAS]
    if posiciones != sorted(posiciones):
        return None
    menu, fin_menu = posiciones[1] + len(MARCAS[1]), posiciones[2]
    redes = posiciones[7] + len(MARCAS[7])
    fin_redes = pagina.find(b"</ul>", redes, posiciones[8])
    if fin_redes < 0:
        return None
    for seccion, admitidas in ((pagina[menu:fin_menu], TAGS_MENU), (pagina[redes:fin_redes], TAGS_REDES)):
        etiquetas = re.findall(rb"<\s*/?\s*([^\s/>]+)", seccion.lower())
        if not etiquetas or not set(etiquetas) <= admitidas:
            return None
    return pagina[:menu], pagina[fin_menu:redes], pagina[fin_redes:]


def pagina_equivalente(anterior: bytes, nueva: bytes) -> bool:
    """Admite solo cambios en los enlaces de navegación de la misma página estadística.

    Returns:
        Si la plantilla es conocida en ambas y el resto de la página coincide íntegro.
    """
    base = _contenido_estadistico(anterior)
    return base is not None and base == _contenido_estadistico(nueva)
