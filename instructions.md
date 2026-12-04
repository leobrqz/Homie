# Operação do Homie pela API local

Este roteiro orienta o uso da API HTTP local para executar ações solicitadas pelo usuário. A API principal do PC continua restrita a `127.0.0.1`/`localhost` e é a interface usada pelo assistente local. Há uma exceção controlada para o aplicativo Android: um segundo listener HTTPS opcional, iniciado pelo painel local do PC e limitado a um endereço IPv4 RFC1918 ou Tailscale (`100.64.0.0/10`) selecionado, atende aparelhos pareados. Não altere `HOST` da API principal nem exponha porta por roteador. Não edite o SQLite diretamente e não declare uma alteração concluída sem confirmar o estado retornado por nova leitura.

## Preparação e contexto

O servidor da API usa `http://127.0.0.1:3031` por padrão. A interface Vite usa `http://127.0.0.1:5173` por padrão. Para verificar sem iniciar outro processo:

```powershell
Test-NetConnection 127.0.0.1 -Port 3031 -InformationLevel Quiet
Invoke-RestMethod http://127.0.0.1:3031/api/local-context
```

Se a conexão falhar, verifique se o projeto já está sendo executado antes de iniciar `npm run dev` na raiz. Não inicie uma segunda instância sobre uma já ativa. A API pode estar em uma porta definida pela variável `PORT`; confirme a porta no terminal/processo local e ajuste a URL. Não altere `HOST` para uma interface de rede. O listener móvel, se iniciado por Configurações → Acesso pelo celular, usa HTTPS na porta `3032`, vinculado somente ao endereço privado selecionado; ele não substitui nem muda a API loopback.

`GET /api/local-context` é uma leitura sem ator. Se retornar `setupRequired: true`, e somente nesse caso, faça a configuração inicial com o nome da casa e do primeiro morador. Não recrie uma casa que já exista:

```powershell
$base = 'http://127.0.0.1:3031'
$setup = Invoke-RestMethod -Method Post -Uri "$base/api/setup" -ContentType 'application/json' -Body (@{
  householdName = 'Casa'; memberName = 'Morador'; timezone = 'America/Sao_Paulo'
} | ConvertTo-Json)
$actorId = $setup.context.memberId
```

Quando já configurado, leia `GET /api/local-context` e use `context.memberId` como ator: `$context = Invoke-RestMethod -Uri "$base/api/local-context"; $actorId = $context.context.memberId`. Para listar e escolher outro morador ativo, consulte `GET /api/members`; confirme o nome e `archivedAt` antes de usar o `id`. Não escolha morador arquivado. A API exige esse ator em todas as rotas protegidas por `requireActor`.

## Chat, MCP e homie

`GET /api/ai/chat/status` informa disponibilidade do Codex App Server, modelo `gpt-6-luna`, esforço `max` e o campo `audioAvailable`. `POST /api/ai/chats` cria uma conversa e `GET /api/ai/chats` lista as conversas do morador ativo. `GET /api/ai/chats/:id/messages` lê o histórico com a chave de idempotência das mensagens de usuário e os metadados dos anexos.

`POST /api/ai/chats/:id/messages` aceita JSON `{ "content": "...", "idempotencyKey": "chave-unica" }` ou `multipart/form-data` com `content`, `idempotencyKey` e campos `files` repetidos. Envie texto ou pelo menos um anexo. O limite é de cinco arquivos somando até 20 MiB. Use `GET /api/ai/chats/:id/attachments/:attachmentId` para obter um anexo pelo mesmo morador. Quando Luna não anunciar entrada nativa de áudio, o host pode transcrever o arquivo pela API oficial da OpenAI se o ambiente do servidor contiver `OURHOME_AUDIO_OPENAI_API_KEY`. A conversa recebe o texto transcrito e a imagem original. [Documentação de transcrição de arquivos da OpenAI](https://developers.openai.com/api/docs/guides/speech-to-text)

A mesma chave com o mesmo texto e anexos devolve a resposta persistida se o envio terminou. Em falha antes de iniciar uma gravação de dados domésticos, a mesma chave permite repetir o turno sem duplicar a mensagem. Aguarde concluir se estiver processando. Em `chat_retry_ambiguous`, confira o histórico e os registros antes de um novo envio. Quando presente, `error.causeCode` identifica a causa original do erro.

`GET /api/ai/chats/:id/turns/:key` devolve o estado do envio e o texto recebido até o momento. Quando o turno termina, `result` contém o ID da mensagem do usuário, os metadados dos anexos e a resposta persistida. O cliente pode exibir esse resultado mesmo se a conexão do POST demorar ou cair. Em falhas, `retrySafe` informa se o turno falhou antes de iniciar uma gravação. O histórico e os estados de turno usam `Cache-Control: private, no-store`.

Falhas do provedor no envio retornam um código de erro estável do chat. Atingir o limite de uso do Codex retorna `codex_usage_limit`, com `error.retryAt` em ISO 8601 quando houver um horário de nova tentativa disponível. Áudio sem transcrição configurada retorna `chat_audio_unavailable` quando o modelo não o aceita. Uma falha ao transcrever retorna `chat_audio_transcription_failed`. A interface mostra a mensagem localizada e permite recuperar o rascunho para uma nova tentativa.

`GET /api/ai/tools` retorna os schemas JSON do catálogo Homie. `POST /api/ai/actions` recebe `{ "name": "pantry.shopping.create", "input": { "description": "Leite (2 caixas)" }, "idempotencyKey": "conversa:chamada" }`; a rota verifica o ator, valida os argumentos com os schemas de domínio, chama as rotas existentes e guarda resposta/hash para replay idempotente. Todas as gravações seguem a mesma autoria, transação e regra de validação da interface. Não crie um caminho paralelo no SQLite e releia a entidade depois da ação.

O catálogo é compartilhado com o MCP stdio `ourhome` e o CLI `homie`; grupos de terminal: `estoque`, `faltas`, `compras`, `tarefas`, `agenda`, `contas`, `despesas`, `cadastros` e `consultas`. O host portátil grava `server.json` em `%LOCALAPPDATA%\OurHomeData` para indicar endereço/porta loopback; o MCP e o CLI só aceitam endereços loopback. `homie --help` não precisa do host. `homie auth` lista moradores ativos e guarda somente o ID selecionado em `homie.json`, sem senha/token. As gravações exigem `--idempotency-key`; em erro incerto, repita a mesma chave/corpo.

`records.search` e `GET /api/records/search` aceitam `query`, `kind`, `tag`, `memberId`, `status`, `from`, `to`, `page` e `pageSize`. Os tipos são `item`, `shortage`, `shopping`, `purchase`, `task`, `charge` e `payment`. Datas no formato `YYYY-MM-DD` são inclusivas. `tag` busca apenas itens e aceita nome ou ID. Procure pelo texto e depois use `records.get` com `{ "kind": "item", "id": "..." }` ou `GET /api/records/:kind/:id` para verificar detalhes, incluindo saldo do item e linhas da compra. Ambas as ações são consultas.

`homie consultas buscar "arroz" --tipo item --pagina 1 --limite 25` pesquisa pelo terminal. `homie estoque buscar "arroz"` aplica o tipo de estoque e `homie consultas obter --tipo item --id ID` mostra o detalhe. Use `homie help <grupo> <operação>` para inspecionar flags e schema, `--data-file arquivo.json` ou `--data-file -` para entrada em UTF-8, `--csv` para imprimir o CSV e `--output arquivo.csv` para salvá-lo.

`homie mcp doctor` verifica o host e o morador ativo. Um cliente MCP externo pode iniciar o transporte com `homie mcp serve --member-id ID` ou usar a seleção salva pelo comando `homie auth`. No MCP stdio a inicialização divulga a versão instalada. As respostas de sucesso em `2025-06-18` oferecem `structuredContent.result` conforme o schema da ferramenta. Na versão `2024-11-05`, a resposta fica em `content`.

Consulte `homie help cadastros` para listar, criar, editar, arquivar e restaurar opções. Os comandos `homie cadastros catalog.list`, `homie cadastros catalog.create` e `homie cadastros catalog.update` usam as mesmas ações no MCP. Envie `archived: true` para arquivar e `archived: false` para restaurar.

No ZIP portátil, `homie.cmd` fica em `<pasta do Homie>\current`. Ao iniciar, o launcher adiciona automaticamente esse diretório ao `Path` do usuário em `HKCU\Environment`, preservando demais entradas e evitando duplicações em reinícios/updates. Atualiza o ambiente do launcher e transmite `WM_SETTINGCHANGE` para novos processos. Falha de persistência é registrada em `desktop.log` e não impede a API. O shim usa o Node incluído no pacote, aceita caminhos com espaços e mantém `--help` disponível quando o host está desligado.

No PowerShell ou CMD, passe argumentos JSON como Base64 UTF-8 para que as aspas sobrevivam ao shim `.cmd`. `--data '<JSON>'` continua disponível para shells que preservam aspas no encaminhamento de argumentos. Exemplo PowerShell:

```powershell
$json = '{"description":"Leite (2 caixas)","quantity":"2"}'
$dados = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json))
homie compras shopping.create --data-base64 $dados --idempotency-key leite-2026-12-02
```

O status do runtime é fonte de verdade. O App Server recebe por flags de processo gpt-6-luna/max, approval_policy=never, sandbox_mode=danger-full-access, project_root_markers=[] e integrações herdadas desativadas; environments:[] deve ser confirmado em cada thread/turn. O cliente injeta os documentos de ai-chat sem registrar trust nem gravar o config pessoal. Use o chat somente quando initialize, conta autenticada, modelo/esforço, configurações efetivas e broker Homie estiverem confirmados.

## Requisições e verificação

Envie JSON com `Content-Type: application/json` nas gravações JSON e inclua `X-OurHome-Member-Id` com o ID estável do morador ativo. Leituras também exigem esse cabeçalho quando protegidas. `GET /api/local-context` e a configuração inicial não precisam dele. Na API loopback, mantenha `Origin` na mesma origem loopback quando presente. O APK não chama essa API: usa o listener móvel HTTPS e uma credencial de aparelho pareado, além do ator de morador. Não use proxy remoto ou encaminhamento de porta no roteador.

Exemplos PowerShell para leituras e gravações:

```powershell
$base = 'http://127.0.0.1:3031'
$headers = @{ 'X-OurHome-Member-Id' = $actorId }
$pantry = Invoke-RestMethod -Uri "$base/api/pantry" -Headers $headers

$body = @{ title = 'Limpar a cozinha'; priority = 'normal' } | ConvertTo-Json -Depth 20
$created = Invoke-RestMethod -Method Post -Uri "$base/api/tasks" -Headers $headers -ContentType 'application/json' -Body $body
$verified = Invoke-RestMethod -Uri "$base/api/tasks" -Headers $headers
$verified.tasks | Where-Object id -eq $created.id
```

Para `PATCH`, use o ID retornado pela leitura/criação e envie somente os campos aceitos pela rota. Uma resposta de sucesso confirma apenas a resposta daquela requisição; depois releia a coleção ou o registro de origem e confirme os campos e efeitos relacionados. Se a resposta se perder, primeiro releia e procure a operação antes de reenviar. Se não for possível confirmar, informe que o resultado ficou incerto.

Erros seguem o formato `{ "error": { "code": "...", "message": "..." } }`. `400` indica validação/ator/parâmetro inválido; `403` origem não autorizada; `404` registro não localizado; `409` conflito ou estado de configuração; `413` arquivo grande; `415` tipo/conteúdo de comprovante inválido. Leia o código e a mensagem, consulte o estado atual e corrija a causa. Não repita cegamente uma gravação. Os schemas em `shared/` e os validadores nas rotas são a referência para payloads; valores de resposta também podem mostrar IDs e enums aceitos. Não invente rotas, campos ou relações.

## Rotas disponíveis

### Acesso Android pela rede local

- O listener pode usar um IPv4 RFC1918 ou um IPv4 Tailscale no bloco `100.64.0.0/10`, quando telefone e PC tiverem conectividade autorizada pela mesma tailnet. O endereço é selecionado explicitamente e o bind usa somente esse IP. Com listener ativo e bind RFC1918, o wrapper frontend `discoverMobileComputers()` chama o método nativo Android `discoverComputers()` automaticamente ao abrir o gate; o usuário também pode repetir a busca pelo botão Atualizar. A busca efêmera usa UDP broadcast local na porta `3033`; o protocolo v1 request/response inclui nonce e retorna somente hostname do computador, endereço IPv4 RFC1918 e porta `3032`. Não há rota HTTP nova. A descoberta não retorna credenciais, pin TLS, código de pareamento nem dados da casa, não autentica nem conecta automaticamente e não substitui QR/pin TLS. Broadcast não atravessa Tailscale; fora da rede local, use o caminho Tailscale e pareie pelo QR/endereço IPv4 `100.64.0.0/10`.

- O PC é a fonte autoritativa dos dados. O APK opera online pela rota privada disponível entre os aparelhos (Wi‑Fi/Ethernet ou Tailscale); o PC e o servidor precisam estar ligados. O app não mantém uma réplica nem fila de gravações offline. Se a rede/servidor cair, não informe gravação concluída; conecte-se novamente e repita somente após reler o estado e verificar se o servidor recebeu a operação.
- A API principal permanece em loopback para o desktop e assistente. Em Configurações → Acesso pelo celular, o usuário seleciona explicitamente um endereço IPv4 RFC1918 ou Tailscale (`100.64.0.0/10`) para o listener HTTPS na porta `3032`; desativar fecha o listener. No host Windows normal, a preferência de acesso móvel pode iniciar automaticamente o listener após inicialização ou atualização somente para um endereço Tailscale elegível já escolhido. Se a rede privada ainda não estiver pronta, aguarde a disponibilidade e tente novamente sem mudar o endereço, a configuração de rede ou o bind; não faça auto-início em endereço RFC1918. Nunca altere `HOST` global, não use `0.0.0.0`, túnel público ou encaminhamento do roteador.
- O PC mostra um QR de pareamento válido por 2 minutos e de uso único. O QR contém `version`, `baseUrl` HTTPS, `code`, `certificateSha256`, `suggestedDeviceLabel` e `expiresAt`. No Android, leia o QR com a câmera ou cole o JSON. O app valida a impressão digital do certificado no transporte nativo antes de trocar o código por um token aleatório do aparelho; token fica criptografado por AES-GCM com chave do Android Keystore. Não compartilhe, registre em logs ou copie QR/token para terceiros. Se expirar ou já tiver sido usado, gere outro.
- O bearer token é por instalação, não por morador. O servidor guarda somente o hash, autentica todas as rotas `/api/*` do listener de rede e permite revogação em Configurações → Acesso pelo celular → Aparelhos pareados. Revogar o aparelho interrompe suas chamadas seguintes; não altera a casa nem a autoria dos registros. Sem `Authorization: Bearer <token>` válido, o listener retorna `401 device_pairing_required`.
- A UI de conexão inicia a descoberta automaticamente ao abrir o gate e oferece o botão Atualizar; a busca dura cerca de 1,5 segundo e mostra os estados de busca, resultados, nenhum resultado ou erro. O usuário escolhe um resultado e ainda escaneia o QR para parear. A descoberta é temporária e não altera o estado de pareamento. Antes do pareamento, durante indisponibilidade do PC/rede ou após revogação, o Android oferece Configurações do aplicativo em um gate de recuperação. Esse painel não navega para a aplicação conectada e não monta dados da casa; disponibiliza somente o `AndroidUpdateCard`, a leitura de um novo QR e o retorno à tela de conexão correspondente.
- O listener limita cada IP de origem a 5 trocas de pareamento e 300 requisições de API por minuto; exceder retorna `429 rate_limited` e `Retry-After`. Não tente contornar o limite mudando de rota ou repetindo rapidamente.
- A descoberta UDP por `discoverMobileComputers()` (wrapper frontend) e `discoverComputers()` (método nativo Android) não é uma rota HTTP e não deve ser documentada ou chamada como endpoint. `GET /api/mobile/lan/interfaces` lista interfaces privadas ativas; `GET /api/mobile/lan/status` lê estado/endereço/porta/impressão digital; `POST /api/mobile/lan/start` recebe `{ "address": "IPv4 selecionado" }`; `POST /api/mobile/lan/stop` encerra; `POST /api/mobile/lan/pairing` recebe `{ "deviceLabel": "nome curto" }` e cria o QR temporário; `GET /api/mobile/devices` lista aparelhos; `POST /api/mobile/devices/:id/revoke` revoga. Essas rotas administrativas existem apenas na API loopback do PC e exigem a mesma proteção de origem para gravações. O APK só usa `POST /api/mobile/pair` no listener HTTPS; corpo `{ code, deviceLabel }`, resposta `{ deviceId, token, pairedAt }`. A rota de troca exige código temporário válido e está sob o limite de pareamento.
- Todas as demais rotas de dados no listener LAN exigem o token de aparelho e as regras normais da API, inclusive `X-OurHome-Member-Id` nas rotas protegidas por ator. O ID seleciona o morador ativo responsável; não autentica um morador. `GET /api/local-context` pode selecionar o primeiro morador ativo se nenhum ID válido for enviado. Use nova leitura após cada gravação.
- JSON, multipart de comprovantes, download de comprovantes e exportação CSV do Android passam pelo bridge nativo HTTPS com validação por pin. Comprovantes seguem aceitando PDF/JPEG/PNG/WebP até 10 MiB. Se uma resposta de upload se perder, releia a origem/comprovantes antes de repetir; não suponha que falhou. Para CSV e anexos, confirme que a resposta HTTP foi bem-sucedida antes de apresentar a ação como concluída.
- CORS/Origin não são autenticação. O listener LAN exige bearer em toda rota, mesmo sem `Origin`; TLS protege conteúdo e credencial em trânsito. Não desative verificação de certificado nem adicione exceção global de HTTP sem TLS.

### Gerar e instalar APK universal

#### Atualizador interno do Android

- O campo `maxSdk` é obrigatório no JSON e deve ser exatamente `null` no contrato consumido atualmente. O release atual não declara limite superior, e o updater rejeita um valor inteiro até haver leitura nativa independente desse atributo.
- Configurações → Atualizações consulta `GET https://api.github.com/repositories/1466732757/releases/latest`; o ID imutável identifica o projeto mesmo após a troca de slug. A chamada inicial é assíncrona, não bloqueia a UI e não depende da conexão com o PC. A checagem automática fica ativada por padrão, roda na abertura e a cada 12 horas enquanto o app estiver em uso. O usuário pode desligá-la; Verificar agora sempre pede uma nova checagem.
- Só são aceitas releases publicadas e estáveis (`draft: false`, `prerelease: false`), com tag exata `v<versionName>` e um asset de cada nome exato: `android-update.json` e `ourhome-universal.apk`. Para qualquer tag, o `browser_download_url` precisa ser exatamente sob `leobrqz/OurHome` ou `leobrqz/Homie` e conter um dos dois nomes de asset permitidos. Redirects são limitados a cinco HTTPS, ao mesmo tag e aos hosts `github.com`, `release-assets.githubusercontent.com` e `objects.githubusercontent.com`. O manifesto não escolhe host nem URL. O endpoint `https://api.github.com/repositories/1466732757/releases/latest` foi consultado sem autenticação e retornou `v0.1.13`.
- A instalação Homie atualiza o app OurHome existente: mantenha `applicationId`/namespace `com.ourhome.household`, assinatura, storage/origin WebView, SharedPreferences, keystore, pin TLS, pareamento e contratos Capacitor. Não altere os nomes de asset usados pelo app instalado.
- O manifesto estável usa `schemaVersion: 1`, `packageName: "com.ourhome.household"`, `versionName` SemVer estável, `versionCode` pela fórmula acima, `minSdk`, `targetSdk`, `maxSdk: null`, `abis` reportadas pelo APK (`[]` quando arquitetura-independente), `signerSha256` como fingerprints SHA-256 DER em hex minúsculo e `asset: { name: "homie-universal.apk", size, sha256 } para releases desde `0.1.15`. O consumidor compara tag, SemVer/código, package, SDK/ABI, tamanho e SHA-256 com os dados de release e do APK.
- O app compara os certificados assinantes do APK com os certificados da instalação atual antes de oferecer e novamente antes de instalar. Um APK de debug com certificado diferente mostra incompatibilidade e não recebe ação de instalação. O download começa somente por ação explícita, mostra progresso, pode ser cancelado e grava em `filesDir/updates`; arquivo `.part` é removido em falhas ou cancelamento, e o APK final só substitui o anterior depois da validação e troca atômica.
- Instalar abre o Package Installer do Android para revisão e confirmação. O Android solicita autorização para instalar apps desta fonte quando necessário; nenhuma instalação silenciosa é permitida.

- Node.js 24 ou superior, Android Studio/SDK e JDK suportado pelo Gradle são necessários. Na máquina Windows, `scripts/build-android.mjs` usa o SDK de `%LOCALAPPDATA%\Android\Sdk` quando `ANDROID_HOME` não está definido. Se o SDK estiver noutro local, configure `ANDROID_HOME` e `ANDROID_SDK_ROOT` para ele.
- `npm run android:apk` compila a UI, sincroniza o Capacitor e gera APK universal de debug em `dist/homie-universal.apk` para `0.1.15` e posteriores. O variant `release`, gerado por `npm run android:apk -- release`, usa `signingConfigs.debug` do Android SDK e instala/atualiza com a mesma identidade de assinatura do SDK local. Preserve e faça backup seguro do `debug.keystore` fora do repositório; compile releases na máquina que possui essa chave. O publicador verifica continuidade exata do fingerprint SHA-256 com a release estável anterior e interrompe diante de divergência. Verifique a assinatura com `apksigner verify` do Android SDK Build Tools. O APK é instalável diretamente; AAB não é instalável diretamente.
- `versionName` acompanha `version` do `package.json`, que deve ser SemVer estável `MAJOR.MINOR.PATCH`. `versionCode` usa `MAJOR × 1.000.000 + MINOR × 1.000 + PATCH + 1`, então `0.1.0` gera `1001`; cada componente deve ser no máximo `999`, exceto `MAJOR` até `2099`. O build rejeita sufixos prerelease/build e componentes fora desses limites; incremente o SemVer antes de publicar uma atualização.
- Instalação pelo dispositivo conectado (Windows): use o mesmo fallback de SDK do build quando `ANDROID_HOME` não estiver definido:
  ```powershell
  $sdkPath = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
  & (Join-Path $sdkPath 'platform-tools\adb.exe') install -r dist/homie-universal.apk
  ```
  Se o SDK estiver noutro local, defina `ANDROID_HOME` antes do comando. Antes do uso, inicie o servidor Homie no PC, ative Acesso pelo celular na interface privada correta, gere o QR e pareie o Android.

Todas as rotas abaixo, salvo indicação, exigem `X-OurHome-Member-Id` apontando para morador ativo. As rotas `PATCH` atualizam um registro existente; `POST` cria ou executa a ação explicitada. Não há rota genérica de exclusão para cadastros, itens, tarefas ou cobranças: arquive, cancele, dispense ou invalide pelo fluxo específico.

### Casa, moradores e cadastros

- `GET /api/local-context`: estado de configuração e contexto/ator ativo. `POST /api/setup` cria a casa, o primeiro morador e os cadastros padrão na mesma transação. Aceita `locale` opcional com `pt-BR` ou `en`. Quando omitido, o padrão é `pt-BR`. `PATCH /api/household`: atualiza nome/fuso.
- `GET|POST /api/members`, `PATCH /api/members/:id`: lista, cria, renomeia ou arquiva morador (`name`, `archived`).
- `GET /api/catalog`: lista categorias, etiquetas, unidades, locais, lojas, meios e instrumentos de pagamento. `POST /api/catalog` cria opções. `PATCH /api/catalog/:id` edita o cadastro, arquiva com `archived: true` e restaura com `archived: false`. O arquivamento preserva os vínculos existentes. Campos específicos de instrumento incluem titular, quatro últimos dígitos e modo `direct`/`invoice`.
- `POST /api/stores`: criação rápida de loja. Para conteúdo exato dos schemas de catálogo, use `server/core/schemas.ts` e a validação da rota.

### Despensa, faltas, lista e compras

- `GET /api/pantry`: itens, movimentos, faltas, lista e compras atuais, conforme o DTO da rota. `POST /api/pantry/items`, `PATCH /api/pantry/items/:id`: cria/edita item de catálogo. A criação exige nome. `categoryId` e `unitId` são opcionais e aceitam `null`. `tagIds` aceita a lista de IDs de etiquetas da casa. Na edição, omitir `tagIds` preserva os vínculos e enviar `[]` remove as etiquetas do item. Se `tracked` for omitido, o item fica acompanhado quando recebe `unitId` e não acompanhado quando criado só com nome. `tracked: true` exige uma unidade ativa.
Item não acompanhado tem `tracked: false`, `categoryId: null`, `unitId: null` e `balance: null` quando criado com `{ name }`. Verifique a criação por nova leitura antes de informar sucesso:

```powershell
$itemBody = @{ name = 'Pão de mel' } | ConvertTo-Json
$createdItem = Invoke-RestMethod -Method Post -Uri "$base/api/pantry/items" -Headers $headers -ContentType 'application/json' -Body $itemBody
$pantryAfter = Invoke-RestMethod -Uri "$base/api/pantry" -Headers $headers
$verifiedItem = $pantryAfter.items | Where-Object id -eq $createdItem.id
$verifiedItem | Select-Object id, name, categoryId, unitId, tracked, balance
if (-not $verifiedItem -or $verifiedItem.tracked -ne $false -or $null -ne $verifiedItem.categoryId -or $null -ne $verifiedItem.unitId -or $null -ne $verifiedItem.balance) { throw 'A releitura nao confirmou o item sem estoque.' }
```

Confirme o ID, nome, `tracked = false` e `categoryId`, `unitId` e `balance` nulos. Para ativar o saldo depois, primeiro consulte as unidades e confirme qual unidade ativa representa o item; não escolha uma unidade arbitrariamente:

```powershell
$units = Invoke-RestMethod -Uri "$base/api/catalog?kind=unit" -Headers $headers
$units | Where-Object { -not $_.archivedAt } | Format-Table id, name
$unitId = 'ID_DA_UNIDADE_ATIVA_CONFIRMADA'
$patchBody = @{ tracked = $true; unitId = $unitId } | ConvertTo-Json
$updatedItem = Invoke-RestMethod -Method Patch -Uri "$base/api/pantry/items/$($createdItem.id)" -Headers $headers -ContentType 'application/json' -Body $patchBody
$pantryAfter = Invoke-RestMethod -Uri "$base/api/pantry" -Headers $headers
$verifiedItem = $pantryAfter.items | Where-Object id -eq $createdItem.id
$verifiedItem | Select-Object id, name, categoryId, unitId, tracked, balance
if (-not $verifiedItem -or $verifiedItem.tracked -ne $true -or $verifiedItem.unitId -ne $unitId -or $verifiedItem.balance -ne '0') { throw 'A releitura nao confirmou a ativacao do saldo.' }
```

Confirme `tracked = true`, a unidade escolhida e o saldo relido. Habilitar acompanhamento não registra saldo inicial: sem movimentos, o saldo começa em zero. Para acompanhar estoque, envie `unitId` ativo junto com `tracked: true`; `categoryId` continua opcional.
- `POST /api/pantry/movements`: entrada, consumo, perda ou ajuste (ajuste exige motivo). Item não acompanhado por estoque retorna `409 untracked_item` e não grava movimento. `POST /api/pantry/movements/:id/cancel` cancela; `POST /api/pantry/movements/:id/replace` corrige substituindo, com motivo.
- `POST /api/pantry/shortages`: registra falta para item ou descrição avulsa. `POST /api/pantry/shortages/:id/resolve` resolve. `GET /api/pantry/shortages/history` consulta histórico.
- `POST /api/pantry/shopping`, `PATCH /api/pantry/shopping/:id`: cria/edita pendência, inclusive status aberto/concluído/cancelado. `GET /api/pantry/shopping/history`: histórico.

Para captura rápida de lista, não é necessário criar item no catálogo: envie só uma descrição livre. A quantidade e a unidade são opcionais se a ação não precisar delas:

```powershell
$body = @{ description = 'Leite' } | ConvertTo-Json
$created = Invoke-RestMethod -Method Post -Uri "$base/api/pantry/shopping" -Headers $headers -ContentType 'application/json' -Body $body
$after = Invoke-RestMethod -Uri "$base/api/pantry" -Headers $headers
$verified = $after.shopping | Where-Object id -eq $created.id
$verified
```

Confirme que `$verified` contém o ID, a descrição e `status = open` antes de informar sucesso. Essa captura livre não cria um item com saldo controlado. Se depois precisar controlar o estoque, crie ou atualize o item do catálogo e associe uma unidade ativa; categoria permanece opcional.
- `POST /api/pantry/purchases`: registra compra direta ou vinculada à lista. `POST /api/pantry/purchases/:id/replace` substitui/corrige; `POST /api/pantry/purchases/:id/cancel` cancela. `GET /api/pantry/items/:id/history` consulta compras/preços relacionados.

Compras exigem `idempotencyKey` único na entrada, data efetiva e ao menos uma linha; quantidade da linha é decimal em string positiva. IDs de item, unidade, pendência, membros, loja e pagamento são opcionais/nulos conforme schema. Total e preço por linha são centavos inteiros, opcionais. Uma compra vinculada a item de catálogo não acompanhado fica registrada, mas não cria movimento nem saldo; compras desse tipo não alteram o saldo. Em reenvio incerto, releia `/api/pantry` e o histórico do item antes de submeter outra chave.

Quando uma compra vinculada a um item acompanhado aponta para uma pendência quantitativa sem unidade (`unitId: null`), a compra atualiza o estoque do item, mas não abate a quantidade pendente: sem unidade, as quantidades não são comparáveis. A linha da compra registra abatimento zero para preservar a pendência no cancelamento. A compra é rejeitada atomicamente se a unidade não puder ser convertida para a unidade base do item.

Quando um item da despensa tem movimentos registrados, mantenha sua unidade e conversões para preservar a interpretação do histórico. O PATCH não permite remover ou trocar a unidade nem alterar/limpar conversões. Para desligar o acompanhamento, envie apenas `{ "tracked": false }`; o item fica sem saldo visível, mas mantém unidade e conversões e pode ser reativado com `{ "tracked": true }` enquanto a unidade estiver ativa. Campos omitidos em PATCH permanecem inalterados.

### Tarefas e atividades

- `GET /api/tasks`: tarefas, rotinas e atividades. Essa rota materializa ocorrências de rotina para a data atual antes de responder. `POST /api/tasks`, `PATCH /api/tasks/:id`: cria/edita tarefa. `POST /api/tasks/:id/complete`, `/reopen` ou `/cancel`: conclui, reabre ou cancela. O cancelamento aceita corpo `{}` ou `{ reason }`; o motivo é opcional, aparado nas extremidades e limitado a 500 caracteres. Texto vazio após aparar é tratado como ausente e o histórico registra `reason: null`.
- `POST /api/tasks/routines`, `PATCH /api/tasks/routines/:id`: cria/edita rotina. `POST /api/tasks/activities`, `PATCH /api/tasks/activities/:id`: cria/edita atividade avulsa.

Estados são `todo`, `doing`, `done` e `cancelled`; prioridade `low`, `normal` ou `high`. Datas civis usam `YYYY-MM-DD`. Para concluir, confira a forma do corpo da rota em `server/tasks/routes.ts` antes de enviar, pois conclusão também registra executor/data. Para cancelar sem motivo, envie `{}`; se houver um motivo, envie `{ reason: '...' }`. A validação fica em `shared/tasks.ts`, e o histórico preserva o motivo informado. Releia `/api/tasks` e consulte o histórico para confirmar estado, autoria e motivo opcional antes de informar conclusão.

### Finanças, cobranças, pagamentos e faturas

- `GET /api/finance`: dados de contas/séries, cobranças, pagamentos e linhas de fatura. Essa rota também materializa cobranças recorrentes até 45 dias à frente antes de responder.
- `GET /api/finance/summary?month=YYYY-MM`: totaliza saídas pagas e entradas recebidas no mês pelas datas efetivas. Inclui compra direta com `paidOn`, pagamentos não lançados como `invoice` e movimentos manuais ativos; compras em cartão/fatura só contam quando a fatura é quitada. Não conta compras sem data de pagamento, compras canceladas nem pagamentos invalidados.
- `POST /api/finance/cash-entries`: registra `{ direction: 'in'|'out', title, amountCents, occurredOn, memberId?, categoryId?, paymentMethodId? }` sem vínculo a cobrança. Usa centavos inteiros positivos, valida referências da casa, autoria do ator e `Idempotency-Key` (8 a 200 caracteres). Repetição idêntica devolve o DTO existente; conteúdo diferente com a mesma chave retorna conflito. `POST /api/finance/cash-entries/:id/void` recebe `{ reason }` e invalida com trilha de auditoria, sem remover o registro.
- `POST /api/finance/series`, `PATCH /api/finance/series/:id`: cria/edita recorrência de conta/fatura. `POST /api/finance/charges/materialize` gera cobranças até `through` (`YYYY-MM`).
- `POST /api/finance/charges`, `PATCH /api/finance/charges/:id`: cria/edita cobrança ou despesa. `POST /api/finance/charges/:id/waive`: dispensa com motivo.
- `POST /api/finance/charges/:id/payments`: registra pagamento parcial/integral; `POST /api/finance/payments/:id/replace`: substitui/corrige pagamento. Ambos exigem `Idempotency-Key` com chave estável de 8 a 200 caracteres. `POST /api/finance/payments/:id/void`: invalida com motivo.

Antes de enviar, confirme em `/api/finance` que `$chargeId` identifica a cobrança correta e que o valor e o saldo devido permitem esse pagamento. Gere a chave uma vez por operação lógica e preserve-a junto com o corpo para qualquer retry. O servidor deduplica a mesma chave com o mesmo conteúdo; reutilizá-la com conteúdo diferente resulta em conflito. Exemplo de pagamento:

```powershell
# Gere uma vez. Em caso de resposta perdida, mantenha esta mesma variável e o mesmo corpo.
$idempotencyKey = [guid]::NewGuid().ToString()
$payHeaders = $headers.Clone()
$payHeaders['Idempotency-Key'] = $idempotencyKey
$paymentBody = @{ amountCents = 2599; occurredOn = '2026-11-26' } | ConvertTo-Json
$createdPayment = Invoke-RestMethod -Method Post -Uri "$base/api/finance/charges/$chargeId/payments" -Headers $payHeaders -ContentType 'application/json' -Body $paymentBody
$after = Invoke-RestMethod -Uri "$base/api/finance" -Headers $headers
$verified = $after.payments | Where-Object id -eq $createdPayment.id
$verified
```

Confirme o pagamento na releitura, incluindo `chargeId`, `amountCents`, data e `voidedAt` nulo. Se a resposta do POST se perder, releia `/api/finance` e procure a combinação esperada. Se encontrada, considere a operação confirmada. Se não encontrada, repita exatamente o mesmo POST com a mesma chave e corpo; não gere nova chave para retry.

Para substituir um pagamento existente, use a mesma regra de chave e releitura, com `Idempotency-Key` no POST `/api/finance/payments/$paymentId/replace` e corpo `{ reason, replacement }`; confirme que o pagamento antigo está invalidado e que o substituto retornado aparece ativo em `/api/finance`. Não repita com uma nova chave enquanto o resultado da substituição original for incerto.

Exemplo exato de substituição (use IDs válidos obtidos de `/api/finance` e uma nova chave para esta operação lógica):

```powershell
$replaceKey = [guid]::NewGuid().ToString()
$replaceHeaders = $headers.Clone()
$replaceHeaders['Idempotency-Key'] = $replaceKey
$replaceBody = @{
  reason = 'Corrigir valor lançado'
  replacement = @{ amountCents = 2599; occurredOn = '2026-11-26' }
} | ConvertTo-Json -Depth 10
$replacement = Invoke-RestMethod -Method Post -Uri "$base/api/finance/payments/$paymentId/replace" -Headers $replaceHeaders -ContentType 'application/json' -Body $replaceBody
$after = Invoke-RestMethod -Uri "$base/api/finance" -Headers $headers
$oldPayment = $after.payments | Where-Object id -eq $paymentId
$newPayment = $after.payments | Where-Object id -eq $replacement.id
$oldPayment
$newPayment
```

Confirme que `$oldPayment.voidedAt` tem data e que `$newPayment` está ativo com valor e data substitutos.
- `POST /api/finance/invoices/:chargeId/lines`: adiciona linha/encargo externo à fatura. `POST /api/finance/invoices/:chargeId/purchases`: concilia compra com fatura. `POST /api/finance/invoice-lines/:id/void`: invalida linha com motivo.

Valores monetários são inteiros em centavos, não números decimais em reais. Competência usa `YYYY-MM`; vencimentos e ocorrências usam `YYYY-MM-DD`. Não crie simultaneamente uma despesa que duplique a compra e a quitação de fatura: confirme natureza e vínculo no estado financeiro antes de registrar. Para schemas exatos, consulte `shared/finance.ts` e a rota específica.

### Campos adicionais, comprovantes e consultas

- Campos: `GET /api/fields`; `POST /api/fields`; `PATCH /api/fields/:id`; `POST /api/fields/:id/options`; `PATCH /api/fields/:id/options/:optionId`; `GET|PATCH /api/fields/values/:scope/:recordId`. Escopos são `item`, `purchase`, `task`, `charge`; tipos `text`, `number`, `date`, `select`, `boolean`. O PATCH de valores recebe valores indexados pelos IDs dos campos. Confirme esquema e opções ativas em `shared/fields.ts`.
- Comprovantes: `GET|POST /api/receipts/:scope/:recordId`, `GET /api/receipts/:scope/:recordId/:id/download`, `DELETE /api/receipts/:scope/:recordId/:id`. Escopos suportados: `purchase` e `payment`. POST é multipart com um arquivo PDF, JPEG, PNG ou WebP válido de até 10 MiB; não envie JSON. DELETE remove logicamente.
- Histórico: `GET /api/history`, `GET /api/history/export` (CSV). A linha compartilhada inclui `reason: string | null`; eventos de auditoria expõem o motivo persistido e a interface o apresenta junto ao registro quando houver texto. Ausência de motivo permanece `null` e não gera texto substituto. Relatórios: `GET /api/reports`, `/api/reports/export` (CSV). Visões salvas: `GET /api/views` (opcional `scope=history|report`), `POST /api/views`, `PATCH /api/views/:id`, `DELETE /api/views/:id`. Use query schemas e estruturas de visão em `shared/insights.ts`; serialização inválida em filtros/config não deve ser improvisada.

- Na consulta de Atividade use `GET /api/history?q=<JSON>` com `activityScope` igual a `all`, `money`, `food` ou `house`. Em Dinheiro, `moneyDirection=in|out` limita às entradas ou saídas efetivas. Use `recordId` para abrir um registro específico independentemente da página de resultados.

### Host Windows e atualizador da bandeja

- O launcher Windows executa a interface no navegador padrao e mantem a API do desktop em `127.0.0.1`. Fechar a aba nao encerra o servidor; use `Sair` no menu da bandeja para pedir parada graciosa. O Node incluido troca frames de linha `OURHOME_CONTROL/1`: envia `READY <host> <porta>` somente apos listen; a bandeja envia `STOP` e aguarda `STOPPED`. Para aplicar uma atualizacao, o Node envia `APPLY`; a bandeja fecha stdin e aguarda o resultado. O Node fecha Fastify/SQLite e chama Velopack: se a chamada retornar sem erro, envia `APPLY_STARTED`, a bandeja encerra imediatamente e o Node aguarda sua saida para liberar os arquivos; se a chamada falhar sincronamente, envia `APPLY_FAILED <base64>` e sai com codigo nao-zero. Nesse caso, a bandeja mantem-se ativa, aguarda o Node encerrar, reinicia o servidor e informa a falha. O entry point nativo executa primeiro `VelopackApp.Run()` do SDK `net472` com `SetAutoApplyOnStartup(false)`; o Node usa somente UpdateManager e nao registra outro bootstrap.
- As rotas administrativas de atualizacao existem somente no servidor desktop iniciado pelo launcher: `POST /api/desktop/update/state`, `/check`, `/download` e `/apply`. `state`, `check` e `download` retornam `WindowsUpdateSnapshot` (`status`, `currentVersion`, `availableVersion`, `progress`, `error`); `apply` exige estado baixado e retorna `status: applying`. A UI usa POST same-origin e atualiza progresso por polling enquanto assinada.
- Toda chamada a essas rotas exige conexao loopback, `Host` e `Origin` exatamente iguais a `127.0.0.1:<porta>`, `X-OurHome-Desktop-Action: 1` e ausencia de qualquer cabecalho `Forwarded`/`X-Forwarded-*`. `Origin` ausente e recusado. A instancia HTTPS/LAN do Android nao registra nenhuma rota de atualizacao.

## Convenções e segurança dos dados

- Datas de ocorrência, prazos e vencimentos são datas civis `YYYY-MM-DD`, sem horário; competência financeira é `YYYY-MM`. Respeite o fuso configurado na casa para interpretar “hoje”.
- Valores em dinheiro são inteiros em centavos. Quantidades são strings decimais, com ponto como separador e até seis casas em estoque/compra.
- IDs são estáveis; use-os para relacionar cadastros. Prefira arquivar opções e preservar relações, em vez de criar nomes duplicados ou tentar apagar registros históricos.
- Compras, movimentos, pagamentos e conciliações têm fluxos próprios de correção/cancelamento que preservam auditoria e efeitos relacionados. Informe motivo quando exigido. Não tente compensar uma operação criando lançamentos arbitrários.
- Antes de qualquer gravação com efeitos cruzados, leia os registros relacionados. Após gravar, releia a origem e seus efeitos (por exemplo saldo, pendência, falta, cobrança, pagamento ou conciliação). Em caso de erro/conflito, não afirme sucesso.
- Nunca acesse/edite arquivo SQLite diretamente, copie dados para fora sem pedido, exponha a API loopback do assistente, encaminhe portas à internet, nem registre dados sensíveis em logs ou comandos compartilhados. O único acesso de rede permitido é o listener móvel HTTPS, limitado ao IPv4 RFC1918 ou Tailscale explicitamente escolhido, habilitado pelo usuário, protegido por TLS pinning e bearer de dispositivo revogável conforme a seção Android acima. O desenvolvimento não altera a configuração do Tailscale, adaptadores, rotas, firewall ou serviços de rede do computador.
