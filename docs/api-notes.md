<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
# Notas da API (Vaultwarden 1.37.5), observadas de verdade

Tudo aqui foi conferido contra o Vaultwarden de dev (`dev/compose.yaml`), não copiado de documentação.

## Cabeçalhos
- Todo login precisa de `Bitwarden-Client-Version` (usamos `2026.10.1`), `Bitwarden-Client-Name: web` e `Device-Type: 14`.
- `Auth-Email` = base64url **sem padding** do e-mail normalizado (`trim().toLowerCase()`).

## Prelogin
`POST /identity/accounts/prelogin {"email"}` → `{kdf, kdfIterations, kdfMemory, kdfParallelism, kdfSettings{...}}`.
`kdfMemory` vem em **MiB**; o Argon2 espera **KiB** (×1024). Padrões: PBKDF2 600000; Argon2id t=3, m=64 MiB, p=4.

## Token (`POST /identity/connect/token`, form-urlencoded)
| Situação | Resposta |
|---|---|
| Sucesso | 200 com `access_token`, `refresh_token`, `expires_in`, `Key`, `PrivateKey` (PascalCase e camelCase misturados) |
| 2FA exigido | 400 `{"TwoFactorProviders":["0"],"TwoFactorProviders2":{"0":null},"error":"invalid_grant","error_description":"Two factor required."}` |
| Código 2FA errado | 400 `{"message":"Invalid TOTP code! Server time: … IP: …", "errorModel":{…}}` (**sem** lista de provedores; a mensagem traz IP e hora: nunca repassar à tela) |
| Senha errada | 400 `{"message":"Username or password is incorrect. Try again", …}` |

Só se pede o segundo fator **depois** de a senha ser aceita; por isso um 400 após enviar o código é, em regra, código inválido.

## Registro sem e-mail (só dev)
`POST /identity/accounts/register/send-verification-email` devolve o token no corpo (SMTP desligado) e `POST /identity/accounts/register/finish` cria a conta. Ver `scripts/dev-register.mjs`.

## 2FA TOTP (só dev)
`POST /api/two-factor/get-authenticator {masterPasswordHash}` → `{authenticator:{key}, userVerificationToken}`; `PUT /api/two-factor/authenticator {key, token, masterPasswordHash, userVerificationToken}` ativa. Ver `scripts/dev-enable-2fa.mjs`.

## Ciphers
- `POST /api/ciphers` exige `encryptedFor` (id do usuário) como **string**; `null` dá 422.
- `uris[].match` pode ser omitido.
- Em edição, enviar `lastKnownRevisionDate`; o Vaultwarden 1.37.5 tolera revisões próximas (não é garantia total contra sobrescrita).

## V2 / COSE
EncString tipo 7 (XChaCha20-Poly1305) em contas V2 não é suportado: o app recusa com mensagem clara em vez de corromper dados. Contas V2 exigem `Bitwarden-Client-Version` ≥ 2026.10.1 nas versões recentes do servidor.
