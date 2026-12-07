<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
# Security review

Date: 2026-11-28. Review done by the author with the help of automated tools.
**This is not an external audit**: the project still has no independent cryptography or security review.

## Method

| Check | Result |
|---|---|
| Psalm 7, `errorLevel="3"` on `lib/` (`composer psalm`) | 0 errors |
| Psalm with taint analysis (`composer psalm:taint`) | 0 findings |
| ESLint with `no-console`, `no-eval`, `no-implied-eval`, `vue/no-v-html` as errors | clean |
| `npm run check:security` (grep for `v-html` and `console.log` in `src/`) | clean |
| `composer audit` | no advisories |
| `npm audit --omit=dev` | 5 moderate advisories, all in the `@nextcloud/vue → @nextcloud/files → webdav → minimatch` chain (ReDoS), see "Accepted risks" |
| PHPUnit (96 tests) and Vitest (144) | pass |
| Manual reading of the proxy, route policy, admin screen, CSP, browser storage and clipboard handling | findings below |

## Surface and controls

| Surface | Control | Evidence |
|---|---|---|
| PHP proxy → Vaultwarden | Route allowlist per method with a strict regex (UUID), no wildcards; paths with `%`, `..`, `//` or NUL are rejected | `ProxyPolicyTest` |
| | A single destination: the administrator's URL, HTTPS (HTTP only with `debug=true`), without user, password, query or fragment | `ProxyPolicyTest`, `SettingsControllerTest` |
| | No redirects, 15 s timeout, body up to 1 MiB (413 above that) | `ProxyControllerTest` |
| | Headers forwarded by allowlist; Nextcloud's `Cookie` and `Authorization` never leave; the Vaultwarden token travels in `X-Cloudwarden-Authorization` and is rebuilt only on the upstream request | `ProxyControllerTest` |
| | Response always `application/json`, `nosniff`, `no-store`; a status outside 100–599 becomes 502 | `ProxyControllerTest` |
| | 60 requests per minute per user (`UserRateLimit`); Nextcloud CSRF protection active | `testSecurityAttributesOnEveryAction` |
| Admin settings | Administrators only; the admin password is required again (`PasswordConfirmationRequired`); every change writes an audit log with the old and new value | `SettingsControllerTest` |
| Page CSP | `script-src` with nonce only, **no `unsafe-eval` or WASM**, `connect-src 'self'`, `worker-src 'self'` | `PageControllerTest` and the real header checked on the development Nextcloud |
| Secrets in the browser | Tokens and keys only in memory (Pinia); no master password, token or key in `localStorage`/`sessionStorage`/cookies (only the device identifier) | search of `src/` for `localStorage`, `sessionStorage`, `indexedDB`, `document.cookie` |
| Injection | No `v-html`, `innerHTML`, `eval` or `new Function` in `src/` | ESLint and greps |
| Locking | Absolute 15 min deadline, hidden tab, button and logout; locking aborts ongoing login and save and clears tokens | unit and E2E tests (fake clock) |
| Attachments | Five new routes in the allowlist, all with strict UUID and attachment id (`[A-Za-z0-9]{8,64}`); upload accepts up to 32 MiB only on the file route (everything else stays at 1 MiB) and becomes multipart in the proxy; download only forwards a `token` shaped like a JWT (characters, size and three parts) and returns `application/octet-stream` + `nosniff` + `no-store`; a response above the limit becomes 502; each attachment key is random and exists only encrypted on the server; the MAC is verified before the file is delivered | `ProxyPolicyTest`, `ProxyControllerTest`, `attachment.spec.ts`, `session-attachments.spec.ts`, real integration, `bw` CLI and E2E |
| E-mail two-step login / remembered device | The public route `send-email-login` is the only two-factor route in the allowlist (the ones that enable/disable two-step login stay out); the "remember" token is stored only if the user ticks the option, is deleted when the server rejects it and does not replace the master password; server errors containing the IP never reach the screen | `ProxyPolicyTest`, `session.spec.ts`, `transport.spec.ts`, E2E |
| Hostile server | KDF parameters validated (floor and ceiling), EncString type 7 rejected before any decryption, user key ≠ 64 bytes rejected, MAC verified with `crypto.subtle.verify` | `crypto.spec.ts`, `kdf` |

## Findings and fixes

1. **The user's IP did not reach Vaultwarden. Fixed in this review.**
   The proxy only forwarded the allowlisted headers, so Vaultwarden always saw the IP of the Nextcloud server.
   Consequence: the login rate limit (per IP) was **shared by all Nextcloud users**, and someone mistyping passwords
   blocked everyone else's login. The proxy now sends `X-Real-IP` and `X-Forwarded-For` with `getRemoteAddress()` (which respects
   `trusted_proxies`), never with a value coming from the browser, and only when the value is a valid IP. Tests: `ProxyControllerTest`.
   Deployment requirement: Vaultwarden only trusts this header if `IP_HEADER` names it (default `X-Real-IP`), and Nextcloud needs a correct
   `trusted_proxies` if it is behind another proxy.
2. **The CSP test was missing. Fixed.** `PageController::contentSecurityPolicy()` was extracted and `PageControllerTest` covers
   `worker-src 'self'`, the absence of `unsafe-eval`/`unsafe-inline` in scripts and `connect-src` without external hosts.
3. **Server HTTP status not validated. Fixed.** A faulty or hostile Vaultwarden could return a status outside the HTTP range
   and cause an error in Nextcloud; it now becomes 502 (Psalm finding, `InvalidTemplateParam`).
4. **Attribute syntax error in `NameDialog` (introduced in 101a18e), caught by ESLint and fixed in 108a7d4.** It was not a security
   flaw, but it disabled the visual validation of the field.

## Accepted risks and limits

- **A compromised Nextcloud or administrator serves malicious JavaScript and sees the master password.** This is true of any web client and has no
  complete technical mitigation (see the threat model in `docs/DEPLOYMENT.md`). An XSS in any other app on the same domain shares the
  same trust boundary; Cloudwarden's CSP does not protect against it.
- **The proxy uses `allow_local_address`** to reach a Vaultwarden on a private network. The URL can only be set by an administrator, with
  password confirmation and auditing. A malicious administrator could point it at an internal service (SSRF), but already controls the server.
- **`style-src 'unsafe-inline'`** comes from the Nextcloud default and is required by the `@nextcloud/vue` components; scripts still require a nonce.
- **Clipboard clearing is best-effort.** A single 30 s timer (copying again restarts the countdown), and clearing also happens on
  lock. If the browser has already granted `clipboard-read`, the app only clears while the content is still the copied secret and leaves alone whatever the user
  copied afterwards. Without that permission (the default in many browsers; the app does not ask for it) there is no way to know the content and the app clears anyway:
  we prefer erasing something unrelated over leaving a password there. Copying or cutting inside the page cancels the clearing. It can fail if the tab loses focus.
- **"Remember this device" token in `localStorage`.** Unlike the session tokens (kept only in memory), this one persists for up to 30 days and is
  readable by any JavaScript on the same origin (including an XSS in another Nextcloud app). The impact is limited: it only skips the second factor,
  and the attacker would still need the master password. It is opt-in, per e-mail and per device.
- **Organization keys in memory and read-only organization items.** The user's RSA private key is imported as a non-extractable
  `CryptoKey` (the plaintext bytes are zeroed right after) and the organization keys stay only in memory and are zeroed on lock. Organization
  items are never written back: without this guard, editing one would re-encrypt it with the user key and make it unreadable for the team
  (`session-org.spec.ts` proves no write call goes out).
- **Attachments pass entirely through PHP and browser memory.** The proxy reads body and response in one go (up to 32 MiB), and the browser keeps the plaintext
  file in memory until it is handed over; it is zeroed afterwards. This limits the useful size (25 MB) and makes uploads depend on `post_max_size`.
  The downloaded file goes to the user's downloads folder **in plaintext**, outside the app's control.
- **SSH keys (type 5) are read-only.** The private key is decrypted and kept in memory like the other secrets (and is gone on lock); the app shows it
  hidden by default and allows copying it, and the copy is cleared from the clipboard like the others. No write goes out for this type.
- **Keys in memory cannot be reliably wiped in JavaScript.** The mitigation is automatic locking and discarding the references.
- **`npm audit` advisories (minimatch/webdav, moderate):** they come from transitive dependencies of `@nextcloud/vue` used by the file picker
  and by WebDAV, which Cloudwarden does not import. The "fix" suggested by npm is an absurd downgrade (`@nextcloud/vue@4`), so it was not applied.
  Re-evaluate on every `@nextcloud/vue` upgrade.
- **No external audit, no penetration test and no formal verification of the cryptography.** The test vectors and the interoperability
  with Vaultwarden and the `bw` CLI show compatibility, not the absence of flaws. Do not use it as the only store of your passwords without an
  independent backup (`docs/DEPLOYMENT.md`).
