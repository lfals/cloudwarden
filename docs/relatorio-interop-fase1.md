<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
# Relatório de interoperabilidade (marco da Fase 1, issue 15)

Data: 2026-11-28. Servidor: **Vaultwarden 1.37.5** (web vault 2026.10.1), em Docker (`dev/compose.yaml`).
Cliente: o app Cofre rodando num Nextcloud real (imagem `nextcloud:apache`), em Chrome pelo Playwright.
Cliente oficial usado como referência de escrita: `bw` CLI (npm, versão mais recente na data).

## Resultado

| Item do marco | Como foi exercitado | Resultado |
|---|---|---|
| Login com **PBKDF2** (600 000 iterações) | E2E `PBKDF2: lista, copiar a senha e bloquear`; integração com `teste@` e `e2e-pbkdf2@` | passou |
| Login com **Argon2id** (3 iterações, 64 MiB, 4 threads) | E2E `Argon2id: desbloqueia e lista os itens` (Web Worker); integração com `e2e-argon@` | passou |
| Sync, decifragem e lista | E2E (6 itens: login, nota, cartão, identidade, campo personalizado, pasta) | passou |
| **2FA** por app autenticador | E2E: código errado recusado com a mensagem certa, código certo desbloqueia (janela atual ou vizinha) | passou |
| **Refresh token** | integração: o servidor aceita o mesmo pedido (`grant_type=refresh_token`, `client_id=web`) que o app envia e devolve um access token que funciona no `/api/sync`; os fluxos de expiração e rotação do lado do app têm testes unitários com respostas simuladas | passou (ver limite abaixo) |
| **TOTP** dos itens | E2E compara o código exibido com o gerado pela biblioteca `otpauth` para o mesmo segredo | passou |
| **Auto-lock** | E2E com relógio simulado: 15 min de inatividade voltam à tela de desbloqueio; testes unitários cobrem aba oculta, prazo absoluto e atividade | passou |
| Senha mestra errada | E2E: mensagem "E-mail ou senha mestra incorretos." e cofre continua bloqueado | passou |
| Acessibilidade | E2E com axe em desbloqueio, lista, detalhe e formulário | 0 violações do app |

Fase 2 (já exercitada junto): criar/editar/lixeira/restaurar/excluir pela interface (E2E) e por API real (integração),
interop de escrita com o `bw` CLI (`scripts/interop-bw.sh`) e restauração de backup (`scripts/backup-restore-test.sh`).

## Como reproduzir

```sh
docker compose -f dev/compose.yaml up -d
npm run e2e:setup                                   # contas e seed
COFRE_E2E_CHANNEL=chrome npm run e2e                # 8 testes
for conta in teste@exemplo.com e2e-pbkdf2@exemplo.com e2e-argon@exemplo.com; do
  COFRE_INTEGRATION=1 COFRE_EMAIL=$conta COFRE_PASSWORD=... npx vitest run tests/integration/vaultwarden.spec.ts
done
```

## Limites e ressalvas

- O **refresh por expiração real** não foi observado de ponta a ponta: o access token do Vaultwarden dura horas. O que foi provado
  contra o servidor real é que o pedido de refresh que o app monta é aceito; a lógica de quando renovar e de rotacionar o token
  é coberta por testes unitários, não por um teste de duas horas.
- Só o 2FA por **app autenticador** é suportado; e-mail e `twoFactorRemember` estão no backlog (D22).
- Contas V2 (EncString tipo 7) são recusadas com mensagem; não há fixture de um servidor V2 real.
- Testado apenas contra o Vaultwarden 1.37.5 de dev. Confirmar a versão do servidor de produção (issue 6) antes de usar.
- Itens de organização e tipos desconhecidos (chave SSH) aparecem como indisponíveis e ficam somente leitura.

## Reestimativa do restante

Entregue: Fase 0, Fase 1, Fase 2 e as issues 22 a 26. Falta a issue 27 (Psalm e revisão de segurança) e, depois dela,
o uso real em produção (implantação no Magi, issue 16, já documentada em `docs/IMPLANTACAO.md`). Fases 4 e 5
(organizações e anexos) continuam no backlog.
