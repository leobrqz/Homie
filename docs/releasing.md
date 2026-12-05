# Builds e releases do Homie

Uma release estável integra o APK Android universal e o host desktop Windows x64. A versão SemVer estável em `package.json` define o `versionName` Android, a versão Velopack Windows e a tag `vMAJOR.MINOR.PATCH`. Os artefatos devem corresponder ao mesmo commit enviado de `main`.

## Assinatura e identidade

Não é necessária chave privada nem certificado de assinatura externo. O APK `release` usa `signingConfigs.debug` e o `debug.keystore` do Android SDK local (normalmente `%USERPROFILE%\.android\debug.keystore`); preserve o arquivo e mantenha backup seguro fora do repositório para conservar a identidade entre versões. O Windows x64 não usa assinatura Authenticode.

O publicador verifica continuidade do fingerprint SHA-256 Android. Na primeira publicação, informe `OURHOME_ANDROID_SIGNER_SHA256` com o fingerprint confiável; esse valor é uma referência pública de integridade, não uma chave de assinatura. Não regenere o `debug.keystore` nem o inclua no Git, logs, notas ou artefatos.

O host consulta o feed Velopack estatico em `https://github.com/leobrqz/Homie/releases/latest/download/` com PackageId `ourhome` e canal `win-x64`, usando a biblioteca Velopack incluida. As atualizacoes sao coordenadas entre o launcher da bandeja e o processo Node para que a API/SQLite fechem antes do apply e a versao atual reinicie.

## Versionamento

Defina a versão estável `MAJOR.MINOR.PATCH` em `package.json`, sem zeros à esquerda. O `versionCode` Android é `MAJOR × 1.000.000 + MINOR × 1.000 + PATCH + 1`; `MAJOR` deve ser no máximo 2099, e `MINOR` e `PATCH`, no máximo 999. As tags usam `vMAJOR.MINOR.PATCH`. O publicador recusa rollback, repetição de versão publicada e tags que apontem para outro commit.

## Pré-requisitos e build

Execute em Windows 10/11 x64 com PowerShell 5.1 ou mais recente, Node.js 24 x64, .NET SDK 8, o compilador e referencias .NET Framework 4 em `%WINDIR%\Microsoft.NET\Framework64\v4.0.30319`, Git, Java, Android SDK build-tools e GitHub CLI (`gh`). O computador de build usa `csc.exe` e as referencias WinForms/Drawing ja presentes no framework do Windows; o host usa o CLR 4 e WinForms fornecidos como componentes do Windows 10/11, sem runtime adicional baixado. O SDK Android local deve ter o `debug.keystore` usado para assinar as releases. O build restaura Velopack `net472` e Newtonsoft.Json em staging local descartavel, sem instalacao global.

```powershell
powershell -NoProfile -File scripts/build-release.ps1 -ValidateOnly
powershell -NoProfile -File scripts/build-release.ps1
powershell -NoProfile -File scripts/build-release.ps1 -SkipVerifiedChecks
```

Use `-SkipVerifiedChecks` quando o lint e os testes pertinentes já passaram no código da aplicação e as alterações seguintes se limitam aos metadados da release, como o número da versão. A opção reaproveita a verificação anterior e mantém a compilação, o smoke do host Windows e as validações de versão, assinatura, pacotes e checksums. O comando padrão executa todas as verificações.

`build-release.ps1` compila o estado atual do checkout, incluindo alteracoes nao commitadas, usando o `node_modules` existente. Nao exige estado Git limpo ou sincronizado, nao cria worktree, nao reinstala dependencias e nao para nem reinicia um `npm run dev` ativo. Executa lint, testes, build do APK universal `release` e do host Windows x64. O pacote Windows usa launcher nativo de bandeja, navegador padrao e runtime Node incluido, sem Electron/Chromium ou Node global; o host espera READY e healthcheck da API/UI antes de abrir o navegador. O launcher compila contra Velopack `net472` fixado na mesma versao do CLI, executa hooks do pacote com `SetAutoApplyOnStartup(false)` e deixa a aplicacao explicita na UI.

Para publicar, faça commit e push das alterações e gere os artefatos novamente a partir desse commit enviado, com o checkout em `main` limpo e sincronizado. O publicador exige esse estado antes de criar ou publicar a release.

O fluxo valida manifesto, APK, pacote Windows, feed, identidades e checksums e exige que o Portable ZIP compactado nao exceda 60 MiB. O inventario compactado por componente e exibido no build. Gera `SHA256SUMS.txt` para os seis ativos em `dist`; o build limpa seu staging temporario `dist/windows-host` em sucesso ou falha. A execucao padrao nao simula uma atualizacao v1 para v2.


Os ativos da release são:

- `homie-universal.apk`
- `android-update.json`
- `Homie-Windows-x64.zip`
- `ourhome-<versão>-win-x64-full.nupkg`
- `releases.win-x64.json`
- `SHA256SUMS.txt`

O contrato do manifesto Android exige `maxSdk: null`. O ZIP `Homie-Windows-x64.zip` deve conter o stub Velopack `Homie.exe` de raiz, `Update.exe`, o host x64 em `current/OurHome.exe`, runtime Node em `current/resources/runtime/node.exe`, UI, API, migrations e somente o grafo de dependencias de servidor. O PackageId `ourhome`, canal `win-x64` e catálogo `android-update.json` permanecem fixos. A release `0.1.14` e anteriores usam `ourhome-universal.apk`; a partir de `0.1.15`, o publicador gera e valida `homie-universal.apk` no manifesto, inventário de checksums e upload. O publicador seleciona o APK da release estável anterior pelo contrato exato de versão e verifica package, versão, versionCode e fingerprint do signer antes de publicar.

Para atualizar manualmente de `0.1.14` ou anterior para `0.1.15`, baixe o APK da release e instale por cima uma vez. A identidade Android permanece igual. A partir de `0.1.15`, o updater interno seleciona `homie-universal.apk` pelo manifesto e pode instalar as próximas versões.

Na primeira inicialização que não encontrar uma identidade TLS no diretório novo, o host migra por endereço a identidade válida de `%LOCALAPPDATA%\OurHome\tls` para `%LOCALAPPDATA%\OurHomeData\tls`, preservando o fingerprint usado pelo Android. A migração confere a chave privada, o certificado, o SAN/IP e a validade temporal (`notBefore`/`notAfter`), grava o destino por substituição atômica e mantém a cópia legada. Uma identidade legada inválida ou expirada segue o fluxo normal de geração de certificado; uma nova identidade altera o fingerprint e exige parear novamente os aparelhos Android. AppData, banco SQLite, certificados, mutexes, sinais e protocolo do host seguem os nomes legados para atualizar instalações existentes.

## Validação e publicação

O publicador valida localmente manifesto, APK, assinatura, pacote e feed Velopack e checksums. `-ValidateOnly` não altera Git nem GitHub. A publicação exige a versão igual a `package.json` e um arquivo de notas fora do repositório:

```powershell
powershell -NoProfile -File scripts/publish-release.ps1 -ValidateOnly -Version '<versão>' -NotesFile 'C:\release-notes\ourhome.md'
powershell -NoProfile -File scripts/publish-release.ps1 -Publish -Version '<versão>' -NotesFile 'C:\release-notes\ourhome.md'
```

Use `-Publish` somente quando a publicação for explicitamente solicitada. O publicador exige `main` limpo e sincronizado, valida autenticação GitHub, cria ou retoma um draft e envia os seis ativos. Antes de publicar, baixa os ativos do draft e compara pacote, metadados, certificados, feed e bytes com os artefatos locais validados. Em caso de divergência, interrompe e deixa o draft sem publicar. Tags e releases publicadas são imutáveis.

O Android e o host Windows consultam somente releases estáveis. O Android valida manifesto, versão, SDK, ABI, tamanho, SHA-256 e certificado. O Windows usa o feed Velopack estático publicado na release estável para `ourhome`/`win-x64`; o usuário confirma download e reinício para instalar. A identidade do pacote e o canal devem permanecer fixos para que os hosts existentes continuem recebendo atualizações.
