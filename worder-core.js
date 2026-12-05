/*
 * (worder) shared core — used by both the full version (sketch.js) and the
 * phone version (phone.js). Card data, word rules, board logic, scoring,
 * saved scores and card drawing live here so both versions play identically.
 * Built for p5.js 2.4. Load this file BEFORE sketch.js or phone.js.
 */

// ---------------------------------------------------------------------------
// Card data: letters, point values and disc colours from the printed cards
// ---------------------------------------------------------------------------
// Card data: letters, point values and disc colours from the printed cards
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

// Canvas palette (contrast measured against the wood)
const WOOD = '#3b2618';
const CARD_FACE = '#f2efe6';
const CARD_EDGE = '#cfc6b0';
const LABEL_INK = '#f4e9d0';      // on wood: 12.6:1
const GOLD = '#ffd34d';           // highlight on wood: 10.7:1
const SKY = '#8fd3ff';            // second highlight on wood: 9.6:1
// ---------------------------------------------------------------------------
// Shared state
// ---------------------------------------------------------------------------
// State
let WORDS = [];
let WORD_SET = new Set();
const searchCache = new Map();

let game = null;
let hoverKey = null;        // candidate cell under the mouse
let focusKey = null;        // candidate cell focused from the panel
let candidateRects = [];    // hit boxes for clickable cells
let woodLayer = null;

// Saved scores (localStorage when available, memory otherwise)
let savedGames = [];
let playerName = 'Player 1';
let latestGameId = null;
// ---------------------------------------------------------------------------
// Dictionary + word checks
// ---------------------------------------------------------------------------
// Dictionary + word checks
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
// Game state + scoring
// ---------------------------------------------------------------------------
// A fresh shuffled game. Each version calls this from its own newGame().
function newGameState() {
  const deck = shuffle(CARDS.slice());
  return {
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
    phase: 'mode',       // mode -> place -> word -> ... -> over
  };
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
// ---------------------------------------------------------------------------
// Board logic
// ---------------------------------------------------------------------------
// Board logic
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
// Drawing (the layout object L comes from each version's boardLayout())
// ---------------------------------------------------------------------------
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

function cellRect(L, r, c) {
  const gap = L.cellW * 0.07;
  return {
    x: L.bx + c * L.cellW + gap / 2,
    y: L.by + r * L.cellH + gap / 2,
    w: L.cellW - gap,
    h: L.cellH - gap,
  };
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
// Text helpers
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
// Saved scores
// ---------------------------------------------------------------------------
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

// Top scores + player summary, shared by both scoreboards
function topScores(n = SCOREBOARD_ROWS) {
  return savedGames.slice()
    .sort((a, b) => b.score - a.score || a.date.localeCompare(b.date))
    .slice(0, n);
}

function playerSummaryText() {
  const mine = savedGames.filter(g => sameName(g.player, playerName));
  if (!mine.length) return `${playerName} has no saved games yet. Finish a game to get on the board.`;
  const scores = mine.map(g => g.score);
  const best = Math.max(...scores);
  const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
  const last = mine[mine.length - 1].score;
  return `${playerName}: ${mine.length} game${mine.length === 1 ? '' : 's'} played, best ${best}, average ${avg.toFixed(1)}, last ${last}.`;
}

// Download all saved games as JSON. Returns { ok, msg } for the caller to show.
function downloadScores() {
  if (!savedGames.length) return { ok: false, msg: 'There are no saved scores to save yet.' };
  const data = {
    format: SAVE_FILE_FORMAT,
    version: SAVE_FILE_VERSION,
    exported: new Date().toISOString(),
    gameCount: savedGames.length,
    games: savedGames,
  };
  const stamp = new Date().toISOString().slice(0, 10);
  saveJSON(data, `worder-scores-${stamp}.json`);   // p5.js downloads the file
  return { ok: true, msg: `Saved ${savedGames.length} game${savedGames.length === 1 ? '' : 's'} to worder-scores-${stamp}.json (check your Downloads folder).` };
}

// Merge a scores file into the saved games. Returns { ok, msg }.
async function loadScoresFile(file) {
  let parsed;
  try {
    parsed = JSON.parse(await file.text());
  } catch (err) {
    return { ok: false, msg: `${file.name} isn't a valid JSON file.` };
  }
  // Accept this game's save format, or a bare array of games
  const incoming = Array.isArray(parsed) ? parsed
    : parsed && Array.isArray(parsed.games) ? parsed.games : null;
  if (!incoming || (!Array.isArray(parsed) && parsed.format && parsed.format !== SAVE_FILE_FORMAT)) {
    return { ok: false, msg: `${file.name} doesn't look like a (worder) scores file.` };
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
  const parts = [`Loaded ${added} new game${added === 1 ? '' : 's'} from ${file.name}`];
  if (duplicates) parts.push(`${duplicates} already saved`);
  if (invalid) parts.push(`${invalid} unreadable entr${invalid === 1 ? 'y' : 'ies'} skipped`);
  let msg = parts.length > 1 ? `${parts[0]} (${parts.slice(1).join(', ')}).` : `${parts[0]}.`;
  if (trimmed) msg += ` The oldest ${trimmed} game${trimmed === 1 ? ' was' : 's were'} dropped to stay under ${MAX_SAVED_GAMES}.`;
  return { ok: added > 0 || duplicates > 0, msg };
}

function clearAllScores() {
  savedGames = [];
  latestGameId = null;
  persistGames();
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
