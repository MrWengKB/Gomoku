/**
 * js/rules.js
 * 15x15 Gomoku / Renju rule engine:
 * - Board helpers & coordinate formatting (A1..O15, H8 = center)
 * - Freestyle (>=5) & Renju (Black forbidden: overline, 4-4, 3-3; exact-5 wins)
 * - 26 classic Renju 3-move opening names
 */

export const BOARD_SIZE = 15;
export const EMPTY = 0;
export const BLACK = 1;
export const WHITE = 2;

export const DIRS = [
  [0, 1],   // horizontal
  [1, 0],   // vertical
  [1, 1],   // diag down-right
  [1, -1],  // diag down-left
];

export const COLS = 'ABCDEFGHIJKLMNO';

export function createBoard() {
  return Array.from({ length: BOARD_SIZE }, () => new Uint8Array(BOARD_SIZE));
}

export function cloneBoard(board) {
  return board.map((row) => new Uint8Array(row));
}

export function inBounds(r, c) {
  return r >= 0 && r < BOARD_SIZE && c >= 0 && c < BOARD_SIZE;
}

export function opponent(color) {
  return color === BLACK ? WHITE : BLACK;
}

export function toCoord(r, c) {
  return `${COLS[c]}${BOARD_SIZE - r}`;
}

export function parseCoord(str) {
  if (!str || str.length < 2) return null;
  const col = COLS.indexOf(str[0].toUpperCase());
  const rowNum = parseInt(str.slice(1), 10);
  if (col < 0 || Number.isNaN(rowNum) || rowNum < 1 || rowNum > BOARD_SIZE) return null;
  return { r: BOARD_SIZE - rowNum, c: col };
}

/**
 * Count contiguous stones of `color` passing through (r, c) in direction (dr, dc).
 * Assumes board[r][c] === color.
 */
export function getLineRun(board, r, c, dr, dc, color) {
  const cells = [{ r, c }];
  let nr = r - dr;
  let nc = c - dc;
  while (inBounds(nr, nc) && board[nr][nc] === color) {
    cells.unshift({ r: nr, c: nc });
    nr -= dr;
    nc -= dc;
  }
  nr = r + dr;
  nc = c + dc;
  while (inBounds(nr, nc) && board[nr][nc] === color) {
    cells.push({ r: nr, c: nc });
    nr += dr;
    nc += dc;
  }
  return cells;
}

/**
 * Check if the stone at (r, c) wins the game under `ruleset` ('freestyle' | 'renju').
 * Returns { winner, line } or null.
 */
export function checkWinAt(board, r, c, ruleset = 'freestyle') {
  const color = board[r][c];
  if (color === EMPTY) return null;

  for (const [dr, dc] of DIRS) {
    const run = getLineRun(board, r, c, dr, dc, color);
    if (ruleset === 'renju' && color === BLACK) {
      if (run.length === 5) {
        return { winner: BLACK, line: run };
      }
    } else if (run.length >= 5) {
      return { winner: color, line: run.slice(0, 5) };
    }
  }
  return null;
}

/**
 * Check if placing BLACK at (r, c) forms an exact 5 in ANY direction.
 */
function makesExactFive(board, r, c) {
  for (const [dr, dc] of DIRS) {
    if (getLineRun(board, r, c, dr, dc, BLACK).length === 5) {
      return true;
    }
  }
  return false;
}

/**
 * Check if placing BLACK at (r, c) forms an exact 5 along a specific direction (dr, dc).
 */
function makesExactFiveInDir(board, r, c, dr, dc) {
  return getLineRun(board, r, c, dr, dc, BLACK).length === 5;
}

/**
 * Check if (r, c) (which already holds BLACK) is part of an overline (>5) in any direction.
 */
function hasOverline(board, r, c) {
  for (const [dr, dc] of DIRS) {
    if (getLineRun(board, r, c, dr, dc, BLACK).length > 5) {
      return true;
    }
  }
  return false;
}

/**
 * Count how many Renju "fours" (live four or rush four) are formed by BLACK at (r, c)
 * along a single axis (dr, dc).
 * Assumes board[r][c] === BLACK and no exact-5 / overline.
 */
function countFoursInDir(board, r, c, dr, dc) {
  const winPoints = [];
  // Scan offsets -4..+4 from (r, c); stop walking past opponent/out-of-bounds beyond 1 gap?
  // Checking all empty cells within [-4..+4] along the axis is fast (at most 8 cells) and exact.
  for (let d = -4; d <= 4; d++) {
    if (d === 0) continue;
    const nr = r + dr * d;
    const nc = c + dc * d;
    if (!inBounds(nr, nc) || board[nr][nc] !== EMPTY) continue;

    board[nr][nc] = BLACK;
    const run = getLineRun(board, nr, nc, dr, dc, BLACK);
    board[nr][nc] = EMPTY;

    if (run.length === 5) {
      // Verify the resulting exact-5 actually contains (r, c)
      if (run.some((cell) => cell.r === r && cell.c === c)) {
        winPoints.push({ r: nr, c: nc });
      }
    }
  }

  if (winPoints.length === 0) return 0;
  if (winPoints.length === 1) return 1;

  // If there are 2 winning points: check if they are simply the two ends of ONE straight live-four (_BBBB_)
  if (winPoints.length === 2) {
    const baseRun = getLineRun(board, r, c, dr, dc, BLACK);
    if (baseRun.length === 4) {
      const start = baseRun[0];
      const end = baseRun[baseRun.length - 1];
      const pA = { r: start.r - dr, c: start.c - dc };
      const pB = { r: end.r + dr, c: end.c + dc };
      const matchesA = winPoints.some((p) => p.r === pA.r && p.c === pA.c);
      const matchesB = winPoints.some((p) => p.r === pB.r && p.c === pB.c);
      if (matchesA && matchesB) {
        return 1; // Single straight live-four
      }
    }
  }

  // Otherwise, distinct fours on the same line (e.g., B_BBB_B or BB_B_BB)
  return 2;
}

/**
 * Check if BLACK at (r, c) forms a straight live-four (_BBBB_) along (dr, dc),
 * where both ends are empty and both ends complete an exact-5 (not overline).
 */
function isStraightLiveFourInDir(board, r, c, dr, dc) {
  const run = getLineRun(board, r, c, dr, dc, BLACK);
  if (run.length !== 4) return false;
  const start = run[0];
  const end = run[run.length - 1];
  const r1 = start.r - dr;
  const c1 = start.c - dc;
  const r2 = end.r + dr;
  const c2 = end.c + dc;
  if (!inBounds(r1, c1) || !inBounds(r2, c2)) return false;
  if (board[r1][c1] !== EMPTY || board[r2][c2] !== EMPTY) return false;

  // Both ends must make an exact 5 (not overline)
  board[r1][c1] = BLACK;
  const five1 = makesExactFiveInDir(board, r1, c1, dr, dc);
  board[r1][c1] = EMPTY;
  if (!five1) return false;

  board[r2][c2] = BLACK;
  const five2 = makesExactFiveInDir(board, r2, c2, dr, dc);
  board[r2][c2] = EMPTY;
  return five2;
}

/**
 * Check if BLACK at (r, c) forms a true Renju live-three along (dr, dc).
 * A live-three means there exists an empty cell `p` along the line such that:
 * 1) placing BLACK at `p` creates a straight live-four containing (r, c) along (dr, dc)
 * 2) `p` itself is NOT a forbidden move for BLACK.
 */
function hasLiveThreeInDir(board, r, c, dr, dc, depth) {
  // First, if this direction already has a four, it's not a live-three
  if (countFoursInDir(board, r, c, dr, dc) > 0) return false;

  for (let d = -3; d <= 3; d++) {
    if (d === 0) continue;
    const nr = r + dr * d;
    const nc = c + dc * d;
    if (!inBounds(nr, nc) || board[nr][nc] !== EMPTY) continue;

    board[nr][nc] = BLACK;
    const becomesLiveFour =
      isStraightLiveFourInDir(board, nr, nc, dr, dc) &&
      getLineRun(board, nr, nc, dr, dc, BLACK).some((cell) => cell.r === r && cell.c === c);
    board[nr][nc] = EMPTY;

    if (becomesLiveFour) {
      // Verify `p` is not itself forbidden (recursive Renju rule)
      if (depth >= 4 || !checkForbiddenInternal(board, nr, nc, depth + 1)) {
        return true;
      }
    }
  }
  return false;
}

function checkForbiddenInternal(board, r, c, depth) {
  if (!inBounds(r, c) || board[r][c] !== EMPTY) return null;

  board[r][c] = BLACK;

  // Rule: exact five ALWAYS wins, even if another axis has overline / 4-4 / 3-3
  if (makesExactFive(board, r, c)) {
    board[r][c] = EMPTY;
    return null;
  }

  // 1. Overline (>= 6)
  if (hasOverline(board, r, c)) {
    board[r][c] = EMPTY;
    return {
      type: 'overline',
      label: '长连禁手',
      detail: '黑棋连成 6 子及以上，违反连珠长连禁手规则',
    };
  }

  // 2. Double-Four (4-4)
  let totalFours = 0;
  for (const [dr, dc] of DIRS) {
    totalFours += countFoursInDir(board, r, c, dr, dc);
    if (totalFours >= 2) {
      board[r][c] = EMPTY;
      return {
        type: 'double-four',
        label: '四四禁手',
        detail: '一手棋同时形成两个及以上四（冲四/活四），违反四四禁手规则',
      };
    }
  }

  // 3. Double-Three (3-3)
  let totalLiveThrees = 0;
  for (const [dr, dc] of DIRS) {
    if (hasLiveThreeInDir(board, r, c, dr, dc, depth)) {
      totalLiveThrees++;
      if (totalLiveThrees >= 2) {
        board[r][c] = EMPTY;
        return {
          type: 'double-three',
          label: '三三禁手',
          detail: '一手棋同时形成两个及以上活三，违反三三禁手规则',
        };
      }
    }
  }

  board[r][c] = EMPTY;
  return null;
}

/**
 * Public Renju forbidden-move check for BLACK at empty cell (r, c).
 * Returns { type, label, detail } or null if legal.
 */
export function checkForbidden(board, r, c) {
  return checkForbiddenInternal(board, r, c, 0);
}

/**
 * Return all forbidden cells for BLACK on the current board (only relevant in 'renju' mode).
 * Optimization: a forbidden move can only occur within distance 2 of existing BLACK stones.
 */
export function getAllForbiddenMoves(board) {
  const result = [];
  const checked = new Uint8Array(BOARD_SIZE * BOARD_SIZE);

  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (board[r][c] !== BLACK) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const nr = r + dr;
          const nc = c + dc;
          if (!inBounds(nr, nc) || board[nr][nc] !== EMPTY) continue;
          const idx = nr * BOARD_SIZE + nc;
          if (checked[idx]) continue;
          checked[idx] = 1;
          const f = checkForbidden(board, nr, nc);
          if (f) {
            result.push({ r: nr, c: nc, ...f });
          }
        }
      }
    }
  }
  return result;
}

export function isBoardFull(board) {
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (board[r][c] === EMPTY) return false;
    }
  }
  return true;
}

/**
 * Identify classic 26 Renju 3-move openings when move 1 is at H8 (7, 7).
 */
const DIRECT_OPENINGS = {
  '-2,0': { name: '寒星局', type: '直止', desc: '黑优经典直止开局，进攻稳健' },
  '-2,1': { name: '溪月局', type: '直止', desc: '攻守平衡，变化丰富' },
  '-2,2': { name: '疏星局', type: '直止', desc: '棋形舒展，重外势布局' },
  '-1,1': { name: '花月局', type: '直止', desc: '最著名的黑棋必胜开局之一，攻势凌厉' },
  '-1,2': { name: '残月局', type: '直止', desc: '结构紧凑，侧翼牵制强' },
  '0,1':  { name: '雨月局', type: '直止', desc: '中腹紧凑，实战常见' },
  '0,2':  { name: '金星局', type: '直止', desc: '大跳展开，利于多点进攻' },
  '1,1':  { name: '松月局', type: '直止', desc: '稳健均衡，适合练习攻防' },
  '1,2':  { name: '丘月局', type: '直止', desc: '黑棋灵活，白棋反击空间大' },
  '2,1':  { name: '新月局', type: '直止', desc: '变化明快，双方互有攻守' },
  '2,2':  { name: '瑞星局', type: '直止', desc: '经典平衡开局，攻守皆宜' },
  '1,0':  { name: '山月局', type: '直止', desc: '对峙型开局，考验中盘计算' },
  '2,0':  { name: '游星局', type: '直止', desc: '白棋反先空间较大的直止局' },
};

const INDIRECT_OPENINGS = {
  '-2,2': { name: '长星局', type: '斜止', desc: '斜向延伸，讲究节奏控制' },
  '-1,2': { name: '峡月局', type: '斜止', desc: '斜止强攻开局，极具压迫感' },
  '0,2':  { name: '恒星局', type: '斜止', desc: '斜止稳健布局，中盘厚实' },
  '0,1':  { name: '水月局', type: '斜止', desc: '紧凑型斜止局，局部战斗激烈' },
  '1,2':  { name: '流星局', type: '斜止', desc: '攻势奔放，变化复杂' },
  '1,1':  { name: '云月局', type: '斜止', desc: '著名黑优斜止局，结构优美' },
  '2,2':  { name: '浦月局', type: '斜止', desc: '与花月齐名的最强开局之一，子力呼应极佳' },
  '1,0':  { name: '岚月局', type: '斜止', desc: '贴身缠斗型开局' },
  '2,1':  { name: '银月局', type: '斜止', desc: '布局灵活，攻防转换快' },
  '2,0':  { name: '明星局', type: '斜止', desc: '攻势明快，易形成双活三' },
  '1,-1': { name: '斜月局', type: '斜止', desc: '经典对称斜止开局' },
  '2,-1': { name: '名月局', type: '斜止', desc: '攻守平衡，职业对局常见' },
  '2,-2': { name: '彗星局', type: '斜止', desc: '远程对峙，白棋较易防守' },
};

export function detectRenjuOpening(moves) {
  if (!moves || moves.length < 3) return null;
  const m1 = moves[0];
  const m2 = moves[1];
  const m3 = moves[2];
  if (m1.r !== 7 || m1.c !== 7) return null;

  const dr2 = m2.r - 7;
  const dc2 = m2.c - 7;
  const dr3 = m3.r - 7;
  const dc3 = m3.c - 7;

  if (Math.abs(dr2) > 1 || Math.abs(dc2) > 1 || (dr2 === 0 && dc2 === 0)) {
    return null;
  }
  if (Math.abs(dr3) > 2 || Math.abs(dc3) > 2) return null;

  const isDirect = dr2 === 0 || dc2 === 0;

  if (isDirect) {
    // Rotate so m2 maps to (-1, 0)
    let r3 = dr3;
    let c3 = dc3;
    if (dr2 === -1 && dc2 === 0) {
      // already (-1, 0)
    } else if (dr2 === 0 && dc2 === 1) {
      // rotate 90° CCW: (r, c) -> (-c, r)
      [r3, c3] = [-dc3, dr3];
    } else if (dr2 === 1 && dc2 === 0) {
      // rotate 180°: (r, c) -> (-r, -c)
      [r3, c3] = [-dr3, -dc3];
    } else if (dr2 === 0 && dc2 === -1) {
      // rotate 90° CW: (r, c) -> (c, -r)
      [r3, c3] = [dc3, -dr3];
    }
    // Mirror horizontally so c3 >= 0
    if (c3 < 0) c3 = -c3;
    return DIRECT_OPENINGS[`${r3},${c3}`] || null;
  } else {
    // Indirect: rotate so m2 maps to (-1, 1)
    let r3 = dr3;
    let c3 = dc3;
    if (dr2 === -1 && dc2 === 1) {
      // already (-1, 1)
    } else if (dr2 === 1 && dc2 === 1) {
      // 90° CCW
      [r3, c3] = [-dc3, dr3];
    } else if (dr2 === 1 && dc2 === -1) {
      // 180°
      [r3, c3] = [-dr3, -dc3];
    } else if (dr2 === -1 && dc2 === -1) {
      // 90° CW
      [r3, c3] = [dc3, -dr3];
    }
    // Mirror across the main anti-diagonal (r + c = 0) so that (r3, c3) -> (-c3, -r3)
    // Prefer entry in INDIRECT_OPENINGS
    const key1 = `${r3},${c3}`;
    if (INDIRECT_OPENINGS[key1]) return INDIRECT_OPENINGS[key1];
    const key2 = `${-c3},${-r3}`;
    return INDIRECT_OPENINGS[key2] || null;
  }
}
