/**
 * js/board.js
 * Responsive SVG 15x15 Gomoku board renderer:
 * - Warm wooden texture & grid lines with Tengen + 4 star points
 * - Optional edge coordinates (A-O, 1-15)
 * - Radial-gradient Yunzi black & white stones with drop shadow & move numbers
 * - Hover ghost stone & mobile two-step confirm preview
 * - Coach overlays: heatmap dots, Renju forbidden red '×', threat/win line, hint rings
 */

import { BOARD_SIZE, EMPTY, BLACK, WHITE, COLS, toCoord } from './rules.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

// Coordinate system inside SVG viewBox
const CELL = 40;
const PAD = 34;
const GRID_SPAN = CELL * (BOARD_SIZE - 1); // 560
const VIEW_SIZE = GRID_SPAN + PAD * 2;     // 628

const STAR_POINTS = [
  [3, 3],
  [3, 11],
  [7, 7],   // Tengen (H8)
  [11, 3],
  [11, 11],
];

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

export class BoardView {
  constructor(container, callbacks = {}) {
    this.container = container;
    this.onCellClick = callbacks.onCellClick || (() => {});
    this.onForbiddenHover = callbacks.onForbiddenHover || (() => {});

    this.hoverCell = null;
    this.pendingCell = null; // Used in mobile two-step confirm mode
    this.lastState = null;

    this._buildBaseSvg();
    this._bindPointerEvents();
  }

  _coordToXY(r, c) {
    return {
      x: PAD + c * CELL,
      y: PAD + r * CELL,
    };
  }

  _clientToCell(clientX, clientY) {
    const rect = this.svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const svgX = ((clientX - rect.left) / rect.width) * VIEW_SIZE;
    const svgY = ((clientY - rect.top) / rect.height) * VIEW_SIZE;
    const c = Math.round((svgX - PAD) / CELL);
    const r = Math.round((svgY - PAD) / CELL);
    if (r < 0 || r >= BOARD_SIZE || c < 0 || c >= BOARD_SIZE) return null;
    // Check distance to intersection so clicking far outside doesn't snap awkwardly
    const { x, y } = this._coordToXY(r, c);
    if (Math.hypot(svgX - x, svgY - y) > CELL * 0.48) return null;
    return { r, c };
  }

  _buildBaseSvg() {
    this.container.innerHTML = '';
    const svg = svgEl('svg', {
      viewBox: `0 0 ${VIEW_SIZE} ${VIEW_SIZE}`,
      class: 'gomoku-svg',
      role: 'grid',
      'aria-label': '15×15 五子棋棋盘',
    });

    // Defs: wood gradient, stone gradients, shadows
    const defs = svgEl('defs');

    const woodGrad = svgEl('linearGradient', { id: 'woodBg', x1: '0%', y1: '0%', x2: '100%', y2: '100%' });
    woodGrad.appendChild(svgEl('stop', { offset: '0%', 'stop-color': '#edd09e' }));
    woodGrad.appendChild(svgEl('stop', { offset: '50%', 'stop-color': '#e4be83' }));
    woodGrad.appendChild(svgEl('stop', { offset: '100%', 'stop-color': '#d7ab69' }));
    defs.appendChild(woodGrad);

    const blackGrad = svgEl('radialGradient', { id: 'blackStone', cx: '34%', cy: '28%', r: '70%' });
    blackGrad.appendChild(svgEl('stop', { offset: '0%', 'stop-color': '#5c5c60' }));
    blackGrad.appendChild(svgEl('stop', { offset: '38%', 'stop-color': '#232327' }));
    blackGrad.appendChild(svgEl('stop', { offset: '100%', 'stop-color': '#0b0b0d' }));
    defs.appendChild(blackGrad);

    const whiteGrad = svgEl('radialGradient', { id: 'whiteStone', cx: '34%', cy: '28%', r: '72%' });
    whiteGrad.appendChild(svgEl('stop', { offset: '0%', 'stop-color': '#ffffff' }));
    whiteGrad.appendChild(svgEl('stop', { offset: '62%', 'stop-color': '#f2efe8' }));
    whiteGrad.appendChild(svgEl('stop', { offset: '100%', 'stop-color': '#ccc6b9' }));
    defs.appendChild(whiteGrad);

    const stoneShadow = svgEl('filter', { id: 'stoneShadow', x: '-25%', y: '-25%', width: '160%', height: '160%' });
    stoneShadow.appendChild(svgEl('feDropShadow', {
      dx: '1.4',
      dy: '2.2',
      stdDeviation: '1.8',
      'flood-color': '#2d1c08',
      'flood-opacity': '0.35',
    }));
    defs.appendChild(stoneShadow);

    svg.appendChild(defs);

    // Board base rectangle
    svg.appendChild(svgEl('rect', {
      x: 0,
      y: 0,
      width: VIEW_SIZE,
      height: VIEW_SIZE,
      rx: 10,
      fill: 'url(#woodBg)',
    }));

    // Subtle wood grain lines
    const grainGroup = svgEl('g', { opacity: '0.07', stroke: '#7b4d1b', 'stroke-width': '1.2' });
    for (let y = 18; y < VIEW_SIZE; y += 26) {
      const wave = (y % 52 === 18) ? 4 : -4;
      grainGroup.appendChild(svgEl('path', {
        d: `M 0 ${y} Q ${VIEW_SIZE * 0.33} ${y + wave} ${VIEW_SIZE * 0.66} ${y - wave} T ${VIEW_SIZE} ${y}`,
        fill: 'none',
      }));
    }
    svg.appendChild(grainGroup);

    // Outer frame border
    svg.appendChild(svgEl('rect', {
      x: PAD,
      y: PAD,
      width: GRID_SPAN,
      height: GRID_SPAN,
      fill: 'none',
      stroke: '#5b3a18',
      'stroke-width': '1.8',
    }));

    // Grid lines
    const gridGroup = svgEl('g', { stroke: '#6c4720', 'stroke-width': '1.05' });
    for (let i = 1; i < BOARD_SIZE - 1; i++) {
      const pos = PAD + i * CELL;
      gridGroup.appendChild(svgEl('line', { x1: PAD, y1: pos, x2: PAD + GRID_SPAN, y2: pos }));
      gridGroup.appendChild(svgEl('line', { x1: pos, y1: PAD, x2: pos, y2: PAD + GRID_SPAN }));
    }
    svg.appendChild(gridGroup);

    // Star points (Tengen + 4 corners)
    const starsGroup = svgEl('g', { fill: '#4e3113' });
    for (const [r, c] of STAR_POINTS) {
      const { x, y } = this._coordToXY(r, c);
      starsGroup.appendChild(svgEl('circle', { cx: x, cy: y, r: r === 7 && c === 7 ? 4.3 : 3.6 }));
    }
    svg.appendChild(starsGroup);

    // Dynamic layers
    this.coordsLayer = svgEl('g', { class: 'coords-layer' });
    this.heatmapLayer = svgEl('g', { class: 'heatmap-layer' });
    this.forbiddenLayer = svgEl('g', { class: 'forbidden-layer' });
    this.threatLayer = svgEl('g', { class: 'threat-layer' });
    this.stonesLayer = svgEl('g', { class: 'stones-layer' });
    this.overlayLayer = svgEl('g', { class: 'overlay-layer' });
    this.previewLayer = svgEl('g', { class: 'preview-layer' });

    svg.appendChild(this.coordsLayer);
    svg.appendChild(this.heatmapLayer);
    svg.appendChild(this.forbiddenLayer);
    svg.appendChild(this.threatLayer);
    svg.appendChild(this.stonesLayer);
    svg.appendChild(this.overlayLayer);
    svg.appendChild(this.previewLayer);

    this.svg = svg;
    this.container.appendChild(svg);
  }

  _bindPointerEvents() {
    this.svg.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      const cell = this._clientToCell(e.clientX, e.clientY);
      const changed =
        (cell === null && this.hoverCell !== null) ||
        (cell !== null && (!this.hoverCell || this.hoverCell.r !== cell.r || this.hoverCell.c !== cell.c));
      if (changed) {
        this.hoverCell = cell;
        this._renderPreview();
        this._checkForbiddenTooltip(cell);
      }
    });

    this.svg.addEventListener('pointerleave', () => {
      if (this.hoverCell) {
        this.hoverCell = null;
        this._renderPreview();
        this.onForbiddenHover(null);
      }
    });

    this.svg.addEventListener('click', (e) => {
      const cell = this._clientToCell(e.clientX, e.clientY);
      if (!cell) return;
      this.onCellClick(cell.r, cell.c);
    });
  }

  _checkForbiddenTooltip(cell) {
    if (!cell || !this.lastState || !this.lastState.forbiddenMoves) {
      this.onForbiddenHover(null);
      return;
    }
    const found = this.lastState.forbiddenMoves.find((f) => f.r === cell.r && f.c === cell.c);
    this.onForbiddenHover(found || null);
  }

  setPendingCell(cell) {
    this.pendingCell = cell;
    this._renderPreview();
  }

  render(state) {
    this.lastState = state;
    this._renderCoords(state.showCoords);
    this._renderHeatmap(state.heatmap || []);
    this._renderForbidden(state.forbiddenMoves || []);
    this._renderThreatLine(state.winLine || state.threatLine || null, Boolean(state.winLine));
    this._renderStones(state);
    this._renderHints(state.hints || []);
    this._renderPreview();
  }

  _renderCoords(show) {
    this.coordsLayer.innerHTML = '';
    if (!show) return;

    const attrs = {
      fill: '#6c4923',
      'font-size': '11.5',
      'font-weight': '600',
      'font-family': 'ui-monospace, SFMono-Regular, Menlo, monospace',
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
      'pointer-events': 'none',
    };

    for (let i = 0; i < BOARD_SIZE; i++) {
      const pos = PAD + i * CELL;
      // Top & bottom letters (A..O)
      const colTop = svgEl('text', { ...attrs, x: pos, y: 14 });
      colTop.textContent = COLS[i];
      this.coordsLayer.appendChild(colTop);

      const colBot = svgEl('text', { ...attrs, x: pos, y: VIEW_SIZE - 14 });
      colBot.textContent = COLS[i];
      this.coordsLayer.appendChild(colBot);

      // Left & right numbers (15..1)
      const rowLabel = String(BOARD_SIZE - i);
      const rowLeft = svgEl('text', { ...attrs, x: 14, y: pos });
      rowLeft.textContent = rowLabel;
      this.coordsLayer.appendChild(rowLeft);

      const rowRight = svgEl('text', { ...attrs, x: VIEW_SIZE - 14, y: pos });
      rowRight.textContent = rowLabel;
      this.coordsLayer.appendChild(rowRight);
    }
  }

  _renderHeatmap(markers) {
    this.heatmapLayer.innerHTML = '';
    if (!markers.length) return;

    for (const m of markers) {
      const { x, y } = this._coordToXY(m.r, m.c);
      let fill = '#3b82f6';
      let radius = 6.5;
      let opacity = 0.72;

      if (m.kind === 'defend-critical') {
        fill = '#e11d48'; // Crimson red
        radius = 8.5;
        opacity = 0.84;
      } else if (m.kind === 'defend') {
        fill = '#f97316'; // Warm orange
        radius = 7.2;
        opacity = 0.76;
      } else if (m.kind === 'attack-strong') {
        fill = '#0284c7'; // Rich sky blue
        radius = 7.4;
        opacity = 0.76;
      } else {
        fill = '#10b981'; // Emerald green
        radius = 6.2;
        opacity = 0.68;
      }

      const g = svgEl('g', { class: `heat-dot heat-${m.kind}`, 'pointer-events': 'none' });
      g.appendChild(svgEl('circle', {
        cx: x,
        cy: y,
        r: radius + 3.5,
        fill,
        opacity: opacity * 0.25,
      }));
      g.appendChild(svgEl('circle', {
        cx: x,
        cy: y,
        r: radius,
        fill,
        opacity,
        stroke: '#ffffff',
        'stroke-width': '1.4',
      }));
      const title = svgEl('title');
      title.textContent = `${toCoord(m.r, m.c)} · ${m.label}`;
      g.appendChild(title);
      this.heatmapLayer.appendChild(g);
    }
  }

  _renderForbidden(forbiddenMoves) {
    this.forbiddenLayer.innerHTML = '';
    if (!forbiddenMoves.length) return;

    for (const f of forbiddenMoves) {
      const { x, y } = this._coordToXY(f.r, f.c);
      const s = 7;
      const g = svgEl('g', {
        class: 'forbidden-mark',
        stroke: '#dc2626',
        'stroke-width': '2.4',
        'stroke-linecap': 'round',
        opacity: '0.78',
        'pointer-events': 'none',
      });
      g.appendChild(svgEl('circle', {
        cx: x,
        cy: y,
        r: 11,
        fill: '#fee2e2',
        stroke: 'none',
        opacity: '0.55',
      }));
      g.appendChild(svgEl('line', { x1: x - s, y1: y - s, x2: x + s, y2: y + s }));
      g.appendChild(svgEl('line', { x1: x + s, y1: y - s, x2: x - s, y2: y + s }));
      this.forbiddenLayer.appendChild(g);
    }
  }

  _renderThreatLine(line, isWinLine) {
    this.threatLayer.innerHTML = '';
    if (!line || !line.length) return;

    if (line.length >= 2) {
      const p1 = this._coordToXY(line[0].r, line[0].c);
      const p2 = this._coordToXY(line[line.length - 1].r, line[line.length - 1].c);
      this.threatLayer.appendChild(svgEl('line', {
        x1: p1.x,
        y1: p1.y,
        x2: p2.x,
        y2: p2.y,
        stroke: isWinLine ? '#d97706' : '#ef4444',
        'stroke-width': isWinLine ? '8' : '7',
        'stroke-linecap': 'round',
        opacity: isWinLine ? '0.62' : '0.45',
        class: isWinLine ? 'win-line-glow' : 'threat-line-pulse',
        'pointer-events': 'none',
      }));
    } else {
      const p = this._coordToXY(line[0].r, line[0].c);
      this.threatLayer.appendChild(svgEl('circle', {
        cx: p.x,
        cy: p.y,
        r: 17,
        fill: 'none',
        stroke: '#ef4444',
        'stroke-width': '3',
        class: 'threat-line-pulse',
        'pointer-events': 'none',
      }));
    }
  }

  _renderStones(state) {
    this.stonesLayer.innerHTML = '';
    const { board, moveNumbers, lastMove, showMoveNumbers, winLine } = state;
    const winSet = new Set((winLine || []).map((p) => `${p.r},${p.c}`));

    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        const v = board[r][c];
        if (v === EMPTY) continue;

        const { x, y } = this._coordToXY(r, c);
        const isBlack = v === BLACK;
        const isLast = lastMove && lastMove.r === r && lastMove.c === c;
        const isWin = winSet.has(`${r},${c}`);

        const g = svgEl('g', { class: 'stone-group', 'pointer-events': 'none' });
        g.appendChild(svgEl('circle', {
          cx: x,
          cy: y,
          r: CELL * 0.445,
          fill: isBlack ? 'url(#blackStone)' : 'url(#whiteStone)',
          stroke: isBlack ? '#09090b' : '#b8b1a3',
          'stroke-width': isBlack ? '0.6' : '0.9',
          filter: 'url(#stoneShadow)',
        }));

        if (isWin) {
          g.appendChild(svgEl('circle', {
            cx: x,
            cy: y,
            r: CELL * 0.445 + 1.5,
            fill: 'none',
            stroke: '#f59e0b',
            'stroke-width': '2.6',
          }));
        }

        const num = moveNumbers ? moveNumbers[r][c] : 0;
        if (showMoveNumbers && num > 0) {
          const txt = svgEl('text', {
            x,
            y: y + 0.5,
            fill: isLast ? '#ef4444' : isBlack ? '#f4f4f5' : '#1f2937',
            'font-size': num >= 100 ? '10.5' : '12',
            'font-weight': isLast ? '800' : '700',
            'font-family': 'system-ui, -apple-system, sans-serif',
            'text-anchor': 'middle',
            'dominant-baseline': 'central',
          });
          txt.textContent = String(num);
          g.appendChild(txt);

          if (isLast) {
            g.appendChild(svgEl('circle', {
              cx: x,
              cy: y,
              r: CELL * 0.445 - 1.5,
              fill: 'none',
              stroke: '#ef4444',
              'stroke-width': '1.8',
            }));
          }
        } else if (isLast) {
          // Crisp red dot on the latest stone
          g.appendChild(svgEl('circle', {
            cx: x,
            cy: y,
            r: 4.4,
            fill: '#ef4444',
            stroke: isBlack ? '#ffffff' : '#7f1d1d',
            'stroke-width': '1',
          }));
        }

        this.stonesLayer.appendChild(g);
      }
    }
  }

  _renderHints(hints) {
    this.overlayLayer.innerHTML = '';
    if (!hints.length) return;

    for (const h of hints) {
      const { x, y } = this._coordToXY(h.r, h.c);
      const isPrimary = h.rank === 1;
      const color = isPrimary ? '#0ea5e9' : '#10b981';

      const g = svgEl('g', { class: 'hint-marker', 'pointer-events': 'none' });
      g.appendChild(svgEl('circle', {
        cx: x,
        cy: y,
        r: 15.5,
        fill: color,
        'fill-opacity': isPrimary ? '0.2' : '0.14',
        stroke: color,
        'stroke-width': isPrimary ? '2.8' : '2.2',
        'stroke-dasharray': isPrimary ? 'none' : '4 3',
      }));
      g.appendChild(svgEl('circle', {
        cx: x + 11,
        cy: y - 11,
        r: 7.5,
        fill: color,
      }));
      const num = svgEl('text', {
        x: x + 11,
        y: y - 10.5,
        fill: '#ffffff',
        'font-size': '10.5',
        'font-weight': '800',
        'text-anchor': 'middle',
        'dominant-baseline': 'central',
      });
      num.textContent = String(h.rank);
      g.appendChild(num);
      this.overlayLayer.appendChild(g);
    }
  }

  _renderPreview() {
    this.previewLayer.innerHTML = '';
    const state = this.lastState;
    if (!state || !state.canInteract) return;

    // 1. Mobile/confirm pending cell preview (stronger ring)
    if (this.pendingCell) {
      const { r, c } = this.pendingCell;
      if (state.board[r][c] === EMPTY) {
        const { x, y } = this._coordToXY(r, c);
        const isBlack = state.turn === BLACK;
        const g = svgEl('g', { 'pointer-events': 'none' });
        g.appendChild(svgEl('circle', {
          cx: x,
          cy: y,
          r: CELL * 0.445,
          fill: isBlack ? 'url(#blackStone)' : 'url(#whiteStone)',
          opacity: '0.68',
          stroke: '#0ea5e9',
          'stroke-width': '2.4',
        }));
        g.appendChild(svgEl('circle', {
          cx: x,
          cy: y,
          r: CELL * 0.52,
          fill: 'none',
          stroke: '#0ea5e9',
          'stroke-width': '1.6',
          'stroke-dasharray': '4 3',
        }));
        this.previewLayer.appendChild(g);
      }
      return;
    }

    // 2. Desktop hover ghost stone
    if (this.hoverCell) {
      const { r, c } = this.hoverCell;
      if (state.board[r][c] === EMPTY) {
        const isForbidden = (state.forbiddenMoves || []).some((f) => f.r === r && f.c === c);
        if (isForbidden) return; // Don't draw normal ghost stone over a forbidden cell
        const { x, y } = this._coordToXY(r, c);
        const isBlack = state.turn === BLACK;
        this.previewLayer.appendChild(svgEl('circle', {
          cx: x,
          cy: y,
          r: CELL * 0.44,
          fill: isBlack ? 'url(#blackStone)' : 'url(#whiteStone)',
          opacity: '0.38',
          'pointer-events': 'none',
        }));
      }
    }
  }
}
