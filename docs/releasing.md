# Releases do OurHome

Uma release distribui um APK Android universal pela GitHub Releases. Ela corresponde ao commit já enviado de `main` cuja versão do pacote coincide com a tag. A publicação aceita somente o variant `release` e exige continuidade exata do certificado assinante.

## Assinatura

O variant `release` usa `signingConfigs.debug` do Android SDK, que assina com o `debug.keystore` do perfil local do SDK (no Windows, normalmente `%USERPROFILE%\.android\debug.keystore`). Essa chave define a identidade permanente das releases: mantenha o arquivo fora do repositório e faça backup seguro. Use para a compilação a máquina que possui essa mesma chave; outra chave de debug será rejeitada pela verificação de continuidade do certificado. Não substitua nem regenere o arquivo. O publicador compara exatamente os fingerprints SHA-256 com a release estável publicada mais recente; uma divergência interrompe a publicação. Para a primeira release, defina `OURHOME_ANDROID_SIGNER_SHA256` com o digest SHA-256 confiável do certificado permitido.
## Versioning

Defina a versão estável `MAJOR.MINOR.PATCH` em `package.json`, sem zeros à esquerda; o Android usa o mesmo valor como `versionName`. O `versionCode` determinístico é `MAJOR × 1.000.000 + MINOR × 1.000 + PATCH + 1`. `MAJOR` deve ser no máximo 2099; `MINOR` e `PATCH`, no máximo 999. As tags usam `vMAJOR.MINOR.PATCH`. O publicador compara SemVer e `versionCode` com a release estável publicada mais recente e recusa rollback ou repetição de uma versão publicada; ele só retoma um draft com a mesma tag, commit e artefatos validados.

## Build and validate

Execute a partir da raiz do repositório com PowerShell 5.1 ou mais recente, Node.js 24+, Git, Java, Android SDK build-tools e GitHub CLI (`gh`) instalados.

```powershell
powershell -NoProfile -File scripts/build-release.ps1 -ValidateOnly
powershell -NoProfile -File scripts/build-release.ps1
powershell -NoProfile -File scripts/publish-release.ps1
powershell -NoProfile -File scripts/publish-release.ps1 -ValidateOnly -Version '0.1.3' -NotesFile 'C:\release-notes\ourhome.md'
powershell -NoProfile -File scripts/test-release-versioning.ps1
```

A compilação exige a árvore `main` limpa e sincronizada com `origin/main`. Ela cria um worktree temporário detached no commit validado e executa nele `npm ci`, lint, testes e `npm run android:apk -- release`, sem substituir `node_modules` do workspace ativo. O Android SDK do mesmo perfil fornece a identidade `debug` de assinatura. Após validar o APK universal, manifesto e checksums dentro do worktree, o script copia somente `ourhome-universal.apk`, `android-update.json` e `SHA256SUMS.txt` para `dist` do workspace principal e confere novamente os artefatos copiados; o worktree temporário é removido ao terminar. Depois que o APK estiver assinado, extrai com `aapt` versão, SDKs e ABIs e com `apksigner` os fingerprints dos certificados; usa esses dados para gerar `dist/android-update.json`. Valida o manifesto contra o APK e então gera checksums SHA-256 de ambos em `dist/SHA256SUMS.txt`. O APK, catálogo e checksums são artefatos ignorados pelo Git e não devem ser commitados.

O publicador começa com uma pré-validação local, somente leitura. Ele valida o APK e o checksum e mostra a versão e a tag previstas. `-ValidateOnly` aceita versão e notas para conferir o pacote sem consultar Git ou GitHub. `-WhatIf` simula uma compilação ou publicação solicitada. Para criar ou retomar um rascunho no GitHub, enviar os dois artefatos, baixá-los e conferi-los antes de publicar, informe explicitamente versão e notas:

```powershell
powershell -NoProfile -File scripts/publish-release.ps1 -Publish -Version '0.1.3' -NotesFile 'C:\release-notes\ourhome.md'
```

O arquivo de notas deve conter texto e ficar fora do repositório. O publicador exige uma árvore `main` limpa e sincronizada com `origin/main`, valida a autenticação do GitHub, cria uma tag anotada e envia somente essa tag. Releases publicadas e tags apontando para outro commit são imutáveis. Um rascunho validado pode ser retomado após falha no envio; artefatos divergentes ou inesperados interrompem a publicação para inspeção.

## Artifacts and signing continuity

O campo `maxSdk` do manifesto gerado precisa ser `null` para o consumidor de atualização atual; o APK do OurHome não declara limite superior. Se a extração de `aapt` passar a reportar um valor inteiro, a atualização no app rejeitará o manifesto até que a validação nativa desse atributo seja implementada e revisada.

A release do GitHub contém `ourhome-universal.apk`, `android-update.json` e `SHA256SUMS.txt`. O catálogo tem `schemaVersion: 1`, `packageName`, `versionName`, `versionCode`, `minSdk`, `targetSdk`, `maxSdk`, `abis`, `signerSha256` e `asset` (`name`, `size`, `sha256`). Ele é gerado somente depois da assinatura do APK e seus valores são comparados com o binário antes do upload.

O cliente Android consulta `https://api.github.com/repos/leobrqz/OurHome/releases/latest`, aceita somente uma release estável (`draft: false`, `prerelease: false`) com tag igual a `v<versionName>`, e confere os nomes dos ativos. Os `browser_download_url` devem ser HTTPS e corresponder exatamente a `github.com/leobrqz/OurHome/releases/download/<tag>/<nome-do-ativo>` antes de baixar o catálogo ou APK. O publicador verifica metadados do pacote/versão, assinatura, continuidade do certificado, checksums e bytes dos três artefatos baixados antes de publicar o rascunho. Credenciais e keystores ficam fora do Git e dos artefatos.
