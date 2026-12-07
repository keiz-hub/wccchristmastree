/* ==========================================================================
   Soft background music (off by default) + tiny chimes.
   Uses an original, generated "music box" so there is nothing to license.
   If TREE_CONFIG.MUSIC_URL is set, that file is played instead.
   ========================================================================== */

export function createAudio({ musicUrl = '' } = {}) {
  let ctx = null;
  let master = null;
  let send = null;
  let timer = null;
  let on = false;
  let el = null;
  let step = 0;
  let nextT = 0;

  const CHORDS = [
    [261.63, 329.63, 392.0, 523.25], // C
    [220.0, 261.63, 329.63, 440.0],  // Am
    [174.61, 220.0, 261.63, 349.23], // F
    [196.0, 246.94, 293.66, 392.0],  // G
  ];
  const PATTERN = [0, 1, 2, 3, 2, 1, 2, 1];
  const MELODY = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];

  function init() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 4200;
    master.connect(lp).connect(ctx.destination);

    // soft echo for shimmer
    send = ctx.createGain();
    send.gain.value = 0.32;
    const delay = ctx.createDelay(1);
    delay.delayTime.value = 0.36;
    const fb = ctx.createGain();
    fb.gain.value = 0.34;
    send.connect(delay);
    delay.connect(fb).connect(delay);
    delay.connect(master);
  }

  function note(freq, when, dur = 1.6, vel = 0.5) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.linearRampToValueAtTime(vel, when + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    g.connect(master);
    g.connect(send);
    const o1 = ctx.createOscillator();
    o1.type = 'sine';
    o1.frequency.value = freq;
    const o2 = ctx.createOscillator(); // bell-like inharmonic partial
    o2.type = 'sine';
    o2.frequency.value = freq * 2.76;
    const g2 = ctx.createGain();
    g2.gain.value = 0.12;
    o1.connect(g);
    o2.connect(g2).connect(g);
    o1.start(when); o2.start(when);
    o1.stop(when + dur + 0.05); o2.stop(when + dur + 0.05);
  }

  function schedule() {
    const BEAT = 0.52;
    while (nextT < ctx.currentTime + 0.9) {
      const chord = CHORDS[Math.floor(step / 8) % CHORDS.length];
      const idx = PATTERN[step % 8];
      note(chord[idx] * 2, nextT, 1.8, 0.32);
      if (step % 8 === 0) note(chord[0] / 2, nextT, 3.2, 0.2);
      if (step % 4 === 2 && Math.random() < 0.55) {
        note(MELODY[Math.floor(Math.random() * MELODY.length)], nextT + BEAT * 0.5, 2.2, 0.26);
      }
      nextT += BEAT;
      step += 1;
    }
  }

  async function start() {
    if (musicUrl) {
      if (!el) { el = new Audio(musicUrl); el.loop = true; el.volume = 0.35; }
      await el.play();
      return;
    }
    init();
    await ctx.resume();
    nextT = ctx.currentTime + 0.15;
    schedule();
    timer = setInterval(schedule, 250);
    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.setTargetAtTime(0.5, ctx.currentTime, 0.4);
  }

  function stop() {
    if (musicUrl) { el?.pause(); return; }
    if (!ctx) return;
    master.gain.setTargetAtTime(0, ctx.currentTime, 0.2);
    clearInterval(timer);
    timer = null;
  }

  return {
    isOn: () => on,
    async toggle() {
      if (on) { on = false; stop(); return false; }
      try { await start(); on = true; } catch (err) { console.warn('Audio blocked', err); on = false; }
      return on;
    },
    /** A short rising chime, only when sound is on. */
    chime() {
      if (!on || musicUrl || !ctx) return;
      const t = ctx.currentTime + 0.02;
      [659.25, 783.99, 1046.5].forEach((f, i) => note(f, t + i * 0.09, 1.4, 0.38));
    },
  };
}
