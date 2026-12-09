#!/usr/bin/env node
'use strict';

/**
 * Gate de verificación local sin dependencias externas (solo módulos nativos de Node.js).
 * Valida:
 *  1. Manifiesto appsscript.json, scopes mínimos, @OnlyCurrentDoc e higiene de repositorio.
 *  2. Compilación de todos los .gs y <script> en .html + allowlist exacta de funciones públicas.
 *  3. Contrato RPC cliente -> servidor y paso obligatorio de DIALOG_TOKEN en AdminModal.html.
 *  4. Suite de seguridad y regresión en VM simulando Google Apps Script.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

const EXPECTED_SCOPES = [
  'https://www.googleapis.com/auth/script.container.ui',
  'https://www.googleapis.com/auth/spreadsheets.currentonly',
  'https://www.googleapis.com/auth/userinfo.email'
];

const PUBLIC_FUNCTION_ALLOWLIST = [
  'doGet',
  'onOpen',
  'menuOpenWebAppDialog',
  'menuShowDeployDialog',
  'menuOpenAdminModal',
  'menuSetupSheets',
  'menuClearCache',
  'menuShowAboutDialog',
  'apiAdminGetStatus',
  'apiAdminRepairSheets',
  'apiAdminClearCache',
  'apiAdminSaveMaintenance',
  'apiAdminSaveWebAppUrl',
  'apiGetInitialState',
  'apiGetTeacherDashboard',
  'apiUpdateConfig',
  'apiSaveQuestions',
  'apiSaveGroups',
  'apiSaveStudents',
  'apiGetGroupReport',
  'apiGetStudentDashboard',
  'apiSubmitReview',
  'apiGetMyGroupFeedback'
];

function readProjectFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function listProjectFiles(ext) {
  return fs.readdirSync(ROOT)
    .filter(function (f) { return f.endsWith(ext); })
    .sort();
}

// ==========================================
// GATE 1: Manifiesto, Scopes e Higiene
// ==========================================
function runManifestAndHygieneGate() {
  const manifest = JSON.parse(readProjectFile('appsscript.json'));
  assert.strictEqual(manifest.runtimeVersion, 'V8', 'runtimeVersion debe ser V8');
  assert.ok(manifest.webapp, 'Falta sección webapp en appsscript.json');
  assert.strictEqual(manifest.webapp.executeAs, 'USER_DEPLOYING', 'executeAs debe ser USER_DEPLOYING');
  assert.strictEqual(manifest.webapp.access, 'DOMAIN', 'access debe ser DOMAIN');

  const scopes = (manifest.oauthScopes || []).slice().sort();
  assert.deepStrictEqual(scopes, EXPECTED_SCOPES.slice().sort(), 'oauthScopes debe coincidir exactamente con los scopes mínimos aprobados');

  const gsFiles = listProjectFiles('.gs');
  assert.ok(gsFiles.length >= 3, 'Se esperan archivos .gs (Config.gs, Model.gs, Code.gs)');
  gsFiles.forEach(function (file) {
    const src = readProjectFile(file);
    assert.ok(src.includes('@OnlyCurrentDoc'), file + ' debe declarar @OnlyCurrentDoc');
  });

  const legacyJs = ['Code.js', 'Model.js'].filter(function (f) {
    return fs.existsSync(path.join(ROOT, f));
  });
  assert.deepStrictEqual(legacyJs, [], 'No deben quedar archivos heredados Code.js/Model.js');

  const claspIgnore = readProjectFile('.claspignore');
  ['**/**', '!appsscript.json', '!*.gs', '!*.html'].forEach(function (line) {
    assert.ok(claspIgnore.includes(line), '.claspignore debe incluir ' + line);
  });

  const gitIgnore = readProjectFile('.gitignore');
  assert.ok(gitIgnore.includes('.clasp*.json'), '.gitignore debe excluir .clasp*.json');
  assert.ok(gitIgnore.includes('.clasprc.json'), '.gitignore debe excluir .clasprc.json');
  assert.ok(gitIgnore.includes('*.gdsheet'), '.gitignore debe excluir *.gdsheet');
  assert.ok(fs.existsSync(path.join(ROOT, '.clasp.json.example')), 'Debe existir .clasp.json.example');
  assert.ok(fs.existsSync(path.join(ROOT, '.github', 'workflows', 'verify.yml')), 'Debe existir workflow CI en .github/workflows/verify.yml');

  // Higiene pública: verificar que .clasp.json no esté rastreado y que no haya IDs/correos reales en el repo
  try {
    const trackedClasp = execFileSync('git', ['ls-files', '.clasp.json', '.clasprc.json'], { cwd: ROOT, encoding: 'utf8' }).trim();
    assert.strictEqual(trackedClasp, '', '.clasp.json y .clasprc.json nunca deben estar rastreados en Git');
    const trackedDriveStubs = execFileSync('git', ['ls-files', '*.gdsheet', '*.gsheet', '*.gddoc', '*.gdslides'], { cwd: ROOT, encoding: 'utf8' }).trim();
    assert.strictEqual(trackedDriveStubs, '', 'Los accesos directos locales de Drive/Insync (*.gdsheet) nunca deben estar rastreados en Git');
  } catch (err) {
    if (err && err.code === 'ERR_ASSERTION') throw err;
  }

  const allowedSyntheticDomains = new Set([
    'ejemplo.edu',
    'uni.edu',
    'other.org',
    'dominio.com',
    'example.com',
    'evil.test'
  ]);
  const filesToScan = fs.readdirSync(ROOT)
    .filter(function (f) {
      return !f.startsWith('.git') &&
        f !== '.clasp.json' &&
        f !== '.clasprc.json' &&
        !/\.(gdsheet|gsheet|gddoc|gdslides)$/i.test(f) &&
        fs.statSync(path.join(ROOT, f)).isFile();
    })
    .concat([path.join('tests', 'verify_gamedev_peer_review.js')]);

  const PUBLIC_TEMPLATE_SHEET_ID = '1oY8MsmCFSwZol6ktBcbomMmW4P4Oz0CbPnKnvdYIAkE';
  const emailScanRegex = /\b[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;
  const sheetIdUrlRegex = /docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]{25,})/g;
  const driveIdUrlRegex = /drive\.google\.com\/(?:thumbnail\?id=|file\/d\/)[A-Za-z0-9_-]{15,}/;

  filesToScan.forEach(function (f) {
    const content = readProjectFile(f);
    let sm;
    sheetIdUrlRegex.lastIndex = 0;
    while ((sm = sheetIdUrlRegex.exec(content)) !== null) {
      const isAllowedPublicTemplate = (f === 'README.md' && sm[1] === PUBLIC_TEMPLATE_SHEET_ID);
      assert.ok(isAllowedPublicTemplate, 'URL de Google Sheets real detectada en ' + f + ': ' + sm[0]);
    }
    assert.ok(!driveIdUrlRegex.test(content), 'URL de Drive real detectada en ' + f);

    let em;
    emailScanRegex.lastIndex = 0;
    while ((em = emailScanRegex.exec(content)) !== null) {
      const domain = em[1].toLowerCase();
      assert.ok(allowedSyntheticDomains.has(domain), 'Correo potencialmente real detectado en ' + f + ': ' + em[0]);
    }
  });

  console.log('✓ Gate 1: Manifiesto, scopes mínimos, @OnlyCurrentDoc e higiene OK');
}

// ==========================================
// GATE 2: Sintaxis, Allowlist Pública y Cero CDNs
// ==========================================
function runSyntaxAndAllowlistGate() {
  const gsFiles = listProjectFiles('.gs');
  const foundPublic = [];

  gsFiles.forEach(function (file) {
    const src = readProjectFile(file);
    new vm.Script(src, { filename: file });

    const fnRegex = /^function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/gm;
    let m;
    while ((m = fnRegex.exec(src)) !== null) {
      const fnName = m[1];
      if (!fnName.endsWith('_')) {
        foundPublic.push(fnName);
      }
    }
  });

  assert.deepStrictEqual(
    foundPublic.slice().sort(),
    PUBLIC_FUNCTION_ALLOWLIST.slice().sort(),
    'Las funciones globales sin sufijo `_` deben coincidir exactamente con la allowlist'
  );

  const configSrc = readProjectFile('Config.gs');
  assert.ok(/const\s+DEV_IMPERSONATE_ENABLED_\s*=\s*false\s*;/.test(configSrc), 'DEV_IMPERSONATE_ENABLED_ debe estar en false');
  assert.ok(/const\s+DEV_IMPERSONATE_EMAIL_\s*=\s*''\s*;/.test(configSrc), 'DEV_IMPERSONATE_EMAIL_ debe estar vacío');

  const htmlFiles = listProjectFiles('.html');
  htmlFiles.forEach(function (file) {
    const html = readProjectFile(file);
    assert.ok(!/cdn\.tailwindcss\.com|cdn\.jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com/i.test(html),
      file + ' no debe depender de CDNs externos');

    const scriptRegex = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
    let sm;
    let idx = 0;
    while ((sm = scriptRegex.exec(html)) !== null) {
      idx++;
      const sanitizedJs = sm[1].replace(/<\?[\s\S]*?\?>/g, '"__SCRIPTLET__"');
      new vm.Script(sanitizedJs, { filename: file + '#script' + idx });
      assert.ok(!/\b(?:alert|confirm|prompt)\s*\(/.test(sanitizedJs), file + ' no debe usar alert()/confirm()/prompt()');
    }
  });

  const aboutHtml = readProjectFile('AboutDialog.html');
  assert.ok(aboutHtml.includes('data:image/webp;base64,'), 'AboutDialog.html debe embeber su banner en WebP Base64');
  assert.ok(!/<img[^>]+src=["']https?:/i.test(aboutHtml), 'AboutDialog.html no debe cargar imágenes externas');

  console.log('✓ Gate 2: Sintaxis, allowlist pública (' + foundPublic.length + ' endpoints) y cero CDNs OK');
}

// ==========================================
// GATE 3: Contrato RPC Cliente <-> Servidor
// ==========================================
function extractBalancedArgs(str, openParenIdx) {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  for (let i = openParenIdx; i < str.length; i++) {
    const ch = str[i];
    const prev = i > 0 ? str[i - 1] : '';
    if (prev === '\\') continue;
    if (!inDouble && !inTemplate && ch === "'") inSingle = !inSingle;
    else if (!inSingle && !inTemplate && ch === '"') inDouble = !inDouble;
    else if (!inSingle && !inDouble && ch === '`') inTemplate = !inTemplate;
    else if (!inSingle && !inDouble && !inTemplate) {
      if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth === 0) {
          return { args: str.slice(openParenIdx + 1, i), endIdx: i };
        }
      }
    }
  }
  throw new Error('Paréntesis no balanceados en llamada google.script.run');
}

function runRpcContractGate() {
  const htmlFiles = listProjectFiles('.html');
  let totalCalls = 0;

  htmlFiles.forEach(function (file) {
    const html = readProjectFile(file);
    const startRegex = /google\.script\.run\b/g;
    let sm;
    while ((sm = startRegex.exec(html)) !== null) {
      let pos = sm.index + sm[0].length;
      let targetFn = '';
      let targetArgs = '';

      while (true) {
        const rest = html.slice(pos);
        const chainMatch = /^\s*\.\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/.exec(rest);
        if (!chainMatch) break;
        const methodName = chainMatch[1];
        const openIdx = pos + chainMatch[0].length - 1;
        const balanced = extractBalancedArgs(html, openIdx);
        pos = balanced.endIdx + 1;

        if (methodName === 'withSuccessHandler' || methodName === 'withFailureHandler' || methodName === 'withUserObject') {
          continue;
        }
        targetFn = methodName;
        targetArgs = balanced.args.trim();
        break;
      }

      assert.ok(targetFn, file + ' contiene google.script.run sin método destino');
      totalCalls++;
      assert.ok(PUBLIC_FUNCTION_ALLOWLIST.includes(targetFn),
        file + ' invoca RPC no autorizada o inexistente: ' + targetFn);

      if (file === 'AdminModal.html' || file === 'DeployDialog.html') {
        assert.ok(targetFn.startsWith('apiAdmin'), file + ' debe invocar solo RPCs apiAdmin*: ' + targetFn);
        assert.ok(targetArgs.startsWith('DIALOG_TOKEN'), file + ' debe pasar DIALOG_TOKEN en ' + targetFn);
      }
    }
  });

  assert.ok(totalCalls >= 14, 'Se esperan llamadas RPC verificadas en HTML (encontradas: ' + totalCalls + ')');
  console.log('✓ Gate 3: Contrato RPC y token de diálogo (' + totalCalls + ' llamadas) OK');
}

// ==========================================
// Mocks de Google Apps Script para VM
// ==========================================
function createGasSandbox(opts) {
  const options = opts || {};
  const sheets = new Map();
  const cacheStore = new Map();
  let isLocked = false;
  let waitLockCount = 0;
  let releaseLockCount = 0;
  const scriptProps = new Map();
  let lastModalTemplate = null;

  function makeSheet(name) {
    const grid = []; // 0-indexed rows of arrays
    const validations = new Map();
    const formats = new Map();

    function ensureRow(rIdx, cCount) {
      while (grid.length <= rIdx) grid.push([]);
      while (grid[rIdx].length < cCount) grid[rIdx].push('');
    }

    const sheetObj = {
      getName: function () { return name; },
      getLastRow: function () {
        for (let r = grid.length - 1; r >= 0; r--) {
          if (grid[r].some(function (v) { return v !== '' && v !== null && v !== undefined; })) {
            return r + 1;
          }
        }
        return 0;
      },
      getMaxRows: function () { return Math.max(100, grid.length); },
      getDataRange: function () {
        const lastR = sheetObj.getLastRow();
        let maxC = 1;
        for (let r = 0; r < lastR; r++) {
          if (grid[r].length > maxC) maxC = grid[r].length;
        }
        return sheetObj.getRange(1, 1, Math.max(1, lastR), maxC);
      },
      getRange: function (row, col, numRows, numCols) {
        const rStart = row - 1;
        const cStart = col - 1;
        const rCount = numRows || 1;
        const cCount = numCols || 1;

        return {
          getValues: function () {
            const out = [];
            for (let r = 0; r < rCount; r++) {
              const rowArr = [];
              const srcRow = grid[rStart + r] || [];
              for (let c = 0; c < cCount; c++) {
                const v = srcRow[cStart + c];
                rowArr.push(v === undefined ? '' : v);
              }
              out.push(rowArr);
            }
            return out;
          },
          setValues: function (values) {
            for (let r = 0; r < values.length; r++) {
              ensureRow(rStart + r, cStart + values[r].length);
              for (let c = 0; c < values[r].length; c++) {
                grid[rStart + r][cStart + c] = values[r][c];
              }
            }
          },
          clearContent: function () {
            for (let r = 0; r < rCount; r++) {
              if (!grid[rStart + r]) continue;
              for (let c = 0; c < cCount; c++) {
                if (cStart + c < grid[rStart + r].length) {
                  grid[rStart + r][cStart + c] = '';
                }
              }
            }
          },
          setNumberFormat: function (fmt) {
            formats.set(row + ':' + col + ':' + rCount + ':' + cCount, fmt);
          },
          setDataValidation: function (rule) {
            validations.set(row + ':' + col, rule);
          }
        };
      },
      _grid: grid
    };

    sheets.set(name, sheetObj);
    return sheetObj;
  }

  const state = {
    activeEmail: options.activeEmail !== undefined ? options.activeEmail : 'teacher@uni.edu',
    effectiveEmail: options.effectiveEmail !== undefined ? options.effectiveEmail : 'teacher@uni.edu',
    ownerEmail: options.ownerEmail !== undefined ? options.ownerEmail : 'teacher@uni.edu',
    editors: options.editors !== undefined ? options.editors : ['teacher@uni.edu'],
    sheets: sheets,
    getLockStats: function () {
      return { isLocked: isLocked, waitLockCount: waitLockCount, releaseLockCount: releaseLockCount };
    },
    getLastModalTemplate: function () {
      return lastModalTemplate;
    }
  };

  const ssObj = {
    getSheetByName: function (name) { return sheets.get(name) || null; },
    insertSheet: function (name) { return makeSheet(name); },
    getOwner: function () { return { getEmail: function () { return state.ownerEmail; } }; },
    getEditors: function () {
      return state.editors.map(function (em) {
        return { getEmail: function () { return em; } };
      });
    },
    toast: function () {}
  };

  const sandbox = {
    console: console,
    Date: Date,
    Math: Math,
    JSON: JSON,
    Array: Array,
    Object: Object,
    String: String,
    Number: Number,
    Boolean: Boolean,
    RegExp: RegExp,
    Error: Error,
    Set: Set,
    Map: Map,
    parseInt: parseInt,
    Number_isFinite: Number.isFinite,
    Logger: { log: function () {} },
    Utilities: {
      getUuid: function () { return crypto.randomUUID(); }
    },
    Session: {
      getActiveUser: function () { return { getEmail: function () { return state.activeEmail; } }; },
      getEffectiveUser: function () { return { getEmail: function () { return state.effectiveEmail; } }; }
    },
    LockService: {
      getScriptLock: function () {
        return {
          waitLock: function () {
            if (isLocked) {
              throw new Error('LOCK_REENTRANCY_DETECTED');
            }
            isLocked = true;
            waitLockCount++;
          },
          releaseLock: function () {
            if (isLocked) {
              isLocked = false;
              releaseLockCount++;
            }
          }
        };
      }
    },
    CacheService: {
      getScriptCache: function () {
        return {
          get: function (k) { return cacheStore.has(k) ? cacheStore.get(k) : null; },
          put: function (k, v) { cacheStore.set(k, String(v)); },
          remove: function (k) { cacheStore.delete(k); }
        };
      }
    },
    PropertiesService: {
      getScriptProperties: function () {
        return {
          getProperty: function (k) { return scriptProps.has(k) ? scriptProps.get(k) : null; },
          setProperty: function (k, v) { scriptProps.set(k, String(v)); },
          deleteProperty: function (k) { scriptProps.delete(k); }
        };
      }
    },
    ScriptApp: {
      getScriptId: function () { return 'MOCK_SCRIPT_ID_12345'; }
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: function () { return ssObj; },
      getUi: function () {
        return {
          createMenu: function () {
            const menu = {
              addItem: function () { return menu; },
              addSeparator: function () { return menu; },
              addToUi: function () {}
            };
            return menu;
          },
          showModalDialog: function () {},
          alert: function () {}
        };
      },
      newDataValidation: function () {
        const builder = {
          requireValueInList: function () { return builder; },
          setAllowInvalid: function () { return builder; },
          build: function () { return { type: 'LIST' }; }
        };
        return builder;
      }
    },
    HtmlService: {
      XFrameOptionsMode: { DEFAULT: 'DEFAULT', ALLOWALL: 'ALLOWALL' },
      createTemplateFromFile: function (name) {
        const tmpl = {
          _name: name,
          dialogToken: '',
          evaluate: function () {
            lastModalTemplate = tmpl;
            const out = {
              setTitle: function () { return out; },
              addMetaTag: function () { return out; },
              setXFrameOptionsMode: function () { return out; },
              setWidth: function () { return out; },
              setHeight: function () { return out; },
              getContent: function () { return '<html></html>'; }
            };
            return out;
          }
        };
        return tmpl;
      },
      createHtmlOutputFromFile: function () {
        return { getContent: function () { return '<div>partial</div>'; } };
      }
    },
    _state: state
  };

  vm.createContext(sandbox);
  const files = ['Config.gs', 'Model.gs', 'Code.gs'];
  files.forEach(function (file) {
    let src = readProjectFile(file);
    if (options.overrideImpersonate && file === 'Config.gs') {
      src = src
        .replace('const DEV_IMPERSONATE_ENABLED_ = false;', 'const DEV_IMPERSONATE_ENABLED_ = true;')
        .replace("const DEV_IMPERSONATE_EMAIL_ = '';", "const DEV_IMPERSONATE_EMAIL_ = '" + options.overrideImpersonate + "';");
    }
    vm.runInContext(src, sandbox, { filename: file });
  });

  return sandbox;
}

// ==========================================
// GATE 4: Suite de Seguridad y Regresión
// ==========================================
function runVmSecurityAndRegressionSuite() {
  const gs = createGasSandbox({
    activeEmail: 'teacher@uni.edu',
    effectiveEmail: 'teacher@uni.edu',
    ownerEmail: 'teacher@uni.edu',
    editors: ['teacher@uni.edu']
  });

  // 1. Setup inicial no destructivo y semillas
  gs.onOpen({});
  assert.ok(gs.doGet({}), 'doGet debe devolver salida HTML válida');
  gs.menuSetupSheets();
  assert.ok(gs._state.sheets.has('Config'));
  assert.ok(gs._state.sheets.has('Profesorado'));
  assert.ok(gs._state.sheets.has('Estudiantes'));
  assert.ok(gs._state.sheets.has('Grupos'));
  assert.ok(gs._state.sheets.has('Preguntas'));
  assert.ok(gs._state.sheets.has('Respuestas'));
  assert.ok(gs._state.sheets.has('Auditoría'));

  // Insertar fila vacía intencional en Profesorado y Estudiantes (prueba de escalada clásica)
  gs._state.sheets.get('Profesorado').getRange(3, 1, 1, 2).setValues([['', '']]);
  gs._state.sheets.get('Estudiantes').getRange(2, 1, 1, 3).setValues([['', '', '']]);

  // Cargar grupos (incluyendo código numérico 101 para prueba de coerción), preguntas y estudiantes
  gs.apiSaveGroups([
    { code: 'G01', name: 'Pueblo Uno', gameTitle: 'Juego Uno', image: 'https://example.com/g1.png' },
    { code: 101, name: 'Pueblo Dos', gameTitle: 'Juego Dos', image: '' }
  ]);
  gs.apiSaveQuestions([
    { id: 'Q1', text: 'Jugabilidad', type: 'SCALE_1_10', required: true },
    { id: 'Q2', text: 'Arte', type: 'SCALE_1_10', required: true },
    { id: 'Q3', text: 'Comentarios', type: 'TEXT', required: true }
  ]);
  gs.apiSaveStudents([
    { name: 'Estudiante Uno', email: ' Student1@Uni.edu ', group: 'G01' },
    { name: 'Estudiante Dos', email: 'student2@uni.edu', group: '101' }
  ]);

  // 2. Fail-Closed ante email vacío (aunque haya filas vacías en Profesorado)
  gs._state.activeEmail = '';
  const anonState = gs.apiGetInitialState();
  assert.strictEqual(anonState.status, 'NO_SESSION_EMAIL');
  assert.strictEqual(anonState.isTeacher, false);
  assert.throws(function () { gs.apiGetTeacherDashboard(); });

  // 3. Bloqueo de estudiante en RPCs docentes y de menú
  gs._state.activeEmail = 'student1@uni.edu';
  const stInit = gs.apiGetInitialState();
  assert.strictEqual(stInit.status, 'OK');
  assert.strictEqual(stInit.isTeacher, false);
  assert.strictEqual(stInit.studentData.email, 'student1@uni.edu');

  [
    function () { gs.apiGetTeacherDashboard(); },
    function () { gs.apiUpdateConfig({ surveyActive: true }); },
    function () { gs.apiSaveQuestions([]); },
    function () { gs.apiSaveGroups([]); },
    function () { gs.apiSaveStudents([]); },
    function () { gs.apiGetGroupReport('G01'); },
    function () { gs.menuSetupSheets(); },
    function () { gs.menuClearCache(); },
    function () { gs.menuOpenWebAppDialog(); },
    function () { gs.menuShowDeployDialog(); },
    function () { gs.menuOpenAdminModal(); },
    function () { gs.menuShowAboutDialog(); },
    function () { gs.apiAdminSaveWebAppUrl('forged', 'https://script.google.com/macros/s/abc/exec'); }
  ].forEach(function (fn) {
    assert.throws(fn, /Acceso restringido|UNAUTHORIZED_ADMIN/);
  });

  // 4. Defensa lateral: dialogToken ausente, forjado o de otro admin y modal Acerca de / Despliegue
  gs._state.activeEmail = 'teacher@uni.edu';
  gs.menuShowAboutDialog();
  const aboutTmpl = gs._state.getLastModalTemplate();
  assert.strictEqual(aboutTmpl._name, 'AboutDialog');
  assert.strictEqual(aboutTmpl.APP_NAME, 'GameDev Peer Review');
  assert.ok(aboutTmpl.VERSION && aboutTmpl.APP_REPO_URL && aboutTmpl.accentColor);

  // Sin URL guardada, menuOpenWebAppDialog redirige al asistente DeployDialog
  gs.menuOpenWebAppDialog();
  const deployTmpl = gs._state.getLastModalTemplate();
  assert.strictEqual(deployTmpl._name, 'DeployDialog');
  assert.ok(deployTmpl.editorUrl.includes('MOCK_SCRIPT_ID_12345'));
  assert.ok(deployTmpl.dialogToken, 'menuShowDeployDialog debe emitir dialogToken');

  assert.throws(function () { gs.apiAdminSaveWebAppUrl('bad-token', 'https://script.google.com/macros/s/abc/exec'); }, /INVALID_DIALOG_TOKEN/);
  assert.throws(function () { gs.apiAdminSaveWebAppUrl(deployTmpl.dialogToken, 'https://evil.test/phish'); }, /La URL debe comenzar por/);
  const savedUrlRes = gs.apiAdminSaveWebAppUrl(deployTmpl.dialogToken, 'https://script.google.com/macros/s/AKfycbTestDeploy123/exec');
  assert.strictEqual(savedUrlRes.success, true);
  assert.strictEqual(gs.apiGetTeacherDashboard().webAppUrl, 'https://script.google.com/macros/s/AKfycbTestDeploy123/exec');

  gs.menuOpenWebAppDialog();
  const openTmpl = gs._state.getLastModalTemplate();
  assert.strictEqual(openTmpl._name, 'OpenWebAppDialog');
  assert.strictEqual(openTmpl.projectorUrl, 'https://script.google.com/macros/s/AKfycbTestDeploy123/exec?qr=1');

  gs.menuOpenAdminModal();
  const validToken = gs._state.getLastModalTemplate().dialogToken;
  assert.ok(validToken, 'menuOpenAdminModal debe emitir dialogToken');
  const adminStatus = gs.apiAdminGetStatus(validToken);
  assert.strictEqual(adminStatus.sheets.length, 7);
  assert.strictEqual(adminStatus.ownerDomain, 'uni.edu');

  assert.throws(function () { gs.apiAdminGetStatus(''); }, /INVALID_DIALOG_TOKEN/);
  assert.throws(function () { gs.apiAdminRepairSheets('forged-token'); }, /INVALID_DIALOG_TOKEN/);

  // Otro editor con token del primer profesor es rechazado
  gs._state.editors.push('teacher2@uni.edu');
  gs._state.activeEmail = 'teacher2@uni.edu';
  assert.throws(function () { gs.apiAdminClearCache(validToken); }, /INVALID_DIALOG_TOKEN/);
  gs._state.activeEmail = 'teacher@uni.edu';

  // 5. Listas de acceso: BLACKLIST (sin exención docente) > ALLOWED_DOMAINS > MAINTENANCE
  gs.apiAdminSaveMaintenance(validToken, {
    maintenanceMode: true,
    maintenanceMessage: 'Parada técnica',
    allowedDomains: 'uni.edu',
    blacklist: 'blocked@uni.edu'
  });

  // Estudiante en mantenimiento recibe minimalSettings y no ve preguntas/config interna
  gs._state.activeEmail = 'student1@uni.edu';
  const maintInit = gs.apiGetInitialState();
  assert.strictEqual(maintInit.status, 'MAINTENANCE');
  assert.strictEqual(maintInit.config.maintenanceMessage, 'Parada técnica');
  assert.strictEqual(Object.prototype.hasOwnProperty.call(maintInit.config, 'blacklist'), false);
  assert.throws(function () { gs.apiGetStudentDashboard(); });

  // Docente sigue entrando en mantenimiento
  gs._state.activeEmail = 'teacher@uni.edu';
  assert.strictEqual(gs.apiGetInitialState().status, 'OK');

  // Blacklist bloquea incluso si el correo se añade a Profesorado
  gs._state.sheets.get('Profesorado').getRange(4, 1, 1, 2).setValues([['blocked@uni.edu', 'Docente Bloqueado']]);
  gs._state.activeEmail = 'blocked@uni.edu';
  const blState = gs.apiGetInitialState();
  assert.strictEqual(blState.status, 'UNAUTHORIZED');
  assert.strictEqual(blState.reason, 'BLACKLISTED');

  // Restaurar mantenimiento off y dominio distinto
  gs._state.activeEmail = 'teacher@uni.edu';
  gs.apiSaveStudents([
    { name: 'Estudiante Uno', email: 'student1@uni.edu', group: 'G01' },
    { name: 'Estudiante Dos', email: 'student2@uni.edu', group: '101' },
    { name: 'Externo', email: 'ext@other.org', group: 'G01' }
  ]);
  gs.apiAdminSaveMaintenance(validToken, {
    maintenanceMode: false,
    allowedDomains: 'uni.edu',
    blacklist: ''
  });
  gs._state.activeEmail = 'ext@other.org';
  const domState = gs.apiGetInitialState();
  assert.strictEqual(domState.status, 'UNAUTHORIZED');
  assert.strictEqual(domState.reason, 'DOMAIN_NOT_ALLOWED');

  // Si allowedDomains está vacío, se permiten todos los dominios registrados
  gs._state.activeEmail = 'teacher@uni.edu';
  gs.apiAdminSaveMaintenance(validToken, { allowedDomains: '' });
  gs._state.activeEmail = 'ext@other.org';
  assert.strictEqual(gs.apiGetInitialState().status, 'OK');

  // 6. Validación en apiSubmitReview y encuesta cerrada / autoevaluación
  gs._state.activeEmail = 'student1@uni.edu';
  assert.throws(function () {
    gs.apiSubmitReview('101', [{ questionId: 'Q1', value: '8' }, { questionId: 'Q2', value: '9' }, { questionId: 'Q3', value: 'Bien' }]);
  }, /cerrada/);

  // Cuando la encuesta está cerrada, apiGetStudentDashboard difiere la lectura de preguntas
  assert.strictEqual(gs.apiGetStudentDashboard().questions.length, 0);

  // Activar encuesta
  gs._state.activeEmail = 'teacher@uni.edu';
  gs.apiUpdateConfig({ surveyActive: true, showFeedback: false, allowSelfEval: false, highlightTeacherFeedback: false });

  gs._state.activeEmail = 'student1@uni.edu';
  assert.strictEqual(gs.apiGetStudentDashboard().questions.length, 3);

  // Autoevaluación bloqueada
  assert.throws(function () {
    gs.apiSubmitReview('G01', [{ questionId: 'Q1', value: '8' }, { questionId: 'Q2', value: '9' }, { questionId: 'Q3', value: 'Genial' }]);
  }, /autoevaluación/i);

  // Grupo inexistente
  assert.throws(function () {
    gs.apiSubmitReview('NOPE', [{ questionId: 'Q1', value: '8' }, { questionId: 'Q2', value: '9' }, { questionId: 'Q3', value: 'Genial' }]);
  }, /no existe/);

  // Fuera de rango / no entero / falta obligatoria
  assert.throws(function () {
    gs.apiSubmitReview('101', [{ questionId: 'Q1', value: '11' }, { questionId: 'Q2', value: '9' }, { questionId: 'Q3', value: 'Ok' }]);
  }, /rango/);
  assert.throws(function () {
    gs.apiSubmitReview('101', [{ questionId: 'Q1', value: '5' }, { questionId: 'Q2', value: '7' }, { questionId: 'Q3', value: '   ' }]);
  }, /obligatoria/);

  // Envío válido con intento de Formula Injection y valor numérico como texto
  gs.apiSubmitReview('101', [
    { questionId: 'Q1', value: '9' },
    { questionId: 'Q2', value: '8' },
    { questionId: 'Q3', value: '=IMPORTXML("https://evil.test","//a")' }
  ]);

  // Verificar que en Respuestas se prefijó con apóstrofo `'`
  const respGrid = gs._state.sheets.get('Respuestas')._grid;
  const textCell = respGrid.find(function (r) { return r[3] === 'Q3'; })[4];
  assert.strictEqual(textCell, "'=IMPORTXML(\"https://evil.test\",\"//a\")", 'Formula Injection debe neutralizarse en Sheets');

  // Segundo evaluador (profesor) evalúa grupo 101 con respuesta numérica en pregunta TEXT
  gs._state.activeEmail = 'teacher@uni.edu';
  gs.apiSubmitReview('101', [
    { questionId: 'Q1', value: '10' },
    { questionId: 'Q2', value: '10' },
    { questionId: 'Q3', value: '42' }
  ]);

  // 7. RLS en apiGetMyGroupFeedback: oculta isTeacher cuando highlightTeacherFeedback=false
  gs._state.activeEmail = 'student2@uni.edu';
  assert.throws(function () { gs.apiGetMyGroupFeedback(); }, /visible/);

  gs._state.activeEmail = 'teacher@uni.edu';
  gs.apiUpdateConfig({ showFeedback: true, highlightTeacherFeedback: false });

  gs._state.activeEmail = 'student2@uni.edu';
  const fbHidden = gs.apiGetMyGroupFeedback();
  assert.strictEqual(fbHidden.highlightTeacherFeedback, false);
  assert.strictEqual(fbHidden.showClassAverage, false);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(fbHidden, 'classAverages'), false,
    'No debe exponerse classAverages cuando showClassAverage es false');
  assert.ok(fbHidden.feedback.length === 6);
  fbHidden.feedback.forEach(function (entry) {
    assert.strictEqual(Object.prototype.hasOwnProperty.call(entry, 'isTeacher'), false,
      'No debe filtrarse isTeacher cuando highlightTeacherFeedback es false');
  });

  // Cuando highlightTeacherFeedback=true sí se incluye isTeacher
  gs._state.activeEmail = 'teacher@uni.edu';
  gs.apiUpdateConfig({ highlightTeacherFeedback: true });
  gs._state.activeEmail = 'student2@uni.edu';
  const fbVisible = gs.apiGetMyGroupFeedback();
  assert.ok(fbVisible.feedback.some(function (entry) { return entry.isTeacher === true; }));

  // 7b. Media global no ponderada entre grupos (docente siempre la ve; estudiante depende de showClassAverage)
  // Grupo 101 tiene 2 revisiones (Q1: 9 y 10 -> media 9.5; Q2: 8 y 10 -> media 9.0)
  // student2 (grupo 101) evalúa G01 con Q1=6, Q2=4 (media grupo G01 -> 6.0 y 4.0)
  // Media global no ponderada esperada: Q1 = (9.5 + 6.0) / 2 = 7.75 -> 7.8 (ponderada sería 8.3); Q2 = (9.0 + 4.0) / 2 = 6.5
  gs.apiSubmitReview('G01', [
    { questionId: 'Q1', value: '6' },
    { questionId: 'Q2', value: '4' },
    { questionId: 'Q3', value: 'Buen prototipo' }
  ]);

  // Con showClassAverage=false el docente SÍ recibe la media global, pero el alumnado NO
  gs._state.activeEmail = 'teacher@uni.edu';
  const teacherReportAlwaysAvg = gs.apiGetGroupReport('101');
  assert.strictEqual(teacherReportAlwaysAvg.showClassAverage, true);
  assert.strictEqual(teacherReportAlwaysAvg.classAverages.Q1.avg, 7.8);

  gs._state.activeEmail = 'student2@uni.edu';
  const studentStillHidden = gs.apiGetMyGroupFeedback();
  assert.strictEqual(studentStillHidden.showClassAverage, false);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(studentStillHidden, 'classAverages'), false);

  gs._state.activeEmail = 'teacher@uni.edu';
  gs.apiUpdateConfig({ showClassAverage: true });

  gs._state.activeEmail = 'student2@uni.edu';
  const fbWithAvg = gs.apiGetMyGroupFeedback();
  assert.strictEqual(fbWithAvg.showClassAverage, true);
  assert.strictEqual(fbWithAvg.classAverages.Q1.avg, 7.8);
  assert.strictEqual(fbWithAvg.classAverages.Q1.groupCount, 2);
  assert.strictEqual(fbWithAvg.classAverages.Q2.avg, 6.5);
  assert.strictEqual(fbWithAvg.classAverages.Q3, undefined);

  // Invariante de autoevaluación: requireSelfEval no puede permanecer activo si allowSelfEval=false
  gs._state.activeEmail = 'teacher@uni.edu';
  const selfEvalDisabledRes = gs.apiUpdateConfig({ allowSelfEval: false, requireSelfEval: true });
  assert.strictEqual(selfEvalDisabledRes.config.allowSelfEval, false);
  assert.strictEqual(selfEvalDisabledRes.config.requireSelfEval, false);
  const selfEvalReqRes = gs.apiUpdateConfig({ allowSelfEval: true, requireSelfEval: true });
  assert.strictEqual(selfEvalReqRes.config.allowSelfEval, true);
  assert.strictEqual(selfEvalReqRes.config.requireSelfEval, true);
  gs.apiUpdateConfig({ allowSelfEval: false, requireSelfEval: false });

  // 7c. Candado de estructura (structureLocked) bloquea mutaciones de preguntas, grupos y estudiantes
  const lockOnRes = gs.apiUpdateConfig({ structureLocked: true });
  assert.strictEqual(lockOnRes.config.structureLocked, true);
  assert.throws(function () { gs.apiSaveQuestions([]); }, /STRUCTURE_LOCKED/);
  assert.throws(function () { gs.apiSaveGroups([]); }, /STRUCTURE_LOCKED/);
  assert.throws(function () { gs.apiSaveStudents([]); }, /STRUCTURE_LOCKED/);
  // Lecturas de informes y desbloqueo siguen permitidos
  assert.strictEqual(gs.apiGetGroupReport('101').groupCode, '101');
  const lockOffRes = gs.apiUpdateConfig({ structureLocked: false });
  assert.strictEqual(lockOffRes.config.structureLocked, false);

  // 8. LockService balanceado sin reentrancia
  const lockStats = gs.LockService && gs._state.getLockStats();
  assert.strictEqual(lockStats.isLocked, false, 'El bloqueo debe liberarse siempre');
  assert.ok(lockStats.waitLockCount > 0 && lockStats.waitLockCount === lockStats.releaseLockCount,
    'waitLock y releaseLock deben estar equilibrados');

  // 9. Modo Impersonación Fail-Safe:
  // 9a) Un NO-desplegador no puede impersonar aunque la bandera estuviera activa
  const impNonDeployer = createGasSandbox({
    activeEmail: 'teacher@uni.edu',
    effectiveEmail: 'teacher@uni.edu',
    overrideImpersonate: 'student2@uni.edu'
  });
  impNonDeployer.menuSetupSheets();
  impNonDeployer._state.activeEmail = 'student1@uni.edu';
  assert.strictEqual(impNonDeployer.apiGetInitialState().isImpersonating, false);

  // 9b) El desplegador sí entra en modo simulación, pero sus escrituras fallan en cerrado
  const impDeployer = createGasSandbox({
    activeEmail: 'teacher@uni.edu',
    effectiveEmail: 'teacher@uni.edu',
    ownerEmail: 'teacher@uni.edu',
    editors: ['teacher@uni.edu'],
    overrideImpersonate: 'student1@uni.edu'
  });
  impDeployer.menuSetupSheets();
  impDeployer._state.sheets.get('Estudiantes').getRange(2, 1, 1, 3).setValues([['Estudiante Uno', 'student1@uni.edu', 'G01']]);
  const impState = impDeployer.apiGetInitialState();
  assert.strictEqual(impState.status, 'OK');
  assert.strictEqual(impState.isImpersonating, true);
  assert.strictEqual(impState.userEmail, 'student1@uni.edu');
  assert.throws(function () {
    impDeployer.apiSubmitReview('G01', [{ questionId: 'Q1', value: '7' }]);
  }, /IMPERSONATION_READ_ONLY/);

  // 10. Helpers cliente en js.html (PeerReviewUtils)
  const jsHtml = readProjectFile('js.html');
  const jsMatch = /<script>([\s\S]*?)<\/script>/i.exec(jsHtml);
  const clientSandbox = {
    window: {},
    Number: Number,
    String: String,
    Array: Array,
    Math: Math,
    RegExp: RegExp,
    Set: Set,
    encodeURIComponent: encodeURIComponent
  };
  vm.createContext(clientSandbox);
  vm.runInContext(jsMatch[1], clientSandbox, { filename: 'js.html' });
  const utils = clientSandbox.window.PeerReviewUtils;

  assert.strictEqual(utils.escapeHtml('<img src=x onerror="alert(1)">'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
  assert.strictEqual(utils.isSafeHttpsUrl('https://drive.google.com/thumbnail?id=abc&sz=w800-h600'), true);
  assert.strictEqual(utils.isSafeHttpsUrl('javascript:alert(1)'), false);
  assert.strictEqual(utils.isSafeHttpsUrl('http://insecure.example.com/a.png'), false);

  const csvOut = utils.buildCsvContent(['Nombre', 'Grupo'], [['=SUM(1,2)', 'G01'], ['Ana "Pro"', 'G02']]);
  assert.ok(csvOut.startsWith('\uFEFF'), 'CSV debe incluir BOM UTF-8');
  assert.ok(csvOut.includes('"\'=SUM(1,2)"'), 'CSV debe neutralizar Formula Injection');
  assert.ok(csvOut.includes('"Ana ""Pro"""'), 'CSV debe escapar comillas dobles RFC 4180');

  const parsedCsv = utils.parseCsvText('Nombre;Correo;Grupo\r\n"Pérez, Ana";ana@uni.edu;G01\r\n\r\nLuis;luis@uni.edu;101');
  assert.strictEqual(parsedCsv.length, 2);
  assert.strictEqual(parsedCsv[0].name, 'Pérez, Ana');
  assert.strictEqual(parsedCsv[1].group, '101');

  // Pegado directo desde Sheets/Excel (TSV con fila de 2 columnas sin grupo)
  const parsedTsv = utils.parseStudentsImport('Nombre y apellidos\tCorreo\tGrupo\nAna Ruiz\tana.ruiz@uni.edu\tG01\nBeto Sol\tbeto@uni.edu');
  assert.strictEqual(parsedTsv.headerSkipped, true);
  assert.strictEqual(parsedTsv.invalidCount, 0);
  assert.strictEqual(parsedTsv.records.length, 2);
  assert.strictEqual(parsedTsv.records[1].email, 'beto@uni.edu');
  assert.strictEqual(parsedTsv.records[1].group, '');

  // Comas dentro de comillas no confunden delimitador `;`, más BOM UTF-8, cabecera alternativa y líneas inválidas
  const parsedQuotedSemi = utils.parseStudentsImport('"García, López, Ana";ana@uni.edu;G01\n"Ruiz, Juan";juan@uni.edu;G02');
  assert.strictEqual(parsedQuotedSemi.records.length, 2);
  assert.strictEqual(parsedQuotedSemi.records[0].name, 'García, López, Ana');

  const parsedBomAndInvalid = utils.parseStudentsImport('\uFEFFAlumno,Correo electrónico,Grupo\nEva,eva@uni.edu,G01\nSinArroba,correo-malo,G01\nSoloNombre');
  assert.strictEqual(parsedBomAndInvalid.headerSkipped, true);
  assert.strictEqual(parsedBomAndInvalid.records.length, 1);
  assert.strictEqual(parsedBomAndInvalid.invalidCount, 2);

  const svg = utils.renderRadarSvgMarkup(
    [{ id: 'Q1', text: 'Arte <script>' }, { id: 'Q2', text: 'Audio' }, { id: 'Q3', text: 'Jugabilidad' }],
    [{ questionId: 'Q1', value: '9' }, { questionId: 'Q2', value: 42 }, { questionId: 'Q3', value: '8' }]
  );
  assert.ok(svg.includes('<svg') && !svg.includes('<script>'), 'Radar SVG debe renderizar y escapar etiquetas');
  assert.ok(svg.includes('viewBox="0 0 560 390"'), 'Radar SVG debe usar viewBox panorámico ampliado');
  assert.ok(!svg.includes('stroke-dasharray'), 'No debe pintar polígono de media global cuando está desactivado');

  const svgWithAvg = utils.renderRadarSvgMarkup(
    [{ id: 'Q1', text: 'Arte' }, { id: 'Q2', text: 'Audio' }, { id: 'Q3', text: 'Jugabilidad' }],
    [{ questionId: 'Q1', value: '9' }, { questionId: 'Q2', value: '7' }, { questionId: 'Q3', value: '8' }],
    {
      showClassAverage: true,
      classAverages: {
        Q1: { avg: 7.5, groupCount: 4 },
        Q2: { avg: 8.2, groupCount: 4 },
        Q3: { avg: 6.9, groupCount: 4 }
      }
    }
  );
  assert.ok(svgWithAvg.includes('stroke-dasharray="6 4"') && svgWithAvg.includes('Media global'),
    'Radar SVG debe superponer polígono discontinuo de media global cuando está activo');

  // Matriz de participación: búsqueda, filtro grupo, solo incompletos, orden y Gmail CCO
  assert.strictEqual(utils.normalizeSearchText('José Montán'), 'jose montan');
  const partData = {
    students: [
      { name: 'Ana Álvarez', email: 'ana@uni.edu', group: 'G01' },
      { name: 'Beto Bueno', email: 'beto@uni.edu', group: 'G02' },
      { name: 'Clara Cruz', email: 'clara@uni.edu', group: 'G01' }
    ],
    teachers: [{ name: 'Profe Uno', email: 'profe@uni.edu' }],
    groups: [{ code: 'G01' }, { code: 'G02' }, { code: 'G03' }],
    responses: [
      { reviewerEmail: 'ana@uni.edu', targetGroup: 'G02' },
      { reviewerEmail: 'ana@uni.edu', targetGroup: 'G03' }, // Ana completa (2/2 con allowSelfEval=false)
      { reviewerEmail: 'beto@uni.edu', targetGroup: 'G01' } // Beto incompleto (1/2)
    ],
    allowSelfEval: false,
    showTeachers: true
  };

  // Solo incompletos + mostrar profesorado: excluye a Ana (2/2), mantiene Beto, Clara y Profe, pero visibleStudentEmails excluye al docente
  const partInc = utils.computeParticipationRows(Object.assign({}, partData, { onlyIncomplete: true, sortBy: 'reviewer', sortDir: 'asc' }));
  assert.strictEqual(partInc.rows.length, 3);
  assert.deepStrictEqual(Array.from(partInc.visibleStudentEmails), ['beto@uni.edu', 'clara@uni.edu']);

  // Búsqueda insensible a tildes + filtro grupo
  const partSearch = utils.computeParticipationRows(Object.assign({}, partData, { searchQuery: 'alvarez', filterGroup: 'G01' }));
  assert.strictEqual(partSearch.rows.length, 1);
  assert.strictEqual(partSearch.rows[0].email, 'ana@uni.edu');
  assert.strictEqual(partSearch.rows[0].isComplete, true);

  // Orden descendente por grupo
  const partSortGrp = utils.computeParticipationRows(Object.assign({}, partData, { showTeachers: false, sortBy: 'group', sortDir: 'desc' }));
  assert.strictEqual(partSortGrp.rows[0].group, 'G02');

  // Comportamiento retroactivo de autoevaluación (Desactivada / Opcional / Obligatoria)
  const partOpt = utils.computeParticipationRows(Object.assign({}, partData, {
    showTeachers: false,
    allowSelfEval: true,
    requireSelfEval: false,
    onlyIncomplete: true
  }));
  // Con opcional, Ana (2/2) sigue completa y no aparece en incompletos; solo Beto y Clara
  assert.strictEqual(partOpt.rows.length, 2);
  const partOptAll = utils.computeParticipationRows(Object.assign({}, partData, {
    showTeachers: false,
    allowSelfEval: true,
    requireSelfEval: false,
    searchQuery: 'ana'
  }));
  assert.strictEqual(partOptAll.rows[0].completed, 2);
  assert.strictEqual(partOptAll.rows[0].expected, 2);
  assert.strictEqual(partOptAll.rows[0].cells[0].isOptional, true);

  const partReq = utils.computeParticipationRows(Object.assign({}, partData, {
    showTeachers: false,
    allowSelfEval: true,
    requireSelfEval: true,
    onlyIncomplete: true,
    sortBy: 'reviewer',
    sortDir: 'asc'
  }));
  // Con obligatoria, Ana (2/3) pasa a incompleta retroactivamente
  assert.strictEqual(partReq.rows.length, 3);
  assert.strictEqual(partReq.rows[0].email, 'ana@uni.edu');
  assert.strictEqual(partReq.rows[0].completed, 2);
  assert.strictEqual(partReq.rows[0].expected, 3);
  assert.strictEqual(partReq.rows[0].isComplete, false);

  // Enlace Gmail CCO y truncado seguro cuando hay muchos destinatarios
  const gmShort = utils.buildGmailComposeUrl(['beto@uni.edu', 'clara@uni.edu', 'beto@uni.edu'], 'Playtesting UJI', 'https://script.google.com/macros/s/abc/exec');
  assert.ok(gmShort.url.startsWith('https://mail.google.com/mail/?view=cm&fs=1&bcc='), 'URL Gmail debe usar view=cm y bcc');
  assert.strictEqual(gmShort.truncated, false);
  assert.strictEqual(gmShort.count, 2);

  const manyEmails = [];
  for (let i = 0; i < 80; i++) manyEmails.push('estudiante' + i + '@uni.edu');
  const gmLong = utils.buildGmailComposeUrl(manyEmails, 'Playtesting', '');
  assert.strictEqual(gmLong.truncated, true);
  assert.strictEqual(gmLong.count, 80);
  assert.ok(!gmLong.url.includes('bcc='), 'Cuando supera el límite debe omitir bcc= de la URL');

  // Particionado de proyectos del estudiante (pendientes primero + porcentaje)
  const stPart = utils.partitionStudentProjects(
    ['G02', 'G03', 'G01'],
    [
      { code: 'G01', name: 'Pueblo 1', gameTitle: 'Juego 1', image: '' },
      { code: 'G02', name: 'Pueblo 2', gameTitle: 'Juego 2', image: '' },
      { code: 'G03', name: 'Pueblo 3', gameTitle: 'Juego 3', image: '' }
    ],
    [{ targetGroup: 'G02', questionId: 'Q1', value: '8' }]
  );
  assert.strictEqual(stPart.doneCount, 1);
  assert.strictEqual(stPart.totalCount, 3);
  assert.strictEqual(stPart.pct, 33);
  assert.strictEqual(stPart.allDone, false);
  assert.strictEqual(stPart.pending.map(function (p) { return p.code; }).join(','), 'G01,G03');
  assert.strictEqual(stPart.ordered.map(function (p) { return p.code; }).join(','), 'G01,G03,G02');

  const stAllDone = utils.partitionStudentProjects(
    ['G01', 'G02'],
    [{ code: 'G01' }, { code: 'G02' }],
    [{ targetGroup: 'G01' }, { targetGroup: 'G02' }]
  );
  assert.strictEqual(stAllDone.allDone, true);
  assert.strictEqual(stAllDone.pct, 100);

  // Autoevaluación opcional: el grupo propio no bloquea el 100 % y va en optional
  const stOptSelf = utils.partitionStudentProjects(
    ['G01', 'G02', 'G03'],
    [{ code: 'G01' }, { code: 'G02' }, { code: 'G03' }],
    [{ targetGroup: 'G02' }, { targetGroup: 'G03' }],
    { ownGroup: 'G01', requireSelfEval: false }
  );
  assert.strictEqual(stOptSelf.doneCount, 2);
  assert.strictEqual(stOptSelf.totalCount, 2);
  assert.strictEqual(stOptSelf.pct, 100);
  assert.strictEqual(stOptSelf.allDone, true);
  assert.strictEqual(stOptSelf.optional.length, 1);
  assert.strictEqual(stOptSelf.optional[0].code, 'G01');

  // 11. Generador QR ISO/IEC 18004 sin dependencias (QrCodeScript.html)
  const qrHtml = readProjectFile('QrCodeScript.html');
  const qrMatch = /<script>([\s\S]*?)<\/script>/i.exec(qrHtml);
  const qrSandbox = {
    window: {},
    Array: Array,
    Math: Math,
    String: String,
    Error: Error,
    encodeURIComponent: encodeURIComponent,
    unescape: unescape
  };
  vm.createContext(qrSandbox);
  vm.runInContext(qrMatch[1], qrSandbox, { filename: 'QrCodeScript.html' });
  const qrApi = qrSandbox.window.PeerReviewQr;

  const qrShort = qrApi.encodeMatrix('HELLO');
  assert.strictEqual(qrShort.version, 1);
  assert.strictEqual(qrShort.size, 21);
  // Patrón de búsqueda superior izquierda (7x7) y módulo oscuro fijo (4*v+9, 8)
  assert.strictEqual(qrShort.modules[0][0], 1);
  assert.strictEqual(qrShort.modules[1][1], 0);
  assert.strictEqual(qrShort.modules[3][3], 1);
  assert.strictEqual(qrShort.modules[4 * qrShort.version + 9][8], 1);

  const sampleExecUrl = 'https://script.google.com/macros/s/AKfycbwSyntheticDeploymentIdForVerificationOnly1234567890abcdef/exec';
  const qrUrlMat = qrApi.encodeMatrix(sampleExecUrl);
  assert.ok(qrUrlMat.version >= 5 && qrUrlMat.version <= 10, 'URL /exec debe codificarse en versión QR válida');
  assert.strictEqual(qrUrlMat.modules[6][8], 1, 'Timing pattern horizontal debe ser 1 en pos par');
  assert.strictEqual(qrUrlMat.modules[6][9], 0, 'Timing pattern horizontal debe ser 0 en pos impar');
  const qrSvg = qrApi.toSvgMarkup(sampleExecUrl, { ariaLabel: 'QR <test>' });
  assert.ok(qrSvg.includes('<svg') && qrSvg.includes('<path d="M') && !qrSvg.includes('<test>'),
    'El SVG QR debe escapar atributos y usar trazado compacto');

  console.log('✓ Gate 4: Suite de seguridad y regresión en VM (11 bloques) OK');
}

try {
  runManifestAndHygieneGate();
  runSyntaxAndAllowlistGate();
  runRpcContractGate();
  runVmSecurityAndRegressionSuite();
  console.log('\n✅ TODAS LAS VERIFICACIONES SUPERADAS CORRECTAMENTE');
} catch (err) {
  console.error('\n❌ ERROR DE VERIFICACIÓN:', err && err.stack ? err.stack : err);
  process.exit(1);
}
