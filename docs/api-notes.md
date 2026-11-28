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

## Interoperabilidade de escrita com o `bw` CLI (issue 22)

`scripts/interop-bw.sh` alterna edições entre o app e o cliente oficial `bw` (versão mais recente do npm, em container Node descartável):
o app cria um item com `reprompt: 1`, `match: 3` na primeira URI, favorito e dois campos personalizados; o `bw` lê, altera nota, senha e
acrescenta um campo; o app confere essas alterações e as propriedades que ele não edita, e então edita nome e nota; por fim o `bw` confirma
que nada se perdeu (nome, nota, senha do `bw`, reprompt, match, as duas URIs, os três campos e o favorito).

Pontos que valem para qualquer teste com o `bw`:
- O build de produção do `bw` **exige HTTPS**, inclusive para `localhost`. O script sobe um proxy TLS descartável com certificado
  autoassinado (`scripts/tls-proxy.mjs`) no mesmo container e aponta `NODE_EXTRA_CA_CERTS` para ele.
- O container usa `--network container:<vaultwarden>` para falar com o Vaultwarden de dev sem publicar portas novas.

## 2FA por e-mail e "lembrar este dispositivo" (observado no Vaultwarden 1.37.5)

Capturado com SMTP de teste (Mailpit, `dev/compose.yaml`) e `scripts/dev-enable-2fa-email.mjs`.

| Passo | Resposta |
|---|---|
| Login sem código, conta com e-mail | 400 `TwoFactorProviders: ["1"]`, `TwoFactorProviders2: {"1": {"Email": "e2*******@exemplo.com"}}`, `Two factor required.` **Nenhum e-mail é enviado.** |
| `POST /api/two-factor/send-email-login {email, masterPasswordHash}` (público, sem token) | 200 vazio e o e-mail com o código de 6 dígitos sai. Senha errada ou e-mail inexistente: 400 `Username or password is incorrect` (não revela se a conta existe) |
| Login com `twoFactorProvider=1&twoFactorToken=<código>` | 200 |
| Código errado | 400 `Token is invalid! IP: …` (a mensagem traz o IP: nunca repassar à tela) |
| Código sem ter pedido o envio | 400 `No token available! IP: …` |
| `twoFactorRemember=1` com código certo | 200 com `TwoFactorToken` (um JWT) na resposta |
| Login seguinte com `twoFactorProvider=5&twoFactorToken=<TwoFactorToken>` | 200, sem pedir código |
| O mesmo token em **outro** `deviceIdentifier` | 400 `Two factor required` com a lista de provedores: o token é do dispositivo |

Com mais de um método, o servidor lista todos em `TwoFactorProviders` e não envia nada sozinho. O app só envia o e-mail automaticamente quando ele é o único
método suportado; com app autenticador e e-mail, só quando o usuário escolhe "Receber o código por e-mail".

## Anexos (observado no Vaultwarden 1.37.5)

Capturado com `scripts/dev-attachment.mjs` e conferido com o `bw` CLI oficial (`scripts/interop-bw.sh`).

| Passo | Detalhe |
|---|---|
| Chave | 64 bytes aleatórios por anexo, cifrados com a chave do item (a do usuário, a da organização, ou `cipher.key`). O nome (`fileName`) também é cifrado com a chave do item |
| Arquivo cifrado | `[tipo 2][iv 16][mac 32][dados]` (AES-256-CBC + HMAC-SHA256). Anexos antigos sem `key` usam a chave do item direto |
| Enviar, passo 1 | `POST /api/ciphers/{id}/attachment/v2 {key, fileName, fileSize, adminRequest:false}` → 200 com `attachmentId` (hex de 20 caracteres) |
| Enviar, passo 2 | `POST /api/ciphers/{id}/attachment/{attachmentId}` em **multipart** (campo `data`) → 200 |
| Listar | `sync` traz `attachments: [{id, fileName, key, size (texto), sizeName, url}]`; `url` tem um token JWT de 60 s |
| Baixar | `GET /api/ciphers/{id}/attachment/{attId}` devolve a mesma estrutura com `url` nova; o arquivo vem de `GET /attachments/{cipherId}/{attId}?token=<JWT>` (URL montada com o `DOMAIN` do servidor) |
| Remover | `DELETE /api/ciphers/{id}/attachment/{attId}` |

No app, o navegador nunca fala com o endereço do Vaultwarden: só o **token** da URL é aproveitado e o arquivo é buscado por `proxy/attachments/{item}/{anexo}?token=`.
O upload sai do navegador como **corpo bruto** (`application/octet-stream`) porque o PHP não expõe `php://input` em multipart; o proxy monta o multipart
do Vaultwarden. O limite é de 32 MiB cifrados (25 MB de arquivo em claro).

O `bw` CLI segue a URL de download literalmente (`http://localhost:8222/...`, do `DOMAIN` de dev): `scripts/tls-proxy.mjs` também escuta em 8222 dentro
do container do `bw`.

