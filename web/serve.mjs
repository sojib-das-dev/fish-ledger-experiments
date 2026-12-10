import { createServer, request as requestUpstream } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';

const accounts = process.argv.includes('--accounts');
const port = Number(process.env.LEDGER_NEXT_PORT ?? (accounts ? 4191 : 4190));
const apiPort = Number(process.env.LEDGER_NEXT_API_PORT ?? 4192);
const apiHost = '127.0.0.1:' + apiPort;
const hosts = ['127.0.0.1:' + port, 'localhost:' + port];
const output = new URL('./out/', import.meta.url);
const names = await readdir(output, { recursive: true });
const files = new Map(names.map((name) => name.replaceAll('\\', '/'))
  .filter((name) => /\.(?:html|js|css|txt|json)$/.test(name))
  .map((name) => ['/' + name, new URL(name, output)]));
const contentTypes = {
  html: 'text/html', js: 'text/javascript', css: 'text/css', txt: 'text/plain', json: 'application/json',
};

function proxyApi(request, response) {
  const { origin, host, cookie, 'content-type': type } = request.headers;
  if (!hosts.includes(host) || (origin && origin !== 'http://' + host)) {
    response.writeHead(403, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'এই ঠিকানা থেকে অনুরোধ গ্রহণ করা হয় না।' }));
    return;
  }
  const upstream = requestUpstream({
    hostname: '127.0.0.1',
    port: apiPort,
    path: request.url,
    method: request.method,
    headers: { host: apiHost, ...(origin && { origin: 'http://' + apiHost }), ...(type && { 'Content-Type': type }), ...(cookie && { cookie }) },
  }, (result) => {
    response.writeHead(result.statusCode, result.headers);
    result.on('error', () => response.destroy());
    result.pipe(response);
  });
  upstream.on('error', () => {
    if (response.headersSent) response.destroy();
    else response.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      .end(JSON.stringify({ error: 'আড়তের সার্ভারের সঙ্গে সংযোগ পাওয়া যাচ্ছে না।' }));
  });
  request.on('aborted', () => upstream.destroy());
  response.on('close', () => upstream.destroy());
  request.pipe(upstream);
}

createServer(async (request, response) => {
  const path = request.url.split('?')[0];
  if (accounts && path.startsWith('/api/')) {
    proxyApi(request, response);
    return;
  }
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
}).listen(port, '127.0.0.1', () => console.log('Next.js ledger: http://127.0.0.1:' + port));
