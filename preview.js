import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';

const port = Number(process.env.DEMO_PORT || 4180);
const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/workspace.js', ['workspace.js', 'text/javascript']],
  ['/demo.js', ['demo.js', 'text/javascript']],
  ['/offline.js', ['offline.js', 'text/javascript']],
  ['/sync-model.js', ['sync-model.js', 'text/javascript']],
  ['/sw.js', ['sw.js', 'text/javascript']],
  ['/ledger-values.js', ['ledger-values.js', 'text/javascript']],
  ['/dues-pdf.js', ['dues-pdf.js', 'text/javascript']],
]);

async function browserAsset(filename) {
  const content = await readFile(new URL('./public/' + filename, import.meta.url), 'utf8');
  return filename === 'index.html' ? content.replace('<html lang="bn">', '<html lang="bn" data-browser-demo>') : content;
}

if (process.argv[2] === '--export') {
  if (!process.argv[3]) throw new Error('Pass a destination directory after --export.');
  const directory = resolve(process.argv[3]);
  await mkdir(directory, { recursive: true });
  await Promise.all([...files.values()].map(async ([filename]) =>
    writeFile(join(directory, filename), await browserAsset(filename))));
  await writeFile(join(directory, '.nojekyll'), '');
  console.log('Browser ledger exported to ' + directory);
} else createServer(async (request, response) => {
  const path = request.url.split('?')[0];
  const file = files.get(path === '/index.html' ? '/' : path);
  if (!file || !['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(404).end();
    return;
  }
  try {
    const [filename, type] = file;
    const content = await browserAsset(filename);
    response.writeHead(200, {
      'Content-Type': type + '; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'",
      'Cache-Control': 'no-store',
    }).end(request.method === 'HEAD' ? undefined : content);
  } catch {
    response.writeHead(500).end();
  }
}).listen(port, '127.0.0.1', () => console.log('Preview: http://127.0.0.1:' + port));
