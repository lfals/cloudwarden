#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Luis Amorim
# SPDX-License-Identifier: AGPL-3.0-or-later
# Imprime a assinatura (base64) de build/cloudwarden-<versão>.tar.gz para o formulário de release da App Store.
# A chave privada fica fora do repositório (padrão: ~/.nextcloud/certificates/cloudwarden.key).
set -euo pipefail
cd "$(dirname "$0")/.."

key="${CLOUDWARDEN_KEY:-$HOME/.nextcloud/certificates/cloudwarden.key}"
version=$(grep -oE '<version>[^<]+' appinfo/info.xml | sed 's/<version>//')
archive="build/cloudwarden-${version}.tar.gz"

[ -f "$key" ] || { echo "Chave não encontrada: $key" >&2; exit 1; }
[ -f "$archive" ] || { echo "Pacote não encontrado: $archive (rode scripts/package.sh)" >&2; exit 1; }
tar -tzf "$archive" cloudwarden/appinfo/signature.json >/dev/null 2>&1 ||
	{ echo "O pacote não está assinado (falta appinfo/signature.json); rode scripts/package.sh com o certificado." >&2; exit 1; }
openssl dgst -sha512 -sign "$key" "$archive" | openssl base64 -A
echo
