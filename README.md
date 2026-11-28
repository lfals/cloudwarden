<img src="assets/icon.svg" width="64" height="64" alt="">

# Cloudwarden

App Nextcloud que abre um cofre Vaultwarden, com criptografia no navegador (conhecimento zero no servidor).
Compatível com o protocolo Bitwarden/Vaultwarden. **Não é afiliado à Bitwarden Inc.** e não usa sua marca.

> Projeto pessoal e de aprendizado, **sem auditoria externa**. Veja `docs/revisao-e-issues.md` para decisões e `docs/issues/` para o roadmap.

## O que faz hoje
Login (PBKDF2 e Argon2id, 2FA por app autenticador ou e-mail, com opção de lembrar o dispositivo), sincronização, lista com busca e filtros, detalhe com copiar, código TOTP dos itens, bloqueio automático, leitura de itens e coleções de organizações e de chaves SSH (somente leitura), anexos (enviar, baixar e remover, sempre cifrados), criar/editar/lixeira/favoritos, pastas, gerador de senha e frase, interface em português e inglês.

## Desenvolvimento
```bash
npm install && npm test          # Vitest
composer install && vendor/bin/phpunit
docker compose -f dev/compose.yaml up -d   # Nextcloud (8180) + Vaultwarden (8222)
node scripts/dev-register.mjs                # cria conta de teste (veja o cabeçalho do script)
```
### Testes
| Comando | O que cobre |
|---|---|
| `npm test` | Vitest: criptografia, sessão, proxy, i18n |
| `npm run lint`, `npm run typecheck`, `npm run l10n:check`, `npm run check:security` | ESLint, tipos (`tsc`), traduções completas, proíbe `v-html`/`console.log` em `src/` |
| `vendor/bin/phpunit` | proxy PHP, política de rotas, configuração do admin |
| `npm run e2e:setup && CLOUDWARDEN_E2E_CHANNEL=chrome npm run e2e` | Playwright no navegador real (login com PBKDF2, Argon2id e 2FA, TOTP, auto-lock, CRUD, axe); usa o Chrome instalado |
| `CLOUDWARDEN_INTEGRATION=1 CLOUDWARDEN_EMAIL=… CLOUDWARDEN_PASSWORD=… npx vitest run tests/integration` | interop de escrita e de organização contra o Vaultwarden real (`node scripts/dev-seed-org.mjs` cria a organização de teste) |
| `scripts/interop-bw.sh` | edições alternadas entre o app e o `bw` CLI oficial |
| `scripts/backup-restore-test.sh` | backup frio e restauração comprovada |

Acessibilidade: `docs/acessibilidade.md`. Tudo roda em containers; nada de servidor no host.

Implantação: `docs/IMPLANTACAO.md`. Notas da API: `docs/api-notes.md`. Decisões e roadmap: `docs/revisao-e-issues.md`.

Licença: AGPL-3.0-or-later. Commits com DCO (`git commit -s`).
