# Homie web pages

## Local preview

From the repository root, run:

```powershell
node web/build.mjs
```

This renders the tracked Painel to `web/preview/`; locally ignored Caderno and gallery drafts are included when their source files and required assets are present. Preview pages use `noindex,nofollow`; this command does not modify the production site output.

## Production site

Run the production build from the repository root:

```powershell
node web/build.mjs --production
```

It renders only Painel as server-rendered Brazilian Portuguese HTML in `web/site/index.html`. Its CSS, JavaScript, Homie Android icon, fonts and applicable font licenses live under `web/site/assets/v<version>-<content-hash>/`. The namespace is deterministic for the source, lockfile and local assets, so each changed build gets a separate asset directory. The production HTML references this set with relative URLs and allows indexing; it includes the canonical `https://homie.sourceforge.io/`.

Publish by uploading the new directory under `web/site/assets/` first, then replacing the site's `index.html`. Keep previous asset namespaces while an older index might still be cached. `web/site/` is generated and git-ignored. No credentials or deployment service are needed by the build.
