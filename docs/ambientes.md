# Ambientes do EDY Enterprise

O mesmo pacote atende desenvolvimento, homologação e produção. Configure as variáveis no processo do serviço. A seleção do ambiente é independente de `NODE_ENV`. Quando `EDY_ENV` é omitida, o serviço assume desenvolvimento. Defina o ambiente explicitamente no manifesto de cada implantação.

## Matriz de configuração

| Controle | Desenvolvimento | Homologação | Produção |
| --- | --- | --- | --- |
| `EDY_ENV` | `development` | `staging` | `production` |
| `EDY_MODE` | `demo` por padrão ou `oidc` | `oidc` obrigatório | `oidc` obrigatório |
| Banco | PGlite local ou PostgreSQL dedicado | PostgreSQL exclusivo de homologação | PostgreSQL exclusivo de produção |
| Identidade | Perfis fictícios no modo demo ou OIDC de teste | Cliente OIDC de homologação | Cliente OIDC de produção |
| `EDY_SIMULATOR=1` | Apenas na demonstração | Proibido | Proibido |
| Dados | Sintéticos | Sintéticos de homologação | Dados autorizados após aceite |
| `EDY_HOST` | Padrão `127.0.0.1` | Padrão `127.0.0.1` | Padrão `127.0.0.1` |

O modo demo permite trocar de usuário livremente. Mantenha a demonstração acessível apenas no computador local. A alternativa `EDY_HOST=0.0.0.0` vincula o processo a todas as interfaces IPv4. Em contêineres, restrinja a exposição da porta ao proxy autorizado. O endereço de escuta é diferente de `EDY_ORIGIN`, que representa a origem HTTPS usada pelo navegador. No pacote com Node a porta padrão é 3281. A porta interna do contêiner é 3276 e pode ser definida com `PORT`.

## Variáveis do serviço

| Variável | Valor esperado |
| --- | --- |
| `EDY_DATABASE_URL` ou `EDY_DATABASE_URL_FILE` | URL completa com esquema `postgres://` ou `postgresql://`. Use banco UTF-8 e usuário de aplicação sem SUPERUSER nem BYPASSRLS. |
| `EDY_DATA_DIR` | Diretório exclusivo de PGlite para desenvolvimento. O valor `:memory:` descarta o estado após encerrar. Não supre o requisito de PostgreSQL de homologação e produção. |
| `EDY_ORIGIN` | Origem HTTPS pública do aplicativo, sem caminho. Por exemplo, `https://erp-hml.example.invalid`. |
| `EDY_OIDC_ISSUER` | Emissor HTTPS informado pelo provedor de identidade. |
| `EDY_OIDC_CLIENT_ID` | Identificador do cliente OIDC desse ambiente. |
| `EDY_OIDC_SECRET` ou `EDY_OIDC_SECRET_FILE` | Segredo do cliente OIDC do ambiente. |
| `EDY_ACCESS_FILE` | Caminho do JSON de empresas, filiais e vínculos nominais, conforme [guia da plataforma](plataforma.md). |
| `EDY_MFA_ACR` | Opcional. Declaração de nível de autenticação acordada com o provedor para perfis críticos. Sem esse valor, conferir que o provedor fornece `mfa` em `amr`. |

Para cada opção com sufixo `_FILE`, forneça somente uma das duas fontes. O nome com sufixo recebe o caminho de um arquivo legível pelo serviço. O arquivo contém apenas o valor em texto UTF-8, sem nome de variável e sem aspas. Uma quebra de linha final é aceita. Use arquivos privados montados em tempo de execução, separados por ambiente e fora do pacote distribuído. Mantenha os segredos fora do histórico do terminal, do repositório, das capturas e dos registros de suporte. Reinicie o serviço após trocar os valores.

## Validação antes de promover uma versão

1. Execute `node --test tests/environments.test.ts tests/oidc.test.ts` no diretório `release` com as dependências instaladas. O primeiro arquivo testa o contrato de configuração. O segundo testa o ciclo OIDC com resposta simulada do provedor.
2. Confirme no manifesto o ambiente, o isolamento do banco, a origem e a identidade do cliente. Registre no provedor a origem seguida de `/api/v1/oidc/callback`. Configure o proxy para preservar o Host.
3. Na homologação autorizada, verifique se `GET /api/v1/session` devolve `demo: false` e uma lista vazia de perfis de demonstração. Confirme login, segundo fator, troca de filial autorizada, revogação e saída com contas de teste.
4. Valide gravações e restauração em banco isolado. Use `EDY_TEST_DATABASE_URL` apenas nos testes de PostgreSQL com cluster descartável. Registre versão, ambiente, resultado, responsável e evidência sem credenciais.
5. Antes do corte, confirme a última recuperação ensaiada e a versão estável para reversão. Se faltar a configuração exigida, corrija o ambiente mantendo o serviço indisponível até validar novamente. Evite habilitar a demonstração como contingência.

Os testes locais não comprovam a conectividade do provedor corporativo, o certificado HTTPS, o isolamento de rede, a disponibilidade do banco remoto ou a autorização de produção.
