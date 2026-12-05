/*
 * (worder) — a digital version of Jason Tagmire's Worder (Button Shy Games).
 * Built for p5.js 2.4 (async setup() + await loadJSON(), no preload()).
 *
 * One responsive version for phones, tablets and computers:
 *   - the whole game fits on one screen in any orientation (layout in style.css)
 *   - on-screen letter keys (on by default for touch screens) so a phone's
 *     keyboard doesn't cover the board; computers type normally
 *   - menu, scoreboard, words played and rules open as dialogs
 * Rules, scoring, saved scores and card drawing come from worder-core.js.
 * Every canvas action also has an HTML control, so the game works with a
 * keyboard and a screen reader.
 */

const LETTER_KEYS_KEY = 'worder.letterKeys.v1';
const KEY_ROWS = ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];

const ui = {};
let lastDescription = '';
let lastPointerType = 'touch';
let activeField = 0;            // which word box the letter keys type into
let showLetterKeys = true;      // on-screen letter keys vs. the device's own keyboard
let clearArmed = false;
let newArmed = false;
let dialogOpener = null;

// ---------------------------------------------------------------------------
// p5 lifecycle
// ---------------------------------------------------------------------------
async function setup() {
  const [w, h] = canvasSize();
  createCanvas(w, h).parent('canvas-holder');
  pixelDensity(min(2, displayDensity()));
  textFont('Courier New');
  buildWoodLayer();
  watchCanvasHolder();
  grabUI();
  buildKeyboard();
  wireUI();

  savedGames = loadSavedGames();
  playerName = storageGet(NAME_KEY) || 'Player 1';
  // Default: letter keys on touch screens, normal typing with a mouse/trackpad
  const savedKeys = storageGet(LETTER_KEYS_KEY);
  showLetterKeys = savedKeys === null ? window.matchMedia('(pointer: coarse)').matches : savedKeys === '1';
  ui.letterKeys.checked = showLetterKeys;

  setHeading('Loading…');
  setStatus('Loading the word list…');
  try {
    buildDictionary(await loadJSON(WORD_LIST_URL));
  } catch (err) {
    console.error(err);
    setHeading('Word list missing');
    setStatus(`Could not load ${WORD_LIST_URL}. Open the game from a web server (GitHub Pages or VS Code Live Server), not by opening the file directly.`);
    return;
  }
  newGame();
}

function draw() {
  image(woodLayer, 0, 0, width, height);
  if (!game) return;
  const L = boardLayout();
  drawStrip(L);
  drawBoard(L);
  const over = lastPointerType === 'mouse' ? candidateAt(mouseX, mouseY) : null;
  hoverKey = over;
  cursor(over ? HAND : ARROW);
}

function mousePressed(event) {
  // only taps on the canvas itself, and never while a dialog is open
  if (!game || game.phase !== 'place') return;
  if (event && event.target && event.target.tagName !== 'CANVAS') return;
  if (document.querySelector('dialog[open]')) return;
  const k = candidateAt(mouseX, mouseY);
  if (k) {
    const { r, c } = parseKey(k);
    placeAt(r, c);
  }
}

function windowResized() { fitCanvas(); }

let fitQueued = false;
function watchCanvasHolder() {
  const track = e => { lastPointerType = e.pointerType || 'mouse'; };
  window.addEventListener('pointerdown', track, { passive: true });
  window.addEventListener('pointermove', track, { passive: true });
  if (window.ResizeObserver) new ResizeObserver(queueFit).observe(document.getElementById('canvas-holder'));
  window.addEventListener('orientationchange', () => setTimeout(queueFit, 250));
}
function queueFit() {
  if (fitQueued) return;
  fitQueued = true;
  requestAnimationFrame(() => { fitQueued = false; fitCanvas(); });
}
function fitCanvas() {
  const [w, h] = canvasSize();
  if (w !== width || h !== height) {
    resizeCanvas(w, h);
    buildWoodLayer();
  }
}
function canvasSize() {
  const holder = document.getElementById('canvas-holder');
  return [max(120, floor(holder.clientWidth)), max(120, floor(holder.clientHeight))];
}

// ---------------------------------------------------------------------------
// Canvas layout: info strip on top (portrait) or at the left (landscape)
// ---------------------------------------------------------------------------
function isPortraitCanvas() { return height > width * 0.75; }

function boardLayout() {
  const pad = constrain(min(width, height) * 0.03, 6, 14);
  const cands = game.phase === 'place' ? getCandidates() : [];
  let strip, bx, by, bw, bh;
  if (isPortraitCanvas()) {
    strip = { kind: 'top', size: constrain(height * 0.27, 78, 200) };
    bx = pad; by = strip.size + pad; bw = width - 2 * pad; bh = height - by - pad;
  } else {
    strip = { kind: 'side', size: constrain(width * 0.18, 78, 190) };
    bx = strip.size + pad; by = pad; bw = width - bx - pad; bh = height - 2 * pad;
  }
  const ext = gridExtent();
  let maxR = max(2, ext.maxR), maxC = max(2, ext.maxC);
  for (const p of cands) { maxR = max(maxR, p.r); maxC = max(maxC, p.c); }
  const cellW = min(bw / (maxC + 1), bh / ((maxR + 1) * CARD_RATIO), 170);
  return { pad, bx, by, cellW, cellH: cellW * CARD_RATIO, cands, strip };
}

// Draw text, shrinking it if needed so it never runs past maxW
function fitText(t, x, y, size, maxW) {
  textSize(size);
  if (maxW && textWidth(t) > maxW) textSize(size * maxW / textWidth(t));
  text(t, x, y);
}

function stripLabel(t, x, y, align, size, maxW) {
  noStroke();
  fill(LABEL_INK);
  textAlign(align, TOP);
  textStyle(BOLD);
  fitText(t, x, y, size, maxW);
}

function ruleLines() {
  const r = game.restriction;
  if (!game.mode) return ['PICK A', 'RULE'];
  return game.mode === MUST ? ['MUST USE', `${r.letter} · −${r.value}`] : ['CANNOT USE', `${r.letter} · +${r.value}`];
}

function drawStrip(L) {
  const showRemoved = game.phase === 'over' && game.removed;
  const handLabel = showRemoved ? 'REMOVED' : 'IN HAND';
  const handCard = showRemoved ? game.removed : (game.phase === 'place' ? game.current : null);
  const [rule1, rule2] = ruleLines();
  stroke(255, 255, 255, 40);
  strokeWeight(1);

  if (L.strip.kind === 'top') {
    const sh = L.strip.size, pad = L.pad;
    const labelH = constrain(sh * 0.14, 11, 15);
    const ch = sh - labelH - pad * 2;
    const cw = ch / CARD_RATIO;
    line(pad, sh, width - pad, sh);

    // Restriction card + rule text beside it
    stripLabel('RESTRICTION', pad, pad, LEFT, labelH * 0.85);
    drawCard(game.restriction, pad, pad + labelH, cw);
    const tx = pad + cw + 8;
    noStroke();
    fill(game.mode ? GOLD : LABEL_INK);
    textAlign(LEFT, TOP);
    textStyle(BOLD);
    const ts = constrain(sh * 0.13, 11, 18);
    textSize(ts);
    const ruleMax = width * 0.47 - tx - 10;
    fitText(rule1, tx, pad + labelH + ch * 0.25, ts, ruleMax);
    const w1 = textWidth(rule1);
    fitText(rule2, tx, pad + labelH + ch * 0.25 + ts * 1.25, ts, ruleMax);
    const ruleW = max(w1, textWidth(rule2));

    // Card in hand
    const hx = max(tx + ruleW + 16, width * 0.47);
    stripLabel(handLabel, hx, pad, LEFT, labelH * 0.85);
    if (handCard) drawCard(handCard, hx, pad + labelH, cw);
    else drawEmptySlot(hx, pad + labelH, cw, ch);

    // Deck count
    const dx = hx + cw + 16;
    if (dx + 40 < width) {
      stripLabel('DECK', dx, pad, LEFT, labelH * 0.85);
      noStroke();
      fill(LABEL_INK);
      textAlign(LEFT, TOP);
      textSize(constrain(sh * 0.3, 18, 40));
      text(game.deck.length, dx, pad + labelH + 2);
      textSize(labelH * 0.8);
      text('LEFT', dx, pad + labelH + constrain(sh * 0.3, 18, 40) + 6);
    }
  } else {
    const s = L.strip.size, pad = L.pad, mid = s / 2 + 2;
    const labelH = constrain(s * 0.12, 11, 15);
    const avail = height - 2 * pad;
    const cw = max(28, min(s * 0.62, (avail - labelH * 2 - 60) / (2 * CARD_RATIO)));
    const ch = cw * CARD_RATIO;
    line(s, pad, s, height - pad);
    let y = pad;
    const fitW = s - 8;
    stripLabel('RESTRICTION', mid, y, CENTER, labelH * 0.8, fitW);
    y += labelH;
    drawCard(game.restriction, mid - cw / 2, y, cw);
    y += ch + 3;
    noStroke();
    fill(game.mode ? GOLD : LABEL_INK);
    textAlign(CENTER, TOP);
    textStyle(BOLD);
    const rs = constrain(s * 0.11, 10, 14);
    fitText(rule1, mid, y, rs, fitW);
    fitText(rule2, mid, y + rs * 1.2, rs, fitW);
    y += rs * 2.4 + 6;
    stripLabel(handLabel, mid, y, CENTER, labelH * 0.8, fitW);
    y += labelH;
    if (handCard) drawCard(handCard, mid - cw / 2, y, cw);
    else drawEmptySlot(mid - cw / 2, y, cw, ch);
    y += ch + 8;
    if (y + labelH < height - pad) stripLabel(`DECK · ${game.deck.length}`, mid, y, CENTER, labelH * 0.8, fitW);
  }
}

// ---------------------------------------------------------------------------
// Game flow
// ---------------------------------------------------------------------------
function newGame() {
  game = newGameState();
  searchCache.clear();
  newArmed = false;
  ui.menuNew.textContent = 'New game';
  ui.playerName.value = playerName;
  renderUI();
  setStatus('Enter your name, then pick a rule for the restriction card.');
}

function chooseMode(mode) {
  playerName = ui.playerName.value.trim().slice(0, 24) || 'Player 1';
  storageSet(NAME_KEY, playerName);
  game.mode = mode;
  searchCache.clear();
  const r = game.restriction.letter;
  drawNext(mode === MUST ? `Every word must use ${r}. ` : `No word can use ${r}. `);
}

function drawNext(prefix = '') {
  if (game.deck.length === 0) { endGame('complete', prefix); return; }
  game.current = game.deck.pop();
  if (game.placed.size === 0) {
    placeAt(0, 0, `${prefix}First card: ${cardName(game.current)}, top-left corner. Make a word with ${game.current.letter}.`);
    return;
  }
  game.phase = 'place';
  renderUI();
  setStatus(`${prefix}You drew ${cardName(game.current)}.`);
  const first = ui.spotList.querySelector('button');
  if (first) first.focus({ preventScroll: true });
}

function placeAt(r, c, message) {
  game.placed.set(cellKey(r, c), game.current);
  game.pending = { r, c };
  game.lines = linesThrough(r, c);
  game.hintLevel = game.lines.map(() => 0);
  game.phase = 'word';
  focusKey = null;
  activeField = 0;
  renderUI();
  const n = game.lines.length;
  setStatus(message || `Placed ${game.current.letter}. ${n === 1 ? 'Make a word.' : 'Make a word for the row and one for the column.'}`);
  focusActiveField();
}

function changeSpot() {
  if (!game.pending || game.placed.size <= 1) return;
  game.placed.delete(cellKey(game.pending.r, game.pending.c));
  game.pending = null;
  game.lines = [];
  game.phase = 'place';
  renderUI();
  setStatus(`${cardName(game.current)} is back in your hand. Pick another spot.`);
  const first = ui.spotList.querySelector('button');
  if (first) first.focus({ preventScroll: true });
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
  if (event) event.preventDefault();
  if (game.phase !== 'word') return;
  let firstBad = -1;
  const accepted = [];
  game.lines.forEach((line, i) => {
    const input = fieldInput(i);
    const res = checkWord(input.value, line);
    input.setAttribute('aria-invalid', res.ok ? 'false' : 'true');
    document.getElementById(`word-${i}-err`).textContent = res.msg;
    if (!res.ok && firstBad < 0) firstBad = i;
    accepted.push(res.word);
  });
  if (firstBad >= 0) {
    setActiveField(firstBad);
    setStatus('Not quite. Check the message under the word.');
    focusActiveField();
    return;
  }
  game.lines.forEach((line, i) => game.log.push({ label: lineLabel(line), word: accepted[i] }));
  const msg = `${accepted.join(' and ')} accepted (score ${computeScore().final}). `;
  game.current = null;
  game.pending = null;
  game.lines = [];
  drawNext(msg);
}

function giveHint() {
  if (game.phase !== 'word') return;
  game.lines.forEach((line, i) => {
    const el = document.getElementById(`word-${i}-hint`);
    const all = findWords(line.seq);
    game.hintLevel[i]++;
    if (all.length === 0) el.textContent = 'No word in the list fits. Try a different spot or "I can\'t make a word".';
    else if (game.hintLevel[i] === 1) el.textContent = `${all.length.toLocaleString()} word${all.length === 1 ? '' : 's'} would work. Tap Hint again for one.`;
    else el.textContent = `Try: ${exampleWords(line.seq, 1)[0]}`;
  });
  setStatus('Hint shown under the word.');
}

function endGame(reason, prefix = '', examples = []) {
  game.end = { reason, examples, ...computeScore() };
  game.phase = 'over';
  game.current = null;
  game.saveResult = saveGame();
  renderUI();
  setStatus(`${prefix}Game over. Final score: ${game.end.final}.`);
  ui.heading.focus({ preventScroll: true });
}

// ---------------------------------------------------------------------------
// Letter keyboard + word boxes
// ---------------------------------------------------------------------------
function buildKeyboard() {
  for (const row of KEY_ROWS) {
    const div = document.createElement('div');
    div.className = 'key-row';
    for (const letter of row) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'key';
      b.textContent = letter;
      b.dataset.letter = letter;
      // keep focus (and the caret) where it is when a key is tapped with a mouse/pen
      b.addEventListener('mousedown', e => e.preventDefault());
      b.addEventListener('click', () => typeLetter(letter));
      div.appendChild(b);
    }
    ui.keyboard.appendChild(div);
  }
}

function fieldInput(i) { return document.getElementById(`word-${i}`); }

function setActiveField(i) {
  activeField = i;
  ui.wordFields.querySelectorAll('.word-field').forEach((el, j) => {
    el.classList.toggle('active', j === i);
    if (j === i) el.scrollIntoView({ block: 'nearest' });
  });
}

function focusActiveField() {
  const input = fieldInput(activeField);
  if (!input) return;
  // With the on-screen keys a phone's keyboard stays closed (inputmode="none")
  input.focus({ preventScroll: true });
}

function typeLetter(letter) {
  const input = fieldInput(activeField);
  if (!input || game.phase !== 'word') return;
  if (input.value.length >= MAX_WORD_LENGTH) {
    announceTyped(`Words can be up to ${MAX_WORD_LENGTH} letters.`);
    return;
  }
  input.value += letter;
  afterEdit(input);
}

function backspace() {
  const input = fieldInput(activeField);
  if (!input) return;
  input.value = input.value.slice(0, -1);
  afterEdit(input);
}

function afterEdit(input) {
  input.setAttribute('aria-invalid', 'false');
  const i = Number(input.dataset.index);
  document.getElementById(`word-${i}-err`).textContent = '';
  const v = input.value.toUpperCase();
  announceTyped(v ? v.split('').join(' ') : 'empty');
}

// Spoken feedback for screen-reader users typing with the letter keys
function announceTyped(msg) { ui.typed.textContent = msg; }

function applyKeyboardMode() {
  ui.keyboard.hidden = !showLetterKeys;
  ui.wordFields.querySelectorAll('.word-input').forEach(inp => {
    // with the on-screen keys, keep a phone's own keyboard closed
    inp.setAttribute('inputmode', showLetterKeys ? 'none' : 'text');
  });
}

// Hardware keyboard: letters / Backspace / Enter work even when focus is on a key button
function onGlobalKey(e) {
  if (!game || game.phase !== 'word' || document.querySelector('dialog[open]')) return;
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;  // the input handles it
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (/^[a-z]$/i.test(e.key)) { typeLetter(e.key.toUpperCase()); e.preventDefault(); }
  else if (e.key === 'Backspace') { backspace(); e.preventDefault(); }
  else if (e.key === 'Enter' && !(t && (t.tagName === 'BUTTON' || t.tagName === 'A'))) { submitWords(); e.preventDefault(); }
}

// ---------------------------------------------------------------------------
// DOM
// ---------------------------------------------------------------------------
function grabUI() {
  const $ = id => document.getElementById(id);
  Object.assign(ui, {
    heading: $('phase-heading'), status: $('status'), scoreValue: $('score-value'),
    mode: $('mode-controls'), modeIntro: $('mode-intro'), modeMust: $('mode-must'), modeCannot: $('mode-cannot'),
    reshuffle: $('reshuffle'), playerName: $('player-name'),
    place: $('place-controls'), spotList: $('spot-list'),
    form: $('word-form'), wordFields: $('word-fields'), keyboard: $('keyboard'), typed: $('typed'),
    hint: $('hint-btn'), back: $('back-btn'), changeSpot: $('change-spot'), giveUp: $('give-up'), letterKeys: $('letter-keys'),
    over: $('over-controls'), endReason: $('end-reason'), scoreList: $('score-list'), savedNote: $('saved-note'),
    endExamples: $('end-examples'), playAgain: $('play-again'), overScores: $('over-scores'),
    menuBtn: $('menu-btn'), menuDialog: $('menu-dialog'), menuNew: $('menu-new'), menuScores: $('menu-scores'),
    menuDetails: $('menu-details'), menuRules: $('menu-rules'),
    scoresDialog: $('scores-dialog'), detailsDialog: $('details-dialog'), rulesDialog: $('rules-dialog'),
    playerSummary: $('player-summary'), scoreTable: $('score-table'), exportScores: $('export-scores'),
    importScores: $('import-scores'), importFile: $('import-file'), clearScores: $('clear-scores'), fileStatus: $('file-status'),
    log: $('word-log'), logEmpty: $('word-log-empty'), boardTable: $('board-table'),
    topScores: $('top-scores'), topRules: $('top-rules'),
    liveScore: $('live-score'), liveScoreList: $('live-score-list'), playerLabel: $('player-label'),
    panelLog: $('panel-log'), panelLogEmpty: $('panel-log-empty'),
  });
}

function wireUI() {
  ui.modeMust.addEventListener('click', () => chooseMode(MUST));
  ui.modeCannot.addEventListener('click', () => chooseMode(CANNOT));
  ui.reshuffle.addEventListener('click', newGame);
  ui.playerName.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); ui.playerName.blur(); ui.modeMust.focus(); }   // never picks a rule by itself
  });
  ui.form.addEventListener('submit', submitWords);
  ui.hint.addEventListener('click', giveHint);
  ui.back.addEventListener('mousedown', e => e.preventDefault());
  ui.back.addEventListener('click', backspace);
  ui.changeSpot.addEventListener('click', changeSpot);
  ui.giveUp.addEventListener('click', giveUp);
  ui.letterKeys.addEventListener('change', () => {
    showLetterKeys = ui.letterKeys.checked;
    storageSet(LETTER_KEYS_KEY, showLetterKeys ? '1' : '0');
    applyKeyboardMode();
    setStatus(showLetterKeys ? 'On-screen letter keys shown.' : 'On-screen letter keys hidden. Type with your keyboard.');
  });
  ui.playAgain.addEventListener('click', () => { newGame(); ui.playerName.focus({ preventScroll: true }); });
  ui.overScores.addEventListener('click', () => openDialog(ui.scoresDialog));
  document.addEventListener('keydown', onGlobalKey);

  // Menu + dialogs
  ui.menuBtn.addEventListener('click', () => openDialog(ui.menuDialog));
  ui.topScores.addEventListener('click', () => openDialog(ui.scoresDialog));
  ui.topRules.addEventListener('click', () => openDialog(ui.rulesDialog));
  ui.menuNew.addEventListener('click', menuNewGame);
  ui.menuScores.addEventListener('click', () => openFromMenu(ui.scoresDialog));
  ui.menuDetails.addEventListener('click', () => openFromMenu(ui.detailsDialog));
  ui.menuRules.addEventListener('click', () => openFromMenu(ui.rulesDialog));
  document.querySelectorAll('dialog').forEach(d => {
    d.querySelector('[data-close]').addEventListener('click', () => closeDialog(d));
    d.addEventListener('close', () => {
      if (d === ui.menuDialog) { newArmed = false; ui.menuNew.textContent = 'New game'; }
      if (d === ui.scoresDialog) disarmClear();
      if (dialogOpener && document.contains(dialogOpener)) dialogOpener.focus({ preventScroll: true });
      dialogOpener = null;
    });
    // tap on the dimmed backdrop closes the dialog
    d.addEventListener('click', e => { if (e.target === d) closeDialog(d); });
  });

  // Scores file
  ui.exportScores.addEventListener('click', () => { const r = downloadScores(); setFileStatus(r.msg, r.ok); });
  ui.importScores.addEventListener('click', () => ui.importFile.click());
  ui.importFile.addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const r = await loadScoresFile(file);
    renderScoreboard();
    setFileStatus(r.msg, r.ok);
  });
  ui.clearScores.addEventListener('click', clearScores);
}

function openDialog(d) {
  dialogOpener = document.activeElement;
  if (d === ui.scoresDialog) { ui.fileStatus.textContent = ''; renderScoreboard(); }
  if (d === ui.detailsDialog) { renderLog(); renderBoardTable(); }
  if (typeof d.showModal === 'function') d.showModal();
  else d.setAttribute('open', '');
  const closeBtn = d.querySelector('[data-close]');
  if (closeBtn) closeBtn.focus();
}
function closeDialog(d) {
  if (typeof d.close === 'function') d.close();
  else { d.removeAttribute('open'); d.dispatchEvent(new Event('close')); }
}
function openFromMenu(d) {
  closeDialog(ui.menuDialog);          // focus goes back to the Menu button
  openDialog(d);                        // ...which becomes this dialog's opener
}

// New game from the menu: tap twice if a game is in progress
function menuNewGame() {
  const inProgress = game && game.phase !== 'mode' && game.phase !== 'over';
  if (inProgress && !newArmed) {
    newArmed = true;
    ui.menuNew.textContent = 'Tap again to quit this game';
    return;
  }
  closeDialog(ui.menuDialog);
  newGame();
  ui.playerName.focus();
}

function setStatus(msg) { ui.status.textContent = msg; }
function setHeading(msg) { ui.heading.textContent = msg; }
function setFileStatus(msg, ok) {
  ui.fileStatus.textContent = msg;
  ui.fileStatus.className = `file-status ${ok ? 'ok' : 'bad'}`;
}

function renderUI() {
  const p = game.phase;
  ui.mode.hidden = p !== 'mode';
  ui.place.hidden = p !== 'place';
  ui.form.hidden = p !== 'word';
  ui.over.hidden = p !== 'over';
  const r = game.restriction;

  const sc = game.mode && game.placed.size ? (game.end ? game.end.final : computeScore().final) : 0;
  ui.scoreValue.textContent = sc;

  if (p === 'mode') {
    setHeading('Pick your rule');
    ui.modeIntro.textContent = `Restriction card: ${cardName(r)}.`;
    ui.modeMust.innerHTML = `Must use ${r.letter}<span class="sub">−${r.value} at the end</span>`;
    ui.modeCannot.innerHTML = `Cannot use ${r.letter}<span class="sub">+${r.value} at the end</span>`;
    ui.modeMust.classList.add('stack');
    ui.modeCannot.classList.add('stack');
  }

  if (p === 'place') {
    setHeading(`Place the ${game.current.letter}`);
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
      li.appendChild(b);
      ui.spotList.appendChild(li);
    }
  }

  if (p === 'word') {
    setHeading(game.lines.length === 1 ? 'Make a word' : 'Make two words');
    const rule = game.mode === MUST ? `must use ${r.letter}` : `can't use ${r.letter}`;
    ui.wordFields.innerHTML = '';
    game.lines.forEach((line, i) => {
      const id = `word-${i}`;
      const dir = line.dir === 'single' ? 'Word with' : line.dir === 'row' ? 'Row →' : 'Column ↓';
      const help = line.seq.length === 1 ? `Contains ${line.seq}; ${rule}.` : `Contains ${spaced(line.seq)} in that order; ${rule}.`;
      const wrap = document.createElement('div');
      wrap.className = 'word-field';
      wrap.innerHTML = `
        <label for="${id}">${dir} <span class="seq">${line.seq.split('').join(' ')}</span></label>
        <p class="help" id="${id}-help">${help}</p>
        <input id="${id}" class="word-input" type="text" data-index="${i}" inputmode="${showLetterKeys ? 'none' : 'text'}"
               autocomplete="off" autocorrect="off" autocapitalize="characters" spellcheck="false" enterkeyhint="done"
               maxlength="${MAX_WORD_LENGTH + 4}" aria-invalid="false" aria-describedby="${id}-help ${id}-err ${id}-hint">
        <p class="field-error" id="${id}-err" aria-live="polite"></p>
        <p class="field-hint" id="${id}-hint" aria-live="polite"></p>`;
      const input = wrap.querySelector('input');
      input.addEventListener('focus', () => setActiveField(i));
      input.addEventListener('pointerdown', () => setActiveField(i));
      input.addEventListener('input', () => afterEdit(input));
      ui.wordFields.appendChild(wrap);
    });
    ui.wordFields.classList.toggle('word-fields-2', game.lines.length > 1);
    setActiveField(activeField);
    applyKeyboardMode();
    ui.changeSpot.disabled = game.placed.size <= 1;
  }

  if (p === 'over') {
    const e = game.end;
    setHeading(`Game over: ${e.final} points`);
    ui.endReason.textContent = e.reason === 'complete'
      ? 'You placed all 8 cards!'
      : `You couldn't use ${cardName(game.removed)}, so it was removed.`;
    const rowTxt = e.row.length ? ` (${e.row.map(x => x.card.letter).join(' ')})` : '';
    const colTxt = e.col.length ? ` (${e.col.map(x => x.card.letter).join(' ')})` : '';
    const sign = e.adjust >= 0 ? '+' : '−';
    ui.scoreList.innerHTML = `
      <dt>Longest row<span class="visually-hidden">, outlined in gold</span></dt><dd>${e.row.length}${rowTxt}</dd>
      <dt>Longest column<span class="visually-hidden">, outlined in light blue</span></dt><dd>${e.col.length}${colTxt}</dd>
      <dt>Row × column</dt><dd>${e.product}</dd>
      <dt>${game.mode === MUST ? 'Must use' : 'Cannot use'} ${r.letter}</dt><dd>${sign}${abs(e.adjust)}</dd>
      <dt class="final">Final score</dt><dd class="final"><strong>${e.final}</strong></dd>`;
    const sr = game.saveResult;
    ui.savedNote.textContent = !sr ? '' : sr.firstGame
      ? `Saved for ${playerName}. First game recorded!`
      : sr.personalBest ? `New personal best for ${playerName}! (was ${sr.previousBest})`
        : `Saved for ${playerName}. Best: ${sr.previousBest}.`;
    ui.endExamples.textContent = e.reason === 'stuck' && e.examples.length
      ? 'Would have worked: ' + e.examples.map(({ line, words }) => `${lineLabel(line)}: ${words.length ? words.join(', ') : 'nothing in the list'}`).join('; ') + '.'
      : '';
  }

  renderLiveScore();
  renderLog();
  updateDescription();
}

// Score breakdown in the panel (shown on tablets / computers)
function renderLiveScore() {
  const show = game.mode && game.phase !== 'over';
  ui.liveScore.hidden = !show;
  if (!show) return;
  const sc = computeScore();
  const r = game.restriction;
  ui.playerLabel.textContent = playerName;
  ui.liveScoreList.innerHTML = `
    <dt>Longest row × column</dt><dd>${sc.row.length} × ${sc.col.length} = ${sc.product}</dd>
    <dt>${game.mode === MUST ? 'Must use' : 'Cannot use'} ${r.letter}</dt><dd>${sc.adjust >= 0 ? '+' : '−'}${abs(sc.adjust)}</dd>
    <dt class="final">Total</dt><dd class="final"><strong>${sc.final}</strong></dd>`;
}

// Words played: in the panel (big screens) and the "Words played" dialog
function renderLog() {
  for (const [list, empty] of [[ui.log, ui.logEmpty], [ui.panelLog, ui.panelLogEmpty]]) {
    list.innerHTML = '';
    for (const entry of game.log) {
      const li = document.createElement('li');
      li.innerHTML = `${entry.label}: <span class="w">${entry.word}</span>`;
      list.appendChild(li);
    }
    empty.hidden = game.log.length > 0;
  }
}

function renderBoardTable() {
  const { maxR, maxC } = gridExtent();
  if (maxR < 0) { ui.boardTable.innerHTML = '<p class="small-note">No cards on the board yet.</p>'; return; }
  let html = '<table class="board"><caption class="visually-hidden">Placed cards. Row 1 is the top.</caption><thead><tr><td></td>';
  for (let c = 0; c <= maxC; c++) html += `<th scope="col">Col ${c + 1}</th>`;
  html += '</tr></thead><tbody>';
  for (let r = 0; r <= maxR; r++) {
    html += `<tr><th scope="row">Row ${r + 1}</th>`;
    for (let c = 0; c <= maxC; c++) {
      const card = game.placed.get(cellKey(r, c));
      html += card ? `<td>${card.letter}</td>` : '<td><span aria-hidden="true">·</span><span class="visually-hidden">empty</span></td>';
    }
    html += '</tr>';
  }
  ui.boardTable.innerHTML = html + '</tbody></table>';
}

function renderScoreboard() {
  ui.playerSummary.textContent = playerSummaryText();
  ui.exportScores.disabled = !savedGames.length;
  ui.clearScores.hidden = !savedGames.length;
  ui.scoreTable.hidden = !savedGames.length;
  if (!savedGames.length) { ui.scoreTable.innerHTML = ''; return; }
  const top = topScores();
  let html = `<table class="scores"><caption>Top ${top.length} on this device</caption><thead><tr>
    <th scope="col">#</th><th scope="col">Player</th><th scope="col">Score</th><th scope="col">Rule</th><th scope="col">Words</th><th scope="col">Date</th>
    </tr></thead><tbody>`;
  top.forEach((g, i) => {
    const mine = sameName(g.player, playerName);
    const cls = [mine ? 'mine' : '', g.id === latestGameId ? 'latest' : ''].join(' ').trim();
    html += `<tr${cls ? ` class="${cls}"` : ''}>
      <td class="num">${i + 1}${g.id === latestGameId ? '<span class="visually-hidden"> (this game)</span>' : ''}</td>
      <td>${escapeHTML(g.player)}${mine ? ' <span class="small-note">(you)</span>' : ''}</td>
      <td class="num"><strong>${g.score}</strong></td>
      <td>${g.mode === MUST ? 'Must' : 'Cannot'} ${g.restriction}</td>
      <td class="words">${g.words.map(escapeHTML).join(', ')}</td>
      <td>${formatDate(g.date)}</td></tr>`;
  });
  ui.scoreTable.innerHTML = html + '</tbody></table>';
}

function clearScores() {
  if (!clearArmed) {
    clearArmed = true;
    ui.clearScores.textContent = 'Tap again to delete all scores';
    setFileStatus('Tap "Clear saved scores" again to confirm. This can\'t be undone.', false);
    return;
  }
  clearAllScores();
  disarmClear();
  renderScoreboard();
  setFileStatus('All saved scores were deleted.', true);
  ui.scoresDialog.querySelector('[data-close]').focus();   // Save is now disabled, so don't strand focus there
}
function disarmClear() {
  clearArmed = false;
  ui.clearScores.textContent = 'Clear saved scores';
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
  if (desc !== lastDescription) { describe(desc); lastDescription = desc; }
}
