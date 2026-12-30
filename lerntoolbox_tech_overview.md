---
title: "Lerntoolbox - Digitale Lernplattform für Schule & Unterricht"
aliases: ["Lerntoolbox", "LTB", "LTB Screen", "Lern-Toolbox"]
tags:
  - project/active
  - tech/vanilla-js
  - tech/html5
  - tech/css
  - tech/pwa
  - tech/cloudflare-pages
  - tech/cloudflare-d1
  - domain/education
  - license/cc-by-nc-4.0
type: web-application-architecture
version: "0.18.1"
status: production-ready
stack:
  frontend: "Vanilla HTML5, CSS3, JavaScript (SPA, PWA Offline-First)"
  backend: "Cloudflare Pages Functions (Serverless Edge Workers) & Durable Objects (WebSocket Hibernation)"
  database: "Cloudflare D1 (Serverless SQLite) & Durable Object SQLite"
  mcp: "Model Context Protocol Server (@modelcontextprotocol/sdk, Node.js)"
  hosting: "Cloudflare Pages (https://lerntoolbox.mrgoldsmitt.work)"
  license: "Creative Commons Namensnennung - Nicht-kommerziell 4.0 International (CC BY-NC 4.0)"
repository_path: "/Users/mrgoldsmitt/Projekte/Lerntoolbox/lerntoolbox"
github: "https://github.com/mrgoldsmitt/lerntoolbox"
created_date: 2026-08-16
last_updated: 2026-12-30
---

# 📖 Lerntoolbox: Technische Gesamtdokumentation & Architektur

> **Hinweis für KI-Assistenten & Entwickler**:
> Dieses Dokument ist die **Single Source of Truth** für alle technischen, architektonischen und betrieblichen Details des Projekts *Lerntoolbox*.
> Jede KI, die an diesem Projekt arbeitet, **muss** diese Spezifikation beachten und bei Code-, Architektur- oder Feature-Änderungen dieses Dokument im Obsidian Vault **automatisch aktualisieren**.

---

## 1. Systemüberblick & Zielsetzung

Die **Lerntoolbox** (gehostet auf `https://lerntoolbox.mrgoldsmitt.work`, Quellcode auf [GitHub](https://github.com/mrgoldsmitt/lerntoolbox)) ist eine digitale Lernplattform, die als Single-Page Application (SPA) in Vanilla JS/HTML/CSS entwickelt wurde. Sie bietet Werkzeuge wie Mindmap, Kanban, Flashcards, Entschuldigungs-Generator und ein interaktives Klassenzimmer-Dashboard (Digiboard).

Ursprünglich als reine Frontend-App ohne Serveranbindung konzipiert ("Offline First"), wurde sie um eine Cloud-Speicherung auf Basis von **Cloudflare Pages Functions** und **Cloudflare D1** (Serverless SQLite) erweitert. Diese Cloud-Anbindung ist ein zu 100 % optionales Opt-In-Feature für registrierte Benutzer.

---

## 2. Architektur & Tech-Stack

- **Frontend:** Vanilla HTML, CSS, JavaScript (`index.html`, `style.css`, `css/webuntis-theme.css`, `css/mrgoldsmitt-theme.css`, `css/wheel.css`, `css/zuordnungen.css`, `script.js`, `js/webuntis-drawer.js`, `js/e2ee.js`, `js/wheel_tool.js`, `js/zuordnungen_tool.js`, `js/fastbuzz/`, `js/digiboard/`).
- **Backend (API):** Cloudflare Pages Functions (`functions/api/`, `functions/zuordnung/[token].js`).
- **Echtzeit-Engine (Fastbuzz):** Dedizierter Cloudflare Durable Objects Worker (`workers/fastbuzz-realtime/`, Binding `FASTBUZZ_ROOMS`) mit SQLite-Storage (`FastbuzzRoom`) und WebSocket Hibernation API.
- **Datenbank:** Cloudflare D1 (SQLite, `schema.sql` — 10 Tabellen inkl. `user_e2ee_keys`, `assignment_lists`, `assignment_entries`).
- **Hosting & CDN:** Cloudflare Pages.
- **Offline & PWA:** Service Worker (`sw.js`) mit Cache-Storage API (`lerntoolbox-v50`), adaptivem Schwarz/Weiß-Favicon (`favicon.svg`) sowie Theme-abhängigen Manifest-/Icon-Sets (`manifest.json` / `manifest-light.json`).
- **Verschlüsselung (E2EE):** Zero-Knowledge-Tresor (`js/e2ee.js`) auf Basis der Web Crypto API (`AES-256-GCM` + `PBKDF2-SHA256` mit 210.000 Iterationen). MasterKey wird als non-extractable `CryptoKey` in IndexedDB gespeichert. Cloud-Projekte (`projects`) und private Fastbuzz-Quizzes (`is_public = 0`) werden clientseitig über den Tresor verschlüsselt. **Zuordnungslisten** (`assignment_lists`, `assignment_entries`) benötigen **keine Tresor-Entsperrung** (eine reguläre Lerntoolbox-Anmeldung genügt; für nicht angemeldete Besucher wird ein Hinweis angezeigt). Ihre Daten sind per `AES-256-GCM` mit einem Listen-eigenen 256-Bit-Schlüssel verschlüsselt (`raw:<base64url>` für den Owner bzw. `#k=<base64url>` im URL-Fragment für geteilte Links; ältere `v1:`-Tresor-Listen bleiben abwärtskompatibel lesbar).
- **Authentifizierung:** `HttpOnly`- und `Secure`-Cookies mit serverseitig generierten Sessions. Passwörter werden per WebCrypto-API (SHA-256) gehasht.
- **Lizenz:** [Creative Commons Namensnennung - Nicht-kommerziell 4.0 International (CC BY-NC 4.0)](https://creativecommons.org/licenses/by-nc/4.0/).

---

## 3. Datenbankschema (Cloudflare D1)

Das Schema befindet sich in `schema.sql` und umfasst:

| Tabelle | Beschreibung | Wichtige Spalten |
| :--- | :--- | :--- |
| `users` | Registrierte Benutzer | `id` (UUID), `email`, `password_hash`, `birth_date`, `created_at` |
| `sessions` | Aktive Login-Sitzungen | `id`, `user_id`, `expires_at` |
| `projects` | Cloud-Gespeicherte Werkzeug-Daten | `id`, `user_id`, `tool_name`, `project_name`, `data_json`, `created_at`, `updated_at` |
| `api_tokens` | API-Schlüssel für KI / MCP | `id`, `user_id`, `name`, `token_hash`, `scopes`, `created_at`, `expires_at`, `last_used_at` |
| `fastbuzz_quizzes` | Fastbuzz Live-Quizze (Privat & Öffentlicher Katalog) | `id`, `user_id`, `title`, `description`, `category`, `tags`, `author_name`, `is_public`, `question_count`, `play_count`, `clone_count`, `forked_from_id`, `quiz_json`, `created_at`, `updated_at` |
| `short_links` | Gekürzte Links für `mrgoldsmitt.work/<suffix>` | `id`, `user_id`, `slug`, `target_url`, `title`, `is_active`, `click_count`, `last_clicked_at`, `created_at`, `updated_at` |

---

## 4. API Endpunkte (Cloudflare Pages Functions)

Die Backend-Logik liegt unter `/functions/api/`. Authentifizierung erfolgt wahlweise über Session-Cookies (`lerntoolbox_session`) oder über den Header `Authorization: Bearer <token>`:

| Methode | Endpunkt | Rechte | Beschreibung |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/register` | Alle | Neuen Account anlegen |
| `POST` | `/api/auth/login` | Alle | Login (setzt `HttpOnly`-Cookie) |
| `POST` | `/api/auth/logout` | Authentifiziert | Session löschen |
| `POST` | `/api/auth/reset-password`| Alle | Passwort zurücksetzen (via E-Mail & Geburtsdatum) |
| `GET`  | `/api/auth/me` | Authentifiziert | Aktuellen Benutzer abrufen |
| `PUT`  | `/api/auth/me` | Authentifiziert | E-Mail-Adresse des Benutzers ändern |
| `GET`  | `/api/auth/tokens` | Authentifiziert | Aktive API-Tokens des Nutzers auflisten |
| `POST` | `/api/auth/tokens` | Authentifiziert | Neuen API-Token generieren (Hash in D1 gespeichert) |
| `DELETE`| `/api/auth/tokens` | Authentifiziert | API-Token widerrufen/löschen |
| `GET`  | `/api/projects` | Authentifiziert | Alle Projekte des Benutzers auflisten (optional: `?tool=name`) |
| `POST` | `/api/projects` | Authentifiziert | Neues Projekt anlegen (JSON-Daten) |
| `GET`  | `/api/projects/:id` | Eigentümer | Ein spezifisches Projekt laden |
| `PUT`  | `/api/projects/:id` | Eigentümer | Ein Projekt aktualisieren (Speichern) |
| `DELETE`| `/api/projects/:id` | Eigentümer | Ein Projekt löschen |
| `GET`  | `/api/fastbuzz/quizzes` | Authentifiziert | Eigene Fastbuzz-Quizze abrufen |
| `POST` | `/api/fastbuzz/quizzes` | Authentifiziert | Neues Fastbuzz-Quiz im Konto anlegen |
| `GET`  | `/api/fastbuzz/quizzes/:id` | Öffentlich / Eigentümer | Fastbuzz inkl. Fragen laden |
| `PUT`  | `/api/fastbuzz/quizzes/:id` | Eigentümer | Fastbuzz aktualisieren oder Sichtbarkeit (`isPublic`) umschalten |
| `DELETE`| `/api/fastbuzz/quizzes/:id` | Eigentümer | Fastbuzz löschen |
| `GET`  | `/api/fastbuzz/catalog` | Alle | Öffentlichen Fastbuzz-Katalog durchsuchen & filtern |
| `POST` | `/api/fastbuzz/quizzes/:id/clone` | Alle (Konto / Lokal) | Öffentliches Fastbuzz in den eigenen Space kopieren |
| `POST` | `/api/fastbuzz/quizzes/:id/play` | Alle | Spielzähler (`play_count`) erhöhen |
| `POST` | `/api/fastbuzz/session/create` | Alle | Neue 6-stellige Live-Session im Durable Object anlegen |
| `GET`  | `/api/fastbuzz/session/:pin` | Alle | Status/Metadaten einer laufenden Live-Session abfragen |
| `GET`  | `/api/fastbuzz/ws` | Host (Token) / Spieler | WebSocket-Upgrade an `FastbuzzRoom` Durable Object |
| `GET`  | `/api/shortlinks` | Autorisiert (Allowlist) | Eigene Kurzlinks für `mrgoldsmitt.work` abrufen |
| `POST` | `/api/shortlinks` | Autorisiert (Allowlist) | Neuen Kurzlink anlegen (optional eigener Suffix oder 4-stelliger Zufalls-Suffix) |
| `PUT`  | `/api/shortlinks/:id` | Autorisiert & Eigentümer | Ziel-URL, Suffix, Titel oder Aktiv-Status (`isActive`) aktualisieren |
| `DELETE`| `/api/shortlinks/:id` | Autorisiert & Eigentümer | Kurzlink dauerhaft löschen |

---

## 5. Frontend-Komponentenstruktur

```
lerntoolbox/
├── index.html                     # Entry Point, Layout, Modals, Toolbars, Impressum & Disclaimer
├── style.css                      # Globales Styling (Dark/Light Mode, Responsive Design)
├── script.js                      # Lokale Logik der Werkzeuge (Mindmap, Kanban, XML-Export, PDF)
├── deploy_release.sh              # Automatisches Deployment- & Release-Skript für Cloudflare
├── sw.js                          # Service Worker mit PWA Cache-Strategie (Cache: lerntoolbox-v40)
├── manifest.json                  # PWA Manifest & App-Metadaten (Dunkel-Standard: #000000 / #ffffff)
├── manifest-light.json            # PWA Manifest für helles System-Theme (#ffffff / #000000)
├── favicon.svg                    # Adaptives Schwarz/Weiß-Aktentaschen-Favicon (prefers-color-scheme)
├── icon-192.png / icon-512.png    # Dunkle PWA-Icons (schwarzer Hintergrund, weiße Aktentasche)
├── icon-light-*.png               # Helle PWA-Icons (weißer Hintergrund, schwarze Aktentasche)
├── schema.sql                     # D1 SQLite Datenbankschema
├── wrangler.toml                  # Cloudflare Pages, D1 & Durable Objects Konfiguration
├── js/
│   ├── cloud-sync.js              # Cloudflare API-Integration, Auth-State, UI-Updates
│   ├── webuntis-drawer.js         # Edge-Swipe-Drawer & kollabierbare Icon-Leiste für WebUntis-Stil
│   ├── qrcode.min.js              # QR-Code Rendering Library
│   ├── qrcode_tool.js             # QR-Code Werkzeug Logik
│   ├── shortener_tool.js          # Link-Kürzer (mrgoldsmitt.work/<suffix>, Auth-gesichert)
│   ├── digiboard/                 # Digiboard Tafel-Widgets (Uhr, Timer, Ampel, Notizen, etc.)
│   └── fastbuzz/                  # Fastbuzz Live-Quiz (Icons, Store, Audio, Realtime, Host, Player, App)
├── css/
│   ├── digiboard.css              # Digiboard Widget Styling
│   ├── fastbuzz.css               # Fastbuzz Layout, Themes, Dialoge, Progress-Ring & Podium
│   ├── webuntis-theme.css         # WebUntis-Stil Theme (Farben, Layout, Sidebar/Drawer-Regeln)
│   └── mrgoldsmitt-theme.css      # MrGoldsmitt Hell & Dunkel Themes (Landingpage-Palette)
├── workers/
│   └── fastbuzz-realtime/         # Dedizierter Durable Objects Worker (FastbuzzRoom + WebSocket Hibernation)
├── kibildpromptimages/            # Thumbnails für KI-Prompt Stile
├── mcp-server/                    # Model Context Protocol (MCP) Server für KI-Steuerung (Kanban & Fastbuzz)
│   ├── index.js                   # MCP Server Entry Point mit Stdio Transport (19 Tools)
│   ├── kanban-parser.js           # XML/JSON Parser & Manipulator für Kanban-Boards
│   ├── fastbuzz-helper.js         # Validierung, Normalisierung & Formatierung für Fastbuzz-Quizze
│   ├── api-client.js              # REST-Client für Lerntoolbox API (Bearer Auth)
│   └── tests/                     # Unit- und Live-E2E-Tests
├── scripts/
│   └── create-token.js            # CLI-Tool zur Generierung von API-Tokens
└── functions/
    └── api/                       # Cloudflare Pages Functions (Edge Backend)
        ├── auth/                  # Register, Login, Me, Logout, Tokens Logik
        ├── projects/              # CRUD Endpunkte für Cloud-Projekte
        ├── fastbuzz/              # Quiz-CRUD, Katalog, Clone & Session/WS-Proxy
        ├── shortlinks/            # Geschützte API für mrgoldsmitt.work-Kurzlinks
        └── utils.js               # Hilfsfunktionen (Hashing, UUIDs, Session- & Token-Check)
```

---

## 6. Workflows & Datenflüsse

### 6.1 Cloud-Speicherung & Dropdowns
- Wenn sich der Nutzer anmeldet (`cloud-sync.js` -> `updateAuthUI(true)`), wird `fetchAllCloudProjects()` ausgeführt.
- Dies ruft alle Projekte vom Backend ab und befüllt in der Toolbar jedes Tools (`Mindmap`, `Kanban`, `Flashcards`, `Entschuldigungen`) das entsprechende Dropdown-Menü.
- Ein Klick auf "Speichern" löst je nach Dropdown-Zustand einen `POST` (neu) oder `PUT` (überschreiben) Request aus.

### 6.2 Entschuldigungs-Tool (Besonderheit)
Da Entschuldigungen eine digitale Unterschrift erfordern:
1. Beim Speichern in die Cloud (`saveToCloud`) wird der aktuelle Formularinhalt ausgelesen, aber die Unterschrift (`signature`) explizit auf `null` gesetzt.
2. Beim Laden des Entwurfs aus der Cloud sind alle Textfelder vorausgefüllt, die Unterschrift muss jedoch zwingend neu geleistet werden, bevor eine gültige PDF erzeugt werden kann.

---

## 7. Lokale Entwicklung & Deployment

### 7.1 Lokale Umgebung starten
Im Projektverzeichnis:
```bash
npm run dev
# oder
npx wrangler pages dev .
```
Dies startet einen lokalen Server, der die HTML/JS-Dateien ausliefert und die `/functions` als Backend simuliert (inklusive lokaler D1 Datenbank).

### 7.2 Deployment in die Cloud
Automatisiert über das Release-Skript:
```bash
./deploy_release.sh
```
Oder manuell via npm / Wrangler:
```bash
npm run deploy
npm run db:migrate
```

---

## 8. 🤖 Richtlinien für KI-Assistenten (AI Maintenance Directives)

Wenn du als KI an diesem Repository arbeitest, halte dich an folgende Regeln:
1. **Offline First**: Die App muss auch ohne Backend-Verbindung nutzbar bleiben (reines Frontend).
2. **Datenschutz**: Die Auth-Cookies müssen `HttpOnly` und `Secure` sein. Keine personenbezogenen Daten (Klarnamen, Adressen) in den Quellcode aufnehmen.
3. **Dokumentationspflege**: Halte dieses Dokument (insbesondere API-Endpunkte und Datenbankschema) bei strukturellen Anpassungen stets aktuell und synchronisiere es in den Obsidian Vault.

---

## 9. Changelog

### Version 0.17.0 (2026-12-27)
- **Zwei neue Design-Themes (`css/mrgoldsmitt-theme.css`, `script.js`, `js/wheel_tool.js`, `index.html`):** Neue Themes **MrGoldsmitt Hell** (`mrgoldsmitt-light`) und **MrGoldsmitt Dunkel** (`mrgoldsmitt-dark`) im Stil der MrGoldsmitt-Landingpage (`C:\Projekte\MrGoldsmitt\Landingpage\style.css`) mit `Inter`-Typografie, frosted-glass Header, Landingpage-Launchpad-Karten und Orange/Amber-Akzenten (`#D35400`/`#F39C12` bzw. `#F08030` auf `#000000`). Vollständige Token-Integration für Sidebar, Formulare, Mindmap, Kanban, DigiBoard, Fastbuzz und Drehrad.
- **PWA Service Worker (`sw.js`):** Cache auf `lerntoolbox-v47` erhöht inkl. Precache und Network-First-Strategie für `css/mrgoldsmitt-theme.css`.

### Version 0.16.0 (2026-12-19)
- **Neu: Individuelles Drehrad (`css/wheel.css`, `js/wheel_tool.js`, `index.html`, `script.js`, `js/cloud-sync.js`):** Neues Zufalls-Drehrad unter *Support* in der Seitenleiste und auf dem Launchpad, konzeptionell orientiert an der WebUntis-Toolbox, jedoch ausschließlich für individuelle Einträge (eine Zeile pro Segment). Features: High-DPI-Canvas mit Nachbarfarben-Schutz, crypto-sicherer Zufallsauswahl (ohne Kanten-Treffer), 3-Uhr-Zeiger mit Tick-Rückschlag, optionalem Tick-/Gewinnton (Web Audio API), Konfetti-Effekt (`prefers-reduced-motion`-bewusst), Ergebnis-Overlay, Fokus- & Vollbildmodus, Mischen/Sortieren/Duplikate-Entfernen/Leeren, automatischem Entfernen gezogener Einträge sowie Verlauf & Rundenarchiv.
- **Cloud-Speicherung für Drehräder (`tool_name = 'wheel'`):** Nutzt den bestehenden `/api/projects`-Endpunkt (keine D1-Migration nötig). Angemeldete Nutzer können beliebig viele Drehräder dauerhaft speichern, laden, umbenennen, als Kopie speichern, vollständig bearbeiten und wieder löschen. Nicht angemeldete Nutzer verwenden das Drehrad lokal mit `localStorage`-Entwurf (`lerntoolbox_wheel_draft_v1`).
- **Pomodoro-Timer auf stabil gesetzt (`index.html`):** `beta`-Klasse vom Navigationsbutton in der Seitenleiste entfernt; das Icon verwendet nun die reguläre Farbe stabiler Tools.
- **PWA-Cache (`sw.js`):** Service-Worker-Cache auf `lerntoolbox-v46` aktualisiert; `css/wheel.css` und `js/wheel_tool.js` in Caching & Network-First-Regeln aufgenommen.

### Version 0.15.6 (2026-12-19)
- **Pomodoro-Timer überarbeitet & gehärtet (`index.html`, `style.css`, `script.js`):** Umstellung auf driftfreies Zeitstempel-Tracking (`Date.now()`) statt reinem `setInterval`-Zähler, automatische Synchronisierung beim Tab-Wechsel (`visibilitychange`), korrigiertes Wake-Lock-Handling, sichere `localStorage`- & Eingabe-Validierung ohne `NaN`-Risiko, Erhalt des Timer-Zustands beim Tool-Wechsel, einheitlicher SVG-Play/Pause-Button nach Phasenende sowie bereinigte Fortschrittsring-Styles inkl. grüner Pausen-Farbe.
- **Neuer Punkt-Indikator & wachsende Tomatenpflanze:** Die laufende Tomate auf dem Kreis wurde durch einen schlichten Punkt ersetzt. Unterhalb des Timers verschrumpeln die Tomaten während der Arbeitsphase (Farbe, braune Flecken, Falten, Schrumpfen) und in der Pause wächst aus der Pflanze ein neuer Stängel mit steigender Anzahl Tomaten (1 → 2 → 3 …; in der langen Pause startet eine frische Pflanze für den nächsten Zyklus).
- **PWA-Cache (`sw.js`):** Service-Worker-Cache auf `lerntoolbox-v45` aktualisiert.

### Version 0.15.5 (2026-12-15)
- **Finaler Fix Unterschriftsfeld & Browser-E2E-Verifikation (`script.js`, `index.html`):** Bedingungsloses `redrawSignatureCanvas()` in `clearSignature()` nach `ensureSignatureCanvasReady()`, normalisierte Live-Koordinaten in `drawLiveSegment()` und `endSignatureStroke()` sowie `ontouchstart="event.stopPropagation()"` am Löschen-Button. Vollständig über 10 automatisierte Headless-Chrome-E2E-Checks (Maus, Touch, Stift/Pen, Einzel-Tippen, Foldable/Tablet-Resize, Loslassen außerhalb des Canvas, direkter Reload) verifiziert.
- **PWA-Cache (`sw.js`):** Service-Worker-Cache auf `lerntoolbox-v44` aktualisiert.

### Version 0.15.4 (2026-12-15)
- **Sofortige & gehärtete Unterschrifts-Initialisierung (`script.js`):** Synchrones `ensureSignatureCanvasReady()` in `initSignaturePad()`, `pointerdown`, `pointermove` und `clearSignature()`, direkte Mit-Initialisierung beim App-Start, `-Infinity`-Initialisierung für `lastSignaturePenTime`, entschärfte Touch-Breitenprüfung (`> 100`), Schutz vor fehlerhaften `(0,0)`-Coalesced-Events sowie `window`-Fallbacks für `pointerup`/`pointercancel` statt frühem `lostpointercapture`-Abbruch.
- **PWA-Cache (`sw.js`):** Service-Worker-Cache auf `lerntoolbox-v45` aktualisiert.

### Version 0.15.3 (2026-12-15)
- **Fix Unterschriftsfeld nach „Löschen“ (`script.js`, `style.css`, `index.html`):** Fehler behoben, bei dem das Canvas nach `clearSignature()` keine erneute Unterschrift mehr anzeigte/annahm (`desynchronized: true` entfernt, expliziter `dpr`-Transform-Reset in `redrawSignatureCanvas()`, vollständiger Pointer-Capture-/Cooldown-Reset und `resizeSignatureCanvas()` in `clearSignature()`, `display: none` statt `opacity: 0` für `.signature-pad-hint` sowie `onpointerdown="event.stopPropagation()"` am Löschen-Button).
- **PWA-Cache (`sw.js`):** Service-Worker-Cache auf `lerntoolbox-v45` aktualisiert.

### Version 0.15.2 (2026-12-15)
- **Geräteübergreifendes Unterschriftsfeld (`index.html`, `style.css`, `script.js`, `js/webuntis-drawer.js`):** Vollständige Überarbeitung der digitalen Unterschrift im Entschuldigungs-Tool auf Basis von Pointer Events (inkl. `getCoalescedEvents()` und `setPointerCapture`), HiDPI-Skalierung (`devicePixelRatio`), normalisierten Koordinaten mit automatischer Neuskalierung über `ResizeObserver` (ideal für iPad/Apple Pencil, Android-Tablets mit S Pen/Stylus, Foldables wie iPhone Fold sowie Finger- und Mauseingabe), Palm Rejection, geglätteten Bézier-Kurven, 2:1-Export-Canvas (800×400) für den PDF-Export sowie Drawer-Swipe-Sperre (`data-no-drawer-swipe="true"`).
- **PWA-Cache (`sw.js`):** Service-Worker-Cache auf `lerntoolbox-v45` aktualisiert.

### Version 0.15.1 (2026-12-08)
- **Zweifarbiges PWA-Icon & adaptives Favicon (`favicon.svg`, `icon-192.png`, `icon-512.png`, `icon-light-192.png`, `icon-light-512.png`, `manifest.json`, `manifest-light.json`, `index.html`, `offline.html`):** Neugestaltung des PWA-Icons als flache, klar erkennbare Vollflächen-Aktentasche ohne Glossy-Effekte ausschließlich in `#000000` und `#ffffff` – standardmäßig mit schwarzem Hintergrund und weißer Aktentasche sowie invertiert (weißer Hintergrund, schwarze Aktentasche) bei aktivem hellem System-Theme (`prefers-color-scheme: light`).
- **PWA-Cache (`sw.js`):** Service-Worker-Cache auf `lerntoolbox-v45` aktualisiert (`manifest-light.json`, `favicon.svg` und helle PNG-Icons ergänzt, veralteten `favicon.png`-Eintrag bereinigt).

### Version 0.15.0 (2026-12-08)
- **Neu: Link-Kürzer (`js/shortener_tool.js`, `functions/api/shortlinks/*`, `schema.sql`, `MrGoldsmitt/Landingpage/worker.js`):** Neues Werkzeug zum Kürzen, Verwalten, Pausieren und Zählen von Links unter `https://mrgoldsmitt.work/<suffix>` (optionaler Wunsch-Suffix oder automatischer 4-stelliger Suffix, direkte QR-Code-Übergabe). Weiterleitungen auf `mrgoldsmitt.work` werden direkt am Edge über den `mrgoldsmitt`-Worker auf Basis der gemeinsamen D1-Datenbank `lerntoolbox-db` per `302`-Redirect aufgelöst.
- **Zugriffsschutz (`functions/api/auth/me.js`, `functions/api/shortlinks/_shared.js`, `js/cloud-sync.js`, `script.js`):** Werkzeug-Navigation, Launchpad-Eintrag, Sektion und sämtliche Shortlink-API-Endpunkte sind strikt auf den autorisierten Account beschränkt und für andere/anonyme Nutzer unsichtbar bzw. mit `401`/`403` gesperrt.
- **PWA-Cache:** Service-Worker-Cache auf `lerntoolbox-v39` aktualisiert.

### Version 0.14.3 (2026-12-08)
- **Fastbuzz-Quoten & Katalog-Schutz (`functions/api/fastbuzz/*`, `js/fastbuzz/FastbuzzStore.js`, `js/fastbuzz/FastbuzzApp.js`):** Limit auf maximal 100 eigene Fastbuzzes pro Benutzer (Server- und Client-seitig, inkl. Klonen/Import/Migration) sowie konsequente Account-Pflicht für Veröffentlichungen im öffentlichen Katalog.
- **E-Mail-Validierung & Verifizierung (`functions/api/auth/_email.js`, `register.js`, `login.js`, `me.js`, `verify-email.js`, `resend-verification.js`, `js/cloud-sync.js`, `schema.sql`):** Strikte E-Mail-Syntaxprüfung & Normalisierung sowie Bestätigungslink-Flow über die Resend-API (`RESEND_API_KEY` / `MAIL_FROM`, Tabelle `email_verifications`, `users.email_verified`) inkl. Login-Sperre für unbestätigte Accounts und „Erneut senden“-Funktion.
- **PWA-Cache:** Service-Worker-Cache auf `lerntoolbox-v38` aktualisiert.

### Version 0.14.2 (2026-12-08)
- **Fastbuzz Sammel-Timer (`js/fastbuzz/FastbuzzApp.js`, `css/fastbuzz.css`):** Im Editor kann das Zeitlimit nun per Klick („Auf alle“) sowie über die neue Fragen-Mehrfachauswahl („Timer-Vorlage“ für ausgewählte oder alle Fragen) gleichzeitig gesetzt werden; jede Frage zeigt ihr aktuelles Zeitlimit direkt als Badge in der Fragenliste.
- **Robuste Quiz-Direktlinks (`script.js`, `js/fastbuzz/FastbuzzApp.js`):** Deep-Links (`?fastbuzz=PIN`, `?pin=PIN`, `?code=PIN` sowie Hash-Varianten) werden bereits vor der Auto-Save-Moduswiederherstellung ausgewertet und zusätzlich über `DOMContentLoaded`/`hashchange`/`pageshow` in `FastbuzzApp` abgesichert, sodass beim Klick auf den Link direkt die Mitspieler-Beitrittsansicht statt des Startbildschirms erscheint.
- **PWA-Cache:** Service-Worker-Cache auf `lerntoolbox-v38` aktualisiert.

### Version 0.14.1 (2026-12-04)
- **Wischbare Sidebar in allen Themes (`style.css`, `css/webuntis-theme.css`, `css/fastbuzz.css`, `js/webuntis-drawer.js`, `script.js`):** Das responsive Edge-Swipe-Drawer-Verhalten (`< 1024px` mit 1:1 Wischgeste vom linken Rand, proportionalem Backdrop-Dimming, mobilem Schließen-Button, `inert`-Sperre und `Escape`/Fokus-Rückführung) gilt nun einheitlich für alle 5 Themes (`light`, `dark`, `gray`, `dark-gray`, `webuntis`). Beim Durchschalten der Themes bleibt der Drawer geöffnet (`syncLayout({ preserveOpen: true })`). Desktop (`>= 1024px`) behält pro Theme sein gewohntes Verhalten (280px für klassische Themes, 250px/66px-Rail für `webuntis`).
- **PWA-Cache:** Service-Worker-Cache auf `lerntoolbox-v36` aktualisiert.

### Version 0.14.0 (2026-12-03)
- **Neues Design-Theme „WebUntis-Stil“ (`css/webuntis-theme.css`, `js/webuntis-drawer.js`):** 5. Theme in der Design-Rotation (`light` → `dark` → `gray` → `dark-gray` → `webuntis`), das Farbpalette (`#00255e`, `#0086cb`, `#f8fafc`), Typografie (`Calibri`), Karten-, Formular- und Button-Design sowie das gesamte responsive Sidebar-Verhalten der WebUntis-Toolbox exakt übernimmt – bei Beibehaltung des ursprünglichen Lerntoolbox-Logos.
- **Desktop-Rail & Mobile/Tablet-Edge-Swipe-Drawer:** Auf Desktop-Geräten (`>= 1024px`) wechselt die 250px-Sidebar beim Einklappen in eine 66px-Icon-Leiste (mit `PanelLeftClose`/`PanelLeftOpen`-Umschalter im Header). Auf Smartphones und Tablets (`< 1024px`) öffnet die Sidebar als Overlay-Drawer mit 1:1 Edge-Swipe-Geste vom linken Rand, proportionalem Backdrop-Dimming, `inert`-Sperre für `.main-content`, Escape-Unterstützung und Fokus-Rückführung.
- **PWA-Cache & Werkzeug-Integration:** Alle Unterwerkzeuge (inkl. DigiBoard & Fastbuzz) mit WebUntis-Tokens ausgestattet; Service-Worker-Cache auf `lerntoolbox-v36` aktualisiert.

### Version 0.13.4 (2026-12-01)
- **Fastbuzz Zeilen- und Icon-Ausrichtung:** Baseline-Versatz in `.fb-nav-brand`, `.fb-banner-text`, `.fb-explanation-box` und `.fb-hardest-card` behoben (`FastbuzzApp.js`, `FastbuzzHost.js`, `css/fastbuzz.css`), sodass Icons, hervorgehobene Labels und anschließender Fließtext sauber auf einer Höhe stehen.
- **PWA-Cache:** Erhöhung des Cache-Namens im Service Worker auf `lerntoolbox-v34`.

### Version 0.13.3 (2026-12-01)
- **Eigenständiges Keycap-Antwortkarten-Design (`A–D` / `✓/✕`):** Ablösung der bisherigen vollflächigen roten/blauen/gelben/grünen Kahoot-Antwortkacheln und geometrischen Symbole durch ein klares, modernes Surface-Card-System in `css/fastbuzz.css`, `FastbuzzIcons.js`, `FastbuzzStore.js`, `FastbuzzHost.js`, `FastbuzzPlayer.js` und `FastbuzzApp.js` (Nordic/FLB-Akzentpalette, `color-mix(in oklab, ...)`, WCAG-AA- und Forced-Colors-Kontraste über alle 4 Themes).
- **Horizontale Live-Auswertung & erweiterte Tastenkürzel:** Das Auswertungsdiagramm am Host nutzt ab sofort horizontale Fortschrittsbalken (`.fb-reveal-row`) mit Prozent-/Stimmenanzeige; Mitspieler unterstützen neben `1–4` nun auch `A–D` und `W/F` (bei Wahr/Falsch).
- **PWA-Cache:** Erhöhung des Cache-Namens im Service Worker auf `lerntoolbox-v33`.

### Version 0.13.2 (2026-12-01)
- **Fastbuzz SVG-Icon-System (`js/fastbuzz/FastbuzzIcons.js`):** Vollständiger Ersatz aller Emojis und Textsymbole durch ein inline `<symbol>`-SVG-Sprite-System inklusive 12 wählbarer Spieler-Icon-Avatare (`av:*`) und geometrischer SVG-Antwortformen (unterstützt sowohl im Frontend als auch im Durable-Objects-Worker).
- **Mobile-First Redesign (`css/fastbuzz.css`):** Komplett Mobile-First aufgebautes UI mit logischen CSS-Properties, Subgrid-Kartenausrichtung, einklappbaren Editor-Einstellungen (`<details>`), horizontal scrollbarer Fragenleiste auf Mobilgeräten, 44px+ Touch-Zielen und WCAG-AA-Kontrasten in allen 4 Themes.
- **PWA-Cache:** Erhöhung des Cache-Namens im Service Worker auf `lerntoolbox-v32`.

### Version 0.13.1 (2026-12-01)
- **Fastbuzz MCP-Integration (KI-Steuerung):** Erweiterung des MCP-Servers (`mcp-server/`, v1.1.0) um 11 Fastbuzz-Tools (`fastbuzz_list_quizzes`, `fastbuzz_get_quiz`, `fastbuzz_create_quiz`, `fastbuzz_update_quiz`, `fastbuzz_add_questions`, `fastbuzz_edit_question`, `fastbuzz_delete_question`, `fastbuzz_set_visibility`, `fastbuzz_delete_quiz`, `fastbuzz_search_catalog`, `fastbuzz_clone_from_catalog`) inklusive Validierungs- und Normalisierungsmodul (`mcp-server/fastbuzz-helper.js`).
- **API-Token-Scopes:** Standard-Scopes für neue Tokens auf `kanban:read,kanban:write,fastbuzz:read,fastbuzz:write` erweitert (`functions/api/auth/tokens.js`, `scripts/create-token.js`, `schema.sql`).
- **PWA-Cache:** Erhöhung des Cache-Namens im Service Worker auf `lerntoolbox-v31`.

### Version 0.13.0 (2026-12-01)
- **Neu: Fastbuzz (Live-Quiz im Kahoot-Stil):** Komplettes Live-Quiz-Werkzeug (`js/fastbuzz/`, `css/fastbuzz.css`) für Einzelwahl, Mehrfachauswahl, Wahr/Falsch und Umfragen mit Zeitlimits, Punktemodi, Erklärungen, Bild-Upload (Client-Komprimierung), Audio-Signalen (Web Audio API) und Beamer-Präsentationsmodus.
- **Echtzeit-Architektur (Cloudflare Durable Objects + WebSocket Hibernation):** Neuer Worker `workers/fastbuzz-realtime` (`FastbuzzRoom` mit SQLite-Storage, Auto-Response `ping`/`pong`, serverseitigen Timern via DO Alarms und Reconnect-Token) gebunden über `FASTBUZZ_ROOMS` und `/api/fastbuzz/ws`. Beitritt via 6-stelligem PIN, Direkt-Link (`/?fastbuzz=PIN`) oder QR-Code.
- **Lokal, Cloud-Konto & Öffentlicher Katalog:** Gäste speichern in `localStorage`; angemeldete Benutzer in Cloudflare D1 (`fastbuzz_quizzes`) mit Umschaltung zwischen **Privat** und **Öffentlich** sowie 1-Klick-Übernahme lokaler Quizze. Öffentliche Quizze sind über `/api/fastbuzz/catalog` such-/filterbar, mit sicherer Vorschau, Direkt-Hosting und Klonen in den eigenen Space.
- **Import & Export:** Unterstützung für `.fastbuzz.json` (Einzelquiz & Sammlung), `.csv` (inkl. Vorlage und Drag-and-Drop), Flashcards-Import sowie Post-Game CSV-Ergebnisexport.
- **PWA-Cache:** Erhöhung des Cache-Namens im Service Worker auf `lerntoolbox-v30` inkl. Network-First für Fastbuzz-Dateien.

### Version 0.12.0 (2026-11-19)
- **Fix & Beta-Status für DigiBoard**: Fehlendes `<script src="js/digiboard/Digiboard.js">` in `index.html` ergänzt, Menü-Bug nach Tool-Wechsel behoben und Navi-Icon von Alpha (`#ef4444`) auf Beta (`#f59e0b`) hochgestuft.
- **Strikte In-App-Einbettung & Themes**: Container (`#digiboard-container`) über `body.digiboard-active` exakt in `.main-content` eingepasst (`isolation: isolate; z-index: 1`), Textbearbeitung auf Touch/iOS wiederhergestellt, lokale Web-Audio-API-Signalisierung im Timer ergänzt und CSS-Variablen für alle 4 Themes (Dunkel, Hell, Grau, Dunkelgrau) hinterlegt.
- **Universelles Resizing & Mehrfach-Instanzen**: Alle 8 Widgets per Pointer-Events an allen 8 Kanten/Ecken frei skalierbar (`BaseWidget.makeResizable()`), eindeutige Instanz-IDs (`db-w-...`), automatische Nummerierung, Duplizieren-Button und „Fenster anordnen“.
- **Widget-Optimierungen & Persistenz**: Vektor-Zeichnen (kein Datenverlust beim Verkleinern), Fokus-stabiler Texteditor, Würfel (1–4 + Summe), Zufallsname („Ohne Wiederholung“), Timer (±Zeit, Fortschrittsbalken, Offline-Chime), Uhr (Digital/Analog + Sekunden) sowie vollständige Auto-Save- und XML-Serialisierung.
- **PWA-Cache**: Erhöhung des Cache-Namens im Service Worker auf `lerntoolbox-v29` inkl. Network-First für DigiBoard-Dateien.

### Version 0.11.0 (2026-11-09)
- **Model Context Protocol (MCP) Server**: Offizielle Schnittstelle (`mcp-server/`) zur vollständigen Steuerung der Kanban-Boards über KI-Assistenten (z. B. Antigravity, Claude Desktop). Ermöglicht das Auflisten (`kanban_list_boards`), Abrufen (`kanban_get_board`), Erstellen (`kanban_create_board`), Hinzufügen von Karten (`kanban_add_card`), Verschieben (`kanban_move_card`), Bearbeiten (`kanban_edit_card`) und Löschen (`kanban_delete_card`) in natürlicher Sprache.
- **Personal Access Tokens (API-Keys) & Bearer Auth**: Neue D1-Tabelle `api_tokens` zur sicheren Speicherung von SHA-256 gehashten API-Tokens. `functions/api/utils.js` unterstützt neben Cookies ab sofort `Authorization: Bearer <token>` für alle Projekt-Endpunkte.
- **Token-Verwaltung in der Web-App**: Im Account-Modal der Lerntoolbox können Benutzer nun eigene API-Tokens erstellen, einsehen und bei Bedarf widerrufen.
- **PWA-Cache**: Erhöhung des Cache-Namens im Service Worker auf `lerntoolbox-v28`.

### Version 0.10.6 (2026-11-01)
- **Behebung Mindmap-Größenspeicherung (Desktop & Mobil)**: Ursache für das Zurückspringen von Knotengrößen beim Speichern behoben: Nach dem Speichern in der Cloud wurde das Projekt durch eine Neuladefunktion versehentlich mit veralteten Daten überschrieben. Nun wird das Mindmap-Projekt synchron gespeichert, ohne den aktiven Arbeitsstand im Canvas zu verwerfen oder zurückzusetzen. Auch für nicht angemeldete Benutzer wird der Zustand beim Klick auf „Speichern“ zuverlässig lokal gesichert.
- **Behebung Touch-Mehrfachauswahl & Klick-Schutz**: Auf Mobilgeräten und Touchscreens führte das Schließen des Kontextmenüs zu synthetischen Klick-Ereignissen auf den darunterliegenden Hintergrund, wodurch die Auswahl sofort wieder aufgehoben wurde. Ein Klick-Schutzschild (Event-Propagation-Stop und temporäre Klick-Sperre) stellt sicher, dass „Zur Auswahl hinzufügen“ und „Aus Auswahl entfernen“ auf Touchscreens dauerhaft aktiv bleiben.
- **Verbesserte Tastatur-Mehrfachauswahl & Resize-Handles**: Desktop-Mehrfachauswahl unterstützt nun neben `Strg` (Windows) und `Cmd` (Mac) auch die `Umschalttaste` (Shift) bei Klick und Kontextmenü. Zudem wurde der Verbindungspunkt (Port) an die rechte Kantenmitte verlegt und ein dedizierter Resize-Handle unten rechts (`br`) hinzugefügt, sodass alle vier Ecken und Kanten auf Desktop und Mobilgeräten frei und intuitiv bedienbar sind.
- **PWA-Cache**: Erhöhung des Cache-Namens im Service Worker auf `lerntoolbox-v27`.

### Version 0.10.5 (2026-11-01)
- **Verbesserung Mindmap-Mehrfachauswahl (Desktop & Touch)**: Robuste Mehrfachauswahl auf Desktop (`Strg`/`Ctrl` unter Windows bzw. `Cmd`/`Control` auf dem Mac + Linksklick) und auf Touchscreens (langes Drücken für Kontextmenü „Zur Auswahl hinzufügen“ / „Aus Auswahl entfernen“). Klicks auf bereits markierte Knoten verwerfen die restliche Auswahl nicht mehr. Unterdrückung synthetischer Touch-Klicks verhindert das versehentliche Schließen des Menüs beim Finger-Heben. Deutliche optische Markierung durch soliden Rahmen und Checkmark-Badge.
- **Verbesserung & Bugfix Knotengröße speichern (Desktop & Mobil)**: Knotengrößen (Breite und Höhe) können nun sowohl auf dem Desktop als auch mobil direkt über das Dialogfenster „Knoten formatieren (Farbe & Größe)“ bzw. „Auswahl formatieren“ präzise angepasst werden. Touch-Resize-Handles wurden auf 28px vergrößert und durch `touchmove`-Prävention mobil bedienbar gemacht. Alle Größenänderungen werden zuverlässig in LocalStorage, im XML-Export und im Cloud-Sync persistent gespeichert.
- **PWA Service Worker Cache-Optimierung**: Umstellung der Kernressourcen (`script.js`, `style.css`) auf Network-First und Cache-Update auf `lerntoolbox-v26`, sodass neue Releases und Bugfixes sofort im Browser geladen werden, anstatt veraltete Cache-Dateien auszuliefern.

### Version 0.10.4 (2026-10-31)
- **Mindmap-Mehrfachauswahl & einheitliche Formatierung**: Knoten und Verbindungen können nun über `Strg`/`Cmd`-Klick oder das Kontextmenü („Zur Auswahl hinzufügen“) mehrfach ausgewählt werden (optimiert für Touchscreens). Die Auswahl kann gleichzeitig bezüglich Rahmen-/Linienfarbe und Schriftfarbe formatiert werden. Wenn nur Knoten ausgewählt sind, lässt sich auch deren Größe einheitlich anpassen. Auswahl-Aktionsleiste (`#mindmap-selection-bar`) und Formatierungsdialog mit Presets. Unterstützung für synchrones Multi-Drag und Multi-Resize.
- **Mindmap Kopieren & Einfügen**: Knoten können inklusive ihrer Farben, Maße, Schriftformatierung und internen Verbindungen kopiert und eingefügt werden (`Strg+C` / `Strg+V`, Kontextmenü oder Aktionsleiste).
- **Bugfix Knotengrößen beim Speichern**: Behebung des Fehlers, durch den manuell geänderte Kartengrößen (Breite und Höhe) beim Cloud-Speichern oder XML-Export/Import verworfen wurden.
- **Bugfix Verbindungslöschung & Hierarchie**: Wird eine Verbindung gelöscht, wird die interne Hierarchie (`parentId`) bereinigt (`cleanupOrphanedParents()`). Der blaue Einklapp-Badge (`−`) verschwindet ordnungsgemäß und verwaiste Folgeknoten können nicht mehr fälschlicherweise eingeklappt werden.
- **PWA-Cache**: Erhöhung des Cache-Namens im Service Worker auf `lerntoolbox-v24`.

### Version 0.10.3 (2026-10-23)
- **Bugfix Kontextmenüs / Tool-Menüs**: Behebung des Fehlers, dass Menüs in Werkzeugen wie Mindmap und Flashcards zu weit links bzw. nach links geöffnet gerendert wurden. Menüs öffnen sich nun standardmäßig nach rechts und verfügen über eine dynamische Viewport-Begrenzung (`adjustBurgerDropdownPosition`), sodass Einträge auf Desktop und Mobilgeräten niemals abgeschnitten oder durch die Seitenleiste verdeckt werden.
- **PWA-Cache**: Erhöhung des Cache-Namens im Service Worker auf `lerntoolbox-v23`.

### Version 0.10.2 (2026-10-23)
- **Lizenzierung**: Offizielle Umstellung auf die freie [Creative Commons Namensnennung - Nicht-kommerziell 4.0 International Lizenz (CC BY-NC 4.0)](LICENSE) im Projekt, auf GitHub und in den Webseiten-Footern/Disclaimern.
- **Datenschutz & Anonymisierung**: Umfassende Bereinigung und Anonymisierung aller personenbezogenen Daten im Impressum und in der Datenschutzerklärung für die Veröffentlichung als Open-Source-Projekt.
- **Open Source & Deployment**: Bereitstellung des öffentlichen GitHub-Repositories (`mrgoldsmitt/lerntoolbox`), Erstellung des automatisierten Release-Skripts `deploy_release.sh` und Erneuerung des Service-Worker-Caches auf `lerntoolbox-v22`.

### Version 0.10.1 (2026-08-16)
- **Bugfix**: Es wird nur noch nach dem Löschen des Projekts gefragt, wenn das auch wirklich angefordert wird (vermeidet versehentliche Lösch-Dialoge beim Speichern).
- **Bugfix**: Optimierung des mobilen Layouts der Toolbar (kompakte Darstellung mit reinen Icons für Geräte < 768px, Desktop-Layout ab 7 Zoll).

### Version 0.10.0 (2026-08-16)
- **Neu**: Anmeldung mit eigenen Benutzerdaten mit Synchronisation in der Datenbank von Cloudflare hinzugefügt. Die ursprüngliche Methode mit dem Export und Import funktioniert noch immer.
