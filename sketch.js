/*
 * (worder) — a digital version of Jason Tagmire's Worder (Button Shy Games)
 * Built for p5.js 2.4 (uses async setup() + await loadJSON(), no preload()).
 *
 * The canvas draws the table; every action is also available through
 * the HTML controls in the side panel, so the game works with a keyboard
 * and a screen reader.
 */

// ---------------------------------------------------------------------------
// Card data: letters, point values and disc colours from the printed cards
// ---------------------------------------------------------------------------
const CARDS = [
  { letter: 'C', value: 1, word: 'one',   color: '#75667b', colorName: 'purple' },
  { letter: 'D', value: 2, word: 'two',   color: '#687f63', colorName: 'green' },
  { letter: 'H', value: 4, word: 'four',  color: '#866e72', colorName: 'rose' },
  { letter: 'L', value: 2, word: 'two',   color: '#7e805f', colorName: 'olive' },
  { letter: 'M', value: 1, word: 'one',   color: '#647f74', colorName: 'teal' },
  { letter: 'N', value: 5, word: 'five',  color: '#6a6d7c', colorName: 'blue-grey' },
  { letter: 'R', value: 4, word: 'four',  color: '#857762', colorName: 'tan' },
  { letter: 'T', value: 7, word: 'seven', color: '#817a5e', colorName: 'khaki' },
  { letter: 'S', value: 4, word: 'four',  color: '#836d60', colorName: 'terracotta' },
];

const MUST = 'must';
const CANNOT = 'cannot';
const WORD_LIST_URL = 'data/enable-words.json';
const CARD_RATIO = 1.36;          // card height / width (matches the real cards)
const MAX_WORD_LENGTH = 16;     // longest words in data/enable-words.json
const SCORES_KEY = 'worder.scores.v1';
const NAME_KEY = 'worder.player.v1';
const MAX_SAVED_GAMES = 2000;   // most recent games kept in the browser
const SAVE_FILE_FORMAT = 'worder-scores';
const SAVE_FILE_VERSION = 1;
const SCOREBOARD_ROWS = 10;

// Canvas palette
const WOOD = '#3b2618';
const CARD_FACE = '#f2efe6';
const CARD_EDGE = '#cfc6b0';
const LABEL_INK = '#f4e9d0';      // on wood: 12.6:1
const GOLD = '#ffd34d';           // highlight on wood: 10.7:1
const SKY = '#8fd3ff';            // second highlight on wood: 9.6:1

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let WORDS = [];
let WORD_SET = new Set();
const searchCache = new Map();

let game = null;
let hoverKey = null;        // candidate cell under the mouse
let focusKey = null;        // candidate cell focused from the panel
let candidateRects = [];    // hit boxes for clickable cells
let woodLayer = null;
let lastDescription = '';
let lastPointerType = 'mouse';   // 'touch' / 'pen' / 'mouse'
const ui = {};

// Saved scores (localStorage when available, memory otherwise)
let savedGames = [];
let playerName = 'Player 1';
let latestGameId = null;
let clearArmed = false;

// ---------------------------------------------------------------------------
// p5 lifecycle
// ---------------------------------------------------------------------------
async function setup() {
  updateHeaderHeight();
  const [w, h] = canvasSize();
  const cnv = createCanvas(w, h);
  cnv.parent('canvas-holder');
  pixelDensity(min(2, displayDensity()));
  textFont('Courier New');
  buildWoodLayer();
  watchCanvasHolder();
  grabUI();
  wireUI();
  savedGames = loadSavedGames();
  playerName = storageGet(NAME_KEY) || 'Player 1';
  renderScoreboard();

  setHeading('Loading…');
  setStatus('Loading the word list…');
  try {
    const data = await loadJSON(WORD_LIST_URL);
    buildDictionary(data);
  } catch (err) {
    console.error(err);
    setHeading('Word list missing');
    setStatus(`Could not load ${WORD_LIST_URL}. Run the game from a local web server (for example VS Code Live Server), not by opening the file directly.`);
    return;
  }
  newGame();
}

function draw() {
  image(woodLayer, 0, 0, width, height);
  if (!game) return;

  const layout = boardLayout();
  drawSidebar(layout);
  drawBoard(layout);

  // Hover preview only for a real mouse; touch has no hover
  const overCandidate = lastPointerType === 'mouse' ? candidateAt(mouseX, mouseY) : null;
  hoverKey = overCandidate;
  cursor(overCandidate ? HAND : ARROW);
}

function windowResized() {
  fitCanvas();
}

// Keep the canvas exactly the size of its holder (rotation, panel changes,
// on-screen keyboard, opening the board table...)
let fitQueued = false;
function watchCanvasHolder() {
  const track = e => { lastPointerType = e.pointerType || 'mouse'; };
  window.addEventListener('pointerdown', track, { passive: true });
  window.addEventListener('pointermove', track, { passive: true });
  const holder = document.getElementById('canvas-holder');
  if (window.ResizeObserver) new ResizeObserver(queueFit).observe(holder);
  window.addEventListener('orientationchange', () => setTimeout(queueFit, 250));
}
function queueFit() {
  if (fitQueued) return;
  fitQueued = true;
  requestAnimationFrame(() => { fitQueued = false; fitCanvas(); });
}
function fitCanvas() {
  updateHeaderHeight();
  const [w, h] = canvasSize();
  if (w !== width || h !== height) {
    resizeCanvas(w, h);
    buildWoodLayer();
  }
}
function updateHeaderHeight() {
  const header = document.querySelector('.site-header');
  const h = header ? header.offsetHeight : 56;
  document.documentElement.style.setProperty('--header-h', `${h}px`);
}

function mousePressed() {
  if (!game || game.phase !== 'place') return;
  const k = candidateAt(mouseX, mouseY);
  if (k) {
    const { r, c } = parseKey(k);
    placeAt(r, c);
  }
}

// ---------------------------------------------------------------------------
// Dictionary + word checks
// ---------------------------------------------------------------------------
function buildDictionary(data) {
  const groups = data.words || {};
  WORDS = [];
  for (const len of Object.keys(groups)) {
    for (const w of groups[len]) WORDS.push(String(w).toUpperCase());
  }
  WORD_SET = new Set(WORDS);
}

// True if the letters of seq appear in word in order (not necessarily adjacent)
function hasInOrder(word, seq) {
  let i = 0;
  for (const ch of word) {
    if (ch === seq[i]) i++;
    if (i === seq.length) return true;
  }
  return seq.length === 0;
}

function meetsRestriction(word) {
  const r = game.restriction.letter;
  return game.mode === MUST ? word.includes(r) : !word.includes(r);
}

function checkWord(raw, line) {
  const word = raw.trim().toUpperCase();
  const seqText = spaced(line.seq);
  const r = game.restriction.letter;
  if (!word) return { ok: false, word, msg: 'Type a word.' };
  if (!/^[A-Z]+$/.test(word)) return { ok: false, word, msg: 'Use letters only, with no spaces or punctuation.' };
  if (word.length < 2) return { ok: false, word, msg: 'Words need at least 2 letters.' };
  if (word.length > MAX_WORD_LENGTH) return { ok: false, word, msg: `The word list only goes up to ${MAX_WORD_LENGTH} letters. Try a shorter word.` };
  if (!hasInOrder(word, line.seq)) {
    return { ok: false, word, msg: line.seq.length === 1
      ? `${word} doesn't contain ${line.seq}.`
      : `${word} doesn't contain ${seqText} in that order.` };
  }
  if (!meetsRestriction(word)) {
    return { ok: false, word, msg: game.mode === MUST ? `${word} must use ${r}.` : `${word} can't use ${r}.` };
  }
  if (!WORD_SET.has(word)) return { ok: false, word, msg: `${word} isn't in the word list.` };
  return { ok: true, word, msg: '' };
}

function findWords(seq) {
  const cacheKey = `${seq}|${game.mode}|${game.restriction.letter}`;
  if (!searchCache.has(cacheKey)) {
    searchCache.set(cacheKey, WORDS.filter(w => hasInOrder(w, seq) && meetsRestriction(w)));
  }
  return searchCache.get(cacheKey);
}

// A few short example words for hints and the end-of-game screen
function exampleWords(seq, n) {
  const pool = findWords(seq).slice().sort((a, b) => a.length - b.length).slice(0, 60);
  return shuffle(pool).slice(0, n);
}

// ---------------------------------------------------------------------------
// Game flow
// ---------------------------------------------------------------------------
function newGame() {
  const deck = shuffle(CARDS.slice());
  game = {
    deck,
    restriction: deck.pop(),
    mode: null,
    placed: new Map(),   // "r,c" -> card
    current: null,       // card in hand
    pending: null,       // {r,c} of the card waiting for words
    lines: [],           // rows/columns that need words
    hintLevel: [],
    log: [],
    removed: null,       // card removed when stuck
    end: null,
    phase: 'mode',
  };
  searchCache.clear();
  ui.playerName.value = playerName;
  renderUI();
  setStatus('New game. Enter your name, then pick a rule for the restriction card.');
}

function chooseMode(mode) {
  playerName = ui.playerName.value.trim().slice(0, 24) || 'Player 1';
  storageSet(NAME_KEY, playerName);
  game.mode = mode;
  searchCache.clear();
  const r = game.restriction.letter;
  const rule = mode === MUST ? `Every word must use ${r}.` : `No word can use ${r}.`;
  drawNext(rule + ' ');
}

function drawNext(prefix = '') {
  if (game.deck.length === 0) {
    endGame('complete', prefix);
    return;
  }
  game.current = game.deck.pop();
  if (game.placed.size === 0) {
    placeAt(0, 0, `${prefix}The first card is ${cardName(game.current)}. It goes in the top-left corner. Give a word that uses ${game.current.letter}.`);
    return;
  }
  game.phase = 'place';
  renderUI();
  setStatus(`${prefix}You drew ${cardName(game.current)}.`);
  const first = ui.spotList.querySelector('button');
  if (first) first.focus();
}

function placeAt(r, c, message) {
  const card = game.current;
  game.placed.set(cellKey(r, c), card);
  game.pending = { r, c };
  game.lines = linesThrough(r, c);
  game.hintLevel = game.lines.map(() => 0);
  game.phase = 'word';
  focusKey = null;
  renderUI();
  const n = game.lines.length;
  setStatus(message || `Placed ${card.letter} at ${spotName(r, c)}. Now give ${n === 1 ? 'a word' : `${n} words, one for the row and one for the column`}.`);
  const firstInput = ui.wordFields.querySelector('input');
  if (firstInput) firstInput.focus();
}

function changeSpot() {
  if (!game.pending || game.placed.size <= 1) return;
  game.placed.delete(cellKey(game.pending.r, game.pending.c));
  game.pending = null;
  game.lines = [];
  game.phase = 'place';
  renderUI();
  setStatus(`${cardName(game.current)} is back in your hand. Choose another spot.`);
  const first = ui.spotList.querySelector('button');
  if (first) first.focus();
}

function giveUp() {
  if (game.phase !== 'word') return;
  const examples = game.lines.map(line => ({ line, words: exampleWords(line.seq, 3) }));
  game.placed.delete(cellKey(game.pending.r, game.pending.c));
  game.removed = game.current;
  game.current = null;
  game.pending = null;
  game.lines = [];
  endGame('stuck', '', examples);
}

function submitWords(event) {
  event.preventDefault();
  if (game.phase !== 'word') return;

  let firstBad = null;
  const accepted = [];
  game.lines.forEach((line, i) => {
    const input = document.getElementById(`word-${i}`);
    const err = document.getElementById(`word-${i}-err`);
    const res = checkWord(input.value, line);
    input.setAttribute('aria-invalid', res.ok ? 'false' : 'true');
    err.textContent = res.msg;
    if (!res.ok && !firstBad) firstBad = input;
    accepted.push(res.word);
  });

  if (firstBad) {
    setStatus('Not quite. Check the message under the highlighted word.');
    firstBad.focus();
    return;
  }

  game.lines.forEach((line, i) => game.log.push({ label: lineLabel(line), word: accepted[i] }));
  const msg = `Accepted ${accepted.join(' and ')} (score ${computeScore().final}). `;
  game.current = null;
  game.pending = null;
  game.lines = [];
  drawNext(msg);
}

function giveHint() {
  if (game.phase !== 'word') return;
  game.lines.forEach((line, i) => {
    const hintEl = document.getElementById(`word-${i}-hint`);
    const all = findWords(line.seq);
    game.hintLevel[i]++;
    if (all.length === 0) {
      hintEl.textContent = 'No word in the list fits this one. You may need to say "I can\'t make a word" or choose a different spot.';
    } else if (game.hintLevel[i] === 1) {
      hintEl.textContent = `${all.length.toLocaleString()} word${all.length === 1 ? '' : 's'} in the list would work. Press Hint again for an example.`;
    } else {
      hintEl.textContent = `Try: ${exampleWords(line.seq, 1)[0]}`;
    }
  });
  setStatus('Hint shown under each word box.');
}

// Longest row x longest column, then +/- the restriction value
function computeScore() {
  const row = longestRun(0, 1);
  const col = longestRun(1, 0);
  const product = row.length * col.length;
  const v = game.restriction.value;
  const adjust = game.mode === MUST ? -v : v;
  return { row, col, product, adjust, final: product + adjust };
}

function endGame(reason, prefix = '', examples = []) {
  game.end = { reason, examples, ...computeScore() };
  game.phase = 'over';
  game.current = null;
  game.saveResult = saveGame();
  renderUI();
  setStatus(`${prefix}Game over. Final score: ${game.end.final}.`);
  ui.heading.focus();
}

// ---------------------------------------------------------------------------
// Board logic
// ---------------------------------------------------------------------------
function cellKey(r, c) { return `${r},${c}`; }
function parseKey(k) { const [r, c] = k.split(',').map(Number); return { r, c }; }

// Empty cells directly below or right of a placed card
function getCandidates() {
  const out = new Map();
  for (const k of game.placed.keys()) {
    const { r, c } = parseKey(k);
    for (const [nr, nc] of [[r + 1, c], [r, c + 1]]) {
      const nk = cellKey(nr, nc);
      if (!game.placed.has(nk)) out.set(nk, { r: nr, c: nc, key: nk });
    }
  }
  return [...out.values()].sort((a, b) => a.r - b.r || a.c - b.c);
}

// Continuous run of cards through (r,c) in direction (dr,dc)
function runThrough(r, c, dr, dc) {
  let sr = r, sc = c;
  while (game.placed.has(cellKey(sr - dr, sc - dc))) { sr -= dr; sc -= dc; }
  const cells = [];
  while (game.placed.has(cellKey(sr, sc))) {
    cells.push({ r: sr, c: sc, card: game.placed.get(cellKey(sr, sc)) });
    sr += dr; sc += dc;
  }
  return cells;
}

function linesThrough(r, c) {
  const lines = [];
  const row = runThrough(r, c, 0, 1);
  const col = runThrough(r, c, 1, 0);
  if (row.length > 1) lines.push({ dir: 'row', cells: row, seq: row.map(x => x.card.letter).join('') });
  if (col.length > 1) lines.push({ dir: 'column', cells: col, seq: col.map(x => x.card.letter).join('') });
  if (lines.length === 0) {
    const card = game.placed.get(cellKey(r, c));
    lines.push({ dir: 'single', cells: [{ r, c, card }], seq: card.letter });
  }
  return lines;
}

// Longest unbroken row (dr=0,dc=1) or column (dr=1,dc=0)
function longestRun(dr, dc) {
  let best = [];
  for (const k of game.placed.keys()) {
    const { r, c } = parseKey(k);
    if (game.placed.has(cellKey(r - dr, c - dc))) continue; // not the start of a run
    const run = runThrough(r, c, dr, dc);
    if (run.length > best.length) best = run;
  }
  return best;
}

function gridExtent() {
  let maxR = -1, maxC = -1;
  for (const k of game.placed.keys()) {
    const { r, c } = parseKey(k);
    maxR = max(maxR, r); maxC = max(maxC, c);
  }
  return { maxR, maxC };
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------
function canvasSize() {
  const holder = document.getElementById('canvas-holder');
  const w = holder ? holder.clientWidth : 800;
  const h = holder ? holder.clientHeight : 600;
  return [max(120, floor(w)), max(120, floor(h))];
}

function buildWoodLayer() {
  woodLayer = createGraphics(width, height);
  woodLayer.pixelDensity(1);
  woodLayer.background(WOOD);
  woodLayer.noFill();
  noiseSeed(7);
  for (let y = 0; y < height; y += 3) {
    const n = noise(y * 0.02);
    woodLayer.stroke(255, 255, 255, 6 + n * 10);
    woodLayer.strokeWeight(1);
    woodLayer.beginShape();
    for (let x = 0; x <= width; x += 40) {
      woodLayer.vertex(x, y + (noise(x * 0.004, y * 0.03) - 0.5) * 8);
    }
    woodLayer.endShape();
  }
}

function sideWidth() { return constrain(width * 0.18, 88, 170); }

function boardLayout() {
  const side = sideWidth();
  const pad = constrain(min(width, height) * 0.025, 8, 18);
  const bx = side + pad;
  const by = pad;
  const bw = width - bx - pad;
  const bh = height - 2 * pad;
  const cands = game.phase === 'place' ? getCandidates() : [];
  const ext = gridExtent();
  let maxR = max(2, ext.maxR), maxC = max(2, ext.maxC);
  for (const p of cands) { maxR = max(maxR, p.r); maxC = max(maxC, p.c); }
  const cellW = min(bw / (maxC + 1), bh / ((maxR + 1) * CARD_RATIO), 170);
  return { side, pad, bx, by, cellW, cellH: cellW * CARD_RATIO, cands };
}

function cellRect(L, r, c) {
  const gap = L.cellW * 0.07;
  return {
    x: L.bx + c * L.cellW + gap / 2,
    y: L.by + r * L.cellH + gap / 2,
    w: L.cellW - gap,
    h: L.cellH - gap,
  };
}

function drawSidebar(L) {
  const s = L.side;
  const mid = s / 2 + 4;
  const labelH = constrain(s * 0.11, 13, 18);
  const modeH = constrain(s * 0.14, 16, 24);
  const scoreH = constrain(height * 0.09, 34, 50);
  const avail = height - 2 * L.pad;
  // Size the two cards so restriction + hand + score always fit the height
  const fixed = labelH * 2 + modeH + scoreH + 18;
  const cw = max(30, min(s * 0.64, (avail - fixed) / (2 * CARD_RATIO)));
  const ch = cw * CARD_RATIO;
  const cx = mid - cw / 2;
  let y = L.pad;

  // Sidebar divider
  stroke(255, 255, 255, 40);
  strokeWeight(1);
  line(s + 2, L.pad, s + 2, height - L.pad);

  // Restriction
  sideLabel('RESTRICTION', mid, y);
  y += labelH;
  drawCard(game.restriction, cx, y, cw);
  y += ch + 4;
  noStroke();
  fill(game.mode ? GOLD : LABEL_INK);
  textAlign(CENTER, TOP);
  textStyle(BOLD);
  textSize(constrain(s * 0.085, 9, 14));
  const r = game.restriction.letter;
  const modeText = game.mode === MUST ? `MUST USE ${r}` : game.mode === CANNOT ? `CANNOT USE ${r}` : 'choose a rule';
  text(modeText, mid, y);
  y += modeH;

  // Drawn / removed card
  if (game.phase === 'over' && game.removed) {
    sideLabel('REMOVED', mid, y);
    y += labelH;
    drawCard(game.removed, cx, y, cw);   // full opacity so its text keeps 4.5:1+
  } else {
    sideLabel('IN HAND', mid, y);
    y += labelH;
    if (game.current && game.phase === 'place') drawCard(game.current, cx, y, cw);
    else drawEmptySlot(cx, y, cw, ch);
  }
  y += ch + 10;

  // Running score
  if (game.mode && game.placed.size > 0) {
    const sc = game.end ? game.end.final : computeScore().final;
    sideLabel(game.phase === 'over' ? 'FINAL' : 'SCORE', mid, y);
    noStroke();
    fill(GOLD);
    textAlign(CENTER, TOP);
    textStyle(BOLD);
    textSize(constrain(scoreH * 0.55, 16, 30));
    text(sc, mid, y + labelH - 2);
  }
  y += scoreH;

  // Deck (only when there is room)
  const roomLeft = height - L.pad - y;
  if (roomLeft > labelH + 24) {
    sideLabel(`DECK · ${game.deck.length}`, mid, y);
    y += labelH;
    const bw = cw * 0.9;
    const bh = min(bw * CARD_RATIO * 0.5, roomLeft - labelH - 12);
    for (let i = 0; i < min(game.deck.length, 6); i++) drawCardBack(mid - bw / 2 + i * 2, y + i * 2, bw, bh);
  }
}

function sideLabel(t, x, y) {
  noStroke();
  fill(LABEL_INK);
  textAlign(CENTER, TOP);
  textStyle(BOLD);
  textSize(constrain(sideWidth() * 0.075, 9, 13));
  text(t, x, y);
}

function drawBoard(L) {
  candidateRects = [];

  // Placed cards
  for (const [k, card] of game.placed) {
    const { r, c } = parseKey(k);
    const R = cellRect(L, r, c);
    drawCard(card, R.x, R.y, R.w);
  }

  // Lines needing words
  if (game.phase === 'word') {
    for (const line of game.lines) outlineRun(L, line.cells, GOLD, 4);
    if (game.pending) {
      const R = cellRect(L, game.pending.r, game.pending.c);
      noFill();
      stroke(GOLD);
      strokeWeight(3);
      drawingContext.setLineDash([6, 4]);
      rect(R.x - 7, R.y - 7, R.w + 14, R.h + 14, 12);
      drawingContext.setLineDash([]);
    }
  }

  // Final scoring runs
  if (game.phase === 'over' && game.end) {
    if (game.end.row.length) outlineRun(L, game.end.row, GOLD, 4);
    if (game.end.col.length) outlineRun(L, game.end.col, SKY, 4, -6);   // outside the gold row outline
  }

  // Candidate spots
  for (const cand of L.cands) {
    const R = cellRect(L, cand.r, cand.c);
    candidateRects.push({ key: cand.key, ...R });
    const active = cand.key === hoverKey || cand.key === focusKey;
    drawCandidate(R, active);
  }
}

function outlineRun(L, cells, col, weight, inset = 0) {
  if (!cells.length) return;
  const a = cellRect(L, cells[0].r, cells[0].c);
  const b = cellRect(L, cells[cells.length - 1].r, cells[cells.length - 1].c);
  const m = 4 - inset;
  noFill();
  stroke(col);
  strokeWeight(weight);
  rect(a.x - m, a.y - m, b.x + b.w - a.x + 2 * m, b.y + b.h - a.y + 2 * m, 10);
}

function drawCandidate(R, active) {
  push();
  drawingContext.setLineDash([7, 6]);
  strokeWeight(active ? 4 : 2);
  stroke(active ? GOLD : LABEL_INK);
  fill(active ? 'rgba(255,211,77,0.18)' : 'rgba(255,255,255,0.06)');
  rect(R.x, R.y, R.w, R.h, 8);
  drawingContext.setLineDash([]);
  pop();
  if (active && game.current) {
    // Preview at full opacity (keeps text contrast); dashed gold frame on top marks it as a preview
    drawCard(game.current, R.x, R.y, R.w);
    push();
    noFill();
    stroke(GOLD);
    strokeWeight(4);
    drawingContext.setLineDash([7, 6]);
    rect(R.x - 3, R.y - 3, R.w + 6, R.h + 6, 10);
    drawingContext.setLineDash([]);
    pop();
  } else {
    noStroke();
    fill(LABEL_INK);
    textAlign(CENTER, CENTER);
    textStyle(BOLD);
    textSize(R.w * 0.4);
    text('+', R.x + R.w / 2, R.y + R.h / 2);
  }
}

// One letter card. x,y = top-left, w = width.
function drawCard(card, x, y, w, opts = {}) {
  const h = w * CARD_RATIO;
  const ctx = drawingContext;
  push();
  if (opts.faded) ctx.globalAlpha = 0.55;

  // Shadow + face
  noStroke();
  fill(0, 0, 0, 70);
  rect(x + 2, y + 3, w, h, w * 0.06);
  fill(CARD_FACE);
  stroke(CARD_EDGE);
  strokeWeight(1);
  rect(x, y, w, h, w * 0.06);

  // Typewriter-key disc
  const cx = x + w / 2;
  const cy = y + h * 0.42;
  const rOuter = w * 0.37;
  const rInner = rOuter * 0.78;

  let g = ctx.createRadialGradient(cx - rOuter * 0.3, cy - rOuter * 0.35, rOuter * 0.1, cx, cy, rOuter);
  g.addColorStop(0, '#7a7a7a');
  g.addColorStop(1, '#2f2f2f');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(cx, cy, rOuter, 0, TWO_PI); ctx.fill();

  ctx.strokeStyle = '#1e1e1e';
  ctx.lineWidth = max(1, w * 0.012);
  ctx.beginPath(); ctx.arc(cx, cy, rInner + ctx.lineWidth / 2, 0, TWO_PI); ctx.stroke();

  g = ctx.createRadialGradient(cx - rInner * 0.25, cy - rInner * 0.3, rInner * 0.05, cx, cy, rInner);
  g.addColorStop(0, mixHex(card.color, '#ffffff', 0.14));
  g.addColorStop(1, card.color);
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(cx, cy, rInner, 0, TWO_PI); ctx.fill();

  // Letter. Large bold letters meet 3:1 on every disc colour. When a crowded
  // board shrinks them below WCAG "large text" (18.66px bold) they need 4.5:1,
  // so a thin card-coloured outline is added; disc colours stay exact.
  const letterSize = rInner * 1.35;
  textFont('Courier New');
  textStyle(BOLD);
  textAlign(CENTER, CENTER);
  textSize(letterSize);
  if (letterSize < 18.66) {
    noFill();
    stroke(CARD_FACE);
    strokeWeight(max(1.5, letterSize * 0.16));
    drawingContext.lineJoin = 'round';
    text(card.letter, cx, cy + rInner * 0.06);
  }
  noStroke();
  fill('#141414');
  text(card.letter, cx, cy + rInner * 0.06);

  // Value word, shrunk if needed so it always fits inside the card
  const label = `(${card.word})`;
  fill('#3a3a3a');
  textStyle(NORMAL);
  textSize(max(9, w * 0.11));
  const fitW = w * 0.9;
  if (textWidth(label) > fitW) textSize(textSize() * fitW / textWidth(label));
  text(label, cx, y + h * 0.86);
  ctx.globalAlpha = 1;
  pop();
}

function drawCardBack(x, y, w, h = w * CARD_RATIO * 0.5) {
  // Only the top part of the stack is shown
  fill('#24201b');
  stroke(CARD_EDGE);
  strokeWeight(1);
  rect(x, y, w, h, w * 0.06);
  noStroke();
  fill(LABEL_INK);
  textAlign(CENTER, CENTER);
  textStyle(BOLD);
  textSize(min(w * 0.15, h * 0.4));
  text('(worder)', x + w / 2, y + h / 2);
}

function drawEmptySlot(x, y, w, h) {
  push();
  noFill();
  stroke('#b3a58f');            // 4.9:1 on the wood (non-text 3:1)
  strokeWeight(1.5);
  drawingContext.setLineDash([5, 5]);
  rect(x, y, w, h, w * 0.06);
  pop();
}

function candidateAt(mx, my) {
  for (const R of candidateRects) {
    if (mx >= R.x && mx <= R.x + R.w && my >= R.y && my <= R.y + R.h) return R.key;
  }
  return null;
}

function mixHex(a, b, t) {
  const pa = hexToRgb(a), pb = hexToRgb(b);
  const m = pa.map((v, i) => round(v + (pb[i] - v) * t));
  return `rgb(${m[0]}, ${m[1]}, ${m[2]})`;
}
function hexToRgb(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------
function cardName(card) { return `${card.letter} (${card.word})`; }
function spaced(seq) { return seq.split('').join(', '); }
function spotName(r, c) { return `row ${r + 1}, column ${c + 1}`; }

function lineLabel(line) {
  if (line.dir === 'single') return `${line.seq}`;
  return `${line.dir === 'row' ? 'Row' : 'Column'} ${line.seq.split('').join('-')}`;
}

function spotDescription(cand) {
  const above = game.placed.get(cellKey(cand.r - 1, cand.c));
  const left = game.placed.get(cellKey(cand.r, cand.c - 1));
  const right = game.placed.get(cellKey(cand.r, cand.c + 1));
  const below = game.placed.get(cellKey(cand.r + 1, cand.c));
  const parts = [];
  if (above) parts.push(`below ${above.letter}`);
  if (left) parts.push(`right of ${left.letter}`);
  if (right) parts.push(`left of ${right.letter}`);
  if (below) parts.push(`above ${below.letter}`);
  const where = parts.join(' and ');
  return `${where.charAt(0).toUpperCase()}${where.slice(1)} (${spotName(cand.r, cand.c)})`;
}

// ---------------------------------------------------------------------------
// DOM / accessibility
// ---------------------------------------------------------------------------
function grabUI() {
  const $ = id => document.getElementById(id);
  Object.assign(ui, {
    heading: $('panel-heading'),
    status: $('status'),
    mode: $('mode-controls'),
    modeIntro: $('mode-intro'),
    modeMust: $('mode-must'),
    modeCannot: $('mode-cannot'),
    reshuffle: $('reshuffle'),
    place: $('place-controls'),
    placeIntro: $('place-intro'),
    spotList: $('spot-list'),
    form: $('word-form'),
    wordFields: $('word-fields'),
    hint: $('hint-btn'),
    changeSpot: $('change-spot'),
    giveUp: $('give-up'),
    over: $('over-controls'),
    endReason: $('end-reason'),
    scoreList: $('score-list'),
    endExamples: $('end-examples'),
    playAgain: $('play-again'),
    log: $('word-log'),
    logEmpty: $('word-log-empty'),
    boardTable: $('board-table'),
    playerName: $('player-name'),
    liveScore: $('live-score'),
    liveScoreList: $('live-score-list'),
    playerLabel: $('player-label'),
    savedNote: $('saved-note'),
    playerSummary: $('player-summary'),
    scoreTable: $('score-table'),
    clearScores: $('clear-scores'),
    exportScores: $('export-scores'),
    importScores: $('import-scores'),
    importFile: $('import-file'),
    fileStatus: $('file-status'),
  });
}

function wireUI() {
  ui.modeMust.addEventListener('click', () => chooseMode(MUST));
  ui.modeCannot.addEventListener('click', () => chooseMode(CANNOT));
  ui.reshuffle.addEventListener('click', newGame);
  ui.form.addEventListener('submit', submitWords);
  ui.hint.addEventListener('click', giveHint);
  ui.changeSpot.addEventListener('click', changeSpot);
  ui.giveUp.addEventListener('click', giveUp);
  ui.playAgain.addEventListener('click', () => { newGame(); ui.playerName.focus(); });
  // Enter in the name box moves to the rule buttons but never picks one by itself (WCAG 3.2.2)
  ui.playerName.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); ui.modeMust.focus(); }
  });
  ui.clearScores.addEventListener('click', clearScores);
  ui.clearScores.addEventListener('blur', disarmClear);
  ui.exportScores.addEventListener('click', exportScores);
  ui.importScores.addEventListener('click', () => ui.importFile.click());
  ui.importFile.addEventListener('change', importScores);
}

function setStatus(msg) { ui.status.textContent = msg; }
function setHeading(msg) { ui.heading.textContent = msg; }

function renderUI() {
  const p = game.phase;
  ui.mode.hidden = p !== 'mode';
  ui.place.hidden = p !== 'place';
  ui.form.hidden = p !== 'word';
  ui.over.hidden = p !== 'over';

  const r = game.restriction;
  if (p === 'mode') {
    setHeading('Choose your restriction');
    ui.modeIntro.textContent = `Your restriction card is ${cardName(r)}. It applies to every word you make this game.`;
    ui.modeMust.innerHTML = `Must use ${r.letter}<span class="sub">Subtract ${r.value} at the end</span>`;
    ui.modeCannot.innerHTML = `Cannot use ${r.letter}<span class="sub">Add ${r.value} at the end</span>`;
  }

  if (p === 'place') {
    setHeading(`Place the ${game.current.letter} card`);
    ui.placeIntro.textContent = `Place it directly below or to the right of a card: tap a dashed space on the board or pick a spot here.`;
    ui.spotList.innerHTML = '';
    for (const cand of getCandidates()) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn secondary';
      b.textContent = spotDescription(cand);
      b.addEventListener('click', () => placeAt(cand.r, cand.c));
      b.addEventListener('focus', () => { focusKey = cand.key; });
      b.addEventListener('blur', () => { if (focusKey === cand.key) focusKey = null; });
      b.addEventListener('mouseenter', () => { focusKey = cand.key; });
      b.addEventListener('mouseleave', () => { if (document.activeElement !== b) focusKey = null; });
      li.appendChild(b);
      ui.spotList.appendChild(li);
    }
  }

  if (p === 'word') {
    setHeading(game.lines.length === 1 ? 'Make a word' : 'Make two words');
    ui.wordFields.innerHTML = '';
    const ruleText = game.mode === MUST ? `must use ${r.letter}` : `can't use ${r.letter}`;
    game.lines.forEach((line, i) => {
      const id = `word-${i}`;
      const label = line.dir === 'single' ? 'Word using' : line.dir === 'row' ? 'Row, left to right:' : 'Column, top to bottom:';
      const help = line.seq.length === 1
        ? `Contains ${line.seq} and ${ruleText}.`
        : `Contains ${spaced(line.seq)} in that order and ${ruleText}.`;
      const wrap = document.createElement('div');
      wrap.className = 'word-field';
      wrap.innerHTML = `
        <label for="${id}">${label} <span class="seq">${line.seq.split('').join(' ')}</span></label>
        <p class="help" id="${id}-help">${help}</p>
        <input id="${id}" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false"
               maxlength="${MAX_WORD_LENGTH + 4}" aria-invalid="false" aria-describedby="${id}-help ${id}-err ${id}-hint">
        <p class="field-error" id="${id}-err" aria-live="polite"></p>
        <p class="field-hint" id="${id}-hint" aria-live="polite"></p>`;
      ui.wordFields.appendChild(wrap);
    });
    ui.changeSpot.hidden = game.placed.size <= 1;
  }

  if (p === 'over') {
    const e = game.end;
    setHeading('Game over');
    ui.endReason.textContent = e.reason === 'complete'
      ? 'You placed all 8 cards!'
      : `You couldn't make a word with ${cardName(game.removed)}, so it was removed from the board.`;
    const rowTxt = e.row.length ? ` (${e.row.map(x => x.card.letter).join(' ')})` : '';
    const colTxt = e.col.length ? ` (${e.col.map(x => x.card.letter).join(' ')})` : '';
    const sign = e.adjust >= 0 ? '+' : '−';
    ui.scoreList.innerHTML = `
      <dt>Longest row<span class="visually-hidden">, outlined in gold</span></dt><dd>${e.row.length}${rowTxt}</dd>
      <dt>Longest column<span class="visually-hidden">, outlined in light blue</span></dt><dd>${e.col.length}${colTxt}</dd>
      <dt>Row × column</dt><dd>${e.row.length} × ${e.col.length} = ${e.product}</dd>
      <dt>${game.mode === MUST ? 'Must use' : 'Cannot use'} ${r.letter} (${r.word})</dt><dd>${sign}${abs(e.adjust)}</dd>
      <dt class="final">Final score</dt><dd class="final"><strong>${e.final}</strong></dd>`;
    const sr = game.saveResult;
    ui.savedNote.textContent = !sr ? '' : sr.firstGame
      ? `Saved to the scoreboard for ${playerName}. First game recorded!`
      : sr.personalBest
        ? `Saved to the scoreboard. New personal best for ${playerName}! (Previous best: ${sr.previousBest})`
        : `Saved to the scoreboard for ${playerName}. Personal best: ${sr.previousBest}.`;
    if (e.reason === 'stuck' && e.examples.length) {
      const bits = e.examples.map(({ line, words }) => words.length
        ? `${lineLabel(line)}: ${words.join(', ')}`
        : `${lineLabel(line)}: no word in the list fits`);
      ui.endExamples.textContent = `Words that would have worked — ${bits.join('; ')}.`;
    } else {
      ui.endExamples.textContent = '';
    }
  }

  renderLiveScore();
  renderLog();
  renderBoardTable();
  renderScoreboard();
  updateDescription();
}

function renderLog() {
  ui.log.innerHTML = '';
  for (const entry of game.log) {
    const li = document.createElement('li');
    li.innerHTML = `${entry.label}: <span class="w">${entry.word}</span>`;
    ui.log.appendChild(li);
  }
  ui.logEmpty.hidden = game.log.length > 0;
}

function renderBoardTable() {
  const { maxR, maxC } = gridExtent();
  if (maxR < 0) {
    ui.boardTable.innerHTML = '<p>No cards on the board yet.</p>';
    return;
  }
  let html = '<table class="board"><caption class="visually-hidden">Placed cards. Row 1 is the top, column 1 is the left.</caption><thead><tr><td></td>';
  for (let c = 0; c <= maxC; c++) html += `<th scope="col">Column ${c + 1}</th>`;
  html += '</tr></thead><tbody>';
  for (let r = 0; r <= maxR; r++) {
    html += `<tr><th scope="row">Row ${r + 1}</th>`;
    for (let c = 0; c <= maxC; c++) {
      const card = game.placed.get(cellKey(r, c));
      html += card ? `<td>${cardName(card)}</td>` : '<td><span aria-hidden="true">·</span><span class="visually-hidden">empty</span></td>';
    }
    html += '</tr>';
  }
  html += '</tbody></table>';
  ui.boardTable.innerHTML = html;
}

function updateDescription() {
  const r = game.restriction;
  const rule = game.mode === MUST ? `must use ${r.letter}` : game.mode === CANNOT ? `cannot use ${r.letter}` : 'rule not chosen yet';
  const { maxR, maxC } = gridExtent();
  const rows = [];
  for (let y = 0; y <= maxR; y++) {
    const cells = [];
    for (let x = 0; x <= maxC; x++) {
      const card = game.placed.get(cellKey(y, x));
      cells.push(card ? card.letter : 'empty');
    }
    rows.push(`Row ${y + 1}: ${cells.join(', ')}.`);
  }
  const hand = game.current && game.phase === 'place' ? ` In hand: ${cardName(game.current)}.` : '';
  const desc = `Worder table. Restriction card ${cardName(r)}, ${rule}. ${game.deck.length} cards left in the deck.${hand} ` +
    (rows.length ? rows.join(' ') : 'No cards placed yet.');
  if (desc !== lastDescription) {
    describe(desc);
    lastDescription = desc;
  }
}

// ---------------------------------------------------------------------------
// Running score + saved scoreboard
// ---------------------------------------------------------------------------
function renderLiveScore() {
  const show = game.mode && game.phase !== 'over';
  ui.liveScore.hidden = !show;
  if (!show) return;
  const sc = computeScore();
  const r = game.restriction;
  const sign = sc.adjust >= 0 ? '+' : '−';
  ui.playerLabel.textContent = playerName;
  ui.liveScoreList.innerHTML = `
    <dt>Longest row × column</dt><dd>${sc.row.length} × ${sc.col.length} = ${sc.product}</dd>
    <dt>${game.mode === MUST ? 'Must use' : 'Cannot use'} ${r.letter}</dt><dd>${sign}${abs(sc.adjust)}</dd>
    <dt class="final">Total</dt><dd class="final"><strong>${sc.final}</strong></dd>`;
}

function saveGame() {
  const e = game.end;
  const mine = savedGames.filter(g => sameName(g.player, playerName));
  const previousBest = mine.length ? Math.max(...mine.map(g => g.score)) : null;
  const record = {
    id: `${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
    player: playerName,
    score: e.final,
    mode: game.mode,
    restriction: game.restriction.letter,
    restrictionValue: game.restriction.value,
    row: e.row.length,
    col: e.col.length,
    cards: game.placed.size,
    words: game.log.map(x => x.word),
    complete: e.reason === 'complete',
    date: new Date().toISOString(),
  };
  savedGames.push(record);
  persistGames();
  latestGameId = record.id;
  return {
    firstGame: previousBest === null,
    personalBest: previousBest !== null && e.final > previousBest,
    previousBest,
  };
}

function renderScoreboard() {
  // Player summary
  const mine = savedGames.filter(g => sameName(g.player, playerName));
  if (mine.length) {
    const scores = mine.map(g => g.score);
    const best = Math.max(...scores);
    const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
    const last = mine[mine.length - 1].score;
    ui.playerSummary.textContent = `${playerName}: ${mine.length} game${mine.length === 1 ? '' : 's'} played, best ${best}, average ${avg.toFixed(1)}, last ${last}.`;
  } else {
    ui.playerSummary.textContent = `${playerName} has no saved games yet. Finish a game to get on the board.`;
  }

  ui.exportScores.disabled = !savedGames.length;
  ui.scoreTable.hidden = !savedGames.length;   // no empty focusable scroll box
  if (!savedGames.length) {
    ui.scoreTable.innerHTML = '';
    ui.clearScores.hidden = true;
    return;
  }
  ui.clearScores.hidden = false;

  const top = savedGames.slice()
    .sort((a, b) => b.score - a.score || a.date.localeCompare(b.date))
    .slice(0, SCOREBOARD_ROWS);

  let html = `<table class="scores"><caption>Top ${top.length} score${top.length === 1 ? '' : 's'} on this device</caption>
    <thead><tr>
      <th scope="col">Rank</th><th scope="col">Player</th><th scope="col">Score</th>
      <th scope="col">Rule</th><th scope="col">Row × column</th><th scope="col">Cards</th>
      <th scope="col">Words</th><th scope="col">Date</th>
    </tr></thead><tbody>`;
  top.forEach((g, i) => {
    const classes = [sameName(g.player, playerName) ? 'mine' : '', g.id === latestGameId ? 'latest' : ''].join(' ').trim();
    const rule = `${g.mode === MUST ? 'Must use' : 'Cannot use'} ${g.restriction}`;
    const latest = g.id === latestGameId ? '<span class="visually-hidden"> (this game)</span>' : '';
    html += `<tr${classes ? ` class="${classes}"` : ''}>
      <td class="num">${i + 1}${latest}</td>
      <td>${escapeHTML(g.player)}${sameName(g.player, playerName) ? ' <span class="muted">(you)</span>' : ''}</td>
      <td class="num"><strong>${g.score}</strong></td>
      <td>${rule}</td>
      <td class="num">${g.row} × ${g.col}</td>
      <td class="num">${g.cards}${g.complete ? '' : '<span class="visually-hidden"> (stopped early)</span>'}</td>
      <td class="words">${g.words.map(escapeHTML).join(', ')}</td>
      <td>${formatDate(g.date)}</td>
    </tr>`;
  });
  html += '</tbody></table>';
  ui.scoreTable.innerHTML = html;
}

// Two-step clear so nobody wipes the board by accident (no browser dialogs)
function clearScores() {
  if (!clearArmed) {
    clearArmed = true;
    ui.clearScores.textContent = 'Press again to delete all saved scores';
    setStatus('Press "Clear saved scores" again to confirm. This can\'t be undone.');
    return;
  }
  savedGames = [];
  latestGameId = null;
  persistGames();
  disarmClear();
  renderScoreboard();
  setStatus('All saved scores were deleted.');
  document.getElementById('scoreboard-heading').focus();
}

function disarmClear() {
  clearArmed = false;
  ui.clearScores.textContent = 'Clear saved scores';
}

function loadSavedGames() {
  try {
    const parsed = JSON.parse(storageGet(SCORES_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.map(normalizeGame).filter(Boolean) : [];
  } catch (err) {
    return [];
  }
}

// Sort oldest -> newest, keep the newest MAX_SAVED_GAMES, write to the browser
function persistGames() {
  savedGames.sort((a, b) => a.date.localeCompare(b.date));
  let trimmed = 0;
  if (savedGames.length > MAX_SAVED_GAMES) {
    trimmed = savedGames.length - MAX_SAVED_GAMES;
    savedGames = savedGames.slice(-MAX_SAVED_GAMES);
  }
  storageSet(SCORES_KEY, JSON.stringify(savedGames));
  return trimmed;
}

// ---------------------------------------------------------------------------
// Save scores to / load scores from a JSON file
// ---------------------------------------------------------------------------
function exportScores() {
  if (!savedGames.length) {
    setFileStatus('There are no saved scores to save yet.', false);
    return;
  }
  const data = {
    format: SAVE_FILE_FORMAT,
    version: SAVE_FILE_VERSION,
    exported: new Date().toISOString(),
    gameCount: savedGames.length,
    games: savedGames,
  };
  const stamp = new Date().toISOString().slice(0, 10);
  saveJSON(data, `worder-scores-${stamp}.json`);   // p5.js downloads the file
  setFileStatus(`Saved ${savedGames.length} game${savedGames.length === 1 ? '' : 's'} to worder-scores-${stamp}.json (check your Downloads folder).`, true);
}

async function importScores(event) {
  const file = event.target.files && event.target.files[0];
  event.target.value = '';           // allow loading the same file again later
  if (!file) return;
  let parsed;
  try {
    parsed = JSON.parse(await file.text());
  } catch (err) {
    setFileStatus(`${file.name} isn't a valid JSON file.`, false);
    return;
  }
  // Accept this game's save format, or a bare array of games
  const incoming = Array.isArray(parsed) ? parsed
    : parsed && Array.isArray(parsed.games) ? parsed.games : null;
  if (!incoming || (!Array.isArray(parsed) && parsed.format && parsed.format !== SAVE_FILE_FORMAT)) {
    setFileStatus(`${file.name} doesn't look like a (worder) scores file.`, false);
    return;
  }

  const have = new Set(savedGames.map(g => g.id));
  let added = 0, duplicates = 0, invalid = 0;
  for (const raw of incoming) {
    const g = normalizeGame(raw);
    if (!g) { invalid++; continue; }
    if (have.has(g.id)) { duplicates++; continue; }
    have.add(g.id);
    savedGames.push(g);
    added++;
  }
  const trimmed = persistGames();
  renderScoreboard();

  const parts = [`Loaded ${added} new game${added === 1 ? '' : 's'} from ${file.name}`];
  if (duplicates) parts.push(`${duplicates} already saved`);
  if (invalid) parts.push(`${invalid} unreadable entr${invalid === 1 ? 'y' : 'ies'} skipped`);
  let msg = parts.length > 1 ? `${parts[0]} (${parts.slice(1).join(', ')}).` : `${parts[0]}.`;
  if (trimmed) msg += ` The oldest ${trimmed} game${trimmed === 1 ? ' was' : 's were'} dropped to stay under ${MAX_SAVED_GAMES}.`;
  setFileStatus(msg, added > 0 || duplicates > 0);
}

function setFileStatus(msg, ok) {
  ui.fileStatus.textContent = msg;
  ui.fileStatus.className = `file-status ${ok ? 'ok' : 'bad'}`;
}

// Check and clean one saved game (from the browser or a loaded file)
function normalizeGame(g) {
  if (!g || typeof g !== 'object') return null;
  const score = Number(g.score);
  const date = new Date(g.date);
  const card = CARDS.find(c => c.letter === String(g.restriction || '').toUpperCase());
  const mode = g.mode === MUST || g.mode === CANNOT ? g.mode : null;
  if (!Number.isFinite(score) || isNaN(date) || !card || !mode) return null;
  const player = String(g.player ?? '').trim().slice(0, 24) || 'Player';
  const int = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v) || 0)));
  return {
    id: String(g.id || `${date.getTime()}-${player}-${score}`).slice(0, 80),
    player,
    score: Math.round(score),
    mode,
    restriction: card.letter,
    restrictionValue: card.value,
    row: int(g.row, 0, 8),
    col: int(g.col, 0, 8),
    cards: int(g.cards, 0, 8),
    words: Array.isArray(g.words)
      ? g.words.map(w => String(w).toUpperCase().replace(/[^A-Z]/g, '').slice(0, MAX_WORD_LENGTH)).filter(Boolean).slice(0, 20)
      : [],
    complete: Boolean(g.complete),
    date: date.toISOString(),
  };
}

// localStorage can be missing or blocked (private mode, some embeds)
const memoryStore = {};
function storageGet(k) {
  try { return window.localStorage.getItem(k); } catch (err) { return memoryStore[k] ?? null; }
}
function storageSet(k, v) {
  try { window.localStorage.setItem(k, v); } catch (err) { memoryStore[k] = v; }
}

function sameName(a, b) { return String(a).trim().toLowerCase() === String(b).trim().toLowerCase(); }

function formatDate(iso) {
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function escapeHTML(t) {
  return String(t).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
