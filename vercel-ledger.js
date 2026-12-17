import { isIP } from 'node:net';
import { openMongoBackend } from './mongo-backend.js';
import { createLedgerRequestListener } from './server.js';
import { googleSignIn } from './google-sign-in.js';

const ledgerPath = /^\/api\/(?:auth|owner|super|shops)(?:\/[a-z0-9-]+)*$/;

function allowedOrigins(env) {
  if (env.FISH_LEDGER_ORIGIN) {
    const origin = new URL(env.FISH_LEDGER_ORIGIN);
    if (origin.protocol !== 'https:' || origin.origin !== env.FISH_LEDGER_ORIGIN) {
      throw new Error('FISH_LEDGER_ORIGIN must be the HTTPS origin of the regular app.');
    }
    return new Set([origin.origin]);
  }
  const domains = [env.VERCEL_URL, env.VERCEL_BRANCH_URL];
  if (env.VERCEL_ENV === 'production') domains.push(env.VERCEL_PROJECT_PRODUCTION_URL);
  return new Set(domains.filter(Boolean).map((domain) => 'https://' + domain));
}

function jsonError(status, error) {
  return Response.json({ error }, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

export function createVercelLedgerHandler({ env = process.env, openBackend = openMongoBackend, google = googleSignIn(env) } = {}) {
  const origins = allowedOrigins(env);
  let backend;

  return async (request) => {
    const url = new URL(request.url);
    const origin = request.headers.get('origin');
    if (!origins.has(url.origin) || (origin !== null && origin !== url.origin)) {
      return jsonError(403, 'এই অনুরোধটি গ্রহণ করা যায়নি।');
    }

    if (url.pathname === '/api/ledger') {
      const routes = url.searchParams.getAll('ledgerRoute');
      if (routes.length !== 1 || !ledgerPath.test('/api/' + routes[0])) {
        return jsonError(404, 'পাতাটি পাওয়া যায়নি।');
      }
      url.pathname = '/api/' + routes[0];
      url.searchParams.delete('ledgerRoute');
    }
    if (!ledgerPath.test(url.pathname)) return jsonError(404, 'পাতাটি পাওয়া যায়নি।');

    let ledger;
    try {
      backend ??= Promise.resolve().then(() => openBackend(env)).catch((error) => {
        backend = undefined;
        throw error;
      });
      ledger = await backend;
    } catch (error) {
      console.error('Ledger database startup failed', error.name);
      return jsonError(503, 'হিসাবের সার্ভার এখন পাওয়া যাচ্ছে না।');
    }

    const listener = createLedgerRequestListener({ ledger, publicOrigin: url.origin, google });
    const ip = env.VERCEL === '1' ? request.headers.get('x-vercel-forwarded-for') : null;
    const headers = new Headers();
    let status = 200;
    return listener({
      method: request.method,
      url: url.pathname + url.search,
      headers: { ...Object.fromEntries(request.headers), host: url.host },
      socket: { localPort: 443, remoteAddress: isIP(ip ?? '') ? ip : 'unknown' },
      async *[Symbol.asyncIterator]() {
        if (request.body) {
          for await (const chunk of request.body) yield Buffer.from(chunk);
        }
      },
    }, {
      setHeader(name, value) {
        headers.delete(name);
        for (const entry of Array.isArray(value) ? value : [value]) headers.append(name, entry);
      },
      writeHead(code, values) {
        status = code;
        for (const [name, value] of Object.entries(values)) headers.set(name, value);
      },
      end(body) {
        return new Response(body, { status, headers });
      },
    });
  };
}
