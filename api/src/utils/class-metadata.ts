/**
 * Las listas cerradas de los metadatos de una clase (nivel educativo,
 * asignatura y provincia), las mismas que ofrecen las pantallas
 * (`app/app/utils/class-metadata.ts`): el valor guardado es la etiqueta en
 * castellano. Ámbito: España.
 *
 * La API no las impone al guardar una clase (lo hace el selector de la
 * pantalla); las usa al importar una clase de otra instalación o de
 * MyClassGame, para quitar lo que aquí no se puede elegir y decirlo en el
 * informe (`class_metadata_unknown`). Si cambia una lista de la pantalla,
 * cambia aquí: lo comprueba tests/utils/class-metadata-parity.test.ts.
 */

/** Nivel educativo (sistema español, todos los niveles). */
export const CLASS_EDUCATION_LEVELS = [
  'Educación Infantil',
  'Educación Primaria',
  'Educación Secundaria (ESO)',
  'Bachillerato',
  'FP Básica',
  'FP de Grado Medio',
  'FP de Grado Superior',
  'Enseñanzas universitarias',
  'Otras enseñanzas',
] as const

/** Asignatura genérica, para cuando no hay nivel y para «Otras enseñanzas». */
export const CLASS_SUBJECTS = [
  'Matemáticas',
  'Lengua y Literatura',
  'Lengua extranjera',
  'Lenguas clásicas (Latín / Griego)',
  'Ciencias de la Naturaleza',
  'Biología y Geología',
  'Física y Química',
  'Geografía e Historia',
  'Ciencias Sociales',
  'Economía',
  'Filosofía',
  'Tecnología',
  'Informática / TIC',
  'Educación Física',
  'Música',
  'Educación Artística y Plástica',
  'Religión / Valores',
  'Otra',
] as const

/** Las 26 familias profesionales de FP: el mismo catálogo para Básica, Medio y Superior. */
const FP_FAMILIES = [
  'Actividades Físicas y Deportivas',
  'Administración y Gestión',
  'Agraria',
  'Artes Gráficas',
  'Artes y Artesanías',
  'Comercio y Marketing',
  'Edificación y Obra Civil',
  'Electricidad y Electrónica',
  'Energía y Agua',
  'Fabricación Mecánica',
  'Hostelería y Turismo',
  'Imagen Personal',
  'Imagen y Sonido',
  'Industrias Alimentarias',
  'Industrias Extractivas',
  'Informática y Comunicaciones',
  'Instalación y Mantenimiento',
  'Madera, Mueble y Corcho',
  'Marítimo-Pesquera',
  'Química',
  'Sanidad',
  'Seguridad y Medio Ambiente',
  'Servicios Socioculturales y a la Comunidad',
  'Textil, Confección y Piel',
  'Transporte y Mantenimiento de Vehículos',
  'Vidrio y Cerámica',
  'Otra',
] as const

/** Asignaturas de cada nivel educativo (las claves, las de `CLASS_EDUCATION_LEVELS`). */
export const CLASS_SUBJECTS_BY_LEVEL: Readonly<Record<string, readonly string[]>> = {
  'Educación Infantil': [
    'Crecimiento en Armonía',
    'Descubrimiento y Exploración del Entorno',
    'Comunicación y Representación de la Realidad',
    'Lengua Extranjera',
    'Religión',
    'Otra',
  ],
  'Educación Primaria': [
    'Matemáticas',
    'Lengua Castellana y Literatura',
    'Lengua Cooficial y Literatura',
    'Lengua Extranjera',
    'Conocimiento del Medio Natural, Social y Cultural',
    'Ciencias de la Naturaleza',
    'Ciencias Sociales',
    'Educación Artística',
    'Educación Física',
    'Educación en Valores Cívicos y Éticos',
    'Religión',
    'Otra',
  ],
  'Educación Secundaria (ESO)': [
    'Matemáticas',
    'Lengua Castellana y Literatura',
    'Lengua Cooficial y Literatura',
    'Lengua Extranjera',
    'Biología y Geología',
    'Física y Química',
    'Geografía e Historia',
    'Tecnología y Digitalización',
    'Digitalización',
    'Educación Física',
    'Educación Plástica, Visual y Audiovisual',
    'Música',
    'Economía y Emprendimiento',
    'Latín',
    'Cultura Clásica',
    'Filosofía',
    'Educación en Valores Cívicos y Éticos',
    'Religión',
    'Otra',
  ],
  Bachillerato: [
    'Matemáticas',
    'Matemáticas Aplicadas a las Ciencias Sociales',
    'Lengua Castellana y Literatura',
    'Lengua Cooficial y Literatura',
    'Lengua Extranjera',
    'Filosofía',
    'Historia de la Filosofía',
    'Historia de España',
    'Historia del Arte',
    'Geografía',
    'Biología',
    'Geología y Ciencias Ambientales',
    'Física',
    'Química',
    'Física y Química',
    'Dibujo Técnico',
    'Tecnología e Ingeniería',
    'Economía',
    'Empresa y Diseño de Modelos de Negocio',
    'Latín',
    'Griego',
    'Literatura Universal',
    'Educación Física',
    'Música',
    'Artes Escénicas',
    'Otra',
  ],
  'FP Básica': FP_FAMILIES,
  'FP de Grado Medio': FP_FAMILIES,
  'FP de Grado Superior': FP_FAMILIES,
  'Enseñanzas universitarias': [
    'Artes y Humanidades',
    'Ciencias',
    'Ciencias de la Salud',
    'Ciencias Sociales y Jurídicas',
    'Ingeniería y Arquitectura',
    'Otra',
  ],
  'Otras enseñanzas': CLASS_SUBJECTS,
}

/** Las 50 provincias españolas. */
export const SPANISH_PROVINCES = [
  'A Coruña',
  'Álava',
  'Albacete',
  'Alicante',
  'Almería',
  'Asturias',
  'Ávila',
  'Badajoz',
  'Barcelona',
  'Bizkaia',
  'Burgos',
  'Cáceres',
  'Cádiz',
  'Cantabria',
  'Castellón',
  'Ciudad Real',
  'Córdoba',
  'Cuenca',
  'Gipuzkoa',
  'Girona',
  'Granada',
  'Guadalajara',
  'Huelva',
  'Huesca',
  'Illes Balears',
  'Jaén',
  'La Rioja',
  'Las Palmas',
  'León',
  'Lleida',
  'Lugo',
  'Madrid',
  'Málaga',
  'Murcia',
  'Navarra',
  'Ourense',
  'Palencia',
  'Pontevedra',
  'Salamanca',
  'Santa Cruz de Tenerife',
  'Segovia',
  'Sevilla',
  'Soria',
  'Tarragona',
  'Teruel',
  'Toledo',
  'Valencia',
  'Valladolid',
  'Zamora',
  'Zaragoza',
] as const

const LEVELS = new Set<string>(CLASS_EDUCATION_LEVELS)
const PROVINCES = new Set<string>(SPANISH_PROVINCES)
/** Todas las asignaturas que se pueden elegir con algún nivel (o sin ninguno). */
const ALL_SUBJECTS = new Set<string>([CLASS_SUBJECTS, ...Object.values(CLASS_SUBJECTS_BY_LEVEL)].flat())

export const isKnownEducationLevel = (value: string) => LEVELS.has(value)
export const isKnownProvince = (value: string) => PROVINCES.has(value)

/**
 * ¿Se puede elegir esta asignatura? Con un nivel de la lista, entre las de ese
 * nivel (las que ofrece la pantalla al editar la clase); sin él, entre todas.
 */
export function isKnownSubject(value: string, level: string | null): boolean {
  if (level !== null && LEVELS.has(level)) return CLASS_SUBJECTS_BY_LEVEL[level]!.includes(value)
  return ALL_SUBJECTS.has(value)
}
