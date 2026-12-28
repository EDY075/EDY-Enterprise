# Verificação da busca global em 28/12/2026

A busca combinava pedidos do servidor e da filial sem conferir a versão da fila. Agora associa cada resposta ao termo e à revisão, aguarda a verificação dos pedidos e descarta resultados de outra revisão. Uma divergência orienta fechar a busca e atualizar a filial. A tecla Esc fecha o diálogo com uma única ação mesmo com o campo preenchido. A pesquisa de outras áreas continua local.

## Reprodução local

Após instalar as dependências, executar `npm run build`, `node tests/finder-ui.mjs`, `node tests/accessibility.mjs` e `node tests/pages.mjs`. Os testes usam a demonstração com banco em memória. O teste da busca usa respostas simuladas para os pedidos.

A compilação passou. O teste confirmou que uma fila de versão diferente não aparece, que uma resposta antiga não substitui a recente e que espera, falha e ausência de resultados têm mensagens distintas. Ctrl+K abre o diálogo e Esc o fecha. A verificação de acessibilidade do projeto não relatou ocorrências. A regressão com 90 pedidos passou, incluindo paginação, consulta por código e produto e relatório integral.

## Tela e limites

No Chrome isolado com Playwright e movimento reduzido, a mensagem de revisão divergente ficou visível sem sobreposição nem rolagem horizontal do documento em 37 dimensões. São 17 tamanhos de 320 × 568 a 3840 × 2160, incluindo tablet, notebook e paisagem, mais os dois lados dos limites de 410, 480, 540, 560, 680, 840, 1030, 1180, 1200 e 1260 px. Passaram também quatro verificações com texto raiz a 200% em larguras de 320, 390, 768 e 1280 px. As capturas sintéticas são geradas em `.cache/busca-390.png` e `.cache/busca-1440.png`.

A matriz da mensagem usa o perfil inicial de demonstração. Dispositivos físicos, zoom real, outros navegadores e perfis de produção ficam pendentes.
