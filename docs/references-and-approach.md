<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
# References and implementation approach

This document records **how** the protocol was implemented from observation, and where each topic and pitfall is documented.
No code was copied from other clients.

## Approach

The original task was to read Warden, Vaultwarden and the `bitwarden-crypto` crates and take notes on what mattered. The project took another path,
safer for the license (AGPL-3.0-or-later, independent reimplementation):

1. **Observe the real server.** Everything the app sends and expects was checked against a real Vaultwarden 1.37.5
   (`dev/compose.yaml`), with real responses for each case. Recorded in `docs/api-notes.md`.
2. **Compare with the official client.** The `bw` CLI edits the same items as the app, and nothing may be lost
   (`scripts/interop-bw.sh`, `docs/api-notes.md`).
3. **Test vectors and `node:crypto`.** The cryptography (PBKDF2, Argon2id, HKDF-Expand, AES-CBC with HMAC) is validated against
   Node's implementation, which is independent from the app (`tests/unit/crypto/`).
4. **Targeted check of the specification.** The checksum computation of login URIs was checked in the public code of the Bitwarden SDK
   (`bitwarden-vault`, `login.rs`) only to confirm the algorithm; the app code is its own.
5. **DerFips was neither read nor used** (no LICENSE).

## Topics and pitfalls, and where they are

| Topic | Where |
|---|---|
| Proxy and route list (per method, strict regex, no redirects, body limit) | `lib/Service/ProxyPolicy.php`; `docs/security-review.md` |
| Cryptography module (plain HKDF-Expand, MAC with `crypto.subtle.verify`, KDF floor and ceiling, type 7 rejected) | `src/crypto/` |
| CSP (`worker-src 'self'`, no `unsafe-eval`, no WASM) | `PageControllerTest` |
| Observed headers, prelogin, token, two-step login and refresh | `docs/api-notes.md` |
| Editing without losing fields (reprompt, URI match, boolean fields, password history, `lastKnownRevisionDate`) | `tests/integration/vaultwarden.spec.ts`; `scripts/interop-bw.sh` |
| The `bw` CLI requires HTTPS even for localhost | `docs/api-notes.md` |
| Vaultwarden login limit per IP and `X-Real-IP` | `docs/security-review.md`, `docs/DEPLOYMENT.md` |
| Tokens only in memory, threat model | `docs/DEPLOYMENT.md` |

## Gaps

- The Warden source code was not read in this project; the comparison with another client relied only on the `bw` CLI.
- There is no fixture of a server with a V2 account (EncString type 7); the app simply refuses those accounts with a clear message.
