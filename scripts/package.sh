#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Luis Amorim
# SPDX-License-Identifier: AGPL-3.0-or-later
# Gera build/cloudwarden-<versão>.tar.gz pronto para instalar em custom_apps/ (sem fontes de dev, testes nem test-vectors)
# e o build/SHA256SUMS. Se a chave e o certificado do app existirem, o pacote sai assinado (appinfo/signature.json), usando
# um Nextcloud descartável em Docker. Caminhos: CLOUDWARDEN_KEY e CLOUDWARDEN_CRT
# (padrão: ~/.nextcloud/certificates/cloudwarden.{key,crt}).
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(grep -oE '<version>[^<]+' appinfo/info.xml | sed 's/<version>//')
npm run build
out="build/cloudwarden"
rm -rf build && mkdir -p "$out"

cp -R appinfo CHANGELOG.md lib templates img js css assets l10n LICENSES README.md REUSE.toml "$out/"
# O worker do Argon2id é emitido em assets/ pelo build e é obrigatório.
ls "$out"/assets/argon2.worker-*.js >/dev/null
rm -rf "$out"/assets/*.map "$out"/js/*.map "$out"/assets/icon.svg

# A assinatura vem por último: signature.json guarda o hash de cada arquivo, então nada pode mudar depois.
key="${CLOUDWARDEN_KEY:-$HOME/.nextcloud/certificates/cloudwarden.key}"
crt="${CLOUDWARDEN_CRT:-$HOME/.nextcloud/certificates/cloudwarden.crt}"
if [ -f "$key" ] && [ -f "$crt" ]; then
	# Sem rede: o container recebe a chave privada. --rm apaga o container e o volume anônimo.
	docker run --rm --pull missing --network none --entrypoint bash \
		-v "$PWD/$out:/app" -v "$key:/cert/app.key:ro" -v "$crt:/cert/app.crt:ro" \
		nextcloud:35-apache -c '
			set -e
			cp -r /usr/src/nextcloud /tmp/nc && cd /tmp/nc
			php occ maintenance:install --database sqlite --admin-user admin --admin-pass "$(head -c 24 /dev/urandom | base64)"
			php occ integrity:sign-app --privateKey=/cert/app.key --certificate=/cert/app.crt --path=/app
		'
	test -s "$out/appinfo/signature.json"
elif [ -n "${CLOUDWARDEN_KEY:-}${CLOUDWARDEN_CRT:-}" ]; then
	echo "Chave ou certificado não encontrado: $key, $crt" >&2
	exit 1
else
	echo "AVISO: sem chave e certificado; o pacote NÃO será assinado e não serve para a App Store." >&2
fi

# No macOS o tar grava metadados (._*) e xattrs no pacote; eles viram lixo dentro do Nextcloud.
COPYFILE_DISABLE=1 tar --no-xattrs --no-mac-metadata -C build -czf "build/cloudwarden-${version}.tar.gz" cloudwarden 2>/dev/null \
	|| COPYFILE_DISABLE=1 tar -C build -czf "build/cloudwarden-${version}.tar.gz" cloudwarden
echo "build/cloudwarden-${version}.tar.gz"
# O pacote não pode conter arquivos de metadados do macOS.
if tar -tzf "build/cloudwarden-${version}.tar.gz" | grep -E '(^|/)\._'; then exit 1; fi
tar -tzf "build/cloudwarden-${version}.tar.gz" | grep -vE 'test-vectors|tests/|dev/|node_modules|\.map$' >/dev/null
(cd build && shasum -a 256 "cloudwarden-${version}.tar.gz" >SHA256SUMS)
