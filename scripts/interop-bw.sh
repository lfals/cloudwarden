#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Luis Amorim
# SPDX-License-Identifier: AGPL-3.0-or-later
# Issue 22: interoperabilidade de ESCRITA entre o app e o cliente oficial `bw` CLI.
# O app cria; o `bw` edita; o app confere e edita; o `bw` confere. Nada de campo se perde.
# O `bw` roda num container Node descartável (nada é instalado no host).
# Uso: CLOUDWARDEN_EMAIL=a@b.c CLOUDWARDEN_PASSWORD='senha' scripts/interop-bw.sh
set -euo pipefail

cd "$(dirname "$0")/.."
: "${CLOUDWARDEN_EMAIL:?defina CLOUDWARDEN_EMAIL}"
: "${CLOUDWARDEN_PASSWORD:?defina CLOUDWARDEN_PASSWORD}"
# O bw (build de produção) exige HTTPS. O container compartilha a rede do Vaultwarden e sobe um proxy TLS
# descartável com certificado autoassinado (scripts/tls-proxy.mjs), em que o próprio bw confia.
VW_CONTAINER="${VW_CONTAINER:-dev-vw-dev-1}"
BW_VERSION="${BW_VERSION:-latest}"
STATE="$(mktemp)"
export CLOUDWARDEN_INTEGRATION=1 CLOUDWARDEN_EMAIL CLOUDWARDEN_PASSWORD CLOUDWARDEN_STATE_FILE="$STATE"
trap 'CLOUDWARDEN_PHASE=cleanup npx vitest run tests/integration/interop-bw.spec.ts >/dev/null 2>&1 || true; rm -f "$STATE"' EXIT

phase() { CLOUDWARDEN_PHASE="$1" npx vitest run tests/integration/interop-bw.spec.ts >/dev/null; }

# Roda um trecho de shell dentro do container do bw. $1 = script; ele recebe o id do item em $ID.
bw_run() {
	docker run --rm --network "container:$VW_CONTAINER" -e ID="$(cat "$STATE")" -e BW_EMAIL="$CLOUDWARDEN_EMAIL" -e BW_PASSWORD="$CLOUDWARDEN_PASSWORD" \
		-v "$PWD/scripts":/scripts:ro -e NODE_NO_WARNINGS=1 node:24 bash -c "
set -euo pipefail
npm i -g @bitwarden/cli@${BW_VERSION} >/dev/null 2>&1
apt-get update >/dev/null 2>&1 && apt-get install -y jq >/dev/null 2>&1
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost -addext subjectAltName=DNS:localhost -keyout /tmp/k.pem -out /tmp/c.pem >/dev/null 2>&1
node /scripts/tls-proxy.mjs /tmp/k.pem /tmp/c.pem &
sleep 1
export NODE_EXTRA_CA_CERTS=/tmp/c.pem
bw config server https://localhost:8443 >/dev/null
export BW_SESSION=\$(bw login \"\$BW_EMAIL\" --passwordenv BW_PASSWORD --raw)
bw sync >/dev/null
$1"
}

echo "1/4 o app cria o item (reprompt, match de URI, campo oculto, favorito, anexo)"
phase create

echo "2/4 o bw CLI lê o item criado pelo app e o edita (nota, senha, campo novo)"
bw_run '
item=$(bw get item "$ID")
test "$(jq -r .name <<<"$item")" = "interop-bw"
test "$(jq -r .reprompt <<<"$item")" = "1"
test "$(jq -r ".login.uris[0].match" <<<"$item")" = "3"
test "$(jq -r .login.password <<<"$item")" = "senha-do-app"
test "$(jq -r ".fields | length" <<<"$item")" = "2"
# O anexo enviado pelo app abre no cliente oficial (a chave do anexo vem cifrada com a chave do item).
test "$(jq -r ".attachments | map(.fileName) | join(\",\")" <<<"$item")" = "app-anexo.txt"
bw get attachment app-anexo.txt --itemid "$ID" --output /tmp/app-anexo.txt >/dev/null
test "$(cat /tmp/app-anexo.txt)" = "anexo criado pelo app"
printf "anexo criado pelo bw" >/tmp/bw-anexo.txt
bw create attachment --file /tmp/bw-anexo.txt --itemid "$ID" >/dev/null
item=$(bw get item "$ID")
jq ".notes=\"editada pelo bw\" | .login.password=\"senha-do-bw\" | .fields += [{\"name\":\"campo-do-bw\",\"value\":\"bw\",\"type\":0}]" <<<"$item" | bw encode | bw edit item "$ID" >/dev/null
echo "    bw leu e editou o item"'

echo "3/4 o app confere as edições do bw, o que ele não edita, e edita por cima"
phase after-bw

echo "4/4 o bw CLI confere a edição do app e que nada foi perdido"
bw_run '
bw sync >/dev/null
item=$(bw get item "$ID")
test "$(jq -r .name <<<"$item")" = "interop-bw (app)"
test "$(jq -r .notes <<<"$item")" = "editada pelo app"
test "$(jq -r .login.password <<<"$item")" = "senha-do-bw"
test "$(jq -r .reprompt <<<"$item")" = "1"
test "$(jq -r ".login.uris[0].match" <<<"$item")" = "3"
test "$(jq -r ".login.uris | length" <<<"$item")" = "2"
test "$(jq -r ".fields | map(.name) | join(\",\")" <<<"$item")" = "texto,segredo,campo-do-bw"
test "$(jq -r .favorite <<<"$item")" = "true"
# Editar o item pelo app não derruba os anexos.
test "$(jq -r ".attachments | map(.fileName) | sort | join(\",\")" <<<"$item")" = "app-anexo.txt,bw-anexo.txt"
bw get attachment bw-anexo.txt --itemid "$ID" --output /tmp/again.txt >/dev/null
test "$(cat /tmp/again.txt)" = "anexo criado pelo bw"
echo "    bw confirmou todos os campos"'

echo "OK: edições alternadas entre o app e o bw CLI sem perda de campos."
