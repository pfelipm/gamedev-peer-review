/**
 * @OnlyCurrentDoc
 * Controlador principal de la WebApp y del menú de administración de Google Sheets.
 * Superficie pública estrictamente limitada a la allowlist autorizada; todo helper interno termina en `_`.
 */

/**
 * Punto de entrada de la WebApp.
 */
function doGet(e) {
  const config = Model_.getConfig_(false);
  const template = HtmlService.createTemplateFromFile('index');
  template.initialQrMode = Boolean(e && e.parameter && String(e.parameter.qr) === '1');
  return template
    .evaluate()
    .setTitle(config.appTitle || DEFAULT_CONFIG_.appTitle)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

/**
 * Crea el menú de administración en la hoja de cálculo.
 */
function onOpen(e) {
  SpreadsheetApp.getUi()
    .createMenu('🎮 Peer Review')
    .addItem('🌐 Abrir / Proyectar WebApp', 'menuOpenWebAppDialog')
    .addItem('🚀 Configurar URL de WebApp', 'menuShowDeployDialog')
    .addSeparator()
    .addItem('⚙️ Panel de administración', 'menuOpenAdminModal')
    .addItem('Inicializar / Reparar hojas', 'menuSetupSheets')
    .addItem('Limpiar caché de ajustes', 'menuClearCache')
    .addSeparator()
    .addItem('ℹ️ Acerca de Peer Review', 'menuShowAboutDialog')
    .addToUi();
}

/**
 * Abre o proyecta mediante QR la WebApp si hay URL guardada; si no, abre el asistente de despliegue.
 */
function menuOpenWebAppDialog() {
  assertSpreadsheetAdmin_('menuOpenWebAppDialog');
  const url = Model_.getSavedWebAppUrl_();
  if (!url) {
    menuShowDeployDialog();
    return;
  }
  const cfg = Model_.getConfig_(false);
  const template = HtmlService.createTemplateFromFile('OpenWebAppDialog');
  template.webAppUrl = url;
  template.projectorUrl = url + (url.indexOf('?') === -1 ? '?qr=1' : '&qr=1');
  template.appName = cfg.appTitle || APP_NAME_;
  template.accentColor = validateHexColor_(cfg.primaryColor, DEFAULT_CONFIG_.primaryColor);
  const output = template.evaluate()
    .setWidth(540)
    .setHeight(595);
  SpreadsheetApp.getUi().showModalDialog(output, ' ');
}

/**
 * Abre el asistente de despliegue para registrar la URL /exec de la WebApp.
 */
function menuShowDeployDialog() {
  const adminEmail = assertSpreadsheetAdmin_('menuShowDeployDialog');
  const cfg = Model_.getConfig_(false);
  const token = createAdminDialogToken_(adminEmail);
  const template = HtmlService.createTemplateFromFile('DeployDialog');
  template.currentUrl = Model_.getSavedWebAppUrl_();
  template.appName = cfg.appTitle || APP_NAME_;
  template.accentColor = validateHexColor_(cfg.primaryColor, DEFAULT_CONFIG_.primaryColor);
  template.editorUrl = 'https://script.google.com/home/projects/' + ScriptApp.getScriptId() + '/edit';
  template.dialogToken = token;
  const output = template.evaluate()
    .setWidth(620)
    .setHeight(630);
  SpreadsheetApp.getUi().showModalDialog(output, ' ');
}

/**
 * Abre el modal de atribución y detalles técnicos del proyecto.
 */
function menuShowAboutDialog() {
  assertSpreadsheetAdmin_('menuShowAboutDialog');
  const cfg = Model_.getConfig_(false);
  const template = HtmlService.createTemplateFromFile('AboutDialog');
  template.VERSION = APP_VERSION_;
  template.APP_NAME = APP_NAME_;
  template.APP_REPO_URL = APP_REPO_URL_;
  template.APP_AUTHOR_NAME = APP_AUTHOR_NAME_;
  template.APP_AUTHOR_HANDLE = APP_AUTHOR_HANDLE_;
  template.APP_AUTHOR_URL = APP_AUTHOR_URL_;
  template.accentColor = validateHexColor_(cfg.primaryColor, DEFAULT_CONFIG_.primaryColor);
  const output = template.evaluate()
    .setWidth(490)
    .setHeight(610);
  SpreadsheetApp.getUi().showModalDialog(output, ' ');
}

/**
 * Abre el modal de administración de Sheets con un dialogToken efímero vinculado al admin real.
 */
function menuOpenAdminModal() {
  const adminEmail = assertSpreadsheetAdmin_('menuOpenAdminModal');
  const cfg = Model_.getConfig_(false);
  const token = createAdminDialogToken_(adminEmail);

  const template = HtmlService.createTemplateFromFile('AdminModal');
  template.dialogToken = token;
  template.accentColor = validateHexColor_(cfg.primaryColor, DEFAULT_CONFIG_.primaryColor);
  const output = template.evaluate()
    .setWidth(640)
    .setHeight(560);
  SpreadsheetApp.getUi().showModalDialog(output, ' ');
}

/**
 * Genera y almacena un token efímero de diálogo vinculado al administrador real.
 */
function createAdminDialogToken_(adminEmail) {
  const token = Utilities.getUuid();
  const payload = JSON.stringify({
    email: adminEmail,
    createdAt: Date.now()
  });

  CacheService.getScriptCache().put(
    CACHE_CONFIG_.DIALOG_PREFIX + token,
    payload,
    CACHE_CONFIG_.DIALOG_TOKEN_TTL_SEC
  );
  return token;
}

/**
 * Inicializa o repara pestañas y validaciones desde el menú de Sheets.
 */
function menuSetupSheets() {
  const adminEmail = assertSpreadsheetAdmin_('menuSetupSheets');
  const summary = Model_.setupDatabase_(adminEmail);
  const createdMsg = summary.createdSheets.length
    ? ('Creadas: ' + summary.createdSheets.join(', '))
    : 'Todas las hojas ya existían';
  const keysMsg = summary.addedConfigKeys.length
    ? (' · Nuevas claves Config: ' + summary.addedConfigKeys.join(', '))
    : '';
  Model_.getDb_().toast(createdMsg + keysMsg + '.', 'Peer Review · Estructura', 6);
}

/**
 * Limpia la caché de configuración desde el menú de Sheets.
 */
function menuClearCache() {
  const adminEmail = assertSpreadsheetAdmin_('menuClearCache');
  Model_.clearCaches_();
  Model_.appendAuditLog_('CLEAR_CACHE', adminEmail, 'Menú de Sheets');
  Model_.getDb_().toast('Caché de ajustes limpiada.', 'Peer Review', 4);
}

/**
 * RPC Modal Admin: devuelve estado de hojas y configuración de administración.
 */
function apiAdminGetStatus(dialogToken) {
  assertAdminDialogCall_(dialogToken, 'apiAdminGetStatus');
  return Model_.getAuditStatusSummary_();
}

/**
 * RPC Modal Admin: repara pestañas y validaciones de forma no destructiva.
 */
function apiAdminRepairSheets(dialogToken) {
  const adminEmail = assertAdminDialogCall_(dialogToken, 'apiAdminRepairSheets');
  const repairResult = Model_.setupDatabase_(adminEmail);
  return {
    repairResult: repairResult,
    summary: Model_.getAuditStatusSummary_()
  };
}

/**
 * RPC Modal Admin: limpia la caché de configuración.
 */
function apiAdminClearCache(dialogToken) {
  const adminEmail = assertAdminDialogCall_(dialogToken, 'apiAdminClearCache');
  Model_.clearCaches_();
  Model_.appendAuditLog_('CLEAR_CACHE', adminEmail, 'Modal Admin');
  return { success: true };
}

/**
 * RPC Modal Admin: guarda ajustes de mantenimiento, branding y listas de acceso.
 */
function apiAdminSaveMaintenance(dialogToken, payload) {
  const adminEmail = assertAdminDialogCall_(dialogToken, 'apiAdminSaveMaintenance');
  if (!payload || typeof payload !== 'object') {
    throw new Error('Datos de configuración no válidos.');
  }
  const updated = Model_.saveConfig_(payload, adminEmail, ADMIN_EDITABLE_CONFIG_KEYS_);
  return {
    success: true,
    config: updated
  };
}

/**
 * RPC Modal Despliegue: valida y guarda la URL /exec de la WebApp.
 */
function apiAdminSaveWebAppUrl(dialogToken, url) {
  const adminEmail = assertAdminDialogCall_(dialogToken, 'apiAdminSaveWebAppUrl');
  return Model_.saveWebAppUrl_(url, adminEmail);
}

/**
 * API WebApp: estado inicial del usuario (Fail-Closed + Need-to-Know).
 */
function apiGetInitialState() {
  const config = Model_.getConfig_(false);
  const identity = resolveIdentity_();

  if (!identity.ok) {
    Model_.appendAuditLog_('ACCESS_DENIED', 'anonymous', identity.errorCode);
    return {
      status: 'NO_SESSION_EMAIL',
      userEmail: '',
      isTeacher: false,
      isImpersonating: false,
      config: getMinimalSettings_(config),
      studentData: null,
      message: 'No se pudo verificar tu cuenta de Google Workspace. Inicia sesión con tu cuenta institucional e inténtalo de nuevo.'
    };
  }

  const access = evaluateAccess_(identity, config);
  if (!access.allowed) {
    Model_.appendAuditLog_('ACCESS_DENIED', identity.auditActor, access.reason);

    if (access.reason === 'MAINTENANCE') {
      return {
        status: 'MAINTENANCE',
        userEmail: identity.email,
        isTeacher: false,
        isImpersonating: identity.isImpersonating,
        impersonatedBy: identity.isImpersonating ? identity.realEmail : '',
        config: getMinimalSettings_(config),
        studentData: null,
        message: config.maintenanceMessage
      };
    }

    const deniedMessages = {
      BLACKLISTED: 'Tu cuenta tiene el acceso restringido para esta sesión.',
      DOMAIN_NOT_ALLOWED: 'Tu dominio de correo no está autorizado para acceder a esta aplicación.',
      UNAUTHORIZED: 'Tu cuenta no figura en la lista de estudiantes ni profesorado de esta sesión.'
    };

    return {
      status: 'UNAUTHORIZED',
      reason: access.reason,
      userEmail: identity.email,
      isTeacher: false,
      isImpersonating: identity.isImpersonating,
      impersonatedBy: identity.isImpersonating ? identity.realEmail : '',
      config: getMinimalSettings_(config),
      studentData: null,
      message: deniedMessages[access.reason] || deniedMessages.UNAUTHORIZED
    };
  }

  if (identity.isImpersonating) {
    Model_.appendAuditLog_('IMPERSONATION_VIEW', identity.auditActor, 'Acceso en modo simulación de solo lectura');
  }

  return {
    status: 'OK',
    userEmail: identity.email,
    isTeacher: access.isTeacher,
    isImpersonating: identity.isImpersonating,
    impersonatedBy: identity.isImpersonating ? identity.realEmail : '',
    config: access.isTeacher ? getTeacherSettings_(config) : getStudentSettings_(config),
    studentData: access.isTeacher ? null : access.student
  };
}

/**
 * API WebApp (Docente): carga completa del panel de profesorado.
 */
function apiGetTeacherDashboard() {
  const ctx = requireTeacherAccess_('apiGetTeacherDashboard', false);
  return {
    students: Model_.getStudents_(),
    groups: Model_.getGroups_(),
    questions: Model_.getQuestions_(),
    responses: Model_.getAllResponses_(),
    teachers: Model_.getTeachersData_(),
    config: getTeacherSettings_(ctx.config),
    webAppUrl: Model_.getSavedWebAppUrl_()
  };
}

/**
 * API WebApp (Docente): guarda los interruptores operativos de la sesión.
 */
function apiUpdateConfig(newConfig) {
  const ctx = requireTeacherAccess_('apiUpdateConfig', true);
  if (!newConfig || typeof newConfig !== 'object') {
    throw new Error('Configuración no válida.');
  }
  const updated = Model_.saveConfig_(newConfig, ctx.identity.auditActor, TEACHER_EDITABLE_CONFIG_KEYS_);
  return {
    success: true,
    config: getTeacherSettings_(updated)
  };
}

/**
 * API WebApp (Docente): guarda el diseño de preguntas.
 */
function apiSaveQuestions(questions) {
  const ctx = requireTeacherAccess_('apiSaveQuestions', true);
  if (ctx.config.structureLocked) {
    throw new Error('STRUCTURE_LOCKED: La edición de estructura está bloqueada desde el Panel de control.');
  }
  const saved = Model_.saveQuestions_(questions, ctx.identity.auditActor);
  return {
    success: true,
    questions: saved
  };
}

/**
 * API WebApp (Docente): guarda la lista de grupos/juegos.
 */
function apiSaveGroups(groups) {
  const ctx = requireTeacherAccess_('apiSaveGroups', true);
  if (ctx.config.structureLocked) {
    throw new Error('STRUCTURE_LOCKED: La edición de estructura está bloqueada desde el Panel de control.');
  }
  const saved = Model_.saveGroups_(groups, ctx.identity.auditActor);
  return {
    success: true,
    groups: saved
  };
}

/**
 * API WebApp (Docente): guarda la lista de estudiantes.
 */
function apiSaveStudents(students) {
  const ctx = requireTeacherAccess_('apiSaveStudents', true);
  if (ctx.config.structureLocked) {
    throw new Error('STRUCTURE_LOCKED: La edición de estructura está bloqueada desde el Panel de control.');
  }
  const saved = Model_.saveStudents_(students, ctx.identity.auditActor);
  return {
    success: true,
    students: saved
  };
}

/**
 * API WebApp (Docente): obtiene el informe de un grupo específico.
 */
function apiGetGroupReport(groupCode) {
  requireTeacherAccess_('apiGetGroupReport', false);
  const cleanCode = normalizeText_(groupCode, 40);
  if (!cleanCode) {
    throw new Error('Código de grupo obligatorio.');
  }
  const questions = Model_.getQuestions_();
  return {
    groupCode: cleanCode,
    questions: questions,
    feedback: Model_.getResponsesForGroup_(cleanCode, true, false),
    showClassAverage: true,
    classAverages: Model_.getGlobalScaleAverages_(questions)
  };
}

/**
 * API WebApp (Estudiante): carga diferida del panel de estudiante.
 */
function apiGetStudentDashboard() {
  const ctx = requireStudentAccess_('apiGetStudentDashboard', false);
  const allGroups = Model_.getGroups_();
  const targetGroups = allGroups
    .filter(function (g) {
      if (ctx.config.allowSelfEval) return true;
      return g.code !== ctx.student.group;
    })
    .map(function (g) { return g.code; });

  const questions = ctx.config.surveyActive ? Model_.getQuestions_() : [];
  const myResponses = Model_.getResponsesByReviewer_(ctx.identity.email);

  return {
    student: ctx.student,
    targetGroups: targetGroups,
    groups: allGroups,
    questions: questions,
    myResponses: myResponses,
    config: getStudentSettings_(ctx.config)
  };
}

/**
 * API WebApp: envía o actualiza la evaluación de un grupo.
 */
function apiSubmitReview(targetGroup, answers) {
  const identity = resolveIdentity_();
  if (!identity.ok) {
    throw new Error(identity.errorCode);
  }
  if (identity.isImpersonating) {
    throw new Error('IMPERSONATION_READ_ONLY: No se permiten escrituras en modo simulación.');
  }

  const config = Model_.getConfig_(false);
  const access = evaluateAccess_(identity, config);
  if (!access.allowed) {
    Model_.appendAuditLog_('UNAUTHORIZED_RPC', identity.auditActor, 'apiSubmitReview:' + access.reason);
    throw new Error('No autorizado.');
  }

  const cleanGroup = normalizeText_(targetGroup, 40);
  const groups = Model_.getGroups_();
  const groupExists = groups.some(function (g) { return g.code === cleanGroup; });
  if (!cleanGroup || !groupExists) {
    throw new Error('El grupo seleccionado no existe.');
  }

  if (!access.isTeacher) {
    if (!config.surveyActive) {
      throw new Error('La encuesta está cerrada en este momento.');
    }
    if (!config.allowSelfEval && access.student.group === cleanGroup) {
      throw new Error('La autoevaluación no está habilitada.');
    }
  }

  const questions = Model_.getQuestions_();
  const validatedAnswers = validateReviewAnswers_(answers, questions);

  Model_.saveResponse_(identity.email, cleanGroup, validatedAnswers, identity.auditActor);
  return { success: true };
}

/**
 * API WebApp (Estudiante): obtiene el feedback recibido por su propio grupo.
 */
function apiGetMyGroupFeedback() {
  const ctx = requireStudentAccess_('apiGetMyGroupFeedback', false);
  if (!ctx.config.showFeedback) {
    throw new Error('El feedback aún no está visible para el alumnado.');
  }

  const includeTeacherFlag = Boolean(ctx.config.highlightTeacherFeedback);
  const showClassAverage = Boolean(ctx.config.showClassAverage);
  const questions = Model_.getQuestions_();
  const feedback = Model_.getResponsesForGroup_(ctx.student.group, includeTeacherFlag, true);

  const payload = {
    group: ctx.student.group,
    feedback: feedback,
    questions: questions,
    highlightTeacherFeedback: includeTeacherFlag,
    showClassAverage: showClassAverage
  };
  if (showClassAverage) {
    payload.classAverages = Model_.getGlobalScaleAverages_(questions);
  }
  return payload;
}

// ==========================================
// HELPERS INTERNOS (Sufijo `_` obligatorio)
// ==========================================

/**
 * Incluye parciales HTML permitidos dentro de plantillas.
 */
function include_(filename) {
  if (ALLOWED_INCLUDES_.indexOf(filename) === -1) {
    throw new Error('Recurso de plantilla no permitido.');
  }
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/**
 * Resuelve la identidad Fail-Closed y valida la guardia de impersonación.
 */
function resolveIdentity_() {
  const realEmail = normalizeEmail_(Session.getActiveUser().getEmail());
  const effectiveEmail = normalizeEmail_(Session.getEffectiveUser().getEmail());

  if (!realEmail) {
    return {
      ok: false,
      errorCode: 'NO_SESSION_EMAIL',
      email: '',
      realEmail: '',
      effectiveEmail: effectiveEmail,
      isImpersonating: false,
      auditActor: 'anonymous'
    };
  }

  const target = normalizeEmail_(DEV_IMPERSONATE_EMAIL_);
  const canImpersonate = Boolean(
    DEV_IMPERSONATE_ENABLED_ === true &&
    target &&
    realEmail &&
    effectiveEmail &&
    realEmail === effectiveEmail &&
    target !== realEmail
  );

  const activeEmail = canImpersonate ? target : realEmail;
  return {
    ok: true,
    email: activeEmail,
    realEmail: realEmail,
    effectiveEmail: effectiveEmail,
    isImpersonating: canImpersonate,
    auditActor: canImpersonate ? (target + ' [simulado por ' + realEmail + ']') : realEmail
  };
}

/**
 * Evalúa listas de acceso con precedencia estricta:
 * BLACKLIST (sin exención docente) -> Profesorado/Estudiantes -> ALLOWED_DOMAINS -> Mantenimiento.
 */
function evaluateAccess_(identity, config) {
  if (!identity || !identity.ok || !identity.email) {
    return { allowed: false, reason: 'NO_SESSION_EMAIL' };
  }

  const blacklist = parseEmailList_(config.blacklist);
  if (blacklist.indexOf(identity.email) !== -1) {
    return { allowed: false, reason: 'BLACKLISTED' };
  }

  const isTeacher = Model_.isTeacher_(identity.email);
  const student = isTeacher ? null : Model_.getStudentByEmail_(identity.email);

  if (!isTeacher && !student) {
    return { allowed: false, reason: 'UNAUTHORIZED' };
  }

  if (!isTeacher) {
    const allowedDomains = parseDomainList_(config.allowedDomains);
    if (allowedDomains.length > 0) {
      const domain = extractDomain_(identity.email);
      if (allowedDomains.indexOf(domain) === -1) {
        return { allowed: false, reason: 'DOMAIN_NOT_ALLOWED' };
      }
    }
    if (config.maintenanceMode) {
      return { allowed: false, reason: 'MAINTENANCE' };
    }
  }

  return {
    allowed: true,
    isTeacher: isTeacher,
    student: student
  };
}

/**
 * Exige que el llamante real sea propietario, editor explícito o desplegador de la hoja de cálculo.
 */
function assertSpreadsheetAdmin_(action) {
  const realEmail = normalizeEmail_(Session.getActiveUser().getEmail());
  if (!realEmail) {
    Model_.appendAuditLog_('UNAUTHORIZED_ADMIN', 'anonymous', action + ':NO_SESSION_EMAIL');
    throw new Error('UNAUTHORIZED_ADMIN: Sesión sin correo verificado.');
  }

  const epoch = Model_.getConfigEpoch_();
  const cacheKey = CACHE_CONFIG_.ADMIN_PREFIX + epoch + '_' + realEmail;
  try {
    const cached = CacheService.getScriptCache().get(cacheKey);
    if (cached === '1') return realEmail;
  } catch (err) {
    Logger.log('Admin cache read error: ' + err.toString());
  }

  const ss = Model_.getDb_();
  const allowedAdmins = new Set();
  const effectiveEmail = normalizeEmail_(Session.getEffectiveUser().getEmail());
  if (effectiveEmail) allowedAdmins.add(effectiveEmail);

  try {
    const owner = ss.getOwner();
    const ownerEmail = owner ? normalizeEmail_(owner.getEmail()) : '';
    if (ownerEmail) allowedAdmins.add(ownerEmail);
  } catch (err) {
    Logger.log('No se pudo leer owner: ' + err.toString());
  }

  try {
    const editors = ss.getEditors() || [];
    editors.forEach(function (ed) {
      const em = ed ? normalizeEmail_(ed.getEmail()) : '';
      if (em) allowedAdmins.add(em);
    });
  } catch (err) {
    Logger.log('No se pudieron leer editores: ' + err.toString());
  }

  if (!allowedAdmins.has(realEmail)) {
    Model_.appendAuditLog_('UNAUTHORIZED_ADMIN', realEmail, action);
    throw new Error('UNAUTHORIZED_ADMIN: Se requieren permisos de edición en la hoja de cálculo.');
  }

  try {
    CacheService.getScriptCache().put(cacheKey, '1', CACHE_CONFIG_.ADMIN_TTL_SEC);
  } catch (err) {
    Logger.log('Admin cache write error: ' + err.toString());
  }

  return realEmail;
}

/**
 * Exige tanto permisos admin de la hoja como un dialogToken efímero válido emitido al abrir el modal.
 */
function assertAdminDialogCall_(dialogToken, action) {
  const adminEmail = assertSpreadsheetAdmin_(action);
  const cleanToken = normalizeText_(dialogToken, 120);
  if (!cleanToken) {
    Model_.appendAuditLog_('INVALID_DIALOG_TOKEN', adminEmail, action + ':MISSING');
    throw new Error('INVALID_DIALOG_TOKEN: Token de diálogo ausente.');
  }

  const raw = CacheService.getScriptCache().get(CACHE_CONFIG_.DIALOG_PREFIX + cleanToken);
  if (!raw) {
    Model_.appendAuditLog_('INVALID_DIALOG_TOKEN', adminEmail, action + ':EXPIRED_OR_UNKNOWN');
    throw new Error('INVALID_DIALOG_TOKEN: Sesión del diálogo caducada o inválida. Vuelve a abrir el panel.');
  }

  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    parsed = null;
  }

  if (!parsed || normalizeEmail_(parsed.email) !== adminEmail) {
    Model_.appendAuditLog_('INVALID_DIALOG_TOKEN', adminEmail, action + ':EMAIL_MISMATCH');
    throw new Error('INVALID_DIALOG_TOKEN: El token no corresponde al administrador actual.');
  }

  return adminEmail;
}

/**
 * Verifica que el usuario sea docente autorizado (y bloquea mutaciones durante impersonación).
 */
function requireTeacherAccess_(action, isMutating) {
  const identity = resolveIdentity_();
  if (!identity.ok) {
    throw new Error(identity.errorCode);
  }
  if (isMutating && identity.isImpersonating) {
    throw new Error('IMPERSONATION_READ_ONLY: No se permiten cambios en modo simulación.');
  }
  const config = Model_.getConfig_(false);
  const access = evaluateAccess_(identity, config);
  if (!access.allowed || !access.isTeacher) {
    Model_.appendAuditLog_('UNAUTHORIZED_RPC', identity.auditActor, action);
    throw new Error('Acceso restringido al profesorado.');
  }
  return { identity: identity, config: config, access: access };
}

/**
 * Verifica que el usuario sea estudiante autorizado (sin mantenimiento ni lista negra).
 */
function requireStudentAccess_(action, isMutating) {
  const identity = resolveIdentity_();
  if (!identity.ok) {
    throw new Error(identity.errorCode);
  }
  if (isMutating && identity.isImpersonating) {
    throw new Error('IMPERSONATION_READ_ONLY: No se permiten cambios en modo simulación.');
  }
  const config = Model_.getConfig_(false);
  const access = evaluateAccess_(identity, config);
  if (!access.allowed || access.isTeacher || !access.student) {
    Model_.appendAuditLog_('UNAUTHORIZED_RPC', identity.auditActor, action);
    throw new Error(access.reason === 'MAINTENANCE' ? config.maintenanceMessage : 'Acceso restringido al alumnado.');
  }
  return { identity: identity, config: config, student: access.student };
}

/**
 * Valida todas las respuestas frente a las preguntas configuradas en servidor.
 */
function validateReviewAnswers_(answers, questions) {
  if (!Array.isArray(answers)) {
    throw new Error('El formato de las respuestas no es válido.');
  }
  if (!Array.isArray(questions) || questions.length === 0) {
    throw new Error('No hay preguntas configuradas en el cuestionario.');
  }

  const questionMap = {};
  questions.forEach(function (q) {
    questionMap[q.id] = q;
  });

  const answerById = {};
  for (let i = 0; i < answers.length; i++) {
    const item = answers[i] || {};
    const qId = normalizeText_(item.questionId, 40);
    if (!qId || !Object.prototype.hasOwnProperty.call(questionMap, qId)) {
      throw new Error('Pregunta no reconocida en el envío: ' + qId);
    }
    answerById[qId] = item.value;
  }

  const validated = [];
  for (let j = 0; j < questions.length; j++) {
    const q = questions[j];
    const hasEntry = Object.prototype.hasOwnProperty.call(answerById, q.id);
    const rawVal = hasEntry ? answerById[q.id] : '';

    if (q.type === 'SCALE_1_10') {
      const strVal = rawVal === null || rawVal === undefined ? '' : String(rawVal).trim();
      if (!strVal) {
        if (q.required) {
          throw new Error('Falta responder a la valoración obligatoria: ' + q.text);
        }
        continue;
      }
      if (!/^\d+$/.test(strVal)) {
        throw new Error('Valoración no válida en "' + q.text + '": debe ser un entero entre 1 y 10.');
      }
      const num = parseInt(strVal, 10);
      if (num < 1 || num > 10) {
        throw new Error('Valoración fuera de rango (1–10) en "' + q.text + '".');
      }
      validated.push({ questionId: q.id, value: num, isScale: true });
    } else {
      const txtVal = rawVal === null || rawVal === undefined ? '' : String(rawVal).trim();
      if (!txtVal) {
        if (q.required) {
          throw new Error('Falta completar la respuesta obligatoria: ' + q.text);
        }
        continue;
      }
      if (txtVal.length > LIMITS_.MAX_TEXT_LENGTH) {
        throw new Error('La respuesta a "' + q.text + '" supera el límite de ' + LIMITS_.MAX_TEXT_LENGTH + ' caracteres.');
      }
      validated.push({ questionId: q.id, value: txtVal, isScale: false });
    }
  }

  return validated;
}
