/**
 * @OnlyCurrentDoc
 * Capa de acceso a datos sobre Google Sheets con bloqueo transaccional,
 * escrituras atómicas, caché de configuración y neutralización de Formula Injection.
 */

const Model_ = {

  /**
   * Obtiene la hoja de cálculo activa vinculada al script.
   */
  getDb_: function () {
    return SpreadsheetApp.getActiveSpreadsheet();
  },

  /**
   * Ejecuta una sección crítica bajo ScriptLock (no reentrante).
   */
  withLock_: function (fn) {
    const lock = LockService.getScriptLock();
    lock.waitLock(LIMITS_.LOCK_TIMEOUT_MS);
    try {
      return fn();
    } finally {
      lock.releaseLock();
    }
  },

  /**
   * Obtiene o crea una pestaña con su fila de cabecera.
   */
  ensureSheetWithHeaders_: function (ss, name, headers) {
    let sheet = ss.getSheetByName(name);
    if (!sheet) {
      sheet = ss.insertSheet(name);
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    } else if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    }
    return sheet;
  },

  /**
   * Escribe una tabla completa de forma atómica sin borrar primero todo el contenido:
   * primero escribe cabeceras y nuevas filas, y solo al final limpia filas sobrantes.
   */
  writeTableAtomic_: function (sheet, headers, rows, textColumnIndices) {
    const numCols = headers.length;
    const prevLastRow = sheet.getLastRow();

    sheet.getRange(1, 1, 1, numCols).setValues([headers]);

    if (rows.length > 0) {
      if (Array.isArray(textColumnIndices)) {
        textColumnIndices.forEach(function (colIdx) {
          sheet.getRange(2, colIdx, rows.length, 1).setNumberFormat('@');
        });
      }
      sheet.getRange(2, 1, rows.length, numCols).setValues(rows);
    }

    const newLastRow = rows.length + 1;
    if (prevLastRow > newLastRow) {
      sheet.getRange(newLastRow + 1, 1, prevLastRow - newLastRow, numCols).clearContent();
    }
  },

  /**
   * Añade una entrada en la pestaña Auditoría sin adquirir bloqueo (debe llamarse dentro de withLock_).
   */
  appendAuditLogUnlocked_: function (ss, action, actorLabel, details) {
    try {
      const sheet = this.ensureSheetWithHeaders_(
        ss,
        SHEET_NAMES_.AUDIT,
        ['Timestamp', 'Actor', 'Action', 'Details']
      );
      const nextRow = Math.max(2, sheet.getLastRow() + 1);
      const safeActor = sanitizeForSheet_(normalizeText_(actorLabel || 'system', LIMITS_.MAX_SHORT_TEXT));
      const safeAction = sanitizeForSheet_(normalizeText_(action || 'EVENT', 80));
      const safeDetails = sanitizeForSheet_(normalizeText_(details || '', LIMITS_.MAX_AUDIT_DETAILS));

      sheet.getRange(nextRow, 2, 1, 3).setNumberFormat('@');
      sheet.getRange(nextRow, 1, 1, 4).setValues([[new Date(), safeActor, safeAction, safeDetails]]);
    } catch (err) {
      Logger.log('Error escribiendo en Auditoría: ' + err.toString());
    }
  },

  /**
   * Añade una entrada en Auditoría adquiriendo ScriptLock.
   */
  appendAuditLog_: function (action, actorLabel, details) {
    const self = this;
    try {
      this.withLock_(function () {
        self.appendAuditLogUnlocked_(self.getDb_(), action, actorLabel, details);
      });
    } catch (err) {
      Logger.log('Error en appendAuditLog_: ' + err.toString());
    }
  },

  /**
   * Obtiene el epoch actual de caché de configuración.
   */
  getConfigEpoch_: function () {
    try {
      const cache = CacheService.getScriptCache();
      let epoch = cache.get(CACHE_CONFIG_.CONFIG_EPOCH_KEY);
      if (!epoch) {
        epoch = String(Date.now());
        cache.put(CACHE_CONFIG_.CONFIG_EPOCH_KEY, epoch, 21600);
      }
      return epoch;
    } catch (err) {
      return '0';
    }
  },

  /**
   * Invalida la caché de ajustes y permisos admin cambiando el epoch.
   */
  clearCaches_: function () {
    try {
      const cache = CacheService.getScriptCache();
      const newEpoch = String(Date.now()) + '_' + Math.floor(Math.random() * 10000);
      cache.put(CACHE_CONFIG_.CONFIG_EPOCH_KEY, newEpoch, 21600);
    } catch (err) {
      Logger.log('Error limpiando caché: ' + err.toString());
    }
  },

  /**
   * Inicializa o repara de forma no destructiva la estructura del libro y aplica validaciones.
   */
  setupDatabase_: function (actorLabel) {
    const self = this;
    return this.withLock_(function () {
      const ss = self.getDb_();
      const createdSheets = [];

      // 1. Config
      let configSheet = ss.getSheetByName(SHEET_NAMES_.CONFIG);
      if (!configSheet) {
        createdSheets.push(SHEET_NAMES_.CONFIG);
      }
      configSheet = self.ensureSheetWithHeaders_(ss, SHEET_NAMES_.CONFIG, ['Key', 'Value']);

      const existingConfig = configSheet.getDataRange().getValues();
      const existingKeys = new Set();
      for (let i = 1; i < existingConfig.length; i++) {
        const k = normalizeText_(existingConfig[i][0], 80);
        if (k) existingKeys.add(k);
      }

      const missingConfigRows = [];
      Object.keys(DEFAULT_CONFIG_).forEach(function (key) {
        if (!existingKeys.has(key)) {
          const val = DEFAULT_CONFIG_[key];
          missingConfigRows.push([
            key,
            typeof val === 'boolean' ? (val ? 'TRUE' : 'FALSE') : sanitizeForSheet_(val)
          ]);
        }
      });

      if (missingConfigRows.length > 0) {
        const startRow = Math.max(2, configSheet.getLastRow() + 1);
        configSheet.getRange(startRow, 1, missingConfigRows.length, 2).setValues(missingConfigRows);
      }

      // Validación booleana en filas booleanas de Config
      const allConfigRows = configSheet.getDataRange().getValues();
      for (let r = 1; r < allConfigRows.length; r++) {
        const keyName = normalizeText_(allConfigRows[r][0], 80);
        if (BOOLEAN_CONFIG_KEYS_.indexOf(keyName) !== -1) {
          const rule = SpreadsheetApp.newDataValidation()
            .requireValueInList(['TRUE', 'FALSE'], true)
            .setAllowInvalid(false)
            .build();
          configSheet.getRange(r + 1, 2).setDataValidation(rule);
        }
      }

      // 2. Profesorado
      let teacherSheet = ss.getSheetByName(SHEET_NAMES_.TEACHERS);
      if (!teacherSheet) {
        createdSheets.push(SHEET_NAMES_.TEACHERS);
      }
      teacherSheet = self.ensureSheetWithHeaders_(ss, SHEET_NAMES_.TEACHERS, ['Email', 'Name']);
      if (teacherSheet.getLastRow() <= 1) {
        const initialEmail = normalizeEmail_(actorLabel) || normalizeEmail_(Session.getActiveUser().getEmail());
        if (initialEmail) {
          teacherSheet.getRange(2, 1, 1, 2).setValues([[sanitizeForSheet_(initialEmail), 'Admin']]);
        }
      }

      // 3. Estudiantes
      let studentSheet = ss.getSheetByName(SHEET_NAMES_.STUDENTS);
      if (!studentSheet) createdSheets.push(SHEET_NAMES_.STUDENTS);
      self.ensureSheetWithHeaders_(ss, SHEET_NAMES_.STUDENTS, ['Name', 'Email', 'GroupCode']);

      // 4. Grupos
      let groupSheet = ss.getSheetByName(SHEET_NAMES_.GROUPS);
      if (!groupSheet) createdSheets.push(SHEET_NAMES_.GROUPS);
      self.ensureSheetWithHeaders_(ss, SHEET_NAMES_.GROUPS, ['Code', 'Name', 'GameTitle', 'ImageURL']);

      // 5. Preguntas + validaciones
      let questionSheet = ss.getSheetByName(SHEET_NAMES_.QUESTIONS);
      if (!questionSheet) createdSheets.push(SHEET_NAMES_.QUESTIONS);
      questionSheet = self.ensureSheetWithHeaders_(ss, SHEET_NAMES_.QUESTIONS, ['ID', 'Text', 'Type', 'Required']);
      const typeRule = SpreadsheetApp.newDataValidation()
        .requireValueInList(ALLOWED_QUESTION_TYPES_.slice(), true)
        .setAllowInvalid(false)
        .build();
      questionSheet.getRange(2, 3, Math.max(50, questionSheet.getMaxRows() - 1), 1).setDataValidation(typeRule);

      const reqRule = SpreadsheetApp.newDataValidation()
        .requireValueInList(['TRUE', 'FALSE'], true)
        .setAllowInvalid(false)
        .build();
      questionSheet.getRange(2, 4, Math.max(50, questionSheet.getMaxRows() - 1), 1).setDataValidation(reqRule);

      // 6. Respuestas
      let responseSheet = ss.getSheetByName(SHEET_NAMES_.RESPONSES);
      if (!responseSheet) createdSheets.push(SHEET_NAMES_.RESPONSES);
      self.ensureSheetWithHeaders_(
        ss,
        SHEET_NAMES_.RESPONSES,
        ['Timestamp', 'ReviewerEmail', 'TargetGroup', 'QuestionID', 'AnswerValue']
      );

      // 7. Auditoría
      let auditSheet = ss.getSheetByName(SHEET_NAMES_.AUDIT);
      if (!auditSheet) createdSheets.push(SHEET_NAMES_.AUDIT);
      self.ensureSheetWithHeaders_(ss, SHEET_NAMES_.AUDIT, ['Timestamp', 'Actor', 'Action', 'Details']);

      self.clearCaches_();
      self.appendAuditLogUnlocked_(
        ss,
        'SETUP_SHEETS',
        actorLabel,
        createdSheets.length ? ('Creadas: ' + createdSheets.join(', ')) : 'Estructura verificada sin cambios destructivos'
      );

      return {
        createdSheets: createdSheets,
        addedConfigKeys: missingConfigRows.map(function (r) { return r[0]; })
      };
    });
  },

  /**
   * Lee y normaliza la configuración desde caché o desde la pestaña Config.
   */
  getConfig_: function (bypassCache) {
    const epoch = this.getConfigEpoch_();
    const cacheKey = CACHE_CONFIG_.CONFIG_PREFIX + epoch;

    if (!bypassCache) {
      try {
        const cached = CacheService.getScriptCache().get(cacheKey);
        if (cached) {
          return normalizeConfigObject_(JSON.parse(cached));
        }
      } catch (err) {
        Logger.log('Cache read error: ' + err.toString());
      }
    }

    const sheet = this.getDb_().getSheetByName(SHEET_NAMES_.CONFIG);
    if (!sheet) {
      return cloneDefaultConfig_();
    }

    const data = sheet.getDataRange().getValues();
    const rawMap = {};
    for (let i = 1; i < data.length; i++) {
      const key = normalizeText_(data[i][0], 80);
      if (!key) continue;
      rawMap[key] = data[i][1];
    }

    const normalized = normalizeConfigObject_(rawMap);
    try {
      CacheService.getScriptCache().put(cacheKey, JSON.stringify(normalized), CACHE_CONFIG_.CONFIG_TTL_SEC);
    } catch (err) {
      Logger.log('Cache write error: ' + err.toString());
    }
    return normalized;
  },

  /**
   * Guarda claves permitidas de configuración de forma atómica y limpia caché.
   */
  saveConfig_: function (partialConfig, actorLabel, allowedKeys) {
    const self = this;
    const keysWhitelist = Array.isArray(allowedKeys) ? allowedKeys : TEACHER_EDITABLE_CONFIG_KEYS_;

    return this.withLock_(function () {
      const ss = self.getDb_();
      const sheet = self.ensureSheetWithHeaders_(ss, SHEET_NAMES_.CONFIG, ['Key', 'Value']);
      const data = sheet.getDataRange().getValues();

      const sanitizedUpdates = {};
      keysWhitelist.forEach(function (key) {
        if (!Object.prototype.hasOwnProperty.call(partialConfig, key)) return;
        const val = partialConfig[key];
        if (BOOLEAN_CONFIG_KEYS_.indexOf(key) !== -1) {
          sanitizedUpdates[key] = parseBool_(val, DEFAULT_CONFIG_[key]) ? 'TRUE' : 'FALSE';
        } else if (key === 'primaryColor') {
          sanitizedUpdates[key] = validateHexColor_(val, DEFAULT_CONFIG_.primaryColor);
        } else if (key === 'privacyUrl') {
          sanitizedUpdates[key] = validateHttpsUrl_(val, true);
        } else if (key === 'blacklist') {
          sanitizedUpdates[key] = sanitizeForSheet_(parseEmailList_(val).join(', '));
        } else if (key === 'allowedDomains') {
          sanitizedUpdates[key] = sanitizeForSheet_(parseDomainList_(val).join(', '));
        } else if (key === 'appTitle') {
          sanitizedUpdates[key] = sanitizeForSheet_(normalizeText_(val, 80) || DEFAULT_CONFIG_.appTitle);
        } else if (key === 'appSubtitle') {
          sanitizedUpdates[key] = sanitizeForSheet_(normalizeText_(val, 140) || DEFAULT_CONFIG_.appSubtitle);
        } else if (key === 'maintenanceMessage') {
          sanitizedUpdates[key] = sanitizeForSheet_(normalizeText_(val, LIMITS_.MAX_TEXT_LENGTH) || DEFAULT_CONFIG_.maintenanceMessage);
        }
      });

      if (sanitizedUpdates.allowSelfEval === 'FALSE' && keysWhitelist.indexOf('requireSelfEval') !== -1) {
        sanitizedUpdates.requireSelfEval = 'FALSE';
      }

      const updatedRows = [];
      const seenKeys = new Set();
      for (let i = 1; i < data.length; i++) {
        const rowKey = normalizeText_(data[i][0], 80);
        if (!rowKey) continue;
        seenKeys.add(rowKey);
        if (Object.prototype.hasOwnProperty.call(sanitizedUpdates, rowKey)) {
          updatedRows.push([rowKey, sanitizedUpdates[rowKey]]);
        } else {
          updatedRows.push([rowKey, data[i][1]]);
        }
      }

      Object.keys(sanitizedUpdates).forEach(function (key) {
        if (!seenKeys.has(key)) {
          updatedRows.push([key, sanitizedUpdates[key]]);
        }
      });

      self.writeTableAtomic_(sheet, ['Key', 'Value'], updatedRows, [1]);
      self.clearCaches_();

      self.appendAuditLogUnlocked_(
        ss,
        'UPDATE_CONFIG',
        actorLabel,
        'Claves: ' + Object.keys(sanitizedUpdates).join(', ')
      );

      return self.getConfig_(true);
    });
  },

  /**
   * Devuelve correos normalizados y no vacíos del profesorado.
   */
  getTeachers_: function () {
    const sheet = this.getDb_().getSheetByName(SHEET_NAMES_.TEACHERS);
    if (!sheet) return [];
    const data = sheet.getDataRange().getValues();
    const teachers = [];
    for (let i = 1; i < data.length; i++) {
      const email = normalizeEmail_(data[i][0]);
      if (email && teachers.indexOf(email) === -1) {
        teachers.push(email);
      }
    }
    return teachers;
  },

  /**
   * Devuelve profesorado con nombre, filtrando filas sin correo válido.
   */
  getTeachersData_: function () {
    const sheet = this.getDb_().getSheetByName(SHEET_NAMES_.TEACHERS);
    if (!sheet) return [];
    const data = sheet.getDataRange().getValues();
    const teachers = [];
    const seen = new Set();
    for (let i = 1; i < data.length; i++) {
      const email = normalizeEmail_(data[i][0]);
      if (!email || seen.has(email)) continue;
      seen.add(email);
      teachers.push({
        email: email,
        name: normalizeText_(data[i][1], LIMITS_.MAX_SHORT_TEXT) || 'Docente'
      });
    }
    return teachers;
  },

  /**
   * Comprueba si un correo normalizado pertenece al profesorado.
   */
  isTeacher_: function (email) {
    const clean = normalizeEmail_(email);
    if (!clean) return false;
    return this.getTeachers_().indexOf(clean) !== -1;
  },

  /**
   * Busca un estudiante por correo normalizado.
   */
  getStudentByEmail_: function (email) {
    const clean = normalizeEmail_(email);
    if (!clean) return null;
    const sheet = this.getDb_().getSheetByName(SHEET_NAMES_.STUDENTS);
    if (!sheet) return null;
    const data = sheet.getDataRange().getValues();
    for (let i = 1; i < data.length; i++) {
      const rowEmail = normalizeEmail_(data[i][1]);
      if (rowEmail && rowEmail === clean) {
        return {
          name: normalizeText_(data[i][0], LIMITS_.MAX_SHORT_TEXT) || rowEmail,
          email: rowEmail,
          group: unsanitizeSheetString_(data[i][2])
        };
      }
    }
    return null;
  },

  /**
   * Obtiene todos los estudiantes válidos.
   */
  getStudents_: function () {
    const sheet = this.getDb_().getSheetByName(SHEET_NAMES_.STUDENTS);
    if (!sheet) return [];
    const data = sheet.getDataRange().getValues();
    const students = [];
    for (let i = 1; i < data.length; i++) {
      const name = normalizeText_(data[i][0], LIMITS_.MAX_SHORT_TEXT);
      const email = normalizeEmail_(data[i][1]);
      if (!name || !email) continue;
      students.push({
        name: name,
        email: email,
        group: unsanitizeSheetString_(data[i][2])
      });
    }
    return students;
  },

  /**
   * Valida y guarda la lista completa de estudiantes de forma atómica.
   */
  saveStudents_: function (students, actorLabel) {
    if (!Array.isArray(students)) {
      throw new Error('Formato de estudiantes no válido.');
    }
    if (students.length > LIMITS_.MAX_BATCH_ROWS) {
      throw new Error('Demasiados estudiantes en una sola operación.');
    }

    const seenEmails = new Set();
    const rows = [];
    for (let i = 0; i < students.length; i++) {
      const item = students[i] || {};
      const name = normalizeText_(item.name, LIMITS_.MAX_SHORT_TEXT);
      const email = normalizeEmail_(item.email);
      const group = normalizeText_(item.group, 80);

      if (!name || !email) {
        throw new Error('Fila ' + (i + 1) + ': cada estudiante debe tener nombre y un correo válido.');
      }
      if (seenEmails.has(email)) {
        throw new Error('Correo duplicado en la lista de estudiantes: ' + email);
      }
      seenEmails.add(email);
      rows.push([
        sanitizeForSheet_(name),
        sanitizeForSheet_(email),
        sanitizeForSheet_(group)
      ]);
    }

    const self = this;
    return this.withLock_(function () {
      const ss = self.getDb_();
      const sheet = self.ensureSheetWithHeaders_(ss, SHEET_NAMES_.STUDENTS, ['Name', 'Email', 'GroupCode']);
      self.writeTableAtomic_(sheet, ['Name', 'Email', 'GroupCode'], rows, [1, 2, 3]);
      self.appendAuditLogUnlocked_(ss, 'SAVE_STUDENTS', actorLabel, 'Total: ' + rows.length);
      return self.getStudents_();
    });
  },

  /**
   * Obtiene todos los grupos con coerción segura de tipos y validación de URL.
   */
  getGroups_: function () {
    const sheet = this.getDb_().getSheetByName(SHEET_NAMES_.GROUPS);
    if (!sheet) return [];
    const data = sheet.getDataRange().getValues();
    const groups = [];
    for (let i = 1; i < data.length; i++) {
      const code = unsanitizeSheetString_(data[i][0]);
      if (!code) continue;
      groups.push({
        code: code,
        name: normalizeText_(data[i][1], LIMITS_.MAX_SHORT_TEXT),
        gameTitle: normalizeText_(data[i][2], LIMITS_.MAX_SHORT_TEXT),
        image: validateHttpsUrl_(data[i][3], false)
      });
    }
    return groups;
  },

  /**
   * Valida y guarda la lista completa de grupos de forma atómica.
   */
  saveGroups_: function (groups, actorLabel) {
    if (!Array.isArray(groups)) {
      throw new Error('Formato de grupos no válido.');
    }
    if (groups.length > LIMITS_.MAX_BATCH_ROWS) {
      throw new Error('Demasiados grupos en una sola operación.');
    }

    const seenCodes = new Set();
    const rows = [];
    for (let i = 0; i < groups.length; i++) {
      const item = groups[i] || {};
      const code = normalizeText_(item.code, 40);
      const name = normalizeText_(item.name, LIMITS_.MAX_SHORT_TEXT);
      const gameTitle = normalizeText_(item.gameTitle, LIMITS_.MAX_SHORT_TEXT);
      const image = validateHttpsUrl_(item.image, true);

      if (!code) {
        throw new Error('Grupo #' + (i + 1) + ': el código del grupo es obligatorio.');
      }
      if (seenCodes.has(code)) {
        throw new Error('Código de grupo duplicado: ' + code);
      }
      seenCodes.add(code);
      rows.push([
        sanitizeForSheet_(code),
        sanitizeForSheet_(name),
        sanitizeForSheet_(gameTitle),
        sanitizeForSheet_(image)
      ]);
    }

    const self = this;
    return this.withLock_(function () {
      const ss = self.getDb_();
      const sheet = self.ensureSheetWithHeaders_(ss, SHEET_NAMES_.GROUPS, ['Code', 'Name', 'GameTitle', 'ImageURL']);
      self.writeTableAtomic_(sheet, ['Code', 'Name', 'GameTitle', 'ImageURL'], rows, [1, 2, 3, 4]);
      self.appendAuditLogUnlocked_(ss, 'SAVE_GROUPS', actorLabel, 'Total: ' + rows.length);
      return self.getGroups_();
    });
  },

  /**
   * Obtiene todas las preguntas válidas.
   */
  getQuestions_: function () {
    const sheet = this.getDb_().getSheetByName(SHEET_NAMES_.QUESTIONS);
    if (!sheet) return [];
    const data = sheet.getDataRange().getValues();
    const questions = [];
    for (let i = 1; i < data.length; i++) {
      const id = unsanitizeSheetString_(data[i][0]);
      const text = normalizeText_(data[i][1], 500);
      if (!id || !text) continue;
      const rawType = normalizeText_(data[i][2], 30).toUpperCase();
      const type = ALLOWED_QUESTION_TYPES_.indexOf(rawType) !== -1 ? rawType : 'TEXT';
      questions.push({
        id: id,
        text: text,
        type: type,
        required: parseBool_(data[i][3], false)
      });
    }
    return questions;
  },

  /**
   * Valida y guarda las preguntas preservando IDs estables de forma atómica.
   */
  saveQuestions_: function (questions, actorLabel) {
    if (!Array.isArray(questions)) {
      throw new Error('Formato de preguntas no válido.');
    }
    if (questions.length > LIMITS_.MAX_BATCH_ROWS) {
      throw new Error('Demasiadas preguntas en una sola operación.');
    }

    const seenIds = new Set();
    const rows = [];
    for (let i = 0; i < questions.length; i++) {
      const item = questions[i] || {};
      const id = normalizeText_(item.id, 40);
      const text = normalizeText_(item.text, 500);
      const rawType = normalizeText_(item.type, 30).toUpperCase();
      const required = Boolean(item.required);

      if (!id || !text) {
        throw new Error('Pregunta #' + (i + 1) + ': identificador y enunciado son obligatorios.');
      }
      if (ALLOWED_QUESTION_TYPES_.indexOf(rawType) === -1) {
        throw new Error('Tipo de pregunta no permitido: ' + rawType);
      }
      if (seenIds.has(id)) {
        throw new Error('ID de pregunta duplicado: ' + id);
      }
      seenIds.add(id);

      rows.push([
        sanitizeForSheet_(id),
        sanitizeForSheet_(text),
        rawType,
        required ? 'TRUE' : 'FALSE'
      ]);
    }

    const self = this;
    return this.withLock_(function () {
      const ss = self.getDb_();
      const sheet = self.ensureSheetWithHeaders_(ss, SHEET_NAMES_.QUESTIONS, ['ID', 'Text', 'Type', 'Required']);
      self.writeTableAtomic_(sheet, ['ID', 'Text', 'Type', 'Required'], rows, [1, 2]);
      self.appendAuditLogUnlocked_(ss, 'SAVE_QUESTIONS', actorLabel, 'Total: ' + rows.length);
      return self.getQuestions_();
    });
  },

  /**
   * Guarda o actualiza una evaluación completa de un revisor hacia un grupo bajo ScriptLock.
   */
  saveResponse_: function (reviewerEmail, targetGroup, validatedAnswers, actorLabel) {
    const cleanReviewer = normalizeEmail_(reviewerEmail);
    const cleanGroup = normalizeText_(targetGroup, 40);
    if (!cleanReviewer || !cleanGroup) {
      throw new Error('Revisor o grupo destino no válidos.');
    }

    const self = this;
    return this.withLock_(function () {
      const ss = self.getDb_();
      const headers = ['Timestamp', 'ReviewerEmail', 'TargetGroup', 'QuestionID', 'AnswerValue'];
      const sheet = self.ensureSheetWithHeaders_(ss, SHEET_NAMES_.RESPONSES, headers);
      const data = sheet.getDataRange().getValues();

      const keptRows = [];
      for (let i = 1; i < data.length; i++) {
        const rowEmail = normalizeEmail_(data[i][1]);
        const rowGroup = unsanitizeSheetString_(data[i][2]);
        if (!rowEmail || !rowGroup) continue;
        if (rowEmail === cleanReviewer && rowGroup === cleanGroup) continue;
        keptRows.push([
          data[i][0] instanceof Date ? data[i][0] : unsanitizeSheetString_(data[i][0]),
          sanitizeForSheet_(rowEmail),
          sanitizeForSheet_(rowGroup),
          sanitizeForSheet_(unsanitizeSheetString_(data[i][3])),
          typeof data[i][4] === 'number' ? data[i][4] : sanitizeForSheet_(String(data[i][4] === null || data[i][4] === undefined ? '' : data[i][4]))
        ]);
      }

      const now = new Date();
      validatedAnswers.forEach(function (ans) {
        keptRows.push([
          now,
          sanitizeForSheet_(cleanReviewer),
          sanitizeForSheet_(cleanGroup),
          sanitizeForSheet_(ans.questionId),
          ans.isScale ? ans.value : sanitizeForSheet_(ans.value)
        ]);
      });

      self.writeTableAtomic_(sheet, headers, keptRows, [2, 3, 4]);
      self.appendAuditLogUnlocked_(
        ss,
        'SUBMIT_REVIEW',
        actorLabel || cleanReviewer,
        'Grupo: ' + cleanGroup + ' (' + validatedAnswers.length + ' respuestas)'
      );
    });
  },

  /**
   * Obtiene respuestas previas enviadas por un revisor específico.
   */
  getResponsesByReviewer_: function (reviewerEmail) {
    const clean = normalizeEmail_(reviewerEmail);
    if (!clean) return [];
    const sheet = this.getDb_().getSheetByName(SHEET_NAMES_.RESPONSES);
    if (!sheet) return [];

    const data = sheet.getDataRange().getValues();
    const responses = [];
    for (let i = 1; i < data.length; i++) {
      const rowEmail = normalizeEmail_(data[i][1]);
      if (rowEmail !== clean) continue;
      let ts = data[i][0];
      if (ts instanceof Date) ts = ts.toISOString();
      else ts = unsanitizeSheetString_(ts);

      responses.push({
        timestamp: ts,
        targetGroup: unsanitizeSheetString_(data[i][2]),
        questionId: unsanitizeSheetString_(data[i][3]),
        value: data[i][4] === null || data[i][4] === undefined ? '' : String(data[i][4])
      });
    }
    return responses;
  },

  /**
   * Obtiene todas las respuestas registradas (uso exclusivo de profesorado).
   */
  getAllResponses_: function () {
    const sheet = this.getDb_().getSheetByName(SHEET_NAMES_.RESPONSES);
    if (!sheet) return [];
    const data = sheet.getDataRange().getValues();
    const responses = [];
    for (let i = 1; i < data.length; i++) {
      const rowEmail = normalizeEmail_(data[i][1]);
      const rowGroup = unsanitizeSheetString_(data[i][2]);
      if (!rowEmail || !rowGroup) continue;

      let ts = data[i][0];
      if (ts instanceof Date) ts = ts.toISOString();
      else ts = unsanitizeSheetString_(ts);

      responses.push({
        timestamp: ts,
        reviewerEmail: rowEmail,
        targetGroup: rowGroup,
        questionId: unsanitizeSheetString_(data[i][3]),
        value: data[i][4] === null || data[i][4] === undefined ? '' : String(data[i][4])
      });
    }
    return responses;
  },

  /**
   * Obtiene respuestas anónimas recibidas por un grupo.
   * Si includeTeacherFlag es false, omite por completo `isTeacher` en el payload (RLS).
   * Si shuffleComments es true, baraja el orden para evitar correlacionar revisores.
   */
  getResponsesForGroup_: function (targetGroup, includeTeacherFlag, shuffleComments) {
    const cleanGroup = normalizeText_(targetGroup, 40);
    if (!cleanGroup) return [];
    const sheet = this.getDb_().getSheetByName(SHEET_NAMES_.RESPONSES);
    if (!sheet) return [];

    const data = sheet.getDataRange().getValues();
    const teachers = includeTeacherFlag ? this.getTeachers_() : [];
    const responses = [];

    for (let i = 1; i < data.length; i++) {
      const rowGroup = unsanitizeSheetString_(data[i][2]);
      if (rowGroup !== cleanGroup) continue;

      const entry = {
        questionId: unsanitizeSheetString_(data[i][3]),
        value: data[i][4] === null || data[i][4] === undefined ? '' : String(data[i][4])
      };

      if (includeTeacherFlag) {
        const rowEmail = normalizeEmail_(data[i][1]);
        entry.isTeacher = Boolean(rowEmail && teachers.indexOf(rowEmail) !== -1);
      }

      responses.push(entry);
    }

    if (shuffleComments && responses.length > 1) {
      for (let j = responses.length - 1; j > 0; j--) {
        const k = Math.floor(Math.random() * (j + 1));
        const tmp = responses[j];
        responses[j] = responses[k];
        responses[k] = tmp;
      }
    }

    return responses;
  },

  /**
   * Calcula las medias globales (media no ponderada de las medias de grupo)
   * por cada pregunta de escala numérica (1-10).
   */
  getGlobalScaleAverages_: function (questions) {
    const qList = Array.isArray(questions) ? questions : this.getQuestions_();
    const scaleIds = new Set();
    qList.forEach(function (q) {
      if (q && q.type === 'SCALE_1_10' && q.id) {
        scaleIds.add(String(q.id));
      }
    });
    if (scaleIds.size === 0) return {};

    const sheet = this.getDb_().getSheetByName(SHEET_NAMES_.RESPONSES);
    if (!sheet) return {};

    const data = sheet.getDataRange().getValues();
    const accByQuestion = {};

    for (let i = 1; i < data.length; i++) {
      const rowGroup = unsanitizeSheetString_(data[i][2]);
      const qId = unsanitizeSheetString_(data[i][3]);
      const rawVal = data[i][4];
      if (!rowGroup || !scaleIds.has(qId) || rawVal === null || rawVal === undefined) continue;

      const strVal = String(rawVal).trim();
      if (!strVal) continue;
      const num = Number(strVal);
      if (!Number.isFinite(num) || num < 1 || num > 10) continue;

      if (!accByQuestion[qId]) accByQuestion[qId] = {};
      if (!accByQuestion[qId][rowGroup]) {
        accByQuestion[qId][rowGroup] = { sum: 0, count: 0 };
      }
      accByQuestion[qId][rowGroup].sum += num;
      accByQuestion[qId][rowGroup].count += 1;
    }

    const result = {};
    Object.keys(accByQuestion).forEach(function (qId) {
      const groupMap = accByQuestion[qId];
      let sumOfGroupMeans = 0;
      let groupCount = 0;
      Object.keys(groupMap).forEach(function (gCode) {
        const entry = groupMap[gCode];
        if (entry.count > 0) {
          sumOfGroupMeans += entry.sum / entry.count;
          groupCount += 1;
        }
      });
      if (groupCount > 0) {
        result[qId] = {
          avg: Number((sumOfGroupMeans / groupCount).toFixed(1)),
          groupCount: groupCount
        };
      }
    });

    return result;
  },

  /**
   * Devuelve resumen de estado de las pestañas para el modal de administración en Sheets.
   */
  getAuditStatusSummary_: function () {
    const ss = this.getDb_();
    const sheets = Object.keys(SHEET_NAMES_).map(function (k) {
      const name = SHEET_NAMES_[k];
      const sh = ss.getSheetByName(name);
      return {
        name: name,
        exists: Boolean(sh),
        rows: sh ? Math.max(0, sh.getLastRow() - 1) : 0
      };
    });
    let ownerDomain = '';
    try {
      const owner = ss.getOwner();
      ownerDomain = owner ? extractDomain_(owner.getEmail()) : '';
    } catch (err) {
      ownerDomain = '';
    }
    if (!ownerDomain) {
      ownerDomain = extractDomain_(Session.getEffectiveUser().getEmail());
    }

    return {
      sheets: sheets,
      ownerDomain: ownerDomain,
      config: this.getConfig_(true)
    };
  },

  /**
   * Lee la URL desplegada de la WebApp almacenada en ScriptProperties.
   */
  getSavedWebAppUrl_: function () {
    try {
      const raw = PropertiesService.getScriptProperties().getProperty(PROP_WEBAPP_URL_) || '';
      return validateWebAppUrl_(raw, false);
    } catch (err) {
      return '';
    }
  },

  /**
   * Valida y guarda (o elimina si viene vacía) la URL de la WebApp en ScriptProperties.
   */
  saveWebAppUrl_: function (url, actorLabel) {
    const cleanUrl = validateWebAppUrl_(url, true);
    const props = PropertiesService.getScriptProperties();
    if (!cleanUrl) {
      props.deleteProperty(PROP_WEBAPP_URL_);
      this.appendAuditLog_('CLEAR_WEBAPP_URL', actorLabel, 'URL eliminada');
      return { success: true, url: '' };
    }
    props.setProperty(PROP_WEBAPP_URL_, cleanUrl);
    this.appendAuditLog_('SAVE_WEBAPP_URL', actorLabel, 'URL registrada');
    return { success: true, url: cleanUrl };
  }
};
