---
name: dartscorator-ui
description: Build or change frontend pages and components of the Dart Scorator app (index, settings, game, display, keypad, tournament pages). Use for any HTML/CSS/JS UI work so the result is professional, consistent, fully responsive and works on the Fire TV WebView, iPad Safari and the Pi kiosk.
---

# Dart Scorator frontend rules

The UI has to look professional and be **fully responsive** (phone portrait, tablet, desktop, beamer/TV, Fire TV WebView).
Check every change at several sizes before calling it done.

## Stack and conventions

- Plain HTML + vanilla JS (no build step, no framework). Bootstrap 5.3 (CDN) for modals/popovers/tabs, Font Awesome 6 icons.
- Page styles: `css/settings.css` (start page, settings, statistics pages; dark theme), `css/game*.css` (game page themes),
  `css/display.css` (beamer display, `vh`-based sizes), `css/keypad.css`. Reuse existing classes before writing new CSS.
- Tokens (in `:root` of `css/settings.css`): `--bg`, `--surface`, `--surface-2`, `--border`, `--text`, `--muted`, `--accent`,
  `--radius`. Never hard-code a new grey; use the tokens.
- Building blocks: `.panel` + `.panel-head` + `.panel-title` + `.panel-actions`; `.settings-group` / `.settings-grid` (2 columns,
  1 column <= 520 px) / `.setting` + `.setting-label` + `.info-btn` (info popover, `js/infoPopovers.js`); `.list-group` rows with
  `.btn-sm` icon buttons; `.btn-start` for the big primary action; modals follow the Bootstrap structure with one clear action
  per button row (see the discard dialog `.discard-actions`).
- Layout: mobile first, one column by default; two columns only on wide landscape (`@media (min-width: 1100px) and
  (orientation: landscape)`); other breakpoints in use: 800 px (stack action rows), 575.98 px, 520 px (grid -> 1 column).
  Touch targets >= 2.75rem, generous font sizes (readable from a distance).
- Text: short labels, no explanatory paragraphs; put explanations behind an `.info-btn` popover.
- Accessibility: `aria-label` on icon-only buttons, visible focus, `prefers-reduced-motion` respected for animations, sufficient
  contrast on the dark background.

## License headers

New HTML, CSS and JS files must carry the GPL-3.0-or-later header (HTML: the SPDX comment after `<!DOCTYPE html>`; CSS/JS: the block
comment at the top). Run `python scripts/add-license-headers.py` after creating files. Never edit headers inside `js/lib/` (third party).

## Pitfalls that already happened

- **Fire TV WebView** shows a visible frame for `mix-blend-mode`/`mask` on animated elements: use real transparent PNGs
  (`images/dartscorator_logo.png`) instead of CSS tricks.
- Some Font Awesome icons do not exist in the loaded version (`fa-chart-simple` rendered blank). Use icons that are already used
  elsewhere (`fa-chart-line`, `fa-tower-broadcast`, `fa-user-plus`, `fa-trash`, `fa-pen`) or verify the glyph in the browser.
- Bootstrap shows one modal at a time: to open a dialog from a dialog, hide the first and show the second (`showOverPlayers`
  in `js/settings.js`).
- `file://` pages cannot call the PHP endpoints; test through the dev stack (see the `dartscorator-dev` skill).
- Absolute `/js/...` paths are used in `game.html`; the other pages use relative `./js/...`.

## Verify before finishing

1. Run the page on the dev stack (`http://127.0.0.1:8081`) with realistic data (4+ players, long names, no data, error case).
2. Check widths 360, 768, 1100 (landscape) and 1920 px; portrait and landscape; no horizontal scroll, nothing clipped behind
   the fixed footer (`.app-footer`).
3. Check the browser console for errors and that dialogs return focus/close correctly.
4. Keep the normal single game working (it is the default channel `main`, see `js/channel.js`).
