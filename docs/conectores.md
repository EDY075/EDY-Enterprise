# Contrato de integração EDY v1

O laboratório roda sem envio externo. Há dois adaptadores de saída em `server/connectors.ts`, um para as tarefas do Fluig e um para lançamentos destinados ao Protheus. Ambos falam com uma ponte HTTPS que deve ser disponibilizada pela equipe responsável pela instalação de destino. A rota, o envelope e a confirmação são definidos pelo EDY. Não se deve apontá-los diretamente para uma API padrão da TOTVS. Os exemplos ADVPL e TL++ em docs/totvs ilustram regras de negócio isoladas.

O [catálogo de APIs do Fluig](https://api.fluig.com/latest/index.html) orienta o mapeamento dos processos, atividades e solicitações. A [orientação de autenticação REST da TOTVS](https://centraldeatendimento.totvs.com/hc/pt-br/articles/56891760806419-Cross-Segmento-TOTVS-Backoffice-Linha-Protheus-ADVPL-Chave-Public-Descontinua%C3%A7%C3%A3o-da-retirada-de-autentica%C3%A7%C3%A3o-de-APIs-REST) deve ser conferida com a versão instalada. A ponte responde pela autorização no sistema final. A credencial da ponte não é a sessão do usuário.

## Processamento

- O comando de negócio grava uma tarefa com o evento, horário, destino, documento de referência e as linhas disponíveis na mesma transação. Preços são expressos em centavos. Registros sem itens exigem tratamento conforme a ação de origem. O campo de referência pode ser o ID do evento quando não há documento vinculado.
- O processo externo é separado do simulador. Inicia apenas em homologação com `EDY_ENV=staging`, OIDC, PostgreSQL, `EDY_CONNECTOR=gateway` e `EDY_CONNECTORS_FILE` configurado. Execute `npm run worker:gateway` somente com endpoint autorizado. Os dados de acesso ficam fora da imagem.
- No arquivo JSON privado, informe `Fluig` com `origin`, `tokenFile` e `process`, `Protheus` com `origin` e `tokenFile` e `branches` indexado pelo ID local da filial. Cada entrada tem `company` igual ao cadastro EDY, `companyCode` e `branchCode` externos como texto. Cada origem é uma origem HTTPS sem caminho. Cada arquivo de token contém um segredo fornecido pela ponte. A autenticação usa Bearer.
- Antes de enviar, o processo consulta por GET o caminho `/edy/v1/{fluig|protheus}/events/{eventId}`. Somente um 404 permite o PUT no mesmo endereço. A chave de idempotência é `eventId`. O destino deve impor unicidade por destinatário, empresa, filial e evento e devolver a confirmação anterior em caso de repetição.
- O corpo comum contém `schema` igual a `edy.v1`, `eventId`, `target`, `companyCode`, `branchCode` e `occurredAt`. Para Fluig, `workflow` informa o processo e os campos do formulário. Para Protheus, `posting` registra operação, documento, pedido e linhas. A confirmação JSON exige os mesmos valores de evento, destino e códigos, além do `protocol` estável de até 96 caracteres. O EDY recusa protocolo de outro vínculo.
- Em caso de interrupção, uma nova consulta recupera um protocolo já emitido. O processo preserva a ordem da filial, espera entre tentativas e interrompe a fila após cinco falhas no evento mais antigo. A equipe precisa reconciliar a pendência antes de retomar. Eventos antigos sem contrato também exigem revisão. A API do navegador não pode fabricar a confirmação.
- Testes locais em `tests/connectors.test.ts` substituem apenas o transporte. A simulação utiliza endereços reservados e nenhum dado sai da máquina.

## Antes de habilitar

Confirmar autenticação, licença, limites de uso, mapeamento fiscal e de produtos, integração de tarefas e política de repetição com os responsáveis pela instância. Verificar a numeração real e o protocolo nos dois sistemas, a ordem de reversões e o tratamento de eventos incompletos. O envio para produção está desabilitado. A homologação exige autorização de acesso e aprovação dos responsáveis.
