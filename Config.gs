/**
 * @OnlyCurrentDoc
 * Configuración global, constantes, normalización y sanitizadores.
 * Todas las funciones y símbolos internos terminan en `_` para no exponerse por google.script.run.
 */

// ==========================================
// MODO DEBUG / IMPERSONACIÓN FAIL-SAFE
// Solo tiene efecto si el llamante real es el desplegador (realEmail === effectiveEmail).
// Debe permanecer en `false` y vacío en producción.
// ==========================================
const DEV_IMPERSONATE_ENABLED_ = false;
const DEV_IMPERSONATE_EMAIL_ = '';

const APP_NAME_ = 'GameDev Peer Review';
const APP_VERSION_ = 'v2.0';
const APP_REPO_URL_ = 'https://github.com/pfelipm/gamedev-peer-review';
const APP_AUTHOR_NAME_ = 'Pablo Felip';
const APP_AUTHOR_HANDLE_ = '@pfelipm';
const APP_AUTHOR_URL_ = 'https://pablofelip.online/sobre-mi/';

const SHEET_NAMES_ = Object.freeze({
  CONFIG: 'Config',
  TEACHERS: 'Profesorado',
  STUDENTS: 'Estudiantes',
  GROUPS: 'Grupos',
  QUESTIONS: 'Preguntas',
  RESPONSES: 'Respuestas',
  AUDIT: 'Auditoría'
});

const DEFAULT_CONFIG_ = Object.freeze({
  surveyActive: false,
  showFeedback: false,
  allowSelfEval: false,
  requireSelfEval: false,
  highlightTeacherFeedback: false,
  showClassAverage: false,
  structureLocked: false,
  maintenanceMode: false,
  maintenanceMessage: 'La aplicación está temporalmente en mantenimiento. Vuelve a intentarlo en unos minutos.',
  appTitle: 'Peer Review · Playtesting',
  appSubtitle: 'Evaluación entre pares de proyectos',
  primaryColor: '#4f46e5',
  privacyUrl: '',
  blacklist: '',
  allowedDomains: ''
});

const TEACHER_EDITABLE_CONFIG_KEYS_ = Object.freeze([
  'surveyActive',
  'showFeedback',
  'allowSelfEval',
  'requireSelfEval',
  'highlightTeacherFeedback',
  'showClassAverage',
  'structureLocked'
]);

const ADMIN_EDITABLE_CONFIG_KEYS_ = Object.freeze([
  'maintenanceMode',
  'maintenanceMessage',
  'appTitle',
  'appSubtitle',
  'primaryColor',
  'privacyUrl',
  'blacklist',
  'allowedDomains'
]);

const BOOLEAN_CONFIG_KEYS_ = Object.freeze([
  'surveyActive',
  'showFeedback',
  'allowSelfEval',
  'requireSelfEval',
  'highlightTeacherFeedback',
  'showClassAverage',
  'structureLocked',
  'maintenanceMode'
]);

const CACHE_CONFIG_ = Object.freeze({
  CONFIG_TTL_SEC: 300,
  ADMIN_TTL_SEC: 60,
  DIALOG_TOKEN_TTL_SEC: 1800,
  CONFIG_EPOCH_KEY: 'cfg_epoch_v1',
  CONFIG_PREFIX: 'cfg_data_v1_',
  ADMIN_PREFIX: 'adm_auth_v1_',
  DIALOG_PREFIX: 'dlg_'
});

const LIMITS_ = Object.freeze({
  LOCK_TIMEOUT_MS: 15000,
  MAX_TEXT_LENGTH: 4000,
  MAX_SHORT_TEXT: 200,
  MAX_URL_LENGTH: 1000,
  MAX_BATCH_ROWS: 1000,
  MAX_AUDIT_DETAILS: 500
});

const PROP_WEBAPP_URL_ = 'WEBAPP_URL';

const ALLOWED_QUESTION_TYPES_ = Object.freeze(['SCALE_1_10', 'TEXT']);
const ALLOWED_INCLUDES_ = Object.freeze(['css', 'js', 'DialogStyles', 'QrCodeScript']);

/**
 * Normaliza un correo electrónico y valida una estructura mínima válida.
 */
function normalizeEmail_(raw) {
  if (raw === null || raw === undefined) return '';
  const cleaned = String(raw).trim().toLowerCase();
  if (!cleaned || cleaned.length > LIMITS_.MAX_SHORT_TEXT) return '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) return '';
  return cleaned;
}

/**
 * Normaliza cadenas generales recortando espacios sin perder valores numéricos como texto.
 */
function normalizeText_(raw, maxLen) {
  if (raw === null || raw === undefined) return '';
  const str = String(raw).trim();
  if (typeof maxLen === 'number' && maxLen > 0 && str.length > maxLen) {
    return str.slice(0, maxLen);
  }
  return str;
}

/**
 * Parsea valores booleanos aceptando variantes en español, inglés y celdas nativas de Sheets.
 */
function parseBool_(val, fallback) {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') {
    if (val === 1) return true;
    if (val === 0) return false;
  }
  if (val !== null && val !== undefined) {
    const s = String(val).trim().toLowerCase();
    if (s === 'true' || s === 'sí' || s === 'si' || s === '1' || s === 'yes') return true;
    if (s === 'false' || s === 'no' || s === '0') return false;
  }
  return Boolean(fallback);
}

/**
 * Valida un color hexadecimal (#RGB o #RRGGBB).
 */
function validateHexColor_(val, fallback) {
  const fb = fallback || DEFAULT_CONFIG_.primaryColor;
  if (val === null || val === undefined) return fb;
  const s = String(val).trim();
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s) ? s.toLowerCase() : fb;
}

/**
 * Valida que una URL sea estrictamente https:// y segura para atributos href/src.
 */
function validateHttpsUrl_(val, strict) {
  const s = normalizeText_(val);
  if (!s) return '';
  const isValid =
    s.length <= LIMITS_.MAX_URL_LENGTH &&
    /^https:\/\/[^\s<>"']+$/i.test(s) &&
    /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?(?:[/?#].*)?$/i.test(s);
  if (!isValid) {
    if (strict) {
      throw new Error('URL no válida: solo se permiten enlaces https:// sin espacios ni caracteres especiales.');
    }
    return '';
  }
  return s;
}

/**
 * Valida una URL de implementación de Google Apps Script WebApp (/exec o /dev).
 */
function validateWebAppUrl_(val, strict) {
  const s = normalizeText_(val);
  if (!s) return '';
  const isAppsScriptHost =
    s.indexOf('https://script.google.com/macros/s/') === 0 ||
    s.indexOf('https://script.google.com/a/') === 0;
  const isValid =
    s.length <= LIMITS_.MAX_URL_LENGTH &&
    !/[\s<>"']/.test(s) &&
    isAppsScriptHost &&
    /\/(?:exec|dev)$/.test(s);
  if (!isValid) {
    if (strict) {
      throw new Error('La URL debe comenzar por https://script.google.com/macros/s/ o https://script.google.com/a/... y terminar en /exec.');
    }
    return '';
  }
  return s;
}

/**
 * Neutraliza Spreadsheet Formula Injection anteponiendo `'` a valores que comienzan por =, +, -, @, \t o \r.
 */
function sanitizeForSheet_(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number' || typeof val === 'boolean' || val instanceof Date) {
    return val;
  }
  const str = String(val);
  if (/^[=+\-@\t\r]/.test(str)) {
    return "'" + str;
  }
  return str;
}

/**
 * Convierte a texto seguro al leer de Sheets.
 */
function unsanitizeSheetString_(val) {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

/**
 * Extrae una lista normalizada de correos desde una cadena separada por comas, punto y coma o saltos de línea.
 */
function parseEmailList_(raw) {
  if (!raw) return [];
  return String(raw)
    .split(/[\s,;]+/)
    .map(function (item) { return normalizeEmail_(item); })
    .filter(Boolean);
}

/**
 * Extrae dominios normalizados en minúsculas (admitiendo opcionalmente prefijo @).
 */
function parseDomainList_(raw) {
  if (!raw) return [];
  return String(raw)
    .split(/[\s,;]+/)
    .map(function (item) {
      return String(item).trim().toLowerCase().replace(/^@+/, '');
    })
    .filter(function (dom) {
      return Boolean(dom) && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(dom);
    });
}

/**
 * Obtiene el dominio de un correo normalizado.
 */
function extractDomain_(email) {
  const clean = normalizeEmail_(email);
  if (!clean) return '';
  const atIdx = clean.indexOf('@');
  return atIdx !== -1 ? clean.slice(atIdx + 1) : '';
}

/**
 * Clona un objeto plano de configuración por defecto.
 */
function cloneDefaultConfig_() {
  return Object.assign({}, DEFAULT_CONFIG_);
}

/**
 * Normaliza un mapa clave-valor de configuración a sus tipos esperados.
 */
function normalizeConfigObject_(rawMap) {
  const src = rawMap || {};
  const cfg = cloneDefaultConfig_();

  cfg.surveyActive = parseBool_(src.surveyActive, DEFAULT_CONFIG_.surveyActive);
  cfg.showFeedback = parseBool_(src.showFeedback, DEFAULT_CONFIG_.showFeedback);
  cfg.allowSelfEval = parseBool_(src.allowSelfEval, DEFAULT_CONFIG_.allowSelfEval);
  cfg.requireSelfEval = cfg.allowSelfEval
    ? parseBool_(src.requireSelfEval, DEFAULT_CONFIG_.requireSelfEval)
    : false;
  cfg.highlightTeacherFeedback = parseBool_(src.highlightTeacherFeedback, DEFAULT_CONFIG_.highlightTeacherFeedback);
  cfg.showClassAverage = parseBool_(src.showClassAverage, DEFAULT_CONFIG_.showClassAverage);
  cfg.structureLocked = parseBool_(src.structureLocked, DEFAULT_CONFIG_.structureLocked);
  cfg.maintenanceMode = parseBool_(src.maintenanceMode, DEFAULT_CONFIG_.maintenanceMode);

  const maintMsg = normalizeText_(src.maintenanceMessage, LIMITS_.MAX_TEXT_LENGTH);
  cfg.maintenanceMessage = maintMsg || DEFAULT_CONFIG_.maintenanceMessage;

  const title = normalizeText_(src.appTitle, 80);
  cfg.appTitle = title || DEFAULT_CONFIG_.appTitle;

  const subtitle = normalizeText_(src.appSubtitle, 140);
  cfg.appSubtitle = subtitle || DEFAULT_CONFIG_.appSubtitle;

  cfg.primaryColor = validateHexColor_(src.primaryColor, DEFAULT_CONFIG_.primaryColor);
  cfg.privacyUrl = validateHttpsUrl_(src.privacyUrl, false);
  cfg.blacklist = parseEmailList_(src.blacklist).join(', ');
  cfg.allowedDomains = parseDomainList_(src.allowedDomains).join(', ');

  return cfg;
}

/**
 * Metadatos mínimos para pantallas de mantenimiento o acceso denegado (Need-to-Know).
 */
function getMinimalSettings_(config) {
  const cfg = config || cloneDefaultConfig_();
  return {
    appTitle: cfg.appTitle,
    appSubtitle: cfg.appSubtitle,
    primaryColor: cfg.primaryColor,
    privacyUrl: cfg.privacyUrl,
    maintenanceMode: Boolean(cfg.maintenanceMode),
    maintenanceMessage: cfg.maintenanceMessage
  };
}

/**
 * Configuración visible para estudiantes autenticados.
 */
function getStudentSettings_(config) {
  const cfg = config || cloneDefaultConfig_();
  return {
    appTitle: cfg.appTitle,
    appSubtitle: cfg.appSubtitle,
    primaryColor: cfg.primaryColor,
    privacyUrl: cfg.privacyUrl,
    surveyActive: Boolean(cfg.surveyActive),
    showFeedback: Boolean(cfg.showFeedback),
    allowSelfEval: Boolean(cfg.allowSelfEval),
    requireSelfEval: Boolean(cfg.allowSelfEval && cfg.requireSelfEval),
    highlightTeacherFeedback: Boolean(cfg.highlightTeacherFeedback),
    showClassAverage: Boolean(cfg.showClassAverage)
  };
}

/**
 * Configuración visible para el panel docente.
 */
function getTeacherSettings_(config) {
  const cfg = config || cloneDefaultConfig_();
  return {
    appTitle: cfg.appTitle,
    appSubtitle: cfg.appSubtitle,
    primaryColor: cfg.primaryColor,
    privacyUrl: cfg.privacyUrl,
    surveyActive: Boolean(cfg.surveyActive),
    showFeedback: Boolean(cfg.showFeedback),
    allowSelfEval: Boolean(cfg.allowSelfEval),
    requireSelfEval: Boolean(cfg.allowSelfEval && cfg.requireSelfEval),
    highlightTeacherFeedback: Boolean(cfg.highlightTeacherFeedback),
    showClassAverage: Boolean(cfg.showClassAverage),
    structureLocked: Boolean(cfg.structureLocked),
    maintenanceMode: Boolean(cfg.maintenanceMode),
    maintenanceMessage: cfg.maintenanceMessage,
    blacklist: cfg.blacklist,
    allowedDomains: cfg.allowedDomains
  };
}
