import { build } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { mkdir, cp, copyFile, writeFile, readFile, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { tsImport } from 'tsx/esm/api';
import i18next from 'i18next';

const web = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(web);
const preview = path.join(web, 'preview');
const pages = [
  { id: 'caderno', entry: 'src/caderno/Caderno.tsx', assets: ['caderno-casa.webp', 'newsreader.woff2', 'newsreader-OFL.txt', 'dm-sans.woff2', 'dm-sans-OFL.txt'] },
  { id: 'painel', entry: 'src/painel/Painel.tsx', assets: ['geist.woff2', 'geist-OFL.txt', 'dm-sans.woff2', 'dm-sans-OFL.txt'] },
].filter((page) => page.id === 'painel' || (existsSync(path.join(web, page.entry)) && page.assets.every((asset) => existsSync(path.join(web, 'assets', asset)))));
const reset = `*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0}button,a,input,select,textarea{font:inherit}button{cursor:pointer}img{max-width:100%}:focus-visible{outline:2px solid #55765a;outline-offset:3px}.skip-link{position:absolute;top:8px;left:8px;z-index:1000;transform:translateY(-160%);background:#fff;color:#17231c;padding:.75rem 1rem}.skip-link:focus{transform:translateY(0)}.skip-link [lang=en]{display:none}html[lang=en] .skip-link [lang=pt-BR]{display:none}html[lang=en] .skip-link [lang=en]{display:inline}@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto!important}*,*::before,*::after{animation-duration:.01ms!important;animation-iteration-count:1!important;scroll-behavior:auto!important;transition-duration:.01ms!important}}`;

async function buildProduction() {
  const packageJson = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const fingerprint = createHash('sha256');
  for (const input of ['src/painel/Painel.tsx', 'src/painel/painel.css', 'painel.entry.tsx', 'runtime.tsx', 'site-copy.ts', '../package-lock.json', 'assets/geist.woff2', 'assets/geist-OFL.txt', 'assets/dm-sans.woff2', 'assets/dm-sans-OFL.txt', '../android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png']) {
    fingerprint.update(input);
    fingerprint.update(await readFile(path.resolve(web, input)));
  }
  fingerprint.update(packageJson.version);
  const namespace = `v${packageJson.version}-${fingerprint.digest('hex').slice(0, 12)}`;
  const output = path.join(web, 'site');
  const assetsDir = path.join(output, 'assets', namespace);
  await mkdir(assetsDir, { recursive: true });

  await build({ configFile: false, root, publicDir: false, define: { 'process.env.NODE_ENV': '"production"' }, plugins: [react(), tailwindcss()], build: { cssCodeSplit: false, minify: true, lib: { entry: path.join(web, 'painel.entry.tsx'), name: 'HomiePainel', formats: ['iife'], fileName: () => 'app.js', cssFileName: 'style' }, outDir: assetsDir, emptyOutDir: false, rollupOptions: { output: { inlineDynamicImports: true } } } });

  const { siteCopy } = await tsImport(pathToFileURL(path.join(web, 'site-copy.ts')).href, { parentURL: import.meta.url, tsconfig: path.join(web, 'tsconfig.json') });
  const siteI18n = i18next.createInstance();
  await siteI18n.init({ lng: 'pt-BR', fallbackLng: 'pt-BR', resources: siteCopy, ns: ['site'], defaultNS: 'site', initAsync: false });
  const mod = await tsImport(pathToFileURL(path.join(web, 'src/painel/Painel.tsx')).href, { parentURL: import.meta.url, tsconfig: path.join(web, 'tsconfig.json') });
  const { renderToString } = await import('react-dom/server');
  const React = await import('react');
  const body = renderToString(React.createElement(mod.default, { lang: 'pt-BR', onLanguageChange: () => {} }));
  const title = 'Homie — histórico da casa no PC e Android';
  const description = 'Compras, tarefas e despesas no mesmo histórico. Veja o que aconteceu, quando aconteceu e quem registrou. Dados ficam no PC; o Android requer o Homie ativo no PC e uma rede privada.';
  const iconSource = path.join(root, 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png');
  if (!existsSync(iconSource)) throw new Error(`Homie Android icon is missing: ${iconSource}`);
  await cp(iconSource, path.join(assetsDir, 'favicon.png'));
  for (const asset of ['geist.woff2', 'geist-OFL.txt', 'dm-sans.woff2', 'dm-sans-OFL.txt']) {
    const source = path.join(web, 'assets', asset);
    if (!existsSync(source)) throw new Error(`Required production asset is missing: ${source}`);
    await cp(source, path.join(assetsDir, asset));
  }
  const compiledCss = await readFile(path.join(assetsDir, 'style.css'), 'utf8');
  const families = `@font-face{font-family:Geist;src:url('./geist.woff2') format('woff2');font-weight:100 900;font-display:swap}@font-face{font-family:'DM Sans';src:url('./dm-sans.woff2') format('woff2');font-weight:100 900;font-display:swap}`;
  await writeFile(path.join(assetsDir, 'style.css'), `${reset}${families}${compiledCss}`);
  const assetBase = `./assets/${namespace}/`;
  const html = `<!doctype html><html lang="pt-BR" data-page="painel"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="index,follow"><meta name="description" content="${description}"><link rel="canonical" href="https://homie.sourceforge.io/"><link rel="icon" type="image/png" href="${assetBase}favicon.png"><meta property="og:type" content="website"><meta property="og:site_name" content="Homie"><meta property="og:url" content="https://homie.sourceforge.io/"><meta property="og:title" content="${title}"><meta property="og:description" content="${description}"><meta property="og:locale" content="pt_BR"><meta property="og:locale:alternate" content="en_US"><title>${title}</title><link rel="stylesheet" href="${assetBase}style.css"></head><body><a class="skip-link" href="#main"><span lang="pt-BR">Pular para o conteúdo</span><span lang="en">Skip to content</span></a><div id="root">${body}</div><script src="${assetBase}app.js"></script></body></html>`;
  const stagedIndex = path.join(output, 'index.html.tmp');
  await writeFile(stagedIndex, html);
  await rename(stagedIndex, path.join(output, 'index.html'));
  console.log(`Production Painel generated in web/site/ (assets/${namespace}/). Upload assets first, then index.html.`);
}

if (process.argv.includes('--production')) {
  await buildProduction();
  process.exit(0);
}

await mkdir(preview, { recursive: true });
if (existsSync(path.join(web, 'index.html'))) {
  await copyFile(path.join(web, 'index.html'), path.join(preview, 'index.html'));
}
const { siteCopy } = await tsImport(pathToFileURL(path.join(web, 'site-copy.ts')).href, { parentURL: import.meta.url, tsconfig: path.join(web, 'tsconfig.json') });
const siteI18n = i18next.createInstance();
await siteI18n.init({ lng: 'pt-BR', fallbackLng: 'pt-BR', resources: siteCopy, ns: ['site'], defaultNS: 'site', initAsync: false });
for (const page of pages) {
  const output = path.join(preview, page.id);
  const assetsDir = path.join(output, 'assets');
  await mkdir(assetsDir, { recursive: true });
  const title = siteI18n.t(`${page.id}.title`);
  const description = siteI18n.t(`${page.id}.description`);
  const skip = `<a class="skip-link" href="#main"><span lang="pt-BR">${siteI18n.t('skip')}</span><span lang="en">${siteI18n.t('skip', { lng: 'en' })}</span></a>`;
  const html = `<!doctype html><html lang="pt-BR" data-page="${page.id}"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="description" content="${description}"><meta property="og:title" content="${title}"><meta property="og:description" content="${description}"><meta property="og:locale" content="pt_BR"><meta property="og:locale:alternate" content="en_US"><title>${title}</title><link rel="stylesheet" href="./assets/style.css"></head><body>${skip}<div id="root">`;
  await build({ configFile: false, root, publicDir: false, define: { 'process.env.NODE_ENV': '"production"' }, plugins: [react(), tailwindcss()], build: { cssCodeSplit: false, minify: true, lib: { entry: path.join(web, `${page.id}.entry.tsx`), name: `Homie${page.id}`, formats: ['iife'], fileName: () => 'app.js', cssFileName: 'style' }, outDir: assetsDir, emptyOutDir: false, rollupOptions: { output: { inlineDynamicImports: true } } } });
  const mod = await tsImport(pathToFileURL(path.join(web, page.entry)).href, { parentURL: import.meta.url, tsconfig: path.join(web, 'tsconfig.json') });
  const { renderToString } = await import('react-dom/server');
  const React = await import('react');
  const body = renderToString(React.createElement(mod.default, { lang: 'pt-BR', onLanguageChange: () => {} }));
  await writeFile(path.join(output, 'index.html'), `${html}${body}</div><script src="./assets/app.js"></script></body></html>`);
  const compiledCss = await readFile(path.join(assetsDir, 'style.css'), 'utf8');
  const families = page.id === 'caderno'
    ? `@font-face{font-family:Newsreader;src:url('./newsreader.woff2') format('woff2');font-weight:100 900;font-display:swap}@font-face{font-family:'DM Sans';src:url('./dm-sans.woff2') format('woff2');font-weight:100 900;font-display:swap}`
    : `@font-face{font-family:Geist;src:url('./geist.woff2') format('woff2');font-weight:100 900;font-display:swap}@font-face{font-family:'DM Sans';src:url('./dm-sans.woff2') format('woff2');font-weight:100 900;font-display:swap}`;
  await writeFile(path.join(assetsDir, 'style.css'), `${reset}${families}${compiledCss}`);
  for (const asset of page.assets) {
    const source = path.join(web, 'assets', asset);
    if (!existsSync(source)) throw new Error(`Required preview asset is missing: ${source}`);
    await cp(source, path.join(assetsDir, asset), { force: true });
  }
}
console.log('Previews generated in web/preview/');
