<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
# Referências e abordagem de implementação

Este documento registra **como** o protocolo foi implementado a partir de observação e onde cada decisão e armadilha está documentada.
Não há trechos copiados de outros clientes.

## Abordagem

A issue previa ler o Warden, o Vaultwarden e os crates `bitwarden-crypto` e anotar o que fosse relevante. O projeto seguiu outro caminho, mais
seguro para a licença (AGPL-3.0-or-later, reimplementação independente, D17):

1. **Observar o servidor real.** Tudo o que o app envia e espera foi conferido contra um Vaultwarden 1.37.5 de verdade
   (`dev/compose.yaml`), com respostas reais para cada caso. Registro em `docs/api-notes.md`.
2. **Comparar com o cliente oficial.** O `bw` CLI edita os mesmos itens que o app, e nada pode se perder
   (`scripts/interop-bw.sh`, `docs/api-notes.md`).
3. **Vetores de teste e `node:crypto`.** A criptografia (PBKDF2, Argon2id, HKDF-Expand, AES-CBC com HMAC) é validada contra a
   implementação do Node, que é independente do app (`tests/unit/crypto/`).
4. **Conferência pontual na especificação.** O cálculo do checksum das URIs de login foi conferido no código público do SDK do Bitwarden
   (`bitwarden-vault`, `login.rs`) apenas para confirmar o algoritmo; o código do app é próprio.
5. **O DerFips não foi lido nem usado** (sem LICENSE, D17).

## Decisões e armadilhas, e onde estão

| Tema | Onde |
|---|---|
| Proxy e lista de rotas (por método, regex estrita, sem redirecionamento, limite de corpo) | `docs/revisao-e-issues.md` (D10, D21, D24); `lib/Service/ProxyPolicy.php`; `docs/revisao-seguranca.md` |
| Módulo de criptografia (HKDF-Expand puro, MAC com `crypto.subtle.verify`, piso e teto de KDF, tipo 7 recusado) | `docs/revisao-e-issues.md` (D1, D3, D4, D5, D19, D26); `src/crypto/` |
| CSP (`worker-src 'self'`, sem `unsafe-eval`, sem WASM) | `docs/revisao-e-issues.md` (D7, D23); `PageControllerTest` |
| Cabeçalhos, prelogin, token, 2FA e refresh observados | `docs/api-notes.md` |
| Edição sem perda de campos (reprompt, match de URI, campos booleanos, histórico de senhas, `lastKnownRevisionDate`) | `docs/revisao-e-issues.md` (D14, D25); `tests/integration/vaultwarden.spec.ts`; `scripts/interop-bw.sh` |
| `bw` CLI exige HTTPS até para localhost | `docs/api-notes.md` |
| Limite de login do Vaultwarden por IP e `X-Real-IP` | `docs/revisao-seguranca.md`, `docs/IMPLANTACAO.md` |
| Tokens só em memória, modelo de ameaças | `docs/IMPLANTACAO.md`, `docs/revisao-e-issues.md` (D11) |

## Lacunas

- O código-fonte do Warden não foi lido neste projeto; a comparação com outro cliente web ficou só no `bw` CLI.
- Não há fixture de um servidor com conta V2 (EncString tipo 7); o app apenas recusa essas contas com mensagem clara.
