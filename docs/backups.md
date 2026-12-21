# Cópias verificadas do EDY Enterprise

## Ciclo automatizável

Na pasta release, com Node 24 e a mesma configuração de ambiente, banco, modo e filiais do serviço, execute:

```sh
node server/backup-cycle.ts
```

O comando executa uma vez. Não instala nem altera um agendador do computador. Com PGlite, feche o servidor local antes de iniciar. Com PostgreSQL nativo, use a conexão configurada em `EDY_DATABASE_URL`. A exportação abre a origem com `sourceOnly`. Ela não cria tabelas, não cadastra filiais e não aplica migrações. Faça migrações pelo processo da aplicação.

| Variável | Valor padrão | Uso |
|---|---|---|
| EDY_BACKUP_DIR | release/data/backups | Diretório persistente privado das cópias |
| EDY_BACKUP_WORK_DIR | release/.cache/backup-verify | Diretório temporário para restaurar e verificar uma cópia em PGlite |
| EDY_DATA_DIR | release/data/local | Banco local de origem quando não há URL PostgreSQL |

Os valores personalizados podem ser absolutos ou relativos ao diretório de execução. Na origem PGlite, não coloque nenhum dos três diretórios dentro de outro. Por segurança, o ciclo rejeita sobreposições considerando os caminhos reais. Em PostgreSQL, não misture o diretório de dados do cluster com os diretórios de backup e de ensaio.

Em Docker, monte um volume persistente dedicado em `/backups` e um local temporário separado em `/tmp`. Configure `EDY_BACKUP_DIR=/backups` e `EDY_BACKUP_WORK_DIR=/tmp/edy-verify`. O usuário do contêiner precisa de leitura, escrita e travessia nos dois diretórios. A raiz somente para leitura impede gravar uma falsa cópia local quando o volume esperado não for montado. O aplicativo não reconhece o dispositivo físico. Teste os pontos de montagem e o espaço livre no ambiente de implantação. Reserve memória para o JSON completo e para o banco independente, além do espaço em disco da cópia e da restauração. Monitore duração e capacidade antes de definir frequência e retenção.

## Sinal de sucesso

Cada execução aloca uma pasta exclusiva `edy-<instante UTC>-<sufixo>`. O arquivo `backup.json` reúne estado das filiais configuradas, revisões, histórico de repetição de comandos e evidências anexadas. A soma SHA-256 detecta alterações no conteúdo. Ela não autentica a origem e não criptografa o arquivo.

1. Exportar sob transação e verificar as projeções de estoque e financeiro.
2. Reler o JSON e conferir a soma contra o valor da exportação.
3. Restaurar em banco PGlite novo, fechar, reabrir em modo de origem e comparar o conteúdo completo, inclusive anexos e histórico.
4. Remover apenas o ensaio criado pelo ciclo, depois de conferir diretório, identidade e marcador privado. Se houver mudança de identidade, interromper e preservar os arquivos para revisão.
5. Publicar `verified.json` por renomeação no mesmo diretório e devolver o comprovante em JSON na saída padrão. Ele contém horário de início e fim, soma, bytes, filiais e comandos registrados.

Aceite somente ciclos com código de saída zero, comprovante final contendo `verified: true` e arquivo de cópia correspondente. Em erro, o processo devolve código diferente de zero. Pasta sem comprovante, arquivo parcial, origem em uso, espaço insuficiente ou volume sem permissão exigem investigação. Preserve a última cópia aprovada e alerte o responsável se não houver ciclo recente. Os arquivos de backup não são removidos pelo comando. Uma interrupção abrupta pode deixar um ensaio incompleto para análise manual.

## Recuperação manual

Para exportar sem ensaio automático e restaurar em pasta local inédita:

```sh
node server/backup.ts export data/copia-01.json
node server/backup.ts restore data/copia-01.json data/restauracao-01
```

Para recuperar um ciclo automático, substitua `data/copia-01.json` pelo caminho do seu `backup.json`. Confira a origem, a versão, o modo e a configuração de filiais, incluindo nomes e ordem. A restauração cria um banco PGlite isolado e não sobrescreve destino existente. Para inspecioná-lo, inicie uma instância isolada com `EDY_DATA_DIR` apontando para a nova pasta e sem `EDY_DATABASE_URL`. Antes da retomada, confira usuários autorizados, pedidos, saldos, anexos, pendências, pagamentos e idempotência. Desative saídas externas até reconciliar protocolos. Não substitua o cluster PostgreSQL com o resultado de um ensaio.

Mantenha cópias protegidas fora do servidor, política de acesso e retenção, configuração de acesso versionada em local seguro, segredos no cofre e recuperação nativa do provedor PostgreSQL. O ciclo lógico cobre apenas as filiais da aplicação configuradas para o modo ativo. Não inclui credenciais, configuração OIDC, outros bancos ou recuperação contínua do cluster. Registre em ensaios periódicos o último instante recuperado e o tempo até a operação voltar.

## Regressão local

`node --test tests/backup.test.ts` usa bancos sintéticos em pastas exclusivas de `.cache`. Exercita cópia com JPEG, quatro filiais, releitura, repetição do mesmo comando, adulteração, uso concorrente e diretórios incompatíveis. Os testes não acessam o banco do operador.
