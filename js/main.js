// =============================================================
// Top-level glue: screens, scoring, round flow, input, peripherals.
// =============================================================

const THEMES = ['classic', 'neon', 'forest', 'sunset', 'mono'];

// Per-difficulty drop speeds. `base` is the starting gravity interval (ms);
// `min` is the floor it can be sped up to as the player clears lines.
const DROP_SPEEDS = {
  beginner:     { base: 1400, min: 350 },
  intermediate: { base: 1000, min: 280 },
  expert:       { base:  700, min: 200 },
};

const Game = {
  screen: 'menu',
  paused: false,
  round: 1,
  themeIdx: 0,
  difficulty: 'intermediate',
  match: { human: 0, ai: 0 },

  human: null,
  aiBoard: null,
  ai: null,
  bag: null,

  hand: null,
  microbit: null,
  music: null,

  cameraOn: false,
  microbitOn: false,

  loopHandle: null,
  lastTick: 0,
  softDropHeld: false,
  softDropAccum: 0,

  // ===== Screen routing =====
  show(name) {
    this.screen = name;
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    const el = document.getElementById('screen-' + name);
    if (el) el.classList.add('active');
  },

  showOverlay(name, on) {
    const el = document.getElementById('screen-' + name);
    if (!el) return;
    el.classList.toggle('active', on);
  },

  // ===== Round flow =====
  startRound() {
    if (!this.human) {
      this.bag = new PieceBag();
      this.human = new Tetris(document.getElementById('board-human'), this.bag);
      this.aiBoard = new Tetris(document.getElementById('board-ai'), this.bag);
      this.ai = new TetrisAI(this.aiBoard, this.difficulty);
    } else {
      // Reset the shared bag BEFORE the boards so their first spawn
      // both pull piece #0 from the same fresh queue.
      this.bag.reset();
      this.ai.setDifficulty(this.difficulty);
      this.ai.reset();
    }
    // Apply difficulty-specific drop speeds, then reset both boards so
    // their dropInterval picks up the new base.
    const speed = DROP_SPEEDS[this.difficulty];
    this.human.baseDropInterval = speed.base;
    this.human.minDropInterval = speed.min;
    this.aiBoard.baseDropInterval = speed.base;
    this.aiBoard.minDropInterval = speed.min;
    this.human.reset();
    this.aiBoard.reset();
    this.human.syncMode = true;
    this.aiBoard.syncMode = true;
    this.paused = false;
    this.show('game');
    if (this.music) this.music.play(this.difficulty);
    document.getElementById('hud-round').textContent = this.round;
    document.getElementById('hud-theme').textContent = (THEMES[this.themeIdx] || 'classic').toUpperCase();
    document.getElementById('hud-ai-diff').textContent = AI_DIFFICULTY[this.difficulty].label;
    this.refreshHud();
    this.startLoop();
  },

  endRound() {
    this.stopLoop();
    if (this.music) this.music.stop(); // let win/lose jingles breathe
    const humanLost = this.human.gameOver;
    const aiLost = this.aiBoard.gameOver;

    let title = 'ROUND OVER', detail = '—';
    if (humanLost && !aiLost) {
      this.match.ai += 1;
      title = 'AI WINS THE ROUND';
      detail = 'Your board topped out.';
      if (this.microbit) this.microbit.beepLose();
    } else if (aiLost && !humanLost) {
      this.match.human += 1;
      title = 'YOU WIN THE ROUND';
      detail = 'AI topped out first.';
      if (this.microbit) this.microbit.beepWin();
    } else {
      title = 'DRAW';
      detail = 'Both boards topped out simultaneously.';
    }
    document.getElementById('roundend-title').textContent = title;
    document.getElementById('roundend-detail').textContent = detail;
    document.getElementById('end-match-human').textContent = this.match.human;
    document.getElementById('end-match-ai').textContent = this.match.ai;
    this.showOverlay('roundend', true);
  },

  nextRound() {
    this.showOverlay('roundend', false);
    this.round += 1;
    // rotate theme
    this.themeIdx = (this.themeIdx + 1) % THEMES.length;
    document.body.dataset.theme = THEMES[this.themeIdx];
    if (this.microbit) this.microbit.beepTheme();
    this.startRound();
  },

  endMatch() {
    this.showOverlay('roundend', false);
    this.show('menu');
    this.refreshMenu();
    if (this.music) this.music.play('menu');
    document.getElementById('btn-end-game').hidden = (this.match.human === 0 && this.match.ai === 0);
  },

  refreshMenu() {
    document.getElementById('menu-score-human').textContent = this.match.human;
    document.getElementById('menu-score-ai').textContent = this.match.ai;
    document.getElementById('menu-round').textContent = this.round;
  },

  refreshHud() {
    document.getElementById('hud-human-score').textContent = this.human.score;
    document.getElementById('hud-human-lines').textContent = this.human.lines;
    document.getElementById('hud-ai-score').textContent = this.aiBoard.score;
    document.getElementById('hud-ai-lines').textContent = this.aiBoard.lines;
    document.getElementById('hud-match-human').textContent = this.match.human;
    document.getElementById('hud-match-ai').textContent = this.match.ai;
  },

  // ===== Game loop =====
  startLoop() {
    this.lastTick = performance.now();
    const tick = (now) => {
      this.loopHandle = requestAnimationFrame(tick);
      const dt = now - this.lastTick;
      this.lastTick = now;
      if (this.paused) return;

      // soft-drop hold from camera
      if (this.softDropHeld) {
        this.softDropAccum += dt;
        if (this.softDropAccum >= 50) { // ~20 cells/sec while held
          this.softDropAccum = 0;
          this.human.softDrop();
        }
      }

      const humanCleared = this.human.update(dt);
      const aiCleared = this.aiBoard.update(dt);
      this.ai.update(dt);

      // Sync pacing: once both boards have locked their piece, release them together.
      if (this.human.awaitingPeer && this.aiBoard.awaitingPeer) {
        this.human.releaseSpawn();
        this.aiBoard.releaseSpawn();
      }

      if ((humanCleared || aiCleared) && this.microbit) {
        this.microbit.beepRowClear();
      }

      this.human.draw();
      this.aiBoard.draw();
      this.refreshHud();

      if (this.human.gameOver || this.aiBoard.gameOver) {
        this.endRound();
      }
    };
    this.loopHandle = requestAnimationFrame(tick);
  },

  stopLoop() {
    if (this.loopHandle) cancelAnimationFrame(this.loopHandle);
    this.loopHandle = null;
  },

  // ===== Pause =====
  togglePause() {
    if (this.screen !== 'game') return;
    this.paused = !this.paused;
    this.showOverlay('pause', this.paused);
  },

  // ===== Peripherals =====
  async enableCamera() {
    if (this.cameraOn) return;
    if (!this.hand) {
      this.hand = new HandTracker({
        video: document.getElementById('cam-feed'),
        overlay: document.getElementById('cam-overlay'),
        onMove:     (d) => { if (!this.paused && this.human) this.human.move(d); },
        onRotate:   (d) => { if (!this.paused && this.human) this.human.rotate(d); },
        onSoftDrop: (on) => { this.softDropHeld = on; },
        onHardDrop: ()   => { if (!this.paused && this.human) this.human.hardDrop(); },
        onDebug:    (s) => { document.getElementById('cam-debug').textContent = s; },
      });
    }
    try {
      await this.hand.start();
      this.cameraOn = true;
      const pill = document.getElementById('status-camera');
      pill.textContent = 'Camera: on';
      pill.classList.remove('off'); pill.classList.add('on');
    } catch (e) {
      alert('Camera failed: ' + e.message);
    }
  },

  async enableMicrobit() {
    if (this.microbitOn) return;
    if (!this.microbit) {
      this.microbit = new MicrobitBridge({
        onShake: () => this.togglePause(),
        onConnect: () => {
          const pill = document.getElementById('status-microbit');
          pill.textContent = 'Micro:bit: on';
          pill.classList.remove('off'); pill.classList.add('on');
          this.microbitOn = true;
        },
        onDisconnect: () => {
          const pill = document.getElementById('status-microbit');
          pill.textContent = 'Micro:bit: off';
          pill.classList.remove('on'); pill.classList.add('off');
          this.microbitOn = false;
        },
        onLog: (s) => console.log('[microbit]', s),
      });
    }
    if (!this.microbit.isSupported()) {
      alert('Web Serial not supported. Use Chrome or Edge over HTTPS or localhost.');
      return;
    }
    await this.microbit.connect();
  },
};

// ===== DOM wiring =====
window.addEventListener('DOMContentLoaded', () => {
  document.getElementById('btn-connect-camera').onclick = () => Game.enableCamera();
  document.getElementById('btn-connect-microbit').onclick = () => Game.enableMicrobit();
  document.getElementById('btn-start-round').onclick = () => Game.startRound();

  document.querySelectorAll('.diff-btn').forEach(btn => {
    btn.onclick = () => {
      Game.difficulty = btn.dataset.level;
      document.querySelectorAll('.diff-btn').forEach(b => b.classList.toggle('active', b === btn));
    };
  });

  document.getElementById('btn-end-game').onclick = () => {
    Game.match = { human: 0, ai: 0 };
    Game.round = 1;
    Game.themeIdx = 0;
    document.body.dataset.theme = THEMES[0];
    Game.refreshMenu();
    document.getElementById('btn-end-game').hidden = true;
  };

  document.getElementById('btn-resume').onclick = () => Game.togglePause();
  document.getElementById('btn-quit').onclick = () => {
    Game.paused = false;
    Game.showOverlay('pause', false);
    Game.stopLoop();
    if (Game.music) Game.music.play('menu');
    Game.show('menu');
    Game.refreshMenu();
  };

  document.getElementById('btn-next-round').onclick = () => Game.nextRound();
  document.getElementById('btn-end-match').onclick = () => Game.endMatch();

  // Music controls. AudioContext can only be created from a user gesture,
  // so we instantiate the music engine lazily on first interaction.
  Game.music = new TetrisMusic();

  // Both the menu and the pause overlay get their own pair of controls.
  // They mirror each other through a single state held by Game.music, so
  // a change in either place updates the other.
  const audioControls = [
    { mute: 'audio-mute',       vol: 'audio-volume',       tag: 'audio-vol-tag' },
    { mute: 'pause-audio-mute', vol: 'pause-audio-volume', tag: 'pause-audio-vol-tag' },
  ].map(({ mute, vol, tag }) => ({
    mute: document.getElementById(mute),
    vol:  document.getElementById(vol),
    tag:  document.getElementById(tag),
  }));

  function syncAudioUi() {
    const v = Math.round(Game.music.volume * 100);
    for (const c of audioControls) {
      c.mute.checked = Game.music.muted;
      c.vol.value = v;
      c.tag.textContent = v + '%';
    }
  }
  Game.syncAudioUi = syncAudioUi;

  Game.music.setVolume(parseInt(audioControls[0].vol.value, 10) / 100);
  syncAudioUi();

  for (const c of audioControls) {
    c.mute.onchange = () => { Game.music.setMuted(c.mute.checked); syncAudioUi(); };
    c.vol.oninput = () => {
      const v = parseInt(c.vol.value, 10);
      Game.music.setVolume(v / 100);
      syncAudioUi();
    };
  }

  // Browsers require a user gesture before AudioContext can produce sound.
  // Start the menu music on the user's first click anywhere on the page.
  const armMenuMusic = () => {
    if (Game.screen === 'menu') Game.music.play('menu');
  };
  window.addEventListener('pointerdown', armMenuMusic, { once: true });
  window.addEventListener('keydown',     armMenuMusic, { once: true });

  // Keyboard fallback
  window.addEventListener('keydown', (e) => {
    if (Game.screen !== 'game') return;
    if (e.key === 'Escape') { Game.togglePause(); return; }
    if (Game.paused || !Game.human || Game.human.gameOver) return;
    switch (e.key) {
      case 'ArrowLeft':  Game.human.move(-1); break;
      case 'ArrowRight': Game.human.move(+1); break;
      case 'ArrowUp':    Game.human.rotate(+1); break;
      case 'ArrowDown':  Game.human.softDrop(); break;
      case ' ':          e.preventDefault(); Game.human.hardDrop(); break;
    }
  });
});
