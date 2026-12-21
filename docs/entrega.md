# Entrega reproduzível

Execute `npm ci` e `npm run verify` na pasta que contém o Dockerfile. O comando `npm run delivery` requer Docker com Compose e executa a implantação de teste local, cria chaves aleatórias em `.cache/compose` caso não existam, compila a imagem, aguarda a prontidão, testa autorização e executa uma cópia com ensaio de restauração. Preserve as chaves junto ao volume em local restrito. Não publique a pasta de trabalho.

Acesse http://127.0.0.1:3280/ na própria máquina. O PostgreSQL 18 está em uma rede interna, sem porta publicada. O papel da aplicação é proprietário da base e não pode ignorar RLS. A porta 3276 segue disponível para a instalação anterior. Para trocar a porta do laboratório, defina `EDY_PORT` antes da implantação.

Para manter cópias automáticas enquanto o laboratório roda, use `docker compose --profile ops up -d backup`. O intervalo padrão é de 60 minutos entre ciclos. Os arquivos ficam no volume archive. Mantenha cópia externa protegida e defina retenção própria. O serviço termina com erro se o ciclo falhar. Consulte `docker compose logs backup` e `docs/backups.md`. Para pausar, use `docker compose --profile ops stop`. Para recriar contêineres conservando os volumes, use `docker compose --profile ops down` e volte a executar a entrega.

O fluxo em `.github/workflows/verify.yml` permite executar em repositório com a pasta release ou apenas a distribuição. No executor descartável, o pipeline valida o projeto e produz uma imagem identificada pelo commit. A execução remota requer o repositório publicado e o Actions habilitado. O fluxo local não transfere código ou dados ao GitHub. A imagem contém o aplicativo sem os dados e segredos do laboratório.

Em homologação e produção use os parâmetros de `docs/ambientes.md`, imagem validada, bancos exclusivos, proxy HTTPS e configuração privada. O Compose entregue inicia o laboratório com dados sintéticos. Não o exponha à internet. Guarde a imagem anterior antes de promover. Para reversão, pause as escritas, confira a compatibilidade das migrações e dos eventos e recupere o ambiente anterior em uma instância isolada antes de redirecionar o tráfego. Não faça downgrade do esquema no banco ativo.

## Fila e carga
O comando `docker compose --profile worker up -d worker` ativa o processo separado de simulação. Para interromper, use `docker compose --profile worker stop worker`. O trabalhador usa PostgreSQL em desenvolvimento com EDY_SIMULATOR=1. Não habilite simultaneamente a simulação do servidor. Para testar o PostgreSQL isolado com os testes de domínio, disputa e carga, use `node infra/check-postgres.mjs`. Ele cria um contêiner descartável com porta local aleatória, inicia a base com credenciais locais e o encerra após os testes.
