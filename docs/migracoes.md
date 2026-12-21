# Evolução do banco relacional

O servidor inicia o banco ao abrir o repositório. A primeira transação obtém a trava consultiva `pg_advisory_xact_lock(13798718,120021)`, compara o manifesto em `server/migrations.ts` com o histórico persistido, aplica as versões pendentes por ordem e valida as projeções das filiais configuradas. A trava é liberada no fim da transação. Um erro interrompe a abertura e desfaz o trabalho transacional dessa tentativa, inclusive os registros de migração.

| Versão | Objetos |
|---|---|
| 1 | Estado da filial e registro de idempotência |
| 2 | Pedidos, linhas, estoque, títulos, baixas e índices de controle |
| 3 | Evidências privadas, documento de pedido e índices de paginação |
| 4 | Políticas de linha nas oito tabelas de negócio e perfil restrito do PGlite |
| 5 | Documentos por ID, posição, RLS, persistência incremental e migração dos agregados legados |
| 6 | Clientes, vendas, itens, recebimentos, centros de custo, despesas e leituras |
| 7 | Linhas de recebimento, faturas e requisições, propostas e itens de cotação |

A tabela técnica `edy_schema_migrations` registra versão, nome, resumo SHA-256 da definição, data e conta que aplicou a migração. Inspecione com uma conta autorizada.

```sql
SELECT version, name, checksum, applied_at, applied_by
FROM edy_schema_migrations
ORDER BY version;
```

O resumo detecta mudanças na definição de uma migração em relação ao registro. Não certifica a origem do código. Após publicar, mantenha os passos anteriores imutáveis. Adicione novos comandos em uma versão sucessora, incluindo a evolução de permissões e o preenchimento dos dados necessários. Uma lacuna, versão futura ou definição divergente interrompe a inicialização. Corrija a versão do artefato ou investigue a cópia original. Não reescreva o manifesto para ocultar a diferença.

## Adoção e restauração

1. Preserve uma cópia isolada do banco antes da atualização e ensaie a restauração. Use o aplicativo compatível com a origem para fazer a cópia. Em PostgreSQL externo opere uma base dedicada com UTF8, proprietário sem superusuário e sem BYPASSRLS.
2. No ambiente de ensaio, abra a cópia com a nova versão. Um esquema anterior sem manifesto recebe o histórico na mesma transação que verifica os objetos existentes. As tabelas e colunas compatíveis são aproveitadas. A aplicação reconcilia as projeções das filiais configuradas com os documentos de origem.
3. Confira contagens, saldos, trilha de decisões, chaves de repetição, anexos e registros do manifesto. Reabra a mesma base e confira a conservação dos registros de versão e da revisão das filiais.
4. Em falha, mantenha as gravações suspensas. Verifique o motivo e retorne ao artefato compatível com o esquema. A restauração de contingência usa destino isolado e reconciliação antes da troca. Não há migração destrutiva automática de retorno.

## Exportação sem atualização

A opção `sourceOnly: true` de `openStore` verifica a existência local, as permissões do papel de aplicação, as políticas de linha, o histórico quando presente e as filiais configuradas. Uma base anterior com estrutura completa pode ser lida mesmo sem manifesto. Essa abertura não executa DDL, não insere dados iniciais ou filiais, não recalcula projeções e bloqueia comandos de escrita e recuperação. A cópia lógica usa `dump` para conferir as projeções e carregar as evidências. A abertura do mecanismo PGlite pode atualizar metadados internos e mantém o bloqueio de processo enquanto a conexão está ativa.

## Verificação reproduzível

Execute `node --test tests/migrations.test.ts tests/db.test.ts tests/api.test.ts` dentro desta entrega. Os testes de migração usam bancos descartáveis PGlite, provocam uma falha no segundo passo, verificam abertura repetida, divergência do resumo, lacuna no histórico e reaproveitamento de uma estrutura anterior com dados e chaves de repetição. Os testes também confirmam que uma leitura para cópia não cria o manifesto em uma origem anterior. A integração PostgreSQL externa depende de `EDY_TEST_DATABASE_URL` apontando para ambiente descartável.
