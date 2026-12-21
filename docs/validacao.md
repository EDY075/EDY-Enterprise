# EDY Enterprise 1.0.0-rc.2 · Verificação local

A versão candidata executa o ciclo de compras em ambiente local com dados sintéticos. As evidências abaixo são de testes, sem conexão a dados de cliente. Consulte também o [registro da RC1](validacao-rc1.md).

| Etapa | O que funcionou | O que falta para operação compartilhada |
|---|---|---|
| Infraestrutura | Git local, imagem Node 24, Compose, PostgreSQL 18.6, cinco migrações, ambientes, prontidão e cópia verificada | Executar o fluxo no repositório remoto, definir credenciais de migração independentes, política de retenção e recuperação externa |
| Dados | Escrita por documento, projeções de saldo, busca paginada e processo de fila separado | A revisão ainda é por filial. Parte dos campos continua em JSONB. Telas de relatórios, recebimento e faturas carregam todos os pedidos sob demanda |
| Acessos | Administração de restrições por filial, revogação, teste OIDC e MFA simulados, logs e alertas no painel | Provedor corporativo real, cofre e rotação de credenciais, proxy HTTPS, coletor de logs, alertas e suporte |
| Interface | Busca, teclado, novas métricas, desktop e celular em Chrome automatizado | Leitor de tela, zoom nativo, dispositivos físicos e outras famílias de navegador |
| Integrações | Adaptadores para a ponte EDY, validação de protocolo por evento e filial e recuperação de confirmação perdida | Instalar a ponte da organização, mapear o ambiente e homologar com Fluig e Protheus. Sem envio direto ou homologação de fornecedor |
| Entrega | Implantação local independente, pacote, documentação e roteiro | Aceite de usuários, ensaio de reversão em infraestrutura autorizada e fechamento de uma filial piloto |

## Evidências de engenharia

- `npm run test:pg` iniciou PostgreSQL 18.6 em contêiner descartável. A suíte de domínio, banco, API, fila e identidade passou em 55 de 55 testes, inclusive o condicional de concorrência em PostgreSQL. Os demais casos incluem PGlite e transportes simulados.
- `npm run verify` recompila a interface e executa a suíte padrão com 54 aprovações e uma omissão prevista quando não há URL nativa. Os testes do navegador cobrem a jornada 95 + 5, baixa, perfis, troca de filial, reprocessamento, CSV, 3 propostas, 2 aprovadores, 2 itens, rascunho, foto e navegação em uma base de 90 pedidos.
- Foram 320 amostras de largura da jornada e 80 verificações adicionais de compras, com larguras entre 320 e 3840 px, pontos próximos às mudanças de layout e ampliação de fonte em quatro larguras. A matriz detalhada está em `tests/journey.mjs`. O ensaio adicional de estoque e financeiro em 390 e 1440 px intercepta a API e usa as regras do domínio.
- `tests/accessibility.mjs` verificou entrada, fila, busca e administração com axe-core no Chrome, incluindo a fila nos temas Grafite, Areia e Índigo. Também testou abertura por teclado, foco, retorno à fila e alteração de uma permissão financeira em base descartável. Não houve violações reportadas nessas amostras após as correções. A cobertura não representa certificação de acessibilidade.
- O Vite reportou dois avisos sobre a diretiva use client de lucide-react, sem impedir o build. A verificação de dependências de execução não reportou vulnerabilidades conhecidas.
- `npm run delivery` levantou a API com PostgreSQL, testou prontidão, login, consulta e recusa sem sessão e executou restauração com releitura em base independente. O ensaio não mede o tempo de recuperação de um ambiente de produção.

## Desempenho local

| Cenário | Resultado |
|---|---|
| Leitura em 100.000 pedidos sintéticos | 50 sessões, 250 páginas de 50 pedidos. P95 de 124 ms e máximo de 138 ms |
| Três aprovações sucessivas nessa base | 22, 19 e 17 ms. Respostas de 8.816, 9.879 e 11.130 bytes |
| Teste misto separado | 50 sessões, 400 leituras, 10 escritas aceitas, 90 conflitos de versão esperados, 11 reenvios sem duplicação e 10 reutilizações indevidas recusadas |
| Resultado do teste misto | 10 lançamentos, 10 registros de auditoria e 10 tarefas de integração. Estoque de 975 unidades. P95 de 100 ms para leituras e 152 ms para gravações aceitas |

O teste misto é independente do cenário com 100 mil pedidos. Três aprovações sequenciais não caracterizam capacidade de escrita concorrente. As medições descrevem esta execução local. O resultado de operação depende da distribuição de dados, infraestrutura e integrações reais.
