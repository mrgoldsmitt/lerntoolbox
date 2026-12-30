// js/wheel_tool.js — Individuelles Zufalls-Drehrad (angelehnt an WebUntis-Toolbox)
(function () {
  'use strict';

  const TWO_PI = Math.PI * 2;
  const DRAFT_STORAGE_KEY = 'lerntoolbox_wheel_draft_v1';
  const LAST_WHEEL_ID_KEY = 'cloud_last_project_wheel';
  const MAX_HISTORY = 200;

  const WHEEL_PALETTE = [
    '#00255e', // Navy
    '#0086cb', // Cyan
    '#0d9488', // Teal
    '#d97706', // Amber
    '#4f46e5', // Indigo
    '#16a34a', // Green
    '#db2777', // Rose
    '#2563eb', // Blue
    '#ea580c', // Orange
    '#7c3aed', // Violet
  ];

  const DEFAULT_ENTRIES = [
    'Option 1',
    'Option 2',
    'Option 3',
    'Option 4',
    'Option 5',
    'Option 6',
  ];

  function getContrastColor(hex) {
    const clean = String(hex || '').replace('#', '');
    if (clean.length !== 6) return '#ffffff';
    const r = parseInt(clean.substring(0, 2), 16);
    const g = parseInt(clean.substring(2, 4), 16);
    const b = parseInt(clean.substring(4, 6), 16);
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return luminance > 0.62 ? '#0f172a' : '#ffffff';
  }

  function getSliceColors(count) {
    if (count <= 0) return [];
    const colors = [];
    for (let i = 0; i < count; i++) {
      colors.push(WHEEL_PALETTE[i % WHEEL_PALETTE.length]);
    }
    if (count > 1 && colors[count - 1] === colors[0]) {
      const candidate = WHEEL_PALETTE.find(c => c !== colors[0] && c !== colors[count - 2]);
      if (candidate) colors[count - 1] = candidate;
    }
    return colors;
  }

  function secureRandomFloat() {
    if (typeof window !== 'undefined' && window.crypto && typeof window.crypto.getRandomValues === 'function') {
      const arr = new Uint32Array(1);
      window.crypto.getRandomValues(arr);
      return arr[0] / 4294967296;
    }
    return Math.random();
  }

  function secureRandomInt(max) {
    if (max <= 1) return 0;
    return Math.floor(secureRandomFloat() * max);
  }

  function getSliceIndexAtPointer(rotation, count) {
    if (count <= 0) return -1;
    const sliceAngle = TWO_PI / count;
    const norm = (((-rotation) % TWO_PI) + TWO_PI) % TWO_PI;
    return Math.floor(norm / sliceAngle) % count;
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function makeId(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  const state = {
    initialized: false,
    isLoggedIn: false,
    savedWheels: [],
    currentWheelId: null,
    title: 'Mein Drehrad',
    rawText: DEFAULT_ENTRIES.join('\n'),
    removeWinnerAuto: false,
    soundEnabled: true,
    isFocusMode: false,
    isFullscreen: false,
    mobileTab: 'wheel',   // 'wheel' | 'entries' | 'history'
    desktopTab: 'entries', // 'entries' | 'history'
    removedKeys: new Set(),
    history: [],
    savedRounds: [],
    winner: null,
    isSpinning: false,
    rotation: 0,
    pointerKick: 0,
    expandedRoundId: null,
    audioCtx: null,
    animFrame: null,
    confettiFrame: null,
    resizeObserver: null,
    spinMeta: {
      startTime: 0,
      duration: 4500,
      startRotation: 0,
      targetRotation: 0,
      lastSliceIdx: -1,
      activeEntries: [],
    },
    dirty: false,
    statusTimer: null,
  };

  function el(id) {
    return document.getElementById(id);
  }

  function getParsedEntries() {
    const lines = state.rawText
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean);
    const seen = new Map();
    return lines.map((label, idx) => {
      const occ = seen.get(label) || 0;
      seen.set(label, occ + 1);
      return {
        idx,
        key: `${label}__#${occ}`,
        label,
      };
    });
  }

  function getActiveEntries() {
    return getParsedEntries().filter(e => !state.removedKeys.has(e.key));
  }

  function saveLocalDraft() {
    try {
      const payload = {
        title: state.title,
        rawText: state.rawText,
        removeWinnerAuto: state.removeWinnerAuto,
        soundEnabled: state.soundEnabled,
        history: state.history.slice(0, MAX_HISTORY),
        savedRounds: state.savedRounds.slice(0, 50),
      };
      localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
    } catch (e) {
      // ignore storage quota errors
    }
  }

  function loadLocalDraft() {
    try {
      const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return false;
      state.title = typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : 'Mein Drehrad';
      state.rawText = typeof parsed.rawText === 'string' ? parsed.rawText : DEFAULT_ENTRIES.join('\n');
      state.removeWinnerAuto = Boolean(parsed.removeWinnerAuto);
      state.soundEnabled = parsed.soundEnabled !== false;
      state.history = Array.isArray(parsed.history) ? parsed.history.slice(0, MAX_HISTORY) : [];
      state.savedRounds = Array.isArray(parsed.savedRounds) ? parsed.savedRounds.slice(0, 50) : [];
      return true;
    } catch (e) {
      return false;
    }
  }

  function buildDataPayload() {
    const entries = state.rawText
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean);
    return {
      version: 1,
      entries,
      remove_winner: state.removeWinnerAuto,
      sound_enabled: state.soundEnabled,
      current_history: state.history.slice(0, MAX_HISTORY),
      saved_rounds: state.savedRounds.slice(0, 50),
    };
  }

  function applyLoadedPayload(projectName, rawJson) {
    let parsed = {};
    try {
      parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : (rawJson || {});
    } catch (e) {
      parsed = {};
    }
    const entries = Array.isArray(parsed.entries)
      ? parsed.entries.map(x => String(x || '').trim()).filter(Boolean)
      : [];
    state.title = (projectName && String(projectName).trim()) ? String(projectName).trim() : 'Mein Drehrad';
    state.rawText = entries.join('\n');
    state.removeWinnerAuto = Boolean(parsed.remove_winner);
    state.soundEnabled = parsed.sound_enabled !== false;
    state.history = Array.isArray(parsed.current_history) ? parsed.current_history.slice(0, MAX_HISTORY) : [];
    state.savedRounds = Array.isArray(parsed.saved_rounds) ? parsed.saved_rounds.slice(0, 50) : [];
    state.removedKeys = new Set();
    state.winner = null;
    state.expandedRoundId = null;
    state.dirty = false;
    syncInputsFromState();
    renderAll();
    saveLocalDraft();
  }

  function setStatus(message, type = 'success', duration = 3500) {
    const box = el('wheel-status-msg');
    if (!box) return;
    if (state.statusTimer) clearTimeout(state.statusTimer);
    if (!message) {
      box.className = 'wheel-status-msg';
      box.textContent = '';
      return;
    }
    box.className = `wheel-status-msg is-${type}`;
    box.textContent = message;
    if (duration > 0) {
      state.statusTimer = setTimeout(() => {
        box.className = 'wheel-status-msg';
        box.textContent = '';
      }, duration);
    }
  }

  function ensureAudioCtx() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!state.audioCtx) {
      state.audioCtx = new AudioCtx();
    }
    if (state.audioCtx.state === 'suspended') {
      state.audioCtx.resume().catch(() => {});
    }
    return state.audioCtx;
  }

  function playTickSound() {
    try {
      const ctx = ensureAudioCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(820, now);
      osc.frequency.exponentialRampToValueAtTime(300, now + 0.025);
      gain.gain.setValueAtTime(0.045, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.028);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.03);
    } catch (e) {
      // optional
    }
  }

  function playWinSound() {
    try {
      const ctx = ensureAudioCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      [523.25, 659.25, 783.99].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.08);
        gain.gain.setValueAtTime(0.001, now + idx * 0.08);
        gain.gain.linearRampToValueAtTime(0.06, now + idx * 0.08 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.08);
        osc.stop(now + idx * 0.08 + 0.38);
      });
    } catch (e) {
      // optional
    }
  }

  function drawWheel() {
    const canvas = el('wheel-canvas');
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const measured = Math.min(rect.width || 0, rect.height || 0);
    if (measured < 40) return;

    const size = Math.max(220, Math.floor(measured));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (canvas.width !== Math.floor(size * dpr) || canvas.height !== Math.floor(size * dpr)) {
      canvas.width = Math.floor(size * dpr);
      canvas.height = Math.floor(size * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const active = getActiveEntries();
    const n = active.length;
    const colors = getSliceColors(n);
    const rot = state.rotation;
    const kick = state.pointerKick;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, size, size);

    const cx = size / 2;
    const cy = size / 2;
    const outerRadius = Math.max(60, size / 2 - 20);

    // Subtle outer shadow ring
    ctx.beginPath();
    ctx.arc(cx, cy, outerRadius + 5, 0, TWO_PI);
    ctx.fillStyle = document.body.classList.contains('light-mode') ||
      document.body.classList.contains('webuntis-mode') ||
      document.body.classList.contains('mrgoldsmitt-light-mode')
      ? '#e2e8f0'
      : 'rgba(255, 255, 255, 0.14)';
    ctx.fill();

    if (n === 0) {
      ctx.beginPath();
      ctx.arc(cx, cy, outerRadius, 0, TWO_PI);
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#cbd5e1';
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.font = '600 14px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Einträge hinzufügen,', cx, cy - 10);
      ctx.fillText('um zu drehen', cx, cy + 12);
      ctx.restore();
      return;
    }

    const sliceAngle = TWO_PI / n;
    const baseFontSize = n <= 8 ? 15 : n <= 16 ? 13 : n <= 26 ? 11.5 : 10;
    const fontScale = Math.max(0.85, Math.min(1.45, outerRadius / 195));
    const fontSize = Math.round(baseFontSize * fontScale * 10) / 10;
    const maxTextWidth = outerRadius - Math.round(50 * Math.min(1.25, fontScale));

    for (let i = 0; i < n; i++) {
      const startAngle = rot + i * sliceAngle;
      const endAngle = startAngle + sliceAngle;
      const fill = colors[i] || WHEEL_PALETTE[i % WHEEL_PALETTE.length];
      const textColor = getContrastColor(fill);

      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, outerRadius, startAngle, endAngle);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();

      ctx.lineWidth = n > 30 ? 1 : 2;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.stroke();

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(startAngle + sliceAngle / 2);
      ctx.fillStyle = textColor;
      ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';

      let label = active[i].label;
      if (ctx.measureText(label).width > maxTextWidth) {
        while (label.length > 2 && ctx.measureText(`${label}…`).width > maxTextWidth) {
          label = label.slice(0, -1);
        }
        label = `${label}…`;
      }
      ctx.fillText(label, outerRadius - 14, 0);
      ctx.restore();
    }

    // White accent border
    ctx.beginPath();
    ctx.arc(cx, cy, outerRadius, 0, TWO_PI);
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    // Pins at segment boundaries
    if (n <= 40) {
      for (let i = 0; i < n; i++) {
        const a = rot + i * sliceAngle;
        const px = cx + Math.cos(a) * (outerRadius - 2);
        const py = cy + Math.sin(a) * (outerRadius - 2);
        ctx.beginPath();
        ctx.arc(px, py, 2.3, 0, TWO_PI);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
      }
    }

    // Fixed 3-o'clock pointer (right, pointing left into the wheel)
    ctx.save();
    ctx.translate(cx + outerRadius + 2, cy);
    ctx.rotate(-kick);
    ctx.beginPath();
    ctx.moveTo(-18, 0);
    ctx.lineTo(13, -12);
    ctx.lineTo(10, 0);
    ctx.lineTo(13, 12);
    ctx.closePath();
    ctx.fillStyle = '#dc2626';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  function triggerConfetti() {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    const cCanvas = el('wheel-confetti-canvas');
    if (!cCanvas) return;
    const rect = cCanvas.getBoundingClientRect();
    const w = Math.max(240, Math.floor(rect.width || 360));
    const h = Math.max(240, Math.floor(rect.height || 360));
    cCanvas.width = w;
    cCanvas.height = h;
    const ctx = cCanvas.getContext('2d');
    if (!ctx) return;

    const particles = Array.from({ length: 48 }, () => {
      const angle = secureRandomFloat() * TWO_PI;
      const speed = 2.5 + secureRandomFloat() * 4.5;
      return {
        x: w / 2,
        y: h / 2,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 2.5,
        size: 5 + secureRandomFloat() * 5,
        color: WHEEL_PALETTE[secureRandomInt(WHEEL_PALETTE.length)],
        rot: secureRandomFloat() * TWO_PI,
        vrot: (secureRandomFloat() - 0.5) * 0.25,
        life: 1,
      };
    });

    function step() {
      ctx.clearRect(0, 0, w, h);
      let alive = false;
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.14;
        p.rot += p.vrot;
        p.life -= 0.018;
        if (p.life > 0) {
          alive = true;
          ctx.save();
          ctx.globalAlpha = Math.max(0, p.life);
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
          ctx.restore();
        }
      }
      if (alive) {
        state.confettiFrame = requestAnimationFrame(step);
      } else {
        ctx.clearRect(0, 0, w, h);
      }
    }

    if (state.confettiFrame) cancelAnimationFrame(state.confettiFrame);
    state.confettiFrame = requestAnimationFrame(step);
  }

  function finalizeSpin(finalRot, entriesSnapshot) {
    state.isSpinning = false;
    state.pointerKick = 0;
    state.rotation = finalRot;
    drawWheel();

    const n = entriesSnapshot.length;
    if (n === 0) {
      renderControlsAndMeta();
      return;
    }

    const idx = getSliceIndexAtPointer(finalRot, n);
    const chosen = entriesSnapshot[idx];
    if (!chosen) {
      renderControlsAndMeta();
      return;
    }

    const palette = getSliceColors(n);
    const color = palette[idx] || WHEEL_PALETTE[0];
    const nowTime = new Date().toLocaleTimeString('de-DE', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    state.winner = {
      key: chosen.key,
      label: chosen.label,
      color,
      time: nowTime,
    };

    state.history = [
      { key: chosen.key, label: chosen.label, color, time: nowTime },
      ...state.history,
    ].slice(0, MAX_HISTORY);

    if (state.removeWinnerAuto) {
      state.removedKeys.add(chosen.key);
    }

    state.dirty = true;
    saveLocalDraft();
    renderAll();

    if (state.soundEnabled) {
      playWinSound();
    }
    triggerConfetti();
  }

  function startSpin() {
    if (state.isSpinning) return;
    const active = getActiveEntries();
    if (active.length === 0) return;

    state.winner = null;
    state.mobileTab = 'wheel';
    renderWinnerCard();
    renderTabs();

    const n = active.length;
    const sliceAngle = TWO_PI / n;
    const chosenIdx = secureRandomInt(n);
    const innerOffset = (0.15 + secureRandomFloat() * 0.7) * sliceAngle;
    const targetWheelAngle = chosenIdx * sliceAngle + innerOffset;

    const currentRot = state.rotation;
    const currentMod = ((currentRot % TWO_PI) + TWO_PI) % TWO_PI;
    const desiredMod = (((-targetWheelAngle) % TWO_PI) + TWO_PI) % TWO_PI;
    const alignDiff = ((desiredMod - currentMod) + TWO_PI) % TWO_PI;

    const reducedMotion = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const snapshot = active.slice();

    if (reducedMotion) {
      finalizeSpin(currentRot + alignDiff, snapshot);
      return;
    }

    const extraTurns = 5 + secureRandomInt(3);
    const targetRot = currentRot + extraTurns * TWO_PI + alignDiff;

    state.spinMeta = {
      startTime: performance.now(),
      duration: 4500,
      startRotation: currentRot,
      targetRotation: targetRot,
      lastSliceIdx: getSliceIndexAtPointer(currentRot, n),
      activeEntries: snapshot,
    };
    state.isSpinning = true;
    renderControlsAndMeta();

    function tick(now) {
      if (!state.isSpinning) return;
      const m = state.spinMeta;
      const elapsed = now - m.startTime;
      const progress = Math.min(1, elapsed / m.duration);
      const eased = 1 - Math.pow(1 - progress, 4.2);
      const curRot = m.startRotation + (m.targetRotation - m.startRotation) * eased;
      state.rotation = curRot;

      const curSlice = getSliceIndexAtPointer(curRot, m.activeEntries.length);
      if (curSlice !== m.lastSliceIdx) {
        m.lastSliceIdx = curSlice;
        state.pointerKick = 0.28;
        if (state.soundEnabled && progress < 0.985) {
          playTickSound();
        }
      } else {
        state.pointerKick *= 0.78;
      }

      drawWheel();

      if (progress < 1) {
        state.animFrame = requestAnimationFrame(tick);
      } else {
        finalizeSpin(m.targetRotation, m.activeEntries);
      }
    }

    state.animFrame = requestAnimationFrame(tick);
  }

  function stopNow() {
    if (!state.isSpinning) return;
    if (state.animFrame) cancelAnimationFrame(state.animFrame);
    finalizeSpin(state.rotation, state.spinMeta.activeEntries);
  }

  function handleHubClick() {
    if (state.isSpinning) {
      stopNow();
    } else {
      startSpin();
    }
  }

  function removeWinnerFromRound() {
    if (!state.winner) return;
    state.removedKeys.add(state.winner.key);
    state.winner = null;
    renderAll();
  }

  function closeWinnerCard() {
    state.winner = null;
    renderWinnerCard();
  }

  function restoreRemovedEntries() {
    state.removedKeys.clear();
    renderAll();
  }

  function shuffleEntries() {
    const lines = state.rawText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    for (let i = lines.length - 1; i > 0; i--) {
      const j = secureRandomInt(i + 1);
      const tmp = lines[i];
      lines[i] = lines[j];
      lines[j] = tmp;
    }
    state.rawText = lines.join('\n');
    state.removedKeys.clear();
    state.dirty = true;
    syncInputsFromState();
    saveLocalDraft();
    renderAll();
  }

  function sortEntries() {
    const lines = state.rawText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    lines.sort((a, b) => a.localeCompare(b, 'de', { sensitivity: 'base', numeric: true }));
    state.rawText = lines.join('\n');
    state.removedKeys.clear();
    state.dirty = true;
    syncInputsFromState();
    saveLocalDraft();
    renderAll();
  }

  function deduplicateEntries() {
    const seen = new Set();
    const unique = [];
    state.rawText.split(/\r?\n/).map(l => l.trim()).filter(Boolean).forEach(line => {
      const key = line.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(line);
      }
    });
    state.rawText = unique.join('\n');
    state.removedKeys.clear();
    state.dirty = true;
    syncInputsFromState();
    saveLocalDraft();
    renderAll();
  }

  function clearEntries() {
    if (!state.rawText.trim()) return;
    if (!confirm('Möchtest du wirklich alle Einträge aus diesem Drehrad entfernen?')) return;
    state.rawText = '';
    state.removedKeys.clear();
    state.winner = null;
    state.dirty = true;
    syncInputsFromState();
    saveLocalDraft();
    renderAll();
  }

  function copyHistory() {
    if (state.history.length === 0) return;
    const total = state.history.length;
    const text = state.history.map((h, i) => `${total - i}. ${h.label} (${h.time})`).join('\n');
    navigator.clipboard?.writeText(text).then(() => {
      setStatus('Verlauf in die Zwischenablage kopiert.', 'success', 2500);
    }).catch(() => {
      setStatus('Konnte Verlauf nicht kopieren.', 'error', 2500);
    });
  }

  function clearHistory() {
    if (state.history.length === 0) return;
    if (!confirm('Möchtest du den aktuellen Verlauf wirklich leeren?')) return;
    state.history = [];
    state.dirty = true;
    saveLocalDraft();
    renderHistory();
    renderTabs();
  }

  function saveCurrentRound() {
    if (state.history.length === 0) {
      setStatus('Es gibt noch keine Ziehungen für eine Runde.', 'error', 2500);
      return;
    }
    const input = el('wheel-round-name-input');
    const name = (input && input.value.trim()) ? input.value.trim() : `Runde ${new Date().toLocaleDateString('de-DE')}`;
    const round = {
      id: makeId('round'),
      name,
      createdAt: new Date().toISOString(),
      entries: state.history.map(h => ({ label: h.label, color: h.color, time: h.time })),
    };
    state.savedRounds = [round, ...state.savedRounds].slice(0, 50);
    state.expandedRoundId = round.id;
    state.dirty = true;
    if (input) input.value = `Runde ${new Date().toLocaleDateString('de-DE')}`;
    saveLocalDraft();
    renderHistory();
    renderTabs();
    setStatus(
      state.isLoggedIn && state.currentWheelId
        ? `Runde „${name}“ vorgemerkt – mit „Speichern“ in der Cloud sichern.`
        : `Runde „${name}“ gespeichert.`,
      'success',
      3500
    );
  }

  function toggleRoundExpand(roundId) {
    state.expandedRoundId = state.expandedRoundId === roundId ? null : roundId;
    renderHistory();
  }

  function copySavedRound(roundId) {
    const round = state.savedRounds.find(r => r.id === roundId);
    if (!round) return;
    const entries = round.entries || [];
    const lines = entries.map((h, i) => `${entries.length - i}. ${h.label} (${h.time})`);
    const text = `${round.name}\n${lines.join('\n')}`;
    navigator.clipboard?.writeText(text).then(() => {
      setStatus(`Runde „${round.name}“ kopiert.`, 'success', 2500);
    }).catch(() => {});
  }

  function deleteSavedRound(roundId) {
    const round = state.savedRounds.find(r => r.id === roundId);
    if (!round) return;
    if (!confirm(`Gespeicherte Runde „${round.name}“ wirklich löschen?`)) return;
    state.savedRounds = state.savedRounds.filter(r => r.id !== roundId);
    if (state.expandedRoundId === roundId) state.expandedRoundId = null;
    state.dirty = true;
    saveLocalDraft();
    renderHistory();
    renderTabs();
  }

  function toggleSound() {
    state.soundEnabled = !state.soundEnabled;
    state.dirty = true;
    saveLocalDraft();
    renderHeaderControls();
  }

  function toggleFocusMode() {
    state.isFocusMode = !state.isFocusMode;
    const shell = el('wheel-tool-shell');
    if (shell) shell.classList.toggle('wheel-focus-mode', state.isFocusMode);
    renderHeaderControls();
    requestAnimationFrame(drawWheel);
  }

  function toggleFullscreen() {
    state.isFullscreen = !state.isFullscreen;
    const shell = el('wheel-tool-shell');
    if (shell) shell.classList.toggle('wheel-is-fullscreen', state.isFullscreen);
    renderHeaderControls();
    requestAnimationFrame(drawWheel);
  }

  function setMobileTab(tab) {
    state.mobileTab = tab;
    renderTabs();
    if (tab === 'wheel') requestAnimationFrame(drawWheel);
  }

  function setDesktopTab(tab) {
    state.desktopTab = tab;
    renderTabs();
  }

  // Cloud API integration (uses existing /api/projects with tool_name = 'wheel')
  async function apiCall(url, options = {}) {
    try {
      const response = await fetch(url, {
        ...options,
        headers: {
          'Content-Type': 'application/json',
          ...(options.headers || {}),
        },
      });
      const data = await response.json();
      return { ok: response.ok, status: response.status, data };
    } catch (e) {
      return { ok: false, data: { error: 'Verbindungsfehler zur Cloud.' } };
    }
  }

  async function refreshCloudList(autoLoadLast = false) {
    if (!state.isLoggedIn) {
      state.savedWheels = [];
      renderCloudBar();
      return;
    }
    const { ok, data } = await apiCall('/api/projects?tool=wheel');
    if (!ok) {
      renderCloudBar();
      return;
    }
    state.savedWheels = Array.isArray(data.projects) ? data.projects : [];
    if (window.LTBCrypto && window.LTBCrypto.isUnlocked()) {
      const mk = window.LTBCrypto.getMasterKey();
      await Promise.all(state.savedWheels.map(async (w) => {
        if (window.LTBCrypto.isEncryptedString(w.project_name)) {
          try {
            w.project_name = await window.LTBCrypto.decryptString(mk, w.project_name);
          } catch (_) {
            w.project_name = '🔒 Verschlüsseltes Drehrad';
          }
        }
      }));
    }
    renderCloudBar();

    if (autoLoadLast && !state.currentWheelId && state.savedWheels.length > 0) {
      const lastId = localStorage.getItem(LAST_WHEEL_ID_KEY);
      if (lastId && state.savedWheels.some(w => w.id === lastId)) {
        await loadWheelById(lastId, true);
      }
    }
  }

  async function loadWheelById(id, silent = false) {
    if (!id) {
      state.currentWheelId = null;
      localStorage.removeItem(LAST_WHEEL_ID_KEY);
      renderCloudBar();
      return;
    }
    const { ok, data } = await apiCall(`/api/projects/${encodeURIComponent(id)}`);
    if (!ok || !data.project) {
      if (!silent) setStatus(data.error || 'Drehrad konnte nicht geladen werden.', 'error');
      return;
    }
    state.currentWheelId = id;
    localStorage.setItem(LAST_WHEEL_ID_KEY, id);
    let plainName = data.project.project_name;
    let plainData = data.project.data_json;
    try {
      if (window.LTBCrypto && window.LTBCrypto.isUnlocked()) {
        const mk = window.LTBCrypto.getMasterKey();
        if (window.LTBCrypto.isEncryptedString(plainName)) {
          plainName = await window.LTBCrypto.decryptString(mk, plainName);
        }
        if (window.LTBCrypto.isEncryptedEnvelope(plainData)) {
          plainData = await window.LTBCrypto.decryptJson(mk, plainData);
        }
      }
    } catch (_) {
      if (!silent) setStatus('Drehrad ist verschlüsselt. Bitte entsperre zuerst deinen E2EE-Tresor.', 'error');
      return;
    }
    applyLoadedPayload(plainName, plainData);
    renderCloudBar();
    if (!silent) setStatus(`Drehrad „${state.title}“ geladen.`, 'success', 2500);
  }

  function createNewWheel() {
    if (state.dirty && !confirm('Es gibt ungespeicherte Änderungen. Neues Drehrad beginnen?')) {
      return;
    }
    state.currentWheelId = null;
    localStorage.removeItem(LAST_WHEEL_ID_KEY);
    state.title = 'Neues Drehrad';
    state.rawText = DEFAULT_ENTRIES.join('\n');
    state.removedKeys.clear();
    state.history = [];
    state.savedRounds = [];
    state.winner = null;
    state.dirty = false;
    syncInputsFromState();
    saveLocalDraft();
    renderAll();
    const nameInput = el('wheel-name-input');
    if (nameInput) {
      nameInput.focus();
      nameInput.select();
    }
  }

  async function saveWheel(saveAsNew = false) {
    if (!state.isLoggedIn) {
      if (typeof openLoginModal === 'function') openLoginModal();
      return;
    }
    const nameInput = el('wheel-name-input');
    let title = nameInput ? nameInput.value.trim() : state.title.trim();

    if (saveAsNew) {
      const suggested = title ? `${title} (Kopie)` : 'Mein Drehrad';
      const prompted = prompt('Name für das neue Drehrad:', suggested);
      if (!prompted || !prompted.trim()) return;
      title = prompted.trim();
    }

    if (!title) {
      setStatus('Bitte gib zuerst einen Namen für das Drehrad ein.', 'error');
      if (nameInput) nameInput.focus();
      return;
    }

    state.title = title;
    const isCreate = saveAsNew || !state.currentWheelId;
    const url = isCreate ? '/api/projects' : `/api/projects/${encodeURIComponent(state.currentWheelId)}`;
    const method = isCreate ? 'POST' : 'PUT';
    const useE2ee = Boolean(window.LTBCrypto && window.LTBCrypto.isUnlocked());
    const masterKey = useE2ee ? window.LTBCrypto.getMasterKey() : null;
    const encTitle = useE2ee ? await window.LTBCrypto.encryptString(masterKey, title) : title;
    const encData = useE2ee
      ? JSON.stringify(await window.LTBCrypto.encryptJson(masterKey, buildDataPayload()))
      : JSON.stringify(buildDataPayload());
    const body = {
      project_name: encTitle,
      data_json: encData,
    };
    if (isCreate) body.tool_name = 'wheel';

    const { ok, data } = await apiCall(url, {
      method,
      body: JSON.stringify(body),
    });

    if (!ok) {
      setStatus(data.error || 'Fehler beim Speichern.', 'error');
      return;
    }

    if (isCreate && data.id) {
      state.currentWheelId = data.id;
      localStorage.setItem(LAST_WHEEL_ID_KEY, data.id);
    }

    state.dirty = false;
    syncInputsFromState();
    saveLocalDraft();
    await refreshCloudList(false);
    renderControlsAndMeta();
    setStatus(isCreate ? `Drehrad „${title}“ gespeichert.` : `Drehrad „${title}“ aktualisiert.`, 'success', 3000);
  }

  async function renameWheel() {
    if (!state.isLoggedIn || !state.currentWheelId) {
      setStatus('Wähle zuerst ein gespeichertes Drehrad aus.', 'error');
      return;
    }
    const current = state.savedWheels.find(w => w.id === state.currentWheelId);
    const prompted = prompt('Neuer Name für das Drehrad:', current ? current.project_name : state.title);
    if (!prompted || !prompted.trim()) return;
    const nextName = prompted.trim();

    const useE2ee = Boolean(window.LTBCrypto && window.LTBCrypto.isUnlocked());
    const encName = useE2ee ? await window.LTBCrypto.encryptString(window.LTBCrypto.getMasterKey(), nextName) : nextName;
    const { ok, data } = await apiCall(`/api/projects/${encodeURIComponent(state.currentWheelId)}`, {
      method: 'PUT',
      body: JSON.stringify({ project_name: encName }),
    });

    if (!ok) {
      setStatus(data.error || 'Fehler beim Umbenennen.', 'error');
      return;
    }

    state.title = nextName;
    syncInputsFromState();
    saveLocalDraft();
    await refreshCloudList(false);
    renderControlsAndMeta();
    setStatus(`Drehrad in „${nextName}“ umbenannt.`, 'success', 3000);
  }

  async function deleteWheel() {
    if (!state.isLoggedIn || !state.currentWheelId) {
      setStatus('Wähle zuerst ein gespeichertes Drehrad aus.', 'error');
      return;
    }
    const targetName = state.title || 'dieses Drehrad';
    if (!confirm(`Möchtest du das Drehrad „${targetName}“ wirklich unwiderruflich löschen?`)) {
      return;
    }
    const { ok, data } = await apiCall(`/api/projects/${encodeURIComponent(state.currentWheelId)}`, {
      method: 'DELETE',
    });
    if (!ok) {
      setStatus(data.error || 'Fehler beim Löschen.', 'error');
      return;
    }

    state.currentWheelId = null;
    localStorage.removeItem(LAST_WHEEL_ID_KEY);
    state.title = 'Mein Drehrad';
    state.rawText = DEFAULT_ENTRIES.join('\n');
    state.removedKeys.clear();
    state.history = [];
    state.savedRounds = [];
    state.winner = null;
    state.dirty = false;
    syncInputsFromState();
    saveLocalDraft();
    await refreshCloudList(false);
    renderAll();
    setStatus(`Drehrad „${targetName}“ wurde gelöscht.`, 'success', 3000);
  }

  // Rendering helpers
  function syncInputsFromState() {
    const textarea = el('wheel-entries-textarea');
    if (textarea && textarea.value !== state.rawText) {
      textarea.value = state.rawText;
    }
    const nameInput = el('wheel-name-input');
    if (nameInput && nameInput.value !== state.title) {
      nameInput.value = state.title;
    }
    const removeCb = el('wheel-remove-auto-cb');
    if (removeCb) removeCb.checked = state.removeWinnerAuto;
  }

  function renderHeaderControls() {
    const soundBtn = el('wheel-sound-btn');
    if (soundBtn) {
      soundBtn.classList.toggle('active', state.soundEnabled);
      soundBtn.setAttribute('aria-pressed', String(state.soundEnabled));
      soundBtn.title = state.soundEnabled ? 'Ton ausschalten' : 'Ton einschalten';
      soundBtn.innerHTML = state.soundEnabled
        ? '<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>'
        : '<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>';
    }

    const focusBtn = el('wheel-focus-btn');
    if (focusBtn) {
      focusBtn.classList.toggle('active', state.isFocusMode);
      focusBtn.setAttribute('aria-pressed', String(state.isFocusMode));
      focusBtn.title = state.isFocusMode ? 'Seitenbereich einblenden' : 'Fokusmodus (nur Drehrad)';
    }

    const fsBtn = el('wheel-fullscreen-btn');
    if (fsBtn) {
      fsBtn.classList.toggle('active', state.isFullscreen);
      fsBtn.setAttribute('aria-pressed', String(state.isFullscreen));
      fsBtn.title = state.isFullscreen ? 'Vollbild beenden' : 'Vollbild aktivieren';
    }
  }

  function renderCloudBar() {
    const loggedInBar = el('wheel-cloud-auth-bar');
    const guestBar = el('wheel-cloud-guest-bar');
    if (loggedInBar) loggedInBar.style.display = state.isLoggedIn ? 'contents' : 'none';
    if (guestBar) guestBar.style.display = state.isLoggedIn ? 'none' : 'flex';

    if (!state.isLoggedIn) return;

    const select = el('wheel-cloud-select');
    if (select) {
      const options = ['<option value="">— Neues / lokales Drehrad —</option>'];
      state.savedWheels.forEach(w => {
        const selected = w.id === state.currentWheelId ? ' selected' : '';
        options.push(`<option value="${escapeHtml(w.id)}"${selected}>${escapeHtml(w.project_name)}</option>`);
      });
      select.innerHTML = options.join('');
    }

    const renameBtn = el('wheel-rename-btn');
    const deleteBtn = el('wheel-delete-btn');
    const saveAsBtn = el('wheel-save-as-btn');
    const hasSelected = Boolean(state.currentWheelId);
    if (renameBtn) renameBtn.disabled = !hasSelected;
    if (deleteBtn) deleteBtn.disabled = !hasSelected;
    if (saveAsBtn) saveAsBtn.style.display = hasSelected ? 'inline-flex' : 'none';
  }

  function renderControlsAndMeta() {
    const parsed = getParsedEntries();
    const active = getActiveEntries();
    const titleEl = el('wheel-active-title');
    const subtitleEl = el('wheel-active-subtitle');
    if (titleEl) {
      titleEl.textContent = state.title + (state.dirty && state.isLoggedIn ? ' *' : '');
    }
    if (subtitleEl) {
      const removed = state.removedKeys.size;
      let text = `${active.length} ${active.length === 1 ? 'Eintrag' : 'Einträge'} aktiv`;
      if (removed > 0) text += ` · ${removed} aus Runde entfernt`;
      subtitleEl.textContent = text;
    }

    const hubBtn = el('wheel-center-hub');
    if (hubBtn) {
      hubBtn.disabled = !state.isSpinning && active.length === 0;
      hubBtn.textContent = state.isSpinning ? 'STOP' : 'DREHEN';
    }

    const spinBtn = el('wheel-spin-btn');
    if (spinBtn) {
      spinBtn.disabled = !state.isSpinning && active.length === 0;
      spinBtn.textContent = state.isSpinning ? 'Jetzt stoppen' : 'Rad drehen';
    }

    const restoreBtn = el('wheel-restore-btn');
    if (restoreBtn) {
      restoreBtn.style.display = state.removedKeys.size > 0 ? 'inline-flex' : 'none';
      restoreBtn.textContent = `Alle ${parsed.length} wiederherstellen`;
    }

    const countEl = el('wheel-entries-count-badge');
    if (countEl) {
      countEl.textContent = `${parsed.length}`;
    }
  }

  function renderWinnerCard() {
    const card = el('wheel-winner-card');
    if (!card) return;
    if (!state.winner) {
      card.style.display = 'none';
      return;
    }
    card.style.display = 'flex';
    const dot = el('wheel-winner-dot');
    const nameEl = el('wheel-winner-name');
    const subEl = el('wheel-winner-sub');
    const removeBtn = el('wheel-winner-remove-btn');
    if (dot) dot.style.backgroundColor = state.winner.color;
    if (nameEl) nameEl.textContent = state.winner.label;
    if (subEl) subEl.textContent = `Gezogen um ${state.winner.time}`;
    if (removeBtn) {
      removeBtn.style.display = state.removedKeys.has(state.winner.key) ? 'none' : 'inline-flex';
    }
  }

  function renderTabs() {
    const stagePanel = el('wheel-stage-panel');
    const editorPanel = el('wheel-editor-panel');
    const entriesPane = el('wheel-entries-pane');
    const historyPane = el('wheel-history-pane');

    if (stagePanel) {
      stagePanel.classList.toggle('wheel-panel-hidden-mobile', !state.isFocusMode && state.mobileTab !== 'wheel');
    }
    if (editorPanel) {
      editorPanel.classList.toggle('wheel-panel-hidden-mobile', state.mobileTab === 'wheel');
    }

    // Mobile tab buttons
    ['wheel', 'entries', 'history'].forEach(tab => {
      const btn = el(`wheel-mobile-tab-${tab}`);
      if (btn) {
        const isActive = state.mobileTab === tab;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-selected', String(isActive));
      }
    });

    // Desktop tab buttons
    ['entries', 'history'].forEach(tab => {
      const btn = el(`wheel-desktop-tab-${tab}`);
      if (btn) {
        const isActive = state.desktopTab === tab;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-selected', String(isActive));
      }
    });

    // Determine visible pane inside editor panel
    const isDesktop = window.innerWidth >= 900;
    const showHistory = isDesktop ? state.desktopTab === 'history' : state.mobileTab === 'history';
    if (entriesPane) entriesPane.style.display = showHistory ? 'none' : 'flex';
    if (historyPane) historyPane.style.display = showHistory ? 'flex' : 'none';

    const parsedCount = getParsedEntries().length;
    const histCount = state.history.length + state.savedRounds.length;
    const mEntries = el('wheel-mobile-tab-entries');
    const mHistory = el('wheel-mobile-tab-history');
    const dEntries = el('wheel-desktop-tab-entries');
    const dHistory = el('wheel-desktop-tab-history');
    if (mEntries) mEntries.textContent = `Einträge (${parsedCount})`;
    if (mHistory) mHistory.textContent = `Verlauf (${histCount})`;
    if (dEntries) dEntries.textContent = `Einträge (${parsedCount})`;
    if (dHistory) dHistory.textContent = `Verlauf (${histCount})`;
  }

  function renderHistory() {
    const listEl = el('wheel-history-list');
    if (listEl) {
      if (state.history.length === 0) {
        listEl.innerHTML = '<div class="wheel-empty-note">Noch keine Einträge gezogen.</div>';
      } else {
        listEl.innerHTML = state.history.map((h, i) => `
          <div class="wheel-history-item">
            <div class="wheel-history-left">
              <span class="wheel-history-dot" style="background-color: ${escapeHtml(h.color || '#0086cb')};"></span>
              <span class="wheel-history-label">${state.history.length - i}. ${escapeHtml(h.label)}</span>
            </div>
            <span class="wheel-history-time">${escapeHtml(h.time || '')}</span>
          </div>
        `).join('');
      }
    }

    const roundsEl = el('wheel-saved-rounds-list');
    if (roundsEl) {
      if (state.savedRounds.length === 0) {
        roundsEl.innerHTML = '<div class="wheel-empty-note">Noch keine Runden archiviert.</div>';
      } else {
        roundsEl.innerHTML = state.savedRounds.map(r => {
          const isOpen = state.expandedRoundId === r.id;
          const entries = Array.isArray(r.entries) ? r.entries : [];
          const bodyHtml = isOpen
            ? `<div class="wheel-saved-round-entries">${entries.map((e, i) => `<div>${entries.length - i}. ${escapeHtml(e.label)} <span style="opacity:0.7;">(${escapeHtml(e.time || '')})</span></div>`).join('')}</div>`
            : '';
          return `
            <div class="wheel-saved-round-card">
              <div class="wheel-saved-round-head">
                <button type="button" class="wheel-mini-btn" style="flex:1; justify-content:flex-start; border:none; padding-left:0.2rem;"
                  onclick="window.wheelTool.toggleRoundExpand('${escapeHtml(r.id)}')">
                  <strong>${escapeHtml(r.name)}</strong>
                  <span style="opacity:0.7;">(${entries.length})</span>
                </button>
                <div style="display:flex; gap:0.25rem;">
                  <button type="button" class="wheel-mini-btn" title="Kopieren" onclick="window.wheelTool.copySavedRound('${escapeHtml(r.id)}')">Kopieren</button>
                  <button type="button" class="wheel-mini-btn wheel-btn-danger" title="Löschen" onclick="window.wheelTool.deleteSavedRound('${escapeHtml(r.id)}')">×</button>
                </div>
              </div>
              ${bodyHtml}
            </div>
          `;
        }).join('');
      }
    }
  }

  function renderAll() {
    renderHeaderControls();
    renderCloudBar();
    renderControlsAndMeta();
    renderWinnerCard();
    renderTabs();
    renderHistory();
    drawWheel();
  }

  function init() {
    if (state.initialized) return;
    state.initialized = true;

    loadLocalDraft();

    const textarea = el('wheel-entries-textarea');
    if (textarea) {
      textarea.value = state.rawText;
      textarea.addEventListener('input', () => {
        state.rawText = textarea.value;
        state.dirty = true;
        saveLocalDraft();
        renderControlsAndMeta();
        renderTabs();
        drawWheel();
      });
    }

    const nameInput = el('wheel-name-input');
    if (nameInput) {
      nameInput.value = state.title;
      nameInput.addEventListener('input', () => {
        state.title = nameInput.value;
        state.dirty = true;
        saveLocalDraft();
        renderControlsAndMeta();
      });
    }

    const removeCb = el('wheel-remove-auto-cb');
    if (removeCb) {
      removeCb.checked = state.removeWinnerAuto;
      removeCb.addEventListener('change', () => {
        state.removeWinnerAuto = removeCb.checked;
        state.dirty = true;
        saveLocalDraft();
      });
    }

    const cloudSelect = el('wheel-cloud-select');
    if (cloudSelect) {
      cloudSelect.addEventListener('change', () => {
        const nextId = cloudSelect.value;
        if (!nextId) {
          state.currentWheelId = null;
          localStorage.removeItem(LAST_WHEEL_ID_KEY);
          renderCloudBar();
          return;
        }
        loadWheelById(nextId);
      });
    }

    const roundInput = el('wheel-round-name-input');
    if (roundInput && !roundInput.value) {
      roundInput.value = `Runde ${new Date().toLocaleDateString('de-DE')}`;
    }

    const wrap = el('wheel-canvas-wrap');
    if (wrap && typeof ResizeObserver !== 'undefined') {
      state.resizeObserver = new ResizeObserver(() => drawWheel());
      state.resizeObserver.observe(wrap);
    }

    window.addEventListener('resize', () => {
      renderTabs();
      drawWheel();
    });

    // If cloud-sync already knew the user was logged in before init()
    if (typeof currentUser !== 'undefined' && currentUser) {
      state.isLoggedIn = true;
      refreshCloudList(true);
    }

    renderAll();
  }

  function onActivate() {
    init();
    if (state.isLoggedIn) {
      refreshCloudList(false);
    }
    requestAnimationFrame(() => {
      renderTabs();
      drawWheel();
    });
  }

  function onAuthChanged(isLoggedIn) {
    state.isLoggedIn = Boolean(isLoggedIn);
    if (state.isLoggedIn) {
      refreshCloudList(true);
    } else {
      state.savedWheels = [];
      state.currentWheelId = null;
      renderCloudBar();
    }
  }

  window.wheelTool = {
    init,
    onActivate,
    onAuthChanged,
    startSpin,
    stopNow,
    handleHubClick,
    removeWinnerFromRound,
    closeWinnerCard,
    restoreRemovedEntries,
    shuffleEntries,
    sortEntries,
    deduplicateEntries,
    clearEntries,
    copyHistory,
    clearHistory,
    saveCurrentRound,
    toggleRoundExpand,
    copySavedRound,
    deleteSavedRound,
    toggleSound,
    toggleFocusMode,
    toggleFullscreen,
    setMobileTab,
    setDesktopTab,
    createNewWheel,
    saveWheel,
    renameWheel,
    deleteWheel,
  };
})();
