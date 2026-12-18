import { createServer } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { isIP } from 'node:net';
import { createLedger, InputError, today } from './ledger.js';
import { date } from './public/ledger-values.js';
import { AccessError } from './accounts.js';

function seedDemo(ledger) {
    if (ledger.shops().length) return;
    const { id } = ledger.addShop({ name: 'নদী বাংলা আড়ৎ' });
    const day = today();
    const yesterday = new Date(Date.parse(day) - 86400000).toISOString().slice(0, 10);
    const buyers = [
      ['রুবেল', 'মাচ্চাবাজার', 1000], ['শুক্কুর', 'সানখিপাড়া', 3456],
      ['আলামিন', 'সানখিপাড়া', 4567], ['শাহিনুর', 'সানখিপাড়া', 8756],
      ['শামিম', 'সানখিপাড়া', 6704], ['আলামিন', 'পৌর মার্কেট', 690],
    ];
    const ids = buyers.map(([name, market, amount]) => {
      const { id: buyerId } = ledger.addBuyer(id, { name, market });
      ledger.addEntry(id, { buyerId, day: yesterday, kind: 'opening', amount });
      return buyerId;
    });
    for (const [index, fish, weight, rate] of [
      [0, 'ইলিশ', 10, 850], [0, 'রুই', 12.5, 280], [0, 'কাতলা', 8, 325], [0, 'চিংড়ি', 5, 640],
      [1, 'পাঙাশ', 18, 180], [2, 'রুই', 15, 270], [3, 'কাতলা', 9, 300], [5, 'তেলাপিয়া', 20, 170],
    ]) {
      ledger.addEntry(id, { buyerId: ids[index], day, kind: 'sale', fish, weight, rate });
    }
    for (const [index, amount] of [[0, 10000], [1, 2000], [2, 3000], [5, 1500]]) {
      ledger.addEntry(id, { buyerId: ids[index], day, kind: 'payment', amount });
    }
    ledger.addShop({ name: 'নতুন বাজার আড়ৎ' });
}

const assets = {
  '/': ['index.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'],
  '/app.js': ['app.js', 'text/javascript'],
  '/receipt-details.js': ['receipt-details.js', 'text/javascript'],
  '/workspace.js': ['workspace.js', 'text/javascript'],
  '/ledger-values.js': ['ledger-values.js', 'text/javascript'],
  '/demo.js': ['demo.js', 'text/javascript'],
  '/offline.js': ['offline.js', 'text/javascript'],
  '/sync-model.js': ['sync-model.js', 'text/javascript'],
  '/sw.js': ['sw.js', 'text/javascript'],
  '/dues-pdf.js': ['dues-pdf.js', 'text/javascript'],
};
const host = '127.0.0.1';

function json(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  return response.end(JSON.stringify(data));
}

async function readInput(request, limit = 16000) {
  if (!(request.headers['content-type'] || '').startsWith('application/json')) throw new InputError('JSON প্রয়োজন।');
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new InputError('এন্ট্রিটি অনেক বড়।');
    chunks.push(chunk);
  }
  let input;
  try { input = JSON.parse(Buffer.concat(chunks).toString()); } catch { throw new InputError('এন্ট্রি পড়া যায়নি।'); }
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputError('সঠিক এন্ট্রি দিন।');
  return input;
}

export function createLedgerRequestListener({ ledger, workspaceLedger = ledger, demo = false, port, publicOrigin, trustProxy = false, google = null }) {
 const { accounts } = ledger;
 const external = publicOrigin ? new URL(publicOrigin) : null;
 if (external && (external.protocol !== 'https:' || external.origin !== publicOrigin || demo)) {
   throw new Error('FISH_LEDGER_ORIGIN must be the HTTPS origin of the regular app.');
 }
 const cookieName = external ? '__Host-fish_session' : 'fish_session';
 function setSession(response, value = '', additionalCookie) {
   const cookie = `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${value ? 43200 : 0}${external ? '; Secure' : ''}`;
   response.setHeader('Set-Cookie', additionalCookie ? [cookie, additionalCookie] : cookie);
 }
 function sessionToken(request) {
   return request.headers.cookie?.split(';').map((cookie) => cookie.trim()).find((cookie) => cookie.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
 }
 function authorize(user, role) {
   if (!user) throw new AccessError(401, 'হিসাব দেখতে লগইন করুন।');
   if (role && user.role !== role) throw new AccessError(403, 'এই কাজের অনুমতি নেই।');
 }
 function requireWorkspaceAccess(workspace) {
   if (!accounts.available(workspace)) throw new AccessError(403, 'আড়ৎ বা সাবস্ক্রিপশন সক্রিয় নেই।', 'workspace_unavailable');
 }
 async function checkLedgerAccess(user, id, resource, method, input) {
   authorize(user);
   if (user.shopId !== id) throw new AccessError(404, 'আড়ৎটি পাওয়া যায়নি।');
   requireWorkspaceAccess(await accounts.workspace(id));
   if (resource === 'entries' && input && !['sale', 'payment', ...(method === 'POST' ? ['opening'] : [])].includes(input.kind)) {
     throw new InputError('লেনদেনের ধরন বাছুন।');
   }
   if (user.role === 'owner' || method === 'GET') return;
   if (method === 'DELETE' && resource === 'buyers') throw new AccessError(403, 'শুধু মালিক পাইকার মুছতে পারবেন।');
   const capabilities = user.permissions;
   const needs = resource === 'entries' ? { opening: 'buyers', sale: 'sales', payment: 'payments' }[input?.kind] : resource;
   if (!capabilities.includes(needs) || ((method !== 'POST' || input?.kind === 'opening' || input?.openingAmount) && !capabilities.includes('corrections'))) {
     throw new AccessError(403, 'এই কাজের অনুমতি নেই।');
   }
 }
 function changeLedger(shop, resource, id, method, input, offline = false) {
   if (method === 'POST') {
     if (resource === 'buyers' && !id) return workspaceLedger.addBuyer(shop, input);
     if (resource === 'entries' && !id) return workspaceLedger.addEntry(shop, input);
     if (resource === 'debts') return id ? workspaceLedger.payDebt(shop, id, input, offline ? input.offlineDay : undefined) : workspaceLedger.addDebt(shop, input);
   }
   if (method === 'PATCH' && id) {
     if (resource === 'buyers') return input.kind === 'buyer' ? workspaceLedger.updateBuyer(shop, id, input) : workspaceLedger.setBuyerPhone(shop, id, input.phone);
     if (resource === 'entries') return input.kind === 'payment' ? workspaceLedger.updatePayment(shop, id, input) : workspaceLedger.updateSale(shop, id, input);
     if (resource === 'debts') return workspaceLedger.updateDebt(shop, id, input);
   }
   if (method === 'DELETE' && id) {
     if (resource === 'buyers') return workspaceLedger.deleteBuyer(shop, id, input.confirmation);
     if (resource === 'entries') return input.kind === 'payment' ? workspaceLedger.deletePayment(shop, id, input.confirmation) : workspaceLedger.deleteSale(shop, id, input.confirmation);
     if (resource === 'debts') return workspaceLedger.deleteDebt(shop, id, input.confirmation);
   }
   throw new AccessError(404, 'পাতাটি পাওয়া যায়নি।');
 }

 return async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  try {
    const currentPort = port || request.socket.localPort;
    const allowedHosts = external ? [external.host] : [host + ':' + currentPort, 'localhost:' + currentPort];
    if (!allowedHosts.includes(request.headers.host) ||
        (request.headers.origin && request.headers.origin !== (external?.origin ?? 'http://' + request.headers.host))) {
      return json(response, 403, { error: 'এই অনুরোধটি গ্রহণ করা যায়নি।' });
    }
    const url = new URL(request.url, 'http://' + host);
    const get = request.method === 'GET';
    const post = request.method === 'POST';
    const patch = request.method === 'PATCH';
    const remove = request.method === 'DELETE';
    if (get && Object.hasOwn(assets, url.pathname)) {
      const [file, type] = assets[url.pathname];
      let content = readFileSync(new URL('./public/' + file, import.meta.url), 'utf8');
      if (demo && file === 'index.html') content = content.replace('<html lang="bn">', '<html lang="bn" data-server-demo>');
      response.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-cache' });
      return response.end(content);
    }
    const session = sessionToken(request);
    if (!demo && url.pathname.startsWith('/api/auth/')) {
      const googleEnabled = Boolean(google?.acceptsOrigin(external?.origin ?? 'http://' + request.headers.host));
      const forwardedIp = request.headers['x-real-ip'];
      const ip = trustProxy && external && isIP(forwardedIp ?? '') ? forwardedIp : request.socket.remoteAddress;
      if (get && url.pathname === '/api/auth/session') {
        const user = await accounts.session(session);
        const workspace = user?.shopId ? await accounts.workspace(user.shopId) : null;
        return json(response, 200, { user, workspace, available: accounts.available(workspace), googleEnabled });
      }
      if (post && url.pathname === '/api/auth/logout') {
        await readInput(request);
        await accounts.logout(session);
        setSession(response);
        return json(response, 200, {});
      }
      if (googleEnabled && post && ['/api/auth/google', '/api/auth/google-link'].includes(url.pathname)) {
        await readInput(request);
        const linking = url.pathname.endsWith('-link');
        if (linking) authorize(await accounts.session(session));
        const flow = google.start(linking ? session : undefined);
        response.setHeader('Set-Cookie', flow.cookie);
        return json(response, 200, { url: flow.url });
      }
      if (googleEnabled && get && url.pathname === '/api/auth/google-callback') {
        const expiredCookie = google.clearCookie();
        response.setHeader('Set-Cookie', expiredCookie);
        let result = 'failed';
        try {
          const { subject, linkSession } = await google.finish(url.searchParams, request.headers.cookie);
          if (linkSession) {
            await accounts.linkGoogle(linkSession, subject);
            result = 'linked';
          } else {
            setSession(response, await accounts.loginGoogle(subject), expiredCookie);
            result = 'signed-in';
          }
        } catch (error) {
          if (!(error instanceof AccessError || error instanceof InputError)) console.error('Google sign-in failed', error.name);
        }
        response.writeHead(303, { Location: '/?google=' + result, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
        return response.end();
      }
      if (post && url.pathname === '/api/auth/login') {
        const newSession = await accounts.login(await readInput(request), ip);
        await accounts.logout(session);
        setSession(response, newSession);
        return json(response, 200, {});
      }
    }
    const activity = !demo && get && url.pathname.match(/^\/api\/profile\/activity(?:\/(\d+))?$/);
    if (activity) {
      const target = activity[1];
      const user = await accounts.session(session);
      authorize(user, target === undefined ? 'assistant' : 'owner');
      requireWorkspaceAccess(await accounts.workspace(user.shopId));
      const moderatorId = target === undefined ? user.id : Number(target);
      if (target !== undefined && !(await accounts.assistants(user.shopId)).some(({ id }) => id === moderatorId)) {
        throw new AccessError(404, 'মডারেটর পাওয়া যায়নি।');
      }
      const day = date(url.searchParams.get('day') ?? today());
      return json(response, 200, await workspaceLedger.moderatorActivity(user.shopId, moderatorId, day));
    }
    const management = !demo && url.pathname.match(/^\/api\/(owner|super)\/(assistants|audit|workspaces|plans)(?:\/(\d+))?$/);
    if (management) {
      const input = get ? null : await readInput(request);
      const user = await accounts.session(session);
      const [, role, section, recordId] = management;
      authorize(user, role);
      const id = Number(recordId);
      if (role === 'owner') {
        requireWorkspaceAccess(await accounts.workspace(user.shopId));
        if (get && section === 'audit' && !id) {
          const before = Number(url.searchParams.get('before') ?? Number.MAX_SAFE_INTEGER);
          if (!Number.isSafeInteger(before) || before <= 0) throw new InputError('সঠিক রেকর্ড বাছুন।');
          return json(response, 200, await accounts.auditLog(user.shopId, before));
        }
        if (section === 'assistants') {
          if (get && !id) return json(response, 200, await accounts.assistants(user.shopId));
          if (post && !id) return json(response, 201, await accounts.addAssistant(user, input));
          if (id && (patch || remove)) return json(response, 200, await accounts.changeAssistant(user, id, input, remove));
        }
      } else {
        if (get && section === 'workspaces' && !id) return json(response, 200, await accounts.listWorkspaces());
        if (post && section === 'workspaces' && !recordId) {
          const accountId = await accounts.provisionOwner(input, user.id);
          return json(response, 201, { accountId });
        }
        if (patch && section === 'workspaces' && id) return json(response, 200, await accounts.updateSubscription(user, id, input));
        if (remove && section === 'workspaces' && Number.isSafeInteger(id) && id > 0) {
          return json(response, 200, await accounts.deleteWorkspace(user, id, input.password, session));
        }
        if (get && section === 'plans' && !id) return json(response, 200, await accounts.plans());
        if (section === 'plans' && ((post && !id) || (patch && id))) return json(response, 200, await accounts.savePlan(user, id, input));
      }
    }
    if (url.pathname === '/api/shops') {
      if (demo && get) return json(response, 200, { shops: ledger.shops(), day: today(), demo });
      if (get) {
        const user = await accounts.session(session);
        authorize(user);
        const workspace = await accounts.workspace(user.shopId);
        requireWorkspaceAccess(workspace);
        return json(response, 200, { shops: [{ id: workspace.shop_id, name: workspace.business }], day: today(), demo });
      }
    }
    const offline = !demo && url.pathname.match(/^\/api\/shops\/(\d+)\/offline$/);
    if (offline && (get || post)) {
      const shop = Number(offline[1]);
      const operation = post ? await readInput(request, 2_000_000) : null;
      const user = await accounts.session(session);
      await checkLedgerAccess(user, shop, 'offline', 'GET');
      if (get) return json(response, 200, await workspaceLedger.offlineSnapshot(shop));
      const { uuid, resource, id, method, fields, expected, accountId } = operation;
      if (accountId !== user.id) throw new AccessError(403, 'এই অ্যাকাউন্টের অফলাইন এন্ট্রি নয়।');
      if (typeof uuid !== 'string' || !/^[a-f0-9-]{36}$/.test(uuid) || !['buyers', 'entries', 'debts'].includes(resource) ||
          !['POST', 'PATCH', 'DELETE'].includes(method) || (id !== null && (!Number.isSafeInteger(id) || id <= 0)) ||
          !fields || typeof fields !== 'object' || Array.isArray(fields) || expected === undefined) throw new InputError('সঠিক অফলাইন এন্ট্রি দিন।');
      await checkLedgerAccess(user, shop, resource, method, fields);
      return json(response, 200, await workspaceLedger.offlineWrite(shop, user, operation, () => changeLedger(shop, resource, id, method, fields, true)));
    }
    const match = url.pathname.match(/^\/api\/shops\/(\d+)\/(dashboard|buyers|entries|history|debts)(?:\/(\d+))?$/);
    if (match) {
      const [, shop, resource, recordId] = match;
      const id = Number(shop);
      const input = post || patch || remove ? await readInput(request) : null;
      const user = demo ? null : await accounts.session(session);
      if (!demo) await checkLedgerAccess(user, id, resource, request.method, input);
      else if (!ledger.shops().some((item) => item.id === id)) return json(response, 404, { error: 'আড়ৎটি পাওয়া যায়নি।' });
      if (get && resource === 'dashboard' && !recordId) return json(response, 200, await workspaceLedger.dashboard(id, url.searchParams.get('day')));
      if (get && resource === 'history' && recordId) return json(response, 200, await workspaceLedger.history(id, Number(recordId)));
      if (input) return json(response, post ? 201 : 200, await workspaceLedger.asUser(user, () => changeLedger(id, resource, Number(recordId), request.method, input)));
    }
    return json(response, 404, { error: 'পাতাটি পাওয়া যায়নি।' });
  } catch (error) {
    if (error instanceof AccessError) return json(response, error.status, { error: error.message, code: error.code });
    if (error instanceof InputError) return json(response, 400, { error: error.message });
    console.error('Ledger request failed', error.name);
    return json(response, 500, { error: 'হিসাব পড়তে বা সেভ করতে সমস্যা হয়েছে।' });
  }
 };
}

export function createLedgerServer(options) {
  return createServer(createLedgerRequestListener(options));
}

export async function openLocalLedger({ demo = false, mongo = false, env = process.env } = {}) {
  if (demo && mongo) throw new Error('Choose one server mode.');
  if (mongo) {
    const { openMongoBackend } = await import('./mongo-backend.js');
    return openMongoBackend(env);
  }
  const data = new URL('./data/', import.meta.url);
  mkdirSync(data, { recursive: true });
  const file = fileURLToPath(new URL(demo ? 'demo.sqlite' : 'ledger.sqlite', data));
  const ledger = createLedger(demo ? file : env.FISH_LEDGER_DB || file);
  if (demo) seedDemo(ledger);
  return ledger;
}

export async function listenLocally(server, port, ledger) {
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.removeListener('error', reject);
        resolve();
      });
    });
  } catch (error) {
    await ledger?.close();
    throw error;
  }
  if (!ledger) return;
  const cleanup = setInterval(async () => {
    try { await ledger.accounts.cleanup(); }
    catch (error) { console.error('Account cleanup failed', error.name); }
  }, 3600000);
  cleanup.unref();
  server.once('close', async () => {
    clearInterval(cleanup);
    try { await ledger.close(); }
    catch (error) { console.error('Ledger close failed', error.name); }
  });
}

async function start() {
  const demo = process.argv.includes('--demo');
  const mongo = process.argv.includes('--mongo');
  const port = Number(process.env.PORT || (demo ? 4173 : 4174));
  const ledger = await openLocalLedger({ demo, mongo });
  let server;
  try {
    server = createLedgerServer({ ledger, demo, port, publicOrigin: process.env.FISH_LEDGER_ORIGIN,
      trustProxy: process.env.FISH_LEDGER_TRUST_PROXY === '1' });
  } catch (error) {
    await ledger.close();
    throw error;
  }
  await listenLocally(server, port, ledger);
  console.log((mongo ? 'MongoDB' : 'Local') + ': http://' + host + ':' + server.address().port);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await start(); }
  catch (error) {
    console.error('Could not start the ledger. Check the database, server arguments and environment settings.', error.name);
    process.exitCode = 1;
  }
}
