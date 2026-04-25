// =============================================================
// Core Tetris engine — one instance per board (human + AI share).
// Pure logic + canvas rendering. No DOM event wiring here.
// =============================================================

const COLS = 10;
const ROWS = 20;
const CELL = 20; // px

// Standard tetromino shapes (4x4 bounding for I/O; 3x3 otherwise).
const PIECES = {
  I: { color: '#5cf2ff', rot: [
    [[0,0,0,0],[1,1,1,1],[0,0,0,0],[0,0,0,0]],
    [[0,0,1,0],[0,0,1,0],[0,0,1,0],[0,0,1,0]],
    [[0,0,0,0],[0,0,0,0],[1,1,1,1],[0,0,0,0]],
    [[0,1,0,0],[0,1,0,0],[0,1,0,0],[0,1,0,0]],
  ]},
  O: { color: '#ffd75c', rot: [
    [[1,1],[1,1]],
    [[1,1],[1,1]],
    [[1,1],[1,1]],
    [[1,1],[1,1]],
  ]},
  T: { color: '#c577ff', rot: [
    [[0,1,0],[1,1,1],[0,0,0]],
    [[0,1,0],[0,1,1],[0,1,0]],
    [[0,0,0],[1,1,1],[0,1,0]],
    [[0,1,0],[1,1,0],[0,1,0]],
  ]},
  S: { color: '#7cff8a', rot: [
    [[0,1,1],[1,1,0],[0,0,0]],
    [[0,1,0],[0,1,1],[0,0,1]],
    [[0,0,0],[0,1,1],[1,1,0]],
    [[1,0,0],[1,1,0],[0,1,0]],
  ]},
  Z: { color: '#ff7c7c', rot: [
    [[1,1,0],[0,1,1],[0,0,0]],
    [[0,0,1],[0,1,1],[0,1,0]],
    [[0,0,0],[1,1,0],[0,1,1]],
    [[0,1,0],[1,1,0],[1,0,0]],
  ]},
  J: { color: '#7c9bff', rot: [
    [[1,0,0],[1,1,1],[0,0,0]],
    [[0,1,1],[0,1,0],[0,1,0]],
    [[0,0,0],[1,1,1],[0,0,1]],
    [[0,1,0],[0,1,0],[1,1,0]],
  ]},
  L: { color: '#ffae5c', rot: [
    [[0,0,1],[1,1,1],[0,0,0]],
    [[0,1,0],[0,1,0],[0,1,1]],
    [[0,0,0],[1,1,1],[1,0,0]],
    [[1,1,0],[0,1,0],[0,1,0]],
  ]},
};
const PIECE_KEYS = Object.keys(PIECES);

function randomPiece() {
  return PIECE_KEYS[Math.floor(Math.random() * PIECE_KEYS.length)];
}

// Shared piece sequence. Both boards keep their own piece index but pull
// from the same lazily-generated queue, so the N-th piece is always the
// same key for both — even when one player is ahead of the other.
class PieceBag {
  constructor() { this.queue = []; }
  get(i) {
    while (this.queue.length <= i) this.queue.push(randomPiece());
    return this.queue[i];
  }
  reset() { this.queue = []; }
}

function emptyBoard() {
  const b = [];
  for (let y = 0; y < ROWS; y++) b.push(new Array(COLS).fill(null));
  return b;
}

class Tetris {
  constructor(canvas, bag = null) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.bag = bag || new PieceBag();
    // Drop speed knobs — overridable per round (e.g. by difficulty tier).
    // baseDropInterval is the starting gravity period; minDropInterval is
    // the floor it can be sped up to as lines clear.
    this.baseDropInterval = 1400;
    this.minDropInterval = 350;
    this.reset();
  }

  reset() {
    this.board = emptyBoard();
    this.score = 0;
    this.lines = 0;
    this.gameOver = false;
    this.dropCounter = 0;
    this.dropInterval = this.baseDropInterval; // ms
    this.lastClearedLines = 0;
    this.syncMode = false;     // when true, lockPiece does not auto-spawn
    this.awaitingPeer = false; // set by lockPiece in syncMode; cleared by releaseSpawn
    this.pieceIndex = 0;       // index into the shared bag
    this.spawn();
  }

  spawn() {
    const key = this.bag.get(this.pieceIndex++);
    const shape = PIECES[key].rot[0];
    this.current = {
      key,
      rotation: 0,
      shape,
      x: Math.floor(COLS / 2) - Math.floor(shape[0].length / 2),
      y: 0,
    };
    if (this.collides(this.current.shape, this.current.x, this.current.y)) {
      this.gameOver = true;
    }
  }

  collides(shape, ox, oy) {
    for (let y = 0; y < shape.length; y++) {
      for (let x = 0; x < shape[y].length; x++) {
        if (!shape[y][x]) continue;
        const nx = ox + x, ny = oy + y;
        if (nx < 0 || nx >= COLS || ny >= ROWS) return true;
        if (ny >= 0 && this.board[ny][nx]) return true;
      }
    }
    return false;
  }

  move(dx) {
    if (this.gameOver || !this.current) return;
    if (!this.collides(this.current.shape, this.current.x + dx, this.current.y)) {
      this.current.x += dx;
    }
  }

  rotate(dir = 1) {
    if (this.gameOver || !this.current) return;
    const next = (this.current.rotation + (dir > 0 ? 1 : 3)) % 4;
    const shape = PIECES[this.current.key].rot[next];
    // simple wall-kick: try original, then ±1, ±2
    for (const k of [0, -1, 1, -2, 2]) {
      if (!this.collides(shape, this.current.x + k, this.current.y)) {
        this.current.rotation = next;
        this.current.shape = shape;
        this.current.x += k;
        return;
      }
    }
  }

  softDrop() {
    if (this.gameOver || !this.current) return false;
    if (!this.collides(this.current.shape, this.current.x, this.current.y + 1)) {
      this.current.y += 1;
      this.score += 1;
      return false;
    }
    this.lockPiece();
    return true;
  }

  hardDrop() {
    if (this.gameOver || !this.current) return;
    while (!this.collides(this.current.shape, this.current.x, this.current.y + 1)) {
      this.current.y += 1;
      this.score += 2;
    }
    this.lockPiece();
  }

  // Called by Game in sync mode once the peer has also locked.
  releaseSpawn() {
    if (this.awaitingPeer && !this.gameOver) {
      this.awaitingPeer = false;
      this.spawn();
    }
  }

  lockPiece() {
    const { shape, x, y, key } = this.current;
    for (let py = 0; py < shape.length; py++) {
      for (let px = 0; px < shape[py].length; px++) {
        if (shape[py][px]) {
          const ny = y + py, nx = x + px;
          if (ny < 0) { this.gameOver = true; return; }
          this.board[ny][nx] = PIECES[key].color;
        }
      }
    }
    this.lastClearedLines = this.clearLines();
    if (this.syncMode) {
      this.awaitingPeer = true;
      this.current = null; // no active piece while waiting for peer to lock
    } else {
      this.spawn();
    }
  }

  clearLines() {
    let cleared = 0;
    for (let y = ROWS - 1; y >= 0; y--) {
      if (this.board[y].every(c => c !== null)) {
        this.board.splice(y, 1);
        this.board.unshift(new Array(COLS).fill(null));
        cleared++;
        y++; // re-check this row after shift
      }
    }
    if (cleared) {
      this.lines += cleared;
      const points = [0, 100, 300, 500, 800][cleared] || 0;
      this.score += points;
      // speed up gradually
      this.dropInterval = Math.max(
        this.minDropInterval,
        this.baseDropInterval - Math.floor(this.lines / 10) * 80
      );
    }
    return cleared;
  }

  // Tick gravity. dt = ms since last update. Returns # of lines cleared this tick.
  update(dt) {
    if (this.gameOver) return 0;
    // Pending manual clears from hard/soft drops between frames.
    let cleared = this.lastClearedLines;
    this.lastClearedLines = 0;

    // While waiting for the peer in sync mode, gravity pauses.
    if (this.awaitingPeer) return cleared;

    this.dropCounter += dt;
    if (this.dropCounter >= this.dropInterval) {
      this.dropCounter = 0;
      this.softDrop();
      cleared += this.lastClearedLines;
      this.lastClearedLines = 0;
    }
    return cleared;
  }

  // Render the board + active piece + ghost.
  draw() {
    const ctx = this.ctx;
    const W = this.canvas.width, H = this.canvas.height;

    // bg
    ctx.fillStyle = '#0a0d12';
    ctx.fillRect(0, 0, W, H);

    // grid lines
    ctx.strokeStyle = 'rgba(255,255,255,0.04)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= COLS; x++) {
      ctx.beginPath(); ctx.moveTo(x*CELL, 0); ctx.lineTo(x*CELL, H); ctx.stroke();
    }
    for (let y = 0; y <= ROWS; y++) {
      ctx.beginPath(); ctx.moveTo(0, y*CELL); ctx.lineTo(W, y*CELL); ctx.stroke();
    }

    // settled blocks
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        if (this.board[y][x]) this.drawCell(x, y, this.board[y][x]);
      }
    }

    if (!this.gameOver && this.current) {
      // ghost piece
      let gy = this.current.y;
      while (!this.collides(this.current.shape, this.current.x, gy + 1)) gy++;
      this.drawPiece(this.current.shape, this.current.x, gy,
        PIECES[this.current.key].color, 0.18);
      // active piece
      this.drawPiece(this.current.shape, this.current.x, this.current.y,
        PIECES[this.current.key].color, 1);
    } else if (this.gameOver) {
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#ff5d5d';
      ctx.font = 'bold 22px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('GAME OVER', W/2, H/2);
    }
    if (this.awaitingPeer && !this.gameOver) {
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#66f2c4';
      ctx.font = 'bold 14px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('WAITING…', W/2, H/2);
    }
  }

  drawPiece(shape, ox, oy, color, alpha) {
    for (let y = 0; y < shape.length; y++) {
      for (let x = 0; x < shape[y].length; x++) {
        if (shape[y][x]) this.drawCell(ox + x, oy + y, color, alpha);
      }
    }
  }

  drawCell(x, y, color, alpha = 1) {
    const ctx = this.ctx;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.fillRect(x*CELL + 1, y*CELL + 1, CELL - 2, CELL - 2);
    // inner highlight
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(x*CELL + 2, y*CELL + 2, CELL - 4, 3);
    ctx.globalAlpha = 1;
  }
}

// expose globally (no module bundler in this project)
window.Tetris = Tetris;
window.PieceBag = PieceBag;
window.PIECES = PIECES;
window.COLS = COLS;
window.ROWS = ROWS;
