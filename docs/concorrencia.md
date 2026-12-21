# Concorrência de recebimentos

## Executar em ambiente descartável

Na pasta release, com Node 24 e dependências instaladas, rode `node tests/concurrency.mjs`. O comando executa um teste HTTP real em porta efêmera de loopback, cria uma filial de teste com nome de empresa exclusivo e fecha o servidor ao terminar.

- **PGlite em memória** — omita `EDY_LOAD_TEST_URL`. A memória se encerra com o processo. É uma prova funcional de concorrência na API. O PGlite serializa transações e não reproduz a disputa de bloqueios de várias conexões PostgreSQL.
- **PostgreSQL nativo** — configure `EDY_LOAD_TEST_URL` na sessão com credenciais de uma instância local exclusiva de testes. Use o mesmo banco de `tests/load.mjs`, host literal `127.0.0.1`, porta local e base `edy_load_disposable`. Aceitam-se esquemas `postgresql:` ou `postgres:` e somente o parâmetro opcional `sslmode=disable`. O banco precisa usar UTF-8 e uma conta sem privilégios de superusuário ou BYPASSRLS, com permissão de migração no laboratório. O teste não exclui o banco nem limpa tabelas. Cada execução adiciona dados sintéticos sob uma empresa diferente. Não publique a URL ou a senha.

Uma URL inválida ou vazia interrompe a execução. O teste ignora a conexão normal da aplicação. Nenhum navegador, conta corporativa ou ERP externo é necessário.

## Cenário reproduzível

O teste abre 50 sessões HTTP com usuários fictícios distintos e valida que todos receberam cookies de sessão diferentes. Cada uma das dez rodadas envia 40 consultas paginadas e 10 decisões de aprovação concorrentes sobre o mesmo recebimento, com chaves exclusivas e a mesma revisão. Os escritores alternam entre as sessões. Cada pedido contém 100 unidades a R$ 79,90. Cinco entregas têm 95 unidades e cinco têm 100.

As consultas devem mostrar uma versão inteira anterior ou posterior à decisão, inclusive nas quantidades e situações de todos os pedidos. Exatamente uma aprovação deve prevalecer por rodada. A chave vencedora é reenviada com a versão original e também com uma decisão diferente. Ao final, o teste repete a primeira aprovação depois das demais para conferir que a revisão original continua recuperável.

| Contagem após login | Resultado exigido |
|---|---:|
| Consultas de pedidos | 400 respostas HTTP 200 |
| Aprovações aceitas | 10 respostas HTTP 200 com efeito |
| Conflitos de revisão | 90 respostas HTTP 412 |
| Repetições idempotentes | 11 respostas HTTP 200 sem efeito adicional |
| Chaves iguais com conteúdo divergente | 10 respostas HTTP 409 |
| Total | 521 requisições |

A leitura final por `db.dump()` cruza as projeções do banco com os registros. A versão deve ser 11. Esperam-se 10 chaves gravadas, 10 entradas de estoque, 10 eventos de auditoria ligados a seus autores, 10 mensagens na fila, cinco pendências, cinco faturas bloqueadas e cinco conciliadas. O estoque deve somar 975 unidades e a previsão acumulada deve ser R$ 77.902,50. Qualquer divergência falha o teste.

## Como interpretar a saída

O comando imprime JSON com o motor, as contagens, a duração entre a primeira leitura ou decisão e a última repetição, o percentil 95 em milissegundos por grupo e os totais reconciliados. O tempo inclui o recebimento do JSON pelo cliente HTTP. Abertura do banco, logins e auditoria final ficam fora da medição. O indicador `verified` confirma as verificações de consistência. A quantidade de sessões HTTP difere do tamanho do pool PostgreSQL.

Em 20/12/2026, a execução de validação com PGlite em memória passou com as 521 respostas esperadas. A duração foi de 1.023 ms, com percentil 95 de 135 ms nas consultas e 137 ms nas gravações aceitas. Os tempos são específicos dessa execução. O teste cobre colisões deliberadas em dez pedidos. Use `tests/load.mjs` separadamente para avaliar 100 mil pedidos. A leitura do percentil de apenas dez decisões aprovadas serve como referência inicial e não constitui um compromisso de desempenho.

## Revisão do documento na RC3

Em uma ação sobre documento existente, envie `rev` no corpo da ação junto com If-Match. Documentos legados ainda sem o campo começam na revisão zero. O servidor determina pelo tipo da ação qual documento conferir. Por exemplo, uma decisão sobre uma conferência usa a revisão da conferência e a entrada de um recebimento usa a revisão do pedido. Uma revisão conflitante resulta em HTTP 412, até quando a versão da filial informada coincide. A interface envia o campo automaticamente para os documentos disponíveis.

No caso de duas decisões independentes com a mesma versão inicial da filial, a segunda pode ser processada se seu documento continuar intacto. A resposta nesse caso repõe o estado completo. Comandos agregados e operações sem revisão própria exigem a versão corrente. A linha da filial continua bloqueada durante a transação para proteger saldo, numeração e idempotência. Consulte `tests/business.test.ts`.
