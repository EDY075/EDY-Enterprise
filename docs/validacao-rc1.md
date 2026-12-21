# Validação da candidata 1.0.0-rc.1

## Resultado local

Ambiente Windows, Node.js 24.21.0, Chrome controlado pelo Playwright, PGlite e PostgreSQL nativo 17 em instância temporária. Dados sintéticos. A credencial de execução no banco nativo não tinha SUPERUSER nem BYPASSRLS.

| Verificação | Resultado |
|---|---|
| Compilação TypeScript e Vite | Concluída. Dois avisos sobre a diretiva use client em lucide-react. A aplicação é renderizada no cliente. |
| Testes de domínio, API, persistência, autenticação simulada e concorrência | 38 passaram, nenhum ignorado na execução com PostgreSQL nativo. Na execução convencional, 37 passaram e o teste opcional de PostgreSQL externo foi ignorado. |
| Jornada em Chrome com servidor e banco descartável | Compra PC-1048, aceite 95 + 5, bloqueio e conciliação, baixa, CSV, reprocessamento, troca de filial e persistência de tema em 390 e 1440 px. |
| Compras | Três propostas, dois itens, dois gestores, anexo e recuperação do rascunho. |
| Interface de estoque e financeiro | Teste adicional com API interceptada e regras reais em 390 e 1440 px. |
| Largura do documento | 320 amostras da jornada e 80 verificações de compras sem falha. |
| Restauração | Cópia lógica em banco separado com conferência dos dados e da idempotência. |
| Dependências de execução | `npm audit --omit=dev` não relatou vulnerabilidades na verificação local. |

A jornada mediu larguras de 320, 360, 390, 430, 768, 820, 844, 1024, 1280, 1366, 1440, 1536, 1920, 2560 e 3840 px e os dois lados dos limites de 540, 840, 940, 1030 e 1200 px. Também aplicou tamanho de fonte de raiz de 32 px em 320, 390, 768 e 1280 px. O teste automático de largura identifica rolagem horizontal da página. Ainda devem ser avaliados zoom nativo, leitor de tela, contraste em todos os estados, uso por teclado, câmera, toque, dispositivos físicos e navegadores adicionais.

## Carga de pedidos

O script `tests/load.mjs` exige `EDY_LOAD_TEST_URL` apontando para um banco descartável em 127.0.0.1 com nome `edy_load_disposable`. Insere dados de uma empresa sintética por execução. Emprega 50 sessões, cada uma consultando cinco páginas de 50 pedidos. Metade filtra os abertos. As três decisões vêm em seguida, uma de cada vez.

| Rodada com 100.000 pedidos | P95 das 250 leituras | Maior leitura | Resposta por decisão |
|---|---:|---:|---:|
| Estado completo | 84 ms | 171 ms | 21.128.477 a 21.130.545 bytes |
| Pedidos alterados | 97 ms | 115 ms | 8.690 a 10.752 bytes |
| Repetição final | 98 ms | 112 ms | 8.690 a 10.752 bytes |

Na última execução, as decisões levaram 1.645, 1.542 e 1.580 ms. A redução de tráfego é específica do retorno das ações com a preferência de alterações. A abertura inicial ainda baixa o conjunto autorizado. Gravações bloqueiam e reescrevem o agregado da filial. As leituras paginadas usam índice de pedidos. Esses números não medem abertura da interface com esse volume, nem sustentação de 50 gravações simultâneas. Antes de crescer, priorize a paginação da interface e a transação por documento.

## Condições para liberar uma filial

1. Identificar responsáveis pela compra, conferência, aprovação, pagamentos e suporte. Obter aceite com usuários em seus equipamentos reais e validar as alçadas.
2. Homologar HTTPS, identidade federada, MFA, encerramento da sessão, revogação, separação de funções, privacidade e retenção das evidências. O teste OIDC usou um provedor simulado.
3. Homologar somente conectores contratados em ambiente autorizado, reconciliar protocolos e testar indisponibilidade. Não usar como comprovante o protocolo criado pelo simulador.
4. Ensaiar migração e reversão em ambiente isolado. Conferir saldos, auditoria, anexos e títulos após a restauração. A base anterior do piloto permanece independente.
5. Medir carga mista e recuperação no ambiente de destino. Definir alertas, contingência e responsáveis. Verificar implantação da integração contínua no repositório escolhido. O fluxo YAML foi preparado e os comandos foram exercitados localmente.
6. Acompanhar um ciclo de compras e fechamento da primeira filial. Registrar responsável, período, versão, conciliação, pendências, decisão e data do aceite antes de ampliar.

A execução local não constitui aceite comercial, homologação fiscal ou autorização para publicar dados reais.
