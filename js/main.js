/**
 * js/main.js
 * Application controller for Gomoku (纯粹五子棋 & AI 指导棋)
 */

import {
  BOARD_SIZE,
  EMPTY,
  BLACK,
  WHITE,
  createBoard,
  opponent,
  toCoord,
  checkWinAt,
  checkForbidden,
  getAllForbiddenMoves,
  isBoardFull,
  detectRenjuOpening,
} from './rules.js';
import { DIFFICULTIES, getBestMove } from './ai.js';
import { computeHeatmap, checkBlunder, getCoachHints } from './coach.js';
import { BoardView } from './board.js';
import { sound } from './sound.js';

// --- Application State ---
const state = {
  board: createBoard(),
  moveNumbers: Array.from({ length: BOARD_SIZE }, () => new Uint16Array(BOARD_SIZE)),
  moves: [],          // [{ r, c, color }]
  turn: BLACK,
  gameOver: false,
  winner: null,       // BLACK | WHITE | 'draw' | null
  winLine: null,

  // Settings
  mode: 'coach',      // 'coach' | 'standard' | 'local'
  ruleset: 'freestyle', // 'freestyle' | 'renju'
  difficulty: 'novice',
  sidePref: 'black',  // 'black' | 'white' | 'random'
  humanColor: BLACK,

  // Display / Coach Toggles
  showHeatmap: true,
  enableBlunder: true,
  showMoveNumbers: false,
  showCoords: true,
  confirmMove: false,
  soundEnabled: true,

  // Transient UI state
  aiThinking: false,
  reviewIndex: null,  // null = live, otherwise 0..moves.length-1
  pendingCell: null,  // { r, c } when confirmMove is enabled
  blunderState: null, // { threatLine, ... } when waiting on blunder choice
  hints: [],
  heatmap: [],
  forbiddenMoves: [],
};

// --- DOM Elements ---
const $ = (id) => document.getElementById(id);

const els = {
  boardContainer: $('boardContainer'),
  modeTabs: document.querySelectorAll('.mode-tab'),
  btnSound: $('btnSound'),
  btnMobileDrawer: $('btnMobileDrawer'),
  btnCloseDrawer: $('btnCloseDrawer'),
  sidePanel: $('sidePanel'),

  // Left panel
  ruleBadge: $('ruleBadge'),
  leftTurnStone: $('leftTurnStone'),
  leftTurnText: $('leftTurnText'),
  leftSubText: $('leftSubText'),
  openingBox: $('openingBox'),
  openingName: $('openingName'),
  openingDesc: $('openingDesc'),
  coachLegendCard: $('coachLegendCard'),
  legendForbiddenRow: $('legendForbiddenRow'),
  ruleSummaryText: $('ruleSummaryText'),

  // Center board card
  turnDot: $('turnDot'),
  turnLabel: $('turnLabel'),
  openingPill: $('openingPill'),
  reviewBadge: $('reviewBadge'),
  engineStatus: $('engineStatus'),
  forbiddenToast: $('forbiddenToast'),
  confirmBar: $('confirmBar'),
  confirmCoordText: $('confirmCoordText'),
  btnCancelPending: $('btnCancelPending'),
  btnConfirmMove: $('btnConfirmMove'),
  blunderBanner: $('blunderBanner'),
  blunderTitle: $('blunderTitle'),
  blunderMessage: $('blunderMessage'),
  btnBlunderUndo: $('btnBlunderUndo'),
  btnBlunderKeep: $('btnBlunderKeep'),
  hintBanner: $('hintBanner'),
  hintList: $('hintList'),
  btnCloseHint: $('btnCloseHint'),

  // Action bar
  btnHint: $('btnHint'),
  btnUndo: $('btnUndo'),
  btnSwapSide: $('btnSwapSide'),
  btnRestart: $('btnRestart'),
  btnCopyRecord: $('btnCopyRecord'),

  // Right panel controls
  modeBadge: $('modeBadge'),
  ruleButtons: document.querySelectorAll('#ruleSelector .seg-btn'),
  difficultyRow: $('difficultyRow'),
  selectDifficulty: $('selectDifficulty'),
  difficultyDesc: $('difficultyDesc'),
  sideRow: $('sideRow'),
  sideButtons: document.querySelectorAll('#sideSelector .seg-btn'),
  chkHeatmap: $('chkHeatmap'),
  chkBlunder: $('chkBlunder'),
  chkMoveNumbers: $('chkMoveNumbers'),
  chkCoords: $('chkCoords'),
  chkConfirmMove: $('chkConfirmMove'),

  // History
  moveCountBadge: $('moveCountBadge'),
  moveHistoryList: $('moveHistoryList'),
  btnReturnLive: $('btnReturnLive'),
  btnExportMoves: $('btnExportMoves'),

  // Modal & Toast
  gameOverModal: $('gameOverModal'),
  modalIcon: $('modalIcon'),
  modalTitle: $('modalTitle'),
  modalDesc: $('modalDesc'),
  btnModalReview: $('btnModalReview'),
  btnModalRestart: $('btnModalRestart'),
  toast: $('toast'),
};

let toastTimer = null;
let aiTimer = null;

function showToast(msg, duration = 2200) {
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.add('hidden');
  }, duration);
}

function loadPrefs() {
  try {
    const raw = localStorage.getItem('gomoku_prefs_v1');
    if (!raw) return;
    const p = JSON.parse(raw);
    if (typeof p.showMoveNumbers === 'boolean') state.showMoveNumbers = p.showMoveNumbers;
    if (typeof p.showCoords === 'boolean') state.showCoords = p.showCoords;
    if (typeof p.confirmMove === 'boolean') state.confirmMove = p.confirmMove;
    if (typeof p.soundEnabled === 'boolean') state.soundEnabled = p.soundEnabled;
    if (typeof p.showHeatmap === 'boolean') state.showHeatmap = p.showHeatmap;
    if (typeof p.enableBlunder === 'boolean') state.enableBlunder = p.enableBlunder;
    if (p.difficulty && DIFFICULTIES[p.difficulty]) state.difficulty = p.difficulty;
  } catch {
    // ignore storage errors
  }
}

function savePrefs() {
  try {
    localStorage.setItem('gomoku_prefs_v1', JSON.stringify({
      showMoveNumbers: state.showMoveNumbers,
      showCoords: state.showCoords,
      confirmMove: state.confirmMove,
      soundEnabled: state.soundEnabled,
      showHeatmap: state.showHeatmap,
      enableBlunder: state.enableBlunder,
      difficulty: state.difficulty,
    }));
  } catch {
    // ignore
  }
}

// --- Board View Instance ---
const boardView = new BoardView(els.boardContainer, {
  onCellClick: (r, c) => handleBoardClick(r, c),
  onForbiddenHover: (f) => {
    if (f) {
      els.forbiddenToast.textContent = `✕ ${toCoord(f.r, f.c)} · ${f.label}：${f.detail}`;
      els.forbiddenToast.classList.remove('hidden');
    } else {
      els.forbiddenToast.classList.add('hidden');
    }
  },
});

// --- Helpers ---
function isAiMode() {
  return state.mode === 'coach' || state.mode === 'standard';
}

function isHumanTurn() {
  if (state.gameOver || state.aiThinking || state.blunderState || state.reviewIndex !== null) {
    return false;
  }
  if (!isAiMode()) return true;
  return state.turn === state.humanColor;
}

function resolveHumanColor() {
  if (state.sidePref === 'black') return BLACK;
  if (state.sidePref === 'white') return WHITE;
  return Math.random() < 0.5 ? BLACK : WHITE;
}

function buildReviewBoard(endIdx) {
  const b = createBoard();
  const nums = Array.from({ length: BOARD_SIZE }, () => new Uint16Array(BOARD_SIZE));
  for (let i = 0; i <= endIdx && i < state.moves.length; i++) {
    const m = state.moves[i];
    b[m.r][m.c] = m.color;
    nums[m.r][m.c] = i + 1;
  }
  return { board: b, moveNumbers: nums, lastMove: state.moves[endIdx] || null };
}

function recomputeCoachOverlays() {
  state.heatmap = [];
  state.forbiddenMoves = [];

  if (state.reviewIndex !== null || state.gameOver) return;

  // Renju forbidden points for Black when it's Black's turn
  if (state.ruleset === 'renju' && state.turn === BLACK) {
    state.forbiddenMoves = getAllForbiddenMoves(state.board);
  }

  // Threat heatmap in Coach Mode when it's human's turn
  const shouldShowHeatmap =
    state.mode === 'coach' &&
    state.showHeatmap &&
    !state.aiThinking &&
    !state.blunderState &&
    state.moves.length > 0 &&
    (!isAiMode() || state.turn === state.humanColor);

  if (shouldShowHeatmap) {
    state.heatmap = computeHeatmap(state.board, state.turn, state.ruleset);
  }
}

// --- Rendering ---
function renderAll() {
  recomputeCoachOverlays();

  let displayBoard = state.board;
  let displayNums = state.moveNumbers;
  let displayLast = state.moves[state.moves.length - 1] || null;
  let displayWinLine = state.winLine;

  if (state.reviewIndex !== null) {
    const rev = buildReviewBoard(state.reviewIndex);
    displayBoard = rev.board;
    displayNums = rev.moveNumbers;
    displayLast = rev.lastMove;
    displayWinLine = state.reviewIndex === state.moves.length - 1 ? state.winLine : null;
  }

  boardView.setPendingCell(state.pendingCell);
  boardView.render({
    board: displayBoard,
    moveNumbers: displayNums,
    lastMove: displayLast,
    turn: state.turn,
    showMoveNumbers: state.showMoveNumbers,
    showCoords: state.showCoords,
    canInteract: isHumanTurn(),
    heatmap: state.heatmap,
    forbiddenMoves: state.forbiddenMoves,
    threatLine: state.blunderState ? state.blunderState.threatLine : null,
    winLine: displayWinLine,
    hints: state.reviewIndex === null ? state.hints : [],
  });

  renderStatusUI();
  renderHistoryUI();
  renderControlsUI();
}

function renderStatusUI() {
  const isBlackTurn = state.turn === BLACK;
  const turnColorName = isBlackTurn ? '黑方' : '白方';

  els.turnDot.className = `stone-chip sm ${isBlackTurn ? 'black' : 'white'}`;
  els.leftTurnStone.className = `stone-chip ${isBlackTurn ? 'black' : 'white'}`;

  if (state.gameOver) {
    if (state.winner === 'draw') {
      els.turnLabel.textContent = '平局 · 棋盘已满';
      els.leftTurnText.textContent = '平局';
      els.leftSubText.textContent = `共 ${state.moves.length} 手`;
    } else {
      const winName = state.winner === BLACK ? '黑方获胜' : '白方获胜';
      els.turnLabel.textContent = `终局 · ${winName}`;
      els.leftTurnText.textContent = winName;
      els.leftSubText.textContent = `共 ${state.moves.length} 手`;
    }
  } else if (state.blunderState) {
    els.turnLabel.textContent = '教练暂停 · 请确认是否悔棋';
    els.leftTurnText.textContent = '漏防提醒';
    els.leftSubText.textContent = '可选择悔棋重走或坚持落子';
  } else if (state.aiThinking) {
    els.turnLabel.textContent = `${turnColorName} (AI) 思考中…`;
    els.leftTurnText.textContent = `AI 思考中`;
    els.leftSubText.textContent = `第 ${state.moves.length + 1} 手`;
  } else {
    const who = isAiMode()
      ? (state.turn === state.humanColor ? '你' : 'AI')
      : turnColorName;
    els.turnLabel.textContent = `${turnColorName}落子${isAiMode() ? ` (${who})` : ''}`;
    els.leftTurnText.textContent = `${turnColorName}落子`;
    els.leftSubText.textContent = `第 ${state.moves.length + 1} 手 · 轮到${who}`;
  }

  // Engine status label
  if (state.aiThinking) {
    els.engineStatus.textContent = 'AI 计算中…';
  } else if (!isAiMode()) {
    els.engineStatus.textContent = '双人同屏';
  } else {
    els.engineStatus.textContent = `AI · ${DIFFICULTIES[state.difficulty].label}`;
  }

  // Opening detection
  const opening = detectRenjuOpening(state.moves);
  if (opening) {
    els.openingBox.classList.remove('hidden');
    els.openingName.textContent = `${opening.name} · ${opening.type}`;
    els.openingDesc.textContent = opening.desc;
    els.openingPill.textContent = opening.name;
    els.openingPill.classList.remove('hidden');
  } else {
    els.openingBox.classList.add('hidden');
    els.openingPill.classList.add('hidden');
  }

  // Review badge
  els.reviewBadge.classList.toggle('hidden', state.reviewIndex === null);
  els.btnReturnLive.classList.toggle('hidden', state.reviewIndex === null);

  // Confirm bar
  if (state.pendingCell) {
    els.confirmCoordText.textContent = `已预选 ${toCoord(state.pendingCell.r, state.pendingCell.c)}`;
    els.confirmBar.classList.remove('hidden');
  } else {
    els.confirmBar.classList.add('hidden');
  }

  // Blunder banner
  if (state.blunderState) {
    els.blunderTitle.textContent = `⚠️ ${state.blunderState.title}`;
    els.blunderMessage.textContent = state.blunderState.message;
    els.blunderBanner.classList.remove('hidden');
  } else {
    els.blunderBanner.classList.add('hidden');
  }

  // Hint banner
  if (state.hints.length > 0 && state.reviewIndex === null) {
    els.hintList.innerHTML = state.hints
      .map(
        (h) => `
      <div class="hint-item">
        <span class="hint-rank rank-${h.rank}">${h.rank}</span>
        <span class="hint-coord">${h.coord}</span>
        <span>${h.reason}</span>
      </div>`
      )
      .join('');
    els.hintBanner.classList.remove('hidden');
  } else {
    els.hintBanner.classList.add('hidden');
  }
}

function renderHistoryUI() {
  els.moveCountBadge.textContent = `(${state.moves.length} 手)`;
  if (state.moves.length === 0) {
    els.moveHistoryList.innerHTML = '<div class="empty-history">尚未落子，点击棋盘开始对弈</div>';
    return;
  }

  const activeIdx = state.reviewIndex !== null ? state.reviewIndex : state.moves.length - 1;
  els.moveHistoryList.innerHTML = state.moves
    .map((m, idx) => {
      const cls = m.color === BLACK ? 'black' : 'white';
      const active = idx === activeIdx ? 'active' : '';
      return `<button type="button" class="move-chip ${active}" data-idx="${idx}">
        <span class="move-chip-num">${idx + 1}.</span>
        <span class="move-chip-dot ${cls}"></span>
        <span>${toCoord(m.r, m.c)}</span>
      </button>`;
    })
    .join('');

  if (state.reviewIndex === null) {
    els.moveHistoryList.scrollTop = els.moveHistoryList.scrollHeight;
  }
}

function renderControlsUI() {
  // Mode badge & tabs
  els.modeTabs.forEach((btn) => {
    const active = btn.dataset.mode === state.mode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  if (state.mode === 'coach') {
    els.modeBadge.textContent = '指导棋';
    els.modeBadge.className = 'badge badge-coach';
  } else if (state.mode === 'standard') {
    els.modeBadge.textContent = '自由对弈';
    els.modeBadge.className = 'badge badge-standard';
  } else {
    els.modeBadge.textContent = '双人同屏';
    els.modeBadge.className = 'badge badge-standard';
  }

  // Rule UI
  const isRenju = state.ruleset === 'renju';
  els.ruleBadge.textContent = isRenju ? '有禁手 · 连珠' : '无禁手';
  els.legendForbiddenRow.classList.toggle('hidden', !isRenju);
  els.ruleSummaryText.innerHTML = isRenju
    ? '<strong>有禁手模式（连珠 Renju）</strong>：白棋无禁手，连 5 子及以上胜；黑棋禁止<strong>三三、四四、长连</strong>，但恰好连成 5 子时优先判黑胜。'
    : '<strong>无禁手模式（自由五子棋）</strong>：黑白双方任意方向连成 5 子及以上即获胜，适合休闲对弈与初学者。';

  els.ruleButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.rule === state.ruleset);
  });

  // Hide AI-only rows in Local 2P
  const aiMode = isAiMode();
  els.difficultyRow.classList.toggle('hidden', !aiMode);
  els.difficultyDesc.classList.toggle('hidden', !aiMode);
  els.sideRow.classList.toggle('hidden', !aiMode);
  els.btnSwapSide.disabled = !aiMode || state.aiThinking;

  els.selectDifficulty.value = state.difficulty;
  els.difficultyDesc.textContent = DIFFICULTIES[state.difficulty].desc;

  els.sideButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.side === state.sidePref);
  });

  // Coach legend visibility
  els.coachLegendCard.classList.toggle('hidden', state.mode !== 'coach');

  // Checkboxes & Sound
  els.chkHeatmap.checked = state.showHeatmap;
  els.chkHeatmap.disabled = state.mode !== 'coach';
  els.chkBlunder.checked = state.enableBlunder;
  els.chkBlunder.disabled = state.mode !== 'coach';
  els.chkMoveNumbers.checked = state.showMoveNumbers;
  els.chkCoords.checked = state.showCoords;
  els.chkConfirmMove.checked = state.confirmMove;
  els.btnSound.textContent = state.soundEnabled ? '🔊' : '🔇';
  sound.enabled = state.soundEnabled;

  // Action buttons
  els.btnUndo.disabled = state.moves.length === 0 || state.aiThinking;
  els.btnHint.disabled = state.gameOver || state.aiThinking || state.blunderState !== null;
}

// --- Core Gameplay Logic ---
function handleBoardClick(r, c) {
  if (state.reviewIndex !== null) {
    showToast('当前处于复盘浏览模式，点击「回到最新」可继续对弈');
    return;
  }
  if (!isHumanTurn()) return;
  if (state.board[r][c] !== EMPTY) return;

  // Check Renju forbidden move for Black
  if (state.ruleset === 'renju' && state.turn === BLACK) {
    const forbidden = checkForbidden(state.board, r, c);
    if (forbidden) {
      sound.playWarning();
      showToast(`✕ ${toCoord(r, c)} 是黑棋${forbidden.label}，不可落子！`, 2600);
      return;
    }
  }

  // Two-step confirmation mode (great for mobile touchscreens)
  if (state.confirmMove) {
    if (state.pendingCell && state.pendingCell.r === r && state.pendingCell.c === c) {
      state.pendingCell = null;
      executeHumanMove(r, c);
    } else {
      state.pendingCell = { r, c };
      renderAll();
    }
    return;
  }

  executeHumanMove(r, c);
}

function executeHumanMove(r, c) {
  state.hints = [];
  state.pendingCell = null;
  const color = state.turn;
  placeStone(r, c, color);

  if (state.gameOver) {
    renderAll();
    return;
  }

  // Coach Mode Blunder Check ("漏防温柔提醒")
  if (state.mode === 'coach' && state.enableBlunder && isAiMode()) {
    const blunder = checkBlunder(state.board, color, r, c, state.ruleset);
    if (blunder) {
      state.blunderState = blunder;
      sound.playWarning();
      renderAll();
      return;
    }
  }

  renderAll();
  maybeTriggerAI();
}

function placeStone(r, c, color) {
  state.board[r][c] = color;
  state.moves.push({ r, c, color });
  state.moveNumbers[r][c] = state.moves.length;
  sound.playStone(color === BLACK);

  const win = checkWinAt(state.board, r, c, state.ruleset);
  if (win) {
    state.gameOver = true;
    state.winner = win.winner;
    state.winLine = win.line;
    handleGameOver();
    return;
  }

  if (isBoardFull(state.board)) {
    state.gameOver = true;
    state.winner = 'draw';
    state.winLine = null;
    handleGameOver();
    return;
  }

  state.turn = opponent(color);
}

function handleGameOver() {
  const isDraw = state.winner === 'draw';
  const humanWon = !isDraw && (!isAiMode() || state.winner === state.humanColor);

  if (isDraw) {
    els.modalIcon.textContent = '🤝';
    els.modalTitle.textContent = '棋盘已满 · 平局';
    els.modalDesc.textContent = `双方激战 ${state.moves.length} 手，难分高下！`;
  } else {
    const winText = state.winner === BLACK ? '黑方获胜' : '白方获胜';
    els.modalIcon.textContent = humanWon ? '🏆' : '🎯';
    els.modalTitle.textContent = winText;
    if (isAiMode()) {
      els.modalDesc.textContent = humanWon
        ? `恭喜你执${state.humanColor === BLACK ? '黑' : '白'}在第 ${state.moves.length} 手击败 AI（${DIFFICULTIES[state.difficulty].label}）！`
        : `AI 在第 ${state.moves.length} 手达成连五。可以点击「查看盘面」复盘关键手，或再来一局！`;
    } else {
      els.modalDesc.textContent = `${winText}，共弈 ${state.moves.length} 手。`;
    }
    if (humanWon) sound.playWin();
    else sound.playLose();
  }

  setTimeout(() => {
    els.gameOverModal.classList.remove('hidden');
  }, 360);
}

function maybeTriggerAI() {
  if (!isAiMode() || state.gameOver || state.blunderState) return;
  if (state.turn === state.humanColor) return;

  state.aiThinking = true;
  renderAll();

  clearTimeout(aiTimer);
  aiTimer = setTimeout(() => {
    const aiColor = state.turn;
    const move = getBestMove(state.board, aiColor, state.difficulty, state.ruleset);
    state.aiThinking = false;

    if (move && state.board[move.r][move.c] === EMPTY) {
      placeStone(move.r, move.c, aiColor);
    }
    renderAll();
  }, 150);
}

function undoMove(forceSingleStep = false) {
  if (state.aiThinking || state.moves.length === 0) return;

  clearTimeout(aiTimer);
  state.reviewIndex = null;
  state.pendingCell = null;
  state.hints = [];
  els.gameOverModal.classList.add('hidden');

  // If blunder warning is active, always undo just the 1 human blunder move
  const steps =
    forceSingleStep || state.blunderState || !isAiMode()
      ? 1
      : state.turn === state.humanColor && state.moves.length >= 2
      ? 2
      : 1;

  state.blunderState = null;

  for (let i = 0; i < steps && state.moves.length > 0; i++) {
    const popped = state.moves.pop();
    state.board[popped.r][popped.c] = EMPTY;
    state.moveNumbers[popped.r][popped.c] = 0;
  }

  state.gameOver = false;
  state.winner = null;
  state.winLine = null;
  state.turn = state.moves.length % 2 === 0 ? BLACK : WHITE;

  sound.playUndo();
  renderAll();

  // If undoing landed back on AI's turn (e.g. human plays white and undid to empty board), let AI play
  if (isAiMode() && state.turn !== state.humanColor) {
    maybeTriggerAI();
  }
}

function startNewGame() {
  clearTimeout(aiTimer);
  state.board = createBoard();
  state.moveNumbers = Array.from({ length: BOARD_SIZE }, () => new Uint16Array(BOARD_SIZE));
  state.moves = [];
  state.turn = BLACK;
  state.gameOver = false;
  state.winner = null;
  state.winLine = null;
  state.aiThinking = false;
  state.reviewIndex = null;
  state.pendingCell = null;
  state.blunderState = null;
  state.hints = [];
  els.gameOverModal.classList.add('hidden');

  state.humanColor = resolveHumanColor();
  renderAll();

  if (isAiMode() && state.humanColor === WHITE) {
    showToast('新局开始：你执白后手，AI 先落天元');
    maybeTriggerAI();
  }
}

function requestHint() {
  if (state.gameOver || state.aiThinking || state.blunderState) return;
  if (state.reviewIndex !== null) {
    state.reviewIndex = null;
  }
  const hints = getCoachHints(state.board, state.turn, state.ruleset);
  state.hints = hints;
  sound.playHint();
  renderAll();
}

function copyMoveRecord() {
  if (state.moves.length === 0) {
    showToast('当前暂无落子记录');
    return;
  }
  const ruleLabel = state.ruleset === 'renju' ? '有禁手(连珠)' : '无禁手(自由)';
  const seq = state.moves.map((m) => toCoord(m.r, m.c)).join(', ');
  const text = `Gomoku 棋谱 [${ruleLabel}] (${state.moves.length}手):\n${seq}`;

  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(
      () => showToast('棋谱已复制到剪贴板'),
      () => showToast(`棋谱：${seq}`, 4000)
    );
  } else {
    showToast(`棋谱：${seq}`, 4000);
  }
}

// --- Event Bindings ---
function initUI() {
  loadPrefs();

  // Populate difficulty dropdown
  els.selectDifficulty.innerHTML = Object.values(DIFFICULTIES)
    .map((d) => `<option value="${d.id}">${d.label}</option>`)
    .join('');

  // Mode tabs
  els.modeTabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextMode = btn.dataset.mode;
      if (state.mode === nextMode) return;
      state.mode = nextMode;
      state.blunderState = null;
      state.hints = [];
      renderAll();
      if (isAiMode() && !state.gameOver && state.turn !== state.humanColor) {
        maybeTriggerAI();
      }
    });
  });

  // Rule switch
  els.ruleButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextRule = btn.dataset.rule;
      if (state.ruleset === nextRule) return;
      state.ruleset = nextRule;
      state.hints = [];
      showToast(nextRule === 'renju' ? '已切换至：有禁手模式（连珠规则）' : '已切换至：无禁手模式（自由五子棋）');
      renderAll();
    });
  });

  // Difficulty
  els.selectDifficulty.addEventListener('change', (e) => {
    state.difficulty = e.target.value;
    savePrefs();
    renderControlsUI();
    renderStatusUI();
  });

  // Side selector
  els.sideButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.sidePref = btn.dataset.side;
      startNewGame();
    });
  });

  // Display & coach toggles
  els.chkHeatmap.addEventListener('change', (e) => {
    state.showHeatmap = e.target.checked;
    savePrefs();
    renderAll();
  });
  els.chkBlunder.addEventListener('change', (e) => {
    state.enableBlunder = e.target.checked;
    savePrefs();
  });
  els.chkMoveNumbers.addEventListener('change', (e) => {
    state.showMoveNumbers = e.target.checked;
    savePrefs();
    renderAll();
  });
  els.chkCoords.addEventListener('change', (e) => {
    state.showCoords = e.target.checked;
    savePrefs();
    renderAll();
  });
  els.chkConfirmMove.addEventListener('change', (e) => {
    state.confirmMove = e.target.checked;
    state.pendingCell = null;
    savePrefs();
    renderAll();
  });

  // Sound toggle
  els.btnSound.addEventListener('click', () => {
    state.soundEnabled = !state.soundEnabled;
    sound.enabled = state.soundEnabled;
    savePrefs();
    renderControlsUI();
    showToast(state.soundEnabled ? '音效已开启' : '音效已静音');
  });

  // Mobile drawer
  els.btnMobileDrawer.addEventListener('click', () => {
    els.sidePanel.classList.add('open');
  });
  els.btnCloseDrawer.addEventListener('click', () => {
    els.sidePanel.classList.remove('open');
  });

  // Confirm bar buttons
  els.btnCancelPending.addEventListener('click', () => {
    state.pendingCell = null;
    renderAll();
  });
  els.btnConfirmMove.addEventListener('click', () => {
    if (!state.pendingCell) return;
    const { r, c } = state.pendingCell;
    state.pendingCell = null;
    executeHumanMove(r, c);
  });

  // Blunder banner buttons
  els.btnBlunderUndo.addEventListener('click', () => {
    undoMove(true);
  });
  els.btnBlunderKeep.addEventListener('click', () => {
    state.blunderState = null;
    renderAll();
    maybeTriggerAI();
  });

  // Hint banner close
  els.btnCloseHint.addEventListener('click', () => {
    state.hints = [];
    renderAll();
  });

  // Action bar
  els.btnHint.addEventListener('click', requestHint);
  els.btnUndo.addEventListener('click', () => undoMove(false));
  els.btnSwapSide.addEventListener('click', () => {
    if (!isAiMode()) return;
    state.sidePref = state.humanColor === BLACK ? 'white' : 'black';
    startNewGame();
  });
  els.btnRestart.addEventListener('click', startNewGame);
  els.btnCopyRecord.addEventListener('click', copyMoveRecord);
  els.btnExportMoves.addEventListener('click', copyMoveRecord);

  // History click-to-review
  els.moveHistoryList.addEventListener('click', (e) => {
    const chip = e.target.closest('.move-chip');
    if (!chip) return;
    const idx = parseInt(chip.dataset.idx, 10);
    if (Number.isNaN(idx)) return;
    state.reviewIndex = idx === state.moves.length - 1 ? null : idx;
    renderAll();
  });
  els.btnReturnLive.addEventListener('click', () => {
    state.reviewIndex = null;
    renderAll();
  });

  // Modal buttons
  els.btnModalReview.addEventListener('click', () => {
    els.gameOverModal.classList.add('hidden');
  });
  els.btnModalRestart.addEventListener('click', startNewGame);

  // Initial game start
  startNewGame();
}

initUI();
