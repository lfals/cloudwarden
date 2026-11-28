---
issue: 3
label: fase-0
depends: [2]
---
# 3. Ambiente de dev em Docker

`dev/compose.yaml` com Nextcloud (HTTPS ou localhost) e Vaultwarden na mesma rede, porta `localhost` para o web vault (`DOMAIN` igual), volumes dedicados (D12/D20).

**Critérios de aceite:** `getent hosts` e `curl` de prelogin direto de dentro do container do Nextcloud funcionam. Validação via `ProxyController` é da issue 7.
