<p align="center">
  <img src="assets/banner.jpg" alt="GameDev Peer Review — Evaluación entre pares y playtesting de videojuegos" width="100%" />
</p>

# GameDev Peer Review (Google Apps Script + Google Sheets)

Aplicación web autocontenida en **Google Apps Script (`HtmlService`)** ligada a **Google Sheets** para gestionar sesiones presenciales de *playtesting* y evaluación entre pares de proyectos de videojuegos, optimizada para **uso desde teléfono móvil** (alumnado) y panel de control en tiempo real (profesorado).

> [!NOTE]
> Diseñada siguiendo arquitectura **Zero Trust** para Google Apps Script: identidad *Fail-Closed*, mínimo privilegio (`@OnlyCurrentDoc` y scopes mínimos), concurrencia transaccional con `LockService`, interfaz 100 % autocontenida sin CDNs externos y verificación local automatizada en Node.js.

---

## Arquitectura y Flujo de Datos

```mermaid
---
config:
  flowchart:
    wrappingWidth: 260
    padding: 14
---
flowchart TD
  U["Navegador móvil o escritorio<br/>(Alumnado / Profesorado)"]
  S["Menú Google Sheets<br/>(onOpen)"]

  U -->|"google.script.run · api*"| W["Code.gs<br/>(WebApp + Guardias Zero Trust)"]
  S -->|"assertSpreadsheetAdmin_<br/>+ dialogToken"| M["AdminModal.html / AboutDialog.html<br/>(Administración y atribución)"]

  W -->|"resolveIdentity_<br/>evaluateAccess_"| D["Model_.gs<br/>(ScriptLock + ScriptCache)"]
  M -->|"apiAdmin*"| D

  D -->|"Lectura / Escritura atómica<br/>+ Anti-Formula Injection"| SH["Google Sheets<br/>Config · Profesorado · Grupos · Estudiantes<br/>Preguntas · Respuestas · Auditoría"]
```

---

## Características principales

### Experiencia *Mobile-First* para sesiones de *playtesting*
- **Escala 1–10 táctil**: botones en cuadrícula accesibles para el pulgar (≥ 46 px de alto, `role="radiogroup"`), en lugar de deslizadores incómodos en pantallas táctiles.
- **Selección visual de proyectos**: tarjetas 4:3 con indicador de progreso (*X de Y proyectos evaluados*) y estado (`Pendiente` / `Evaluado`).
- **Gráfico radar SVG nativo + resumen numérico**: renderizado nítido sin librerías externas, adaptable a pantallas estrechas junto a barras de media por criterio y comentarios escritos.
- **Sin dependencias CDN externas**: estilos CSS propios, tipografía del sistema y SVG inline; funciona con rapidez y cumple requisitos de privacidad en redes universitarias o escolares.

### Panel docente en tiempo real
- Interruptores operativos en vivo: `Encuesta activa`, `Mostrar feedback al alumnado`, `Permitir autoevaluación` y `Destacar feedback docente`.
- **Seguimiento de respuestas**: filtros por grupo y revisor, alternancia entre nombre y correo, ordenación cronológica y paginación.
- **Matriz de participación**: tabla con cabecera y primera columna fijadas, conmutación de profesorado y **exportación CSV segura** (BOM UTF-8, RFC 4180 y protección contra *Formula Injection*).
- **Diseño del cuestionario**: reordenación de preguntas conservando identificadores estables (`Q1`, `Q2`, ...) para no corromper respuestas históricas.
- **Gestión de grupos y estudiantes**: importación CSV tolerante a `,`/`;` y comillas, validación `https://` de portadas y alta manual.

---

## Capas de Seguridad (`Zero Trust`)

1. **Mínimo privilegio (`appsscript.json` + `@OnlyCurrentDoc`)**:
   - WebApp desplegada con `"executeAs": "USER_DEPLOYING"` y `"access": "DOMAIN"`, con los 3 scopes mínimos: `spreadsheets.currentonly`, `userinfo.email` y `script.container.ui`.
2. **Superficie RPC estricta (sufijo `_`)**:
   - Todas las funciones internas y helpers terminan en `_`. Solo la lista blanca pública (`doGet`, `onOpen`, comandos de menú y endpoints `api*`) es invocable desde `google.script.run`.
3. **Identidad *Fail-Closed* y listas de acceso**:
   - Rechazo inmediato si `Session.getActiveUser().getEmail()` llega vacío (`NO_SESSION_EMAIL`), evitando escaladas por filas en blanco en Sheets.
   - Precedencia estricta: `blacklist` (sin exención docente) → `Profesorado`/`Estudiantes` → `allowedDomains` → `maintenanceMode`.
4. **Defensa lateral WebApp ↔ Sheets (`dialogToken`)**:
   - El panel administrativo de la hoja de cálculo genera un `dialogToken` UUID efímero en `CacheService` ligado al administrador real; todas las llamadas `apiAdmin*` exigen tanto `assertSpreadsheetAdmin_` como el token vigente.
5. **RLS, concurrencia y saneamiento**:
   - Cuando `highlightTeacherFeedback` es `false`, el servidor **omite** el campo `isTeacher` y baraja el orden de los comentarios anónimos enviados al alumnado.
   - Todas las escrituras se ejecutan bajo `LockService.getScriptLock()` con reescritura atómica (sin borrar toda la hoja antes de escribir) y neutralización de *Formula Injection* (`^[=+\-@\t\r]` → prefijo `'`).
   - El frontend escapa todo contenido dinámico (`escapeHtml`) y valida enlaces externos e imágenes (`https://` estricto).
6. **Modo simulación (`DEBUG`) *Fail-Safe***:
   - `DEV_IMPERSONATE_ENABLED_ = false` por defecto, requiere coincidencia con el desplegador (`realEmail === effectiveEmail`), muestra un banner persistente y bloquea cualquier escritura (`IMPERSONATION_READ_ONLY`).

---

## Estructura del Repositorio

```text
.
├── appsscript.json                  # Manifiesto V8, scopes mínimos y config WebApp
├── Config.gs                        # Constantes, normalizadores y sanitizadores
├── Model.gs                         # Acceso atómico a Sheets, ScriptLock, caché y Auditoría
├── Code.gs                          # Endpoints públicos (doGet, onOpen, menu*, api*)
├── index.html                       # Shell HTML5 semántica en español (0 CDNs)
├── css.html                         # Hoja de estilos mobile-first autocontenida
├── js.html                          # Lógica cliente, radar SVG nativo y exportador CSV
├── AdminModal.html                  # Modal de administración y mantenimiento en Sheets
├── DeployDialog.html                # Asistente de despliegue y registro de URL /exec
├── OpenWebAppDialog.html            # Acceso rápido + código QR SVG para el aula
├── QrCodeScript.html                # Generador QR ISO/IEC 18004 en SVG nativo (0 deps)
├── AboutDialog.html                 # Modal de atribución con banner WebP Base64 embebido
├── DialogStyles.html                # Estilos compartidos para diálogos de Sheets
├── assets/
│   └── banner.jpg                   # Banner gráfico pixel art del README (excluido de clasp)
├── .github/
│   └── workflows/
│       └── verify.yml               # CI automático en GitHub Actions sin credenciales
├── tests/
│   └── verify_gamedev_peer_review.js # Gate de verificación Node.js sin dependencias
├── .clasp.json.example              # Plantilla segura de enlace local para clasp
├── .claspignore                     # Allowlist estricta para clasp push
└── .gitignore                       # Exclusión de credenciales, IDs y archivos locales
```

---

## Estructura de la Hoja de Cálculo

El menú **🎮 Peer Review → Inicializar / Reparar hojas** crea de forma no destructiva estas 7 pestañas y aplica reglas de validación:

| Pestaña | Columnas | Descripción |
| :--- | :--- | :--- |
| `Config` | `Key`, `Value` | Ajustes operativos (`surveyActive`, `showFeedback`, `allowSelfEval`, `highlightTeacherFeedback`), mantenimiento, branding (`appTitle`, `appSubtitle`, `primaryColor`, `privacyUrl`) y listas (`blacklist`, `allowedDomains`). |
| `Profesorado` | `Email`, `Name` | Docentes con acceso completo al panel de control y evaluación. |
| `Grupos` | `Code`, `Name`, `GameTitle`, `ImageURL` | Equipos y proyectos evaluados (imágenes opcionales `https://` en formato 4:3). |
| `Estudiantes` | `Name`, `Email`, `GroupCode` | Alumnado autorizado y grupo al que pertenece. |
| `Preguntas` | `ID`, `Text`, `Type`, `Required` | Cuestionario (`SCALE_1_10` o `TEXT`, obligatorio `TRUE`/`FALSE`). |
| `Respuestas` | `Timestamp`, `ReviewerEmail`, `TargetGroup`, `QuestionID`, `AnswerValue` | Registro de evaluaciones emitidas. |
| `Auditoría` | `Timestamp`, `Actor`, `Action`, `Details` | Trazabilidad de cambios administrativos, envíos y accesos denegados. |

---

## Despliegue en Google Apps Script

> [!WARNING]
> Nunca subas tu `.clasp.json` (`scriptId`), correos reales de alumnado o IDs privados de Drive/Sheets a un repositorio público.

### Opción A: Copia manual en el editor de Apps Script
1. Crea una nueva hoja de cálculo en Google Sheets y abre **Extensiones → Apps Script**.
2. En **Configuración del proyecto**, marca **Mostrar el archivo de manifiesto "appsscript.json" en el editor** y sustituye su contenido por [`appsscript.json`](appsscript.json).
3. Crea los archivos de script (`Config.gs`, `Model.gs`, `Code.gs`) y los archivos HTML (`index`, `css`, `js`, `AdminModal`, `DeployDialog`, `OpenWebAppDialog`, `QrCodeScript`, `AboutDialog`, `DialogStyles`) copiando el contenido correspondiente (y elimina `Código.gs` vacío si existiera).
4. Recarga la hoja de cálculo y ejecuta **🎮 Peer Review → Inicializar / Reparar hojas** para generar las pestañas y validaciones.
5. Pulsa **Implementar → Nueva implementación → Aplicación web** con:
   - **Ejecutar como:** Yo (`USER_DEPLOYING`)
   - **Quién tiene acceso:** Usuarios de tu dominio (`DOMAIN`)
6. Copia la URL `/exec` generada, abre **🎮 Peer Review → 🚀 Configurar URL de WebApp** y guárdala para habilitar **🌐 Abrir / Proyectar WebApp** (con código QR SVG y modo proyector `?qr=1` a pantalla completa).

### Opción B: Despliegue mediante `clasp`
1. Instala y autentica `clasp` en local (`clasp login`).
2. Copia [`.clasp.json.example`](.clasp.json.example) como `.clasp.json` (ignorado por `.gitignore`, al igual que cualquier variante `.clasp.*.json` para separar entornos `dev`/plantilla) e introduce tu `scriptId`.
3. Ejecuta las pruebas locales y sube únicamente los archivos permitidos por `.claspignore`:
   ```bash
   node tests/verify_gamedev_peer_review.js
   clasp push
   ```
4. Recarga la hoja de cálculo, ejecuta **Inicializar / Reparar hojas**, publica la WebApp desde el editor de Apps Script y registra su URL en **🚀 Configurar URL de WebApp**.

---

## Verificación Local (Sin dependencias)

Antes de cada `clasp push` o commit (y de forma automática en GitHub Actions mediante [`.github/workflows/verify.yml`](.github/workflows/verify.yml) sin exponer credenciales de `clasp`), ejecuta la suite de verificación en Node.js (usa únicamente módulos nativos `fs`, `path`, `vm`, `assert` y `crypto`):

```bash
node tests/verify_gamedev_peer_review.js
```

Comprueba automáticamente:
1. Manifiesto (`V8`, `USER_DEPLOYING`, `DOMAIN`), scopes mínimos, `@OnlyCurrentDoc` e higiene de repositorio.
2. Compilación de todos los `.gs` y bloques `<script>` de `.html`, coincidencia exacta con los 23 endpoints públicos y ausencia de CDNs externos.
3. Contrato completo `google.script.run` cliente-servidor y validación de `DIALOG_TOKEN` en los modales administrativos.
4. Simulación VM de Apps Script cubriendo *Fail-Closed*, precedencia de listas de acceso, defensa contra escalada lateral, RLS de `isTeacher`, validación de encuestas, *Formula Injection*, `LockService` sin reentrancia, coerción numérica, impersonación segura, registro de URL `/exec`, codificador QR SVG y utilidades cliente.
