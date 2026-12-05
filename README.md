# (worder)

A p5.js 2.4 digital version of **Worder** by Jason Tagmire (art by George Tagmire, Button Shy Games).

Place letter cards below or to the right of cards on the table, then name words that contain each connected row (left to right) and column (top to bottom) in order, while following your restriction card (must use / cannot use). Score = longest row × longest column, minus (must use) or plus (cannot use) the restriction card's value.

- Words are checked against the public-domain ENABLE word list (`data/enable-words.json`, 2–16 letter words).
- Fully playable by keyboard and screen reader: every board action is also an HTML button, the board is described with `describe()` and available as a table, and status updates are announced in a live region.
- Scores are saved in the browser (`localStorage`). Use **Save scores to file** / **Load scores from file** on the scoreboard to back them up as JSON (`worder-scores-YYYY-MM-DD.json`) and merge them back in later; duplicate games are skipped.
- **One responsive version** for phones, tablets and computers: the game always fits on one screen (board and controls stacked when upright, side by side when sideways or on wide screens). On-screen letter keys are shown by default on every device (a physical keyboard works too); a switch in the panel hides them. `phone.html` now redirects to the main game.
- Code layout: `worder-core.js` (cards, word rules, scoring, saved scores, card drawing) and `sketch.js` (layout, controls, dialogs); styles in `style.css`.
- Run from a local web server (e.g. VS Code Live Server); `loadJSON` will not work from `file://`.


[Production url](https://chaoaj.github.io/worder/)
