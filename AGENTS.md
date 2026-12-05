# Instruções do repositório

## Documentação e escopo

- Registre neste `AGENTS.md` toda orientação do usuário sobre código, repositório, boas práticas e forma de trabalho.
- Mantenha `spec.md` como fonte de verdade do produto. Atualize a seção correspondente sempre que o usuário solicitar a inclusão, alteração ou remoção de um requisito.
- Todo arquivo `.md` descreve exclusivamente o estado vigente. Atualize os trechos afetados no lugar, retire o conteúdo substituído e mantenha o histórico de alterações no Git.
- Inicie a implementação do aplicativo somente com ordem explícita do usuário.
- Antes de interagir com a API do aplicativo ou mantê-la, leia `instructions.md`. Mantenha esse roteiro atualizado sempre que rotas, schemas ou convenções da API mudarem.
- Faça checkpoints focados de commit e push em `main` para evitar perda de trabalho. Faça stage somente dos arquivos intencionais do projeto; exclua SQLite, `.env` e segredos. Evite cerimônia excessiva de branches e diffs. Uma instrução explícita para não fazer commit/push em uma tarefa específica prevalece para essa tarefa.

## Orquestração de código

- O agente principal é sempre o orquestrador em trabalhos de código. Cabe a ele definir o plano, os contratos entre módulos e os critérios de aceite, distribuir tarefas, acompanhar dependências e validar a entrega.
- Toda escrita ou alteração de código é responsabilidade exclusiva dos subagentes implementadores, incluindo configurações, scripts, migrações, testes e correções.
- Use subagentes nativos do Codex com o modelo Luna na implementação e na revisão. Mantenha no máximo quatro subagentes simultâneos, dentro da capacidade da sessão. Qualquer substituição do modelo exige autorização do usuário.
- Designe subagentes revisores distintos dos implementadores. A revisão deve examinar as alterações efetivas e verificar aderência à especificação, clareza, integridade dos dados, regressões e validação dos fluxos afetados.
- Confira a entrega integrada e os resultados das verificações pertinentes, como análise estática, compilação, testes e uso do aplicativo. Delegue a correção dos achados procedentes e verifique a resolução antes de concluir.

## Engenharia e interface

- Use React, Vite, Tailwind CSS e TypeScript em modo estrito. Organize o código por domínio e mantenha fronteiras claras entre interface, regras de negócio e persistência. Reutilize a lógica existente e escolha bibliotecas mantidas e adequadas ao problema.
- Mantenha toda a interface em português do Brasil e inglês com `i18next`/`react-i18next`. Use chaves por namespace, com traduções em `src/i18n/locales/en/{common,errors,home,pantry,tasks,finance,agenda,insights,receipts,mobile,settings,setup,updates}.json` e `src/i18n/locales/pt-BR/{common,errors,home,pantry,tasks,finance,agenda,insights,receipts,mobile,settings,setup,updates}.json`. Preserve a paridade de chaves e revise texto, acessibilidade, tooltips, filtros, gráficos, erros por código e estados de atualização nos dois idiomas. O idioma salvo em `localStorage` (`ourhome.language`) é independente da conta e da casa; instalações existentes usam `pt-BR` até uma escolha explícita. Após a configuração inicial, a preferência fica em Configurações → Geral; mantenha o acesso ao seletor no setup e no pareamento antes da conexão. Use `getAppLocale()` para datas e números, e mantenha teste para troca de idioma com o componente montado.
- Use cadastros editáveis para as opções de domínio. Derive seletores, filtros e agrupamentos desses cadastros e mantenha vínculos por identificadores estáveis.
- Valide dados nas fronteiras e mantenha migrações versionadas. Preserve dados existentes, garanta consistência nas operações que afetam vários registros e trate reenvios e concorrência nos fluxos que possam duplicar efeitos.
- Trabalhe com diligência até concluir o escopo. Investigue falhas até a causa, implemente correções sustentáveis e rejeite gambiarras e validações superficiais.
- Priorize testes que verifiquem comportamento e efeitos observáveis. Em casos negativos, confira a causa da falha. Consolide verificações duplicadas e use os artefatos produzidos para verificar os contratos de release.
- Execute builds e testes no checkout compartilhado atual; não crie worktrees ou clones para essas tarefas sem pedido explícito. Preserve os processos `npm run dev` do usuário: não os inicie, pare ou reinicie em nome dele.
- Mantenha a interface profissional, limpa e acessível, com a clareza do Linear como referência e identidade visual própria. A navegação de Configurações usa grupos claros, ícones de dimensões consistentes alinhados aos rótulos, estado ativo e foco visível, também em telas estreitas. Inclua textos e estados que apoiem a navegação, a decisão ou a execução de uma tarefa. Elimine ornamentos gratuitos, textos genéricos e mensagens de infraestrutura como `Servidor ligado`.

- O chat Codex usa o App Server oficial autenticado existente, iniciado com cwd em ai-chat, GPT-6 Luna Max, approval_policy=never, sandbox_mode=danger-full-access e environments:[] por thread/turn. Passe somente MCP dinâmico tipado do OurHome; não grave trust nem configuração no perfil pessoal. Separe lista, cache e autorização das conversas pelo morador ativo. O produto não exige isolamento do processo Windows.

## Integridade do ambiente local

- O launcher Windows registra automaticamente a pasta `current` do pacote no Path do usuário, de forma idempotente, sem admin, preservando entradas existentes e notificando processos Windows. Falhas devem ser registradas sem impedir a API; valide Path/registro usando armazenamento de teste, sem alterar o Path persistente real.

- Preserve a configuração de rede do computador durante desenvolvimento, revisão e validação: não altere, reinicie, desative ou inspecione Tailscale, adaptadores, rotas, firewall ou serviços de rede. O código trata endereços Tailscale somente como dados fornecidos pela API do sistema e mantém o listener limitado ao endereço explicitamente escolhido.
- Use o Playwright local em modo headless, com uma sessão separada do navegador, para validar o layout, a navegação e os formulários do Homie em desktop e em viewport móvel. Capture screenshots para registrar problemas de interface e use dados de teste nos fluxos com gravação. Mantenha os testes automatizados do aplicativo e da API e execute testes de rede no host Windows isolado.
- **Não use emulador Android no Homie.** Valide o APK e as integrações nativas, como câmera, pareamento por QR, descoberta na rede e atualização do APK, exclusivamente em um Android físico pareado na rede privada selecionada. Quando o aparelho estiver indisponível, avance com as verificações web e de API e registre a validação física pendente.

## Versionamento e releases

- Siga o procedimento atual em `docs/releasing.md` para gerar e publicar releases integradas Android/Windows no GitHub.
- Reaproveite o lint e os testes já concluídos para o mesmo código em releases com alterações de versão ou metadados. Use `-SkipVerifiedChecks` e valide os pacotes gerados.
- Use a versão SemVer estável de `package.json` como fonte do `versionName`; mantenha a fórmula e os limites de `versionCode` descritos no guia de release.
- O app Android se apresenta como Homie e mantém `applicationId`/namespace `com.ourhome.household`, assinatura, storage WebView/origin, preferências, keystore, pin TLS, pareamento e contratos Capacitor. O cliente desde `0.1.15` exige os assets `homie-universal.apk` e `android-update.json`; o publisher usa `ourhome-universal.apk` até `0.1.14` ao conferir a release estável anterior. Para qualquer tag estável, aceite somente URLs exatas do APK correspondente à versão e do catálogo sob `leobrqz/OurHome` ou `leobrqz/Homie`; redirects ficam limitados ao mesmo tag, ao APK e catálogo previstos para essa versão e aos hosts confiáveis. Consulte releases por `https://api.github.com/repositories/1466732757/releases/latest`. Leia e teste essa política ao alterar o updater.
- Para Android, distribua somente o APK universal `release`, assinado com `signingConfigs.debug` do Android SDK. Preserve e faça backup seguro do `debug.keystore` fora do repositório, pois ele define a identidade das releases. Windows usa o ZIP portátil x64 e artefatos Velopack integrados, sem certificado externo. Nunca inclua keystore no Git, logs, notas ou artefatos.
- Gere releases integradas Android/Windows com `scripts/build-release.ps1` usando o `node_modules` existente; o build nao exige estado Git limpo/sincronizado nem reinstala dependencias. O host Windows usa launcher nativo de bandeja, navegador padrao e Node incluido, sem Electron/Chromium no pacote; o ZIP comprimido nao pode exceder 60 MiB. O build exige Node x64, .NET SDK 8 para VPK e o csc/referencias .NET Framework 4 disponiveis no Windows de build. O launcher referencia Velopack `net472` na mesma versao do VPK, executa `VelopackApp.Run()` com aplicacao automatica desabilitada e deixa check/download/apply explicitos na UI. O Windows 10/11 suportado fornece CLR/WinForms 4 como componente do sistema, sem runtime adicional. Valide APK, manifesto, ZIP, pacote/feed Velopack e checksums em `dist`.
- Limpe somente o staging temporário do Windows em `dist/windows-host`; mantenha os artefatos validados em `dist`.
- O publicador deve validar a árvore limpa em `main`, a versão/tag, assinatura, continuidade do certificado, checksum e os bytes baixados antes de tornar uma release pública.
- A validação e simulação são o padrão. Use a opção explícita `-Publish` somente quando o usuário solicitar a publicação da release.
- Mantenha as notas de lançamento fora do repositório; arquivos Markdown versionados descrevem apenas o procedimento e estado vigentes.
