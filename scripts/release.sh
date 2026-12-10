#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Luis Amorim
# SPDX-License-Identifier: AGPL-3.0-or-later
# Prepara uma release: fecha a seção do CHANGELOG (as notas de "[Unreleased]" ou, se vazia, os commits convencionais desde a última tag),
# atualiza a versão (info.xml, package.json, package-lock.json), cria o commit "chore(release)" e a tag vX.Y.Z,
# e gera o pacote (assinado, se houver certificado). Não faz push; os passos finais são impressos no fim.
#
# Uso: scripts/release.sh <X.Y.Z> [--dry-run]
#   --dry-run   só imprime a seção do CHANGELOG que seria gerada; não altera nada.
set -euo pipefail
cd "$(dirname "$0")/.."

version="${1:-}"
dry_run=false
[ "${2:-}" = "--dry-run" ] && dry_run=true
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Uso: $0 <X.Y.Z> [--dry-run]" >&2; exit 1; }

last_tag=$(git describe --tags --abbrev=0 --match 'v[0-9]*' 2>/dev/null || true)
range="${last_tag:+$last_tag..}HEAD"

if ! $dry_run; then
	[ -z "$(git status --porcelain)" ] || { echo "A árvore de trabalho precisa estar limpa." >&2; exit 1; }
	[ "$(git rev-parse --abbrev-ref HEAD)" = "main" ] || { echo "Rode a release a partir da branch main." >&2; exit 1; }
	! git rev-parse -q --verify "refs/tags/v${version}" >/dev/null || { echo "A tag v${version} já existe." >&2; exit 1; }
fi

# Agrupa os assuntos dos commits por tipo (feat → Added, fix → Fixed, refactor/perf → Changed).
# docs, chore, test, ci e merges ficam de fora. O escopo vira prefixo em negrito.
section() {
	local heading="$1" types="$2" lines
	lines=$(git log "$range" --no-merges --format=%s | awk -v types="$types" '
		match($0, /^[a-z]+(\([^)]*\))?!?: /) {
			head = substr($0, 1, RLENGTH - 2); msg = substr($0, RLENGTH + 1)
			type = head; sub(/[(!].*/, "", type)
			if (index("|" types "|", "|" type "|") == 0) next
			scope = ""
			if (match(head, /\([^)]*\)/)) scope = substr(head, RSTART + 1, RLENGTH - 2)
			msg = toupper(substr(msg, 1, 1)) substr(msg, 2)
			print "- " (scope != "" ? "**" scope ":** " : "") msg
		}')
	[ -z "$lines" ] || printf '### %s\n\n%s' "$heading" "$lines"
}

# Notas escritas à mão em "## [Unreleased]" têm prioridade; sem elas, a seção é gerada a partir dos commits.
body=$(awk '/^## \[Unreleased\]/ { f = 1; next } /^## / { f = 0 } f' CHANGELOG.md | sed '/./,$!d')
if [ -z "$body" ]; then
	for spec in "Added:feat" "Fixed:fix" "Changed:refactor|perf"; do
		part=$(section "${spec%%:*}" "${spec#*:}")
		[ -z "$part" ] || body+="${part}"$'\n\n'
	done
fi
[ -n "$body" ] || { echo "Nenhum commit de feat/fix/refactor/perf desde ${last_tag:-o início}." >&2; exit 1; }
entry=$(printf '## %s - %s\n\n%s' "$version" "$(date +%Y-%m-%d)" "$body")

if $dry_run; then
	printf '%s\n' "$entry"
	exit 0
fi

# Insere a nova seção logo abaixo de "## [Unreleased]", que fica vazia.
entry_file=$(mktemp)
printf '%s\n' "$entry" >"$entry_file"
awk -v f="$entry_file" '
	/^## \[Unreleased\]/ && !done { print; print ""; while ((getline l < f) > 0) print l; print ""; done = 1; skip = 1; next }
	/^## / { skip = 0 }
	!skip { print }
' CHANGELOG.md >CHANGELOG.md.new && mv CHANGELOG.md.new CHANGELOG.md
rm -f "$entry_file"

sed -i.bak -E "s#<version>[^<]+</version>#<version>${version}</version>#" appinfo/info.xml && rm appinfo/info.xml.bak
npm version "$version" --no-git-tag-version --allow-same-version >/dev/null

git add CHANGELOG.md appinfo/info.xml package.json package-lock.json
git commit -s -q -m "chore(release): v${version}"
git tag -a "v${version}" -m "v${version}"

bash scripts/package.sh

cat <<EOF

Release v${version} preparada localmente. Revise com: git show v${version}
Próximos passos:
  1. git push origin main v${version}
  2. Publique build/cloudwarden-${version}.tar.gz e build/SHA256SUMS numa release do GitHub (URL pública).
  3. bash scripts/sign-release.sh        # assinatura para o formulário de release da App Store
  4. https://apps.nextcloud.com/developer/apps/releases/new
EOF
