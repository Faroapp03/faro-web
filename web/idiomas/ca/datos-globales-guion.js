// Textos del dossier de «Dades globals · Catalunya»: la portada, les dues meitats (la feina a Catalunya i la IA a la
// feina) i les vuit diapositives, cadascuna amb la seva pregunta, la resposta, els gràfics i les fonts. S'incorporen
// al diccionari de datos-globales.js després dels de la regió, de manera que la portada d'aquest arxiu és la que es
// llegeix.

/** @type {Record<string, string>} */
export const TEXTOS_GUION_CATALUNA = {
  'datos-globales.antetitulo': 'Dades globals · Catalunya',
  'datos-globales.titulo-principal': 'La feina i la IA a Catalunya',
  'datos-globales.entradilla':
    'La feina a Catalunya i l’impacte de la intel·ligència artificial, en vuit preguntes. Amb estadístiques oficials.',

  'datos-globales.grupo.0': 'Ocupacions militars',
  'datos-globales.grupo.1': 'Direcció i gerència',
  'datos-globales.grupo.2': 'Professionals científics i intel·lectuals',
  'datos-globales.grupo.3': 'Tècnics i professionals de suport',
  'datos-globales.grupo.4': 'Feines d’oficina',
  'datos-globales.grupo.5': 'Restauració, comerç i serveis personals',
  'datos-globales.grupo.6': 'Agricultura, ramaderia i pesca',
  'datos-globales.grupo.7': 'Oficis de la indústria i la construcció',
  'datos-globales.grupo.8': 'Operadors de maquinària i muntadors',
  'datos-globales.grupo.9': 'Ocupacions elementals',

  'datos-globales.diapo.respuesta': 'La resposta',
  'datos-globales.diapo.cataluna': 'Catalunya',
  'datos-globales.diapo.ue': 'Mitjana de la UE-27',

  'datos-globales.diapo.fuente.epa': 'Font: INE',
  'datos-globales.diapo.fuente.epa.corta': 'Font: INE',
  'datos-globales.diapo.fuente.censo': 'Font: INE',
  'datos-globales.diapo.fuente.observatori': 'Font: Observatori del Treball',
  'datos-globales.diapo.fuente.ees': 'Font: INE',
  'datos-globales.diapo.fuente.ees.espana': 'Font: INE',
  'datos-globales.diapo.fuente.eurostat': 'Font: Eurostat',
  'datos-globales.diapo.fuente.idescat': 'Font: Idescat',
  'datos-globales.diapo.fuente.idescat.clima': 'Font: Idescat',
  'datos-globales.diapo.fuente.idescat.ocupados': 'Font: Idescat + Faro',
  'datos-globales.diapo.fuente.cambra': 'Font: ODEE i Cambra de Comerç + Faro',

  'datos-globales.diapo.empleo.tema': 'Ocupació',
  'datos-globales.diapo.empleo.pregunta': 'Quanta gent treballa a Catalunya, i de què?',
  'datos-globales.diapo.empleo.respuesta.sube': '{millones} milions de persones, un {variacion} més que fa un any.',
  'datos-globales.diapo.empleo.respuesta.baja': '{millones} milions de persones, un {variacion} menys que fa un any.',
  'datos-globales.diapo.empleo.explicacion':
    'Però l’ocupació no canvia igual a totes les feines. El grup que més creix és «{sube}» ({masSube}); el que més cau, «{baja}» ({masBaja}).',
  'datos-globales.diapo.empleo.explicacion.neutra':
    'L’ocupació no canvia igual a totes les feines: uns grups guanyen persones ocupades i d’altres en perden.',
  'datos-globales.diapo.empleo.cambio': 'Canvi de les persones ocupades en un any, per grup d’ocupació',
  'datos-globales.diapo.empleo.personas': '{cifra} persones',
  'datos-globales.diapo.empleo.tres.titulo': 'L’ocupació, per professions',
  'datos-globales.diapo.empleo.tres.lectura': 'Persones ocupades a cada grup d’ocupació, de més a menys.',
  'datos-globales.diapo.empleo.estudios.titulo': '{universitarios} de cada 100 tenen estudis universitaris',
  'datos-globales.diapo.empleo.estudios.obligatoria': 'Fins a l’ESO',
  'datos-globales.diapo.empleo.estudios.bachillerato': 'Batxillerat',
  'datos-globales.diapo.empleo.estudios.fp': 'Formació professional',
  'datos-globales.diapo.empleo.estudios.universitarios': 'Universitat',
  'datos-globales.diapo.empleo.estudios.lectura': 'Estudis acabats de les persones ocupades, de cada 100.',

  'datos-globales.diapo.contratacion.tema': 'Contractació',
  'datos-globales.diapo.contratacion.pregunta': 'Com es contracta?',
  'datos-globales.diapo.contratacion.respuesta.temporales':
    '{millones} milions de contractes en un any: {indefinidos} de cada 100, indefinits.',
  'datos-globales.diapo.contratacion.respuesta.indefinidos':
    '{millones} milions de contractes en un any, la majoria indefinits.',
  'datos-globales.diapo.contratacion.explicacion':
    'Els contractes temporals van durar {dias} dies de mitjana, i cada persona contractada en va signar {porPersona} durant l’any.',
  'datos-globales.diapo.contratacion.principal': 'Com són els contractes que es signen, de cada 100',
  'datos-globales.diapo.contratacion.tipo': 'Tipus de contracte',
  'datos-globales.diapo.contratacion.jornada': 'Jornada',
  'datos-globales.diapo.contratacion.indefinidos': 'Indefinits',
  'datos-globales.diapo.contratacion.temporales': 'Temporals',
  'datos-globales.diapo.contratacion.completa': 'Completa',
  'datos-globales.diapo.contratacion.parcial': 'Parcial',
  'datos-globales.diapo.contratacion.personas.titulo': 'Més contractes que persones',
  'datos-globales.diapo.contratacion.contratos': 'Contractes signats',
  'datos-globales.diapo.contratacion.personas': 'Persones contractades',
  'datos-globales.diapo.contratacion.personas.lectura':
    'Moltes persones encadenen contractes: {porPersona} de mitjana cadascuna en un any.',
  'datos-globales.diapo.contratacion.duracion.titulo': 'Un contracte temporal dura {dias} dies',
  'datos-globales.diapo.contratacion.duracion.rotulo': 'Cada casella és un mes de l’any',
  'datos-globales.diapo.contratacion.duracion.lectura': 'Durada mitjana dels contractes temporals, sobre un any.',

  'datos-globales.diapo.salarios.tema': 'Salaris',
  'datos-globales.diapo.salarios.pregunta': 'Quant es cobra?',
  'datos-globales.diapo.salarios.respuesta': '{media} bruts l’any de mitjana, i més com més estudis.',
  'datos-globales.diapo.salarios.respuesta.neutra': '{media} bruts l’any de mitjana.',
  'datos-globales.diapo.salarios.explicacion':
    'Amb una llicenciatura, un màster o un doctorat es cobra {veces} vegades el que es cobra amb estudis primaris.',
  'datos-globales.diapo.salarios.estudios': 'Salari mitjà brut anual, segons els estudis acabats',
  'datos-globales.diapo.salarios.nivel.primaria': 'Primària',
  'datos-globales.diapo.salarios.nivel.secundaria-primera': 'ESO',
  'datos-globales.diapo.salarios.nivel.secundaria-segunda': 'Batxillerat o FP mitjana',
  'datos-globales.diapo.salarios.nivel.fp-superior': 'FP superior',
  'datos-globales.diapo.salarios.nivel.grado': 'Grau',
  'datos-globales.diapo.salarios.nivel.master': 'Màster o doctorat',
  'datos-globales.diapo.salarios.edad.titulo': 'El salari puja amb l’edat',
  'datos-globales.diapo.salarios.edad.menos-25': 'Menys de 25',
  'datos-globales.diapo.salarios.edad.25-34': '25 a 34',
  'datos-globales.diapo.salarios.edad.35-44': '35 a 44',
  'datos-globales.diapo.salarios.edad.45-54': '45 a 54',
  'datos-globales.diapo.salarios.edad.55-mas': '55 o més',
  'datos-globales.diapo.salarios.edad.lectura':
    'Qui té menys de 25 anys cobra {joven} de mitjana; el conjunt, {media}.',
  'datos-globales.diapo.salarios.grupo.titulo': 'Segons la feina, de {bajo} a {alto}',
  'datos-globales.diapo.salarios.grupo.lectura': 'Salari mitjà brut anual a cada gran grup d’ocupació.',

  'datos-globales.diapo.evolucion.tema': 'Evolució',
  'datos-globales.diapo.evolucion.pregunta': 'Millora l’ocupació?',
  'datos-globales.diapo.evolucion.paro.titulo.estudios': 'Com més estudis, menys atur',
  'datos-globales.diapo.evolucion.paro.titulo.neutro': 'L’atur, segons els estudis',
  'datos-globales.diapo.evolucion.paro.basicos': 'Obligatoris o menys',
  'datos-globales.diapo.evolucion.paro.medios': 'Batxillerat o FP de grau mitjà',
  'datos-globales.diapo.evolucion.paro.superiores': 'Universitat o FP superior',
  'datos-globales.diapo.evolucion.empleo10.respuesta.maximo':
    'Sí: el {anio}, l’ocupació va assolir el nivell més alt dels últims {anos} anys.',
  'datos-globales.diapo.evolucion.empleo10.respuesta.maximo.decada':
    'Sí: el {anio}, l’ocupació va assolir el nivell més alt de l’última dècada.',
  'datos-globales.diapo.evolucion.empleo10.respuesta.sube': 'Sí: l’ocupació creix respecte a l’any anterior.',
  'datos-globales.diapo.evolucion.empleo10.respuesta.baja': 'No: l’ocupació baixa respecte a l’any anterior.',
  'datos-globales.diapo.evolucion.empleo10.respuesta.igual': 'L’ocupació es manté respecte a l’any anterior.',
  'datos-globales.diapo.evolucion.empleo10.explicacion':
    'Treballen {cifra} de cada 100 persones de 20 a 64 anys, davant de {antes} el {desde}.',
  'datos-globales.diapo.evolucion.empleo10.explicacion.pandemia':
    'Treballen {cifra} de cada 100 persones de 20 a 64 anys, davant de {antes} el {desde}. Només la pandèmia, el 2020, va frenar la pujada.',
  'datos-globales.diapo.evolucion.antes.titulo.mas-menos': 'Des del {desde}, més persones amb feina i menys a l’atur',
  'datos-globales.diapo.evolucion.antes.titulo.mas-mas':
    'Des del {desde}, més persones amb feina, però també més a l’atur',
  'datos-globales.diapo.evolucion.antes.titulo.menos-menos':
    'Des del {desde}, menys persones amb feina i menys a l’atur',
  'datos-globales.diapo.evolucion.antes.titulo.menos-mas': 'Des del {desde}, menys persones amb feina i més a l’atur',
  'datos-globales.diapo.evolucion.antes.empleo': 'Persones amb feina',
  'datos-globales.diapo.evolucion.antes.paro': 'Persones a l’atur',
  'datos-globales.diapo.evolucion.antes.personas': '{cifra} persones',
  'datos-globales.diapo.evolucion.antes.millones': '{cifra} milions de persones',
  'datos-globales.diapo.evolucion.antes.lectura': 'Persones de 15 a 74 anys, mitjana de cada any.',
  'datos-globales.diapo.evolucion.paro.de100': 'de cada 100, a l’atur',
  'datos-globales.diapo.evolucion.paro.lectura':
    'De cada 100 persones que treballen o busquen feina amb aquests estudis, quantes són a l’atur. De 15 a 74 anys, {anio}.',
  'datos-globales.diapo.evolucion.empleo10.serie': 'Persones de 20 a 64 anys amb feina, de cada 100',
  'datos-globales.diapo.evolucion.empleo10.pandemia': 'Pandèmia',
  'datos-globales.diapo.evolucion.empleo10.maximo': 'Màxim',

  'datos-globales.diapo.empresas.tema': 'Empreses',
  'datos-globales.diapo.empresas.pregunta': 'Quantes empreses fan servir IA?',
  'datos-globales.diapo.empresas.respuesta.doble': '{cifra} de cada 100, més del doble que el {antes}.',
  'datos-globales.diapo.empresas.respuesta': '{cifra} de cada 100, més que el {antes}.',
  'datos-globales.diapo.empresas.explicacion.encima':
    'A Catalunya, les empreses de 10 persones o més que fan servir alguna tecnologia d’IA han passat de {antes} de cada 100 el {anio} a {ahora}. Ja són per sobre de la mitjana europea ({ue}).',
  'datos-globales.diapo.empresas.explicacion':
    'A Catalunya, les empreses de 10 persones o més que fan servir alguna tecnologia d’IA han passat de {antes} de cada 100 el {anio} a {ahora}. La mitjana europea és {ue}.',
  'datos-globales.diapo.empresas.explicacion.sin-ue':
    'A Catalunya, les empreses de 10 persones o més que fan servir alguna tecnologia d’IA han passat de {antes} de cada 100 el {anio} a {ahora}.',
  'datos-globales.diapo.empresas.principal': 'Empreses que fan servir la IA, de cada 100',
  'datos-globales.diapo.empresas.europa.titulo.encima': 'Per sobre de la mitjana europea',
  'datos-globales.diapo.empresas.europa.titulo': 'Comparada amb Europa',
  'datos-globales.diapo.empresas.europa.lectura': 'Empreses que fan servir la IA, de cada 100.',
  'datos-globales.diapo.empresas.dentro.titulo': 'Dins de l’empresa, la fa servir sobretot el personal qualificat',
  'datos-globales.diapo.empresas.dentro.cualificado': 'Personal qualificat',
  'datos-globales.diapo.empresas.dentro.directivos': 'Direcció',
  'datos-globales.diapo.empresas.dentro.poco': 'Personal poc qualificat',
  'datos-globales.diapo.empresas.dentro.lectura':
    'De cada 100 establiments, en quants fa servir la IA cada grup de persones treballadores.',

  'datos-globales.diapo.uso.tema': 'Ús',
  'datos-globales.diapo.uso.pregunta': 'Qui fa servir la IA per treballar?',
  'datos-globales.diapo.uso.respuesta': '{cifra} de cada 100 persones, sobretot en feines d’oficina i professionals.',
  'datos-globales.diapo.uso.respuesta.neutra': '{cifra} de cada 100 persones que fan servir internet.',
  'datos-globales.diapo.uso.explicacion':
    'Qui fa una feina no manual fa servir la IA generativa per treballar {veces} vegades més que qui fa una feina manual. I entre qui no la fa servir, {noSabe} de cada 100 diuen que no saben com.',
  'datos-globales.diapo.uso.explicacion.neutra':
    'Entre qui no fa servir la IA generativa, {noSabe} de cada 100 diuen que no saben com.',
  'datos-globales.diapo.uso.principal': 'Fan servir la IA generativa per treballar, de cada 100',
  'datos-globales.diapo.uso.tic': 'Personal TIC',
  'datos-globales.diapo.uso.europa.titulo': 'Comparada amb Europa',
  'datos-globales.diapo.uso.europa.lectura':
    'Persones que van fer servir la IA generativa per treballar, de cada 100 que fan servir internet.',
  'datos-globales.diapo.uso.frena.titulo': 'El que frena: {cifra} de cada 100 no saben com fer-la servir',
  'datos-globales.diapo.uso.frena.todos': 'Totes les persones',
  'datos-globales.diapo.uso.frena.lectura':
    'De qui fa servir internet i no fa servir la IA generativa, quants donen com a motiu que no saben com.',
  'datos-globales.diapo.uso.cursos': 'Veure les {n} ofertes de formació gratuïta de Faro',
  'datos-globales.diapo.uso.cursos.sin': 'Veure la formació gratuïta de Faro',

  'datos-globales.diapo.exposicion.tema': 'Exposició',
  'datos-globales.diapo.exposicion.pregunta': 'Quines feines estan més exposades a la IA?',
  'datos-globales.diapo.exposicion.respuesta': 'Les d’oficina. Les feines manuals, gairebé gens.',
  'datos-globales.diapo.exposicion.respuesta.neutra': 'Depèn molt de la feina.',
  'datos-globales.diapo.exposicion.explicacion':
    'Una feina està exposada quan la IA generativa pot fer part de les seves tasques: no vol dir que hagi de desaparèixer. De les {grupos} ocupacions de les feines d’oficina, {altos} són als dos nivells més alts, i {maximo} al més alt.',
  'datos-globales.diapo.exposicion.explicacion.neutra':
    'Una feina està exposada quan la IA generativa pot fer part de les seves tasques: no vol dir que hagi de desaparèixer.',
  'datos-globales.diapo.exposicion.principal': 'Les ocupacions de cada grup, per nivell d’exposició a la IA',
  'datos-globales.diapo.exposicion.nota':
    'Cada grup aplega diverses ocupacions, cadascuna amb el seu nivell. Passa el ratolí o toca un color per veure quines són.',
  'datos-globales.diapo.exposicion.grado.1': 'molt baixa',
  'datos-globales.diapo.exposicion.grado.2': 'baixa',
  'datos-globales.diapo.exposicion.grado.3': 'mitjana',
  'datos-globales.diapo.exposicion.grado.4': 'alta',
  'datos-globales.diapo.exposicion.grado.5': 'molt alta',
  'datos-globales.diapo.exposicion.cartel.nivel': 'Exposició {grado} a la IA · nivell {nivel} de 5',
  'datos-globales.diapo.exposicion.cartel.una': '1 de les seves {total} ocupacions:',
  'datos-globales.diapo.exposicion.cartel.varias': '{n} de les seves {total} ocupacions:',
  'datos-globales.diapo.exposicion.boton.una':
    '{grupo}: 1 de les seves {total} ocupacions té una exposició {grado}. Veure quina.',
  'datos-globales.diapo.exposicion.boton.varias':
    '{grupo}: {n} de les seves {total} ocupacions tenen una exposició {grado}. Veure quines.',
  'datos-globales.diapo.exposicion.cerrar': 'Tancar',
  'datos-globales.diapo.exposicion.menos': 'Menys exposat',
  'datos-globales.diapo.exposicion.mas': 'Més exposat',
  'datos-globales.diapo.exposicion.nivel': 'Nivell {n}',
  'datos-globales.diapo.exposicion.niveles.titulo': 'La majoria, poc exposats: {parte} de cada 100',
  'datos-globales.diapo.exposicion.niveles.lectura':
    'Quants dels {total} grups d’ocupació hi ha a cada nivell d’exposició, de l’1 al 5.',
  'datos-globales.diapo.exposicion.empleo.titulo': 'I l’oficina és el grup que perd més ocupació',
  'datos-globales.diapo.exposicion.empleo.total': 'Tota l’ocupació',
  'datos-globales.diapo.exposicion.empleo.lectura':
    'Canvi de les persones ocupades en un any. Les dues coses coincideixen; les dades no proven que l’una causi l’altra.',

  'datos-globales.diapo.brecha.tema': 'Bretxa de gènere',
  'datos-globales.diapo.brecha.pregunta': 'Hi ha bretxa de gènere?',
  'datos-globales.diapo.brecha.respuesta': 'Sí. La bretxa de gènere arriba també a la IA.',
  'datos-globales.diapo.brecha.respuesta.neutra': 'Dones i homes no estan en la mateixa situació.',
  'datos-globales.diapo.brecha.explicacion': 'Les dones hi estan més exposades, la fan servir menys i cobren menys.',
  'datos-globales.diapo.brecha.principal': 'Dones i homes, punt per punt',
  'datos-globales.diapo.brecha.puntos': '{cifra} punts',
  'datos-globales.diapo.brecha.diferencia': 'La bretxa',
  'datos-globales.diapo.brecha.lectura.igual': 'sense diferència',
  'datos-globales.diapo.brecha.lectura.expuestas.mas': 'les dones estan més exposades',
  'datos-globales.diapo.brecha.lectura.expuestas.menos': 'les dones estan menys exposades',
  'datos-globales.diapo.brecha.lectura.usan.mas': 'les dones la fan servir més',
  'datos-globales.diapo.brecha.lectura.usan.menos': 'les dones la fan servir menys',
  'datos-globales.diapo.brecha.lectura.trabajo.mas': 'les dones la fan servir més',
  'datos-globales.diapo.brecha.lectura.trabajo.menos': 'les dones la fan servir menys',
  'datos-globales.diapo.brecha.lectura.salario.mas': 'les dones cobren més',
  'datos-globales.diapo.brecha.lectura.salario.menos': 'les dones cobren menys',
  'datos-globales.diapo.brecha.fila.expuestas': 'Treballen en feines exposades a la IA',
  'datos-globales.diapo.brecha.fila.usan': 'Fan servir la IA generativa',
  'datos-globales.diapo.brecha.fila.trabajo': 'La fan servir per treballar',
  'datos-globales.diapo.brecha.fila.salario': 'Salari mitjà brut anual a Espanya',
  'datos-globales.diapo.brecha.ambito.cambra': 'Font: ODEE i Cambra de Comerç',
  'datos-globales.diapo.brecha.ambito.idescat': 'Font: Idescat',
  'datos-globales.diapo.brecha.ambito.ine': 'Font: INE',
  'datos-globales.diapo.brecha.reparto.titulo': 'Només {cifra} de cada 100 càrrecs de direcció són dones',
  'datos-globales.diapo.brecha.reparto.lectura':
    'De cada 100 persones ocupades a cada grup, quantes són dones i quants són homes.',
  'datos-globales.diapo.brecha.salario.parte': 'Salari de les dones',
  'datos-globales.diapo.brecha.salario.resto': 'Bretxa amb els homes',
  'datos-globales.diapo.brecha.salario.titulo': 'Les dones cobren fins a un {maximo} menys que els homes',
  'datos-globales.diapo.brecha.salario.lectura':
    'Salari de les dones en % del dels homes, que és el 100 %, a les {n} feines amb més diferència, a Espanya.',

  'datos-globales.diapo.salario.grupo.A': 'Direcció i gerència',
  'datos-globales.diapo.salario.grupo.B': 'Professionals de la salut i l’ensenyament',
  'datos-globales.diapo.salario.grupo.C': 'Altres professionals científics i intel·lectuals',
  'datos-globales.diapo.salario.grupo.D': 'Tècnics i professionals de suport',
  'datos-globales.diapo.salario.grupo.E': 'Oficina sense atenció al públic',
  'datos-globales.diapo.salario.grupo.F': 'Oficina amb atenció al públic',
  'datos-globales.diapo.salario.grupo.G': 'Restauració i comerç',
  'datos-globales.diapo.salario.grupo.H': 'Salut i cura de persones',
  'datos-globales.diapo.salario.grupo.I': 'Protecció i seguretat',
  'datos-globales.diapo.salario.grupo.J': 'Agricultura, ramaderia i pesca',
  'datos-globales.diapo.salario.grupo.K': 'Oficis de la construcció',
  'datos-globales.diapo.salario.grupo.L': 'Oficis de la indústria',
  'datos-globales.diapo.salario.grupo.M': 'Operadors i muntadors',
  'datos-globales.diapo.salario.grupo.N': 'Conductors i maquinària mòbil',
  'datos-globales.diapo.salario.grupo.O': 'Serveis no qualificats',
  'datos-globales.diapo.salario.grupo.P': 'Peons',
  'datos-globales.diapo.salario.grupo.Q': 'Ocupacions militars',

  // ---------- Dossier de la Unión Europea: lo que no puede decir lo mismo que Cataluña ----------
  'datos-globales.diapo-ue.millones': '{cifra} milions de persones',
  'datos-globales.diapo-ue.empleo.pregunta': 'Quanta gent treballa a la UE, i en què?',
  'datos-globales.diapo-ue.empleo.estudios.titulo': '{superiores} de cada 100 tenen estudis superiors',
  'datos-globales.diapo-ue.estudios.superiores': 'Estudis superiors',
  'datos-globales.diapo-ue.contratacion.respuesta':
    '{millones} milions de persones assalariades: {indefinidos} de cada 100, indefinides.',
  'datos-globales.diapo-ue.contratacion.explicacion':
    'Una mica més de la meitat dels contractes temporals duren menys d’un any. I entre els joves de 15 a 24 anys, {jovenes} de cada 100 tenen un contracte temporal.',
  'datos-globales.diapo-ue.contratacion.explicacion.cifra':
    '{cifra} de cada 100 contractes temporals duren menys d’un any. I entre els joves de 15 a 24 anys, {jovenes} de cada 100 tenen un contracte temporal.',
  'datos-globales.diapo-ue.contratacion.principal': 'Com són els contractes, de cada 100',
  'datos-globales.diapo-ue.contratacion.jovenes.titulo': 'Entre els joves, gairebé la meitat són temporals',
  'datos-globales.diapo-ue.contratacion.jovenes.titulo.cifra': 'Entre els joves, {cifra} de cada 100 són temporals',
  'datos-globales.diapo-ue.contratacion.jovenes.lectura':
    'Assalariats amb contracte temporal, de cada 100, segons l’edat.',
  'datos-globales.diapo-ue.contratacion.duracion.titulo': 'La meitat dels contractes temporals dura menys d’un any',
  'datos-globales.diapo-ue.contratacion.duracion.titulo.meses':
    'La meitat dels contractes temporals dura menys de {meses} mesos',
  'datos-globales.diapo-ue.contratacion.duracion.lectura':
    'Durada dels contractes temporals, sobre un any: la meitat dura menys que això.',
  'datos-globales.diapo-ue.edad.15-24': 'De 15 a 24',
  'datos-globales.diapo-ue.edad.25-54': 'De 25 a 54',
  'datos-globales.diapo-ue.edad.55-64': 'De 55 a 64',
  'datos-globales.diapo-ue.salarios.explicacion':
    'Amb estudis superiors es cobra {veces} vegades el que es cobra amb estudis fins a l’ESO.',
  'datos-globales.diapo-ue.salarios.edad.menos-30': 'Menys de 30',
  'datos-globales.diapo-ue.salarios.edad.30-49': '30 a 49',
  'datos-globales.diapo-ue.salarios.edad.50-mas': '50 o més',
  'datos-globales.diapo-ue.salarios.edad.lectura':
    'Qui té menys de 30 anys cobra {joven} de mitjana; el conjunt, {media}.',
  'datos-globales.diapo-ue.empresas.explicacion':
    'A la UE, les empreses de 10 o més persones que fan servir alguna tecnologia d’IA han passat de {antes} de cada 100 el {anio} a {ahora}. Per països, de {maximo} a {mas} a {minimo} a {menos}.',
  'datos-globales.diapo-ue.empresas.explicacion.sola':
    'A la UE, les empreses de 10 o més persones que fan servir alguna tecnologia d’IA han passat de {antes} de cada 100 el {anio} a {ahora}.',
  'datos-globales.diapo-ue.ue': 'Unió Europea',
  'datos-globales.diapo-ue.paises.titulo': 'Comparada amb els seus grans països i amb Catalunya',
  'datos-globales.diapo-ue.empresas.tamano.titulo': 'A les grans empreses, més de la meitat',
  'datos-globales.diapo-ue.empresas.tamano.titulo.cifra': 'A les grans empreses, {cifra} de cada 100',
  'datos-globales.diapo-ue.empresas.tamano.lectura':
    'Empreses que fan servir IA, de cada 100, segons quantes persones ocupen.',
  'datos-globales.diapo-ue.tamano.10-49': 'De 10 a 49 persones',
  'datos-globales.diapo-ue.tamano.50-249': 'De 50 a 249',
  'datos-globales.diapo-ue.tamano.250': '250 o més',
  'datos-globales.diapo-ue.motivo.necesita': 'No la necessiten',
  'datos-globales.diapo-ue.motivo.no-sabe': 'No saben com fer-la servir',
  'datos-globales.diapo-ue.motivo.no-sabia': 'No sabien que existia',
  'datos-globales.diapo-ue.motivo.privacidad': 'Els preocupa la privadesa',
  'datos-globales.diapo-ue.uso.frena.lectura':
    'De qui no fa servir la IA generativa, quants donen cada motiu, de cada 100.',
  'datos-globales.diapo-ue.fuente.oit': 'Font: OIT + Faro',
  'datos-globales.diapo-ue.exposicion.empleo.titulo': 'I l’oficina perd ocupació',
  'datos-globales.diapo-ue.exposicion.empleo.titulo.no': 'I l’oficina no perd ocupació',
  'datos-globales.diapo-ue.brecha.fila.empleo': 'Tenen feina (20 a 64 anys)',
  'datos-globales.diapo-ue.brecha.fila.salario': 'Salari mitjà brut anual',
  'datos-globales.diapo-ue.brecha.lectura.empleo.mas': 'més dones tenen feina',
  'datos-globales.diapo-ue.brecha.lectura.empleo.menos': 'menys dones tenen feina',
  'datos-globales.diapo-ue.brecha.lectura.salario.mas': 'les dones cobren més',
  'datos-globales.diapo-ue.brecha.lectura.salario.menos': 'les dones cobren menys',
  'datos-globales.diapo-ue.brecha.respuesta': 'Sí. La bretxa de gènere arriba també a la IA.',
  'datos-globales.diapo-ue.brecha.explicacion': 'Les dones tenen menys feina, fan servir menys la IA i cobren menys.',
  'datos-globales.diapo-ue.brecha.salario.lectura':
    'Salari de les dones en % del dels homes, que és el 100 %, a les {n} feines amb més diferència.',
  'datos-globales.ue.titulo': 'La feina i la IA a la Unió Europea',
  'datos-globales.ue.entradilla':
    'La feina a la Unió Europea i l’impacte de la intel·ligència artificial, en vuit preguntes. Amb estadístiques oficials.',
};
