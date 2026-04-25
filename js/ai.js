// =============================================================
// AI opponent — picks the best (rotation, x) for the current piece
// using the Pierre Dellacherie / El-Tetris-style heuristic:
//   score = a*aggregateHeight + b*linesCleared + c*holes + d*bumpiness
// then drives the underlying Tetris instance one step at a time
// (move left/right, rotate, soft drop) so the action is visible.
// =============================================================

const AI_WEIGHTS = {
  aggregateHeight: -0.510066,
  lines: 0.760666,
  holes: -0.35663,
  bumpiness: -0.184483,
};

function cloneBoard(board) {
  return board.map(row => row.slice());
}

function collidesOn(board, shape, ox, oy) {
  for (let y = 0; y < shape.length; y++) {
    for (let x = 0; x < shape[y].length; x++) {
      if (!shape[y][x]) continue;
      const nx = ox + x, ny = oy + y;
      if (nx < 0 || nx >= COLS || ny >= ROWS) return true;
      if (ny >= 0 && board[ny][nx]) return true;
    }
  }
  return false;
}

function dropY(board, shape, x) {
  let y = 0;
  while (!collidesOn(board, shape, x, y + 1)) y++;
  return y;
}

function place(board, shape, x, y, color) {
  const b = cloneBoard(board);
  for (let py = 0; py < shape.length; py++) {
    for (let px = 0; px < shape[py].length; px++) {
      if (shape[py][px]) {
        const ny = y + py, nx = x + px;
        if (ny >= 0 && ny < ROWS && nx >= 0 && nx < COLS) b[ny][nx] = color;
      }
    }
  }
  return b;
}

function clearLinesOn(board) {
  let cleared = 0;
  const b = board.filter(row => row.some(c => c === null));
  cleared = ROWS - b.length;
  while (b.length < ROWS) b.unshift(new Array(COLS).fill(null));
  return { board: b, cleared };
}

function columnHeights(board) {
  const h = new Array(COLS).fill(0);
  for (let x = 0; x < COLS; x++) {
    for (let y = 0; y < ROWS; y++) {
      if (board[y][x]) { h[x] = ROWS - y; break; }
    }
  }
  return h;
}

function countHoles(board, heights) {
  let holes = 0;
  for (let x = 0; x < COLS; x++) {
    const top = ROWS - heights[x];
    for (let y = top + 1; y < ROWS; y++) {
      if (!board[y][x]) holes++;
    }
  }
  return holes;
}

function bumpiness(heights) {
  let s = 0;
  for (let i = 0; i < heights.length - 1; i++) s += Math.abs(heights[i] - heights[i+1]);
  return s;
}

function evaluateBoard(board) {
  const h = columnHeights(board);
  const agg = h.reduce((a, b) => a + b, 0);
  return AI_WEIGHTS.aggregateHeight * agg
       + AI_WEIGHTS.holes * countHoles(board, h)
       + AI_WEIGHTS.bumpiness * bumpiness(h);
}

// Enumerate every legal (rotation, x) placement and score it.
// Returned list is sorted best-first.
function rankPlacements(pieceKey, board) {
  const out = [];
  for (let r = 0; r < 4; r++) {
    const shape = PIECES[pieceKey].rot[r];
    for (let x = -2; x < COLS; x++) {
      if (collidesOn(board, shape, x, 0)) continue;
      const y = dropY(board, shape, x);
      const newBoard = place(board, shape, x, y, PIECES[pieceKey].color);
      const { board: cleared, cleared: linesCleared } = clearLinesOn(newBoard);
      const score = evaluateBoard(cleared) + AI_WEIGHTS.lines * linesCleared;
      out.push({ rotation: r, x, score });
    }
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}

// Difficulty tiers. Each one trades off how often the AI plays optimally
// vs sloppily, and how fast it executes its plan.
//   actionInterval: ms between micro-actions (rotate, shift, drop)
//   randomChance:   probability of picking a random valid placement
//                   instead of the best one — simulates a worse player
//   topK:           when not picking randomly, choose uniformly from the
//                   top-K placements (1 = always optimal)
const AI_DIFFICULTY = {
  beginner:     { actionInterval: 380, randomChance: 0.40, topK: 1, label: 'BEGINNER' },
  intermediate: { actionInterval: 150, randomChance: 0.10, topK: 3, label: 'INTERMEDIATE' },
  expert:       { actionInterval: 60,  randomChance: 0.0,  topK: 1, label: 'EXPERT' },
};

function pickPlacement(pieceKey, board, cfg) {
  const ranked = rankPlacements(pieceKey, board);
  if (ranked.length === 0) return null;
  if (Math.random() < cfg.randomChance) {
    return ranked[Math.floor(Math.random() * ranked.length)];
  }
  const k = Math.min(cfg.topK, ranked.length);
  return ranked[Math.floor(Math.random() * k)];
}

class TetrisAI {
  constructor(tetris, difficulty = 'intermediate') {
    this.t = tetris;
    this.plan = null;
    this.actionTimer = 0;
    this.plannedFor = null;
    this.setDifficulty(difficulty);
  }

  setDifficulty(level) {
    this.difficulty = level;
    this.cfg = AI_DIFFICULTY[level] || AI_DIFFICULTY.intermediate;
    this.actionInterval = this.cfg.actionInterval;
  }

  reset() {
    this.plan = null;
    this.plannedFor = null;
    this.actionTimer = 0;
  }

  // Called every frame. dt = ms.
  update(dt) {
    if (this.t.gameOver) return;
    // In sync mode the board may have no current piece while waiting for
    // the human to lock theirs — just idle until it spawns.
    if (!this.t.current) return;

    // Plan a fresh placement when a new piece spawns.
    if (this.plannedFor !== this.t.current) {
      this.plan = pickPlacement(this.t.current.key, this.t.board, this.cfg);
      this.plannedFor = this.t.current;
    }
    if (!this.plan) return;

    this.actionTimer += dt;
    if (this.actionTimer < this.actionInterval) return;
    this.actionTimer = 0;

    // Step 1: rotate to target rotation.
    if (this.t.current.rotation !== this.plan.rotation) {
      this.t.rotate(1);
      return;
    }
    // Step 2: shift x toward target.
    if (this.t.current.x < this.plan.x)      { this.t.move(1);  return; }
    else if (this.t.current.x > this.plan.x) { this.t.move(-1); return; }
    // Step 3: hard drop to lock in.
    this.t.hardDrop();
    this.plan = null;
  }
}

window.TetrisAI = TetrisAI;
window.AI_DIFFICULTY = AI_DIFFICULTY;
