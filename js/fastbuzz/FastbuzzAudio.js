// js/fastbuzz/FastbuzzAudio.js
(function () {
    const MUTE_KEY = "lerntoolbox_fastbuzz_muted";
    let audioCtx = null;
    let muted = localStorage.getItem(MUTE_KEY) === "1";

    function ensureContext() {
        if (muted) return null;
        try {
            if (!audioCtx) {
                const Ctx = window.AudioContext || window.webkitAudioContext;
                if (!Ctx) return null;
                audioCtx = new Ctx();
            }
            if (audioCtx.state === "suspended") {
                audioCtx.resume().catch(() => {});
            }
            return audioCtx;
        } catch {
            return null;
        }
    }

    function playTone(freq, duration = 0.12, type = "sine", gainVal = 0.14, delay = 0) {
        const ctx = ensureContext();
        if (!ctx) return;
        try {
            const now = ctx.currentTime + delay;
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = type;
            osc.frequency.setValueAtTime(freq, now);
            gain.gain.setValueAtTime(0.001, now);
            gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.015);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(now);
            osc.stop(now + duration + 0.02);
        } catch {}
    }

    window.FastbuzzAudio = {
        isMuted() {
            return muted;
        },
        setMuted(val) {
            muted = Boolean(val);
            localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
            return muted;
        },
        toggleMute() {
            return this.setMuted(!muted);
        },
        playJoin() {
            playTone(523.25, 0.09, "triangle", 0.12, 0);
            playTone(659.25, 0.14, "triangle", 0.12, 0.07);
        },
        playTick(urgent = false) {
            playTone(urgent ? 880 : 660, 0.06, "sine", urgent ? 0.14 : 0.07, 0);
        },
        playLock() {
            playTone(440, 0.1, "triangle", 0.1, 0);
        },
        playReveal(isCorrect) {
            if (isCorrect) {
                playTone(523.25, 0.1, "triangle", 0.15, 0);
                playTone(659.25, 0.1, "triangle", 0.15, 0.09);
                playTone(783.99, 0.22, "triangle", 0.16, 0.18);
            } else {
                playTone(311.13, 0.16, "sawtooth", 0.09, 0);
                playTone(261.63, 0.24, "sawtooth", 0.09, 0.14);
            }
        },
        playLeaderboard() {
            playTone(440, 0.1, "triangle", 0.12, 0);
            playTone(554.37, 0.1, "triangle", 0.12, 0.09);
            playTone(659.25, 0.18, "triangle", 0.13, 0.18);
        },
        playPodium() {
            const notes = [523.25, 659.25, 783.99, 1046.5];
            notes.forEach((n, idx) => playTone(n, 0.22, "triangle", 0.16, idx * 0.11));
        }
    };
})();
