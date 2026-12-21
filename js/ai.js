/**
 * js/ai.js
 * Pure-JS Gomoku AI engine:
 * - 4-direction pattern recognition (FIVE, LIVE_FOUR, RUSH_FOUR, LIVE_THREE, SLEEP_THREE, LIVE_TWO, SLEEP_TWO)
 * - 2-cell neighborhood candidate pruning & move ordering
 * - Alpha-Beta search with Zobrist transposition table
 * - Dedicated VCF (Victory by Continuous Fours) solver for Expert tier & Coach analysis
 */

import {
  BOARD_SIZE,
  EMPTY,
  BLACK,
  WHITE,
  DIRS,
  inBounds,
  opponent,
  checkWinAt,
  checkForbidden,
  getLineRun,
} from './rules.js';

export const SCORES = {
  FIVE: 100000,
  LIVE_FOUR: 10000,
  RUSH_FOUR: 1000,
  LIVE_THREE: 1000,
  SLEEP_THREE: 100,
  LIVE_TWO: 100,
  SLEEP_TWO: 10,
};

export const DIFFICULTIES = {
  beginner: {
    id: 'beginner',
    label: '入门陪练',
    desc: 'depth 1 + 轻度随机扰动，适合初学者练习连五与基本防守',
    depth: 1,
    maxCandidates: 10,
    useVCF: false,
    defWeight: 0.92,
    randomTopK: 4,
    timeLimitMs: 120,
  },
  novice: {
    id: 'novice',
    label: '业余初级',
    desc: 'depth 2 Alpha-Beta 搜索，具备基础攻防意识，轻松对弈',
    depth: 2,
    maxCandidates: 12,
    useVCF: false,
    defWeight: 1.0,
    randomTopK: 1,
    timeLimitMs: 300,
  },
  intermediate: {
    id: 'intermediate',
    label: '业余中级',
    desc: 'depth 3 Alpha-Beta + 组合杀型排序，攻守均衡',
    depth: 3,
    maxCandidates: 14,
    useVCF: false,
    defWeight: 1.05,
    randomTopK: 1,
    timeLimitMs: 700,
  },
  expert: {
    id: 'expert',
    label: '业余高手',
    desc: 'depth 4 Alpha-Beta + VCF 连续冲四算杀，强力进阶挑战',
    depth: 4,
    maxCandidates: 14,
    useVCF: true,
    defWeight: 1.08,
    randomTopK: 1,
    timeLimitMs: 1400,
  },
};

// --- Zobrist Hashing for Transposition Table ---
const ZOBRIST = (() => {
  // Deterministic xorshift32 for reproducible hashing
  let seed = 0x2f6e2b1;
  const rand32 = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return seed >>> 0;
  };
  const table = new Uint32Array(BOARD_SIZE * BOARD_SIZE * 2 * 2); // [cell][color-1][hi/lo]
  for (let i = 0; i < table.length; i++) table[i] = rand32();
  return table;
})();

function computeBoardHash(board) {
  let h1 = 0;
  let h2 = 0;
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const v = board[r][c];
      if (v !== EMPTY) {
        const idx = ((r * BOARD_SIZE + c) * 2 + (v - 1)) * 2;
        h1 ^= ZOBRIST[idx];
        h2 ^= ZOBRIST[idx + 1];
      }
    }
  }
  return `${h1.toString(36)}_${h2.toString(36)}`;
}

/**
 * Evaluate the tactical pattern created by placing `color` at empty cell (r, c)
 * along a single direction (dr, dc).
 * Returns one of: 'FIVE' | 'LIVE_FOUR' | 'RUSH_FOUR' | 'LIVE_THREE' | 'SLEEP_THREE' | 'LIVE_TWO' | 'SLEEP_TWO' | null
 */
export function evaluateDirAt(board, r, c, dr, dc, color, ruleset = 'freestyle') {
  // Build a 9-char line string centered at index 4 where center is 'X'
  // 'X' = color, '_' = EMPTY, 'O' = opponent or out-of-bounds
  let line = '';
  for (let d = -4; d <= 4; d++) {
    if (d === 0) {
      line += 'X';
      continue;
    }
    const nr = r + dr * d;
    const nc = c + dc * d;
    if (!inBounds(nr, nc)) {
      line += 'O';
    } else {
      const v = board[nr][nc];
      line += v === color ? 'X' : v === EMPTY ? '_' : 'O';
    }
  }

  // Count contiguous X around index 4
  let left = 4;
  while (left > 0 && line[left - 1] === 'X') left--;
  let right = 4;
  while (right < 8 && line[right + 1] === 'X') right++;
  const contLen = right - left + 1;

  if (contLen >= 5) {
    if (ruleset === 'renju' && color === BLACK && contLen > 5) {
      return null; // overline is not a valid win for black
    }
    return 'FIVE';
  }

  // Check if any 5-cell window containing index 4 has 4 'X's and 1 '_' (four)
  const fourWinPositions = new Set();
  for (let start = 0; start <= 4; start++) {
    let xCount = 0;
    let emptyPos = -1;
    let blocked = false;
    for (let k = 0; k < 5; k++) {
      const ch = line[start + k];
      if (ch === 'X') xCount++;
      else if (ch === '_') emptyPos = start + k;
      else {
        blocked = true;
        break;
      }
    }
    if (!blocked && xCount === 4 && emptyPos !== -1) {
      // In Renju for Black, ensure filling emptyPos wouldn't create an overline
      if (ruleset === 'renju' && color === BLACK) {
        const beforeOk = start === 0 || line[start - 1] !== 'X';
        const afterOk = start + 5 === 9 || line[start + 5] !== 'X';
        if (beforeOk && afterOk) {
          fourWinPositions.add(emptyPos);
        }
      } else {
        fourWinPositions.add(emptyPos);
      }
    }
  }

  if (fourWinPositions.size >= 2) {
    return 'LIVE_FOUR';
  }
  if (fourWinPositions.size === 1) {
    return 'RUSH_FOUR';
  }

  // Check for LIVE_THREE: a 6-cell window containing index 4 that is '_XXX__' / '__XXX_' / '_X_XX_' / '_XX_X_'
  // i.e. ends with '_' and has 3 'X's and 3 '_'s total, with no 'O'
  for (let start = 0; start <= 3; start++) {
    if (start > 4 || start + 5 < 4) continue;
    const sub = line.slice(start, start + 6);
    if (sub[0] !== '_' || sub[5] !== '_') continue;
    if (sub.includes('O')) continue;
    let xCount = 0;
    for (let k = 1; k < 5; k++) if (sub[k] === 'X') xCount++;
    if (xCount === 3) {
      return 'LIVE_THREE';
    }
  }

  // Check for SLEEP_THREE: any 5-cell window containing index 4 with 3 'X's and 2 '_'s (no 'O')
  for (let start = 0; start <= 4; start++) {
    let xCount = 0;
    let blocked = false;
    for (let k = 0; k < 5; k++) {
      const ch = line[start + k];
      if (ch === 'X') xCount++;
      else if (ch === 'O') {
        blocked = true;
        break;
      }
    }
    if (!blocked && xCount === 3) {
      return 'SLEEP_THREE';
    }
  }

  // Check for LIVE_TWO: 6-cell window containing index 4 with both ends '_', 2 'X's, no 'O'
  for (let start = 0; start <= 3; start++) {
    if (start > 4 || start + 5 < 4) continue;
    const sub = line.slice(start, start + 6);
    if (sub[0] !== '_' || sub[5] !== '_') continue;
    if (sub.includes('O')) continue;
    let xCount = 0;
    for (let k = 1; k < 5; k++) if (sub[k] === 'X') xCount++;
    if (xCount === 2) {
      return 'LIVE_TWO';
    }
  }

  // Check for SLEEP_TWO: 5-cell window containing index 4 with 2 'X's and 3 '_'s
  for (let start = 0; start <= 4; start++) {
    let xCount = 0;
    let blocked = false;
    for (let k = 0; k < 5; k++) {
      const ch = line[start + k];
      if (ch === 'X') xCount++;
      else if (ch === 'O') {
        blocked = true;
        break;
      }
    }
    if (!blocked && xCount === 2) {
      return 'SLEEP_TWO';
    }
  }

  return null;
}

/**
 * Evaluate placing `color` at empty cell (r, c) across all 4 directions.
 * Returns { score, counts: { FIVE, LIVE_FOUR, RUSH_FOUR, LIVE_THREE, SLEEP_THREE, LIVE_TWO, SLEEP_TWO } }.
 */
export function evaluatePoint(board, r, c, color, ruleset = 'freestyle') {
  const counts = {
    FIVE: 0,
    LIVE_FOUR: 0,
    RUSH_FOUR: 0,
    LIVE_THREE: 0,
    SLEEP_THREE: 0,
    LIVE_TWO: 0,
    SLEEP_TWO: 0,
  };

  let score = 0;
  for (const [dr, dc] of DIRS) {
    const p = evaluateDirAt(board, r, c, dr, dc, color, ruleset);
    if (p) {
      counts[p]++;
      score += SCORES[p];
    }
  }

  // Tactical combo bonuses (crucial for Gomoku strength!)
  if (counts.FIVE > 0) {
    score = Math.max(score, SCORES.FIVE);
  } else if (counts.LIVE_FOUR > 0 || counts.RUSH_FOUR >= 2) {
    score += 12000; // Unstoppable four / double-four
  } else if (counts.RUSH_FOUR >= 1 && counts.LIVE_THREE >= 1) {
    score += 8500;  // Four-three kill
  } else if (counts.LIVE_THREE >= 2) {
    score += 5500;  // Double live-three kill
  } else if (counts.LIVE_THREE >= 1 && counts.LIVE_TWO >= 1) {
    score += 350;
  } else if (counts.LIVE_TWO >= 2) {
    score += 220;   // Double live-two
  }

  // Mild center bias
  const distCenter = Math.abs(r - 7) + Math.abs(c - 7);
  score += Math.max(0, 14 - distCenter);

  return { score, counts };
}

/**
 * Fast full-board evaluation from `perspectiveColor`'s point of view.
 * Scans all 72 lines of length >= 5.
 */
function scoreLineForColor(line, color) {
  const n = line.length;
  let score = 0;
  let i = 0;
  while (i < n) {
    if (line[i] !== color) {
      i++;
      continue;
    }
    let j = i;
    while (j < n && line[j] === color) j++;
    const len = j - i;
    const leftOpen = i > 0 && line[i - 1] === EMPTY;
    const rightOpen = j < n && line[j] === EMPTY;
    const openEnds = (leftOpen ? 1 : 0) + (rightOpen ? 1 : 0);

    if (len >= 5) {
      score += SCORES.FIVE;
    } else if (len === 4) {
      if (openEnds === 2) score += SCORES.LIVE_FOUR;
      else if (openEnds === 1) score += SCORES.RUSH_FOUR;
    } else if (len === 3) {
      if (openEnds === 2) score += SCORES.LIVE_THREE;
      else if (openEnds === 1) score += SCORES.SLEEP_THREE;
    } else if (len === 2) {
      if (openEnds === 2) score += SCORES.LIVE_TWO;
      else if (openEnds === 1) score += SCORES.SLEEP_TWO;
    }

    // Also check 1-gap patterns like XX_X or X_XX (rush four / live three)
    if (j + 1 < n && line[j] === EMPTY && line[j + 1] === color) {
      let k = j + 1;
      while (k < n && line[k] === color) k++;
      const total = len + (k - (j + 1));
      const farRightOpen = k < n && line[k] === EMPTY;
      if (total >= 4) {
        score += SCORES.RUSH_FOUR * 0.9;
      } else if (total === 3 && leftOpen && farRightOpen) {
        score += SCORES.LIVE_THREE * 0.85;
      }
    }

    i = j;
  }
  return score;
}

export function evaluateBoard(board, perspectiveColor) {
  const opp = opponent(perspectiveColor);
  let myScore = 0;
  let oppScore = 0;
  const buf = new Uint8Array(BOARD_SIZE);

  // Rows
  for (let r = 0; r < BOARD_SIZE; r++) {
    const row = board[r];
    myScore += scoreLineForColor(row, perspectiveColor);
    oppScore += scoreLineForColor(row, opp);
  }

  // Cols
  for (let c = 0; c < BOARD_SIZE; c++) {
    for (let r = 0; r < BOARD_SIZE; r++) buf[r] = board[r][c];
    myScore += scoreLineForColor(buf, perspectiveColor);
    oppScore += scoreLineForColor(buf, opp);
  }

  // Diagonals down-right (r - c = const)
  for (let diff = -(BOARD_SIZE - 5); diff <= BOARD_SIZE - 5; diff++) {
    let len = 0;
    let r = diff >= 0 ? diff : 0;
    let c = diff >= 0 ? 0 : -diff;
    while (r < BOARD_SIZE && c < BOARD_SIZE) {
      buf[len++] = board[r][c];
      r++;
      c++;
    }
    const slice = buf.subarray(0, len);
    myScore += scoreLineForColor(slice, perspectiveColor);
    oppScore += scoreLineForColor(slice, opp);
  }

  // Diagonals down-left (r + c = const)
  for (let sum = 4; sum <= 2 * BOARD_SIZE - 6; sum++) {
    let len = 0;
    let r = sum < BOARD_SIZE ? 0 : sum - (BOARD_SIZE - 1);
    let c = sum < BOARD_SIZE ? sum : BOARD_SIZE - 1;
    while (r < BOARD_SIZE && c >= 0) {
      buf[len++] = board[r][c];
      r++;
      c--;
    }
    const slice = buf.subarray(0, len);
    myScore += scoreLineForColor(slice, perspectiveColor);
    oppScore += scoreLineForColor(slice, opp);
  }

  return myScore - oppScore * 1.1;
}

/**
 * Generate and rank candidate empty cells within Chebyshev distance <= 2 of any existing stone.
 */
export function getCandidates(board, color, ruleset = 'freestyle', maxCandidates = 14, defWeight = 1.05) {
  const opp = opponent(color);
  const visited = new Uint8Array(BOARD_SIZE * BOARD_SIZE);
  const candidates = [];
  let hasAnyStone = false;

  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (board[r][c] === EMPTY) continue;
      hasAnyStone = true;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const nr = r + dr;
          const nc = c + dc;
          if (!inBounds(nr, nc) || board[nr][nc] !== EMPTY) continue;
          const idx = nr * BOARD_SIZE + nc;
          if (visited[idx]) continue;
          visited[idx] = 1;

          if (ruleset === 'renju' && color === BLACK && checkForbidden(board, nr, nc)) {
            continue;
          }

          const atk = evaluatePoint(board, nr, nc, color, ruleset);
          const def = evaluatePoint(board, nr, nc, opp, ruleset);
          const combined = atk.score + def.score * defWeight;

          candidates.push({
            r: nr,
            c: nc,
            score: combined,
            atkScore: atk.score,
            defScore: def.score,
            atkCounts: atk.counts,
            defCounts: def.counts,
          });
        }
      }
    }
  }

  if (!hasAnyStone) {
    return [{ r: 7, c: 7, score: 100, atkScore: 100, defScore: 0, atkCounts: {}, defCounts: {} }];
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates.slice(0, maxCandidates);
}

/**
 * Find immediate winning move (FIVE) for `color`, if any.
 */
export function findImmediateWin(board, color, ruleset = 'freestyle') {
  const cands = getCandidates(board, color, ruleset, 30, 0.2);
  for (const m of cands) {
    if (m.atkCounts && m.atkCounts.FIVE > 0) {
      return { r: m.r, c: m.c };
    }
  }
  return null;
}

/**
 * Find the single forced defense cell when `attacker` just played a RUSH_FOUR at (r, c).
 * Returns { r, c } or null (if live four = >=2 win points, or 0 win points).
 */
function findFourWinPoints(board, r, c, attacker, ruleset) {
  const pts = [];
  const seen = new Set();
  for (const [dr, dc] of DIRS) {
    for (let d = -4; d <= 4; d++) {
      if (d === 0) continue;
      const nr = r + dr * d;
      const nc = c + dc * d;
      if (!inBounds(nr, nc) || board[nr][nc] !== EMPTY) continue;
      const key = nr * BOARD_SIZE + nc;
      if (seen.has(key)) continue;

      board[nr][nc] = attacker;
      const win = checkWinAt(board, nr, nc, ruleset);
      board[nr][nc] = EMPTY;
      if (win && win.winner === attacker) {
        seen.add(key);
        pts.push({ r: nr, c: nc });
      }
    }
  }
  return pts;
}

/**
 * VCF (Victory by Continuous Fours) solver.
 * Searches up to `maxDepth` attacker moves for a forced winning sequence of fours.
 * Returns { move: { r, c }, sequence: [...] } or null.
 */
export function findVCF(board, attacker, ruleset = 'freestyle', maxDepth = 10, nodeBudget = { left: 450 }) {
  const defender = opponent(attacker);

  // If attacker already has an immediate win, return it
  const directWin = findImmediateWin(board, attacker, ruleset);
  if (directWin) {
    return { move: directWin, sequence: [directWin] };
  }

  // If defender already has an immediate win, attacker can only VCF if attacker wins THIS move (already checked above)
  const defDirectWin = findImmediateWin(board, defender, ruleset);
  if (defDirectWin) {
    return null;
  }

  return vcfSearch(board, attacker, defender, ruleset, maxDepth, nodeBudget);
}

function vcfSearch(board, attacker, defender, ruleset, depthLeft, nodeBudget) {
  if (depthLeft <= 0 || nodeBudget.left <= 0) return null;
  nodeBudget.left--;

  // Gather all moves by attacker that create a FIVE, LIVE_FOUR, or RUSH_FOUR
  const cands = getCandidates(board, attacker, ruleset, 24, 0.1);
  const fourMoves = [];
  for (const m of cands) {
    const cnt = m.atkCounts;
    if (!cnt) continue;
    if (cnt.FIVE > 0) {
      return { move: { r: m.r, c: m.c }, sequence: [{ r: m.r, c: m.c }] };
    }
    if (cnt.LIVE_FOUR > 0 || cnt.RUSH_FOUR >= 2) {
      // Check if defender can counter-win immediately; otherwise live-four is instant VCF!
      board[m.r][m.c] = attacker;
      const pts = findFourWinPoints(board, m.r, m.c, attacker, ruleset);
      board[m.r][m.c] = EMPTY;
      if (pts.length >= 2) {
        return { move: { r: m.r, c: m.c }, sequence: [{ r: m.r, c: m.c }] };
      }
    }
    if (cnt.RUSH_FOUR > 0) {
      fourMoves.push(m);
    }
  }

  for (const m of fourMoves) {
    if (nodeBudget.left <= 0) break;
    board[m.r][m.c] = attacker;
    const blockPts = findFourWinPoints(board, m.r, m.c, attacker, ruleset);

    if (blockPts.length >= 2) {
      board[m.r][m.c] = EMPTY;
      return { move: { r: m.r, c: m.c }, sequence: [{ r: m.r, c: m.c }] };
    }

    if (blockPts.length === 1) {
      const def = blockPts[0];
      // If defender's forced block is forbidden for defender (Black in Renju), attacker wins!
      if (ruleset === 'renju' && defender === BLACK && checkForbidden(board, def.r, def.c)) {
        board[m.r][m.c] = EMPTY;
        return { move: { r: m.r, c: m.c }, sequence: [{ r: m.r, c: m.c }] };
      }

      board[def.r][def.c] = defender;
      // If defender's block wins for defender, this line fails
      const defWin = checkWinAt(board, def.r, def.c, ruleset);
      let sub = null;
      if (!defWin) {
        // Check if defender's block created a counter-four (if so, attacker must still be able to win immediately or fail)
        const defCounterWin = findImmediateWin(board, defender, ruleset);
        if (defCounterWin) {
          const atkWinNow = findImmediateWin(board, attacker, ruleset);
          if (atkWinNow) {
            sub = { move: atkWinNow, sequence: [atkWinNow] };
          }
        } else {
          sub = vcfSearch(board, attacker, defender, ruleset, depthLeft - 1, nodeBudget);
        }
      }
      board[def.r][def.c] = EMPTY;
      board[m.r][m.c] = EMPTY;

      if (sub) {
        return {
          move: { r: m.r, c: m.c },
          sequence: [{ r: m.r, c: m.c }, def, ...sub.sequence],
        };
      }
    } else {
      board[m.r][m.c] = EMPTY;
    }
  }

  return null;
}

/**
 * Main AI entry point: choose the best move for `aiColor` at `difficultyId`.
 * Returns { r, c, score, reason, vcf }.
 */
export function getBestMove(board, aiColor, difficultyId = 'intermediate', ruleset = 'freestyle') {
  const cfg = DIFFICULTIES[difficultyId] || DIFFICULTIES.intermediate;
  const opp = opponent(aiColor);

  // 1. First move of the game -> center H8
  let stoneCount = 0;
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (board[r][c] !== EMPTY) stoneCount++;
    }
  }
  if (stoneCount === 0) {
    return { r: 7, c: 7, score: 0, reason: '天元开局', vcf: false };
  }

  // 2. Immediate win check
  const winMove = findImmediateWin(board, aiColor, ruleset);
  if (winMove) {
    return { r: winMove.r, c: winMove.c, score: SCORES.FIVE, reason: '连五取胜', vcf: false };
  }

  // 3. Immediate must-block check (opponent has FIVE threat)
  const oppWin = findImmediateWin(board, opp, ruleset);
  if (oppWin) {
    if (!(ruleset === 'renju' && aiColor === BLACK && checkForbidden(board, oppWin.r, oppWin.c))) {
      return { r: oppWin.r, c: oppWin.c, score: -SCORES.LIVE_FOUR, reason: '紧急封堵连五', vcf: false };
    }
  }

  // 4. Expert tier: VCF attack search
  if (cfg.useVCF) {
    const vcf = findVCF(board, aiColor, ruleset, 10, { left: 500 });
    if (vcf) {
      return { r: vcf.move.r, c: vcf.move.c, score: SCORES.FIVE - 100, reason: 'VCF 连续冲四绝杀', vcf: true };
    }
  }

  const rootCandidates = getCandidates(board, aiColor, ruleset, cfg.maxCandidates, cfg.defWeight);
  if (rootCandidates.length === 0) return null;
  if (rootCandidates.length === 1) {
    return { r: rootCandidates[0].r, c: rootCandidates[0].c, score: rootCandidates[0].score, reason: '唯一合法点', vcf: false };
  }

  // 5. Beginner tier (depth 1 + slight randomization among top K if not urgent)
  if (cfg.depth === 1) {
    const top = rootCandidates[0];
    // If urgent (live four / rush four / live three block), play best deterministically most of the time
    if (top.atkScore >= SCORES.LIVE_FOUR || top.defScore >= SCORES.LIVE_FOUR) {
      return { r: top.r, c: top.c, score: top.score, reason: '关键攻防', vcf: false };
    }
    const pool = rootCandidates.slice(0, Math.min(cfg.randomTopK, rootCandidates.length));
    // Weighted random favoring higher scores
    const weights = pool.map((m, idx) => Math.max(1, (pool.length - idx) * 2));
    const totalW = weights.reduce((a, b) => a + b, 0);
    let pick = Math.random() * totalW;
    let chosen = pool[0];
    for (let i = 0; i < pool.length; i++) {
      pick -= weights[i];
      if (pick <= 0) {
        chosen = pool[i];
        break;
      }
    }
    return { r: chosen.r, c: chosen.c, score: chosen.score, reason: '陪练落子', vcf: false };
  }

  // 6. Alpha-Beta search with Transposition Table & Time Limit
  const tt = new Map();
  const startTime = performance.now();
  const deadline = startTime + cfg.timeLimitMs;
  let timedOut = false;

  function alphaBeta(depth, alpha, beta, currentColor, maximizing) {
    if (performance.now() > deadline) {
      timedOut = true;
      return evaluateBoard(board, aiColor);
    }

    if (depth === 0) {
      return evaluateBoard(board, aiColor);
    }

    const hash = computeBoardHash(board) + (maximizing ? 'M' : 'm');
    const cached = tt.get(hash);
    if (cached && cached.depth >= depth) {
      if (cached.flag === 0) return cached.value;
      if (cached.flag === 1 && cached.value >= beta) return cached.value;
      if (cached.flag === 2 && cached.value <= alpha) return cached.value;
    }

    const width = depth >= 3 ? cfg.maxCandidates : Math.min(10, cfg.maxCandidates);
    const cands = getCandidates(board, currentColor, ruleset, width, cfg.defWeight);
    if (cands.length === 0) {
      return evaluateBoard(board, aiColor);
    }

    const origAlpha = alpha;
    let bestVal = maximizing ? -Infinity : Infinity;
    const nextColor = opponent(currentColor);

    for (const m of cands) {
      board[m.r][m.c] = currentColor;
      const win = checkWinAt(board, m.r, m.c, ruleset);
      let val;
      if (win) {
        val = win.winner === aiColor ? SCORES.FIVE + depth * 100 : -(SCORES.FIVE + depth * 100);
      } else {
        val = alphaBeta(depth - 1, alpha, beta, nextColor, !maximizing);
      }
      board[m.r][m.c] = EMPTY;

      if (maximizing) {
        if (val > bestVal) bestVal = val;
        if (bestVal > alpha) alpha = bestVal;
      } else {
        if (val < bestVal) bestVal = val;
        if (bestVal < beta) beta = bestVal;
      }
      if (beta <= alpha) break;
      if (timedOut) break;
    }

    if (!timedOut && tt.size < 40000) {
      let flag = 0;
      if (bestVal <= origAlpha) flag = 2;
      else if (bestVal >= beta) flag = 1;
      tt.set(hash, { depth, value: bestVal, flag });
    }
    return bestVal;
  }

  let bestMove = rootCandidates[0];
  let bestVal = -Infinity;
  let alpha = -Infinity;
  const beta = Infinity;

  for (const m of rootCandidates) {
    board[m.r][m.c] = aiColor;
    const win = checkWinAt(board, m.r, m.c, ruleset);
    let val;
    if (win) {
      val = SCORES.FIVE + cfg.depth * 100;
    } else {
      // In Expert mode, penalize moves that allow opponent an immediate VCF
      val = alphaBeta(cfg.depth - 1, alpha, beta, opp, false);
      if (cfg.useVCF && !timedOut && val > -SCORES.FIVE / 2) {
        const oppVcf = findVCF(board, opp, ruleset, 6, { left: 120 });
        if (oppVcf) {
          val -= 35000;
        }
      }
    }
    board[m.r][m.c] = EMPTY;

    if (val > bestVal) {
      bestVal = val;
      bestMove = m;
    }
    if (bestVal > alpha) alpha = bestVal;
    if (timedOut) break;
  }

  return {
    r: bestMove.r,
    c: bestMove.c,
    score: bestVal,
    reason: '综合计算最优',
    vcf: false,
  };
}
