import { build } from 'esbuild';
import { rm, cp, writeFile } from 'node:fs/promises';
await rm('dist', { recursive: true, force: true });
await cp('public', 'dist', { recursive: true });
const r = await build({
  entryPoints: ['web/main.tsx'],
  outdir: 'dist',
  entryNames: '[name]-[hash]',
  bundle: true,
  minify: true,
  jsx: 'automatic',
  metafile: true,
  external: ['/type/*'],
  target: 'es2020',
  define: { 'process.env.NODE_ENV': '"production"' },
});
const asset = (ext) =>
  Object.keys(r.metafile.outputs)
    .find((k) => k.endsWith(ext))
    .slice(4);
await writeFile(
  'dist/index.html',
  `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>CLOUT · Houston After Dark</title><meta name="theme-color" content="#09090e">
<meta name="description" content="Explore Houston after dark. Tour NY Social, choose a table, send your request and track it in My Night.">
<link rel="icon" href="/favicon.svg"><link rel="preload" href="/photos/after-dark.webp" as="image">
<link rel="stylesheet" href="${asset('.css')}"><script defer src="${asset('.js')}"></script></head>
<body><div id="root"></div><noscript>Please enable JavaScript to explore CLOUT.</noscript></body></html>`,
);
