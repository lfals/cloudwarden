<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
# Implantação no Magi (issues 6 e 16), registro de 2026-11-28

Registro do que foi feito, do que se encontrou e de como desfazer. Para o procedimento genérico, veja `IMPLANTACAO.md`.

## Ambiente encontrado

| Item | Valor |
|---|---|
| Nextcloud | 35.0.3, imagem `nextcloud:35-apache`, PHP 8.5.13, Docker Compose em `~/apps/nextcloud`, PostgreSQL 17 e Redis |
| Acesso | `tailscale serve`: `https://cloud.tailcfeeb7.ts.net` (só a tailnet) |
| Vaultwarden | **1.37.4** (web vault 2026.7.0), imagem `vaultwarden/server:latest` (sem versão fixa), Compose em `~/apps/vw`, dados em `~/apps/vw/vw-data` (SQLite) |
| Acesso | `https://vw.tailcfeeb7.ts.net` (só a tailnet); `SIGNUPS_ALLOWED=true`, sem SMTP, sem `IP_HEADER` |
| Rede | o container do Nextcloud resolve o `vw.tailcfeeb7.ts.net` (IPv6 da tailnet) e o certificado é válido; `prelogin` responde 200 |
| PHP | `memory_limit` 512M, `post_max_size` e `upload_max_filesize` 16G (suficiente para os anexos) |
| Já existente | `allow_local_remote_servers=true` no Nextcloud (global, não é do Cofre); app `integration_immich` em `custom_apps` |

A versão do Vaultwarden de produção (1.37.4) é uma abaixo da usada nos testes (1.37.5).

## Backup antes de instalar (sem parar o Vaultwarden)

1. Backup online do SQLite pela API de backup, a partir de um container descartável com `sqlite3`, com o volume montado **somente leitura**:
   `sqlite3 "file:/data/db.sqlite3?mode=ro" ".backup /backup/db.sqlite3"`.
2. Cópia de `rsa_key.pem` e de `attachments/`. Destino com modo 700: `~/backups/vaultwarden/<data-hora>`.
3. `PRAGMA integrity_check` na cópia (`ok`) e contagem de linhas (1 usuário, 331 itens).
4. **Teste de restauração**: instância temporária do Vaultwarden a partir da cópia, só em `127.0.0.1`, volume próprio. Subiu (`/alive` 200) com os mesmos 331 itens e foi removida.

O backup fica no mesmo disco do servidor; copie-o também para fora do Magi.

## Instalação do Cofre

```sh
bash scripts/package.sh                                   # no Mac; confira o sha256
scp build/cofre-0.0.1.tar.gz magi:/tmp/
# no Magi:
docker cp /tmp/cofre-0.0.1.tar.gz nextcloud-app:/tmp/cofre.tgz
docker exec -u www-data nextcloud-app tar -xzf /tmp/cofre.tgz -C /var/www/html/custom_apps/
docker exec nextcloud-app rm /tmp/cofre.tgz               # o arquivo foi copiado como root
docker exec -u www-data nextcloud-app php occ app:enable cofre
docker exec -u www-data nextcloud-app php occ config:app:set cofre server_url --value=https://vw.tailcfeeb7.ts.net
```

Conferido: o hash do pacote é o mesmo nos dois lados; `occ app:list` mostra `cofre 0.0.1`; `custom_apps/cofre` pertence a `www-data`; os arquivos
JS e de tradução são servidos pela tailnet; o log do Nextcloud não tem nada do Cofre; a página do app responde 401 sem login, igual ao app Arquivos.
O primeiro pacote trazia arquivos `._*` de metadados do macOS (apagados no servidor); o `package.sh` agora os evita e falha se aparecerem.

## Como desfazer

- Desabilitar: `docker exec -u www-data nextcloud-app php occ app:disable cofre`.
- Remover: `docker exec nextcloud-app rm -rf /var/www/html/custom_apps/cofre` e `occ config:app:delete cofre server_url`.
- O Cofre não altera o Vaultwarden por si só: só grava quando você cria, edita, move para a lixeira, anexa ou exclui um item. Se algo der errado
  em uma escrita, restaure o backup (pare o Vaultwarden, restaure `db.sqlite3`, `rsa_key.pem` e `attachments/` em `~/apps/vw/vw-data` e suba de novo).

## Pendências e recomendações

1. Primeiro login real (feito por você, com a senha mestra). Comece só **lendo**: confira a contagem de itens (331), abra alguns itens, copie uma senha e
   um código TOTP. Só depois teste uma escrita com um item de teste.
2. Fixar a versão do Vaultwarden (`vaultwarden/server:1.37.4`, ou a 1.37.5 depois de testar) no lugar de `latest`.
3. Avaliar `SIGNUPS_ALLOWED=false` depois de criar as contas necessárias.
4. Configurar `IP_HEADER` no Vaultwarden e conferir `trusted_proxies` no Nextcloud (já inclui `100.64.0.0/10` e a faixa da tailnet) para que o limite de
   tentativas de login seja por usuário e não do servidor inteiro.
5. SMTP no Vaultwarden, se quiser 2FA por e-mail.
6. Copiar `~/backups/vaultwarden/` para fora do Magi e repetir o backup antes de usos intensivos de escrita.

## Renomeação para Cloudwarden (2026-11-28, mesmo dia)

O app foi renomeado de `cofre` para `cloudwarden` (PR #3). Como o id do app mudou, a instalação do Magi foi trocada:

```sh
# no Mac: pacote a partir da main (conferir o sha256 nos dois lados)
bash scripts/package.sh && scp build/cloudwarden-0.0.1.tar.gz magi:/tmp/
# no Magi:
docker exec -u www-data nextcloud-app php occ app:disable cofre
docker cp /tmp/cloudwarden-0.0.1.tar.gz nextcloud-app:/tmp/cw.tgz
docker exec -u www-data nextcloud-app tar -xzf /tmp/cw.tgz -C /var/www/html/custom_apps/
docker exec nextcloud-app rm /tmp/cw.tgz
docker exec -u www-data nextcloud-app php occ app:enable cloudwarden
docker exec -u www-data nextcloud-app php occ config:app:set cloudwarden server_url --value=https://vw.tailcfeeb7.ts.net
docker exec nextcloud-app rm -rf /var/www/html/custom_apps/cofre
docker exec -u www-data nextcloud-app php occ config:app:delete cofre server_url
```

Conferido: hash igual nos dois lados, `occ app:list` só com `cloudwarden 0.0.1`, `custom_apps` só com `cloudwarden` e `integration_immich`, nada no log do
Nextcloud, os arquivos do app servidos pela tailnet e a página em `https://cloud.tailcfeeb7.ts.net/index.php/apps/cloudwarden/` com 401 sem login (igual ao
app Arquivos). O Vaultwarden não foi tocado, e o backup de `~/backups/vaultwarden/` continua válido.

Para desfazer: `occ app:disable cloudwarden`, remover `custom_apps/cloudwarden` e `occ config:app:delete cloudwarden server_url`.

## Atualização para 0.0.2 (2026-11-28): chaves SSH (tipo 5)

Os 2 itens de chave SSH do cofre (de 331) apareciam como "Tipo de item 5 não suportado". A correção (#5) foi instalada junto com a subida da versão para 0.0.2
(#6): o Nextcloud usa a versão do app para invalidar o cache do navegador, então sem a subida quem já tinha aberto o app continuaria recebendo o JavaScript antigo.

```sh
# no Mac: pacote a partir da main (conferir o sha256 nos dois lados)
bash scripts/package.sh && scp build/cloudwarden-0.0.2.tar.gz magi:/tmp/
# no Magi (a URL do Vaultwarden fica na configuração do Nextcloud e é preservada):
docker cp /tmp/cloudwarden-0.0.2.tar.gz nextcloud-app:/tmp/cw.tgz
docker exec nextcloud-app rm -rf /var/www/html/custom_apps/cloudwarden       # evita sobrar bundle antigo
docker exec -u www-data nextcloud-app tar -xzf /tmp/cw.tgz -C /var/www/html/custom_apps/
docker exec nextcloud-app rm /tmp/cw.tgz
docker exec -u www-data nextcloud-app php occ upgrade                         # "Updated <cloudwarden> to 0.0.2"
```

Conferido: hash igual nos dois lados, `occ app:list` com `cloudwarden 0.0.2`, `server_url` preservada, arquivos e traduções novos servidos pela tailnet, sem erros do
app no log, Nextcloud fora do modo de manutenção e o Vaultwarden intocado. As chaves SSH ficam **somente leitura** (ver, copiar e mostrar a chave privada).

