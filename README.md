# Lerntoolbox

[![License: CC BY-NC 4.0](https://img.shields.io/badge/License-CC%20BY--NC%204.0-lightgrey.svg)](https://creativecommons.org/licenses/by-nc/4.0/)
[![Release](https://img.shields.io/badge/Release-v0.18.0-green.svg)](https://github.com/mrgoldsmitt/lerntoolbox/releases)
[![Platform](https://img.shields.io/badge/Platform-Web%20%7C%20PWA-orange.svg)](https://lerntoolbox.mrgoldsmitt.work)

Die **Lerntoolbox** ist eine webbasierte Lern- und Produktivitätsplattform, die speziell für den Einsatz im Schulunterricht, für Lehrkräfte sowie für Lernende entwickelt wurde. Sie bietet interaktive Werkzeuge zur Strukturierung, Visualisierung und Organisation von Lerninhalten – komplett responsiv, datensparsam und mit voller Offline-Unterstützung (Progressive Web App).

---

## 🛠️ Enthaltene Werkzeuge

- **🧠 Mindmap:** Visuelles Brainstorming und Wissensstrukturierung mit Knoten, Verknüpfungen und XML-Export.
- **📋 Kanban-Board:** Aufgaben- und Projektmanagement mit flexiblen Spalten, Drag-and-Drop sowie direkter KI-Steuerung über das **Model Context Protocol (MCP)**.
- **🃏 Flashcards (Karteikarten):** Interaktives Vokabel- und Begriffslernen mit Selbsteinschätzung und Exportfunktion.
- **⚡ Fastbuzz (Live-Quiz-Tool):** Echtzeit-Quizze und Umfragen mit Spiel-PIN, QR-Code, WebSocket-Synchronisation (Cloudflare Durable Objects), Keycap-Antwortkarten (`A–D` / `✓/✕`), Import/Export (JSON/CSV), Konto-Speicherung (Privat/Öffentlich), öffentlichem Katalog sowie direkter KI-Erstellung über das **Model Context Protocol (MCP)**.
- **📝 Entschuldigungs-Generator:** Automatisierte Erstellung formgerechter Entschuldigungsschreiben mit digitalem Unterschriften-Feld und PDF-Export.
- **📟 Digiboard (Klassenzimmer-Dashboard):** Interaktive Tafel-Widgets (Ampel, Timer, Würfel, Zufallsgenerator, Uhr, Textnotizen, Zeichenfeld).
- **🤖 KI-Prompt-Helfer:** Strukturierter Baukasten für didaktische Text- und Bild-Prompts.
- **🔗 QR-Code Generator:** Schnelles Erstellen und Herunterladen von QR-Codes für Unterrichtsmaterialien.
- **🍅 Pomodoro-Timer:** Stabiler Fokus-Timer mit driftfreier Zeitmessung, wachsender SVG-Tomatenpflanze, Wake-Lock-Unterstützung und optionalem Ton.
- **🎡 Drehrad (Support):** Individuelles Zufalls-Drehrad mit flüssiger Canvas-Physik, Tick- & Gewinnton, Konfetti-Effekt, Ergebnis-Karte, Fokus- & Vollbildmodus, Mischen/Sortieren/Duplikate-Filter, automatischem Entfernen aus der Runde sowie Verlauf & Rundenarchiv. Angemeldete Nutzer können beliebig viele Drehräder in der Cloud speichern, umbenennen, kopieren, bearbeiten und löschen.
- **📋 Zuordnungslisten (Support, E2EE):** Ende-zu-Ende-verschlüsselte Selbsteintragungslisten (orientiert an WebUntis-Toolbox, jedoch ohne WebUntis-Login). Pro Liste wählbar: *Nur angemeldete Lerntoolbox-Benutzer* (isolierter Zugriff nur auf diese eine Liste, optional E-Mail-Hash-Whitelist) oder *Öffentlicher Link*. Mit Mobile-First **rechter Seitenleiste** für Optionen/Teilen/Regeln, QR-Code sowie Client-Side-Export als **PDF-Liste**, **PDF-Aushang (QR)** und **Excel (`.xlsx`)**.
- **✂️ Link-Kürzer (Account-gebunden):** Erstellen und Verwalten kurzer Weiterleitungen unter `mrgoldsmitt.work/<suffix>` (exklusiv für den freigeschalteten Account nach Anmeldung sichtbar).

---

## ✨ Features

- **Offline First (PWA):** Kann als Progressive Web App (PWA) auf Mobilgeräten, Tablets und Desktop-Browsern installiert werden und funktioniert auch komplett ohne Internetverbindung.
- **Ende-zu-Ende-Verschlüsselung (E2EE):** Zero-Knowledge-Verschlüsselung via Web Crypto API (`AES-256-GCM`, `PBKDF2-SHA256` mit 210.000 Iterationen) für alle Cloud-Projekte, privaten Fastbuzz-Quizzes und Zuordnungslisten (inkl. Recovery-Code und `#k=`-Fragment-Schlüsseln für geteilte Listen).
- **Mobile-First Floating Action Buttons (FAB):** Kontextsensitive `+`-Buttons unten rechts (inkl. Speed-Dial-Menüs) für alle unterstützten Tools.
- **Optionale Cloud-Synchronisation:** Nahtlose Synchronisation von Projekten über Cloudflare Pages Functions und Cloudflare D1 (Serverless SQLite).
- **Datenschutz & Datensparsamkeit:** Die Nutzung ist standardmäßig lokal und anonym möglich. Keine Werbetracker, keine Analyse-Cookies. Cloud-Nutzung ist rein optional.
- **Modernes Design:** Übersichtliche Oberfläche mit 7 Themes (Hell, Dunkel, Graustufen, Dunkelgrau, **WebUntis-Stil** mit kollabierbarer Desktop-Icon-Leiste sowie **MrGoldsmitt Hell** & **MrGoldsmitt Dunkel** im Stil der Landingpage) inklusive einheitlichem mobilem/tablet Edge-Swipe-Drawer in allen Themes und responsivem Layout für Smartphone, Tablet und Großbildschirm.

---

## 🏗️ Architektur & Tech-Stack

- **Frontend:** Vanilla JavaScript, modernes CSS (`style.css`), HTML5 Single-Page Application (SPA).
- **Backend (API):** Cloudflare Pages Functions (`/functions/api/`).
- **Datenbank:** Cloudflare D1 (Serverless SQLite, `schema.sql`).
- **Service Worker:** Offline-Caching via Cache-Storage-API (`sw.js`).
- **Hosting:** Cloudflare Pages (`https://lerntoolbox.mrgoldsmitt.work`).

Weitere Details zur Architektur findest du in [`lerntoolbox_tech_overview.md`](lerntoolbox_tech_overview.md).

---

## 🚀 Lokale Entwicklung

### Voraussetzungen
- Node.js (v18+)
- npm oder npx

### Starten der lokalen Umgebung

1. Abhängigkeiten installieren:
   ```bash
   npm install
   ```

2. Lokalen Server mit Cloudflare Pages & D1 Emulation starten:
   ```bash
   npm run dev
   # oder
   npx wrangler pages dev .
   ```

3. Browser öffnen unter: `http://localhost:8788`

---

## 📦 Deployment & Release

Zum automatisierten Deployment auf Cloudflare Pages steht das Skript [`deploy_release.sh`](deploy_release.sh) bereit:

```bash
# Nur Frontend & Functions deployen:
./deploy_release.sh

# Deployment inklusive Ausführung der D1-Datenbankmigrationen:
./deploy_release.sh --migrate-db
```

Alternativ über npm:
```bash
npm run deploy
npm run db:migrate
```

---

## 📄 Lizenz

Dieses Projekt steht unter der [Creative Commons Namensnennung - Nicht-kommerziell 4.0 International Lizenz (CC BY-NC 4.0)](LICENSE).
- **Namensnennung:** Der Urheber (`mrgoldsmitt`) muss stets genannt werden.
- **Nicht-kommerziell:** Das Projekt bzw. das Material darf nicht zu kommerziellen Zwecken verwendet werden.
