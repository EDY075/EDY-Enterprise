# Tabelas paginadas e exportação de relatórios

Em Relatórios, selecione um período ou filtre pelas colunas. A tabela apresenta até 25 linhas por página. Acima desse limite, os quatro botões levam à primeira página, à anterior, à seguinte e à última. Cada botão tem nome acessível e a posição da página é anunciada com o intervalo de linhas. Filtrar, trocar o período ou mudar a ordenação volta à primeira página. Os controles ficam ocultos se houver uma página ou nenhuma linha.

Os arquivos exportados contêm todas as páginas do resultado filtrado e apenas as colunas visíveis. A tabela reaproveita o resultado de filtros e ordenação ao navegar. A preparação das colunas para exportação ocorre somente ao pedir um arquivo. A paginação limita o tamanho da tabela na tela. O relatório continua dependendo da carga completa da base autorizada no navegador.

A grade compartilhada aplica a navegação às demais listas que usam Grid. As ações de cada linha preservam o índice correspondente na base de origem.

## Provas locais de 31/12/2026

- Base 393cda49, no worktree EDY-Enterprise. Build TypeScript e Vite concluído, com avisos de dependência sobre a diretiva use client.
- Na primeira execução, 55 testes passaram e o teste condicional aguardava PostgreSQL. A coordenação repetiu a suíte com EDY_TEST_DATABASE_URL em uma instância temporária local, com usuário de aplicação sem privilégios administrativos. Passaram os 56 testes, incluindo concorrência por filial. A instância foi encerrada.
- Para testar o relatório, execute npm run build e node tests/pages.mjs. O teste usa Chrome automatizado, banco em memória e 90 pedidos sintéticos. Percorre as páginas, testa o teclado, os filtros, a ordenação, a ausência de resultados e o download CSV com registros da primeira e da última página.
- A matriz de 29 tamanhos CSS de 320 a 3840 pixels foi executada com fonte raiz em 100% e 200%, orientação horizontal e vertical e redução de movimento. Conferiu a largura do documento e do grupo de controles, inclusive nas bordas de 480, 560, 680, 840, 1030 e 1180. Capturas em .cache/pagination-390.png e .cache/pagination-1440.png.
- A simulação de texto não amplia medidas fixas. Ainda falta aceite em outros navegadores, zoom nativo e aparelhos físicos. O cenário multipágina verificou o conteúdo exportado em CSV. Os formatos PDF e Excel compartilham os dados, mas não tiveram leitura de arquivo nesse cenário.

Na página inicial e no painel, Empresas e filiais agrupa os acessos concedidos na sessão. A busca por empresa, nome ou código ignora acentos. Toda troca de filial exige confirmação e passa pelo mesmo controle de acesso do seletor. O teste da apresentação pública cobre recusa, troca de empresa e retorno à matriz.
