/*
 * (worder) — a digital version of Jason Tagmire's Worder (Button Shy Games)
 * Built for p5.js 2.4 (uses async setup() + await loadJSON(), no preload()).
 *
 * The canvas draws the table; every action is also available through
 * the HTML controls in the side panel, so the game works with a keyboard
 * and a screen reader.
 */

// Card data, rules, scoring, saving and card drawing are in worder-core.js.

let lastDescription = '';
let lastPointerType = 'mouse';   // 'touch' / 'pen' / 'mouse'
const ui = {};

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
// Game flow
// ---------------------------------------------------------------------------
function newGame() {
  game = newGameState();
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
// Drawing
// ---------------------------------------------------------------------------
function canvasSize() {
  const holder = document.getElementById('canvas-holder');
  const w = holder ? holder.clientWidth : 800;
  const h = holder ? holder.clientHeight : 600;
  return [max(120, floor(w)), max(120, floor(h))];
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

function renderScoreboard() {
  ui.playerSummary.textContent = playerSummaryText();

  ui.exportScores.disabled = !savedGames.length;
  ui.scoreTable.hidden = !savedGames.length;   // no empty focusable scroll box
  if (!savedGames.length) {
    ui.scoreTable.innerHTML = '';
    ui.clearScores.hidden = true;
    return;
  }
  ui.clearScores.hidden = false;

  const top = topScores();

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
  clearAllScores();
  disarmClear();
  renderScoreboard();
  setStatus('All saved scores were deleted.');
  document.getElementById('scoreboard-heading').focus();
}

function disarmClear() {
  clearArmed = false;
  ui.clearScores.textContent = 'Clear saved scores';
}

// ---------------------------------------------------------------------------
// Save scores to / load scores from a JSON file
// ---------------------------------------------------------------------------
function exportScores() {
  const r = downloadScores();
  setFileStatus(r.msg, r.ok);
}

async function importScores(event) {
  const file = event.target.files && event.target.files[0];
  event.target.value = '';           // allow loading the same file again later
  if (!file) return;
  const r = await loadScoresFile(file);
  renderScoreboard();
  setFileStatus(r.msg, r.ok);
}

function setFileStatus(msg, ok) {
  ui.fileStatus.textContent = msg;
  ui.fileStatus.className = `file-status ${ok ? 'ok' : 'bad'}`;
}

