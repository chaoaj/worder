# (worder)

A p5.js 2.4 digital version of **Worder** by Jason Tagmire (art by George Tagmire, Button Shy Games).

Place letter cards below or to the right of cards on the table, then name words that contain each connected row (left to right) and column (top to bottom) in order, while following your restriction card (must use / cannot use). Score = longest row × longest column, minus (must use) or plus (cannot use) the restriction card's value.

- Words are checked against the public-domain ENABLE word list (`data/enable-words.json`, 2–16 letter words).
- Fully playable by keyboard and screen reader: every board action is also an HTML button, the board is described with `describe()` and available as a table, and status updates are announced in a live region.
- Scores are saved in the browser (`localStorage`). Use **Save scores to file** / **Load scores from file** on the scoreboard to back them up as JSON (`worder-scores-YYYY-MM-DD.json`) and merge them back in later; duplicate games are skipped.
- **Phone version:** `phone.html` — one-screen layout for phones (portrait or sideways) with a built-in letter keyboard; scores are shared with the full version on the same device.
- Code layout: `worder-core.js` (cards, word rules, scoring, saved scores, card drawing) is shared by `sketch.js` (full version) and `phone.js` (phone version).
- Run from a local web server (e.g. VS Code Live Server); `loadJSON` will not work from `file://`.


[Production url](https://chaoaj.github.io/worder/)
