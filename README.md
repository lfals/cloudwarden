<img src="assets/icon.svg" width="64" height="64" alt="">

# Cofre

App Nextcloud que abre um cofre Vaultwarden, com criptografia no navegador (conhecimento zero no servidor).
Compatível com o protocolo Bitwarden/Vaultwarden. **Não é afiliado à Bitwarden Inc.** e não usa sua marca.

> Projeto pessoal e de aprendizado, **sem auditoria externa**. Veja `docs/revisao-e-issues.md` para decisões e `docs/issues/` para o roadmap.

## O que faz hoje
Login (PBKDF2 e Argon2id, 2FA por app autenticador), sincronização, lista com busca e filtros, detalhe com copiar, código TOTP dos itens, bloqueio automático. Criação e edição: ver `docs/issues/`.

## Desenvolvimento
```bash
npm install && npm test          # Vitest
composer install && vendor/bin/phpunit
docker compose -f dev/compose.yaml up -d   # Nextcloud (8180) + Vaultwarden (8222)
node scripts/dev-register.mjs                # cria conta de teste (veja o cabeçalho do script)
```
Implantação: `docs/IMPLANTACAO.md`. Notas da API: `docs/api-notes.md`. Decisões e roadmap: `docs/revisao-e-issues.md`.

Licença: AGPL-3.0-or-later. Commits com DCO (`git commit -s`).
