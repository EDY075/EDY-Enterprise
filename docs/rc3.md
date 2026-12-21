# Da venda ao caixa

Para reproduzir a venda de seis fones, siga o [roteiro do vídeo](../README.md#repita-a-venda-do-vídeo). O exercício abaixo usa duas unidades e inclui a validação de uma referência repetida.

1. Entre como gestor na Matriz SP. Abra **Clientes e fornecedores**, registre um cliente fictício e confira os contatos e o prazo. A validação de CPF/CNPJ é de formato.
2. Em **Vendas**, escolha o cliente e o depósito Principal. Use duas unidades de FON-115. Fature o pedido e confira a saída no estoque. A fatura comercial gera saldo em aberto e não emite nota fiscal.
3. Mude para Financeiro. Em **Contas a receber**, registre parte do valor com uma referência nova. Tente repetir a referência e confira a recusa. Quite o restante com outra referência e confira o fluxo de caixa.
4. Em **Centros de custo**, lance uma despesa na competência corrente. A alçada gerencial define o orçamento. A projeção combina lançamentos registrados no ERP, sem acesso bancário.
5. Para o PC-1048, use **Importar NF-e** com o [XML sintético](../public/exemplo-nfe.xml) antes de registrar a fatura. O modelo 55 aceita quantidades inteiras, centavos e total simples. Frete, descontos e tributos que alterem o total exigem conferência manual. Sem transmissão à SEFAZ ou validação de assinatura.
6. Verifique notificações e use **Relatórios** para filtrar, ordenar e exportar. O perfil administrador pode simular falha e confirmação de tarefa.

## Persistência e acesso

A migração 6 separa clientes, vendas, itens vendidos, recebimentos, orçamentos, despesas e leituras em tabelas por empresa e filial. As chaves externas ligam o recebimento à venda e a despesa ao orçamento. A migração 7 remove os conjuntos de itens de recebimentos, faturas, requisições e propostas dos documentos JSONB. Os itens são vinculados por chaves externas em cinco tabelas. A revisão individual protege esses documentos, pedidos, pendências, ajustes, cadastros, vendas e centros de custo. A API pode aceitar uma revisão de filial antiga se o documento indicado continuar na revisão esperada. As operações ainda usam uma transação serializada na filial. Cabeçalhos operacionais e registros de auditoria ainda usam JSONB. Mudanças globais e comandos sem revisão continuam protegidos pela versão da filial.

A interface Swagger carrega o contrato local [no Node.js](http://127.0.0.1:3281/docs) ou [no Docker](http://127.0.0.1:3280/docs). Faça login no ERP no mesmo host e use a filial `sp` no cabeçalho X-Branch. Testes interativos limitados a leituras. Consulte [ambientes](ambientes.md) para configurar um provedor corporativo OIDC com HTTPS e MFA para papéis privilegiados. A conta de demonstração não autentica usuários reais.

## Operação

Depois de `npm run delivery`, use `docker compose --profile observe up -d metrics` e abra [Prometheus](http://127.0.0.1:9197/targets). A coleta de latência, erros e recusas usa a porta interna 9464 sem publicação no host. Mantenha essa porta em rede confiável. Consulte as regras em `infra/alerts.yml`. Alertas externos exigem um canal configurado pelo operador.

O serviço `docker compose --profile ops up -d backup` ensaia a restauração antes de criar o marcador de cada cópia. A extensão opcional `docker compose -f compose.yaml -f compose.offsite.yaml up -d offsite` usa restic e apenas ciclos verificados. Prepare antes um repositório remoto inicializado, com credenciais exclusivas em `.cache/offsite/credentials` no formato AWS, URI do repositório em `repository` e senha forte em `password` na mesma pasta, legíveis pelo UID 1000. Mantenha a senha em cofre separado. O processo faz uma cópia por hora, verifica o repositório e não apaga versões. Valide recuperação, política de retenção e destino antes de usar dados de clientes. O pacote não provisiona armazenamento externo.

## Interoperabilidade

Abra os modelos [recebimento](recebimento.bpmn) e [venda](venda.bpmn) em um editor BPMN 2.0. No ambiente de desenvolvimento TOTVS, compile os exemplos em um RPO de teste compatível. Para [ADVPL](totvs/EDYCONF.prw), `U_EDYCONF(100,100,95,7990)` deve bloquear e indicar cinco faltantes. Com 100 aceitos deve retornar 799000 centavos. Para [TL++](totvs/EDYBX.tlpp), teste 800 e 500 no namespace edy.financeiro, esperando saldo 300. Os exemplos locais ainda aguardam compilação em AppServer. As pontes [Protheus e Fluig](conectores.md) precisam de credenciais, ambiente, versão, mapeamento e aceite oficial. Não há homologação ou parceria declarada.

## Validação reproduzível

Use `npm run verify`, `npm run test:pg`, `npm run portfolio` e `node tests/public.mjs`. A demonstração hospedada executa o domínio em memória com dados da aba. Não tem API pública de escrita. A versão de servidor usa PostgreSQL ou PGlite. O histórico da RC2 em validacao.md é mantido como referência.
