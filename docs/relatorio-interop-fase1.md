<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
# Relatório de interoperabilidade (marco da Fase 1, issue 15)

Data: 2026-11-28. Servidor: **Vaultwarden 1.37.5** (web vault 2026.10.1), em Docker (`dev/compose.yaml`).
Cliente: o app Cloudwarden rodando num Nextcloud real (imagem `nextcloud:apache`), em Chrome pelo Playwright.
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
CLOUDWARDEN_E2E_CHANNEL=chrome npm run e2e                # 18 testes
for conta in teste@exemplo.com e2e-pbkdf2@exemplo.com e2e-argon@exemplo.com; do
  CLOUDWARDEN_INTEGRATION=1 CLOUDWARDEN_EMAIL=$conta CLOUDWARDEN_PASSWORD=... npx vitest run tests/integration/vaultwarden.spec.ts
done
```

## Limites e ressalvas

- O **refresh** foi observado de ponta a ponta contra o servidor real, mas com o tempo de vida do token reduzido a 120 s na resposta do
  login: o Vaultwarden não deixa configurar os 2 h. Um token real de 2 h não foi esperado até vencer; a única coisa simulada é o `expires_in`.
- 2FA suportado: **app autenticador** e **e-mail** (com "lembrar este dispositivo"), ambos exercitados contra o Vaultwarden real (E2E, SMTP de teste).
  Duo, Yubikey e WebAuthn não são suportados.
- **Anexos**: até 25 MB, carregados inteiros em memória; itens de organização só permitem baixar.
- **Contas V2 (EncString tipo 7, COSE/XChaCha20) continuam recusadas com mensagem clara, e isso é deliberado.** Para implementar e *provar* a decifragem
  seria preciso uma conta V2 de verdade, e o Vaultwarden 1.37.5 de dev não consegue produzir uma: ele só repassa aos clientes as feature flags de uma lista fixa
  (a tentativa de ligar `force-upgrade-v2-encryption` por `EXPERIMENTAL_CLIENT_FEATURE_FLAGS` foi descartada, `featureStates` não a listou) e não há
  flag de registro V2 para contas pessoais. Escrever criptografia de um gerenciador de senhas sem um vetor real para conferir seria pior do que recusar: o
  app mostra "criptografia V2 não é suportada" e não toca nos dados. Quando houver uma conta V2 (servidor oficial ou Vaultwarden mais novo), o caminho é
  CBOR + COSE_Encrypt0 + XChaCha20-Poly1305 em `src/crypto/encString.ts`, conferido contra essa conta.
- Testado apenas contra o Vaultwarden 1.37.5 de dev. Confirmar a versão do servidor de produção (issue 6) antes de usar.
- **Itens de organização** são lidos e decifrados (chave da organização por RSA-OAEP, itens e coleções), mas ficam **somente leitura**: editar,
  mover para a lixeira ou favoritar um item de organização é recusado, porque regravá-lo com a chave do usuário o corromperia. Organizações com convite
  pendente ou desativadas, e tipos de item ainda não suportados (6 em diante: conta bancária, carteira de motorista, passaporte), aparecem como indisponíveis.
- **Chaves SSH (tipo 5)** são lidas e decifradas (chave privada, pública e impressão digital) e ficam **somente leitura**: editar, favoritar, mover para a lixeira
  ou anexar é recusado, porque regravar a chave sem conferi-la contra um cliente oficial poderia corrompê-la. Provado contra o Vaultwarden real e no navegador. A organização de teste foi criada pelo script
  `scripts/dev-seed-org.mjs` (mesmo formato dos clientes oficiais), não pelo web vault.

## Reestimativa do restante

Entregue: Fases 0 a 3, interop de escrita com o `bw`, backup e restauração, E2E, Psalm e revisão de segurança, e agora também 2FA por e-mail com
dispositivo lembrado, itens e coleções de organização (somente leitura) e anexos. Falta o uso real em produção (implantação no Magi, issue 16, já
documentada em `docs/IMPLANTACAO.md`). Seguem fora: edição de itens de organização, contas V2 (COSE) e 2FA por Duo, Yubikey e WebAuthn.
