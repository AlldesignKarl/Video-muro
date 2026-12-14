// Configuración general de la tablet. Edita aquí facciones, rangos, sueldos y el código penal.

try { process.loadEnvFile(); } catch { /* sin .env: se usan las variables del sistema */ }

const env = process.env;

// Dónde se guardan los datos:
//  - 'turso':    base de datos Turso (TURSO_DATABASE_URL + TURSO_AUTH_TOKEN). Gratis y sin tope de guardados:
//                cada cambio se guarda al momento y las copias del servidor se pasan solo lo que cambia.
//                Si están sus variables, se usa Turso aunque CRP_STORAGE diga otra cosa (salvo 'file' o 'dir').
//  - 'postgres': base de datos Postgres (Neon, Supabase...) con POSTGRES_URL o DATABASE_URL. La mejor opción en Vercel.
//  - 'blob':     Vercel Blob (BLOB_READ_WRITE_TOKEN). Funciona en Vercel sin configurar nada más.
//  - 'dir':      carpeta local compartida (SNAPSHOT_DIR), solo para pruebas.
//  - 'file':     archivo SQLite local (DATABASE_FILE). Para un servidor propio, Docker, Railway...
//  - 'redis':    Upstash Redis por REST (KV_REST_API_URL + KV_REST_API_TOKEN, o UPSTASH_REDIS_REST_*).
const postgresUrl = env.POSTGRES_URL || env.DATABASE_URL || '';
const redisUrl = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL || '';
const redisToken = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN || '';
// CRP_STORAGE obliga a usar uno en concreto (por ejemplo, si el proyecto tiene variables de un Redis que ya no existe).
const tursoUrl = env.TURSO_DATABASE_URL || env.LIBSQL_URL || '';
const STORAGES = ['turso', 'postgres', 'redis', 'blob', 'dir', 'file'];
const forced = STORAGES.includes(env.CRP_STORAGE) ? env.CRP_STORAGE : null;
const storage = tursoUrl && forced !== 'file' && forced !== 'dir' ? 'turso'
  : forced ? forced
  : postgresUrl ? 'postgres'
    : (redisUrl && redisToken) ? 'redis'
      : (env.BLOB_READ_WRITE_TOKEN || env.BLOB_STORE_ID) ? 'blob'
        : env.SNAPSHOT_DIR ? 'dir' : 'file';
// Vercel Blob tiene pocas operaciones gratis al mes (y se comparten con los demás proyectos de la cuenta):
// con Blob los cambios se agrupan y se guardan cada pocos segundos, y hay un tope mensual.
const frugal = storage === 'blob' || env.CRP_FRUGAL === 'true';
const vercelUrl = env.VERCEL_PROJECT_PRODUCTION_URL || env.VERCEL_URL;

export const SERVER_NAME = 'Castelldefels RP';

export const settings = {
  port: Number(env.PORT) || 3000,
  baseUrl: (env.CRP_BASE_URL || env.BASE_URL || (vercelUrl ? `https://${vercelUrl}` : `http://localhost:${Number(env.PORT) || 3000}`)).replace(/\/+$/, ''),
  discordClientId: env.CRP_DISCORD_CLIENT_ID || env.DISCORD_CLIENT_ID || '',
  discordClientSecret: env.CRP_DISCORD_CLIENT_SECRET || env.DISCORD_CLIENT_SECRET || '',
  ownerIds: (env.OWNER_DISCORD_IDS || '').split(',').map((s) => s.trim()).filter(Boolean),
  // Creador de la tablet (su ID de Discord): el único que ve y cambia la conexión con ER:LC y con
  // Discord. Ni los dueños con control total ni los moderadores pueden. CRP_CREATOR_IDS añade más (pruebas).
  creatorIds: ['1533825428513361973', ...(env.CRP_CREATOR_IDS || '').split(',').map((s) => s.trim()).filter(Boolean)],
  storage,
  tursoUrl,
  tursoToken: env.TURSO_AUTH_TOKEN || env.LIBSQL_AUTH_TOKEN || '',
  postgresUrl,
  redisUrl,
  redisToken,
  redisPrefix: env.CRP_REDIS_PREFIX || 'castelldefels-rp',
  snapshotDir: env.SNAPSHOT_DIR || '',
  databaseFile: storage === 'file' ? (env.DATABASE_FILE || './data/tablet.db') : `${env.TMPDIR || '/tmp'}/crp-tablet-${process.pid}.db`,
  // Cada cuánto (ms) se comprueba si otra instancia ha guardado cambios al leer datos.
  syncMs: Number(env.SYNC_MS) || (frugal ? 5 * 60 * 1000 : 1500),
  // Modo ahorro (Blob): los cambios se guardan juntos como mucho `flushMs` después de hacerse.
  frugal,
  flushMs: Number(env.FLUSH_MS) || 20000,
  // Tope de operaciones de la tablet al mes en modo ahorro. El plan gratuito de Vercel da
  // 2.000 escrituras y 10.000 lecturas al mes para TODA la cuenta; si se pasan, Vercel bloquea el almacén.
  maxWrites: Number(env.BLOB_MAX_WRITES) || 1200,
  maxReads: Number(env.BLOB_MAX_READS) || 6000,
  // Clave secreta para convertirse en propietario desde /auth/owner?key=...
  ownerKey: env.CRP_OWNER_KEY || env.OWNER_KEY || '',
  // Acceso provisional sin Discord (solo con un nombre). Por defecto, solo mientras Discord no esté configurado.
  guestLogin: env.GUEST_LOGIN ? env.GUEST_LOGIN === 'true'
    : !((env.CRP_DISCORD_CLIENT_ID || env.DISCORD_CLIENT_ID) && (env.CRP_DISCORD_CLIENT_SECRET || env.DISCORD_CLIENT_SECRET)),
  devLogin: env.DEV_LOGIN === 'true' && env.NODE_ENV !== 'production' && !env.VERCEL,
};

// Reglas de juego
export const rules = {
  maxFine: 25000,              // importe máximo de una sola multa (€)
  wantedFineThreshold: 25000,  // con MÁS de esto en multas sin pagar -> busca y captura automática
  salaryCooldownHours: 24,     // cada cuánto se puede cobrar el sueldo
  startingMoney: 2000,         // dinero con el que empieza cada ciudadano al sacarse el DNI
  maxArrestMonths: 300,
  maxTransfer: 100000,
  plateFee: 250,               // matricular un vehículo con matrícula aleatoria (€)
  customPlateFee: 1500,        // matrícula personalizada (€)
  maxVehicles: 6,              // vehículos por persona
  weaponMinAge: 21,            // edad mínima del personaje para una licencia de armas
  licensePoints: 12,           // puntos del carnet de conducir (los tiene cada personaje al empezar)
  licenseRecoveryFine: 1000,   // multa al quedarse sin puntos: al pagarla se recuperan todos
  examFee: 150,                // tasa del examen teórico del carnet (€)
  examQuestions: 10,           // preguntas por examen
  examPass: 8,                 // aciertos para aprobar
  examMinutes: 10,             // tiempo para contestar
  examRetryMinutes: 15,        // espera tras suspender
};
// Los personajes con DNI de antes del examen tienen el carnet convalidado.
export const DRIVING_EXAM_FROM = Number(process.env.DRIVING_EXAM_FROM) || Date.parse('2026-12-12T20:30:00Z');

// zone: 'police' da acceso a la Zona Policial, 'emergency' a la Zona de Emergencias, 'tow' a la Zona Grúa
// y 'hospital' al panel del Hospital de Viladecans (citas, pacientes e informes).
// service: tipo de aviso 112 que recibe esa facción en la Zona de Emergencias.
// El sueldo es por cada cobro (cada 24 h). Cuanto más alto el rango, más cobra.
export const FACTIONS = {
  civil: {
    name: 'Civil', short: 'CIV', zone: null, color: '#94a3b8', icon: 'user',
    ranks: [{ name: 'Desempleado', salary: 500 }],
  },
  policia_nacional: {
    name: 'Policía Nacional', short: 'CNP', zone: 'police', service: 'policia', color: '#2f6bff', icon: 'shield', logo: 'cnp',
    ranks: [
      { name: 'Policía', salary: 1200 },
      { name: 'Oficial de Policía', salary: 1400 },
      { name: 'Subinspector', salary: 1650 },
      { name: 'Inspector', salary: 1900 },
      { name: 'Inspector Jefe', salary: 2200 },
      { name: 'Comisario', salary: 2600 },
      { name: 'Comisario Principal', salary: 3000 },
    ],
  },
  mossos: {
    name: "Mossos d'Esquadra", short: 'ME', zone: 'police', service: 'policia', color: '#6366f1', icon: 'shield', logo: 'mossos',
    ranks: [
      { name: 'Mosso', salary: 1200 },
      { name: 'Caporal', salary: 1400 },
      { name: 'Sergent', salary: 1650 },
      { name: 'Sotsinspector', salary: 1900 },
      { name: 'Inspector', salary: 2200 },
      { name: 'Intendent', salary: 2600 },
      { name: 'Comissari', salary: 3000 },
    ],
  },
  policia_local: {
    name: 'Policía Local de Barcelona', short: 'GUB', zone: 'police', service: 'policia', color: '#0ea5e9', icon: 'shield', logo: 'gub',
    ranks: [
      { name: 'Agente', salary: 1100 },
      { name: 'Oficial', salary: 1300 },
      { name: 'Subinspector', salary: 1550 },
      { name: 'Inspector', salary: 1800 },
      { name: 'Intendente', salary: 2100 },
      { name: 'Comisario Jefe', salary: 2500 },
    ],
  },
  bomberos: {
    name: 'Bomberos', short: 'BOM', zone: 'emergency', service: 'bomberos', color: '#ef4444', icon: 'flame', logo: 'bombers',
    ranks: [
      { name: 'Bombero', salary: 1100 },
      { name: 'Cabo', salary: 1300 },
      { name: 'Sargento', salary: 1550 },
      { name: 'Suboficial', salary: 1800 },
      { name: 'Oficial', salary: 2100 },
      { name: 'Jefe de Bomberos', salary: 2500 },
    ],
  },
  sanitarios: {
    name: 'Sanitarios (SEM)', short: 'SEM', zone: 'emergency', service: 'sanitarios', color: '#f59e0b', icon: 'cross', logo: 'sem',
    ranks: [
      { name: 'Técnico en Emergencias', salary: 1050 },
      { name: 'Enfermero/a', salary: 1300 },
      { name: 'Médico/a', salary: 1650 },
      { name: 'Coordinador/a', salary: 2000 },
      { name: 'Jefe/a Médico', salary: 2400 },
    ],
  },
  hospital: {
    name: 'Hospital de Viladecans', short: 'HV', zone: 'hospital', color: '#10b981', icon: 'hospital',
    ranks: [
      { name: 'Celador/a', salary: 900 },
      { name: 'Técnico/a en Cuidados (TCAE)', salary: 1050 },
      { name: 'Enfermero/a', salary: 1350 },
      { name: 'Médico/a residente (MIR)', salary: 1600 },
      { name: 'Médico/a adjunto/a', salary: 2000 },
      { name: 'Jefe/a de servicio', salary: 2500 },
      { name: 'Director/a médico/a', salary: 3000 },
    ],
  },
  mecanico: {
    name: 'Taller y Grúa', short: 'GRÚA', zone: 'tow', service: 'grua', color: '#a855f7', icon: 'truck', logo: 'mapfre',
    ranks: [
      { name: 'Aprendiz', salary: 750 },
      { name: 'Mecánico/a · Gruista', salary: 950 },
      { name: 'Jefe/a de taller', salary: 1250 },
    ],
  },
  taxi: {
    name: 'Taxi', short: 'TAXI', zone: null, color: '#eab308', icon: 'car',
    ranks: [
      { name: 'Taxista', salary: 800 },
      { name: 'Jefe/a de flota', salary: 1050 },
    ],
  },
  empresa: {
    name: 'Empresa', short: 'EMP', zone: null, color: '#14b8a6', icon: 'briefcase',
    ranks: [
      { name: 'Empresario/a', salary: 50000 },
    ],
  },
  // Rol de mafia: solo el rol (en rojo), sin sueldo.
  mafia: {
    name: 'Mafia', short: 'MAF', zone: null, color: '#dc2626', icon: 'gun', noSalary: true,
    ranks: [
      { name: 'Mafioso/a', salary: 0 },
    ],
  },
};

export const SERVICES = {
  policia: { name: 'Policía', color: '#2f6bff', logo: 'cnp' },
  bomberos: { name: 'Bomberos', color: '#ef4444', logo: 'bombers' },
  sanitarios: { name: 'Sanitarios', color: '#f59e0b', logo: 'sem' },
  grua: { name: 'Grúa', color: '#a855f7', logo: 'mapfre' },
};

// Cargos del servidor (aparte del empleo): cobran este sueldo extra con cada nómina.
// Secciones (unidades) de cada cuerpo policial. Cada una tiene su gente, su jefe y sus propios canales.
// short = abreviatura que se usa en los indicativos (UPR-01, GAR-03...).
const sec = (short, name, color, icon, desc) => ({ short, name, color, icon, desc });
export const SECTIONS = {
  policia_nacional: {
    sc: sec('Z', 'Seguridad Ciudadana', '#2f6bff', 'car', 'Patrullas Z del 091: la primera respuesta en la calle.'),
    upr: sec('UPR', 'Unidad de Prevención y Reacción', '#f59e0b', 'siren', 'Patrullas de refuerzo y reacción rápida, en coche y en moto.'),
    uip: sec('UIP', 'Unidad de Intervención Policial', '#ef4444', 'shield', 'Antidisturbios: grandes eventos, manifestaciones y orden público.'),
    geo: sec('GEO', 'Grupo Especial de Operaciones', '#94a3b8', 'target', 'Rescate de rehenes, asaltos y operaciones de alto riesgo.'),
    pj: sec('PJ', 'Policía Judicial', '#a855f7', 'search', 'Investigación: UDEV, UDYCO, estupefacientes y crimen organizado.'),
    guias: sec('K9', 'Guías Caninos', '#22c55e', 'paw', 'Perros detectores de drogas, explosivos y búsqueda de personas.'),
    aerea: sec('HELI', 'Medios Aéreos', '#0ea5e9', 'heli', 'Helicóptero: persecuciones, búsquedas y vigilancia desde el aire.'),
    tedax: sec('TEDAX', 'TEDAX-NRBQ', '#eab308', 'alert', 'Desactivación de explosivos y amenazas químicas o biológicas.'),
  },
  mossos: {
    sc: sec('SC', 'Seguretat Ciutadana', '#6366f1', 'car', 'Patrulles de proximitat i primera resposta.'),
    arro: sec('ARRO', 'ARRO', '#f59e0b', 'siren', 'Àrea Regional de Recursos Operatius: reforç i reacció.'),
    brimo: sec('BRIMO', 'BRIMO', '#ef4444', 'shield', 'Brigada Mòbil: ordre públic.'),
    gei: sec('GEI', 'Grup Especial d\'Intervenció', '#94a3b8', 'target', 'Operacions d\'alt risc.'),
    transit: sec('TRÀNSIT', 'Trànsit', '#eab308', 'gauge', 'Carreteres, controls i accidents.'),
    inv: sec('INV', 'Investigació', '#a855f7', 'search', 'Investigació criminal.'),
  },
  policia_local: {
    upas: sec('UPAS', 'UPAS', '#0ea5e9', 'siren', 'Unitat de Policia Administrativa i de Seguretat: reforç i ordre.'),
    transit: sec('TRÀNSIT', 'Trànsit', '#eab308', 'gauge', 'Trànsit, atestats i controls.'),
    nocturna: sec('UNOC', 'Unitat Nocturna', '#6366f1', 'moon', 'Servei de nit i oci nocturn.'),
    motos: sec('MOTO', 'Motoristes', '#22c55e', 'bike', 'Patrulles en moto.'),
  },
};
// Emblema oficial de cada sección (public/img/logos/sec/*.png, sacados de Wikimedia Commons).
// Las que no tienen emblema propio publicado usan el logo de su cuerpo.
const SECTION_LOGOS = {
  policia_nacional: { sc: 'sec/cnp-sc', upr: 'sec/cnp-upr', uip: 'sec/cnp-uip', geo: 'sec/cnp-geo', pj: 'sec/cnp-pj', guias: 'sec/cnp-guias', aerea: 'sec/cnp-aerea', tedax: 'sec/cnp-tedax' },
};
const CORPS_LOGO = { policia_nacional: 'cnp', mossos: 'mossos', policia_local: 'gub' };
for (const [corps, list] of Object.entries(SECTIONS)) {
  for (const [key, def] of Object.entries(list)) def.logo = SECTION_LOGOS[corps]?.[key] || CORPS_LOGO[corps];
}
// Canales con los que empieza cada sección (el jefe puede crear más). readonly: solo escriben jefe y mandos.
export const SECTION_DEFAULT_CHANNELS = [
  { name: 'avisos', topic: 'Órdenes y avisos del jefe de sección', readonly: 1 },
  { name: 'general', topic: 'Charla de la sección', readonly: 0 },
  { name: 'operativos', topic: 'Coordinación de servicios y operativos', readonly: 0 },
];

export const STAFF_ROLES = {
  staff: { name: 'Staff', salary: 2500, color: '#38bdf8' },
  cofundador: { name: 'Cofundador', salary: 3500, color: '#a78bfa' },
  fundador: { name: 'Fundador', salary: 5000, color: '#f2b84b' },
};

// Radio conjunta: qué ayuda se puede pedir a cada servicio.
export const JOINT_HELP = {
  policia: ['Refuerzos', 'Asegurar la zona', 'Cortar el tráfico', 'Escolta', 'Persona agresiva', 'Otro'],
  sanitarios: ['Herido leve', 'Herido grave', 'Varios heridos', 'Agente herido', 'Traslado al hospital', 'Otro'],
  bomberos: ['Incendio', 'Excarcelación', 'Rescate', 'Fuga de gas o químicos', 'Limpieza de la calzada', 'Otro'],
  grua: ['Retirar vehículo', 'Vehículo accidentado', 'Vehículo incautado', 'Despejar la vía', 'Otro'],
};

// Vehículos: tipos que se pueden matricular.
// Infracciones de tráfico que quitan puntos (atajos para la policía; también puede poner otro motivo).
export const LICENSE_INFRACTIONS = [
  { title: 'Exceso de velocidad leve', points: 2 },
  { title: 'Exceso de velocidad grave', points: 4 },
  { title: 'Exceso de velocidad muy grave', points: 6 },
  { title: 'Saltarse un semáforo en rojo', points: 4 },
  { title: 'Saltarse un stop', points: 4 },
  { title: 'Uso del móvil al volante', points: 6 },
  { title: 'Sin cinturón o sin casco', points: 4 },
  { title: 'Adelantamiento peligroso', points: 4 },
  { title: 'No respetar un paso de peatones', points: 4 },
  { title: 'Circular en sentido contrario', points: 6 },
  { title: 'Conducción temeraria', points: 6 },
  { title: 'Conducir bajo los efectos del alcohol o drogas', points: 6 },
  { title: 'Huida de un control policial', points: 6 },
];

// Controles de alcoholemia (tasa en aire espirado, mg/l). Si da positivo se pone la multa
// y se quitan los puntos del tramo al momento; los tramos con «crime» son delito (arresto).
export const BREATH = {
  limit: 0.25,
  max: 1.5,
  tiers: [
    { key: 'negativo', from: 0, label: 'Negativo', color: '#22c55e', fine: 0, points: 0 },
    { key: 'leve', from: 0.25, label: 'Positivo', color: '#f59e0b', fine: 500, points: 4 },
    { key: 'grave', from: 0.51, label: 'Positivo grave', color: '#f97316', fine: 1000, points: 6 },
    { key: 'delito', from: 0.61, label: 'Delito contra la seguridad vial', color: '#ef4444', fine: 1000, points: 6, crime: true },
  ],
  refused: { key: 'negativa', label: 'Negativa a realizar la prueba', color: '#ef4444', fine: 1000, points: 6, crime: true },
};

// Denuncias: las pone cualquier ciudadano y llegan al canal de denuncias de la Zona Policial.
// Tablón de anuncios de la ciudad.
export const ADS = {
  days: 7,
  maxActive: 3,
  categories: {
    venta: { name: 'Se vende', icon: 'coins', color: '#22c55e' },
    compra: { name: 'Se busca', icon: 'search', color: '#38bdf8' },
    vehiculos: { name: 'Vehículos', icon: 'car', color: '#f59e0b' },
    inmuebles: { name: 'Casas y locales', icon: 'door', color: '#a855f7' },
    empleo: { name: 'Empleo', icon: 'briefcase', color: '#14b8a6' },
    servicios: { name: 'Servicios', icon: 'wrench', color: '#f97316' },
    eventos: { name: 'Eventos y quedadas', icon: 'calendar', color: '#ec4899' },
    otros: { name: 'Otros', icon: 'megaphone', color: '#94a3b8' },
  },
};

export const COMPLAINTS = {
  maxOpen: 5,
  categories: {
    robo: { name: 'Robo o hurto', icon: 'package', color: '#f59e0b' },
    agresion: { name: 'Agresión', icon: 'alert', color: '#ef4444' },
    amenazas: { name: 'Amenazas o acoso', icon: 'megaphone', color: '#f97316' },
    danos: { name: 'Daños o vandalismo', icon: 'wrench', color: '#a855f7' },
    estafa: { name: 'Estafa', icon: 'wallet', color: '#eab308' },
    trafico: { name: 'Tráfico o accidente', icon: 'car', color: '#38bdf8' },
    desaparicion: { name: 'Desaparición', icon: 'search', color: '#14b8a6' },
    armas: { name: 'Armas o drogas', icon: 'gun', color: '#dc2626' },
    agente: { name: 'Contra un agente', icon: 'shield', color: '#2f6bff' },
    otro: { name: 'Otro', icon: 'file', color: '#94a3b8' },
  },
  statuses: {
    pendiente: { name: 'Pendiente', icon: 'clock', color: '#f59e0b' },
    investigando: { name: 'En investigación', icon: 'search', color: '#3b82f6' },
    cerrada: { name: 'Cerrada', icon: 'check', color: '#22c55e' },
  },
};

export const VEHICLE_TYPES = ['Turismo', 'Todoterreno / SUV', 'Deportivo', 'Furgoneta', 'Pick-up', 'Moto', 'Camión'];

// Licencias de armas. Cada licencia autoriza UN arma concreta (y solo esa).
// license = clase de licencia (como en España): B armas cortas, D rifles de caza, E escopetas, F tiro deportivo.
export const LICENSE_CLASSES = {
  B: 'Licencia B · Armas cortas',
  D: 'Licencia D · Rifles de caza',
  E: 'Licencia E · Escopetas',
  F: 'Licencia F · Tiro deportivo',
};
export const WEAPONS = [
  { id: 'glock17', name: 'Glock 17', type: 'Pistola', license: 'B', price: 3500 },
  { id: 'm9', name: 'Beretta M9', type: 'Pistola', license: 'B', price: 3500 },
  { id: 'm1911', name: 'Colt M1911', type: 'Pistola', license: 'B', price: 4000 },
  { id: 'revolver', name: 'Revólver .357 Magnum', type: 'Revólver', license: 'B', price: 5000 },
  { id: 'deagle', name: 'Desert Eagle', type: 'Pistola', license: 'B', price: 8000 },
  { id: 'r870', name: 'Remington 870', type: 'Escopeta', license: 'E', price: 6000 },
  { id: 'rifle_caza', name: 'Rifle de caza de cerrojo', type: 'Rifle', license: 'D', price: 7500 },
  { id: 'ar15', name: 'AR-15 semiautomático', type: 'Rifle', license: 'F', price: 15000 },
];

// Código penal rápido: al elegir uno en la tablet se rellenan motivo, importe y meses.
// fine = multa sugerida (€), months = meses de prisión sugeridos (0 = no conlleva arresto).
export const PENAL_CODE = [
  { id: 'T1', group: 'Tráfico', title: 'Exceso de velocidad leve', fine: 300, months: 0 },
  { id: 'T2', group: 'Tráfico', title: 'Exceso de velocidad grave', fine: 800, months: 0 },
  { id: 'T3', group: 'Tráfico', title: 'Saltarse un semáforo en rojo', fine: 250, months: 0 },
  { id: 'T4', group: 'Tráfico', title: 'Estacionamiento indebido', fine: 100, months: 0 },
  { id: 'T5', group: 'Tráfico', title: 'Uso del móvil al volante', fine: 200, months: 0 },
  { id: 'T6', group: 'Tráfico', title: 'Conducir sin permiso', fine: 600, months: 0 },
  { id: 'T7', group: 'Tráfico', title: 'Conducción temeraria', fine: 1200, months: 5 },
  { id: 'T8', group: 'Tráfico', title: 'Conducir bajo los efectos del alcohol o drogas', fine: 1000, months: 6 },
  { id: 'T9', group: 'Tráfico', title: 'Huida de un control policial', fine: 3000, months: 10 },
  { id: 'O1', group: 'Orden público', title: 'Alteración del orden público', fine: 600, months: 0 },
  { id: 'O2', group: 'Orden público', title: 'Falta de respeto a la autoridad', fine: 800, months: 0 },
  { id: 'O3', group: 'Orden público', title: 'Desobediencia a la autoridad', fine: 1500, months: 5 },
  { id: 'O4', group: 'Orden público', title: 'Vandalismo / daños al mobiliario público', fine: 1200, months: 0 },
  { id: 'O5', group: 'Orden público', title: 'Llamada falsa al 112', fine: 1000, months: 0 },
  { id: 'P1', group: 'Patrimonio', title: 'Hurto', fine: 1000, months: 5 },
  { id: 'P2', group: 'Patrimonio', title: 'Robo de vehículo', fine: 2500, months: 12 },
  { id: 'P3', group: 'Patrimonio', title: 'Robo con violencia', fine: 5000, months: 20 },
  { id: 'P4', group: 'Patrimonio', title: 'Atraco a establecimiento', fine: 8000, months: 25 },
  { id: 'P5', group: 'Patrimonio', title: 'Atraco a banco / joyería', fine: 15000, months: 40 },
  { id: 'A1', group: 'Armas y drogas', title: 'Tenencia de arma blanca', fine: 1200, months: 0 },
  { id: 'A2', group: 'Armas y drogas', title: 'Tenencia ilícita de arma de fuego', fine: 5000, months: 18 },
  { id: 'A3', group: 'Armas y drogas', title: 'Tenencia de estupefacientes', fine: 2500, months: 6 },
  { id: 'A4', group: 'Armas y drogas', title: 'Tráfico de estupefacientes', fine: 10000, months: 30 },
  { id: 'V1', group: 'Personas', title: 'Agresión', fine: 2000, months: 10 },
  { id: 'V2', group: 'Personas', title: 'Agresión a un agente de la autoridad', fine: 6000, months: 25 },
  { id: 'V3', group: 'Personas', title: 'Secuestro', fine: 15000, months: 50 },
  { id: 'V4', group: 'Personas', title: 'Intento de homicidio', fine: 20000, months: 45 },
  { id: 'V5', group: 'Personas', title: 'Homicidio', fine: 25000, months: 60 },
  { id: 'V6', group: 'Personas', title: 'Evasión de la custodia policial', fine: 4000, months: 15 },
];

// Hospital de Viladecans: especialidades para pedir cita, tipos de informe y grupos sanguíneos.
// Permisos del personal por rango (0 = Celador/a ... 6 = Director/a médico/a):
//  - todos: ver citas y pacientes, confirmar o rechazar citas;
//  - desde reportRank (Enfermero/a): escribir informes y dar por atendida una cita;
//  - desde chiefRank (Jefe/a de servicio): borrar informes y anular tarjetas sanitarias.
export const HOSPITAL = {
  name: 'Hospital de Viladecans',
  reportRank: 2,
  chiefRank: 5,
  maxOpenAppointments: 3,
  specialties: [
    { id: 'general', name: 'Medicina general', icon: 'stetho', color: '#10b981' },
    { id: 'trauma', name: 'Traumatología', icon: 'bone', color: '#f59e0b' },
    { id: 'cardio', name: 'Cardiología', icon: 'heart', color: '#ef4444' },
    { id: 'cirugia', name: 'Cirugía', icon: 'scalpel', color: '#6366f1' },
    { id: 'mental', name: 'Psicología y salud mental', icon: 'brain', color: '#a855f7' },
    { id: 'derma', name: 'Dermatología', icon: 'user', color: '#ec4899' },
    { id: 'oftalmo', name: 'Oftalmología', icon: 'eye', color: '#0ea5e9' },
    { id: 'analisis', name: 'Análisis de sangre', icon: 'drop', color: '#dc2626' },
    { id: 'certificado', name: 'Revisión y certificado médico', icon: 'receipt', color: '#14b8a6' },
  ],
  reportKinds: {
    consulta: 'Consulta',
    urgencia: 'Urgencias',
    ingreso: 'Ingreso y alta',
    cirugia: 'Operación',
    certificado: 'Certificado médico',
    receta: 'Receta',
  },
  bloodTypes: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', '0+', '0-'],
  // Cómo sale el paciente del hospital (va en cada informe).
  outcomes: {
    alta: { name: 'Alta a domicilio', color: '#22c55e' },
    reposo: { name: 'Alta con reposo', color: '#84cc16' },
    revision: { name: 'Pendiente de revisión', color: '#0ea5e9' },
    ingreso: { name: 'Ingresado en planta', color: '#f59e0b' },
    uci: { name: 'Ingresado en UCI', color: '#ef4444' },
    traslado: { name: 'Trasladado a otro centro', color: '#a855f7' },
  },
};

export function factionOf(user) {
  return FACTIONS[user?.faction] || FACTIONS.civil;
}

export function rankOf(user) {
  const f = factionOf(user);
  const i = Math.min(Math.max(Number(user?.rank) || 0, 0), f.ranks.length - 1);
  return { index: i, ...f.ranks[i] };
}

// Lo que se manda al navegador (sin datos sensibles).
export function publicConfig() {
  return {
    serverName: SERVER_NAME, rules, factions: FACTIONS, services: SERVICES, penalCode: PENAL_CODE,
    vehicleTypes: VEHICLE_TYPES, weapons: WEAPONS, licenseClasses: LICENSE_CLASSES, jointHelp: JOINT_HELP, staffRoles: STAFF_ROLES, sections: SECTIONS,
    hospital: HOSPITAL, licenseInfractions: LICENSE_INFRACTIONS, breath: BREATH, complaints: COMPLAINTS,
    ads: ADS,
  };
}
