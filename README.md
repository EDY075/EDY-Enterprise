# EDY Enterprise · ERP de distribuição

[Explorar a demonstração](https://edy075.github.io/EDY-Enterprise/) · [Roteiro comercial](docs/rc3.md) · [API local](http://127.0.0.1:3280/docs) · [Processo BPMN](docs/recebimento.bpmn)

**Uma fatura de 100 unidades chegou com 95 na doca.** O EDY Enterprise acompanha a divergência até o recebimento complementar, registra o estoque aceito e mantém R$ 7.990,00 bloqueados enquanto a nota e a entrega divergem.

![Visão executiva com caixa, títulos e orçamento da filial](docs/painel.png)

A versão 1.0.0-rc.3 inclui cadastro de clientes e fornecedores, pedidos de venda, contas a receber, caixa, orçamento, importação de XML de NF-e, notificações e relatórios PDF, XLSX e CSV. Na demonstração pública, entre como Gestor e use somente dados fictícios. As alterações ficam na aba e podem ser reiniciadas.

[Assista ao caso PC-1048 no portfólio](https://edy-gomes-portfolio-v2.edy-scanurl-family-worker.workers.dev/work/edy-enterprise#demonstracao) · [Verificações no GitHub Actions](https://github.com/EDY075/EDY-Enterprise/actions)

## Arquitetura

```mermaid
flowchart LR
  Web[React e TypeScript] --> API[Fastify v1]
  API --> ACL[Perfil e filial]
  OIDC[Provedor OIDC e MFA] -.-> ACL
  ACL --> D[Compras, estoque, vendas e financeiro]
  D --> DB[(PostgreSQL ou PGlite)]
  DB --> Jobs[Fila transacional]
  Jobs --> Worker[Worker]
  Worker -.-> Ponte[Ponte HTTPS de homologação]
  API --> Obs[Prometheus]
```

```mermaid
sequenceDiagram
  Gestor->>Vendas: Faturar pedido
  Vendas->>Estoque: Conferir e baixar itens
  Vendas->>Financeiro: Abrir título
  Financeiro->>Caixa: Registrar recebimento parcial
  Financeiro->>Caixa: Quitar saldo
```

## Instalação a partir do código

Com Node 24, execute `npm ci`, `npm run build` e `npm start`. Para a versão com Docker e PostgreSQL, use `npm run delivery`. A demonstração estática pode ser compilada com `npm run portfolio`.

**No laboratório Docker**, abra [a demonstração local](http://127.0.0.1:3280/). Com a interface aberta, use Ctrl+K para buscar documentos e Alt+1 para voltar à fila. Use as setas, Enter e Esc na caixa de busca. A base Docker e a base do ZIP são independentes.

## Abrir no Windows

1. Extraia o ZIP em uma pasta curta e gravável. Use Node.js 24 ou superior. O pacote inclui a interface compilada, as fontes e as dependências de execução.
2. Abra **Iniciar.cmd**. Quando aparecer o endereço, acesse [EDY Enterprise](http://127.0.0.1:3281/). Se a versão já estiver rodando nessa porta, use a instância aberta.
3. Selecione **Entrar na demonstração**. Use a barra superior para trocar o perfil, a filial e o tema. Há três paletas, Grafite, Areia e Índigo, além da opção de seguir o sistema.
4. Encerre com Ctrl+C no terminal. O banco permanece em `data/rc3`. Para repetir o exercício do zero, extraia outra cópia em uma pasta nova e feche o servidor anterior.

O modo local permite alternar livremente os perfis e usa dados fictícios. Mantenha-o no computador local. O piloto anterior tem banco separado e não é importado.

## Roteiro para apresentar o PC-1048

Fique na **Matriz SP**. Troque o perfil após concluir cada etapa. O pedido inicial é de 100 mouses sem fio a R$ 79,90. A opção **Guia do piloto** repete o roteiro dentro do produto.

| Quem | Ação | O que conferir |
|---|---|---|
| Miguel Reis · Financeiro | Abra Faturas, Nova fatura, selecione PC-1048 e informe NF-1048 com vencimento futuro. Registre as 100 unidades. | R$ 7.990,00 bloqueados até a conciliação. |
| André Ramos · Conferente | Em Recebimentos, selecione o pedido, informe 100 na nota e 95 na contagem. Confira 95 no aceite, justifique a falta e envie. | A conferência aguarda o gestor. Nenhuma entrada antes do aceite. |
| Marina Costa · Gestora | Em Aprovações, selecione PC-1048 e aprove 95 unidades. | R$ 7.590,50 em mercadoria aceita. Faltam 5 unidades e a fatura de 100 continua bloqueada. |
| André e Marina | Registrem a segunda entrega com 5 na nota e 5 na contagem. Enviem e aprovem as 5. | Saldo do pedido zerado e fatura conciliada após o complemento de R$ 399,50. |
| Miguel | Abra a fatura, libere o título e vá a Contas a pagar. Informe uma referência fictícia e registre a baixa. | A baixa representa um pagamento externo. O aplicativo não movimenta dinheiro. |
| Eduardo Lima · Auditor | Consulte o Histórico pelo pedido e confira os movimentos e relatórios. | Compare as duas entradas, o documento e a decisão de cada perfil. |

## Outras demonstrações

- **Compras com alçada**. Carla abre uma requisição. Um gestor analisa, Laura compara propostas e justifica a escolha. Use Marina e João nos pedidos com dupla aprovação. O administrador pode configurar o limite quando não houver aprovações em andamento.
- **Exceções**. Registre avaria ou falta, acompanhe o responsável e o prazo em Pendências e confira o histórico. O rascunho da conferência fica na sessão da aba. Conclua o envio antes de fechá-la.
- **Estoque**. Transfira entre depósitos, registre uma contagem, confira a aprovação do ajuste e acompanhe as devoluções pelo razão.
- **Controle**. Filtre o relatório de pedidos por PC-1048 como gestor e exporte PDF, Excel ou CSV. Como Bianca, simule uma falha e reprocessamento em Configurações. Os protocolos são locais e não representam entregas à TOTVS.
- **Filiais**. Troque para outra filial e confira os saldos independentes. Há duas empresas, quatro filiais e sete papéis.

## Engenharia

A interface em React 19 e TypeScript consome o Fastify em `/api/v1`. O servidor autentica, verifica filial, permissão, revisão e repetição, executa o domínio e persiste os registros e a auditoria na transação. O banco local é PGlite. Há suporte a PostgreSQL externo e configuração para OIDC. A instalação local não exige credenciais.

A RC3 inclui sete migrações versionadas, persistência incremental por documento, busca no PostgreSQL, revisão por documento e filial, permissões, fila separada e cópias verificadas. A integração com a TOTVS é um contrato de saída em homologação e exige uma ponte externa.

- [Execução e implantação local](docs/entrega.md)
- [Ambientes e credenciais](docs/ambientes.md)
- [Acessos e painel operacional](docs/acessos.md)
- [Migrações e compatibilidade](docs/migracoes.md)
- [Cópias e recuperação](docs/backups.md)
- [Concorrência](docs/concorrencia.md)
- [Conectores e protocolos](docs/conectores.md)

Consulte [operação, cópia e restauração](docs/plataforma.md), [verificações e limites](docs/validacao.md) e o [contrato da API](http://127.0.0.1:3281/api/v1/openapi.json).

Para desenvolver, com Node 24 e Chrome instalados, execute `npm ci` na pasta do projeto e depois `npm run verify`. Para conferir apenas a instalação empacotada, execute `node tests/smoke.mjs`. O teste usa uma base descartável em memória.

A versão é candidata à homologação. A entrada em produção depende de validação com usuários, provedor de identidade e integrações reais, testes na infraestrutura de destino, restauração verificada e aceite da filial piloto.
