/* ============================================================
   THE PEWPEW WORK GAME — procedural WebAudio sound effects
   No audio files: every pew is synthesized on the fly.
   ============================================================ */
const SFX = (() => {
  let ctx = null, master = null, muted = false;

  function ensure() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.32;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return true;
  }

  function noiseBuffer(dur) {
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  // one enveloped oscillator
  function tone({ type = 'square', f0 = 440, f1 = null, dur = 0.1, vol = 0.5, delay = 0 }) {
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t0);
    if (f1 !== null) osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  function noise({ dur = 0.3, vol = 0.5, fStart = 4000, fEnd = 300, delay = 0, type = 'lowpass' }) {
    const t0 = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(dur);
    const filt = ctx.createBiquadFilter();
    filt.type = type;
    filt.frequency.setValueAtTime(fStart, t0);
    filt.frequency.exponentialRampToValueAtTime(Math.max(40, fEnd), t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filt).connect(g).connect(master);
    src.start(t0);
  }

  const guard = (fn) => (...args) => { if (muted || !ensure()) return; try { fn(...args); } catch (e) {} };

  return {
    init() { ensure(); },
    toggleMute() { muted = !muted; return muted; },
    isMuted() { return muted; },

    // size 0..1 — bigger guns sound deeper
    pew: guard((size = 0.3) => {
      const base = 1500 - size * 900;
      tone({ type: 'square', f0: base, f1: base * 0.22, dur: 0.1 + size * 0.1, vol: 0.32 });
      tone({ type: 'sawtooth', f0: base * 1.5, f1: base * 0.3, dur: 0.07 + size * 0.08, vol: 0.12 });
    }),

    hitMe: guard(() => {
      noise({ dur: 0.18, vol: 0.5, fStart: 3000, fEnd: 200 });
      tone({ type: 'sine', f0: 180, f1: 50, dur: 0.22, vol: 0.5 });
    }),

    hitThem: guard(() => {
      noise({ dur: 0.1, vol: 0.22, fStart: 5000, fEnd: 1200 });
      tone({ type: 'triangle', f0: 700, f1: 300, dur: 0.08, vol: 0.18 });
    }),

    shield: guard(() => {
      tone({ type: 'triangle', f0: 900, f1: 1600, dur: 0.12, vol: 0.3 });
      tone({ type: 'sine', f0: 1800, f1: 2400, dur: 0.1, vol: 0.12, delay: 0.02 });
    }),

    boom: guard((big = false) => {
      const k = big ? 1.6 : 1;
      noise({ dur: 0.7 * k, vol: 0.8, fStart: 5000, fEnd: 60 });
      tone({ type: 'sine', f0: 140, f1: 28, dur: 0.7 * k, vol: 0.8 });
      if (big) noise({ dur: 1.1, vol: 0.4, fStart: 1200, fEnd: 50, delay: 0.12 });
    }),

    pickup: guard(() => {
      [620, 830, 1240].forEach((f, i) => tone({ type: 'triangle', f0: f, dur: 0.09, vol: 0.25, delay: i * 0.07 }));
    }),

    levelUp: guard(() => {
      [392, 523, 659, 784, 1046].forEach((f, i) =>
        tone({ type: 'triangle', f0: f, dur: 0.16, vol: 0.3, delay: i * 0.11 }));
    }),

    victory: guard(() => {
      [523, 659, 784, 1046, 784, 1046].forEach((f, i) =>
        tone({ type: 'square', f0: f, dur: 0.18, vol: 0.16, delay: i * 0.14 }));
    }),

    defeat: guard(() => {
      [392, 370, 349, 311].forEach((f, i) =>
        tone({ type: 'sawtooth', f0: f, dur: 0.3, vol: 0.16, delay: i * 0.22 }));
    }),

    deny: guard(() => {
      tone({ type: 'square', f0: 130, dur: 0.1, vol: 0.25 });
      tone({ type: 'square', f0: 110, dur: 0.16, vol: 0.25, delay: 0.12 });
    }),

    ui: guard(() => {
      tone({ type: 'sine', f0: 850, f1: 1050, dur: 0.05, vol: 0.12 });
    }),

    buy: guard(() => {
      [880, 1100, 1320, 1760].forEach((f, i) => tone({ type: 'triangle', f0: f, dur: 0.1, vol: 0.22, delay: i * 0.08 }));
    })
  };
})();
