// js/zuordnungen_tool.js — E2EE Zuordnungslisten (Kategorie: Support)
// Enthält Owner-Verwaltung, rechte Seitenleiste, isolierte Teilnahme-Ansicht (/zuordnung/<token>#k=<key>)
// sowie Client-Side-Exporte als PDF-Liste, PDF-Aushang (QR-Code) und Excel (.xlsx via JSZip).
(function (root) {
    'use strict';

    const GUEST_TOKEN_KEY = 'ltb_asg_guest_token';
    const GUEST_NAME_KEY = 'ltb_asg_guest_name';

    const state = {
        initialized: false,
        isLoggedIn: false,
        currentUser: null,
        lists: [],            // decrypted summary items for overview
        activeList: null,     // full decrypted list object in detail view
        view: 'overview',     // 'overview' | 'detail'
        detailMode: 'edit',   // 'overview' | 'edit'
        activeTab: 'items',   // 'items' | 'participants'
        filterStatus: 'all',  // 'all' | 'active' | 'locked'
        searchQuery: '',
        drawerOpen: false,
        isShareMode: false,
        shareToken: null,
        shareKeyB64u: null,
        shareCryptoKey: null,
        shareData: null,
        shareError: '',
        shareActionError: '',
        shareBusyItemId: null,
        guestName: ''
    };

    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function escapeXml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&apos;');
    }

    function makeId(prefix) {
        return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    }

    function formatDateDe(raw) {
        if (!raw) return '';
        const s = String(raw).slice(0, 10);
        const parts = s.split('-');
        if (parts.length !== 3) return s;
        return `${parts[2]}.${parts[1]}.${parts[0]}`;
    }

    function formatPublicName(displayName, visibility) {
        if (visibility === 'count_only') return '';
        const name = String(displayName || '').trim();
        if (!name) return 'Teilnehmer/in';
        if (visibility === 'full_name') return name;
        // first_name -> Vorname + Initial des Nachnamens (DSGVO-Standard wie WebUntis)
        const parts = name.split(/\s+/).filter(Boolean);
        if (parts.length <= 1) return parts[0];
        return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
    }

    function buildShareUrl(shareToken, keyB64u) {
        const origin = (typeof window !== 'undefined' && window.location && window.location.origin)
            ? window.location.origin
            : 'https://lerntoolbox.mrgoldsmitt.work';
        return `${origin}/zuordnung/${encodeURIComponent(shareToken)}#k=${encodeURIComponent(keyB64u)}`;
    }

    function getOrCreateGuestToken() {
        try {
            let tok = localStorage.getItem(GUEST_TOKEN_KEY);
            if (!tok || tok.length < 16) {
                const bytes = new Uint8Array(24);
                crypto.getRandomValues(bytes);
                tok = root.LTBCrypto.bytesToBase64Url(bytes);
                localStorage.setItem(GUEST_TOKEN_KEY, tok);
            }
            return tok;
        } catch (_) {
            if (!state._memGuestToken) {
                const bytes = new Uint8Array(24);
                crypto.getRandomValues(bytes);
                state._memGuestToken = root.LTBCrypto.bytesToBase64Url(bytes);
            }
            return state._memGuestToken;
        }
    }

    function getStoredGuestName() {
        try {
            return localStorage.getItem(GUEST_NAME_KEY) || '';
        } catch (_) {
            return state.guestName || '';
        }
    }

    function setStoredGuestName(name) {
        state.guestName = String(name || '').trim();
        try {
            localStorage.setItem(GUEST_NAME_KEY, state.guestName);
        } catch (_) {}
    }

    function parseShareFromLocation() {
        if (typeof window === 'undefined') return null;
        const path = window.location.pathname || '';
        const search = new URLSearchParams(window.location.search || '');
        let token = null;

        const pathMatch = path.match(/\/zuordnung\/([a-zA-Z0-9_-]+)/i);
        if (pathMatch) token = pathMatch[1];
        if (!token) {
            const qTok = search.get('zuordnung');
            if (qTok && /^[a-zA-Z0-9_-]+$/.test(qTok)) token = qTok;
        }
        if (!token) return null;

        const hashRaw = String(window.location.hash || '').replace(/^#/, '');
        const hashParams = new URLSearchParams(hashRaw);
        const keyB64u = hashParams.get('k') || '';
        return { token, keyB64u };
    }

    async function apiFetch(url, options = {}) {
        const headers = {
            'Content-Type': 'application/json',
            ...(options.headers || {})
        };
        const res = await fetch(url, { ...options, headers });
        const data = await res.json().catch(() => ({}));
        return { ok: res.ok, status: res.status, data };
    }

    function showBanner(type, message) {
        const el = document.getElementById('asg-status-banner');
        if (!el) return;
        if (!message) {
            el.style.display = 'none';
            el.textContent = '';
            return;
        }
        el.className = `asg-alert asg-alert-${type === 'error' ? 'error' : (type === 'success' ? 'success' : 'info')}`;
        el.textContent = message;
        el.style.display = 'block';
        if (type === 'success') {
            clearTimeout(showBanner._t);
            showBanner._t = setTimeout(() => { el.style.display = 'none'; }, 3500);
        }
    }

    // -------------------------------------------------------------------------
    // Excel (.xlsx) OOXML Generator (pure function, testable in Node.js)
    // -------------------------------------------------------------------------
    function colLetter(colIdxZeroBased) {
        let n = colIdxZeroBased + 1;
        let out = '';
        while (n > 0) {
            const rem = (n - 1) % 26;
            out = String.fromCharCode(65 + rem) + out;
            n = Math.floor((n - 1) / 26);
        }
        return out;
    }

    function buildWorksheetXml(title, subtitle, headers, rows, colWidths = []) {
        const allRows = [];
        // Row 1: Title
        allRows.push(`<row r="1" ht="24" customHeight="1"><c r="A1" t="inlineStr" s="1"><is><t>${escapeXml(title)}</t></is></c></row>`);
        // Row 2: Subtitle
        allRows.push(`<row r="2" ht="18" customHeight="1"><c r="A2" t="inlineStr" s="2"><is><t>${escapeXml(subtitle)}</t></is></c></row>`);
        // Row 3: Blank spacer
        allRows.push('<row r="3"/>');

        // Row 4: Headers
        const headerCells = headers.map((h, ci) =>
            `<c r="${colLetter(ci)}4" t="inlineStr" s="3"><is><t>${escapeXml(h)}</t></is></c>`
        ).join('');
        allRows.push(`<row r="4" ht="20" customHeight="1">${headerCells}</row>`);

        // Data rows
        rows.forEach((row, ri) => {
            const rNum = ri + 5;
            const cells = row.map((val, ci) => {
                const ref = `${colLetter(ci)}${rNum}`;
                if (typeof val === 'number' && Number.isFinite(val)) {
                    return `<c r="${ref}" s="4"><v>${val}</v></c>`;
                }
                return `<c r="${ref}" t="inlineStr" s="4"><is><t xml:space="preserve">${escapeXml(val == null ? '' : String(val))}</t></is></c>`;
            }).join('');
            allRows.push(`<row r="${rNum}">${cells}</row>`);
        });

        const colsXml = headers.map((_, ci) => {
            const w = colWidths[ci] || 18;
            return `<col min="${ci + 1}" max="${ci + 1}" width="${w}" customWidth="1"/>`;
        }).join('');

        const lastCol = colLetter(Math.max(0, headers.length - 1));
        const mergeXml = headers.length > 1
            ? `<mergeCells count="2"><mergeCell ref="A1:${lastCol}1"/><mergeCell ref="A2:${lastCol}2"/></mergeCells>`
            : '';

        return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
            `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
            `<cols>${colsXml}</cols>` +
            `<sheetData>${allRows.join('')}</sheetData>` +
            mergeXml +
            `</worksheet>`;
    }

    function buildAssignmentXlsxFiles(listData) {
        const title = String(listData?.title || 'Zuordnungsliste');
        const accessLabel = listData?.access_mode === 'public' ? 'Öffentlicher Link' : 'Nur angemeldete Benutzer';
        const dueLabel = listData?.due_date ? formatDateDe(listData.due_date) : 'Keine Frist';
        const subtitle = `Lerntoolbox (E2EE) • Zugriff: ${accessLabel} • Frist: ${dueLabel} • Stand: ${new Date().toLocaleString('de-DE')}`;

        const items = Array.isArray(listData?.items) ? listData.items : [];
        const entries = Array.isArray(listData?.entries) ? listData.entries : [];
        const participants = Array.isArray(listData?.participants) ? listData.participants : [];

        const entryRows = items.map((item, idx) => {
            const assigned = entries.filter(e => e.item_id === item.id);
            const names = assigned.map(e => e.display_name || 'Unbekannt').join(', ');
            const max = Number(item.max_assignees) || 0;
            const status = max > 0 ? (assigned.length >= max ? 'Voll' : `${max - assigned.length} frei`) : 'Offen';
            return [
                idx + 1,
                item.title || '',
                item.description || '',
                assigned.length,
                max > 0 ? max : 'unbegrenzt',
                status,
                names
            ];
        });

        const partMap = new Map();
        participants.forEach(p => {
            const name = String(p.name || p.display_name || '').trim();
            if (!name) return;
            partMap.set(name.toLowerCase(), { name, items: [] });
        });
        entries.forEach(e => {
            const name = String(e.display_name || '').trim();
            if (!name) return;
            const key = name.toLowerCase();
            if (!partMap.has(key)) partMap.set(key, { name, items: [] });
            const it = items.find(i => i.id === e.item_id);
            if (it) partMap.get(key).items.push(it.title);
        });

        const partRows = Array.from(partMap.values())
            .sort((a, b) => a.name.localeCompare(b.name, 'de'))
            .map((p, idx) => [
                idx + 1,
                p.name,
                p.items.length,
                p.items.join(', '),
                p.items.length > 0 ? 'Zugeordnet' : 'Noch offen'
            ]);

        const sheet1 = buildWorksheetXml(
            title,
            subtitle,
            ['Nr.', 'Eintrag', 'Beschreibung', 'Belegt', 'Max.', 'Status', 'Zugeordnete Personen'],
            entryRows,
            [6, 30, 32, 10, 12, 14, 42]
        );
        const sheet2 = buildWorksheetXml(
            `${title} – Teilnehmer`,
            subtitle,
            ['Nr.', 'Name', 'Anzahl', 'Zugeordnete Einträge', 'Status'],
            partRows,
            [6, 28, 10, 44, 16]
        );

        const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="4">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="15"/><color rgb="FF00255E"/><name val="Calibri"/></font>
    <font><i/><sz val="9"/><color rgb="FF64748B"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF00255E"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="5">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>
  </cellXfs>
</styleSheet>`;

        const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

        const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

        const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Zuordnungen" sheetId="1" r:id="rId1"/>
    <sheet name="Teilnehmer" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>`;

        const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

        return {
            '[Content_Types].xml': contentTypesXml,
            '_rels/.rels': relsXml,
            'xl/workbook.xml': workbookXml,
            'xl/_rels/workbook.xml.rels': workbookRelsXml,
            'xl/styles.xml': stylesXml,
            'xl/worksheets/sheet1.xml': sheet1,
            'xl/worksheets/sheet2.xml': sheet2
        };
    }

    function safeFilename(title, ext) {
        const clean = String(title || 'zuordnungsliste')
            .toLowerCase()
            .replace(/[^a-z0-9äöüß_-]+/gi, '_')
            .replace(/^_+|_+$/g, '')
            .slice(0, 60) || 'zuordnungsliste';
        return `${clean}.${ext}`;
    }

    async function exportListExcel() {
        const list = state.activeList;
        if (!list) return;
        if (typeof window.JSZip === 'undefined') {
            alert('Excel-Exportbibliothek (JSZip) ist derzeit nicht geladen.');
            return;
        }
        try {
            const files = buildAssignmentXlsxFiles(list);
            const zip = new window.JSZip();
            Object.entries(files).forEach(([path, content]) => {
                zip.file(path, content);
            });
            const blob = await zip.generateAsync({
                type: 'blob',
                mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = safeFilename(list.title, 'xlsx');
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1500);
            showBanner('success', 'Excel-Datei (.xlsx) wurde heruntergeladen.');
        } catch (err) {
            showBanner('error', 'Excel-Export fehlgeschlagen: ' + err.message);
        }
    }

    function generateQrDataUrl(text, size = 320) {
        return new Promise((resolve) => {
            if (typeof window.QRCode === 'undefined') {
                resolve(null);
                return;
            }
            const tmp = document.createElement('div');
            tmp.style.position = 'fixed';
            tmp.style.left = '-9999px';
            document.body.appendChild(tmp);
            try {
                new window.QRCode(tmp, {
                    text,
                    width: size,
                    height: size,
                    colorDark: '#00255e',
                    colorLight: '#ffffff',
                    correctLevel: window.QRCode.CorrectLevel.M
                });
                setTimeout(() => {
                    const canvas = tmp.querySelector('canvas');
                    const img = tmp.querySelector('img');
                    let dataUrl = null;
                    if (canvas && canvas.toDataURL) {
                        dataUrl = canvas.toDataURL('image/png');
                    } else if (img && img.src) {
                        dataUrl = img.src;
                    }
                    tmp.remove();
                    resolve(dataUrl);
                }, 80);
            } catch (_) {
                tmp.remove();
                resolve(null);
            }
        });
    }

    function exportListPdf() {
        const list = state.activeList;
        if (!list) return;
        if (!window.jspdf || !window.jspdf.jsPDF) {
            alert('PDF-Exportbibliothek (jsPDF) ist derzeit nicht geladen.');
            return;
        }
        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
        const pageW = 210;
        const margin = 16;
        const contentW = pageW - margin * 2;
        let y = 18;

        // Header
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10);
        doc.setTextColor(0, 134, 203);
        doc.text('LERNTOOLBOX  ·  ZUORDNUNGSLISTE (ENDE-ZU-ENDE-VERSCHLÜSSELT)', margin, y);
        y += 7;

        doc.setFontSize(18);
        doc.setTextColor(15, 23, 42);
        const titleLines = doc.splitTextToSize(list.title || 'Zuordnungsliste', contentW);
        doc.text(titleLines, margin, y);
        y += titleLines.length * 7 + 2;

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9.5);
        doc.setTextColor(100, 116, 139);
        const accessText = list.access_mode === 'public' ? 'Öffentlicher Link' : 'Nur angemeldete Lerntoolbox-Benutzer';
        const dueText = list.due_date ? formatDateDe(list.due_date) : 'Keine Frist';
        doc.text(`Zugriff: ${accessText}  |  Frist: ${dueText}  |  Stand: ${new Date().toLocaleString('de-DE')}`, margin, y);
        y += 5;

        if (list.notes) {
            doc.setTextColor(51, 65, 85);
            const noteLines = doc.splitTextToSize(list.notes, contentW);
            doc.text(noteLines, margin, y);
            y += noteLines.length * 4.5 + 3;
        }

        doc.setDrawColor(0, 134, 203);
        doc.setLineWidth(0.5);
        doc.line(margin, y, pageW - margin, y);
        y += 7;

        // Table Header
        const colItemW = 62;
        const colCountW = 24;
        const colNamesW = contentW - colItemW - colCountW;

        const drawTableHeader = () => {
            doc.setFillColor(0, 37, 94);
            doc.rect(margin, y, contentW, 8, 'F');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9.5);
            doc.setTextColor(255, 255, 255);
            doc.text('Eintrag', margin + 2.5, y + 5.5);
            doc.text('Belegung', margin + colItemW + 2.5, y + 5.5);
            doc.text('Zugeordnete Personen', margin + colItemW + colCountW + 2.5, y + 5.5);
            y += 8;
        };

        drawTableHeader();

        const items = list.items || [];
        const entries = list.entries || [];

        items.forEach((item, idx) => {
            const assigned = entries.filter(e => e.item_id === item.id);
            const max = Number(item.max_assignees) || 0;
            const countLabel = max > 0 ? `${assigned.length} / ${max}` : `${assigned.length} / ∞`;
            const namesText = assigned.length > 0
                ? assigned.map(e => e.display_name || 'Unbekannt').join(', ')
                : '–';

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9.5);
            const itemTitleLines = doc.splitTextToSize(item.title || '', colItemW - 5);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8.2);
            const itemDescLines = item.description ? doc.splitTextToSize(item.description, colItemW - 5) : [];
            doc.setFontSize(9);
            const namesLines = doc.splitTextToSize(namesText, colNamesW - 5);

            const leftH = itemTitleLines.length * 4.5 + (itemDescLines.length ? itemDescLines.length * 3.8 + 1 : 0);
            const rightH = namesLines.length * 4.5;
            const rowH = Math.max(10, Math.max(leftH, rightH) + 5);

            if (y + rowH > 276) {
                doc.addPage();
                y = 18;
                drawTableHeader();
            }

            if (idx % 2 === 1) {
                doc.setFillColor(248, 250, 252);
                doc.rect(margin, y, contentW, rowH, 'F');
            }
            doc.setDrawColor(226, 232, 240);
            doc.setLineWidth(0.2);
            doc.rect(margin, y, contentW, rowH);

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9.5);
            doc.setTextColor(15, 23, 42);
            doc.text(itemTitleLines, margin + 2.5, y + 5.2);

            if (itemDescLines.length) {
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(8.2);
                doc.setTextColor(100, 116, 139);
                doc.text(itemDescLines, margin + 2.5, y + 5.2 + itemTitleLines.length * 4.4);
            }

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9);
            doc.setTextColor(max > 0 && assigned.length >= max ? 185 : 0, max > 0 && assigned.length >= max ? 28 : 37, max > 0 && assigned.length >= max ? 28 : 94);
            doc.text(countLabel, margin + colItemW + 2.5, y + 5.2);

            doc.setFont('helvetica', 'normal');
            doc.setFontSize(9);
            doc.setTextColor(30, 41, 59);
            doc.text(namesLines, margin + colItemW + colCountW + 2.5, y + 5.2);

            y += rowH;
        });

        // Footer page numbers
        const totalPages = doc.getNumberOfPages();
        for (let p = 1; p <= totalPages; p++) {
            doc.setPage(p);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8);
            doc.setTextColor(148, 163, 184);
            doc.text(`Erstellt mit Lerntoolbox · Seite ${p} von ${totalPages}`, margin, 288);
        }

        doc.save(safeFilename(list.title, 'pdf'));
        showBanner('success', 'PDF-Liste wurde heruntergeladen.');
    }

    async function exportFlyerPdf() {
        const list = state.activeList;
        if (!list) return;
        if (!window.jspdf || !window.jspdf.jsPDF) {
            alert('PDF-Exportbibliothek (jsPDF) ist derzeit nicht geladen.');
            return;
        }
        const shareUrl = buildShareUrl(list.share_token, list.keyB64u);
        const qrDataUrl = await generateQrDataUrl(shareUrl, 420);

        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
        const pageW = 210;
        const margin = 20;
        const contentW = pageW - margin * 2;
        let y = 20;

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10);
        doc.setTextColor(0, 134, 203);
        doc.text('LERNTOOLBOX  ·  ZUORDNUNGSLISTE  ·  SELBSTEINTRAGUNG', pageW / 2, y, { align: 'center' });
        y += 4;
        doc.setDrawColor(211, 84, 0);
        doc.setLineWidth(0.8);
        doc.line(margin, y, pageW - margin, y);
        y += 14;

        doc.setFontSize(22);
        doc.setTextColor(0, 37, 94);
        const titleLines = doc.splitTextToSize(list.title || 'Zuordnungsliste', contentW);
        doc.text(titleLines, pageW / 2, y, { align: 'center' });
        y += titleLines.length * 9 + 4;

        if (list.notes) {
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(11);
            doc.setTextColor(71, 85, 105);
            const noteLines = doc.splitTextToSize(list.notes.slice(0, 400), contentW - 10);
            doc.text(noteLines, pageW / 2, y, { align: 'center' });
            y += noteLines.length * 5.5 + 8;
        }

        // KPI Boxes
        const boxW = (contentW - 10) / 3;
        const kpis = [
            ['EINTRÄGE', String((list.items || []).length)],
            ['ZUGRIFF', list.access_mode === 'public' ? 'Öffentlicher Link' : 'Anmeldung nötig'],
            ['FRIST', list.due_date ? formatDateDe(list.due_date) : 'Offen']
        ];
        kpis.forEach(([lbl, val], i) => {
            const x = margin + i * (boxW + 5);
            doc.setFillColor(240, 249, 255);
            doc.setDrawColor(186, 230, 253);
            doc.roundedRect(x, y, boxW, 18, 2, 2, 'FD');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(7.5);
            doc.setTextColor(100, 116, 139);
            doc.text(lbl, x + boxW / 2, y + 6.5, { align: 'center' });
            doc.setFontSize(10.5);
            doc.setTextColor(0, 37, 94);
            doc.text(val, x + boxW / 2, y + 13.5, { align: 'center' });
        });
        y += 28;

        // Access note
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(11);
        doc.setTextColor(0, 37, 94);
        const hintTitle = list.access_mode === 'public'
            ? 'Öffentliche Teilnahme – einfach scannen & eintragen'
            : 'Mit Lerntoolbox-Konto anmelden & eintragen';
        doc.text(hintTitle, pageW / 2, y, { align: 'center' });
        y += 6;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9.5);
        doc.setTextColor(71, 85, 105);
        const hintBody = list.access_mode === 'public'
            ? 'QR-Code scannen, Namen eingeben und direkt einem freien Eintrag zuordnen. Ende-zu-Ende-verschlüsselt.'
            : 'QR-Code scannen, mit dem eigenen Lerntoolbox-Konto anmelden und direkt zuordnen (Zugriff nur auf diese eine Liste).';
        const hintLines = doc.splitTextToSize(hintBody, contentW - 16);
        doc.text(hintLines, pageW / 2, y, { align: 'center' });
        y += hintLines.length * 5 + 10;

        if (qrDataUrl) {
            const qrSize = 86;
            const qrX = (pageW - qrSize) / 2;
            doc.setDrawColor(203, 213, 225);
            doc.setFillColor(255, 255, 255);
            doc.roundedRect(qrX - 5, y - 5, qrSize + 10, qrSize + 10, 3, 3, 'FD');
            doc.addImage(qrDataUrl, 'PNG', qrX, y, qrSize, qrSize);
            y += qrSize + 16;
        }

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10);
        doc.setTextColor(0, 37, 94);
        doc.text('Direktlink:', pageW / 2, y, { align: 'center' });
        y += 5;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.2);
        doc.setTextColor(0, 134, 203);
        const urlLines = doc.splitTextToSize(shareUrl, contentW);
        doc.text(urlLines, pageW / 2, y, { align: 'center' });

        doc.setFontSize(8);
        doc.setTextColor(148, 163, 184);
        doc.text('Ende-zu-Ende-verschlüsselter Aushang · Der Entschlüsselungsschlüssel bleibt nur im Link-Fragment (#k=…).', pageW / 2, 282, { align: 'center' });

        doc.save(safeFilename(`${list.title}_aushang`, 'pdf'));
        showBanner('success', 'PDF-Aushang mit QR-Code wurde heruntergeladen.');
    }

    // -------------------------------------------------------------------------
    // Owner Workspace: Loading & Crypto (no vault lock required)
    // -------------------------------------------------------------------------
    async function resolveOwnerRawKey(ownerWrappedKey) {
        if (!ownerWrappedKey || typeof ownerWrappedKey !== 'string') {
            throw new Error('Kein Listen-Schlüssel vorhanden.');
        }
        if (ownerWrappedKey.startsWith('raw:')) {
            return root.LTBCrypto.base64UrlToBytes(ownerWrappedKey.slice(4));
        }
        if (ownerWrappedKey.startsWith('v1:') && root.LTBCrypto && root.LTBCrypto.isUnlocked()) {
            return root.LTBCrypto.unwrapListKey(ownerWrappedKey);
        }
        throw new Error('Ältere Tresor-verschlüsselte Liste. Bitte entsperre deinen Tresor.');
    }

    async function loadLists() {
        if (!state.isLoggedIn) {
            state.lists = [];
            render();
            return;
        }

        const { ok, data } = await apiFetch('/api/assignments');
        if (!ok) {
            showBanner('error', data.error || 'Zuordnungslisten konnten nicht geladen werden.');
            return;
        }

        const decrypted = [];
        for (const row of (data.lists || [])) {
            try {
                const rawListKey = await resolveOwnerRawKey(row.owner_wrapped_key);
                const listCryptoKey = await root.LTBCrypto.importRawKey(rawListKey, false);
                const keyB64u = root.LTBCrypto.bytesToBase64Url(rawListKey);
                rawListKey.fill(0);
                const payload = await root.LTBCrypto.decryptJson(listCryptoKey, row.encrypted_payload);
                decrypted.push({
                    ...row,
                    keyB64u,
                    listCryptoKey,
                    title: payload?.title || 'Unbenannte Liste',
                    notes: payload?.notes || '',
                    items: Array.isArray(payload?.items) ? payload.items : [],
                    participants: Array.isArray(payload?.participants) ? payload.participants : [],
                    allowed_emails_plain: Array.isArray(payload?.allowed_emails) ? payload.allowed_emails : []
                });
            } catch (err) {
                console.warn('Could not decrypt assignment list', row.id, err);
                decrypted.push({
                    ...row,
                    title: '🔒 Nicht entschlüsselbar',
                    notes: '',
                    items: [],
                    participants: [],
                    decryptError: true
                });
            }
        }
        state.lists = decrypted;
        render();
    }

    async function openList(listId) {
        if (!state.isLoggedIn) {
            if (typeof openLoginModal === 'function') openLoginModal();
            return;
        }
        const { ok, data } = await apiFetch(`/api/assignments/${encodeURIComponent(listId)}`);
        if (!ok || !data.list) {
            showBanner('error', data.error || 'Liste konnte nicht geladen werden.');
            return;
        }
        const row = data.list;
        try {
            const rawListKey = await resolveOwnerRawKey(row.owner_wrapped_key);
            const listCryptoKey = await root.LTBCrypto.importRawKey(rawListKey, false);
            const keyB64u = root.LTBCrypto.bytesToBase64Url(rawListKey);
            rawListKey.fill(0);
            const payload = await root.LTBCrypto.decryptJson(listCryptoKey, row.encrypted_payload);
            const entries = [];
            for (const er of (row.entries || [])) {
                try {
                    const decEntry = await root.LTBCrypto.decryptJson(listCryptoKey, er.encrypted_entry);
                    entries.push({
                        id: er.id,
                        item_id: er.item_id,
                        actor_key: er.actor_key,
                        created_at: er.created_at,
                        display_name: decEntry?.display_name || 'Unbekannt',
                        assigned_by: decEntry?.assigned_by || 'participant',
                        assigned_at: decEntry?.assigned_at || er.created_at
                    });
                } catch (_) {
                    entries.push({
                        id: er.id,
                        item_id: er.item_id,
                        created_at: er.created_at,
                        display_name: '🔒 Unlesbar'
                    });
                }
            }
            state.activeList = {
                ...row,
                keyB64u,
                listCryptoKey,
                title: payload?.title || 'Unbenannte Liste',
                notes: payload?.notes || '',
                items: Array.isArray(payload?.items) ? payload.items : [],
                participants: Array.isArray(payload?.participants) ? payload.participants : [],
                allowed_emails_plain: Array.isArray(payload?.allowed_emails) ? payload.allowed_emails : [],
                entries
            };
            state.view = 'detail';
            state.drawerOpen = false;
            render();
        } catch (err) {
            showBanner('error', 'Liste konnte nicht geladen werden: ' + (err.message || 'Unbekannter Fehler'));
        }
    }

    function backToOverview() {
        state.view = 'overview';
        state.activeList = null;
        state.drawerOpen = false;
        loadLists();
    }

    function buildPayloadFromActive(list) {
        return {
            v: 1,
            title: list.title,
            notes: list.notes || '',
            items: (list.items || []).map(it => ({
                id: it.id,
                title: it.title,
                description: it.description || '',
                max_assignees: Math.max(0, parseInt(it.max_assignees, 10) || 0)
            })),
            participants: (list.participants || []).map(p => ({
                id: p.id,
                name: p.name
            })),
            allowed_emails: Array.isArray(list.allowed_emails_plain) ? list.allowed_emails_plain : []
        };
    }

    function buildLimitsFromItems(items) {
        const limits = {};
        (items || []).forEach(it => {
            limits[it.id] = Math.max(0, parseInt(it.max_assignees, 10) || 0);
        });
        return limits;
    }

    async function persistActiveList(overrides = {}) {
        const list = state.activeList;
        if (!list) return false;

        const nextEmails = overrides.allowed_emails_plain !== undefined
            ? overrides.allowed_emails_plain
            : (list.allowed_emails_plain || []);
        const emailHashes = [];
        for (const em of nextEmails) {
            const clean = String(em || '').trim().toLowerCase();
            if (clean) emailHashes.push(await root.LTBCrypto.sha256Hex(clean));
        }

        const merged = {
            ...list,
            ...overrides,
            allowed_emails_plain: nextEmails
        };
        const payloadObj = buildPayloadFromActive(merged);
        const encPayload = await root.LTBCrypto.encryptJson(list.listCryptoKey, payloadObj);
        const itemLimits = buildLimitsFromItems(merged.items);

        const body = {
            encrypted_payload: JSON.stringify(encPayload),
            item_limits: itemLimits,
            access_mode: merged.access_mode,
            public_visibility: merged.public_visibility,
            max_per_person: Math.max(0, parseInt(merged.max_per_person, 10) || 0),
            allow_self_unassign: Boolean(merged.allow_self_unassign),
            locked: Boolean(merged.locked),
            due_date: merged.due_date || null,
            is_active: merged.is_active !== false,
            restrict_to_emails: Boolean(merged.restrict_to_emails),
            allowed_email_hashes: emailHashes
        };
        if (overrides.regenerate_token) {
            body.regenerate_token = true;
        }

        const { ok, data } = await apiFetch(`/api/assignments/${encodeURIComponent(list.id)}`, {
            method: 'PUT',
            body: JSON.stringify(body)
        });
        if (!ok) {
            showBanner('error', data.error || 'Änderungen konnten nicht gespeichert werden.');
            return false;
        }

        state.activeList = {
            ...merged,
            share_token: data.list?.share_token || merged.share_token,
            updated_at: data.list?.updated_at || new Date().toISOString()
        };
        render();
        return true;
    }

    // -------------------------------------------------------------------------
    // Owner Actions (Create, Delete, Items, Assignees, Participants, Drawer)
    // -------------------------------------------------------------------------
    function openCreateModal() {
        if (!state.isLoggedIn) {
            if (typeof openLoginModal === 'function') openLoginModal();
            return;
        }
        const dlg = document.getElementById('asg-create-dialog');
        if (!dlg) return;
        document.getElementById('asg-create-title').value = '';
        document.getElementById('asg-create-notes').value = '';
        document.getElementById('asg-create-access').value = 'authenticated';
        document.getElementById('asg-create-due').value = '';
        document.getElementById('asg-create-items').value = '';
        if (typeof dlg.showModal === 'function') dlg.showModal();
        else dlg.setAttribute('open', '');
    }

    async function submitCreateList(event) {
        if (event) event.preventDefault();
        const title = document.getElementById('asg-create-title')?.value?.trim() || '';
        if (!title) return;
        const notes = document.getElementById('asg-create-notes')?.value?.trim() || '';
        const accessMode = document.getElementById('asg-create-access')?.value === 'public' ? 'public' : 'authenticated';
        const dueDate = document.getElementById('asg-create-due')?.value || null;
        const rawLines = (document.getElementById('asg-create-items')?.value || '').split('\n');
        const items = rawLines
            .map(l => l.trim())
            .filter(Boolean)
            .map(line => ({
                id: makeId('item'),
                title: line.slice(0, 140),
                description: '',
                max_assignees: 1
            }));

        const listKeyObj = await root.LTBCrypto.generateAesKey(true);
        const rawListKey = await root.LTBCrypto.exportRawKey(listKeyObj);
        const ownerWrappedKey = 'raw:' + root.LTBCrypto.bytesToBase64Url(rawListKey);
        rawListKey.fill(0);

        const payloadObj = {
            v: 1,
            title,
            notes,
            items,
            participants: [],
            allowed_emails: []
        };
        const encPayload = await root.LTBCrypto.encryptJson(listKeyObj, payloadObj);

        const { ok, data } = await apiFetch('/api/assignments', {
            method: 'POST',
            body: JSON.stringify({
                owner_wrapped_key: ownerWrappedKey,
                encrypted_payload: JSON.stringify(encPayload),
                item_limits: buildLimitsFromItems(items),
                access_mode: accessMode,
                public_visibility: 'first_name',
                max_per_person: 0,
                allow_self_unassign: true,
                locked: false,
                due_date: dueDate || null,
                is_active: true,
                restrict_to_emails: false,
                allowed_email_hashes: []
            })
        });

        const dlg = document.getElementById('asg-create-dialog');
        if (dlg && typeof dlg.close === 'function') dlg.close();

        if (!ok || !data.list) {
            showBanner('error', data.error || 'Liste konnte nicht erstellt werden.');
            return;
        }
        showBanner('success', 'Zuordnungsliste Ende-zu-Ende-verschlüsselt erstellt.');
        await openList(data.list.id);
    }

    async function deleteList(listId) {
        const target = state.lists.find(l => l.id === listId) || state.activeList;
        const name = target?.title || 'diese Zuordnungsliste';
        if (!confirm(`Möchtest du „${name}“ inklusive aller Zuordnungen unwiderruflich löschen?`)) {
            return;
        }
        const { ok, data } = await apiFetch(`/api/assignments/${encodeURIComponent(listId)}`, {
            method: 'DELETE'
        });
        if (!ok) {
            showBanner('error', data.error || 'Löschen fehlgeschlagen.');
            return;
        }
        if (state.activeList && state.activeList.id === listId) {
            state.activeList = null;
            state.view = 'overview';
        }
        showBanner('success', 'Zuordnungsliste gelöscht.');
        await loadLists();
    }

    function openAddItemModal() {
        if (!state.activeList) return;
        const dlg = document.getElementById('asg-add-item-dialog');
        if (!dlg) return;
        document.getElementById('asg-item-dlg-title').value = '';
        document.getElementById('asg-item-dlg-desc').value = '';
        document.getElementById('asg-item-dlg-max').value = '1';
        if (typeof dlg.showModal === 'function') dlg.showModal();
        else dlg.setAttribute('open', '');
    }

    async function submitAddItemModal(event) {
        if (event) event.preventDefault();
        const title = document.getElementById('asg-item-dlg-title')?.value?.trim() || '';
        if (!title || !state.activeList) return;
        const description = document.getElementById('asg-item-dlg-desc')?.value?.trim() || '';
        const maxAssignees = Math.max(0, parseInt(document.getElementById('asg-item-dlg-max')?.value, 10) || 0);
        const nextItems = [
            ...(state.activeList.items || []),
            { id: makeId('item'), title, description, max_assignees: maxAssignees }
        ];
        const dlg = document.getElementById('asg-add-item-dialog');
        if (dlg && typeof dlg.close === 'function') dlg.close();
        await persistActiveList({ items: nextItems });
        showBanner('success', 'Eintrag hinzugefügt.');
    }

    async function addItemInline(event) {
        if (event) event.preventDefault();
        const titleEl = document.getElementById('asg-inline-item-title');
        const descEl = document.getElementById('asg-inline-item-desc');
        const maxEl = document.getElementById('asg-inline-item-max');
        const title = titleEl?.value?.trim() || '';
        if (!title || !state.activeList) return;
        const nextItems = [
            ...(state.activeList.items || []),
            {
                id: makeId('item'),
                title,
                description: descEl?.value?.trim() || '',
                max_assignees: Math.max(0, parseInt(maxEl?.value, 10) || 0)
            }
        ];
        if (titleEl) titleEl.value = '';
        if (descEl) descEl.value = '';
        if (maxEl) maxEl.value = '1';
        await persistActiveList({ items: nextItems });
    }

    async function moveItem(idx, dir) {
        if (!state.activeList) return;
        const items = [...(state.activeList.items || [])];
        const target = idx + dir;
        if (target < 0 || target >= items.length) return;
        const [moved] = items.splice(idx, 1);
        items.splice(target, 0, moved);
        await persistActiveList({ items });
    }

    async function deleteItem(itemId) {
        if (!state.activeList) return;
        const nextItems = (state.activeList.items || []).filter(i => i.id !== itemId);
        await persistActiveList({ items: nextItems });
    }

    async function updateItemMax(itemId, rawVal) {
        if (!state.activeList) return;
        const mx = Math.max(0, parseInt(rawVal, 10) || 0);
        const nextItems = (state.activeList.items || []).map(i =>
            i.id === itemId ? { ...i, max_assignees: mx } : i
        );
        await persistActiveList({ items: nextItems });
    }

    async function addManualEntry(itemId, displayName) {
        if (!state.activeList) return;
        const name = String(displayName || '').trim();
        if (!name) return;
        const encEntry = await root.LTBCrypto.encryptJson(state.activeList.listCryptoKey, {
            display_name: name,
            assigned_by: 'owner',
            assigned_at: new Date().toISOString()
        });
        const { ok, data } = await apiFetch(`/api/assignments/${encodeURIComponent(state.activeList.id)}/entries`, {
            method: 'POST',
            body: JSON.stringify({
                item_id: itemId,
                encrypted_entry: JSON.stringify(encEntry)
            })
        });
        if (!ok || !data.entry) {
            showBanner('error', data.error || 'Zuordnung konnte nicht hinzugefügt werden.');
            return;
        }
        state.activeList.entries.push({
            id: data.entry.id,
            item_id: itemId,
            display_name: name,
            assigned_by: 'owner',
            assigned_at: data.entry.created_at,
            created_at: data.entry.created_at
        });
        render();
    }

    async function removeEntry(entryId) {
        if (!state.activeList) return;
        const { ok, data } = await apiFetch(
            `/api/assignments/${encodeURIComponent(state.activeList.id)}/entries?entry_id=${encodeURIComponent(entryId)}`,
            { method: 'DELETE' }
        );
        if (!ok) {
            showBanner('error', data.error || 'Eintrag konnte nicht entfernt werden.');
            return;
        }
        state.activeList.entries = state.activeList.entries.filter(e => e.id !== entryId);
        render();
    }

    async function addParticipant(event) {
        if (event) event.preventDefault();
        const input = document.getElementById('asg-participant-input');
        const name = input?.value?.trim() || '';
        if (!name || !state.activeList) return;
        const nextParts = [...(state.activeList.participants || []), { id: makeId('p'), name }];
        if (input) input.value = '';
        await persistActiveList({ participants: nextParts });
    }

    async function removeParticipant(partId) {
        if (!state.activeList) return;
        const nextParts = (state.activeList.participants || []).filter(p => p.id !== partId);
        await persistActiveList({ participants: nextParts });
    }

    async function saveDrawerSettings() {
        if (!state.activeList) return;
        const accessMode = document.getElementById('asg-set-access')?.value === 'public' ? 'public' : 'authenticated';
        const visibility = document.getElementById('asg-set-visibility')?.value || 'first_name';
        const maxPerPerson = Math.max(0, parseInt(document.getElementById('asg-set-max-pp')?.value, 10) || 0);
        const dueDate = document.getElementById('asg-set-due')?.value || null;
        const allowUnassign = Boolean(document.getElementById('asg-set-unassign')?.checked);
        const locked = Boolean(document.getElementById('asg-set-locked')?.checked);
        const isActive = Boolean(document.getElementById('asg-set-active')?.checked);
        const restrictEmails = Boolean(document.getElementById('asg-set-restrict-emails')?.checked);
        const emailsRaw = document.getElementById('asg-set-emails')?.value || '';
        const allowedEmailsPlain = emailsRaw
            .split(/[\n,;]+/)
            .map(s => s.trim().toLowerCase())
            .filter(Boolean);

        const ok = await persistActiveList({
            access_mode: accessMode,
            public_visibility: visibility,
            max_per_person: maxPerPerson,
            due_date: dueDate,
            allow_self_unassign: allowUnassign,
            locked,
            is_active: isActive,
            restrict_to_emails: restrictEmails,
            allowed_emails_plain: allowedEmailsPlain
        });
        if (ok) showBanner('success', 'Einstellungen gespeichert.');
    }

    async function regenerateShareLink() {
        if (!state.activeList) return;
        if (!confirm('Möchtest du den Link wirklich neu generieren? Der bisherige Link wird sofort ungültig.')) return;
        const ok = await persistActiveList({ regenerate_token: true });
        if (ok) showBanner('success', 'Neuer Link wurde generiert.');
    }

    async function copyShareLink() {
        if (!state.activeList) return;
        const url = buildShareUrl(state.activeList.share_token, state.activeList.keyB64u);
        try {
            await navigator.clipboard.writeText(url);
            showBanner('success', 'Verschlüsselter Link kopiert!');
        } catch (_) {
            prompt('Link kopieren:', url);
        }
    }

    async function openQrDialog() {
        if (!state.activeList) return;
        const dlg = document.getElementById('asg-qr-dialog');
        const mount = document.getElementById('asg-qr-mount');
        const urlEl = document.getElementById('asg-qr-url');
        if (!dlg || !mount) return;
        const url = buildShareUrl(state.activeList.share_token, state.activeList.keyB64u);
        mount.innerHTML = '';
        if (typeof window.QRCode !== 'undefined') {
            new window.QRCode(mount, {
                text: url,
                width: 240,
                height: 240,
                colorDark: '#00255e',
                colorLight: '#ffffff'
            });
        }
        if (urlEl) urlEl.textContent = url;
        if (typeof dlg.showModal === 'function') dlg.showModal();
        else dlg.setAttribute('open', '');
    }

    function toggleDrawer(force) {
        state.drawerOpen = typeof force === 'boolean' ? force : !state.drawerOpen;
        const drawer = document.getElementById('asg-right-drawer');
        const backdrop = document.getElementById('asg-right-drawer-backdrop');
        if (drawer) drawer.classList.toggle('open', state.drawerOpen);
        if (backdrop) backdrop.classList.toggle('open', state.drawerOpen);
    }

    function setDetailMode(mode) {
        state.detailMode = mode === 'overview' ? 'overview' : 'edit';
        render();
    }

    function setActiveTab(tab) {
        state.activeTab = tab === 'participants' ? 'participants' : 'items';
        render();
    }

    function setFilterStatus(status) {
        state.filterStatus = status;
        render();
    }

    function setSearchQuery(q) {
        state.searchQuery = String(q || '');
        render();
    }

    // -------------------------------------------------------------------------
    // Rendering: Owner Workspace
    // -------------------------------------------------------------------------
    function renderOverview(container) {
        if (!state.isLoggedIn) {
            container.innerHTML = `
                <div class="asg-shell">
                    <div class="asg-topbar">
                        <div class="asg-topbar-left">
                            <div class="asg-topbar-icon">📋</div>
                            <div>
                                <h2>Zuordnungslisten</h2>
                                <p class="asg-topbar-sub">Selbsteintragung &amp; Organisation mit Anmeldung</p>
                            </div>
                        </div>
                    </div>
                    <div class="asg-empty" style="gap: 0.9rem;">
                        <div class="asg-alert asg-alert-info" style="max-width: 520px; text-align: left;">
                            <strong>🔒 Anmeldung in der Lerntoolbox erforderlich</strong><br>
                            Um Zuordnungslisten zu erstellen, zu bearbeiten und zu exportieren, melde dich bitte mit deinem Lerntoolbox-Konto an.
                        </div>
                        <div style="display: flex; gap: 0.6rem; flex-wrap: wrap; justify-content: center;">
                            <button type="button" class="btn-primary" style="min-height: 44px; padding: 0.5rem 1.1rem;" onclick="openLoginModal()">Anmelden</button>
                            <button type="button" class="btn-secondary" style="min-height: 44px; padding: 0.5rem 1.1rem;" onclick="openRegisterModal()">Konto registrieren</button>
                        </div>
                    </div>
                </div>
            `;
            return;
        }

        const q = state.searchQuery.trim().toLowerCase();
        const filtered = state.lists.filter(l => {
            if (state.filterStatus === 'active' && l.locked) return false;
            if (state.filterStatus === 'locked' && !l.locked) return false;
            if (q && !`${l.title} ${l.notes}`.toLowerCase().includes(q)) return false;
            return true;
        });

        const cardsHtml = filtered.length === 0
            ? `<div class="asg-empty">
                <p style="margin: 0;">Noch keine passenden Zuordnungslisten vorhanden.</p>
                <button type="button" class="btn-primary" onclick="window.zuordnungenTool.openCreateModal()">+ Neue Liste anlegen</button>
               </div>`
            : `<div class="asg-overview-grid">
                ${filtered.map(l => {
                    const totalSlots = (l.items || []).reduce((acc, it) => acc + (Number(it.max_assignees) || 0), 0);
                    const hasCap = totalSlots > 0 && (l.items || []).every(it => Number(it.max_assignees) > 0);
                    const pct = hasCap ? Math.min(100, Math.round(((l.entry_count || 0) / totalSlots) * 100)) : 0;
                    return `
                        <article class="asg-list-card" onclick="window.zuordnungenTool.openList('${escapeHtml(l.id)}')">
                            <div class="asg-list-card-head">
                                <h3 class="asg-list-card-title">${escapeHtml(l.title)}</h3>
                            </div>
                            ${l.notes ? `<p class="asg-list-card-desc">${escapeHtml(l.notes)}</p>` : ''}
                            <div class="asg-badges">
                                <span class="asg-badge asg-badge-e2ee">🔒 E2EE</span>
                                ${l.access_mode === 'public'
                                    ? '<span class="asg-badge asg-badge-public">🌐 Öffentlich</span>'
                                    : '<span class="asg-badge asg-badge-auth">👤 Nur Angemeldete</span>'}
                                ${l.locked ? '<span class="asg-badge asg-badge-danger">Gesperrt</span>' : ''}
                                ${l.due_date ? `<span class="asg-badge">Frist: ${escapeHtml(formatDateDe(l.due_date))}</span>` : ''}
                            </div>
                            <div class="asg-progress-wrap">
                                <div class="asg-progress-meta">
                                    <span>${(l.items || []).length} Einträge</span>
                                    <span>${hasCap ? `${l.entry_count || 0} / ${totalSlots} belegt` : `${l.entry_count || 0} Zuordnungen`}</span>
                                </div>
                                ${hasCap ? `<div class="asg-progress-track"><div class="asg-progress-fill ${pct >= 100 ? 'full' : ''}" style="width:${pct}%"></div></div>` : ''}
                            </div>
                            <div class="asg-card-actions" onclick="event.stopPropagation()">
                                <button type="button" class="btn-secondary" style="font-size:0.78rem; padding:0.35rem 0.65rem;" onclick="window.zuordnungenTool.openList('${escapeHtml(l.id)}')">Öffnen</button>
                                <button type="button" class="asg-icon-btn danger" title="Liste löschen" aria-label="Liste löschen" onclick="window.zuordnungenTool.deleteList('${escapeHtml(l.id)}')">🗑️</button>
                            </div>
                        </article>
                    `;
                }).join('')}
               </div>`;

        container.innerHTML = `
            <div class="asg-shell">
                <div class="asg-topbar">
                    <div class="asg-topbar-left">
                        <div class="asg-topbar-icon">📋</div>
                        <div>
                            <h2>Zuordnungslisten</h2>
                            <p class="asg-topbar-sub"><span class="asg-badge asg-badge-e2ee">🔒 Link-verschlüsselt</span></p>
                        </div>
                    </div>
                    <div class="asg-topbar-actions">
                        <button type="button" class="btn-primary" style="min-height: 42px; padding: 0.45rem 0.95rem;" onclick="window.zuordnungenTool.openCreateModal()">+ Neue Liste</button>
                    </div>
                </div>
                <div id="asg-status-banner" class="asg-alert" style="display:none;"></div>
                <div class="asg-filterbar">
                    <input type="search" class="asg-search-input" placeholder="Listen durchsuchen..." value="${escapeHtml(state.searchQuery)}" oninput="window.zuordnungenTool.setSearchQuery(this.value)">
                    <div class="asg-filter-pills">
                        <button type="button" class="asg-pill-btn ${state.filterStatus === 'all' ? 'active' : ''}" onclick="window.zuordnungenTool.setFilterStatus('all')">Alle</button>
                        <button type="button" class="asg-pill-btn ${state.filterStatus === 'active' ? 'active' : ''}" onclick="window.zuordnungenTool.setFilterStatus('active')">Aktiv</button>
                        <button type="button" class="asg-pill-btn ${state.filterStatus === 'locked' ? 'active' : ''}" onclick="window.zuordnungenTool.setFilterStatus('locked')">Gesperrt</button>
                    </div>
                </div>
                ${cardsHtml}
            </div>
        `;
    }

    function renderDetail(container) {
        const list = state.activeList;
        if (!list) return renderOverview(container);

        const items = list.items || [];
        const entries = list.entries || [];
        const participants = list.participants || [];
        const shareUrl = buildShareUrl(list.share_token, list.keyB64u);

        const itemsHtml = items.length === 0
            ? `<div class="asg-empty"><p style="margin:0;">Noch keine Einträge angelegt. Nutze das Formular oben, um den ersten Eintrag hinzuzufügen.</p></div>`
            : items.map((item, idx) => {
                const asgs = entries.filter(e => e.item_id === item.id);
                const mx = Number(item.max_assignees) || 0;
                const isFull = mx > 0 && asgs.length >= mx;
                const pct = mx > 0 ? Math.min(100, Math.round((asgs.length / mx) * 100)) : 0;
                const isEdit = state.detailMode === 'edit';

                return `
                    <div class="asg-item-card">
                        <div class="asg-item-head">
                            <div style="min-width:0; flex:1;">
                                <div class="asg-item-title">${escapeHtml(item.title)}</div>
                                ${item.description ? `<div class="asg-item-desc">${escapeHtml(item.description)}</div>` : ''}
                            </div>
                            <div class="asg-item-controls">
                                <span class="asg-count-pill ${isFull ? 'full' : ''}">${mx > 0 ? `${asgs.length} / ${mx}` : `${asgs.length} / ∞`}</span>
                                ${isEdit ? `
                                    <input type="number" min="0" max="999" value="${mx}" style="width:62px; padding:0.25rem 0.4rem; border-radius:0.4rem; border:1px solid var(--card-border); background:var(--bg-color); color:var(--text-main);" title="Höchstanzahl (0 = unbegrenzt)" onchange="window.zuordnungenTool.updateItemMax('${escapeHtml(item.id)}', this.value)">
                                    <button type="button" class="asg-icon-btn" title="Nach oben" ${idx === 0 ? 'disabled' : ''} onclick="window.zuordnungenTool.moveItem(${idx}, -1)">↑</button>
                                    <button type="button" class="asg-icon-btn" title="Nach unten" ${idx === items.length - 1 ? 'disabled' : ''} onclick="window.zuordnungenTool.moveItem(${idx}, 1)">↓</button>
                                    <button type="button" class="asg-icon-btn danger" title="Eintrag löschen" onclick="window.zuordnungenTool.deleteItem('${escapeHtml(item.id)}')">🗑️</button>
                                ` : ''}
                            </div>
                        </div>
                        ${mx > 0 ? `<div class="asg-progress-track"><div class="asg-progress-fill ${isFull ? 'full' : ''}" style="width:${pct}%"></div></div>` : ''}
                        <div class="asg-chips">
                            ${asgs.length === 0
                                ? '<span style="font-size:0.82rem; color:var(--text-muted);">Noch niemand zugeordnet</span>'
                                : asgs.map(a => `
                                    <span class="asg-chip">
                                        <span>${escapeHtml(a.display_name)}</span>
                                        ${isEdit ? `<button type="button" class="asg-chip-rm" title="Entfernen" aria-label="${escapeHtml(a.display_name)} entfernen" onclick="window.zuordnungenTool.removeEntry('${escapeHtml(a.id)}')">×</button>` : ''}
                                    </span>
                                `).join('')}
                        </div>
                        ${isEdit ? `
                            <div class="asg-manual-row">
                                ${participants.length > 0 ? `
                                    <select class="form-input" onchange="if(this.value){ window.zuordnungenTool.addManualEntry('${escapeHtml(item.id)}', this.value); this.value=''; }">
                                        <option value="">+ Teilnehmer zuordnen…</option>
                                        ${participants.map(p => `<option value="${escapeHtml(p.name)}">${escapeHtml(p.name)}</option>`).join('')}
                                    </select>
                                ` : ''}
                                <input type="text" class="form-input" placeholder="+ Namen direkt eintragen…" onkeydown="if(event.key==='Enter'){ event.preventDefault(); window.zuordnungenTool.addManualEntry('${escapeHtml(item.id)}', this.value); this.value=''; }">
                            </div>
                        ` : ''}
                    </div>
                `;
            }).join('');

        // Participant stats
        const pMap = new Map();
        participants.forEach(p => pMap.set(p.name.toLowerCase(), { id: p.id, name: p.name, count: 0, predefined: true }));
        entries.forEach(e => {
            const k = (e.display_name || '').toLowerCase();
            if (!k) return;
            if (!pMap.has(k)) pMap.set(k, { id: null, name: e.display_name, count: 0, predefined: false });
            pMap.get(k).count += 1;
        });
        const partRows = Array.from(pMap.values()).sort((a, b) => a.name.localeCompare(b.name, 'de'));

        const participantsHtml = `
            <form class="asg-add-item-box" onsubmit="window.zuordnungenTool.addParticipant(event)">
                <div class="asg-add-item-row">
                    <input type="text" id="asg-participant-input" class="form-input" placeholder="Person zur Teilnehmerliste hinzufügen…">
                    <button type="submit" class="btn-primary">+ Hinzufügen</button>
                </div>
            </form>
            ${partRows.length === 0
                ? '<div class="asg-empty"><p style="margin:0;">Noch keine Teilnehmer eingetragen.</p></div>'
                : `<div class="asg-part-list">
                    ${partRows.map(p => `
                        <div class="asg-part-row">
                            <span style="font-weight:600;">${escapeHtml(p.name)}</span>
                            <div style="display:flex; align-items:center; gap:0.45rem;">
                                <span class="asg-badge ${p.count > 0 ? 'asg-badge-e2ee' : ''}">${p.count > 0 ? `${p.count} Zuordnung${p.count === 1 ? '' : 'en'}` : 'Noch offen'}</span>
                                ${p.predefined ? `<button type="button" class="asg-icon-btn danger" title="Entfernen" onclick="window.zuordnungenTool.removeParticipant('${escapeHtml(p.id)}')">×</button>` : ''}
                            </div>
                        </div>
                    `).join('')}
                   </div>`}
        `;

        container.innerHTML = `
            <div class="asg-shell">
                <div class="asg-topbar">
                    <div class="asg-topbar-left">
                        <button type="button" class="btn-secondary" style="min-height:40px;" onclick="window.zuordnungenTool.backToOverview()">← Alle</button>
                        <div style="min-width:0;">
                            <h2>${escapeHtml(list.title)}</h2>
                            <p class="asg-topbar-sub">
                                <span class="asg-badge asg-badge-e2ee">🔒 E2EE</span>
                                ${list.access_mode === 'public'
                                    ? '<span class="asg-badge asg-badge-public">🌐 Öffentlich</span>'
                                    : '<span class="asg-badge asg-badge-auth">👤 Nur Angemeldete</span>'}
                                ${list.locked ? '<span class="asg-badge asg-badge-danger">Gesperrt</span>' : ''}
                            </p>
                        </div>
                    </div>
                    <div class="asg-topbar-actions">
                        <button type="button" class="btn-secondary" style="min-height:40px;" onclick="window.zuordnungenTool.setDetailMode('${state.detailMode === 'edit' ? 'overview' : 'edit'}')">
                            ${state.detailMode === 'edit' ? '👁️ Übersicht' : '✏️ Bearbeiten'}
                        </button>
                        <button type="button" class="btn-primary asg-drawer-toggle-btn" onclick="window.zuordnungenTool.toggleDrawer(true)">
                            ⚙️ Optionen &amp; Export
                        </button>
                    </div>
                </div>
                <div id="asg-status-banner" class="asg-alert" style="display:none;"></div>

                <div class="asg-detail-layout">
                    <div class="asg-detail-main">
                        ${list.notes ? `<div class="asg-alert asg-alert-info" style="white-space:pre-wrap;">${escapeHtml(list.notes)}</div>` : ''}

                        <div class="asg-mode-tabs" role="tablist">
                            <button type="button" role="tab" aria-selected="${state.activeTab === 'items'}" class="asg-tab-btn ${state.activeTab === 'items' ? 'active' : ''}" onclick="window.zuordnungenTool.setActiveTab('items')">
                                Einträge (${items.length})
                            </button>
                            <button type="button" role="tab" aria-selected="${state.activeTab === 'participants'}" class="asg-tab-btn ${state.activeTab === 'participants' ? 'active' : ''}" onclick="window.zuordnungenTool.setActiveTab('participants')">
                                Teilnehmer (${partRows.length})
                            </button>
                        </div>

                        ${state.activeTab === 'items' ? `
                            ${state.detailMode === 'edit' ? `
                                <form class="asg-add-item-box" onsubmit="window.zuordnungenTool.addItemInline(event)">
                                    <div class="asg-add-item-row">
                                        <input type="text" id="asg-inline-item-title" class="form-input" placeholder="Neuer Eintrag (z. B. Kuchen, Referatsthema…)" required>
                                        <label class="asg-max-inline">Max.:
                                            <input type="number" id="asg-inline-item-max" class="form-input" min="0" max="999" value="1" title="0 = unbegrenzt">
                                        </label>
                                        <button type="submit" class="btn-primary">+ Hinzufügen</button>
                                    </div>
                                    <input type="text" id="asg-inline-item-desc" class="form-input" placeholder="Optionale Beschreibung / Hinweis">
                                </form>
                            ` : ''}
                            <div class="asg-items-list">${itemsHtml}</div>
                        ` : participantsHtml}
                    </div>

                    <div id="asg-right-drawer-backdrop" class="asg-right-drawer-backdrop ${state.drawerOpen ? 'open' : ''}" onclick="window.zuordnungenTool.toggleDrawer(false)"></div>
                    <aside id="asg-right-drawer" class="asg-right-drawer ${state.drawerOpen ? 'open' : ''}" aria-label="Optionen, Teilen und Export">
                        <div class="asg-drawer-header">
                            <h3>Optionen &amp; Export</h3>
                            <button type="button" class="asg-icon-btn asg-drawer-close-btn" onclick="window.zuordnungenTool.toggleDrawer(false)" aria-label="Seitenleiste schließen">×</button>
                        </div>
                        <div class="asg-drawer-body">
                            <section class="asg-drawer-section">
                                <h4>Teilen &amp; Zugriff</h4>
                                <div class="asg-field">
                                    <label for="asg-set-access">Wer darf sich eintragen?</label>
                                    <select id="asg-set-access" class="form-input">
                                        <option value="authenticated" ${list.access_mode === 'authenticated' ? 'selected' : ''}>Nur angemeldete Lerntoolbox-Benutzer</option>
                                        <option value="public" ${list.access_mode === 'public' ? 'selected' : ''}>Öffentlicher Link (jeder mit Link)</option>
                                    </select>
                                </div>
                                <label class="asg-check-row">
                                    <input type="checkbox" id="asg-set-active" ${list.is_active !== false ? 'checked' : ''}>
                                    <span>Link ist aktiv</span>
                                </label>
                                <label class="asg-check-row">
                                    <input type="checkbox" id="asg-set-restrict-emails" ${list.restrict_to_emails ? 'checked' : ''}>
                                    <span>Zusätzlich auf bestimmte E-Mails beschränken (nur Hash auf Server)</span>
                                </label>
                                <div class="asg-field">
                                    <label for="asg-set-emails">Erlaubte E-Mails (eine pro Zeile, optional)</label>
                                    <textarea id="asg-set-emails" class="form-input" rows="2" placeholder="max@schule.de">${escapeHtml((list.allowed_emails_plain || []).join('\n'))}</textarea>
                                </div>
                                <div class="asg-share-url-box">
                                    <input type="text" readonly value="${escapeHtml(shareUrl)}" onclick="this.select()" aria-label="Geteilter E2EE-Link">
                                </div>
                                <div class="asg-btn-grid">
                                    <button type="button" class="btn-primary" onclick="window.zuordnungenTool.copyShareLink()">Link kopieren</button>
                                    <button type="button" class="btn-secondary" onclick="window.zuordnungenTool.openQrDialog()">QR-Code</button>
                                    <a class="btn-secondary" style="text-align:center; text-decoration:none; display:inline-flex; align-items:center; justify-content:center;" href="${escapeHtml(shareUrl)}" target="_blank" rel="noopener">Vorschau</a>
                                    <button type="button" class="btn-secondary" onclick="window.zuordnungenTool.regenerateShareLink()">Neuer Link</button>
                                </div>
                            </section>

                            <section class="asg-drawer-section">
                                <h4>Regeln &amp; Datenschutz</h4>
                                <div class="asg-field">
                                    <label for="asg-set-visibility">Sichtbarkeit anderer Namen</label>
                                    <select id="asg-set-visibility" class="form-input">
                                        <option value="first_name" ${list.public_visibility === 'first_name' ? 'selected' : ''}>Vorname + Initial (DSGVO-Standard)</option>
                                        <option value="full_name" ${list.public_visibility === 'full_name' ? 'selected' : ''}>Vollständiger Name</option>
                                        <option value="count_only" ${list.public_visibility === 'count_only' ? 'selected' : ''}>Nur Anzahl anzeigen</option>
                                    </select>
                                </div>
                                <div class="asg-field">
                                    <label for="asg-set-max-pp">Max. Zuordnungen pro Person (0 = ∞)</label>
                                    <input type="number" id="asg-set-max-pp" class="form-input" min="0" max="99" value="${Number(list.max_per_person) || 0}">
                                </div>
                                <div class="asg-field">
                                    <label for="asg-set-due">Fristdatum (optional)</label>
                                    <input type="date" id="asg-set-due" class="form-input" value="${escapeHtml(list.due_date || '')}">
                                </div>
                                <label class="asg-check-row">
                                    <input type="checkbox" id="asg-set-unassign" ${list.allow_self_unassign !== false ? 'checked' : ''}>
                                    <span>Selbstaustragung erlauben</span>
                                </label>
                                <label class="asg-check-row">
                                    <input type="checkbox" id="asg-set-locked" ${list.locked ? 'checked' : ''}>
                                    <span>Liste sperren (keine neuen Einträge)</span>
                                </label>
                                <button type="button" class="btn-primary" onclick="window.zuordnungenTool.saveDrawerSettings()">Einstellungen speichern</button>
                            </section>

                            <section class="asg-drawer-section">
                                <h4>Export (lokal entschlüsselt)</h4>
                                <div class="asg-btn-stack">
                                    <button type="button" class="btn-secondary" onclick="window.zuordnungenTool.exportListPdf()">📄 Als PDF-Liste exportieren</button>
                                    <button type="button" class="btn-secondary" onclick="window.zuordnungenTool.exportFlyerPdf()">🖨️ PDF-Aushang mit QR-Code</button>
                                    <button type="button" class="btn-secondary" onclick="window.zuordnungenTool.exportListExcel()">📊 Als Excel (.xlsx) exportieren</button>
                                </div>
                            </section>

                            <section class="asg-drawer-section">
                                <button type="button" class="btn-secondary" style="color:#ef4444; border-color:rgba(239,68,68,0.4);" onclick="window.zuordnungenTool.deleteList('${escapeHtml(list.id)}')">🗑️ Liste unwiderruflich löschen</button>
                            </section>
                        </div>
                    </aside>
                </div>
            </div>
        `;
    }

    function render() {
        const container = document.getElementById('zuordnungen-root');
        if (!container) return;
        if (state.view === 'detail' && state.activeList) {
            renderDetail(container);
        } else {
            renderOverview(container);
        }
    }

    // -------------------------------------------------------------------------
    // Isolated Share View (/zuordnung/<token>#k=<key>)
    // -------------------------------------------------------------------------
    async function initShareView(token, keyB64u) {
        state.isShareMode = true;
        state.shareToken = token;
        state.shareKeyB64u = keyB64u;
        state.shareError = '';
        state.shareActionError = '';
        state.guestName = getStoredGuestName();

        document.body.classList.add('zuordnung-share-mode');

        if (!keyB64u) {
            state.shareError = 'Der Verschlüsselungsschlüssel (#k=…) fehlt im Link. Bitte verwende den vollständigen geteilten Link.';
            renderShareView();
            return;
        }

        try {
            const rawKey = root.LTBCrypto.base64UrlToBytes(keyB64u);
            state.shareCryptoKey = await root.LTBCrypto.importRawKey(rawKey, false);
        } catch (_) {
            state.shareError = 'Der Verschlüsselungsschlüssel im Link ist ungültig.';
            renderShareView();
            return;
        }

        await loadShareData();
    }

    async function loadShareData() {
        const headers = {};
        if (!state.isLoggedIn) {
            headers['X-Assignment-Guest-Token'] = getOrCreateGuestToken();
        }
        const { ok, status, data } = await apiFetch(
            `/api/assignments/share/${encodeURIComponent(state.shareToken)}`,
            { headers }
        );
        if (!ok) {
            state.shareError = data.error || (status === 404 ? 'Diese Zuordnungsliste ist nicht mehr aktiv.' : 'Zugriff verweigert.');
            state.shareData = null;
            renderShareView();
            return;
        }

        if (data.requiresAuth && !data.authenticated) {
            state.shareData = {
                requiresAuth: true,
                authenticated: false,
                locked: data.locked,
                due_date: data.due_date,
                is_expired: data.is_expired
            };
            renderShareView();
            return;
        }

        try {
            const payload = await root.LTBCrypto.decryptJson(state.shareCryptoKey, data.encrypted_payload);
            const entries = [];
            for (const er of (data.entries || [])) {
                try {
                    const dec = await root.LTBCrypto.decryptJson(state.shareCryptoKey, er.encrypted_entry);
                    entries.push({
                        id: er.id,
                        item_id: er.item_id,
                        is_me: Boolean(er.is_me),
                        display_name: dec?.display_name || 'Teilnehmer/in'
                    });
                } catch (_) {
                    entries.push({ id: er.id, item_id: er.item_id, is_me: Boolean(er.is_me), display_name: 'Teilnehmer/in' });
                }
            }
            state.shareData = {
                ...data,
                title: payload?.title || 'Zuordnungsliste',
                notes: payload?.notes || '',
                items: Array.isArray(payload?.items) ? payload.items : [],
                entries
            };
            state.shareError = '';
        } catch (_) {
            state.shareError = 'Diese Liste konnte mit dem Link-Schlüssel nicht entschlüsselt werden.';
            state.shareData = null;
        }
        renderShareView();
    }

    async function shareToggleItem(itemId) {
        if (state.shareBusyItemId || !state.shareData) return;
        const isMine = (state.shareData.my_item_ids || []).includes(itemId);
        let displayName = '';

        if (!isMine) {
            const nameInput = document.getElementById('asg-share-name-input');
            displayName = nameInput ? nameInput.value.trim() : '';
            if (!displayName) {
                if (state.isLoggedIn && state.currentUser?.email) {
                    displayName = state.currentUser.email.split('@')[0];
                } else {
                    state.shareActionError = 'Bitte gib zuerst deinen Namen ein, bevor du dich einträgst.';
                    renderShareView();
                    document.getElementById('asg-share-name-input')?.focus();
                    return;
                }
            }
            setStoredGuestName(displayName);
        }

        state.shareBusyItemId = itemId;
        state.shareActionError = '';
        renderShareView();

        try {
            const headers = {};
            if (!state.isLoggedIn) {
                headers['X-Assignment-Guest-Token'] = getOrCreateGuestToken();
            }
            const body = { item_id: itemId };
            if (!isMine) {
                const encEntry = await root.LTBCrypto.encryptJson(state.shareCryptoKey, {
                    display_name: displayName,
                    assigned_by: state.isLoggedIn ? 'user' : 'guest',
                    assigned_at: new Date().toISOString()
                });
                body.encrypted_entry = JSON.stringify(encEntry);
            }

            const { ok, status, data } = await apiFetch(
                `/api/assignments/share/${encodeURIComponent(state.shareToken)}/toggle`,
                { method: 'POST', headers, body: JSON.stringify(body) }
            );
            if (!ok) {
                state.shareActionError = data.error || 'Aktion fehlgeschlagen.';
                if (status === 409) {
                    await loadShareData();
                    return;
                }
            } else {
                await loadShareData();
                return;
            }
        } catch (err) {
            state.shareActionError = err.message || 'Verbindungsfehler.';
        } finally {
            state.shareBusyItemId = null;
            renderShareView();
        }
    }

    function renderShareView() {
        const container = document.getElementById('zuordnung-share-view');
        if (!container) return;

        if (state.shareError) {
            container.innerHTML = `
                <div class="asg-share-shell">
                    <div class="asg-share-card" style="text-align:center;">
                        <h1 class="asg-share-title">Zuordnungsliste nicht verfügbar</h1>
                        <p class="asg-share-notes">${escapeHtml(state.shareError)}</p>
                    </div>
                </div>
            `;
            return;
        }

        const data = state.shareData;
        if (!data) {
            container.innerHTML = `<div class="asg-share-shell"><div class="asg-share-card"><p class="asg-share-notes">Zuordnungsliste wird geladen…</p></div></div>`;
            return;
        }

        if (data.requiresAuth && !data.authenticated) {
            container.innerHTML = `
                <div class="asg-share-shell">
                    <div class="asg-share-brand">
                        <div class="asg-share-brand-left">📋 Lerntoolbox · Zuordnungsliste</div>
                        <span class="asg-badge asg-badge-e2ee">🔒 E2EE</span>
                    </div>
                    <div class="asg-share-card">
                        <h1 class="asg-share-title">Anmeldung erforderlich</h1>
                        <div class="asg-alert asg-alert-info">
                            <strong>Nur angemeldete Lerntoolbox-Benutzer dürfen sich eintragen.</strong><br>
                            Nach der Anmeldung erhältst du ausschließlich Zugriff auf genau diese geteilte Zuordnungsliste.
                        </div>
                        <div style="display:flex; gap:0.6rem; flex-wrap:wrap;">
                            <button type="button" class="btn-primary" style="min-height:44px; flex:1;" onclick="openLoginModal()">Mit Lerntoolbox anmelden</button>
                            <button type="button" class="btn-secondary" style="min-height:44px; flex:1;" onclick="openRegisterModal()">Konto registrieren</button>
                        </div>
                    </div>
                </div>
            `;
            return;
        }

        const myIds = new Set(data.my_item_ids || []);
        const maxPP = Number(data.max_per_person) || 0;
        const canTakeMore = maxPP === 0 || myIds.size < maxPP;
        const defaultName = state.guestName || (state.currentUser?.email ? state.currentUser.email.split('@')[0] : '');

        const itemsHtml = (data.items || []).map(item => {
            const isMine = myIds.has(item.id);
            const count = Number(data.item_counts?.[item.id]) || 0;
            const max = Number(item.max_assignees) || 0;
            const isFull = max > 0 && count >= max;
            const pct = max > 0 ? Math.min(100, Math.round((count / max) * 100)) : 0;
            const disabled = Boolean(state.shareBusyItemId)
                || Boolean(data.locked)
                || Boolean(data.is_expired)
                || (isMine && !data.allow_self_unassign)
                || (!isMine && (isFull || !canTakeMore));

            const visibleEntries = (data.entries || []).filter(e => e.item_id === item.id);

            return `
                <div class="asg-item-card ${isMine ? 'is-mine' : ''}">
                    <div class="asg-item-head">
                        <div style="min-width:0; flex:1;">
                            <div class="asg-item-title">${escapeHtml(item.title)} ${isMine ? '<span class="asg-badge asg-badge-e2ee">Eingetragen</span>' : ''}</div>
                            ${item.description ? `<div class="asg-item-desc">${escapeHtml(item.description)}</div>` : ''}
                        </div>
                        <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
                            <span class="asg-count-pill ${isFull ? 'full' : ''}">${max > 0 ? `${count} / ${max} belegt` : `${count} eingetragen`}</span>
                            <button type="button" class="asg-share-toggle-btn ${isMine ? 'leave' : 'join'}" ${disabled ? 'disabled' : ''} onclick="window.zuordnungenTool.shareToggleItem('${escapeHtml(item.id)}')">
                                ${state.shareBusyItemId === item.id ? '…' : (isMine ? (data.allow_self_unassign ? 'Austragen' : 'Fixiert') : (isFull ? 'Belegt' : '+ Eintragen'))}
                            </button>
                        </div>
                    </div>
                    ${max > 0 ? `<div class="asg-progress-track"><div class="asg-progress-fill ${isFull ? 'full' : ''}" style="width:${pct}%"></div></div>` : ''}
                    ${data.public_visibility !== 'count_only' && visibleEntries.length > 0 ? `
                        <div class="asg-chips">
                            ${visibleEntries.map(e => `
                                <span class="asg-chip ${e.is_me ? 'me' : ''}">
                                    ${escapeHtml(e.is_me ? `${e.display_name} (Du)` : formatPublicName(e.display_name, data.public_visibility))}
                                </span>
                            `).join('')}
                        </div>
                    ` : ''}
                </div>
            `;
        }).join('');

        container.innerHTML = `
            <div class="asg-share-shell">
                <div class="asg-share-brand">
                    <div class="asg-share-brand-left">📋 Lerntoolbox · Zuordnungsliste</div>
                    <div style="display:flex; gap:0.4rem; align-items:center;">
                        <span class="asg-badge asg-badge-e2ee">🔒 E2EE</span>
                        <button type="button" class="btn-secondary" style="font-size:0.78rem; padding:0.3rem 0.6rem;" onclick="window.zuordnungenTool.loadShareData()">↻ Aktualisieren</button>
                    </div>
                </div>
                <div class="asg-share-card">
                    <div class="asg-badges">
                        ${data.access_mode === 'public'
                            ? '<span class="asg-badge asg-badge-public">🌐 Öffentlicher Link</span>'
                            : '<span class="asg-badge asg-badge-auth">👤 Nur angemeldete Benutzer</span>'}
                        ${data.due_date ? `<span class="asg-badge">Frist: ${escapeHtml(formatDateDe(data.due_date))}</span>` : ''}
                        ${data.locked ? '<span class="asg-badge asg-badge-danger">Gesperrt</span>' : ''}
                        ${data.is_expired ? '<span class="asg-badge asg-badge-danger">Frist abgelaufen</span>' : ''}
                    </div>
                    <h1 class="asg-share-title">${escapeHtml(data.title)}</h1>
                    ${data.notes ? `<p class="asg-share-notes">${escapeHtml(data.notes)}</p>` : ''}

                    <div class="asg-share-userbar">
                        <div style="display:flex; align-items:center; gap:0.5rem; flex:1; min-width:200px; flex-wrap:wrap;">
                            <label for="asg-share-name-input" style="font-weight:600;">Dein Anzeigename:</label>
                            <input type="text" id="asg-share-name-input" class="form-input" style="max-width:260px; min-height:40px;" placeholder="Vor- und Nachname" value="${escapeHtml(defaultName)}" oninput="window.zuordnungenTool.setStoredGuestName(this.value)">
                        </div>
                        <span>Deine Zuordnungen: <strong>${myIds.size}</strong>${maxPP > 0 ? ` / max. ${maxPP}` : ''}</span>
                    </div>

                    ${data.access_mode === 'authenticated' && state.isLoggedIn ? `
                        <div style="display:flex; justify-content:space-between; align-items:center; font-size:0.8rem; color:var(--text-muted);">
                            <span>Angemeldet als ${escapeHtml(state.currentUser?.email || '')} (nur diese Liste sichtbar)</span>
                            <button type="button" class="btn-secondary" style="font-size:0.75rem; padding:0.2rem 0.5rem;" onclick="logout()">Abmelden</button>
                        </div>
                    ` : ''}

                    ${state.shareActionError ? `<div class="asg-alert asg-alert-error">${escapeHtml(state.shareActionError)}</div>` : ''}
                    ${data.public_visibility === 'count_only' ? '<div style="font-size:0.82rem; color:var(--text-muted);">Datenschutz aktiv: Namen anderer Personen sind ausgeblendet.</div>' : ''}

                    <div class="asg-items-list">${itemsHtml || '<div class="asg-empty"><p style="margin:0;">Noch keine Einträge in dieser Liste.</p></div>'}</div>
                </div>
            </div>
        `;
    }

    // -------------------------------------------------------------------------
    // Lifecycle Hooks
    // -------------------------------------------------------------------------
    function onAuthChanged(isLoggedIn, user) {
        state.isLoggedIn = Boolean(isLoggedIn);
        state.currentUser = user || null;
        if (state.isShareMode) {
            loadShareData();
        } else if (state.initialized) {
            loadLists();
        }
    }

    function onActivate() {
        state.initialized = true;
        if (state.view === 'detail' && state.activeList) {
            render();
        } else {
            loadLists();
        }
    }

    function initFromLocation() {
        const share = parseShareFromLocation();
        if (share) {
            initShareView(share.token, share.keyB64u);
            return true;
        }
        return false;
    }

    if (typeof document !== 'undefined') {
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && state.drawerOpen) {
                toggleDrawer(false);
            }
        });
        document.addEventListener('DOMContentLoaded', () => {
            initFromLocation();
        });
    }

    const zuordnungenTool = {
        onActivate,
        onAuthChanged,
        initFromLocation,
        loadLists,
        openList,
        backToOverview,
        openCreateModal,
        submitCreateList,
        deleteList,
        openAddItemModal,
        submitAddItemModal,
        addItemInline,
        moveItem,
        deleteItem,
        updateItemMax,
        addManualEntry,
        removeEntry,
        addParticipant,
        removeParticipant,
        saveDrawerSettings,
        regenerateShareLink,
        copyShareLink,
        openQrDialog,
        toggleDrawer,
        setDetailMode,
        setActiveTab,
        setFilterStatus,
        setSearchQuery,
        exportListPdf,
        exportFlyerPdf,
        exportListExcel,
        shareToggleItem,
        loadShareData,
        setStoredGuestName,
        buildAssignmentXlsxFiles
    };

    root.zuordnungenTool = zuordnungenTool;
})(typeof globalThis !== 'undefined' ? globalThis : window);
