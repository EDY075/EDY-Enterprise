[![EDY Enterprise — ERP de distribuição. Do pedido ao caixa, dois pagamentos de R$ 500 e R$ 700 completam uma venda de R$ 1.200.](docs/edy-enterprise.svg)](https://edy075.github.io/EDY-Enterprise/)

# EDY Enterprise

**ERP de distribuição desenvolvido por [Edmilson Gomes](https://github.com/EDY075).** Acompanhe uma compra desde a conferência da mercadoria ou siga uma venda até o último pagamento. O número do pedido liga os registros de estoque e financeiro.

[![Validar EDY Enterprise](https://github.com/EDY075/EDY-Enterprise/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/EDY075/EDY-Enterprise/actions/workflows/verify.yml)
[![Demonstração de portfólio](https://github.com/EDY075/EDY-Enterprise/actions/workflows/pages.yml/badge.svg?branch=main)](https://github.com/EDY075/EDY-Enterprise/actions/workflows/pages.yml)
![React 19](https://img.shields.io/badge/React-19-17484c?logo=react)
![TypeScript](https://img.shields.io/badge/TypeScript-17484c?logo=typescript&logoColor=white)
![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-17484c?logo=nodedotjs&logoColor=white)

**[Abrir a demonstração](https://edy075.github.io/EDY-Enterprise/)** · [Repetir a venda](#repita-a-venda-do-vídeo) · [Arquitetura](#arquitetura) · [Instalação](#instalação-a-partir-do-código)

## Do pedido ao caixa

**A loja vendeu R$ 1.200 a prazo. Quanto já pode usar?** Em 1 min e 22 s, veja o que muda no estoque quando a loja fatura o pedido e no caixa quando o cliente paga em duas etapas.

https://github.com/user-attachments/assets/39be952c-4d41-4147-994a-fc0235a91b8b

[Baixar o vídeo original em Full HD](https://github.com/EDY075/EDY-Enterprise/releases/download/v1.0.0-rc.3/EDY-Enterprise-V4.mp4) · [Ler a transcrição](docs/apresentacao.md) · [Publicação no LinkedIn](https://www.linkedin.com/feed/update/urn:li:activity:7540605674700070912/)

### Repita a venda do vídeo

Na [demonstração pública](https://edy075.github.io/EDY-Enterprise/), entre como **Gestor** na **Matriz SP**. Use dados fictícios. As mudanças ficam na aba do navegador. Para comparar os números abaixo, comece com a base inicial.

| Momento | O que fazer no ERP | O que conferir |
| --- | --- | --- |
| 00:20 · Pedido | Em **Vendas**, clique em **Nova venda**. Escolha Boreal Escritórios, o depósito Principal e seis unidades do fone `FON-115` a R$ 200 cada. | O total de R$ 1.200 aparece antes de registrar o pedido. |
| 00:35 · Estoque | Registre o pedido, abra **Detalhes** e clique em **Faturar**. | O estoque passa de 24 para 18 fones. A loja ainda tem R$ 1.200 a receber. |
| 00:50 · Primeiro Pix | Troque para **Financeiro**. Em **Contas a receber**, abra o pedido e registre R$ 500 com a referência `PIX-01`. | Entram R$ 500 no caixa. Faltam R$ 700. |
| 01:00 · Quitação | Registre os R$ 700 com a referência `PIX-02`. Abra **Fluxo de caixa** e procure o número do pedido. | As duas entradas somam R$ 1.200. O saldo a receber desse pedido é zero. |

O painel mostra o **caixa líquido dos últimos 30 dias** da filial. No exemplo, ele passa de R$ 2.447 para R$ 3.647. Os pagamentos são simulados e não movimentam uma conta bancária.

![Painel executivo com caixa líquido, títulos e orçamento da filial](docs/painel.png)

## Outros fluxos do ERP

| Área | O que experimentar |
| --- | --- |
| Compras e recebimento | [Conferir o pedido PC-1048](#roteiro-para-apresentar-o-pc-1048). A nota traz 100 unidades e a primeira entrega traz 95. O financeiro mantém R$ 7.990 bloqueados até a conciliação. |
| Cadastros e documentos | Cadastrar clientes e fornecedores, importar uma [NF-e de exemplo](public/exemplo-nfe.xml) e acompanhar notificações. |
| Orçamento e relatórios | Registrar despesas por centro de custo, comparar o previsto com o realizado e exportar em PDF, Excel ou CSV. |

[Guia dos módulos](docs/rc3.md) · [Processo de venda em BPMN](docs/venda.bpmn) · [Processo de recebimento em BPMN](docs/recebimento.bpmn) · [Caso PC-1048 no portfólio](https://edy-gomes-portfolio-v2.edy-scanurl-family-worker.workers.dev/work/edy-enterprise#demonstracao)

## Arquitetura

A demonstração pública roda no navegador. O diagrama mostra a **versão de servidor**, disponível para execução local com Node.js ou Docker.

```mermaid
flowchart LR
  Web["React 19 e TypeScript"] --> API["Fastify 5 · /api/v1"]
  API --> ACL["Perfil e filial"]
  OIDC["Provedor OIDC e MFA"] -.-> ACL
  ACL --> D["Compras, estoque, vendas e financeiro"]
  D --> DB[("PostgreSQL ou PGlite")]
  DB --> Jobs["Fila transacional"]
  Jobs --> Worker["Worker"]
  Worker -.-> Ponte["Ponte HTTPS externa"]
  API --> Obs["Prometheus"]
```

### Como o pedido chega ao caixa

```mermaid
sequenceDiagram
  Gestor->>Vendas: Faturar seis fones
  Vendas->>Estoque: Baixar seis unidades
  Vendas->>Financeiro: Abrir R$ 1.200 a receber
  Financeiro->>Caixa: Registrar R$ 500 no pedido
  Financeiro->>Caixa: Registrar R$ 700 no mesmo pedido
  Caixa-->>Gestor: Exibir as duas entradas
```

### Integrações TOTVS

O projeto inclui [adaptadores de saída para Protheus e Fluig](docs/conectores.md) e exemplos de regras de negócio em [ADVPL](docs/totvs/EDYCONF.prw) e [TL++](docs/totvs/EDYBX.tlpp). A demonstração simula o envio. A operação real depende de uma ponte HTTPS, compilação dos exemplos em ambiente compatível e homologação com a instalação de destino.

## Instalação a partir do código

[Baixe o código em ZIP](https://github.com/EDY075/EDY-Enterprise/archive/refs/heads/main.zip) e extraia a pasta ou clone o repositório pelo terminal.

```sh
git clone https://github.com/EDY075/EDY-Enterprise.git
cd EDY-Enterprise
```

Use **Node.js 24** e execute na raiz do repositório.

```sh
npm ci
npm run build
npm start
```

| Ambiente | Aplicação | Swagger |
| --- | --- | --- |
| Node.js com PGlite | [localhost na porta 3281](http://127.0.0.1:3281/) | [API local](http://127.0.0.1:3281/docs) |
| Docker com PostgreSQL | [localhost na porta 3280](http://127.0.0.1:3280/) | [API no Docker](http://127.0.0.1:3280/docs) |

Com Docker e Compose disponíveis, use `npm run delivery` para [subir o laboratório e verificar a restauração](docs/entrega.md). Para compilar a demonstração estática, use `npm run portfolio`.

## Abrir no Windows

O [ZIP da versão 1.0.0-rc.3](https://github.com/EDY075/EDY-Enterprise/releases/download/v1.0.0-rc.3/EDY-Enterprise-1.0.0-rc.3.zip) preserva a edição original. Para reproduzir o total antes de salvar o pedido e a data de São Paulo no estoque e no caixa, use a demonstração pública ou o código da branch `main`.

1. Extraia o ZIP em uma pasta curta e gravável. Use Node.js 24 ou superior. O pacote inclui a interface compilada, as fontes e as dependências de execução.
2. Abra **Iniciar.cmd**. Quando aparecer o endereço, acesse [EDY Enterprise](http://127.0.0.1:3281/). Se a versão já estiver rodando nessa porta, use a instância aberta.
3. Selecione **Entrar na demonstração**. Use a barra superior para trocar o perfil, a filial e o tema. Há três paletas, Grafite, Areia e Índigo, além da opção de seguir o sistema.
4. Encerre com Ctrl+C no terminal. O banco permanece em `data/rc3`. Para repetir o exercício do zero, extraia outra cópia em uma pasta nova e feche o servidor anterior.

Use Ctrl+K para pesquisar documentos e Alt+1 para voltar à fila. Na busca, navegue com as setas, Enter e Esc.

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

A RC3 inclui sete migrações versionadas, persistência incremental por documento, busca no PostgreSQL, revisão por documento e filial, permissões, fila separada e cópias verificadas. Os conectores em modo de demonstração usam protocolos simulados.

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
