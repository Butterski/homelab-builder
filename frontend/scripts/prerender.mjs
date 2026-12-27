// Last step of `npm run build`.
//
// Writes the landing page into dist/index.html as plain HTML, so a visitor sees
// it before any JavaScript has loaded and a crawler that runs none (most AI
// crawlers) can read it. The untouched app shell is kept as dist/app.html:
// nginx serves that for every route except "/".
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const ssr = path.join(root, 'dist-ssr');
const MOUNT = '<div id="root"></div>';
const SITE = 'https://hlbldr.com/';

const shell = await readFile(path.join(dist, 'index.html'), 'utf8');
if (!shell.includes(MOUNT) || !shell.includes('</head>')) {
  throw new Error('prerender: index.html no longer has the mount point this script looks for');
}

const { render } = await import(pathToFileURL(path.join(ssr, 'prerender.js')).href);
const page = render();
if (!page.html.includes('<h1')) {
  throw new Error('prerender: the landing page rendered without a heading');
}

// "<" cannot end a script element early when written as an escape.
const structuredData = JSON.stringify(page.structuredData).replaceAll('<', '\\u003c');
const head = [
  `  <link rel="canonical" href="${SITE}" />`,
  `  <script type="application/ld+json">${structuredData}</script>`,
  '</head>',
].join('\n');

const index = shell
  .replace('</head>', head)
  .replace(MOUNT, `<div id="prerender">${page.html}</div>\n  ${MOUNT}`);

// Shared builds and the gallery are served from this copy of the shell: nginx
// includes the title and the link preview tags the backend writes for the path
// (server-side include), in place of the site's own.
const metaShell = shell
  .replace(/<title>[\s\S]*?<\/title>\s*/, '')
  .replace(/<meta\s+(?:name|property)="(?:description|robots|og:[^"]+|twitter:[^"]+)"[\s\S]*?\/>\s*/g, '');
if (!metaShell.includes('</head>')) {
  throw new Error('prerender: the app shell has no </head> to put the link preview tags before');
}

await writeFile(path.join(dist, 'app.html'), shell);
await writeFile(
  path.join(dist, 'meta-shell.html'),
  metaShell.replace('</head>', '<!--# include virtual="/api/share-meta" -->\n</head>'),
);
await writeFile(path.join(dist, 'index.html'), index);
await rm(ssr, { recursive: true, force: true });

console.log(
  `prerender: landing page written to index.html (${Math.round(page.html.length / 1024)} kB of HTML), app shell kept as app.html and meta-shell.html`,
);
