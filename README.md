<p align="center">
  <img src="assets/banner.jpg" alt="GameDev Peer Review — Evaluación entre pares y playtesting de videojuegos" width="100%" />
</p>

# GameDev Peer Review

[![Google Apps Script](https://img.shields.io/badge/Google%20Apps%20Script-V8-4285F4?logo=googleappsscript&logoColor=white)](https://developers.google.com/apps-script)
[![Google Sheets](https://img.shields.io/badge/Google%20Sheets-Backend-34A853?logo=googlesheets&logoColor=white)](https://workspace.google.com/products/sheets/)
![Arquitectura Zero Trust](https://img.shields.io/badge/Arquitectura-Zero%20Trust-4f46e5)
![UI Mobile-First · 0 CDNs](https://img.shields.io/badge/UI-Mobile--First%20%C2%B7%200%20CDNs-0f172a)
[![Licencia GNU GPL v3.0](https://img.shields.io/badge/Licencia-GNU%20GPL%20v3.0-blue.svg)](LICENSE)
[![Verificación CI](https://github.com/pfelipm/gamedev-peer-review/actions/workflows/verify.yml/badge.svg)](https://github.com/pfelipm/gamedev-peer-review/actions/workflows/verify.yml)

Aplicación web autocontenida en **Google Apps Script (`HtmlService`)** ligada a **Google Sheets** para gestionar sesiones presenciales de *playtesting* y evaluación entre pares de proyectos de videojuegos, optimizada para **uso desde teléfono móvil** (alumnado) y panel de control en tiempo real (profesorado).

> [!NOTE]
> Diseñada siguiendo arquitectura **Zero Trust** para Google Apps Script: identidad *fail-closed*, mínimo privilegio (`@OnlyCurrentDoc` y scopes mínimos), concurrencia transaccional con `LockService`, interfaz 100 % autocontenida sin CDNs externos y verificación local automatizada en Node.js.

---

## Arquitectura y flujo de datos

```mermaid
---
config:
  flowchart:
    wrappingWidth: 260
    padding: 14
---
flowchart TD
  U["Navegador móvil o escritorio<br/>(alumnado / profesorado)"]
  S["Menú Google Sheets<br/>(onOpen)"]

  U -->|"google.script.run · api*"| W["Code.gs<br/>(WebApp + guardias Zero Trust)"]
  S -->|"assertSpreadsheetAdmin_<br/>+ dialogToken"| M["Modales en Sheets<br/>(Admin · Despliegue · QR · Acerca de)"]

  W -->|"resolveIdentity_<br/>evaluateAccess_"| D["Model_.gs<br/>(ScriptLock + ScriptCache)"]
  M -->|"apiAdmin*"| D

  D -->|"Lectura y escritura atómica<br/>+ protección contra inyección de fórmulas"| SH["Google Sheets<br/>Config · Profesorado · Grupos · Estudiantes<br/>Preguntas · Respuestas · Auditoría"]
```

---

## Características principales

### Experiencia *mobile-first* para sesiones de *playtesting*
- **Acceso directo mediante QR en el aula**: proyector QR a pantalla completa (`?qr=1`) generado de forma nativa en SVG (`QrCodeScript.html`, sin dependencias externas) para que el alumnado entre desde el móvil al instante.
- **Escala 1–10 táctil**: botones en cuadrícula accesibles para el pulgar (≥ 46 px de alto, `role="radiogroup"`), en lugar de deslizadores incómodos en pantallas táctiles.
- **Progreso siempre visible**: tarjeta *Tu progreso de evaluación* con barra de avance, porcentaje y chips interactivos separados en `Pendientes`, `Evaluados` y, cuando aplica, `Autoevaluación (opcional)`, además de un modal de selección ordenado con los proyectos pendientes primero y filtros rápidos (`Todos` / `Pendientes` / `Evaluados`).
- **Gráfico radar SVG panorámico + comparativa con la media global**: renderizado nítido (`560×390`, adaptable a móvil) acompañado de tarjetas de barras por criterio y comentarios escritos. Cuando el profesorado habilita la comparativa, el alumnado puede ver y alternar la media global de todos los grupos superpuesta en el radar (polígono discontinuo ámbar) y marcada sobre cada barra.
- **Sin dependencias CDN externas**: estilos CSS propios, tipografía del sistema y SVG inline; funciona con rapidez y cumple requisitos de privacidad en redes universitarias o escolares.

### Panel docente en tiempo real
- **Controles operativos en vivo**: `Encuesta activa`, `Mostrar feedback al alumnado`, selector de **Autoevaluación** en 3 estados (`Desactivada` / `Opcional` / `Obligatoria`, retroactivo y no destructivo), `Destacar feedback docente`, `Mostrar media global al alumnado`, botón **Proyectar QR** a pantalla completa con fondo opaco y candado **Edición abierta / Edición bloqueada** de guardado inmediato.
- **Doble red de seguridad frente a ediciones accidentales**:
  - **Candado global (`structureLocked`)**: desde el Panel de control se puede bloquear al instante la modificación de **Diseño del cuestionario**, **Grupos** y **Estudiantes** (las pestañas pasan a modo lectura limpiando los botones destructivos y manteniendo activos **Evaluar** e **Informe**, con rechazo también en el servidor).
  - **Confirmación contextual al eliminar**: con la edición desbloqueada, quitar un grupo, pregunta o estudiante ya cumplimentado abre un diálogo de confirmación indicando su impacto (estudiantes asignados o evaluaciones ya registradas).
- **Informe de grupo con comparativa global**: el profesorado dispone siempre de la **media global no ponderada** entre todos los grupos (media de las medias por grupo, para evitar sesgos cuando un equipo recibe más evaluaciones) tanto en el radar como en las tarjetas de barras, con casilla local para mostrarla u ocultarla al instante.
- **Seguimiento de respuestas**: filtros por grupo y revisor, alternancia entre nombre y correo, ordenación cronológica y paginación.
- **Matriz de participación**: tabla con cabecera y primera columna fijadas, columna de **Progreso (`x/y`)**, conmutación de profesorado, búsqueda en vivo por revisor (nombre o correo, insensible a tildes), filtro por grupo, casilla **Solo feedback incompleto** (respetando de forma retroactiva el modo de autoevaluación), ordenación asc/desc por **Revisor** y **Grupo**, botón **Notificar en Gmail** en CCO + **Copiar correos** sobre la selección filtrada (sin requerir scopes adicionales de Gmail) y **exportación CSV segura** (`1`, `0`, `OPC`, `N/A`, BOM UTF-8, RFC 4180 y protección contra *Formula Injection*).
- **Diseño del cuestionario**: reordenación de preguntas conservando identificadores estables (`Q1`, `Q2`, ...) para no corromper respuestas históricas.
- **Gestión de grupos y estudiantes**: importación CSV o pegado directo desde Google Sheets / Excel (tabuladores `\t`, coma o `;`, comillas, grupo opcional e ignorando cabecera), validación `https://` de portadas y alta manual.

### Guía de ajustes del panel docente

Cada control del **Panel de control** de la WebApp tiene un efecto inmediato sobre lo que ve y puede hacer el alumnado (salvo el candado de edición, que se guarda al instante, los demás se aplican al pulsar **Guardar ajustes**):

| Ajuste / Control | Clave en `Config` | Qué hace exactamente |
| :--- | :--- | :--- |
| **Encuesta activa** | `surveyActive` | Cuando está activada, el alumnado puede enviar y actualizar evaluaciones. Al desactivarla, se bloquean nuevos envíos del alumnado (en interfaz y servidor) mostrando *Encuesta cerrada*. El profesorado puede seguir evaluando en cualquier momento desde la pestaña **Grupos**. |
| **Mostrar feedback al alumnado** | `showFeedback` | Habilita el acceso de cada estudiante al informe **únicamente de su propio grupo**: gráfico radar SVG, barras de media por criterio (`SCALE_1_10`) y **todos los comentarios escritos** (`TEXT`) recibidos. El servidor nunca envía nombres, correos ni marcas temporales, y devuelve los comentarios **barajados aleatoriamente** para preservar el anonimato. |
| **Autoevaluación** (`Desactivada` / `Opcional` / `Obligatoria`) | `allowSelfEval`, `requireSelfEval` | Controla si el alumnado puede evaluar su propio equipo. En **Desactivada** su grupo queda oculto; en **Opcional** puede autoevaluarse pero no penaliza su progreso (`x/y`) ni aparece como incompleto; en **Obligatoria** cuenta como una entrega más. Es **retroactivo y no destructivo**: cambiar de modo recalcula el progreso al instante sin borrar respuestas previas. |
| **Destacar feedback docente** | `highlightTeacherFeedback` | Si está activado, los comentarios de cuentas en `Profesorado` se marcan con la etiqueta **Feedback del profesorado**. Si está desactivado, se muestran mezclados como anónimos y el servidor omite por completo el indicador `isTeacher` en los datos enviados al alumnado. |
| **Mostrar media global al alumnado** | `showClassAverage` | Superpone en el radar y en las barras del alumnado la **media global no ponderada** de toda la clase (media de las medias por grupo), con una casilla local para alternarla. Si está desactivada, el servidor omite `classAverages` al alumnado; el profesorado la ve siempre en su **Informe de grupo**. |
| **🔓 Edición abierta / 🔒 Edición bloqueada** | `structureLocked` | Guardado inmediato. Bloquea las pestañas **Diseño del cuestionario**, **Grupos** y **Estudiantes** en modo lectura (con rechazo en servidor), manteniendo activos **Evaluar** e **Informe** durante la sesión en vivo. |
| **📱 Proyectar QR** | — | Abre el proyector a pantalla completa (`?qr=1`) con fondo opaco y el código QR SVG nativo de la URL `/exec` registrada para facilitar el acceso desde móvil en el aula. |

> [!NOTE]
> **Anonimato en *Informe de grupo* frente a trazabilidad en *Seguimiento*:** en el modal **Informe de grupo** del panel docente los comentarios también se muestran **anónimos** (con la única etiqueta opcional de *Feedback del profesorado*), igual que los ve el equipo, para poder **proyectarlos en clase** sin exponer accidentalmente quién escribió cada valoración. Para consultar la autoría completa (nombre, correo, fecha/hora y respuestas exactas de cada entrega), el profesorado dispone de la pestaña **Seguimiento** y de la hoja `Respuestas` en Google Sheets.

---

## Recorrido visual

### Integración en Google Sheets

<p align="center">
  <img src="assets/menu.png" alt="Menú de administración en Google Sheets" width="420" />
  <br /><sub><em>Menú de administración en Google Sheets</em></sub>
</p>

<p align="center">
  <img src="assets/asistente-despliegue.png" alt="Asistente de despliegue y registro de URL /exec" width="640" />
  <br /><sub><em>Asistente de despliegue y registro de la URL <code>/exec</code></em></sub>
</p>

<p align="center">
  <img src="assets/abrir-proyectar.png" alt="Acceso rápido y código QR SVG nativo" width="560" />
  <br /><sub><em>Acceso rápido, código QR SVG y proyector <code>?qr=1</code></em></sub>
</p>

<p align="center">
  <img src="assets/panel-admin-animado.gif" alt="Panel de administración en Sheets con estado del libro en acordeón" width="660" />
  <br /><sub><em>Panel de administración, mantenimiento y estado del libro</em></sub>
</p>

### WebApp: informes, participación y gestión docente

<p align="center">
  <img src="assets/informe-grupo-animado.gif" alt="Informe de grupo con radar SVG panorámico, media global superpuesta y comentarios escritos" width="88%" />
  <br /><sub><em>Informe de grupo: gráfico radar SVG panorámico, media global superpuesta y comentarios escritos</em></sub>
</p>

<p align="center">
  <img src="assets/participacion.png" alt="Matriz de participación con filtros, ordenación, progreso y notificación en Gmail" width="88%" />
  <br /><sub><em>Matriz de participación: seguimiento de entregas, filtros de incompletos y notificación en Gmail (CCO)</em></sub>
</p>

<p align="center">
  <img src="assets/evaluar-grupo.png" alt="Formulario de evaluación con escala 1–10 táctil" width="88%" />
  <br /><sub><em>Evaluación de proyecto con escala 1–10 táctil</em></sub>
</p>

<details>
<summary><strong>Ver más capturas del panel docente (seguimiento, grupos, cuestionario y estudiantes)</strong></summary>
<br />

<p align="center">
  <img src="assets/seguimiento.png" alt="Panel de control e histórico de respuestas" width="88%" />
  <br /><sub><em>Panel de control y registro cronológico de respuestas</em></sub>
</p>

<p align="center">
  <img src="assets/grupos.png" alt="Gestión de grupos y proyectos con portadas 4:3" width="88%" />
  <br /><sub><em>Equipos y proyectos evaluados</em></sub>
</p>

<p align="center">
  <img src="assets/editar-cuestionario.png" alt="Editor de cuestionario con identificadores estables" width="88%" />
  <br /><sub><em>Diseño del cuestionario con identificadores estables</em></sub>
</p>

<p align="center">
  <img src="assets/importar-estudiantes.png" alt="Importación CSV y listado de estudiantes" width="88%" />
  <br /><sub><em>Importación CSV, pegado desde Sheets/Excel y gestión del alumnado</em></sub>
</p>

</details>

---

## Capas de seguridad (`Zero Trust`)

1. **Mínimo privilegio (`appsscript.json` + `@OnlyCurrentDoc`)**:
   - WebApp desplegada con `"executeAs": "USER_DEPLOYING"` y `"access": "DOMAIN"`, con los 3 scopes mínimos: `spreadsheets.currentonly`, `userinfo.email` y `script.container.ui`.
2. **Superficie RPC estricta (sufijo `_`)**:
   - Todas las funciones internas y helpers terminan en `_`. Solo la lista blanca pública (`doGet`, `onOpen`, comandos de menú y endpoints `api*`) es invocable desde `google.script.run`.
3. **Identidad *fail-closed* y listas de acceso**:
   - Rechazo inmediato si `Session.getActiveUser().getEmail()` llega vacío (`NO_SESSION_EMAIL`), evitando escaladas por filas en blanco en Sheets.
   - Precedencia estricta: `blacklist` (sin exención docente) → `Profesorado`/`Estudiantes` → `allowedDomains` → `maintenanceMode`.
4. **Defensa lateral WebApp ↔ Sheets (`dialogToken`)**:
   - El panel administrativo de la hoja de cálculo genera un `dialogToken` UUID efímero en `CacheService` ligado al administrador real; todas las llamadas `apiAdmin*` exigen tanto `assertSpreadsheetAdmin_` como el token vigente.
5. **RLS, concurrencia y saneamiento**:
   - Cuando `highlightTeacherFeedback` es `false`, el servidor **omite** el campo `isTeacher` y baraja el orden de los comentarios anónimos enviados al alumnado.
   - Cuando `showClassAverage` es `false`, `apiGetMyGroupFeedback` **omite** por completo `classAverages` en la respuesta al alumnado (mientras el profesorado mantiene la referencia en su informe docente).
   - Todas las escrituras se ejecutan bajo `LockService.getScriptLock()` con reescritura atómica (sin borrar toda la hoja antes de escribir) y neutralización de *Formula Injection* (`^[=+\-@\t\r]` → prefijo `'`).
   - Si `structureLocked` está activado, `apiSaveQuestions`, `apiSaveGroups` y `apiSaveStudents` rechazan cualquier cambio en servidor (`STRUCTURE_LOCKED`).
   - El frontend escapa todo contenido dinámico (`escapeHtml`) y valida enlaces externos e imágenes (`https://` estricto).
6. **Modo simulación (`DEBUG`) *fail-safe***:
   - `DEV_IMPERSONATE_ENABLED_ = false` por defecto, requiere coincidencia con el desplegador (`realEmail === effectiveEmail`), muestra un banner persistente y bloquea cualquier escritura (`IMPERSONATION_READ_ONLY`).

---

## Estructura del repositorio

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
├── assets/                          # Banner y capturas de pantalla del README (excluido de clasp)
├── .github/
│   └── workflows/
│       └── verify.yml               # CI automático en GitHub Actions sin credenciales
├── tests/
│   └── verify_gamedev_peer_review.js # Gate de verificación Node.js sin dependencias
├── .clasp.json.example              # Plantilla segura de enlace local para clasp
├── .claspignore                     # Allowlist estricta para clasp push
├── .gitignore                       # Exclusión de credenciales, IDs y archivos locales
└── LICENSE                          # Licencia GNU GPL v3.0
```

---

## Estructura de la hoja de cálculo

El menú **🎮 Peer Review → Inicializar / Reparar hojas** crea de forma no destructiva estas 7 pestañas con sus reglas de validación (e incluye automáticamente al usuario inicial en `Profesorado`). **En el día a día apenas hace falta tocar la hoja de cálculo**: salvo añadir o ajustar docentes en `Profesorado`, toda la configuración (grupos, alumnado, cuestionario y controles en vivo) se gestiona directamente desde la WebApp, mientras el libro actúa como base de datos transparente y registro de auditoría.

| Pestaña | Columnas | Descripción |
| :--- | :--- | :--- |
| `Config` | `Key`, `Value` | Ajustes operativos (`surveyActive`, `showFeedback`, `allowSelfEval`, `requireSelfEval`, `highlightTeacherFeedback`, `showClassAverage`, `structureLocked`), mantenimiento, branding (`appTitle`, `appSubtitle`, `primaryColor`, `privacyUrl`) y listas (`blacklist`, `allowedDomains`). |
| `Profesorado` | `Email`, `Name` | Docentes con acceso completo al panel de control y evaluación. |
| `Grupos` | `Code`, `Name`, `GameTitle`, `ImageURL` | Equipos y proyectos evaluados (imágenes opcionales `https://` en formato 4:3). |
| `Estudiantes` | `Name`, `Email`, `GroupCode` | Alumnado autorizado y grupo al que pertenece. |
| `Preguntas` | `ID`, `Text`, `Type`, `Required` | Cuestionario (`SCALE_1_10` o `TEXT`, obligatorio `TRUE`/`FALSE`). |
| `Respuestas` | `Timestamp`, `ReviewerEmail`, `TargetGroup`, `QuestionID`, `AnswerValue` | Registro de evaluaciones emitidas. |
| `Auditoría` | `Timestamp`, `Actor`, `Action`, `Details` | Trazabilidad de cambios administrativos, envíos y accesos denegados. |

<p align="center">
  <img src="assets/sheets-animado.gif" alt="Recorrido por las pestañas de la hoja de cálculo (Config, Grupos, Preguntas y Auditoría)" width="88%" />
  <br /><sub><em>Recorrido por la hoja de cálculo: pestañas <code>Config</code>, <code>Grupos</code>, <code>Preguntas</code> y <code>Auditoría</code></em></sub>
</p>

> [!TIP]
> **Modelo de trabajo por edición o grupo:** se recomienda utilizar **1 copia de la hoja de cálculo + 1 despliegue WebApp por curso o sesión de *playtesting***. Para evitar borrados masivos accidentales en vivo, la WebApp no incluye botones de vaciado completo; las limpiezas o reinicios en bloque (vaciar `Estudiantes`, `Grupos` o `Respuestas`) se realizan directamente en Google Sheets, aprovechando **Deshacer** y el **Historial de versiones**.

---

## Despliegue en Google Apps Script

> [!WARNING]
> Nunca subas tu `.clasp.json` (`scriptId`), correos reales de alumnado o IDs privados de Drive/Sheets a un repositorio público.

### Opción A (recomendada): copia directa desde la plantilla en Google Sheets
1. Haz una copia propia de la [**plantilla pública en Google Sheets**](https://docs.google.com/spreadsheets/d/1oY8MsmCFSwZol6ktBcbomMmW4P4Oz0CbPnKnvdYIAkE/copy) (o [ábrela primero en modo lectura](https://docs.google.com/spreadsheets/d/1oY8MsmCFSwZol6ktBcbomMmW4P4Oz0CbPnKnvdYIAkE/edit) y pulsa **Archivo → Hacer una copia**). Incluye el código completo y actualizado de la aplicación listo para usar.
2. Recarga la copia si no aparece aún el menú personalizado y ejecuta **🎮 Peer Review → Inicializar / Reparar hojas** para autorizar los permisos mínimos y crear las 7 pestañas con sus validaciones.
3. Abre **Extensiones → Apps Script** y pulsa **Implementar → Nueva implementación → Aplicación web** con:
   - **Ejecutar como:** Yo (`USER_DEPLOYING`)
   - **Quién tiene acceso:** Usuarios de tu dominio (`DOMAIN`)
4. Copia la URL `/exec` generada, vuelve a la hoja de cálculo, abre **🎮 Peer Review → 🚀 Configurar URL de WebApp** y guárdala para habilitar **🌐 Abrir / Proyectar WebApp** (con código QR SVG y modo proyector `?qr=1`).

### Opción B: copia manual en el editor de Apps Script
1. Crea una nueva hoja de cálculo en Google Sheets y abre **Extensiones → Apps Script**.
2. En **Configuración del proyecto**, marca **Mostrar el archivo de manifiesto "appsscript.json" en el editor** y sustituye su contenido por [`appsscript.json`](appsscript.json).
3. Crea los archivos de script (`Config.gs`, `Model.gs`, `Code.gs`) y los archivos HTML (`index`, `css`, `js`, `AdminModal`, `DeployDialog`, `OpenWebAppDialog`, `QrCodeScript`, `AboutDialog`, `DialogStyles`) copiando el contenido correspondiente (y elimina `Código.gs` vacío si existiera).
4. Recarga la hoja de cálculo y ejecuta **🎮 Peer Review → Inicializar / Reparar hojas** para generar las pestañas y validaciones.
5. Pulsa **Implementar → Nueva implementación → Aplicación web** con:
   - **Ejecutar como:** Yo (`USER_DEPLOYING`)
   - **Quién tiene acceso:** Usuarios de tu dominio (`DOMAIN`)
6. Copia la URL `/exec` generada, abre **🎮 Peer Review → 🚀 Configurar URL de WebApp** y guárdala para habilitar **🌐 Abrir / Proyectar WebApp** (con código QR SVG y modo proyector `?qr=1` a pantalla completa).

### Opción C: despliegue mediante `clasp`
1. Clona este repositorio en tu equipo, instala y autentica `clasp` en local (`clasp login`).
2. Copia [`.clasp.json.example`](.clasp.json.example) como `.clasp.json` (ignorado por `.gitignore`, al igual que cualquier variante `.clasp.*.json` para separar entornos `dev`/plantilla) e introduce tu `scriptId`.
3. Ejecuta las pruebas locales y sube únicamente los archivos permitidos por `.claspignore`:
   ```bash
   node tests/verify_gamedev_peer_review.js
   clasp push
   ```
4. Recarga la hoja de cálculo, ejecuta **Inicializar / Reparar hojas**, publica la WebApp desde el editor de Apps Script y registra su URL en **🚀 Configurar URL de WebApp**.

### Opción D: despliegue desde GitHub con *Google Apps Script GitHub Assistant*
1. Haz *fork* de este repositorio en tu cuenta de GitHub (o impórtalo si prefieres mantener una copia privada).
2. Instala en Chrome/Chromium la extensión [Google Apps Script GitHub Assistant](https://github.com/leonhartX/gas-github) y autentícala con tu cuenta de GitHub.
3. Crea una nueva hoja de cálculo en Google Sheets, abre **Extensiones → Apps Script** y activa **Mostrar el archivo de manifiesto "appsscript.json" en el editor** en **Configuración del proyecto**.
4. En el editor de Apps Script, selecciona tu repositorio y rama desde la barra de la extensión y haz **Pull** importando únicamente los archivos de la aplicación (`appsscript.json`, `Config.gs`, `Model.gs`, `Code.gs` y los archivos `.html`, omitiendo `README.md`, `assets/` y `tests/`).
5. Recarga la hoja de cálculo, ejecuta **🎮 Peer Review → Inicializar / Reparar hojas**, publica la WebApp (**Implementar → Nueva implementación → Aplicación web**, `USER_DEPLOYING` + `DOMAIN`) y registra la URL `/exec` en **🚀 Configurar URL de WebApp**.

---

## Verificación local (sin dependencias)

Antes de cada `clasp push` o commit (y de forma automática en GitHub Actions mediante [`.github/workflows/verify.yml`](.github/workflows/verify.yml) sin exponer credenciales de `clasp`), ejecuta la suite de verificación en Node.js (usa únicamente módulos nativos `fs`, `path`, `vm`, `assert` y `crypto`):

```bash
node tests/verify_gamedev_peer_review.js
```

Comprueba automáticamente:
1. Manifiesto (`V8`, `USER_DEPLOYING`, `DOMAIN`), scopes mínimos, `@OnlyCurrentDoc` e higiene de repositorio.
2. Compilación de todos los `.gs` y bloques `<script>` de `.html`, coincidencia exacta con los 23 endpoints públicos y ausencia de CDNs externos.
3. Contrato completo `google.script.run` cliente-servidor y validación de `DIALOG_TOKEN` en los modales administrativos.
4. Simulación VM de Apps Script cubriendo *fail-closed*, precedencia de listas de acceso, defensa contra escalada lateral, RLS de `isTeacher` y `classAverages`, cálculo de media global no ponderada, autoevaluación retroactiva en 3 estados, candado de estructura (`structureLocked`), validación de encuestas, *Formula Injection*, `LockService` sin reentrancia, coerción numérica, impersonación segura, registro de URL `/exec`, matriz de participación + enlace Gmail CCO, progreso del alumnado, codificador QR SVG y utilidades cliente.

---

## Agradecimientos

Un agradecimiento muy especial a mis **estudiantes del curso 2025/26**, para quienes preparé esta aplicación y a quienes recuerdo con especial cariño por coincidir con mi reincorporación a la docencia universitaria como profesor asociado tras casi 15 años fuera de ella. Sus sesiones de *playtesting* y su entusiasmo fueron el mejor impulso para dar forma a esta herramienta.

---

## Licencia y autoría

Desarrollado por **Pablo Felip** ([@pfelipm](https://pablofelip.online/sobre-mi/)) bajo licencia **GNU GPL v3.0** ([LICENSE](LICENSE)).
