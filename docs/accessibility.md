<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
# Accessibility checklist

Goal: WCAG 2.2 level AA on the app screens. Audit done on the development Nextcloud (`dev/compose.yaml`),
with axe-core (a `devDependency`) and manual keyboard checks.

## How to repeat the automated audit

1. `npm run build` and open `http://localhost:8180/index.php/apps/cloudwarden/`; unlock the test account.
2. In the page console, inject axe from the same origin (the CSP only accepts scripts from `self`):

   ```js
   const s = document.createElement('script')
   s.src = '/custom_apps/cloudwarden/node_modules/axe-core/axe.min.js'
   s.nonce = document.querySelector('script[nonce]').nonce
   s.onload = async () => console.table((await axe.run(document.body, {
     runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
   })).violations.map((v) => ({ id: v.id, n: v.nodes.length })))
   document.head.append(s)
   ```

3. Repeat in each state of the table below. The `region` rule and `#unified-search-trigger` belong to the
   Nextcloud core, not to the app, and are out of scope.

`cloudwarden-main.mjs` is cached by the browser: after a build, force
`fetch(url, { cache: 'reload' })` on the files in `custom_apps/cloudwarden/js/` and reload.

## Result (axe, desktop 1280 px)

| State | App violations |
|---|---|
| Locked / unlock | 0 |
| Item list | 0 |
| Login detail | 0 |
| Edit form | 0 |
| Password generator open | 0 |
| "New" menu | 0 |
| Folder name dialog | 0 |
| Lock screen with quick unlock, after a cancelled prompt and after invalidation | 0 |
| Vault settings dialog, including the disable confirmation | 0 |

At 320 px (WCAG 1.4.10, reflow): no horizontal scrolling, 0 app violations.

## Manual checklist

| Item | Status |
|---|---|
| Every control is reachable and operable with the keyboard alone | ok |
| Visible focus (default `@nextcloud/vue` style) | not visually checked in this round |
| Open menus close with Esc and return focus to the button | ok |
| Dialogs trap focus, focus the first field and return focus to the trigger | ok |
| Esc closes the folder name dialog even with focus in the text field | fixed (`NcModal` ignores Esc inside inputs) |
| Form and login errors are announced (`show-alert`, `role="status"`) | fixed in the generator |
| The TOTP countdown is not announced every second (not a live region) | ok |
| Hidden secret values have a label ("Hidden value"); Show/Copy buttons have an accessible name with the field | ok by code reading (`CopyRow.vue`) and by axe |
| Minimum contrast 4.5:1 (axe `color-contrast` rule) | ok |
| Document language follows the Nextcloud user's language | ok (checked `lang="pt-BR"`) |

## Known pending items

- A test with a real screen reader (VoiceOver/NVDA) has not been done yet; the Playwright E2E suite runs axe on
  unlock, list, detail and form (see [`interop-report-phase1.md`](interop-report-phase1.md)).
