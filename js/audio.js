// =============================================================
// Background music — Korobeiniki ("Tetris Theme A").
// The melody is a 19th-century Russian folk song in the public domain.
// We synthesize it on the fly with the Web Audio API (square-wave
// oscillator + simple amplitude envelope) so no audio file is shipped.
// =============================================================

const NOTE_HZ = {
  A3: 220.00, B3: 246.94,
  C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392.00, A4: 440.00, B4: 493.88,
  C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, G5: 783.99, A5: 880.00, B5: 987.77,
  C6: 1046.50,
};

// Theme notated as [pitch, beats]. `null` pitch = rest. Beats are
// scaled to seconds by the bpm in TetrisMusic.
const TETRIS_THEME = [
  // -------- Phrase A --------
  ['E5', 1.0], ['B4', 0.5], ['C5', 0.5],
  ['D5', 1.0], ['C5', 0.5], ['B4', 0.5],
  ['A4', 1.0], ['A4', 0.5], ['C5', 0.5],
  ['E5', 1.0], ['D5', 0.5], ['C5', 0.5],
  ['B4', 1.5], ['C5', 0.5],
  ['D5', 1.0], ['E5', 1.0],
  ['C5', 1.0], ['A4', 1.0],
  ['A4', 1.0], [null,  1.0],
  // -------- Phrase B --------
  ['D5', 1.5], ['F5', 0.5],
  ['A5', 1.0], ['G5', 0.5], ['F5', 0.5],
  ['E5', 1.5], ['C5', 0.5],
  ['E5', 1.0], ['D5', 0.5], ['C5', 0.5],
  ['B4', 1.0], ['B4', 0.5], ['C5', 0.5],
  ['D5', 1.0], ['E5', 1.0],
  ['C5', 1.0], ['A4', 1.0],
  ['A4', 1.0], [null,  1.0],
];

class TetrisMusic {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this.volume = 0.5;        // 0..1
    this.bpm = 144;           // tempo
    this.playing = false;
    this.activeOscs = new Set();
    this.loopTimeout = null;
  }

  // AudioContext can only be created/resumed inside a user-gesture handler.
  // resume() is async; await it so the context is running before we
  // schedule notes (otherwise the first batch can be silently dropped).
  async ensureContext() {
    if (!this.ctx) {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) { console.warn('[music] Web Audio not supported'); return false; }
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      try { await this.ctx.resume(); }
      catch (e) { console.warn('[music] resume failed', e); return false; }
    }
    return this.ctx.state === 'running';
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume;
  }

  setMuted(m) {
    this.muted = !!m;
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume;
  }

  async start() {
    if (this.playing) return;
    const ok = await this.ensureContext();
    if (!ok) return;
    this.playing = true;
    this.scheduleLoop();
  }

  stop() {
    this.playing = false;
    if (this.loopTimeout) { clearTimeout(this.loopTimeout); this.loopTimeout = null; }
    for (const osc of this.activeOscs) { try { osc.stop(); } catch (e) {} }
    this.activeOscs.clear();
  }

  // Schedule one full pass of the theme, then chain another via setTimeout.
  scheduleLoop() {
    if (!this.playing || !this.ctx) return;
    const beat = 60 / this.bpm; // seconds per beat
    let when = this.ctx.currentTime + 0.05;
    const startedAt = when;
    for (const [pitch, beats] of TETRIS_THEME) {
      const dur = beats * beat;
      if (pitch) this.playNote(pitch, when, dur * 0.92);
      when += dur;
    }
    const totalSeconds = when - startedAt;
    this.loopTimeout = setTimeout(() => this.scheduleLoop(), totalSeconds * 1000);
  }

  playNote(name, when, duration) {
    const freq = NOTE_HZ[name];
    if (!freq) return;
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.value = freq;

    // Simple AD envelope so the chiptune doesn't click.
    const env = this.ctx.createGain();
    const peak = 0.55;
    const sustain = 0.40;
    env.gain.setValueAtTime(0, when);
    env.gain.linearRampToValueAtTime(peak,    when + 0.006);
    env.gain.linearRampToValueAtTime(sustain, when + 0.04);
    env.gain.setValueAtTime(sustain,          when + Math.max(duration - 0.03, 0.05));
    env.gain.linearRampToValueAtTime(0,       when + duration);

    osc.connect(env);
    env.connect(this.master);
    osc.start(when);
    osc.stop(when + duration + 0.02);
    this.activeOscs.add(osc);
    osc.onended = () => this.activeOscs.delete(osc);
  }
}

window.TetrisMusic = TetrisMusic;
