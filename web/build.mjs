import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const resolve = createRequire(import.meta.url).resolve;
const web = new URL('./', import.meta.url);
const publicDir = new URL('public/', web);
const output = new URL('out/', web);
const assets = [
  'app.js', 'demo.js', 'dues-pdf.js', 'ledger-values.js', 'offline.js',
  'receipt-details.js', 'style.css', 'sw.js', 'sync-model.js', 'workspace.js',
];

await mkdir(publicDir, { recursive: true });
await Promise.all(assets.map((file) =>
  copyFile(new URL('../public/' + file, web), new URL(file, publicDir))));

const build = spawnSync(process.execPath, [resolve('next/dist/bin/next'), 'build'],
  {
    cwd: fileURLToPath(web),
    stdio: 'inherit',
    env: { ...process.env, FISH_LEDGER_NEXT_ACCOUNTS: process.argv.includes('--accounts') ? '1' : '0' },
  });
if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status ?? 1);

// The existing service worker also needs the files that hydrate the Next.js page.
const staticDir = new URL('_next/static/', output);
const files = await readdir(staticDir, { recursive: true });
const chunks = files.filter((name) => /\.(?:js|css)$/.test(name))
  .map((name) => '_next/static/' + name.replaceAll('\\', '/')).sort();
if (!chunks.length) throw new Error('No Next.js client assets found.');

const workerFile = new URL('sw.js', output);
const worker = await readFile(workerFile, 'utf8');
const marker = 'const buildAssets = [];';
if (!worker.includes(marker)) throw new Error('Offline asset manifest marker is missing.');
await writeFile(workerFile, worker.replace(marker, () => 'const buildAssets = ' + JSON.stringify(chunks) + ';'));
