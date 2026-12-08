<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
# API notes (Vaultwarden 1.37.5), as actually observed

Everything here was checked against the development Vaultwarden (`dev/compose.yaml`), not copied from documentation.

## Headers
- Every login needs `Bitwarden-Client-Version` (we use `2026.10.1`), `Bitwarden-Client-Name: web` and `Device-Type: 14`.
- `Auth-Email` = **unpadded** base64url of the normalized e-mail (`trim().toLowerCase()`).

## Prelogin
`POST /identity/accounts/prelogin {"email"}` → `{kdf, kdfIterations, kdfMemory, kdfParallelism, kdfSettings{...}}`.
`kdfMemory` comes in **MiB**; Argon2 expects **KiB** (×1024). Defaults: PBKDF2 600000; Argon2id t=3, m=64 MiB, p=4.

## Token (`POST /identity/connect/token`, form-urlencoded)
| Situation | Response |
|---|---|
| Success | 200 with `access_token`, `refresh_token`, `expires_in`, `Key`, `PrivateKey` (mixed PascalCase and camelCase) |
| Two-step login required | 400 `{"TwoFactorProviders":["0"],"TwoFactorProviders2":{"0":null},"error":"invalid_grant","error_description":"Two factor required."}` |
| Wrong two-step code | 400 `{"message":"Invalid TOTP code! Server time: … IP: …", "errorModel":{…}}` (**without** a provider list; the message carries IP and time: never pass it to the screen) |
| Wrong password | 400 `{"message":"Username or password is incorrect. Try again", …}` |

The second factor is only requested **after** the password is accepted; so a 400 after sending the code is, as a rule, an invalid code.

## Registration without e-mail (development only)
`POST /identity/accounts/register/send-verification-email` returns the token in the body (SMTP off) and `POST /identity/accounts/register/finish` creates the account. See `scripts/dev-register.mjs`.

## TOTP two-step login (development only)
`POST /api/two-factor/get-authenticator {masterPasswordHash}` → `{authenticator:{key}, userVerificationToken}`; `PUT /api/two-factor/authenticator {key, token, masterPasswordHash, userVerificationToken}` enables it. See `scripts/dev-enable-2fa.mjs`.

## Ciphers
- `POST /api/ciphers` requires `encryptedFor` (the user id) as a **string**; `null` gives 422.
- `uris[].match` can be omitted.
- When editing, send `lastKnownRevisionDate`; Vaultwarden 1.37.5 tolerates close revisions (it is not a full guarantee against overwriting).

## Refresh token (observed on Vaultwarden 1.37.5, password logins)

`grant_type=refresh_token&refresh_token=…&client_id=web` → 200 with `access_token`, `expires_in` (7200), `refresh_token`, `scope`, `token_type`.

| Question | Observed |
|---|---|
| Lifetime | The refresh token is a JWT valid for 30 days; each renewal returns a new one with a new 30 days |
| Can the previous token be used again after a renewal? | Yes |
| Still valid after another login on the same or on another device? | Yes |
| After changing the master password | 400 `{"error":"invalid_grant"}` |
| After "deauthorize sessions" (`POST /api/accounts/security-stamp`) | 400 `{"error":"invalid_grant"}` |
| Malformed token | 400 `{"error":"invalid_grant"}` |

So quick unlock can renew the session and sync. Not checked: sessions opened through SSO, whose lifetime also depends on the identity provider.

## V2 / COSE
EncString type 7 (XChaCha20-Poly1305) in V2 accounts is not supported: the app refuses with a clear message instead of corrupting data. V2 accounts require `Bitwarden-Client-Version` ≥ 2026.10.1 on recent server versions.

## Write interoperability with the `bw` CLI

`scripts/interop-bw.sh` alternates edits between the app and the official `bw` client (latest version from npm, in a disposable Node container):
the app creates an item with `reprompt: 1`, `match: 3` on the first URI, favorite and two custom fields; `bw` reads it, changes note and password and
adds a field; the app checks those changes and the properties it does not edit, then edits name and note; finally `bw` confirms
that nothing was lost (name, note, `bw` password, reprompt, match, both URIs, the three fields and the favorite).

Points that apply to any test with `bw`:
- The production build of `bw` **requires HTTPS**, even for `localhost`. The script starts a disposable TLS proxy with a self-signed
  certificate (`scripts/tls-proxy.mjs`) in the same container and points `NODE_EXTRA_CA_CERTS` at it.
- The container uses `--network container:<vaultwarden>` to talk to the development Vaultwarden without publishing new ports.

## E-mail two-step login and "remember this device" (observed on Vaultwarden 1.37.5)

Captured with a test SMTP server (Mailpit, `dev/compose.yaml`) and `scripts/dev-enable-2fa-email.mjs`.

| Step | Response |
|---|---|
| Login without code, account with e-mail | 400 `TwoFactorProviders: ["1"]`, `TwoFactorProviders2: {"1": {"Email": "e2*******@exemplo.com"}}`, `Two factor required.` **No e-mail is sent.** |
| `POST /api/two-factor/send-email-login {email, masterPasswordHash}` (public, no token) | 200 empty and the e-mail with the 6-digit code goes out. Wrong password or unknown e-mail: 400 `Username or password is incorrect` (does not reveal whether the account exists) |
| Login with `twoFactorProvider=1&twoFactorToken=<code>` | 200 |
| Wrong code | 400 `Token is invalid! IP: …` (the message carries the IP: never pass it to the screen) |
| Code without having requested the e-mail | 400 `No token available! IP: …` |
| `twoFactorRemember=1` with the right code | 200 with `TwoFactorToken` (a JWT) in the response |
| Next login with `twoFactorProvider=5&twoFactorToken=<TwoFactorToken>` | 200, without asking for a code |
| The same token on **another** `deviceIdentifier` | 400 `Two factor required` with the provider list: the token belongs to the device |

With more than one method, the server lists all of them in `TwoFactorProviders` and sends nothing on its own. The app only sends the e-mail automatically when it is the only
supported method; with both authenticator app and e-mail, only when the user chooses "Receive the code by email".

## Attachments (observed on Vaultwarden 1.37.5)

Captured with `scripts/dev-attachment.mjs` and checked with the official `bw` CLI (`scripts/interop-bw.sh`).

| Step | Detail |
|---|---|
| Key | 64 random bytes per attachment, encrypted with the item key (the user's, the organization's, or `cipher.key`). The name (`fileName`) is also encrypted with the item key |
| Encrypted file | `[type 2][iv 16][mac 32][data]` (AES-256-CBC + HMAC-SHA256). Old attachments without `key` use the item key directly |
| Upload, step 1 | `POST /api/ciphers/{id}/attachment/v2 {key, fileName, fileSize, adminRequest:false}` → 200 with `attachmentId` (20 hex characters) |
| Upload, step 2 | `POST /api/ciphers/{id}/attachment/{attachmentId}` as **multipart** (`data` field) → 200 |
| List | `sync` returns `attachments: [{id, fileName, key, size (text), sizeName, url}]`; `url` carries a 60 s JWT |
| Download | `GET /api/ciphers/{id}/attachment/{attId}` returns the same structure with a new `url`; the file comes from `GET /attachments/{cipherId}/{attId}?token=<JWT>` (URL built with the server's `DOMAIN`) |
| Remove | `DELETE /api/ciphers/{id}/attachment/{attId}` |

In the app, the browser never talks to the Vaultwarden address: only the **token** of the URL is used and the file is fetched through `proxy/attachments/{item}/{attachment}?token=`.
The upload leaves the browser as a **raw body** (`application/octet-stream`) because PHP does not expose `php://input` for multipart; the proxy builds Vaultwarden's
multipart request. The limit is 32 MiB encrypted (25 MB of plaintext file).

The `bw` CLI follows the download URL literally (`http://localhost:8222/...`, from the development `DOMAIN`): `scripts/tls-proxy.mjs` also listens on 8222 inside
the `bw` container.
