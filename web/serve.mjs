import { createServer } from 'node:http';
import { createLedgerRequestListener, listenLocally, openLocalLedger } from '../server.js';
import { readFile, readdir } from 'node:fs/promises';

const accounts = process.argv.includes('--accounts');
const port = Number(process.env.LEDGER_NEXT_PORT ?? (accounts ? 4191 : 4190));
const mongo = process.argv.includes('--mongo');
if (mongo && !accounts) throw new Error('Use --mongo with --accounts.');
const output = new URL('./out/', import.meta.url);
const names = await readdir(output, { recursive: true });
const files = new Map(names.map((name) => name.replaceAll('\\', '/'))
  .filter((name) => /\.(?:html|js|css|txt|json)$/.test(name))
  .map((name) => ['/' + name, new URL(name, output)]));
const contentTypes = {
  html: 'text/html', js: 'text/javascript', css: 'text/css', txt: 'text/plain', json: 'application/json',
};

const ledger = accounts ? await openLocalLedger({ mongo }) : null;
const handleApi = ledger ? createLedgerRequestListener({ ledger, port }) : null;

const server = createServer(async (request, response) => {
  const path = request.url.split('?')[0];
  if (handleApi && path.startsWith('/api/')) return handleApi(request, response);
  const asset = files.get(path === '/' ? '/index.html' : path);
  if (!asset || !['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(404).end();
    return;
  }
  try {
    let data = await readFile(asset);
    const extension = asset.pathname.split('.').at(-1);
    if (accounts && asset.pathname.endsWith('/index.html')) {
      data = data.toString('utf8').replace(/ data-browser-demo=""/, '');
    }
    response.writeHead(200, {
      'Content-Type': contentTypes[extension] + '; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    }).end(request.method === 'HEAD' ? undefined : data);
  } catch {
    response.writeHead(500).end();
  }
});
await listenLocally(server, port, ledger);
console.log('Next.js ledger: http://127.0.0.1:' + server.address().port);
