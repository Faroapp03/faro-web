// Textos del dossier de «Datos globales · Cataluña»: la portada, las dos mitades (el trabajo en Cataluña y la IA en el
// trabajo) y las ocho diapositivas, cada una con su pregunta, su respuesta, sus gráficos y sus fuentes. Se incorporan
// al diccionario de datos-globales.js después de los de la región, así que la portada de este archivo es la que se lee.

/** @type {Record<string, string>} */
export const TEXTOS_GUION_CATALUNA = {
  'datos-globales.antetitulo': 'Datos globales · Cataluña',
  'datos-globales.titulo-principal': 'El trabajo y la IA en Cataluña',
  'datos-globales.entradilla':
    'El trabajo en Cataluña y el impacto de la inteligencia artificial, en ocho preguntas. Con estadísticas oficiales.',

  'datos-globales.grupo.0': 'Ocupaciones militares',
  'datos-globales.grupo.1': 'Dirección y gerencia',
  'datos-globales.grupo.2': 'Profesionales científicos e intelectuales',
  'datos-globales.grupo.3': 'Técnicos y profesionales de apoyo',
  'datos-globales.grupo.4': 'Empleos de oficina',
  'datos-globales.grupo.5': 'Restauración, comercio y servicios personales',
  'datos-globales.grupo.6': 'Agricultura, ganadería y pesca',
  'datos-globales.grupo.7': 'Oficios de la industria y la construcción',
  'datos-globales.grupo.8': 'Operadores de maquinaria y montadores',
  'datos-globales.grupo.9': 'Ocupaciones elementales',

  'datos-globales.diapo.respuesta': 'La respuesta',
  'datos-globales.diapo.cataluna': 'Cataluña',
  'datos-globales.diapo.ue': 'Media de la UE-27',

  'datos-globales.diapo.fuente.epa': 'Fuente: INE',
  'datos-globales.diapo.fuente.epa.corta': 'Fuente: INE',
  'datos-globales.diapo.fuente.censo': 'Fuente: INE',
  'datos-globales.diapo.fuente.observatori': 'Fuente: Observatori del Treball',
  'datos-globales.diapo.fuente.ees': 'Fuente: INE',
  'datos-globales.diapo.fuente.ees.espana': 'Fuente: INE',
  'datos-globales.diapo.fuente.eurostat': 'Fuente: Eurostat',
  'datos-globales.diapo.fuente.idescat': 'Fuente: Idescat',
  'datos-globales.diapo.fuente.idescat.clima': 'Fuente: Idescat',
  'datos-globales.diapo.fuente.idescat.ocupados': 'Fuente: Idescat + Faro',
  'datos-globales.diapo.fuente.cambra': 'Fuente: ODEE y Cámara de Comercio + Faro',

  'datos-globales.diapo.empleo.tema': 'Empleo',
  'datos-globales.diapo.empleo.pregunta': '¿Cuánta gente trabaja en Cataluña, y en qué?',
  'datos-globales.diapo.empleo.respuesta.sube': '{millones} millones de personas, un {variacion} más que hace un año.',
  'datos-globales.diapo.empleo.respuesta.baja':
    '{millones} millones de personas, un {variacion} menos que hace un año.',
  'datos-globales.diapo.empleo.explicacion':
    'Pero el empleo no cambia igual en todos los trabajos. El grupo que más crece es «{sube}» ({masSube}); el que más cae, «{baja}» ({masBaja}).',
  'datos-globales.diapo.empleo.explicacion.neutra':
    'El empleo no cambia igual en todos los trabajos: unos grupos ganan personas ocupadas y otros las pierden.',
  'datos-globales.diapo.empleo.cambio': 'Cambio de las personas ocupadas en un año, por grupo de ocupación',
  'datos-globales.diapo.empleo.personas': '{cifra} personas',
  'datos-globales.diapo.empleo.tres.titulo': 'El empleo, por profesiones',
  'datos-globales.diapo.empleo.tres.lectura': 'Personas ocupadas en cada grupo de ocupación, de más a menos.',
  'datos-globales.diapo.empleo.estudios.titulo': '{universitarios} de cada 100 tienen estudios universitarios',
  'datos-globales.diapo.empleo.estudios.obligatoria': 'Hasta la ESO',
  'datos-globales.diapo.empleo.estudios.bachillerato': 'Bachillerato',
  'datos-globales.diapo.empleo.estudios.fp': 'Formación profesional',
  'datos-globales.diapo.empleo.estudios.universitarios': 'Universidad',
  'datos-globales.diapo.empleo.estudios.lectura': 'Estudios terminados de las personas ocupadas, de cada 100.',

  'datos-globales.diapo.contratacion.tema': 'Contratación',
  'datos-globales.diapo.contratacion.pregunta': '¿Cómo se contrata?',
  'datos-globales.diapo.contratacion.respuesta.temporales':
    '{millones} millones de contratos en un año: {indefinidos} de cada 100, indefinidos.',
  'datos-globales.diapo.contratacion.respuesta.indefinidos':
    '{millones} millones de contratos en un año, la mayoría indefinidos.',
  'datos-globales.diapo.contratacion.explicacion':
    'Los contratos temporales duraron {dias} días de media, y cada persona contratada firmó {porPersona} contratos en el año.',
  'datos-globales.diapo.contratacion.principal': 'Cómo son los contratos que se firman, de cada 100',
  'datos-globales.diapo.contratacion.tipo': 'Tipo de contrato',
  'datos-globales.diapo.contratacion.jornada': 'Jornada',
  'datos-globales.diapo.contratacion.indefinidos': 'Indefinidos',
  'datos-globales.diapo.contratacion.temporales': 'Temporales',
  'datos-globales.diapo.contratacion.completa': 'Completa',
  'datos-globales.diapo.contratacion.parcial': 'Parcial',
  'datos-globales.diapo.contratacion.personas.titulo': 'Más contratos que personas',
  'datos-globales.diapo.contratacion.contratos': 'Contratos firmados',
  'datos-globales.diapo.contratacion.personas': 'Personas contratadas',
  'datos-globales.diapo.contratacion.personas.lectura':
    'Muchas personas encadenan contratos: {porPersona} de media cada una en un año.',
  'datos-globales.diapo.contratacion.duracion.titulo': 'Un contrato temporal dura {dias} días',
  'datos-globales.diapo.contratacion.duracion.rotulo': 'Cada casilla es un mes del año',
  'datos-globales.diapo.contratacion.duracion.lectura': 'Duración media de los contratos temporales, sobre un año.',

  'datos-globales.diapo.salarios.tema': 'Salarios',
  'datos-globales.diapo.salarios.pregunta': '¿Cuánto se cobra?',
  'datos-globales.diapo.salarios.respuesta': '{media} brutos al año de media, y más cuantos más estudios.',
  'datos-globales.diapo.salarios.respuesta.neutra': '{media} brutos al año de media.',
  'datos-globales.diapo.salarios.explicacion':
    'Con una licenciatura, un máster o un doctorado se cobra {veces} veces lo que con estudios primarios.',
  'datos-globales.diapo.salarios.estudios': 'Salario medio bruto anual, según los estudios terminados',
  'datos-globales.diapo.salarios.nivel.primaria': 'Primaria',
  'datos-globales.diapo.salarios.nivel.secundaria-primera': 'ESO',
  'datos-globales.diapo.salarios.nivel.secundaria-segunda': 'Bachillerato o FP media',
  'datos-globales.diapo.salarios.nivel.fp-superior': 'FP superior',
  'datos-globales.diapo.salarios.nivel.grado': 'Grado',
  'datos-globales.diapo.salarios.nivel.master': 'Máster o doctorado',
  'datos-globales.diapo.salarios.edad.titulo': 'El salario sube con la edad',
  'datos-globales.diapo.salarios.edad.menos-25': 'Menos de 25',
  'datos-globales.diapo.salarios.edad.25-34': '25 a 34',
  'datos-globales.diapo.salarios.edad.35-44': '35 a 44',
  'datos-globales.diapo.salarios.edad.45-54': '45 a 54',
  'datos-globales.diapo.salarios.edad.55-mas': '55 o más',
  'datos-globales.diapo.salarios.edad.lectura':
    'Quien tiene menos de 25 años cobra {joven} de media; el conjunto, {media}.',
  'datos-globales.diapo.salarios.grupo.titulo': 'Según el trabajo, de {bajo} a {alto}',
  'datos-globales.diapo.salarios.grupo.lectura': 'Salario medio bruto anual en cada gran grupo de ocupación.',

  'datos-globales.diapo.evolucion.tema': 'Evolución',
  'datos-globales.diapo.evolucion.pregunta': '¿Mejora el empleo?',
  'datos-globales.diapo.evolucion.paro.titulo.estudios': 'Cuantos más estudios, menos paro',
  'datos-globales.diapo.evolucion.paro.titulo.neutro': 'El paro, según los estudios',
  'datos-globales.diapo.evolucion.paro.basicos': 'Obligatorios o menos',
  'datos-globales.diapo.evolucion.paro.medios': 'Bachillerato o FP de grado medio',
  'datos-globales.diapo.evolucion.paro.superiores': 'Universidad o FP superior',
  'datos-globales.diapo.evolucion.empleo10.respuesta.maximo':
    'Sí: en {anio}, el empleo alcanzó su nivel más alto de los últimos {anos} años.',
  'datos-globales.diapo.evolucion.empleo10.respuesta.maximo.decada':
    'Sí: en {anio}, el empleo alcanzó su nivel más alto de la última década.',
  'datos-globales.diapo.evolucion.empleo10.respuesta.sube': 'Sí: el empleo crece respecto al año anterior.',
  'datos-globales.diapo.evolucion.empleo10.respuesta.baja': 'No: el empleo baja respecto al año anterior.',
  'datos-globales.diapo.evolucion.empleo10.respuesta.igual': 'El empleo se mantiene respecto al año anterior.',
  'datos-globales.diapo.evolucion.empleo10.explicacion':
    'Trabajan {cifra} de cada 100 personas de 20 a 64 años, frente a {antes} en {desde}.',
  'datos-globales.diapo.evolucion.empleo10.explicacion.pandemia':
    'Trabajan {cifra} de cada 100 personas de 20 a 64 años, frente a {antes} en {desde}. Solo la pandemia, en 2020, frenó la subida.',
  'datos-globales.diapo.evolucion.antes.titulo.mas-menos': 'Desde {desde}, más personas con empleo y menos en paro',
  'datos-globales.diapo.evolucion.antes.titulo.mas-mas':
    'Desde {desde}, más personas con empleo, pero también más en paro',
  'datos-globales.diapo.evolucion.antes.titulo.menos-menos': 'Desde {desde}, menos personas con empleo y menos en paro',
  'datos-globales.diapo.evolucion.antes.titulo.menos-mas': 'Desde {desde}, menos personas con empleo y más en paro',
  'datos-globales.diapo.evolucion.antes.empleo': 'Personas con empleo',
  'datos-globales.diapo.evolucion.antes.paro': 'Personas en paro',
  'datos-globales.diapo.evolucion.antes.personas': '{cifra} personas',
  'datos-globales.diapo.evolucion.antes.millones': '{cifra} millones de personas',
  'datos-globales.diapo.evolucion.antes.lectura': 'Personas de 15 a 74 años, media de cada año.',
  'datos-globales.diapo.evolucion.paro.de100': 'de cada 100, en paro',
  'datos-globales.diapo.evolucion.paro.lectura':
    'De cada 100 personas que trabajan o buscan empleo con esos estudios, cuántas están en paro. De 15 a 74 años, {anio}.',
  'datos-globales.diapo.evolucion.empleo10.serie': 'Personas de 20 a 64 años con empleo, de cada 100',
  'datos-globales.diapo.evolucion.empleo10.pandemia': 'Pandemia',
  'datos-globales.diapo.evolucion.empleo10.maximo': 'Máximo',

  'datos-globales.diapo.empresas.tema': 'Empresas',
  'datos-globales.diapo.empresas.pregunta': '¿Cuántas empresas usan IA?',
  'datos-globales.diapo.empresas.respuesta.doble': '{cifra} de cada 100, más del doble que en {antes}.',
  'datos-globales.diapo.empresas.respuesta': '{cifra} de cada 100, más que en {antes}.',
  'datos-globales.diapo.empresas.explicacion.encima':
    'En Cataluña, las empresas de 10 o más personas que usan alguna tecnología de IA han pasado de {antes} de cada 100 en {anio} a {ahora}. Ya están por encima de la media europea ({ue}).',
  'datos-globales.diapo.empresas.explicacion':
    'En Cataluña, las empresas de 10 o más personas que usan alguna tecnología de IA han pasado de {antes} de cada 100 en {anio} a {ahora}. La media europea es {ue}.',
  'datos-globales.diapo.empresas.explicacion.sin-ue':
    'En Cataluña, las empresas de 10 o más personas que usan alguna tecnología de IA han pasado de {antes} de cada 100 en {anio} a {ahora}.',
  'datos-globales.diapo.empresas.principal': 'Empresas que usan IA, de cada 100',
  'datos-globales.diapo.empresas.europa.titulo.encima': 'Por encima de la media europea',
  'datos-globales.diapo.empresas.europa.titulo': 'Comparada con Europa',
  'datos-globales.diapo.empresas.europa.lectura': 'Empresas que usan IA, de cada 100.',
  'datos-globales.diapo.empresas.dentro.titulo': 'Dentro de la empresa, la usa sobre todo el personal cualificado',
  'datos-globales.diapo.empresas.dentro.cualificado': 'Personal cualificado',
  'datos-globales.diapo.empresas.dentro.directivos': 'Dirección',
  'datos-globales.diapo.empresas.dentro.poco': 'Personal poco cualificado',
  'datos-globales.diapo.empresas.dentro.lectura':
    'De cada 100 establecimientos, en cuántos usa la IA cada grupo de personas trabajadoras.',

  'datos-globales.diapo.uso.tema': 'Uso',
  'datos-globales.diapo.uso.pregunta': '¿Quién usa la IA para trabajar?',
  'datos-globales.diapo.uso.respuesta':
    '{cifra} de cada 100 personas, sobre todo en trabajos de oficina y profesionales.',
  'datos-globales.diapo.uso.respuesta.neutra': '{cifra} de cada 100 personas que usan internet.',
  'datos-globales.diapo.uso.explicacion':
    'Quien hace un trabajo no manual usa la IA generativa para trabajar {veces} veces más que quien hace un trabajo manual. Y entre quienes no la usan, {noSabe} de cada 100 dicen que no saben cómo.',
  'datos-globales.diapo.uso.explicacion.neutra':
    'Entre quienes no usan la IA generativa, {noSabe} de cada 100 dicen que no saben cómo.',
  'datos-globales.diapo.uso.principal': 'Usan la IA generativa para trabajar, de cada 100',
  'datos-globales.diapo.uso.tic': 'Personal TIC',
  'datos-globales.diapo.uso.europa.titulo': 'Comparada con Europa',
  'datos-globales.diapo.uso.europa.lectura':
    'Personas que usaron la IA generativa para trabajar, de cada 100 que usan internet.',
  'datos-globales.diapo.uso.frena.titulo': 'Lo que frena: {cifra} de cada 100 no saben cómo usarla',
  'datos-globales.diapo.uso.frena.todos': 'Todas las personas',
  'datos-globales.diapo.uso.frena.lectura':
    'De quienes usan internet y no usan la IA generativa, cuántos dan como motivo que no saben cómo.',
  'datos-globales.diapo.uso.cursos': 'Ver las {n} ofertas de formación gratuita de Faro',
  'datos-globales.diapo.uso.cursos.sin': 'Ver la formación gratuita de Faro',

  'datos-globales.diapo.exposicion.tema': 'Exposición',
  'datos-globales.diapo.exposicion.pregunta': '¿Qué trabajos están más expuestos a la IA?',
  'datos-globales.diapo.exposicion.respuesta': 'Los de oficina. Los trabajos manuales, casi nada.',
  'datos-globales.diapo.exposicion.respuesta.neutra': 'Depende mucho del trabajo.',
  'datos-globales.diapo.exposicion.explicacion':
    'Un trabajo está expuesto cuando la IA generativa puede hacer parte de sus tareas: no quiere decir que vaya a desaparecer. De las {grupos} ocupaciones de los empleos de oficina, {altos} están en los dos niveles más altos, y {maximo} en el más alto.',
  'datos-globales.diapo.exposicion.explicacion.neutra':
    'Un trabajo está expuesto cuando la IA generativa puede hacer parte de sus tareas: no quiere decir que vaya a desaparecer.',
  'datos-globales.diapo.exposicion.principal': 'Las ocupaciones de cada grupo, por nivel de exposición a la IA',
  'datos-globales.diapo.exposicion.nota':
    'Cada grupo reúne varias ocupaciones, cada una con su nivel. Pasa el ratón o toca un color para ver cuáles son.',
  'datos-globales.diapo.exposicion.grado.1': 'muy baja',
  'datos-globales.diapo.exposicion.grado.2': 'baja',
  'datos-globales.diapo.exposicion.grado.3': 'media',
  'datos-globales.diapo.exposicion.grado.4': 'alta',
  'datos-globales.diapo.exposicion.grado.5': 'muy alta',
  'datos-globales.diapo.exposicion.cartel.nivel': 'Exposición {grado} a la IA · nivel {nivel} de 5',
  'datos-globales.diapo.exposicion.cartel.una': '1 de sus {total} ocupaciones:',
  'datos-globales.diapo.exposicion.cartel.varias': '{n} de sus {total} ocupaciones:',
  'datos-globales.diapo.exposicion.boton.una':
    '{grupo}: 1 de sus {total} ocupaciones tiene una exposición {grado}. Ver cuál.',
  'datos-globales.diapo.exposicion.boton.varias':
    '{grupo}: {n} de sus {total} ocupaciones tienen una exposición {grado}. Ver cuáles.',
  'datos-globales.diapo.exposicion.cerrar': 'Cerrar',
  'datos-globales.diapo.exposicion.menos': 'Menos expuesto',
  'datos-globales.diapo.exposicion.mas': 'Más expuesto',
  'datos-globales.diapo.exposicion.nivel': 'Nivel {n}',
  'datos-globales.diapo.exposicion.niveles.titulo': 'La mayoría, poco expuestos: {parte} de cada 100',
  'datos-globales.diapo.exposicion.niveles.lectura':
    'Cuántos de los {total} grupos de ocupación hay en cada nivel de exposición, del 1 al 5.',
  'datos-globales.diapo.exposicion.empleo.titulo': 'Y la oficina es el grupo que más empleo pierde',
  'datos-globales.diapo.exposicion.empleo.total': 'Todo el empleo',
  'datos-globales.diapo.exposicion.empleo.lectura':
    'Cambio de las personas ocupadas en un año. Las dos cosas coinciden; los datos no prueban que una cause la otra.',

  'datos-globales.diapo.brecha.tema': 'Brecha de género',
  'datos-globales.diapo.brecha.pregunta': '¿Existe brecha de género?',
  'datos-globales.diapo.brecha.respuesta': 'Sí. La brecha de género llega también a la IA.',
  'datos-globales.diapo.brecha.respuesta.neutra': 'Mujeres y hombres no están en la misma situación.',
  'datos-globales.diapo.brecha.explicacion': 'Las mujeres están más expuestas a ella, la usan menos y cobran menos.',
  'datos-globales.diapo.brecha.principal': 'Mujeres y hombres, punto por punto',
  'datos-globales.diapo.brecha.puntos': '{cifra} puntos',
  'datos-globales.diapo.brecha.diferencia': 'La brecha',
  'datos-globales.diapo.brecha.lectura.igual': 'sin diferencia',
  'datos-globales.diapo.brecha.lectura.expuestas.mas': 'las mujeres están más expuestas',
  'datos-globales.diapo.brecha.lectura.expuestas.menos': 'las mujeres están menos expuestas',
  'datos-globales.diapo.brecha.lectura.usan.mas': 'las mujeres la usan más',
  'datos-globales.diapo.brecha.lectura.usan.menos': 'las mujeres la usan menos',
  'datos-globales.diapo.brecha.lectura.trabajo.mas': 'las mujeres la usan más',
  'datos-globales.diapo.brecha.lectura.trabajo.menos': 'las mujeres la usan menos',
  'datos-globales.diapo.brecha.lectura.salario.mas': 'las mujeres cobran más',
  'datos-globales.diapo.brecha.lectura.salario.menos': 'las mujeres cobran menos',
  'datos-globales.diapo.brecha.fila.expuestas': 'Trabajan en empleos expuestos a la IA',
  'datos-globales.diapo.brecha.fila.usan': 'Usan la IA generativa',
  'datos-globales.diapo.brecha.fila.trabajo': 'La usan para trabajar',
  'datos-globales.diapo.brecha.fila.salario': 'Salario medio bruto anual en España',
  'datos-globales.diapo.brecha.ambito.cambra': 'Fuente: ODEE y Cámara de Comercio',
  'datos-globales.diapo.brecha.ambito.idescat': 'Fuente: Idescat',
  'datos-globales.diapo.brecha.ambito.ine': 'Fuente: INE',
  'datos-globales.diapo.brecha.reparto.titulo': 'Solo {cifra} de cada 100 cargos de dirección son mujeres',
  'datos-globales.diapo.brecha.reparto.lectura':
    'De cada 100 personas ocupadas en cada grupo, cuántas son mujeres y cuántos son hombres.',
  'datos-globales.diapo.brecha.salario.parte': 'Salario de las mujeres',
  'datos-globales.diapo.brecha.salario.resto': 'Brecha con los hombres',
  'datos-globales.diapo.brecha.salario.titulo': 'Las mujeres cobran hasta un {maximo} menos que los hombres',
  'datos-globales.diapo.brecha.salario.lectura':
    'Salario de las mujeres en % del de los hombres, que es el 100 %, en los {n} trabajos con más diferencia, en España.',

  'datos-globales.diapo.salario.grupo.A': 'Dirección y gerencia',
  'datos-globales.diapo.salario.grupo.B': 'Profesionales de la salud y la enseñanza',
  'datos-globales.diapo.salario.grupo.C': 'Otros profesionales científicos e intelectuales',
  'datos-globales.diapo.salario.grupo.D': 'Técnicos y profesionales de apoyo',
  'datos-globales.diapo.salario.grupo.E': 'Oficina sin atención al público',
  'datos-globales.diapo.salario.grupo.F': 'Oficina con atención al público',
  'datos-globales.diapo.salario.grupo.G': 'Restauración y comercio',
  'datos-globales.diapo.salario.grupo.H': 'Salud y cuidado de personas',
  'datos-globales.diapo.salario.grupo.I': 'Protección y seguridad',
  'datos-globales.diapo.salario.grupo.J': 'Agricultura, ganadería y pesca',
  'datos-globales.diapo.salario.grupo.K': 'Oficios de la construcción',
  'datos-globales.diapo.salario.grupo.L': 'Oficios de la industria',
  'datos-globales.diapo.salario.grupo.M': 'Operadores y montadores',
  'datos-globales.diapo.salario.grupo.N': 'Conductores y maquinaria móvil',
  'datos-globales.diapo.salario.grupo.O': 'Servicios no cualificados',
  'datos-globales.diapo.salario.grupo.P': 'Peones',
  'datos-globales.diapo.salario.grupo.Q': 'Ocupaciones militares',

  // ---------- Dossier de la Unión Europea: lo que no puede decir lo mismo que Cataluña ----------
  'datos-globales.diapo-ue.millones': '{cifra} millones de personas',
  'datos-globales.diapo-ue.empleo.pregunta': '¿Cuánta gente trabaja en la UE, y en qué?',
  'datos-globales.diapo-ue.empleo.estudios.titulo': '{superiores} de cada 100 tienen estudios superiores',
  'datos-globales.diapo-ue.estudios.superiores': 'Estudios superiores',
  'datos-globales.diapo-ue.contratacion.respuesta':
    '{millones} millones de personas asalariadas: {indefinidos} de cada 100, indefinidos.',
  'datos-globales.diapo-ue.contratacion.explicacion':
    'Algo más de la mitad de los contratos temporales duran menos de un año. Y entre los jóvenes de 15 a 24 años, {jovenes} de cada 100 tienen un contrato temporal.',
  'datos-globales.diapo-ue.contratacion.explicacion.cifra':
    '{cifra} de cada 100 contratos temporales duran menos de un año. Y entre los jóvenes de 15 a 24 años, {jovenes} de cada 100 tienen un contrato temporal.',
  'datos-globales.diapo-ue.contratacion.principal': 'Cómo son los contratos, de cada 100',
  'datos-globales.diapo-ue.contratacion.jovenes.titulo': 'Entre los jóvenes, casi la mitad son temporales',
  'datos-globales.diapo-ue.contratacion.jovenes.titulo.cifra': 'Entre los jóvenes, {cifra} de cada 100 son temporales',
  'datos-globales.diapo-ue.contratacion.jovenes.lectura':
    'Asalariados con contrato temporal, de cada 100, según la edad.',
  'datos-globales.diapo-ue.contratacion.duracion.titulo': 'La mitad de los contratos temporales dura menos de un año',
  'datos-globales.diapo-ue.contratacion.duracion.titulo.meses':
    'La mitad de los contratos temporales dura menos de {meses} meses',
  'datos-globales.diapo-ue.contratacion.duracion.lectura':
    'Duración de los contratos temporales, sobre un año: la mitad dura menos que esto.',
  'datos-globales.diapo-ue.edad.15-24': 'De 15 a 24',
  'datos-globales.diapo-ue.edad.25-54': 'De 25 a 54',
  'datos-globales.diapo-ue.edad.55-64': 'De 55 a 64',
  'datos-globales.diapo-ue.salarios.explicacion':
    'Con estudios superiores se cobra {veces} veces lo que con estudios hasta la ESO.',
  'datos-globales.diapo-ue.salarios.edad.menos-30': 'Menos de 30',
  'datos-globales.diapo-ue.salarios.edad.30-49': '30 a 49',
  'datos-globales.diapo-ue.salarios.edad.50-mas': '50 o más',
  'datos-globales.diapo-ue.salarios.edad.lectura':
    'Quien tiene menos de 30 años cobra {joven} de media; el conjunto, {media}.',
  'datos-globales.diapo-ue.empresas.explicacion':
    'En la UE, las empresas de 10 o más personas que usan alguna tecnología de IA han pasado de {antes} de cada 100 en {anio} a {ahora}. Por países, de {maximo} en {mas} a {minimo} en {menos}.',
  'datos-globales.diapo-ue.empresas.explicacion.sola':
    'En la UE, las empresas de 10 o más personas que usan alguna tecnología de IA han pasado de {antes} de cada 100 en {anio} a {ahora}.',
  'datos-globales.diapo-ue.ue': 'Unión Europea',
  'datos-globales.diapo-ue.paises.titulo': 'Comparada con sus grandes países y con Cataluña',
  'datos-globales.diapo-ue.empresas.tamano.titulo': 'En las grandes empresas, más de la mitad',
  'datos-globales.diapo-ue.empresas.tamano.titulo.cifra': 'En las grandes empresas, {cifra} de cada 100',
  'datos-globales.diapo-ue.empresas.tamano.lectura':
    'Empresas que usan IA, de cada 100, según cuántas personas emplean.',
  'datos-globales.diapo-ue.tamano.10-49': 'De 10 a 49 personas',
  'datos-globales.diapo-ue.tamano.50-249': 'De 50 a 249',
  'datos-globales.diapo-ue.tamano.250': '250 o más',
  'datos-globales.diapo-ue.motivo.necesita': 'No la necesitan',
  'datos-globales.diapo-ue.motivo.no-sabe': 'No saben cómo usarla',
  'datos-globales.diapo-ue.motivo.no-sabia': 'No sabían que existía',
  'datos-globales.diapo-ue.motivo.privacidad': 'Les preocupa la privacidad',
  'datos-globales.diapo-ue.uso.frena.lectura':
    'De quienes no usan la IA generativa, cuántos dan cada motivo, de cada 100.',
  'datos-globales.diapo-ue.fuente.oit': 'Fuente: OIT + Faro',
  'datos-globales.diapo-ue.exposicion.empleo.titulo': 'Y la oficina pierde empleo',
  'datos-globales.diapo-ue.exposicion.empleo.titulo.no': 'Y la oficina no pierde empleo',
  'datos-globales.diapo-ue.brecha.fila.empleo': 'Tienen empleo (20 a 64 años)',
  'datos-globales.diapo-ue.brecha.fila.salario': 'Salario medio bruto anual',
  'datos-globales.diapo-ue.brecha.lectura.empleo.mas': 'más mujeres tienen empleo',
  'datos-globales.diapo-ue.brecha.lectura.empleo.menos': 'menos mujeres tienen empleo',
  'datos-globales.diapo-ue.brecha.lectura.salario.mas': 'las mujeres cobran más',
  'datos-globales.diapo-ue.brecha.lectura.salario.menos': 'las mujeres cobran menos',
  'datos-globales.diapo-ue.brecha.respuesta': 'Sí. La brecha de género llega también a la IA.',
  'datos-globales.diapo-ue.brecha.explicacion': 'Las mujeres tienen menos empleo, usan menos la IA y cobran menos.',
  'datos-globales.diapo-ue.brecha.salario.lectura':
    'Salario de las mujeres en % del de los hombres, que es el 100 %, en los {n} trabajos con más diferencia.',
  'datos-globales.ue.titulo': 'El trabajo y la IA en la Unión Europea',
  'datos-globales.ue.entradilla':
    'El trabajo en la Unión Europea y el impacto de la inteligencia artificial, en ocho preguntas. Con estadísticas oficiales.',
};
