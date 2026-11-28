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
| **2FA por e-mail** e **lembrar dispositivo** | E2E com Mailpit: o app pede o envio, código errado recusado, reenvio funciona, e com "lembrar" o desbloqueio seguinte não pede código nem envia e-mail | passou |
| **Refresh token** | E2E: o `expires_in` do login é reduzido a 120 s (interceptação no navegador), o relógio avança 90 s, e uma escrita faz o app pedir o refresh ao Vaultwarden **real**, receber 200 com novo `access_token` e concluir a operação; integração: o servidor aceita o pedido de refresh e o token novo funciona no `/api/sync` | passou |
| **TOTP** dos itens | E2E compara o código exibido com o gerado pela biblioteca `otpauth` para o mesmo segredo | passou |
| **Auto-lock** | E2E com relógio simulado: 15 min de inatividade voltam à tela de desbloqueio; testes unitários cobrem aba oculta, prazo absoluto e atividade | passou |
| Senha mestra errada | E2E: mensagem "E-mail ou senha mestra incorretos." e cofre continua bloqueado | passou |
| **Itens de organização** (leitura) | integração real (`organization.spec.ts`) e E2E: chave da organização (RSA-OAEP SHA-1), itens, campos, coleção; lista com a organização, filtro, copiar senha, sem ações de escrita | passou |
| **Anexos** (enviar, listar, baixar, decifrar, remover) | integração real (700 KB binários), `bw` CLI oficial (baixa o anexo do app, o app abre o do `bw`, e a edição não derruba anexos) e E2E pelo proxy do Nextcloud, inclusive em item de organização | passou |
| Acessibilidade | E2E com axe em desbloqueio, lista, detalhe e formulário | 0 violações do app |

Fase 2 (já exercitada junto): criar/editar/lixeira/restaurar/excluir pela interface (E2E) e por API real (integração),
interop de escrita com o `bw` CLI (`scripts/interop-bw.sh`) e restauração de backup (`scripts/backup-restore-test.sh`).

## Como reproduzir

```sh
docker compose -f dev/compose.yaml up -d
npm run e2e:setup                                   # contas e seed
COFRE_E2E_CHANNEL=chrome npm run e2e                # 18 testes
for conta in teste@exemplo.com e2e-pbkdf2@exemplo.com e2e-argon@exemplo.com; do
  COFRE_INTEGRATION=1 COFRE_EMAIL=$conta COFRE_PASSWORD=... npx vitest run tests/integration/vaultwarden.spec.ts
done
```

## Limites e ressalvas

- O **refresh** foi observado de ponta a ponta contra o servidor real, mas com o tempo de vida do token reduzido a 120 s na resposta do
  login: o Vaultwarden não deixa configurar os 2 h. Um token real de 2 h não foi esperado até vencer; a única coisa simulada é o `expires_in`.
- 2FA suportado: **app autenticador** e **e-mail** (com "lembrar este dispositivo"), ambos exercitados contra o Vaultwarden real (E2E, SMTP de teste).
  Duo, Yubikey e WebAuthn não são suportados.
- **Anexos**: até 25 MB, carregados inteiros em memória; itens de organização só permitem baixar.
- Contas V2 (EncString tipo 7) são recusadas com mensagem; não há fixture de um servidor V2 real.
- Testado apenas contra o Vaultwarden 1.37.5 de dev. Confirmar a versão do servidor de produção (issue 6) antes de usar.
- **Itens de organização** são lidos e decifrados (chave da organização por RSA-OAEP, itens e coleções), mas ficam **somente leitura**: editar,
  mover para a lixeira ou favoritar um item de organização é recusado, porque regravá-lo com a chave do usuário o corromperia. Organizações com convite
  pendente ou desativadas, e tipos desconhecidos (chave SSH), aparecem como indisponíveis. A organização de teste foi criada pelo script
  `scripts/dev-seed-org.mjs` (mesmo formato dos clientes oficiais), não pelo web vault.

## Reestimativa do restante

Entregue: Fase 0, Fase 1, Fase 2 e as issues 22 a 26. Falta a issue 27 (Psalm e revisão de segurança) e, depois dela,
o uso real em produção (implantação no Magi, issue 16, já documentada em `docs/IMPLANTACAO.md`). Fases 4 e 5
(organizações e anexos) continuam no backlog.
