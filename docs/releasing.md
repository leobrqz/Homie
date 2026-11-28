# Releases do OurHome

Uma release distribui um APK Android universal e assinado pelo GitHub Releases. Ela corresponde ao commit já enviado de `main` cuja versão do pacote coincide com a tag. Não publique APK assinado para debug.

## Requisitos de assinatura

Mantenha o keystore de release fora do repositório e faça backup seguro. Configure estas variáveis na sessão PowerShell de release; nunca registre seus valores no Git nem os imprima:

- `OURHOME_ANDROID_KEYSTORE`: absolute path to the release keystore.
- `OURHOME_ANDROID_KEY_ALIAS`: alias in that keystore.
- `OURHOME_ANDROID_STORE_PASSWORD`: keystore password.
- `OURHOME_ANDROID_KEY_PASSWORD`: key password.

Na primeira release do GitHub, defina `OURHOME_ANDROID_SIGNER_SHA256` como o digest SHA-256 confiável do certificado de release. As seguintes comparam o assinante do APK com a release publicada mais recente. O publicador rejeita a troca da chave de assinatura.

## Versioning

Defina a versão estável `MAJOR.MINOR.PATCH` em `package.json`, sem zeros à esquerda; o Android usa o mesmo valor como `versionName`. O `versionCode` determinístico é `MAJOR × 1.000.000 + MINOR × 1.000 + PATCH + 1`. `MAJOR` deve ser no máximo 2099; `MINOR` e `PATCH`, no máximo 999. As tags usam `vMAJOR.MINOR.PATCH`. O publicador compara SemVer e `versionCode` com a release estável publicada mais recente e recusa rollback ou repetição de uma versão publicada; ele só retoma um draft com a mesma tag, commit e artefatos validados.

## Build and validate

Execute a partir da raiz do repositório com PowerShell 5.1 ou mais recente, Node.js 24+, Git, Java, Android SDK build-tools e GitHub CLI (`gh`) instalados.

```powershell
powershell -NoProfile -File scripts/build-release.ps1 -ValidateOnly
powershell -NoProfile -File scripts/build-release.ps1
powershell -NoProfile -File scripts/publish-release.ps1
powershell -NoProfile -File scripts/publish-release.ps1 -ValidateOnly -Version '0.1.0' -NotesFile 'C:\release-notes\ourhome.md'
powershell -NoProfile -File scripts/test-release-versioning.ps1
```

A compilação de release instala as dependências travadas, executa lint e testes e roda `npm run android:apk -- release`. Ela valida o ID do aplicativo, nome/código da versão e assinatura; depois gera `dist/SHA256SUMS.txt`. O APK e o checksum são artefatos ignorados pelo Git e não devem ser commitados.

O publicador começa com uma pré-validação local, somente leitura. Ele valida o APK e o checksum e mostra a versão e a tag previstas. `-ValidateOnly` aceita versão e notas para conferir o pacote sem consultar Git ou GitHub. `-WhatIf` simula uma compilação ou publicação solicitada. Para criar ou retomar um rascunho no GitHub, enviar os dois artefatos, baixá-los e conferi-los antes de publicar, informe explicitamente versão e notas:

```powershell
powershell -NoProfile -File scripts/publish-release.ps1 -Publish -Version '0.1.0' -NotesFile 'C:\release-notes\ourhome.md'
```

O arquivo de notas deve conter texto e ficar fora do repositório. O publicador exige uma árvore `main` limpa e sincronizada com `origin/main`, valida a autenticação do GitHub, cria uma tag anotada e envia somente essa tag. Releases publicadas e tags apontando para outro commit são imutáveis. Um rascunho validado pode ser retomado após falha no envio; artefatos divergentes ou inesperados interrompem a publicação para inspeção.

## Artifacts and signing continuity

A release do GitHub contém `ourhome-universal.apk` e `SHA256SUMS.txt`. A compilação gera um único APK, sem divisão por ABI. Antes de publicar o rascunho, o publicador verifica metadados do pacote/versão, assinatura, continuidade do certificado, checksum local e bytes dos artefatos baixados. Credenciais e keystores ficam fora do Git e dos artefatos.
