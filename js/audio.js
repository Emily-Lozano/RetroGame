// =============================================================
// Background music engine.
// All melodies are derived from public-domain material (Russian folk
// songs in the Korobeiniki / Kalinka tradition + Grieg's "In the Hall
// of the Mountain King" for the menu) and synthesized on the fly via
// the Web Audio API — no audio files are shipped.
//
// Each song lives in SONGS and specifies tempo, waveform, optional bass
// doubling, and a sequence of [pitch, beats] pairs (null pitch = rest).
// Beats are scaled to seconds by the per-song bpm.
// =============================================================

const NOTE_HZ = {
  A2: 110.00, B2: 123.47,
  C3: 130.81, D3: 146.83, E3: 164.81, F3: 174.61, G3: 196.00, A3: 220.00, B3: 246.94,
  C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392.00, A4: 440.00, B4: 493.88,
  C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, G5: 783.99, A5: 880.00, B5: 987.77,
  C6: 1046.50, D6: 1174.66, E6: 1318.51,
};

// ---------- Korobeiniki (the canonical Tetris melody) ----------
const KOROBEINIKI = [
  ['E5', 1.0], ['B4', 0.5], ['C5', 0.5],
  ['D5', 1.0], ['C5', 0.5], ['B4', 0.5],
  ['A4', 1.0], ['A4', 0.5], ['C5', 0.5],
  ['E5', 1.0], ['D5', 0.5], ['C5', 0.5],
  ['B4', 1.5], ['C5', 0.5],
  ['D5', 1.0], ['E5', 1.0],
  ['C5', 1.0], ['A4', 1.0],
  ['A4', 1.0], [null, 1.0],
  ['D5', 1.5], ['F5', 0.5],
  ['A5', 1.0], ['G5', 0.5], ['F5', 0.5],
  ['E5', 1.5], ['C5', 0.5],
  ['E5', 1.0], ['D5', 0.5], ['C5', 0.5],
  ['B4', 1.0], ['B4', 0.5], ['C5', 0.5],
  ['D5', 1.0], ['E5', 1.0],
  ['C5', 1.0], ['A4', 1.0],
  ['A4', 1.0], [null, 1.0],
];

// ---------- "In the Hall of the Mountain King" (Grieg, 1875) ----------
// Slow, mysterious, climbs in octaves. Used for the menu.
const MOUNTAIN_KING = [
  ['A3', 0.5], ['B3', 0.5], ['C4', 0.5], ['D4', 0.5],
  ['E4', 0.5], ['C4', 0.5], ['E4', 1.0],
  ['D4', 0.5], ['B3', 0.5], ['D4', 0.5], ['A3', 0.5],
  ['B3', 1.5], [null, 0.5],

  ['A3', 0.5], ['B3', 0.5], ['C4', 0.5], ['D4', 0.5],
  ['E4', 0.5], ['C4', 0.5], ['E4', 1.0],
  ['D4', 0.5], ['F4', 0.5], ['E4', 1.5], [null, 0.5],

  ['A4', 0.5], ['B4', 0.5], ['C5', 0.5], ['D5', 0.5],
  ['E5', 0.5], ['C5', 0.5], ['E5', 1.0],
  ['D5', 0.5], ['B4', 0.5], ['D5', 0.5], ['A4', 0.5],
  ['B4', 1.5], [null, 0.5],

  ['A4', 0.5], ['B4', 0.5], ['C5', 0.5], ['D5', 0.5],
  ['E5', 0.5], ['C5', 0.5], ['E5', 1.0],
  ['D5', 0.5], ['F5', 0.5], ['E5', 1.5], [null, 0.5],
];

// ---------- Beginner: gentle Russian folk-style melody, A minor ----------
// Loosely modeled on the slow lyrical sections of Korobeiniki/Kalinka,
// stripped down so the player can focus on placements.
const BEGINNER_THEME = [
  ['A4', 1.0], ['C5', 1.0], ['E5', 1.0], ['C5', 1.0],
  ['D5', 1.0], ['B4', 1.0], ['A4', 2.0],
  ['G4', 1.0], ['B4', 1.0], ['D5', 1.0], ['B4', 1.0],
  ['C5', 1.0], ['A4', 1.0], ['G4', 2.0],

  ['A4', 1.0], ['C5', 1.0], ['E5', 1.0], ['G5', 1.0],
  ['F5', 1.0], ['E5', 1.0], ['D5', 1.0], ['C5', 1.0],
  ['B4', 2.0], ['A4', 2.0],
  [null, 1.0],
];

const SONGS = {
  menu: {
    notes: MOUNTAIN_KING,
    bpm: 100,
    waveform: 'triangle',
    bassWaveform: null,
    masterScale: 0.85,
  },
  beginner: {
    notes: BEGINNER_THEME,
    bpm: 110,
    waveform: 'triangle',
    bassWaveform: null,
    masterScale: 0.95,
  },
  intermediate: {
    notes: KOROBEINIKI,
    bpm: 144,
    waveform: 'square',
    bassWaveform: null,
    masterScale: 1.0,
  },
  expert: {
    notes: KOROBEINIKI,
    bpm: 184,
    waveform: 'square',
    bassWaveform: 'sawtooth', // grittier bass octave doubles each note
    masterScale: 1.05,
  },
};

class TetrisMusic {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this.volume = 0.5;
    this.playing = false;
    this.activeOscs = new Set();
    this.loopTimeout = null;
    this.currentSong = null;
  }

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

  // Switch to a new song and (re)start playback.
  async play(songKey) {
    if (!SONGS[songKey]) { console.warn('[music] unknown song', songKey); return; }
    if (this.currentSong === songKey && this.playing) return;
    this.stop();
    this.currentSong = songKey;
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

  scheduleLoop() {
    if (!this.playing || !this.ctx || !this.currentSong) return;
    const song = SONGS[this.currentSong];
    const beat = 60 / song.bpm;
    let when = this.ctx.currentTime + 0.05;
    const startedAt = when;
    for (const [pitch, beats] of song.notes) {
      const dur = beats * beat;
      if (pitch) this.playNote(pitch, when, dur * 0.92, song);
      when += dur;
    }
    const totalSeconds = when - startedAt;
    this.loopTimeout = setTimeout(() => this.scheduleLoop(), totalSeconds * 1000);
  }

  playNote(name, when, duration, song) {
    const freq = NOTE_HZ[name];
    if (!freq) return;
    this.scheduleVoice(freq, when, duration, song.waveform, 0.55 * song.masterScale, 0.40 * song.masterScale);
    if (song.bassWaveform) {
      // octave-down bass at lower amplitude — gives the expert song its weight
      this.scheduleVoice(freq / 2, when, duration, song.bassWaveform, 0.32, 0.22);
    }
  }

  scheduleVoice(freq, when, duration, waveform, peak, sustain) {
    const osc = this.ctx.createOscillator();
    osc.type = waveform;
    osc.frequency.value = freq;
    const env = this.ctx.createGain();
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
