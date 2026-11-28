#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Luis Amorim
# SPDX-License-Identifier: AGPL-3.0-or-later
# Issue 17 (D15): backup do Vaultwarden de dev e RESTAURAÇÃO comprovada.
#   1. grava o conteúdo decifrado do cofre (snapshot);
#   2. faz um backup frio do volume de dados (para o container por alguns segundos);
#   3. restaura numa instância NOVA (outro container, outro volume, porta 8223);
#   4. loga na instância restaurada e compara o snapshot decifrado.
# Tudo em Docker; container e volume temporários são removidos ao final.
# Uso: CLOUDWARDEN_EMAIL=a@b.c CLOUDWARDEN_PASSWORD='senha' scripts/backup-restore-test.sh
set -euo pipefail

cd "$(dirname "$0")/.."
: "${CLOUDWARDEN_EMAIL:?defina CLOUDWARDEN_EMAIL}"
: "${CLOUDWARDEN_PASSWORD:?defina CLOUDWARDEN_PASSWORD}"
SRC_CONTAINER="${SRC_CONTAINER:-dev-vw-dev-1}"
SRC_VOLUME="${SRC_VOLUME:-dev_vw-data}"
SRC_URL="${SRC_URL:-http://localhost:8222}"
IMAGE="$(docker inspect -f '{{.Config.Image}}' "$SRC_CONTAINER")"
RESTORE_PORT="${RESTORE_PORT:-8223}"
RESTORE_URL="http://localhost:${RESTORE_PORT}"
RESTORE_NAME="cloudwarden-restore-test"
RESTORE_VOLUME="cloudwarden-restore-test-data"
WORK="$(mktemp -d)"
export CLOUDWARDEN_INTEGRATION=1 CLOUDWARDEN_EMAIL CLOUDWARDEN_PASSWORD CLOUDWARDEN_SNAPSHOT_FILE="$WORK/snapshot.json"

cleanup() {
	docker rm -f "$RESTORE_NAME" >/dev/null 2>&1 || true
	docker volume rm "$RESTORE_VOLUME" >/dev/null 2>&1 || true
	docker start "$SRC_CONTAINER" >/dev/null 2>&1 || true
	rm -rf "$WORK"
}
trap cleanup EXIT

wait_alive() { # url
	for _ in $(seq 1 60); do curl -fsS "$1/alive" >/dev/null 2>&1 && return 0; sleep 1; done
	echo "timeout esperando $1" >&2; return 1
}

echo "1/4 snapshot do cofre de origem ($SRC_URL)"
CLOUDWARDEN_BASE="$SRC_URL" CLOUDWARDEN_SNAPSHOT=write npx vitest run tests/integration/snapshot.spec.ts >/dev/null
echo "    $(grep -c '"id"' "$CLOUDWARDEN_SNAPSHOT_FILE") registros gravados"

echo "2/4 backup frio do volume $SRC_VOLUME"
docker stop "$SRC_CONTAINER" >/dev/null
docker run --rm --entrypoint tar -v "$SRC_VOLUME":/data:ro -v "$WORK":/backup "$IMAGE" czf /backup/vaultwarden-data.tgz -C /data .
docker start "$SRC_CONTAINER" >/dev/null
wait_alive "$SRC_URL"
echo "    $(du -h "$WORK/vaultwarden-data.tgz" | cut -f1) em vaultwarden-data.tgz"

echo "3/4 restauração numa instância nova ($RESTORE_URL)"
docker volume create "$RESTORE_VOLUME" >/dev/null
docker run --rm --entrypoint tar -v "$RESTORE_VOLUME":/data -v "$WORK":/backup:ro "$IMAGE" xzf /backup/vaultwarden-data.tgz -C /data
docker run -d --name "$RESTORE_NAME" -p "${RESTORE_PORT}:80" -e DOMAIN="$RESTORE_URL" -e SIGNUPS_ALLOWED=false -v "$RESTORE_VOLUME":/data "$IMAGE" >/dev/null
wait_alive "$RESTORE_URL"

echo "4/4 login na instância restaurada e comparação do conteúdo decifrado"
CLOUDWARDEN_BASE="$RESTORE_URL" CLOUDWARDEN_SNAPSHOT=compare npx vitest run tests/integration/snapshot.spec.ts
echo "OK: restauração comprovada (itens, pastas e valores decifrados idênticos)."
