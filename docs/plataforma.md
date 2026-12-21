# EDY Enterprise · Operação da plataforma

## Demonstração local

No pacote compilado, abra `Iniciar.cmd`. Para desenvolvimento, execute `npm ci`, `npm run build` e `npm start` no diretório da entrega com Node 24 e dependências instaladas. A instalação por arquivo usa 127.0.0.1 na porta 3281. O Compose publica 127.0.0.1 na porta 3280. O modo padrão `EDY_MODE=demo` cria dados sintéticos para duas empresas com duas filiais cada. A troca de perfil é deliberadamente aberta na demonstração. Não publique esse modo nem use dados reais.

A persistência padrão usa PostgreSQL embarcado via PGlite em `data/rc3/pg`. Defina `EDY_DATA_DIR` para um diretório exclusivo ou `:memory:` para descartar o estado ao encerrar. Uma instância por diretório. Use Ctrl+C para fechar a sessão do servidor. O banco do piloto SQLite permanece fora da aplicação.

Para testar PostgreSQL nativo, aponte `EDY_DATABASE_URL` a uma base **exclusiva de homologação em UTF8**. A credencial deve ser proprietária das tabelas de um esquema exclusivo, sem SUPERUSER nem BYPASSRLS. O processo cria as tabelas, índices e políticas ao iniciar, sem criar usuários no servidor PostgreSQL externo. Não use uma conta administrativa para operar a aplicação. SUPERUSER e BYPASSRLS ignoram as políticas de linha, inclusive as forçadas. O servidor não lê `DATABASE_URL`. O modo nativo tem preferência sobre `EDY_DATA_DIR`. Os testes conectam a PostgreSQL externo somente se `EDY_TEST_DATABASE_URL` apontar a um cluster descartável e deixam um registro de filial de teste com identificador único. Não registrar strings de conexão em histórico compartilhado.

## Contrato

A descrição OpenAPI 3.1 está disponível em `GET /api/v1/openapi.json`. As rotas compartilham o prefixo `/api/v1`.

1. Obtenha a sessão em `GET /session`. Em modo demo use `POST /login` com `{"userId":"conferente"}`. Em todos os POSTs envie `Content-Type: application/json`. Preserve o cookie HTTP-only.
2. A resposta informa `actor`, `branches` e `csrf`. Informe `X-Branch` com a filial do ator nas consultas de dados e nos comandos. Envie `X-CSRF` para todos os POSTs exceto o login e também nas consultas de dados para detectar mudanças de identidade em outra guia. Troque de filial com `POST /branch` e `{"branchId":"campinas"}`. Guarde o novo cookie e o novo token.
3. `GET /state` lê o estado da filial filtrado pelo papel. `GET /orders?limit=20` devolve `items`, `nextCursor` e `version`. Use `cursor` na próxima página e mantenha o mesmo filtro `status`. Uma alteração da filial invalida a paginação. `GET /orders/PC-1048` devolve o detalhe.
4. Use `If-Match` com a versão entre aspas, como `"1"`, e `Idempotency-Key` com UUID único por intenção. Em caso de interrupção, reenvie o mesmo corpo e a mesma chave. `POST /orders/PC-1048/receipts` aceita o exemplo abaixo no perfil conferente.

```json
{"warehouse":"Principal","lines":[{"sku":"MOU-100","invoice":100,"count":95,"damaged":0,"accepted":95}],"note":"Faltam cinco unidades."}
```

5. Como gestor, após reler a versão, envie `POST /receipts/{id}/decisions` com `{"decision":"approve"}`. O detalhe de cada rota está no mapa de `server/routes.ts`. O React usa `POST /action` com o campo `type`, que compartilha as mesmas validações de domínio e transação.
6. A resposta do comando contém mensagem, revisão aplicada, marcador de repetição, versão corrente e estado filtrado. Uma chave com outro conteúdo produz 409, uma versão antiga produz 412, versão ausente produz 428, falha de domínio produz 422. Encerre por `POST /logout` com `{}`.

## Cópia e recuperação

Pare primeiro o servidor PGlite. A cópia lógica contém todos os dados e anexos autorizados do ambiente, inclusive as chaves de repetição. Restrinja acesso ao arquivo. O destino da recuperação deve ser novo e seu diretório pai deve existir.

```powershell
node server/backup.ts export data/copia-01.json
node server/backup.ts restore data/copia-01.json data/restauracao-01
```

O comando de recuperação cria um PGlite independente, mesmo quando a cópia vem do PostgreSQL nativo. Verifica integridade do conteúdo, versão, filiais e igualdade da releitura. Inspecione os registros com a variável `EDY_DATA_DIR` apontando ao diretório restaurado, sem `EDY_DATABASE_URL`. Nunca aponte diretamente a uma instância de produção. Em homologação, complemente com backups nativos, cópias externas protegidas e restauração pontual. A soma de verificação local não autentica a origem da cópia.

## OIDC opcional para homologação

Defina `EDY_MODE=oidc`, `EDY_ORIGIN` como origem HTTPS, `EDY_OIDC_ISSUER`, `EDY_OIDC_CLIENT_ID`, `EDY_OIDC_SECRET` e `EDY_ACCESS_FILE`. Use proxy HTTPS local mantendo o Host público. Cadastre o callback na origem seguida de `/api/v1/oidc/callback`. O acesso é iniciado por `/api/v1/oidc/login`. O servidor valida código, PKCE, estado e nonce. Para gestor, administrador e financeiro, configure `EDY_MFA_ACR` com o identificador exato do nível multifator do provedor ou exija `mfa` no campo `amr`. A homologação requer validar essas declarações no provedor real.

O arquivo de permissões é JSON privado com esta estrutura ilustrativa. Associe `subject` ao identificador estável do provedor. Não reutilize IDs. Conserve `company` e `branches.id` estáveis, pois compõem a chave do banco.

```json
{"branches":[{"company":"Empresa A","id":"sede","name":"Sede"}],"users":[{"id":"operador1","name":"Operador 1","subject":"SUB-DO-PROVEDOR","role":"conferente","branches":["sede"]}]}
```

No perfil financeiro, atribua explicitamente uma lista `finance` ao usuário. Os valores aceitos são `invoice`, `release`, `settle`, `reverse` e `cancelInvoice`. A ausência da lista em OIDC bloqueia as ações financeiras. Separe os responsáveis pela emissão, liberação e baixa na política de acesso. Cadastre gestores suficientes para a alçada antes de emitir o pedido. O modo de demonstração oferece as permissões financeiras ao perfil Miguel.

O servidor relê os vínculos a cada requisição. Mudança ou revogação do papel invalida a sessão. Alteração de filiais requer reinício. As sessões locais expiram em oito horas ou ao reiniciar. A saída encerra a sessão do aplicativo. Para um ambiente compartilhado, homologar também logout federado e revogação centralizada.

## Respostas de alteração

O cliente pode enviar `Prefer: return=changes` nas ações. A resposta com `mergeOrders: true` contém apenas os pedidos novos ou alterados em `data.orders`. Insira os novos e substitua os alterados pelo ID no estado da mesma versão e filial. Os demais conjuntos devem ser substituídos integralmente. Os pedidos cancelados mantêm o registro. Sem essa marca, inclusive nas repetições, substitua todo o estado filtrado. Em mudança de sessão, versão desatualizada ou troca de filial, releia o estado.

## Conciliação relacional e isolamento

O estado por filial continua sendo a origem das alterações. A inicialização projeta os registros preexistentes de cada filial autorizada e cada ação atualiza as tabelas abaixo na mesma transação. Depois da restauração, o sistema reconstrói e confere as projeções a partir da cópia lógica.

| Tabela | Conteúdo e regra |
|---|---|
| `edy_branch_v1` | Versão, limites, depósitos e restrições por modo, empresa e filial. |
| `edy_documents_v1` | Documentos por coleção e ID, com posição estável. |
| `edy_requests_v1` | Chaves de repetição por ator, resumo da ação e revisão persistida. |
| `edy_orders_v1` e `edy_lines_v1` | Pedido, fornecedor e saldo por SKU. Quantidade aceita e cancelada não excedem a compra. |
| `edy_moves_v1` | Movimento assinado, depósito e ligação à linha. Devoluções referenciam uma entrada. Índices por período, depósito, SKU e origem. |
| `edy_payables_v1` | Obrigação por fatura, vencimento, situação e centavos. Índice por situação e vencimento. |
| `edy_evidence_v1` | JPEG processado, isolado por filial e recebimento. Leitura pela sessão autorizada em `/api/v1/evidence/{branch}/{id}`. |
| `edy_settlements_v1` | Referência da baixa e instante de estorno. Apenas uma baixa vigente por fatura. |

As chaves primárias e estrangeiras incorporam modo, empresa e filial. As nove tabelas usam `ENABLE ROW LEVEL SECURITY` e `FORCE ROW LEVEL SECURITY`. O servidor seleciona `edy.zone`, `edy.company` e `edy.branch` com validade limitada à transação depois de autorizar o escopo. O modo embarcado executa os comandos de dados com `SET LOCAL ROLE edy_local_app`, sem privilégio de ignorar as regras. No modo nativo, conferir os atributos do usuário antes de validar isolamento. A credencial da aplicação é exclusiva do servidor, pois quem puder emitir SQL arbitrário também poderá definir o contexto.

A função `verify` em `server/db-projections.ts` confronta as unidades por linha com os movimentos líquidos e os totais SQL com o estado em memória. Divergência interrompe a transação. A consulta abaixo deve retornar zero linhas com o contexto definido pelo servidor.

```sql
SELECT l.order_id, l.sku, l.received, COALESCE(SUM(m.qty),0) AS net
FROM edy_lines_v1 l
LEFT JOIN edy_moves_v1 m USING(zone,company,branch,order_id,sku)
GROUP BY l.zone,l.company,l.branch,l.order_id,l.sku,l.received
HAVING l.received <> COALESCE(SUM(m.qty),0);
```

`tests/db.test.ts` usa um PGlite descartável em disco e verifica a reversão de uma alteração inconsistente, baixa estornada, devolução de uma unidade, total físico de 165 unidades do lote de teste e total líquido pago igual a zero. Também confere negação de escrita em outra empresa e invisibilidade sem contexto de filial. O resultado se refere apenas à base sintética.

## Limites técnicos e validação

Desde a migração 5, cada documento alterado tem escrita individual. Parte das coleções usa campos JSONB por documento. As revisões e o bloqueio de escrita continuam por filial. A consulta de pedidos usa SQL com paginação e filtro q. A interface envia X-Orders com valor workspace para limitar os pedidos iniciais e preservar os documentos vinculados. Relatórios, lançamento de faturas e recebimentos ainda carregam a lista completa quando precisam dela. A API devolve estado completo se o cabeçalho for omitido. Os rascunhos de requisição são restritos ao autor.

Antes de operação compartilhada, validar a granularidade de concorrência, separação entre credencial de migração e de execução, permissões no ambiente de destino, paginação das demais listas, alta disponibilidade, sessões compartilhadas, autenticação federada e carga e recuperação na infraestrutura final.

O simulador em Configurações permite observar falha e reprocessamento. No modo local, a variável `EDY_SIMULATOR=1` em `npm start` também permite processamento automático. Os protocolos SIM são fictícios. A demonstração não envia documentos ao fornecedor, à TOTVS ou ao banco.

Os testes de API em `tests/api.test.ts` cobrem escopo de filiais, revogação, troca de sessão, proteção contra repetição, concorrência, paginação, comandos REST e cópia independente. A opção de PostgreSQL externo é condicional. OIDC não foi validado com provedor real.
