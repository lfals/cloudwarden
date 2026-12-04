#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Luis Amorim
# SPDX-License-Identifier: AGPL-3.0-or-later
# Prepara o ambiente de dev para o E2E (issue 26): cinco contas no Vaultwarden (PBKDF2, Argon2id,
# PBKDF2 com 2FA por app, com 2FA por e-mail e com uma organização), cada uma com os itens do seed, e o idioma do admin do Nextcloud em pt_BR.
# Idempotente: o segredo do 2FA fica em tests/e2e/.state.json (ignorado pelo git).
# Uso: scripts/e2e-setup.sh   (com o ambiente de dev no ar: docker compose -f dev/compose.yaml up -d)
set -euo pipefail
cd "$(dirname "$0")/.."

VW="${CLOUDWARDEN_VW_URL:-http://localhost:8222}"
NC_CONTAINER="${NC_CONTAINER:-dev-nextcloud-1}"
STATE="tests/e2e/.state.json"
PW='E2e-Senha-Teste-1'
mkdir -p tests/e2e

account() { # email kdf(pbkdf2|argon2)
	CLOUDWARDEN_EMAIL="$1" CLOUDWARDEN_PASSWORD="$PW" CLOUDWARDEN_KDF="$2" node scripts/dev-register.mjs "$VW" || true
	CLOUDWARDEN_EMAIL="$1" CLOUDWARDEN_PASSWORD="$PW" node scripts/dev-seed.mjs "$VW"
}
account e2e-pbkdf2@exemplo.com pbkdf2
account e2e-argon@exemplo.com argon2

if [ ! -f "$STATE" ]; then
	account e2e-2fa@exemplo.com pbkdf2
	out="$(CLOUDWARDEN_EMAIL=e2e-2fa@exemplo.com CLOUDWARDEN_PASSWORD="$PW" node scripts/dev-enable-2fa.mjs "$VW")"
	echo "$out"
	secret="$(sed -n 's/.*Segredo TOTP (dev): //p' <<<"$out")"
	[ -n "$secret" ] || { echo "não consegui ler o segredo do 2FA" >&2; exit 1; }
	printf '{ "password": "%s", "totpSecret": "%s" }\n' "$PW" "$secret" >"$STATE"
else
	echo "2FA já configurado ($STATE)"
fi

# Organização com coleção e itens (somente leitura no app): conta própria, para as outras manterem 6 itens.
account e2e-org@exemplo.com pbkdf2
CLOUDWARDEN_EMAIL=e2e-org@exemplo.com CLOUDWARDEN_PASSWORD="$PW" node scripts/dev-seed-org.mjs "$VW"
# Anexo no item da organização (os testes baixam e conferem o conteúdo).
mkdir -p tests/e2e/.fixtures
printf 'plano da equipe: rotacionar as chaves\n' >tests/e2e/.fixtures/plano-da-equipe.txt
CLOUDWARDEN_EMAIL=e2e-org@exemplo.com CLOUDWARDEN_PASSWORD="$PW" node scripts/dev-attachment.mjs "Servidor de produção (org)" tests/e2e/.fixtures/plano-da-equipe.txt "$VW" >/dev/null

# Chave SSH (tipo 5): conta própria, para as outras manterem 6 itens.
account e2e-ssh@exemplo.com pbkdf2
CLOUDWARDEN_EMAIL=e2e-ssh@exemplo.com CLOUDWARDEN_PASSWORD="$PW" node scripts/dev-seed-ssh.mjs "$VW" >/dev/null

# 2FA por e-mail: o Vaultwarden precisa do SMTP de teste (Mailpit, no dev/compose.yaml).
MAILPIT="${CLOUDWARDEN_MAILPIT_URL:-http://localhost:8025}"
if [ ! -f tests/e2e/.email-2fa-enabled ]; then
	account e2e-email@exemplo.com pbkdf2
	CLOUDWARDEN_EMAIL=e2e-email@exemplo.com CLOUDWARDEN_PASSWORD="$PW" node scripts/dev-enable-2fa-email.mjs "$VW" "$MAILPIT"
	touch tests/e2e/.email-2fa-enabled
else
	echo "2FA por e-mail já configurado"
fi

# Numa instalação nova o assistente de primeiro acesso cobre a tela e intercepta os cliques do E2E.
docker exec -u www-data "$NC_CONTAINER" php occ app:disable firstrunwizard || true
# O proxy do app limita 60 POSTs por minuto por usuário (UserRateLimit). A suíte E2E faz logins demais e o estouraria;
# só no Nextcloud de teste a proteção de rate limit fica desligada (produção não é tocada).
docker exec -u www-data "$NC_CONTAINER" php occ config:system:set ratelimit.protection.enabled --value=false --type=boolean
docker exec -u www-data "$NC_CONTAINER" php occ user:setting admin core lang pt_BR
# O admin de teste tem e-mail no Nextcloud: o login do app o pré-preenche (tests/e2e/login-email.spec.ts).
docker exec -u www-data "$NC_CONTAINER" php occ user:setting admin settings email admin@exemplo.com
echo "E2E pronto."
