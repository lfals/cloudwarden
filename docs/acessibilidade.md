<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
# Acessibilidade: checklist (issue 25)

Meta: WCAG 2.2 nível AA nas telas do app. Auditoria feita no Nextcloud de dev (`dev/compose.yaml`),
com o axe-core (`devDependency`) e verificação manual de teclado.

## Como repetir a auditoria automática

1. `npm run build` e abra `http://localhost:8180/index.php/apps/cloudwarden/`; desbloqueie a conta de teste.
2. No console da página, injete o axe pelo próprio origin (o CSP só aceita scripts do `self`):

   ```js
   const s = document.createElement('script')
   s.src = '/custom_apps/cloudwarden/node_modules/axe-core/axe.min.js'
   s.nonce = document.querySelector('script[nonce]').nonce
   s.onload = async () => console.table((await axe.run(document.body, {
     runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
   })).violations.map((v) => ({ id: v.id, n: v.nodes.length })))
   document.head.append(s)
   ```

3. Repita em cada estado da tabela abaixo. A regra `region` e o `#unified-search-trigger` são do
   núcleo do Nextcloud, não do app, e ficam fora do escopo.

O `cloudwarden-main.mjs` fica em cache do navegador: depois de um build, force
`fetch(url, { cache: 'reload' })` nos arquivos de `custom_apps/cloudwarden/js/` e recarregue.

## Resultado (axe, desktop 1280 px)

| Estado | Violações do app |
|---|---|
| Bloqueado / desbloqueio | 0 |
| Lista de itens | 0 |
| Detalhe de login | 0 |
| Formulário de edição | 0 |
| Gerador de senha aberto | 0 |
| Menu "Novo" | 0 |
| Diálogo de nome de pasta | 0 |

Em 320 px (WCAG 1.4.10, reflow): sem rolagem horizontal, 0 violações do app.

## Checklist manual

| Item | Estado |
|---|---|
| Todo controle é alcançável e operável só pelo teclado | ok |
| Foco visível (estilo padrão do `@nextcloud/vue`) | não conferido visualmente nesta rodada |
| Menus abertos fecham com Esc e devolvem o foco ao botão | ok |
| Diálogos prendem o foco, focam o primeiro campo e devolvem o foco ao gatilho | ok |
| Esc fecha o diálogo de nome de pasta mesmo com o foco no campo de texto | corrigido (o `NcModal` ignora Esc dentro de inputs) |
| Erros de formulário/login são anunciados (`show-alert`, `role="status"`) | corrigido no gerador |
| Contagem regressiva do TOTP não é anunciada a cada segundo (não é região viva) | ok |
| Valores secretos ocultos têm rótulo ("Valor oculto"); botões Mostrar/Copiar têm nome acessível com o campo | ok por leitura do código (`CopyRow.vue`) e pelo axe |
| Contraste mínimo 4.5:1 (regra `color-contrast` do axe) | ok |
| Idioma do documento segue o do usuário do Nextcloud | ok (`lang="pt-BR"` conferido) |

## Pendências conhecidas

- Teste com leitor de tela real (VoiceOver/NVDA) ainda não foi feito; a issue 26 (Playwright) deve
  incluir `@axe-core/playwright` para automatizar esta auditoria.
