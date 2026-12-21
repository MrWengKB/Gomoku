/**
 * js/coach.js
 * Coach Mode ("指导棋视角") analysis engine:
 * 1. Threat Heatmap: must-defend points (red/orange) & recommended attack points (blue/green)
 * 2. Blunder Warning ("漏防温柔提醒"): detects when player missed opponent's FIVE / LIVE_FOUR / RUSH_FOUR / VCF threat
 * 3. Tactical Hint ("提示"): top 1-2 recommended moves with clear Chinese tactical explanations
 */

import {
  BOARD_SIZE,
  EMPTY,
  BLACK,
  DIRS,
  inBounds,
  opponent,
  toCoord,
  checkForbidden,
  checkWinAt,
  getLineRun,
} from './rules.js';
import {
  SCORES,
  evaluatePoint,
  getCandidates,
  findImmediateWin,
  findVCF,
  getBestMove,
} from './ai.js';

/**
 * Compute threat heatmap markers for the current player (`playerColor`).
 * Returns array of { r, c, kind: 'defend-critical' | 'defend' | 'attack-strong' | 'attack', label, priority }
 */
export function computeHeatmap(board, playerColor, ruleset = 'freestyle') {
  const opp = opponent(playerColor);
  const markers = [];
  const visited = new Uint8Array(BOARD_SIZE * BOARD_SIZE);

  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (board[r][c] === EMPTY) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const nr = r + dr;
          const nc = c + dc;
          if (!inBounds(nr, nc) || board[nr][nc] !== EMPTY) continue;
          const idx = nr * BOARD_SIZE + nc;
          if (visited[idx]) continue;
          visited[idx] = 1;

          // Skip forbidden moves for Black in Renju
          if (ruleset === 'renju' && playerColor === BLACK && checkForbidden(board, nr, nc)) {
            continue;
          }

          const atk = evaluatePoint(board, nr, nc, playerColor, ruleset);
          const def = evaluatePoint(board, nr, nc, opp, ruleset);

          // Priority 1: Player can win immediately or opponent can win immediately
          if (atk.counts.FIVE > 0) {
            markers.push({
              r: nr, c: nc, kind: 'attack-strong', label: '直接连五取胜', priority: 100,
            });
            continue;
          }
          if (def.counts.FIVE > 0) {
            markers.push({
              r: nr, c: nc, kind: 'defend-critical', label: '必防点（对手即将连五）', priority: 95,
            });
            continue;
          }

          // Priority 2: Opponent's live four / double four / four-three / live three
          if (def.counts.LIVE_FOUR > 0 || def.counts.RUSH_FOUR >= 2) {
            markers.push({
              r: nr, c: nc, kind: 'defend-critical', label: '必防点（对手活四/双四）', priority: 88,
            });
            continue;
          }
          if (atk.counts.LIVE_FOUR > 0 || atk.counts.RUSH_FOUR >= 2 || (atk.counts.RUSH_FOUR >= 1 && atk.counts.LIVE_THREE >= 1)) {
            markers.push({
              r: nr, c: nc, kind: 'attack-strong', label: '绝杀进攻点（活四/四三）', priority: 85,
            });
            continue;
          }
          if (def.counts.LIVE_THREE > 0 || (def.counts.RUSH_FOUR >= 1 && def.counts.LIVE_THREE >= 1)) {
            markers.push({
              r: nr, c: nc, kind: 'defend', label: '防守要点（封堵对手活三）', priority: 72,
            });
            continue;
          }
          if (def.counts.RUSH_FOUR > 0) {
            markers.push({
              r: nr, c: nc, kind: 'defend', label: '防守要点（对手冲四点）', priority: 66,
            });
            continue;
          }

          // Priority 3: Player's strong attack points (rush four, live three, double live two)
          if (atk.counts.LIVE_THREE >= 2) {
            markers.push({
              r: nr, c: nc, kind: 'attack-strong', label: '强攻点（双活三）', priority: 78,
            });
          } else if (atk.counts.LIVE_THREE > 0) {
            markers.push({
              r: nr, c: nc, kind: 'attack-strong', label: '进攻点（连成活三）', priority: 64,
            });
          } else if (atk.counts.RUSH_FOUR > 0) {
            markers.push({
              r: nr, c: nc, kind: 'attack', label: '先手冲四点', priority: 58,
            });
          } else if (atk.counts.LIVE_TWO >= 2) {
            markers.push({
              r: nr, c: nc, kind: 'attack', label: '进攻点（双活二）', priority: 48,
            });
          }
        }
      }
    }
  }

  markers.sort((a, b) => b.priority - a.priority);
  // Keep heatmap clean and readable: at most 10 dots (prioritizing critical defenses & top attacks)
  return markers.slice(0, 10);
}

/**
 * Find the visual threat line cells for an opponent winning point (winR, winC).
 */
function getThreatLineForWinPoint(board, winR, winC, oppColor, ruleset) {
  board[winR][winC] = oppColor;
  let bestLine = [{ r: winR, c: winC }];
  for (const [dr, dc] of DIRS) {
    const run = getLineRun(board, winR, winC, dr, dc, oppColor);
    if (ruleset === 'renju' && oppColor === BLACK) {
      if (run.length === 5) {
        bestLine = run;
        break;
      }
    } else if (run.length >= 5) {
      bestLine = run.slice(0, 5);
      break;
    }
  }
  board[winR][winC] = EMPTY;
  return bestLine;
}

/**
 * Check if the player's just-played move (lastR, lastC) missed a critical opponent threat.
 * Called AFTER placing player's stone on `board` (and only if player didn't just win).
 * Returns null or { severity, title, message, threatLine, suggestedDefense }.
 */
export function checkBlunder(board, playerColor, lastR, lastC, ruleset = 'freestyle') {
  const opp = opponent(playerColor);

  // Case 1: Opponent can IMMEDIATELY make FIVE on the very next move!
  const oppWin = findImmediateWin(board, opp, ruleset);
  if (oppWin) {
    // Check if player actually had a way to stop it before making (lastR, lastC)
    board[lastR][lastC] = EMPTY;
    const prevOppWin = findImmediateWin(board, opp, ruleset);
    // Could player block oppWin?
    const canBlock =
      !(ruleset === 'renju' && playerColor === BLACK && checkForbidden(board, oppWin.r, oppWin.c));
    board[lastR][lastC] = playerColor;

    if (prevOppWin && canBlock) {
      const threatLine = getThreatLineForWinPoint(board, oppWin.r, oppWin.c, opp, ruleset);
      return {
        severity: 'critical',
        title: '漏防警报 · 对手即将连五',
        message: `注意！对手在 ${toCoord(oppWin.r, oppWin.c)} 一带已经形成冲四/活四，不堵的话下一步就直接连五取胜了。要悔棋重新思考吗？`,
        threatLine,
        suggestedDefense: oppWin,
      };
    }
  }

  // Case 2: Opponent can make an unstoppable LIVE_FOUR (which means player missed blocking a LIVE_THREE!)
  const oppCands = getCandidates(board, opp, ruleset, 12, 0.1);
  const oppLiveFour = oppCands.find((m) => m.atkCounts && m.atkCounts.LIVE_FOUR > 0);
  if (oppLiveFour) {
    // Verify player didn't themselves create a FOUR (which forces opponent to defend instead!)
    const playerNow = findImmediateWin(board, playerColor, ruleset);
    if (!playerNow) {
      // Check if blocking oppLiveFour was possible before player's move
      board[lastR][lastC] = EMPTY;
      const canBlock =
        !(ruleset === 'renju' && playerColor === BLACK && checkForbidden(board, oppLiveFour.r, oppLiveFour.c));
      board[lastR][lastC] = playerColor;

      if (canBlock) {
        // Build visual threat line along the live-three direction
        board[oppLiveFour.r][oppLiveFour.c] = opp;
        let threatLine = [{ r: oppLiveFour.r, c: oppLiveFour.c }];
        for (const [dr, dc] of DIRS) {
          const run = getLineRun(board, oppLiveFour.r, oppLiveFour.c, dr, dc, opp);
          if (run.length >= 4) {
            threatLine = run;
            break;
          }
        }
        board[oppLiveFour.r][oppLiveFour.c] = EMPTY;

        return {
          severity: 'high',
          title: '漏防提醒 · 对手已成活三',
          message: `注意！对手已经形成活三，如果不封堵 ${toCoord(oppLiveFour.r, oppLiveFour.c)}，下一步对手将冲出活四必胜。要悔棋重新思考吗？`,
          threatLine,
          suggestedDefense: { r: oppLiveFour.r, c: oppLiveFour.c },
        };
      }
    }
  }

  // Case 3: Opponent has a short VCF (<= 4 plies) that player could have prevented
  const playerNowWin = findImmediateWin(board, playerColor, ruleset);
  if (!playerNowWin) {
    const oppVcf = findVCF(board, opp, ruleset, 4, { left: 100 });
    if (oppVcf && oppVcf.sequence.length >= 3) {
      return {
        severity: 'vcf',
        title: '漏防提醒 · 对手存在连冲杀招 (VCF)',
        message: `注意！当前局面下对手可以从 ${toCoord(oppVcf.move.r, oppVcf.move.c)} 发起连续冲四必杀（VCF）。要悔棋重新思考防守吗？`,
        threatLine: [oppVcf.move],
        suggestedDefense: oppVcf.move,
      };
    }
  }

  return null;
}

/**
 * Generate human-readable tactical explanation for a recommended move.
 */
function explainMove(board, r, c, playerColor, ruleset, isVcf = false) {
  const opp = opponent(playerColor);
  const atk = evaluatePoint(board, r, c, playerColor, ruleset).counts;
  const def = evaluatePoint(board, r, c, opp, ruleset).counts;

  if (atk.FIVE > 0) return '直接连五取胜';
  if (def.FIVE > 0) return '紧急封堵对手连五';
  if (isVcf) return '发起 VCF 连续冲四绝杀';
  if (atk.LIVE_FOUR > 0) return '连成活四，下步必胜';
  if (atk.RUSH_FOUR >= 2) return '形成双冲四绝杀';
  if (atk.RUSH_FOUR >= 1 && atk.LIVE_THREE >= 1) return '四三杀招，攻守兼备';
  if (def.LIVE_FOUR > 0 || def.RUSH_FOUR >= 2) return '封堵对手活四/双四杀招';
  if (atk.LIVE_THREE >= 2) return '形成双活三必胜棋型';
  if (def.LIVE_THREE > 0 && atk.RUSH_FOUR > 0) return '防中带攻：封堵活三并反击冲四';
  if (def.LIVE_THREE > 0) return '封堵对手活三，化解危机';
  if (atk.RUSH_FOUR > 0) return '先手冲四，抢占主动权';
  if (atk.LIVE_THREE > 0 && def.LIVE_TWO > 0) return '连成活三并抑制对手发展';
  if (atk.LIVE_THREE > 0) return '连成活三，施加进攻压力';
  if (def.RUSH_FOUR > 0) return '提前封堵对手冲四隐患';
  if (atk.LIVE_TWO >= 2) return '形成双活二，展开多点攻势';
  if (atk.LIVE_TWO > 0) return '连接活二，稳步扩展棋形';
  return '占据中腹要冲，均衡布局';
}

/**
 * Compute 1-2 recommended moves with tactical explanations for the "提示" button.
 */
export function getCoachHints(board, playerColor, ruleset = 'freestyle') {
  const hints = [];

  // 1. Check empty board
  let stoneCount = 0;
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (board[r][c] !== EMPTY) stoneCount++;
    }
  }
  if (stoneCount === 0) {
    return [{ r: 7, c: 7, coord: 'H8', reason: '天元开局，占据棋盘中心制高点', rank: 1 }];
  }

  // 2. Primary recommendation from strong search (intermediate/expert)
  const best = getBestMove(board, playerColor, 'intermediate', ruleset);
  const vcf = findVCF(board, playerColor, ruleset, 8, { left: 300 });

  const primary = vcf ? vcf.move : best;
  if (primary) {
    hints.push({
      r: primary.r,
      c: primary.c,
      coord: toCoord(primary.r, primary.c),
      reason: explainMove(board, primary.r, primary.c, playerColor, ruleset, Boolean(vcf)),
      rank: 1,
    });
  }

  // 3. Secondary alternative (if primary isn't an immediate FIVE win)
  const primaryAtk = primary ? evaluatePoint(board, primary.r, primary.c, playerColor, ruleset) : null;
  if (!primaryAtk || primaryAtk.counts.FIVE === 0) {
    const cands = getCandidates(board, playerColor, ruleset, 8, 1.05);
    for (const m of cands) {
      if (primary && m.r === primary.r && m.c === primary.c) continue;
      // Only suggest a second hint if it's reasonably close in value
      if (m.score >= (cands[0]?.score || 0) * 0.45) {
        hints.push({
          r: m.r,
          c: m.c,
          coord: toCoord(m.r, m.c),
          reason: explainMove(board, m.r, m.c, playerColor, ruleset, false),
          rank: 2,
        });
        break;
      }
    }
  }

  return hints;
}
