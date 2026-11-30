# Builds e releases do OurHome

Uma release estável integra o APK Android universal e o host desktop Windows x64. A versão SemVer estável em `package.json` define o `versionName` Android, a versão Velopack Windows e a tag `vMAJOR.MINOR.PATCH`. Os artefatos devem corresponder ao mesmo commit enviado de `main`.

## Assinatura e identidade

Não é necessária chave privada nem certificado de assinatura externo. O APK `release` usa `signingConfigs.debug` e o `debug.keystore` do Android SDK local (normalmente `%USERPROFILE%\.android\debug.keystore`); preserve o arquivo e mantenha backup seguro fora do repositório para conservar a identidade entre versões. O Windows x64 não usa assinatura Authenticode.

O publicador verifica continuidade do fingerprint SHA-256 Android. Na primeira publicação, informe `OURHOME_ANDROID_SIGNER_SHA256` com o fingerprint confiável; esse valor é uma referência pública de integridade, não uma chave de assinatura. Não regenere o `debug.keystore` nem o inclua no Git, logs, notas ou artefatos.

O atualizador Windows usa o PackageId fixo `ourhome` e o canal fixo `win-x64`. O pacote Velopack do host e a ferramenta VPK ficam pinados na versão `1.3.39-g8d2844f`; altere esses identificadores somente junto com uma migração compatível do fluxo de atualização. O build Windows requer o .NET SDK no computador de compilação.

## Versionamento

Defina a versão estável `MAJOR.MINOR.PATCH` em `package.json`, sem zeros à esquerda. O `versionCode` Android é `MAJOR × 1.000.000 + MINOR × 1.000 + PATCH + 1`; `MAJOR` deve ser no máximo 2099, e `MINOR` e `PATCH`, no máximo 999. As tags usam `vMAJOR.MINOR.PATCH`. O publicador recusa rollback, repetição de versão publicada e tags que apontem para outro commit.

## Pré-requisitos e build

Execute no Windows x64 com PowerShell 5.1 ou mais recente, Node.js 24 x64, .NET SDK 8, Git, Java, Android SDK build-tools e GitHub CLI (`gh`). O SDK Android local deve ter o `debug.keystore` usado para assinar as releases.

```powershell
powershell -NoProfile -File scripts/build-release.ps1 -ValidateOnly
powershell -NoProfile -File scripts/build-release.ps1
```

`build-release.ps1` compila o estado atual do checkout, incluindo alterações não commitadas, usando o `node_modules` existente. Não exige estado Git limpo ou sincronizado, não cria worktree, não reinstala dependências e não para nem reinicia um `npm run dev` ativo. Executa lint, testes, build do APK universal `release` e do host Windows x64. O Windows inclui runtime Node.js e API local; o ZIP portátil contém `.portable`, launcher `ourhome.exe`, `Update.exe` e `current/OurHome.exe`, e o build valida o pacote Full e o feed Velopack.

Para publicar, faça commit e push das alterações e gere os artefatos novamente a partir desse commit enviado, com o checkout em `main` limpo e sincronizado. O publicador exige esse estado antes de criar ou publicar a release.

O fluxo valida o manifesto Android contra o APK assinado, versões, identidade do pacote, certificado e hashes. Gera `SHA256SUMS.txt` para os cinco artefatos em `dist`; o build Windows limpa seu staging temporário `dist/windows-host` em sucesso ou falha, mantendo os seis artefatos finais. O build integrado não executa a simulação local de atualização v1→v2.

`validate-windows-update.ps1` permanece disponível para uso manual opcional com os parâmetros de payload e VPK. Quando executado, isola em uma pasta temporária os dados da aplicação, banco, perfil Electron e diretórios TLS via `LOCALAPPDATA`, `OURHOME_DATA_DIR`, `OURHOME_DB` e `OURHOME_LEGACY_TLS_DIR`. `Update.exe` grava seu log de aplicação nessa pasta com `--log`; a biblioteca Velopack em processo ainda pode gravar seu log padrão em `%LOCALAPPDATA%\velopack\velopack_ourhome.log`, pois não há override de diretório de log no contrato Node disponível. O teste usa uma porta livre apenas em `127.0.0.1`, configura e verifica casa e preferências pela API real, e confirma que SQLite, perfil Electron, pairing móvel e fingerprint TLS persistem após a atualização. Cada instância deve encerrar graciosamente antes de atualizar o pacote ou limpar os dados temporários.

Os ativos da release são:

- `ourhome-universal.apk`
- `android-update.json`
- `OurHome-Windows-x64.zip`
- `ourhome-<versão>-win-x64-full.nupkg`
- `releases.win-x64.json`
- `SHA256SUMS.txt`

O contrato do manifesto Android exige `maxSdk: null`. O ZIP Windows deve conter o host portátil Velopack validado. O host mantém dados fora da pasta do pacote em `%LOCALAPPDATA%\OurHomeData` e respeita o caminho definido em `OURHOME_DB`; atualizações do pacote não devem substituir o banco. Para reutilizar um banco existente, feche todas as instâncias, faça backup do SQLite e aponte `OURHOME_DB` para seu caminho absoluto antes de iniciar o host. Não sobrescreva um banco de destino existente nem rode dois servidores sobre o mesmo arquivo.

Na primeira inicialização que não encontrar uma identidade TLS no diretório novo, o host migra por endereço a identidade válida de `%LOCALAPPDATA%\OurHome\tls` para `%LOCALAPPDATA%\OurHomeData\tls`, preservando o fingerprint usado pelo Android. A migração confere a chave privada, o certificado, o SAN/IP e a validade temporal (`notBefore`/`notAfter`), grava o destino por substituição atômica e mantém a cópia legada. Uma identidade legada inválida ou expirada segue o fluxo normal de geração de certificado; uma nova identidade altera o fingerprint e exige parear novamente os aparelhos Android.

## Validação e publicação

O publicador valida localmente manifesto, APK, assinatura, pacote e feed Velopack e checksums. `-ValidateOnly` não altera Git nem GitHub. A publicação exige a versão igual a `package.json` e um arquivo de notas fora do repositório:

```powershell
powershell -NoProfile -File scripts/publish-release.ps1 -ValidateOnly -Version '<versão>' -NotesFile 'C:\release-notes\ourhome.md'
powershell -NoProfile -File scripts/publish-release.ps1 -Publish -Version '<versão>' -NotesFile 'C:\release-notes\ourhome.md'
```

Use `-Publish` somente quando a publicação for explicitamente solicitada. O publicador exige `main` limpo e sincronizado, valida autenticação GitHub, cria ou retoma um draft e envia os seis ativos. Antes de publicar, baixa os ativos do draft e compara pacote, metadados, certificados, feed e bytes com os artefatos locais validados. Em caso de divergência, interrompe e deixa o draft sem publicar. Tags e releases publicadas são imutáveis.

O Android e o host Windows consultam somente releases estáveis. O Android valida manifesto, versão, SDK, ABI, tamanho, SHA-256 e certificado. O Windows usa o GitHub como fonte Velopack estável para `ourhome`/`win-x64`; o usuário confirma download e reinício para instalar. A identidade do pacote e o canal devem permanecer fixos para que os hosts existentes continuem recebendo atualizações.
