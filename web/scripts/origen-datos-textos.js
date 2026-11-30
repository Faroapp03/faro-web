// Los textos fijos del «Informe del origen de los datos» (origen-datos.html), en castellano y catalán: por cada tarjeta y
// cada bloque del informe laboral, su tipo de dato y tres párrafos (de dónde sale, qué hace Faro y cómo leerlo); y los
// apartados «Cómo calcula Faro», «Uso de la IA en Faro» y la leyenda de los sellos. Las tarjetas son fijas: cambia su
// resultado según la ocupación y las tareas, no su fuente ni su método. Redactados y comprobados contra el motor
// (src/presentacion/informe-breve, src/dominio) el 30/11/2026; si una tarjeta cambia de fuente o de método, se cambia
// aquí. El guion los empareja con cada tarjeta por su título (titulo_es o titulo_ca; «Quién trabaja…» tiene además un
// título alternativo).

export const TEXTOS_DEL_ORIGEN = Object.freeze({
  piezas: [
    {
      titulo_es: 'Qué indican los datos',
      titulo_ca: 'Què indiquen les dades',
      tipo_es: 'Síntesis elaborada por Faro',
      tipo_ca: 'Síntesi elaborada per Faro',
      sale_es:
        'De este mismo informe. El resumen reúne cuatro cifras, «Exposición total», «Uso de IA al trabajar», «Empleo» y «Contratación», y cada una conserva su fuente original: la OIT, el INE y el Observatori del Treball.',
      hace_es:
        'Redacta el resumen con reglas fijas, iguales para todas las personas, e indica si la nota de exposición procede de la OIT, de Faro IA o de ambas. La frase final es una síntesis de contexto que Faro elabora a partir de la evidencia publicada hasta 2026.',
      leer_es: 'Cada cifra del resumen se explica con detalle en el apartado de su tarjeta, más abajo.',
      sale_ca:
        'D’aquest mateix informe. El resum reuneix quatre xifres, «Exposició total», «Ús de la IA a la feina», «Ocupació» i «Contractació», i cadascuna conserva la seva font original: l’OIT, l’INE i l’Observatori del Treball.',
      hace_ca:
        'Redacta el resum amb regles fixes, iguals per a totes les persones, i indica si la nota d’exposició prové de l’OIT, de Faro IA o de totes dues. La frase final és una síntesi de context que Faro elabora a partir de l’evidència publicada fins al 2026.',
      leer_ca: 'Cada xifra del resum s’explica amb detall a l’apartat de la seva targeta, més avall.',
    },
    {
      titulo_es: 'Tareas más expuestas',
      titulo_ca: 'Tasques més exposades',
      tipo_es: 'Cálculo de Faro sobre datos de la OIT',
      tipo_ca: 'Càlcul de Faro sobre dades de l’OIT',
      sale_es:
        'Del índice de exposición a la IA generativa de la Organización Internacional del Trabajo (OIT), elaborado con el instituto NASK y publicado en 2025 (Working Paper 140). Para las tareas que el índice no puntúa, la nota la estima Faro IA con los mismos criterios.',
      hace_es:
        'Da a cada tarea una nota de 0 a 100 y cuenta como más expuestas las que alcanzan 60 puntos, que es el umbral de la exposición alta. El gráfico las compara con el total de tus tareas que tienen nota.',
      leer_es:
        'Es un recuento: todas las tareas pesan lo mismo, sea cual sea el tiempo que les dedicas. El tiempo se tiene en cuenta en «Exposición total».',
      sale_ca:
        'De l’índex d’exposició a la IA generativa de l’Organització Internacional del Treball (OIT), elaborat amb l’institut NASK i publicat el 2025 (Working Paper 140). Per a les tasques que l’índex no puntua, la nota l’estima Faro IA amb els mateixos criteris.',
      hace_ca:
        'Dona a cada tasca una nota de 0 a 100 i compta com a més exposades les que arriben a 60 punts, que és el llindar de l’exposició alta. El gràfic les compara amb el total de les teves tasques que tenen nota.',
      leer_ca:
        'És un recompte: totes les tasques pesen igual, sigui quin sigui el temps que hi dediques. El temps es té en compte a «Exposició total».',
    },
    {
      titulo_es: 'Tu grupo en Cataluña',
      titulo_ca: 'El teu grup a Catalunya',
      tipo_es: 'Estudio de ámbito catalán',
      tipo_ca: 'Estudi d’àmbit català',
      sale_es:
        'Del estudio «Impacte de la IA generativa sobre el mercat laboral» (2026), elaborado por el Observatori Dona, Empresa i Economia (ODEE) y la Cambra de Comerç de Barcelona para el conjunto de Cataluña.',
      hace_es:
        'Localiza el grupo al que pertenece tu ocupación en la Clasificación Nacional de Ocupaciones (CNO), que es el código de tres cifras que acompaña a la fuente, y muestra el nivel de exposición que el estudio le asigna en su propia escala. También indica cuántos grupos comparten ese mismo nivel.',
      leer_es:
        'Describe al conjunto de personas del grupo, no tu puesto concreto. Tus tareas, una por una, se valoran en «Tus tareas, una a una».',
      sale_ca:
        'De l’estudi «Impacte de la IA generativa sobre el mercat laboral» (2026), elaborat per l’Observatori Dona, Empresa i Economia (ODEE) i la Cambra de Comerç de Barcelona per al conjunt de Catalunya.',
      hace_ca:
        'Localitza el grup al qual pertany la teva ocupació a la Classificació Nacional d’Ocupacions (CNO), que és el codi de tres xifres que acompanya la font, i mostra el nivell d’exposició que l’estudi li assigna en la seva pròpia escala. També indica quants grups comparteixen aquest mateix nivell.',
      leer_ca:
        'Descriu el conjunt de persones del grup, no el teu lloc concret. Les teves tasques, una per una, es valoren a «Les teves tasques, una a una».',
    },
    {
      titulo_es: 'Exposición total',
      titulo_ca: 'Exposició total',
      tipo_es: 'Cálculo de Faro sobre datos de la OIT',
      tipo_ca: 'Càlcul de Faro sobre dades de l’OIT',
      sale_es:
        'De tres elementos: las notas por tarea del índice de la OIT (Working Paper 140, 2025), las estimaciones de Faro IA para las tareas que el índice no puntúa y el tiempo que indicaste para cada tarea.',
      hace_es:
        'Calcula una media ponderada por el tiempo: una tarea a la que dedicas mucho tiempo pesa 3; algo, 2, y poco, 1. El resultado se clasifica como exposición baja (menos de 40 puntos), media (de 40 a menos de 60) o alta (60 o más). El margen que lo acompaña va de la media de las notas mínimas a la media de las máximas.',
      leer_es:
        'Mide la exposición técnica de tus tareas a la IA, es decir, qué parte de su contenido podría realizar. No anticipa qué ocurrirá con tu empleo: su evolución se trata en la hoja «Tu mercado laboral».',
      sale_ca:
        'De tres elements: les notes per tasca de l’índex de l’OIT (Working Paper 140, 2025), les estimacions de Faro IA per a les tasques que l’índex no puntua i el temps que vas indicar per a cada tasca.',
      hace_ca:
        'Calcula una mitjana ponderada pel temps: una tasca a la qual dediques molt temps pesa 3; una mica, 2, i poc, 1. El resultat es classifica com a exposició baixa (menys de 40 punts), mitjana (de 40 a menys de 60) o alta (60 o més). El marge que l’acompanya va de la mitjana de les notes mínimes a la mitjana de les màximes.',
      leer_ca:
        'Mesura l’exposició tècnica de les teves tasques a la IA, és a dir, quina part del seu contingut podria fer. No anticipa què passarà amb la teva feina: la seva evolució es tracta al full «El teu mercat laboral».',
    },
    {
      titulo_es: 'Tus tareas, una a una',
      titulo_ca: 'Les teves tasques, una a una',
      tipo_es: 'Datos de la OIT y Faro IA',
      tipo_ca: 'Dades de l’OIT i Faro IA',
      sale_es:
        'Del índice de exposición a la IA generativa de la OIT (Working Paper 140, 2025) para las notas, y de tus respuestas para el tiempo de cada tarea.',
      hace_es:
        'Expresa cada nota de 0 a 100, ordena las tareas de mayor a menor exposición y las clasifica como exposición baja (menos de 40), media (de 40 a menos de 60) o alta (60 o más). Cuando el índice no puntúa una tarea, Faro IA estima su nota con los criterios de la OIT y la tarea lleva el sello «Faro IA».',
      leer_es:
        'La marca «Incierta» señala una estimación cuyas repeticiones dieron resultados alejados entre sí; conviene leerla con más cautela.',
      sale_ca:
        'De l’índex d’exposició a la IA generativa de l’OIT (Working Paper 140, 2025) per a les notes, i de les teves respostes per al temps de cada tasca.',
      hace_ca:
        'Expressa cada nota de 0 a 100, ordena les tasques de més a menys exposició i les classifica com a exposició baixa (menys de 40), mitjana (de 40 a menys de 60) o alta (60 o més). Quan l’índex no puntua una tasca, Faro IA n’estima la nota amb els criteris de l’OIT i la tasca porta el segell «Faro IA».',
      leer_ca:
        'La marca «Incerta» assenyala una estimació les repeticions de la qual van donar resultats allunyats entre si; convé llegir-la amb més cautela.',
    },
    {
      titulo_es: 'Uso de IA al trabajar',
      titulo_ca: 'Ús de la IA a la feina',
      tipo_es: 'Cálculo de Faro sobre datos del INE',
      tipo_ca: 'Càlcul de Faro sobre dades de l’INE',
      sale_es:
        'De la Encuesta sobre Equipamiento y Uso de Tecnologías de Información y Comunicación en los Hogares (TIC-H) del Instituto Nacional de Estadística (INE), en la edición que acompaña a la fuente. Recoge a las personas ocupadas de 16 a 74 años que usaron IA generativa por motivos de trabajo en los últimos tres meses.',
      hace_es:
        'Calcula el porcentaje con los microdatos de la encuesta para el grupo de ocupaciones más próximo al tuyo: el de Cataluña cuando reúne respuestas suficientes y, si no, el de España. Los dos números que siguen a la fuente (por ejemplo, 34–44) son el margen de la encuesta, con un nivel de confianza del 95 %.',
      leer_es:
        'Refleja lo que declaran las personas encuestadas de todo un grupo de ocupaciones, no el uso que se hace en tu puesto.',
      sale_ca:
        'De l’Enquesta sobre Equipament i Ús de Tecnologies de la Informació i de la Comunicació a les Llars (TIC-H) de l’Institut Nacional d’Estadística (INE), en l’edició que acompanya la font. Recull les persones ocupades de 16 a 74 anys que van fer servir IA generativa per motius de feina en els últims tres mesos.',
      hace_ca:
        'Calcula el percentatge amb les microdades de l’enquesta per al grup d’ocupacions més pròxim al teu: el de Catalunya quan reuneix prou respostes i, si no, el d’Espanya. Els dos números que segueixen la font (per exemple, 34–44) són el marge de l’enquesta, amb un nivell de confiança del 95 %.',
      leer_ca:
        'Reflecteix el que declaren les persones enquestades de tot un grup d’ocupacions, no l’ús que se’n fa al teu lloc de treball.',
    },
    {
      titulo_es: 'Cambios al usar IA',
      titulo_ca: 'Canvis en usar IA',
      tipo_es: 'Estudio europeo',
      tipo_ca: 'Estudi europeu',
      sale_es:
        'De la encuesta sobre competencias en IA («AI skills survey», 2024) del Cedefop, el Centro Europeo para el Desarrollo de la Formación Profesional, realizada en 11 países de la Unión Europea.',
      hace_es:
        'Reproduce tres resultados de la encuesta entre las personas que usaban IA en su trabajo: cuántas trabajaban más rápido, cuántas asumieron tareas nuevas o distintas y cuántas vieron que la IA asumía tareas completas.',
      leer_es: 'Es un dato de contexto europeo, el mismo para todas las ocupaciones.',
      sale_ca:
        'De l’enquesta sobre competències en IA («AI skills survey», 2024) del Cedefop, el Centre Europeu per al Desenvolupament de la Formació Professional, feta a 11 països de la Unió Europea.',
      hace_ca:
        'Reprodueix tres resultats de l’enquesta entre les persones que feien servir IA a la feina: quantes treballaven més de pressa, quantes van assumir tasques noves o diferents i quantes van veure que la IA assumia tasques completes.',
      leer_ca: 'És una dada de context europeu, la mateixa per a totes les ocupacions.',
    },
    {
      titulo_es: 'IA según la plantilla',
      titulo_ca: 'IA segons la plantilla',
      tipo_es: 'Dato oficial europeo',
      tipo_ca: 'Dada oficial europea',
      sale_es:
        'De Eurostat, la oficina estadística de la Unión Europea: conjunto de datos «Uso de la inteligencia artificial en las empresas» (código isoc_eb_ai), año 2025, para el conjunto de la UE.',
      hace_es:
        'Reproduce el porcentaje de empresas que usan IA en dos tamaños de plantilla: de 10 a 49 personas y de 250 o más.',
      leer_es: 'Describe empresas, no personas, y es un dato de contexto común a todas las ocupaciones.',
      sale_ca:
        'D’Eurostat, l’oficina estadística de la Unió Europea: conjunt de dades «Ús de la intel·ligència artificial a les empreses» (codi isoc_eb_ai), any 2025, per al conjunt de la UE.',
      hace_ca:
        'Reprodueix el percentatge d’empreses que fan servir IA en dues mides de plantilla: de 10 a 49 persones i de 250 o més.',
      leer_ca: 'Descriu empreses, no persones, i és una dada de context comuna a totes les ocupacions.',
    },
    {
      titulo_es: 'Exposición por sexo',
      titulo_ca: 'Exposició per sexe',
      tipo_es: 'Estudio de ámbito catalán',
      tipo_ca: 'Estudi d’àmbit català',
      sale_es:
        'Del estudio «Impacte de la IA generativa sobre el mercat laboral» (2026), del ODEE y la Cambra de Comerç de Barcelona, referido a Cataluña; la tarjeta cita los años 2021–2022.',
      hace_es:
        'Reproduce dos resultados del estudio: la proporción de mujeres y la de hombres ocupados en empleos de exposición media o alta, según la escala del propio estudio.',
      leer_es: 'Es un dato del conjunto de Cataluña, común a todas las ocupaciones.',
      sale_ca:
        'De l’estudi «Impacte de la IA generativa sobre el mercat laboral» (2026), de l’ODEE i la Cambra de Comerç de Barcelona, referit a Catalunya; la targeta cita els anys 2021–2022.',
      hace_ca:
        'Reprodueix dos resultats de l’estudi: la proporció de dones i la d’homes ocupats en feines d’exposició mitjana o alta, segons l’escala del mateix estudi.',
      leer_ca: 'És una dada del conjunt de Catalunya, comuna a totes les ocupacions.',
    },
    {
      titulo_es: 'Uso de IA por sexo',
      titulo_ca: 'Ús de la IA per sexe',
      tipo_es: 'Dato oficial',
      tipo_ca: 'Dada oficial',
      sale_es:
        'Del Instituto de Estadística de Cataluña (Idescat): Encuesta de TIC en los hogares 2025, tabla 3.4.1, elaborada a partir de la encuesta TIC-H del INE.',
      hace_es:
        'Reproduce el porcentaje de mujeres y de hombres que usaron IA generativa para trabajar, entre quienes usaban internet. El gráfico lo muestra con un decimal y la frase, redondeado.',
      leer_es: 'Es un dato del conjunto de Cataluña, común a todas las ocupaciones.',
      sale_ca:
        'De l’Institut d’Estadística de Catalunya (Idescat): Enquesta de TIC a les llars 2025, taula 3.4.1, elaborada a partir de l’enquesta TIC-H de l’INE.',
      hace_ca:
        'Reprodueix el percentatge de dones i d’homes que van fer servir IA generativa per treballar, entre les persones que feien servir internet. El gràfic el mostra amb un decimal i la frase, arrodonit.',
      leer_ca: 'És una dada del conjunt de Catalunya, comuna a totes les ocupacions.',
    },
    {
      titulo_es: 'IA en tareas largas',
      titulo_ca: 'IA en tasques llargues',
      tipo_es: 'Prueba de laboratorio publicada',
      tipo_ca: 'Prova de laboratori publicada',
      sale_es:
        'De OSWorld 2.0, una prueba publicada en arXiv en 2026 que comprueba si los sistemas de IA completan 108 tareas de varios pasos en un ordenador.',
      hace_es:
        'Toma el resultado del sistema con mejor marca: la proporción de tareas que completó por entero con un máximo de 500 pasos, redondeada al entero.',
      leer_es:
        'Mide un entorno de laboratorio, no un puesto de trabajo real; es un dato de contexto común a todas las ocupaciones.',
      sale_ca:
        'D’OSWorld 2.0, una prova publicada a arXiv el 2026 que comprova si els sistemes d’IA completen 108 tasques de diversos passos en un ordinador.',
      hace_ca:
        'Pren el resultat del sistema amb millor marca: la proporció de tasques que va completar del tot amb un màxim de 500 passos, arrodonida a l’enter.',
      leer_ca:
        'Mesura un entorn de laboratori, no un lloc de treball real; és una dada de context comuna a totes les ocupacions.',
    },
    {
      titulo_es: 'Tus tareas menos expuestas',
      titulo_ca: 'Les teves tasques menys exposades',
      tipo_es: 'Cálculo de Faro sobre datos de la OIT',
      tipo_ca: 'Càlcul de Faro sobre dades de l’OIT',
      sale_es:
        'De las mismas notas de «Tus tareas, una a una»: el índice de la OIT (Working Paper 140, 2025) y las estimaciones de Faro IA.',
      hace_es:
        'Destaca las dos tareas con la nota más baja, siempre que el informe reúna al menos tres tareas con nota, e indica si esas notas proceden de la OIT, de Faro IA o de ambas.',
      leer_es: 'La nota exacta de cada tarea figura en «Tus tareas, una a una».',
      sale_ca:
        'De les mateixes notes de «Les teves tasques, una a una»: l’índex de l’OIT (Working Paper 140, 2025) i les estimacions de Faro IA.',
      hace_ca:
        'Destaca les dues tasques amb la nota més baixa, sempre que l’informe reuneixi almenys tres tasques amb nota, i indica si aquestes notes provenen de l’OIT, de Faro IA o de totes dues.',
      leer_ca: 'La nota exacta de cada tasca figura a «Les teves tasques, una a una».',
    },
    {
      titulo_es: 'Lo que la IA no hace por ti',
      titulo_ca: 'El que la IA no fa per tu',
      tipo_es: 'Texto de orientación de Faro',
      tipo_ca: 'Text d’orientació de Faro',
      sale_es:
        'Es un texto de orientación elaborado por Faro, común a todas las ocupaciones, redactado con IA y revisado después.',
      hace_es:
        'Resume tres funciones que siguen en manos de las personas: revisar lo que produce la IA, atender los casos que se salen de lo habitual y decidir qué se hace y quién responde. Lleva el sello «IA · redactado con IA».',
      leer_es: 'Son pautas generales de orientación, no una valoración de tu puesto.',
      sale_ca:
        'És un text d’orientació elaborat per Faro, comú a totes les ocupacions, redactat amb IA i revisat després.',
      hace_ca:
        'Resumeix tres funcions que continuen en mans de les persones: revisar el que produeix la IA, atendre els casos que surten de l’habitual i decidir què es fa i qui en respon. Porta el segell «IA · redactat amb IA».',
      leer_ca: 'Són pautes generals d’orientació, no una valoració del teu lloc de treball.',
    },
    {
      titulo_es: 'Contratación',
      titulo_ca: 'Contractació',
      tipo_es: 'Dato oficial',
      tipo_ca: 'Dada oficial',
      sale_es:
        'Del Observatori del Treball i Model Productiu de la Generalitat de Catalunya, estadística «Treball per ocupacions»: personas contratadas en Cataluña en los últimos doce meses.',
      hace_es:
        'Toma el recuento del grupo de ocupaciones al que pertenece la tuya (suma varios grupos cuando tu ocupación abarca más de uno) y lo compara con el año anterior. Indica «Sube» o «Baja» cuando el cambio llega al 1 % y «Estable» cuando queda por debajo.',
      leer_es: 'Cuenta las personas contratadas en el conjunto del grupo de ocupaciones.',
      sale_ca:
        'De l’Observatori del Treball i Model Productiu de la Generalitat de Catalunya, estadística «Treball per ocupacions»: persones contractades a Catalunya en els últims dotze mesos.',
      hace_ca:
        'Pren el recompte del grup d’ocupacions al qual pertany la teva (en suma diversos quan la teva ocupació n’abasta més d’un) i el compara amb l’any anterior. Indica «Puja» o «Baixa» quan el canvi arriba a l’1 % i «Estable» quan queda per sota.',
      leer_ca: 'Compta les persones contractades en el conjunt del grup d’ocupacions.',
    },
    {
      titulo_es: 'Búsqueda laboral',
      titulo_ca: 'Cerca laboral',
      tipo_es: 'Cálculo de Faro sobre datos oficiales',
      tipo_ca: 'Càlcul de Faro sobre dades oficials',
      sale_es:
        'Del Observatori del Treball i Model Productiu de la Generalitat de Catalunya: personas contratadas y personas demandantes de empleo no ocupadas en Cataluña, en los mismos doce meses.',
      hace_es:
        'Divide las personas contratadas entre las demandantes y lo expresa por cada 100 (por ejemplo, 18 / 100). El valor de hace un año se obtiene con las variaciones anuales que publica la fuente, y la tarjeta indica «Sube» o «Baja» cuando el cambio llega al 1 %.',
      leer_es:
        'Relaciona dos recuentos de personas distintas: es una referencia del mercado, no la probabilidad de que tú encuentres empleo.',
      sale_ca:
        'De l’Observatori del Treball i Model Productiu de la Generalitat de Catalunya: persones contractades i persones demandants d’ocupació no ocupades a Catalunya, en els mateixos dotze mesos.',
      hace_ca:
        'Divideix les persones contractades entre les demandants i ho expressa per cada 100 (per exemple, 18 / 100). El valor de fa un any s’obté amb les variacions anuals que publica la font, i la targeta indica «Puja» o «Baixa» quan el canvi arriba a l’1 %.',
      leer_ca:
        'Relaciona dos recomptes de persones diferents: és una referència del mercat, no la probabilitat que tu trobis feina.',
    },
    {
      titulo_es: 'Empleo',
      titulo_ca: 'Ocupació',
      tipo_es: 'Cálculo de Faro sobre datos del INE',
      tipo_ca: 'Càlcul de Faro sobre dades de l’INE',
      sale_es:
        'De la Encuesta de Población Activa (EPA) del Instituto Nacional de Estadística (INE): personas ocupadas en Cataluña en el gran grupo de ocupaciones al que pertenece la tuya.',
      hace_es:
        'Calcula la media de los cuatro últimos trimestres publicados, redondeada a la centena, y la compara con la misma media de un año antes. Cuando la EPA no ofrece el dato, la tarjeta utiliza el censo anual de población (Idescat e INE) y lo indica en la fuente.',
      leer_es: 'La EPA es una encuesta por muestreo; por eso la variación se presenta como un porcentaje orientativo.',
      sale_ca:
        'De l’Enquesta de Població Activa (EPA) de l’Institut Nacional d’Estadística (INE): persones ocupades a Catalunya en el gran grup d’ocupacions al qual pertany la teva.',
      hace_ca:
        'Calcula la mitjana dels quatre últims trimestres publicats, arrodonida a la centena, i la compara amb la mateixa mitjana d’un any abans. Quan l’EPA no ofereix la dada, la targeta fa servir el cens anual de població (Idescat i INE) i ho indica a la font.',
      leer_ca: 'L’EPA és una enquesta per mostreig; per això la variació es presenta com un percentatge orientatiu.',
    },
    {
      titulo_es: 'Salario',
      titulo_ca: 'Salari',
      tipo_es: 'Dato oficial',
      tipo_ca: 'Dada oficial',
      sale_es:
        'De la Encuesta Anual de Estructura Salarial (EAES) del INE: ganancia media anual por persona trabajadora en España, en el grupo de ocupaciones que incluye la tuya.',
      hace_es:
        'Con las cifras del INE, calcula la variación respecto al año anterior y la diferencia entre la ganancia media de las mujeres y la de los hombres. Indica «Sube» o «Baja» cuando el cambio llega al 1 %.',
      leer_es:
        'Es una media de toda España para un grupo amplio de ocupaciones; un salario concreto puede ser distinto.',
      sale_ca:
        'De l’Enquesta Anual d’Estructura Salarial (EAES) de l’INE: guany mitjà anual per persona treballadora a Espanya, en el grup d’ocupacions que inclou la teva.',
      hace_ca:
        'Amb les xifres de l’INE, calcula la variació respecte a l’any anterior i la diferència entre el guany mitjà de les dones i el dels homes. Indica «Puja» o «Baixa» quan el canvi arriba a l’1 %.',
      leer_ca: 'És una mitjana de tot Espanya per a un grup ampli d’ocupacions; un salari concret pot ser diferent.',
    },
    {
      titulo_es: 'Total de contratos por año',
      titulo_ca: 'Total de contractes per any',
      tipo_es: 'Dato oficial y cálculo de Faro',
      tipo_ca: 'Dada oficial i càlcul de Faro',
      sale_es:
        'Del Observatori del Treball i Model Productiu de la Generalitat de Catalunya: contratos indefinidos y temporales firmados en Cataluña en el grupo de tu ocupación, en periodos de doce meses.',
      hace_es:
        'Toma el último periodo directamente de la fuente y reconstruye los anteriores, señalados con asterisco o con el sello «Cálculo de Faro», para ofrecer la serie completa. También calcula la variación respecto al periodo anterior y la distancia al máximo de la serie.',
      leer_es: 'Cuenta contratos firmados, no personas: una misma persona puede firmar varios contratos en un año.',
      sale_ca:
        'De l’Observatori del Treball i Model Productiu de la Generalitat de Catalunya: contractes indefinits i temporals signats a Catalunya en el grup de la teva ocupació, en períodes de dotze mesos.',
      hace_ca:
        'Pren l’últim període directament de la font i reconstrueix els anteriors, assenyalats amb asterisc o amb el segell «Càlcul de Faro», per oferir la sèrie completa. També calcula la variació respecte al període anterior i la distància al màxim de la sèrie.',
      leer_ca: 'Compta contractes signats, no persones: una mateixa persona pot signar diversos contractes en un any.',
    },
    {
      titulo_es: 'Dónde se contrata',
      titulo_ca: 'On es contracta',
      tipo_es: 'Dato oficial',
      tipo_ca: 'Dada oficial',
      sale_es:
        'Del Observatori del Treball i Model Productiu de la Generalitat de Catalunya: contratos firmados en el último año en cada comarca de Cataluña, en el grupo de tu ocupación.',
      hace_es:
        'Calcula cuántos de cada 100 contratos corresponden a cada comarca, destaca las cinco con más contratos y agrupa las demás en «Resto de comarcas». El bloque se muestra cuando hay al menos 100 contratos en doce meses.',
      leer_es: 'Cuenta contratos firmados, no personas.',
      sale_ca:
        'De l’Observatori del Treball i Model Productiu de la Generalitat de Catalunya: contractes signats l’últim any a cada comarca de Catalunya, en el grup de la teva ocupació.',
      hace_ca:
        'Calcula quants de cada 100 contractes corresponen a cada comarca, destaca les cinc amb més contractes i agrupa les altres a «Resta de comarques». El bloc es mostra quan hi ha almenys 100 contractes en dotze mesos.',
      leer_ca: 'Compta contractes signats, no persones.',
    },
    {
      titulo_es: 'Contratos por mes',
      titulo_ca: 'Contractes per mes',
      tipo_es: 'Dato oficial',
      tipo_ca: 'Dada oficial',
      sale_es:
        'Del Observatori del Treball i Model Productiu de la Generalitat de Catalunya: contratos firmados cada mes en Cataluña en el grupo de tu ocupación, durante los doce meses que indica la fuente (primer y último mes, en formato año-mes).',
      hace_es:
        'Presenta la serie mensual (suma varios grupos cuando tu ocupación abarca más de uno) y destaca el mes con más contratos y el mes con menos.',
      leer_es: 'Cuenta contratos firmados, no personas; sirve para ver en qué meses del año se contrata más.',
      sale_ca:
        'De l’Observatori del Treball i Model Productiu de la Generalitat de Catalunya: contractes signats cada mes a Catalunya en el grup de la teva ocupació, durant els dotze mesos que indica la font (primer i últim mes, en format any-mes).',
      hace_ca:
        'Presenta la sèrie mensual (en suma diversos grups quan la teva ocupació n’abasta més d’un) i destaca el mes amb més contractes i el mes amb menys.',
      leer_ca: 'Compta contractes signats, no persones; serveix per veure en quins mesos de l’any es contracta més.',
    },
    {
      titulo_es: 'Tipos de contrato',
      titulo_ca: 'Tipus de contracte',
      tipo_es: 'Dato oficial',
      tipo_ca: 'Dada oficial',
      sale_es:
        'Del Observatori del Treball i Model Productiu de la Generalitat de Catalunya: contratos firmados en Cataluña en el grupo de tu ocupación, en el periodo de doce meses que indica la fuente.',
      hace_es:
        'Obtiene el porcentaje de contratos temporales como la diferencia hasta 100 a partir del porcentaje de indefinidos que publica la fuente, que también aporta la duración media de los temporales, en días.',
      leer_es: 'Describe los contratos firmados en el periodo, no la situación de todas las personas que ya trabajan.',
      sale_ca:
        'De l’Observatori del Treball i Model Productiu de la Generalitat de Catalunya: contractes signats a Catalunya en el grup de la teva ocupació, en el període de dotze mesos que indica la font.',
      hace_ca:
        'Obté el percentatge de contractes temporals com la diferència fins a 100 a partir del percentatge d’indefinits que publica la font, que també aporta la durada mitjana dels temporals, en dies.',
      leer_ca: 'Descriu els contractes signats en el període, no la situació de totes les persones que ja treballen.',
    },
    {
      titulo_es: 'Empleo por sector',
      titulo_ca: 'Ocupació per sector',
      tipo_es: 'Cálculo de Faro sobre datos del INE',
      tipo_ca: 'Càlcul de Faro sobre dades de l’INE',
      sale_es:
        'De los Censos de Población y Viviendas 2021 del INE, con fecha de referencia 1 de enero de 2021: personas ocupadas de 16 o más años en Cataluña, según la actividad del establecimiento donde trabajan.',
      hace_es:
        'Muestra tres sectores de actividad del grupo de tu ocupación (el código CNO que acompaña a la fuente) y agrupa el resto en «Otros sectores», calculado como la diferencia hasta 100. Cada cifra suma las cuatro provincias catalanas, que el INE publica con un ajuste de hasta 12 personas por dato para proteger el secreto estadístico.',
      leer_es: 'Describe cómo se repartía el grupo de ocupaciones entre sectores en 2021.',
      sale_ca:
        'Dels Censos de Població i Habitatges 2021 de l’INE, amb data de referència 1 de gener de 2021: persones ocupades de 16 anys o més a Catalunya, segons l’activitat de l’establiment on treballen.',
      hace_ca:
        'Mostra tres sectors d’activitat del grup de la teva ocupació (el codi CNO que acompanya la font) i agrupa la resta a «Altres sectors», calculat com la diferència fins a 100. Cada xifra suma les quatre províncies catalanes, que l’INE publica amb un ajust de fins a 12 persones per dada per protegir el secret estadístic.',
      leer_ca: 'Descriu com es repartia el grup d’ocupacions entre sectors el 2021.',
    },
    {
      titulo_es: 'Quién trabaja en tu ocupación',
      titulo_ca: 'Qui treballa en la teva ocupació',
      titulo_alternativo_es: 'Quién trabaja en información y recepción',
      titulo_alternativo_ca: 'Qui treballa en informació i recepció',
      tipo_es: 'Dato oficial',
      tipo_ca: 'Dada oficial',
      sale_es:
        'Del censo anual de población del Instituto de Estadística de Cataluña (Idescat) y del Censo de Población 2021 del INE: personas ocupadas en Cataluña en el grupo de tu ocupación.',
      hace_es:
        'Expresa cada rasgo (mujeres, menores de 30 años, 55 años o más y estudios universitarios) como personas de cada 100, redondeadas al entero. La proporción de mujeres procede del censo más reciente disponible; la edad y los estudios, del Censo 2021.',
      leer_es: 'Describe al conjunto de personas del grupo de ocupaciones.',
      sale_ca:
        'Del cens anual de població de l’Institut d’Estadística de Catalunya (Idescat) i del Cens de Població 2021 de l’INE: persones ocupades a Catalunya en el grup de la teva ocupació.',
      hace_ca:
        'Expressa cada tret (dones, menors de 30 anys, 55 anys o més i estudis universitaris) com a persones de cada 100, arrodonides a l’enter. La proporció de dones prové del cens més recent disponible; l’edat i els estudis, del Cens 2021.',
      leer_ca: 'Descriu el conjunt de persones del grup d’ocupacions.',
    },
    {
      titulo_es: 'IA en las empresas',
      titulo_ca: 'IA a les empreses',
      tipo_es: 'Dato oficial',
      tipo_ca: 'Dada oficial',
      sale_es:
        'De la Encuesta sobre el uso de TIC y del comercio electrónico en las empresas, del INE: empresas de Cataluña con conexión a internet y 10 o más personas en plantilla, en el trimestre que indica la fuente (por ejemplo, 2026-T1).',
      hace_es: 'Presenta, con dos decimales, el porcentaje de esas empresas que usa al menos una tecnología de IA.',
      leer_es: 'Describe empresas, no personas, y es un dato de contexto común a todas las ocupaciones.',
      sale_ca:
        'De l’Enquesta sobre l’ús de TIC i del comerç electrònic a les empreses, de l’INE: empreses de Catalunya amb connexió a internet i 10 persones o més en plantilla, en el trimestre que indica la font (per exemple, 2026-T1).',
      hace_ca:
        'Presenta, amb dos decimals, el percentatge d’aquestes empreses que fa servir almenys una tecnologia d’IA.',
      leer_ca: 'Descriu empreses, no persones, i és una dada de context comuna a totes les ocupacions.',
    },
    {
      titulo_es: 'Ofertas que piden IA',
      titulo_ca: 'Ofertes que demanen IA',
      tipo_es: 'Estudio internacional',
      tipo_ca: 'Estudi internacional',
      sale_es:
        'Del informe «Global AI Jobs Barometer 2026» de PwC y Lightcast, con datos de España (página 5), elaborado a partir de anuncios de empleo de varios portales.',
      hace_es:
        'Reproduce el número de ofertas que pedían conocimientos de IA en 2024 y en 2025, y su proporción en 2025: unas 4 de cada 100 ofertas analizadas.',
      leer_es: 'Refleja los anuncios que analizó el estudio y es un dato de contexto común a todas las ocupaciones.',
      sale_ca:
        'De l’informe «Global AI Jobs Barometer 2026» de PwC i Lightcast, amb dades d’Espanya (pàgina 5), elaborat a partir d’anuncis de feina de diversos portals.',
      hace_ca:
        'Reprodueix el nombre d’ofertes que demanaven coneixements d’IA el 2024 i el 2025, i la seva proporció el 2025: unes 4 de cada 100 ofertes analitzades.',
      leer_ca:
        'Reflecteix els anuncis que va analitzar l’estudi i és una dada de context comuna a totes les ocupacions.',
    },
    {
      titulo_es: 'IA en la gestión',
      titulo_ca: 'IA en la gestió',
      tipo_es: 'Dato oficial europeo',
      tipo_ca: 'Dada oficial europea',
      sale_es:
        'De Eurostat, conjunto de datos «Uso de la inteligencia artificial en las empresas» (isoc_eb_ai): indicador de IA en tareas de gestión (E_AI_PBAM), para España y empresas de 10 o más personas, años 2023 a 2025.',
      hace_es: 'Reproduce los tres porcentajes anuales y redondea el más reciente en la frase de lectura.',
      leer_es: 'Describe empresas de toda España y es un dato de contexto común a todas las ocupaciones.',
      sale_ca:
        'D’Eurostat, conjunt de dades «Ús de la intel·ligència artificial a les empreses» (isoc_eb_ai): indicador d’IA en tasques de gestió (E_AI_PBAM), per a Espanya i empreses de 10 persones o més, anys 2023 a 2025.',
      hace_ca: 'Reprodueix els tres percentatges anuals i arrodoneix el més recent a la frase de lectura.',
      leer_ca: 'Descriu empreses de tot Espanya i és una dada de context comuna a totes les ocupacions.',
    },
  ],
  como_calcula_faro_es: [
    {
      titulo: 'La nota de cada tarea',
      texto:
        'Faro parte del índice de exposición a la IA generativa de la OIT, elaborado con NASK (Working Paper 140, 2025), que puntúa tareas de cada ocupación de 0 (la IA no puede hacerla) a 100 (podría hacerla entera). Cuando una tarea tuya corresponde a una del índice, recibe esa nota; en las demás, Faro IA la estima con los criterios de la OIT. La adaptación y la traducción son responsabilidad exclusiva de Faro, sin intervención ni aval de la OIT.',
    },
    {
      titulo: 'La nota total y los niveles',
      texto:
        'La nota total es la media de tus tareas con nota, ponderada por el tiempo: mucho pesa 3, algo pesa 2 y poco pesa 1. Faro la clasifica como exposición baja por debajo de 40 puntos, media de 40 a menos de 60 y alta desde 60.',
    },
    {
      titulo: 'Los márgenes',
      texto:
        'La OIT obtiene cada nota con dos modelos, y el margen de una tarea va de la más baja a la más alta de ambas. El margen de la nota total aplica la misma media ponderada a los mínimos y a los máximos. Expresa la distancia entre dos estimaciones; en las encuestas, el margen es el intervalo del 95 %.',
    },
    {
      titulo: 'La confianza de la nota total',
      texto:
        'Faro contrasta tu ocupación con otros métodos publicados de medida de la exposición y cuenta cuántos la sitúan en el mismo tercio que la OIT: con tres o más métodos, la confianza es alta si coinciden 8 de cada 10, media desde 6 de cada 10 y baja por debajo. Un margen superior a 20 puntos la limita a media; con menos de tres métodos es media, o baja si el margen supera esos 20 puntos. Es baja siempre que más de un tercio de tu tiempo corresponda a tareas sin nota.',
    },
    {
      titulo: 'La confianza de encuestas y pruebas',
      texto:
        'En las encuestas, la confianza depende de la amplitud del margen: alta hasta 10 puntos, media hasta 25 y baja a partir de ahí. La prueba OSWorld se presenta siempre con confianza media por tratarse de un ensayo de laboratorio.',
    },
    {
      titulo: 'Estimaciones y traducciones con IA',
      texto:
        'Faro IA estima la nota de las tareas que el índice de la OIT no puntúa, con sus criterios y con tareas ya puntuadas como referencia; esas tareas llevan el sello «Faro IA». Las tareas del índice, publicadas en inglés, se traducen y resumen con IA. Las cifras oficiales, las medias, los márgenes y los niveles se obtienen con reglas fijas de cálculo.',
    },
    {
      titulo: 'Sumas, cocientes y redondeos',
      texto:
        'Faro suma los grupos de ocupaciones cuando tu ocupación abarca varios, calcula variaciones anuales, cocientes y restos con las cifras de cada fuente y redondea para facilitar la lectura. En los recuentos indica «Sube» o «Baja» a partir de un cambio del 1 % y «Estable» por debajo.',
    },
  ],
  como_calcula_faro_ca: [
    {
      titulo: 'La nota de cada tasca',
      texto:
        'Faro parteix de l’índex d’exposició a la IA generativa de l’OIT, elaborat amb NASK (Working Paper 140, 2025), que puntua tasques de cada ocupació de 0 (la IA no la pot fer) a 100 (la podria fer sencera). Quan una tasca teva correspon a una de l’índex, rep aquesta nota; en les altres, Faro IA l’estima amb els criteris de l’OIT. L’adaptació i la traducció són responsabilitat exclusiva de Faro, sense intervenció ni aval de l’OIT.',
    },
    {
      titulo: 'La nota total i els nivells',
      texto:
        'La nota total és la mitjana de les teves tasques amb nota, ponderada pel temps: molt pesa 3, una mica pesa 2 i poc pesa 1. Faro la classifica com a exposició baixa per sota de 40 punts, mitjana de 40 a menys de 60 i alta a partir de 60.',
    },
    {
      titulo: 'Els marges',
      texto:
        'L’OIT obté cada nota amb dos models, i el marge d’una tasca va de la més baixa a la més alta de totes dues. El marge de la nota total aplica la mateixa mitjana ponderada als mínims i als màxims. Expressa la distància entre dues estimacions; a les enquestes, el marge és l’interval del 95 %.',
    },
    {
      titulo: 'La confiança de la nota total',
      texto:
        'Faro contrasta la teva ocupació amb altres mètodes publicats de mesura de l’exposició i compta quants la situen al mateix terç que l’OIT: amb tres mètodes o més, la confiança és alta si hi coincideixen 8 de cada 10, mitjana a partir de 6 de cada 10 i baixa per sota. Un marge superior a 20 punts la limita a mitjana; amb menys de tres mètodes és mitjana, o baixa si el marge supera aquests 20 punts. És baixa sempre que més d’un terç del teu temps correspongui a tasques sense nota.',
    },
    {
      titulo: 'La confiança d’enquestes i proves',
      texto:
        'A les enquestes, la confiança depèn de l’amplitud del marge: alta fins a 10 punts, mitjana fins a 25 i baixa a partir d’aquí. La prova OSWorld es presenta sempre amb confiança mitjana perquè és un assaig de laboratori.',
    },
    {
      titulo: 'Estimacions i traduccions amb IA',
      texto:
        'Faro IA estima la nota de les tasques que l’índex de l’OIT no puntua, amb els seus criteris i amb tasques ja puntuades com a referència; aquestes tasques porten el segell «Faro IA». Les tasques de l’índex, publicades en anglès, es tradueixen i es resumeixen amb IA. Les xifres oficials, les mitjanes, els marges i els nivells s’obtenen amb regles fixes de càlcul.',
    },
    {
      titulo: 'Sumes, quocients i arrodoniments',
      texto:
        'Faro suma els grups d’ocupacions quan la teva ocupació n’inclou diversos, calcula variacions anuals, quocients i restes amb les xifres de cada font i arrodoneix per facilitar la lectura. En els recomptes indica «Puja» o «Baixa» a partir d’un canvi de l’1 % i «Estable» per sota.',
    },
  ],
  uso_de_la_ia_es: [
    {
      titulo: 'Qué elabora la IA',
      texto:
        'La IA traduce y resume las tareas del índice de la OIT que Faro usa como referencia y estima la nota de las tareas que el índice no puntúa, con los criterios de la OIT. También redactó el texto «Lo que la IA no hace por ti», revisado después, y en algunos casos propone el grupo de ocupaciones, que tú confirmas.',
    },
    {
      titulo: 'Qué se obtiene con reglas fijas',
      texto:
        'Las cifras oficiales proceden directamente de sus fuentes. Los cálculos de Faro (medias, cocientes, restos, niveles, márgenes y confianza) y el resumen «Qué indican los datos» siguen reglas fijas, iguales para todas las personas.',
    },
    {
      titulo: 'Registro y modelos',
      texto:
        'Cada informe registra qué partes se elaboran con IA y cuáles proceden de datos oficiales, de reglas de Faro o de tus respuestas. Ese registro identifica la intervención de la IA sin especificar el modelo que traduce, estima o redacta. Para comparar textos por su parecido, los datos de Faro declaran los modelos text-embedding-3-small y EmbeddingGemma 2.',
    },
    {
      titulo: 'Cómo leer lo elaborado con IA',
      texto:
        'Una nota estimada por la IA es una aproximación: se presenta con su margen, con el sello «Faro IA» y, cuando sus repeticiones difieren, con la marca «Incierta». La IA puede equivocarse, y las cifras describen grupos de personas: orientan, sin predecir tu caso ni evaluarte.',
    },
  ],
  uso_de_la_ia_ca: [
    {
      titulo: 'Què elabora la IA',
      texto:
        'La IA tradueix i resumeix les tasques de l’índex de l’OIT que Faro fa servir com a referència i estima la nota de les tasques que l’índex no puntua, amb els criteris de l’OIT. També va redactar el text «El que la IA no fa per tu», revisat després, i en alguns casos proposa el grup d’ocupacions, que tu confirmes.',
    },
    {
      titulo: 'Què s’obté amb regles fixes',
      texto:
        'Les xifres oficials provenen directament de les seves fonts. Els càlculs de Faro (mitjanes, quocients, restes, nivells, marges i confiança) i el resum «Què indiquen les dades» segueixen regles fixes, iguals per a totes les persones.',
    },
    {
      titulo: 'Registre i models',
      texto:
        'Cada informe registra quines parts s’elaboren amb IA i quines provenen de dades oficials, de regles de Faro o de les teves respostes. Aquest registre identifica la intervenció de la IA sense especificar el model que tradueix, estima o redacta. Per comparar textos per la seva semblança, les dades de Faro declaren els models text-embedding-3-small i EmbeddingGemma 2.',
    },
    {
      titulo: 'Com llegir el que s’elabora amb IA',
      texto:
        'Una nota estimada per la IA és una aproximació: es presenta amb el seu marge, amb el segell «Faro IA» i, quan les seves repeticions difereixen, amb la marca «Incerta». La IA es pot equivocar, i les xifres descriuen grups de persones: orienten, sense predir el teu cas ni avaluar-te.',
    },
  ],
  leyenda_sellos_es: [
    {
      sello: 'TÚ',
      explicacion: 'Lo que indicaste tú: tus tareas y el tiempo que dedicas a cada una.',
    },
    {
      sello: 'DATO OFICIAL',
      explicacion:
        'Cifra publicada por un organismo público de estadística o de empleo, como el INE, el Idescat o el Observatori del Treball.',
    },
    {
      sello: 'ESTUDIO',
      explicacion: 'Resultado de un estudio o de una prueba publicados, como el índice de la OIT o la prueba OSWorld.',
    },
    {
      sello: 'CÁLCULO DE FARO',
      explicacion: 'Cifra que Faro obtiene a partir de otras: medias, sumas, cocientes, restos o series reconstruidas.',
    },
    {
      sello: 'FARO IA',
      explicacion:
        'Nota de una tarea estimada por Faro IA con los criterios de la OIT, cuando el índice de la OIT no la puntúa.',
    },
    {
      sello: 'IA',
      explicacion: 'Texto redactado con IA o propuesta de la IA.',
    },
  ],
  leyenda_sellos_ca: [
    {
      sello: 'TU',
      explicacion: 'El que vas indicar tu: les teves tasques i el temps que dediques a cadascuna.',
    },
    {
      sello: 'DADA OFICIAL',
      explicacion:
        'Xifra publicada per un organisme públic d’estadística o d’ocupació, com l’INE, l’Idescat o l’Observatori del Treball.',
    },
    {
      sello: 'ESTUDI',
      explicacion: 'Resultat d’un estudi o d’una prova publicats, com l’índex de l’OIT o la prova OSWorld.',
    },
    {
      sello: 'CÀLCUL DE FARO',
      explicacion: 'Xifra que Faro obté a partir d’altres: mitjanes, sumes, quocients, restes o sèries reconstruïdes.',
    },
    {
      sello: 'FARO IA',
      explicacion:
        'Nota d’una tasca estimada per Faro IA amb els criteris de l’OIT, quan l’índex de l’OIT no la puntua.',
    },
    {
      sello: 'IA',
      explicacion: 'Text redactat amb IA o proposta de la IA.',
    },
  ],
});
