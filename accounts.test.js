import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MongoClient } from 'mongodb';
import { createMongoBackend } from './mongo-backend.js';
import { migrateMongo } from './migrate-mongo.js';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createLedger, today } from './ledger.js';
import { createLedgerServer } from './server.js';
import { googleSignIn } from './google-sign-in.js';
import { mutationVersion } from './public/sync-model.js';

const password = 'fixture-password-only';
const clientId = 'fixture.apps.googleusercontent.com';
const redirectUri = 'http://127.0.0.1/api/auth/google-callback';

function googleFixture(pending) {
  return googleSignIn({
    FISH_LEDGER_GOOGLE_CLIENT_ID: clientId,
    FISH_LEDGER_GOOGLE_CLIENT_SECRET: 'fixture-secret',
    FISH_LEDGER_GOOGLE_REDIRECT_URI: redirectUri,
  }, () => ({
    generateAuthUrl(query) {
      return 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams(query);
    },
    getToken({ code, codeVerifier }) {
      const proof = pending.get(code);
      assert.ok(proof, 'Google code can be exchanged once');
      assert.equal(createHash('sha256').update(codeVerifier).digest('base64url'), proof.challenge);
      pending.delete(code);
      return { tokens: { id_token: JSON.stringify(proof.profile) } };
    },
    verifyIdToken({ idToken, audience }) {
      assert.equal(audience, clientId);
      return { getPayload: () => JSON.parse(idToken) };
    },
  }));
}

const localMongo = process.env.FISH_LEDGER_MONGO_TEST_URI;

async function verifyWorkspaceBackend(t, mongo = false) {
  const folder = await mkdtemp(join(tmpdir(), 'fish-ledger-test-'));
  const file = join(folder, 'test.sqlite');
  const sqlite = createLedger(file);
  let client;
  let db;
  let server;
  t.after(async () => {
    if (server?.listening) await new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    });
    if (mongo) await client?.close();
    else sqlite.close();
    await rm(folder, { recursive: true, force: true });
  });
  let ledger = sqlite;
  if (mongo) {
    try { await sqlite.accounts.bootstrap({ name: 'আমদানির অ্যাডমিন', mobile: '01900000009', password }); }
    finally { sqlite.close(); }
    assert.match(localMongo, /^mongodb:\/\/127\.0\.0\.1:\d+\/?$/);
    client = new MongoClient(localMongo, { serverSelectionTimeoutMS: 5000 });
    db = client.db('fish_ledger_accounts_test_' + randomUUID().replaceAll('-', ''));
    await migrateMongo(file, { target: db });
    ledger = await createMongoBackend(client, db);
    await assert.rejects(ledger.accounts.bootstrap({ name: 'Duplicate', mobile: '01900000009', password }), /মোবাইল নম্বর/);
  }
  const googleExchange = new Map();
  const google = googleFixture(googleExchange);
  server = createLedgerServer({ ledger, google });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function request(path, status, { cookie, method, body, originHeader } = {}) {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (originHeader) headers.Origin = originHeader;
    const response = await fetch(origin + '/api/' + path, { method, headers, body: JSON.stringify(body) });
    const json = await response.json();
    if (status !== undefined) assert.equal(response.status, status, JSON.stringify(json));
    return { json, status: response.status, session: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const post = (path, status, body, cookie) => request(path, status, { cookie, body, method: 'POST' });
  const patch = (path, status, body, cookie) => request(path, status, { cookie, body, method: 'PATCH' });
  const get = async (path, status, cookie) => (await request(path, status, { cookie })).json;
  async function provision(mobile, proprietor) {
    await ledger.accounts.provisionOwner({ mobile, proprietor, business: 'একই আড়তের নাম', password });
    const { session } = await post('auth/login', 200, { mobile, password });
    assert.ok(session);
    return session;
  }

  async function googleFlow(subject, { cookie, wrongState = false, wrongNonce = false, tamper = false } = {}) {
    const action = cookie ? 'google-link' : 'google';
    const response = await fetch(origin + '/api/auth/' + action, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: '{}',
    });
    assert.equal(response.status, 200);
    const target = new URL((await response.json()).url);
    assert.equal(target.host, 'accounts.google.com');
    assert.equal(target.searchParams.get('code_challenge_method'), 'S256');
    const stateCookie = response.headers.get('set-cookie');
    assert.match(stateCookie, /HttpOnly; SameSite=Lax; Max-Age=600/);
    const code = randomUUID();
    googleExchange.set(code, { challenge: target.searchParams.get('code_challenge'),
      profile: { sub: subject, nonce: wrongNonce ? 'invalid-nonce' : target.searchParams.get('nonce') } });
    const query = new URLSearchParams({ code, state: wrongState ? 'invalid-state' : target.searchParams.get('state') });
    const flowCookie = stateCookie.split(';')[0];
    const callback = await fetch(origin + '/api/auth/google-callback?' + query, {
      redirect: 'manual', headers: { Cookie: tamper ? flowCookie + 'aaaa' : flowCookie },
    });
    assert.equal(callback.status, 303);
    assert.ok(callback.headers.getSetCookie().some((value) => value.includes('Max-Age=0')));
    googleExchange.delete(code);
    return { location: callback.headers.get('location'),
      session: callback.headers.getSetCookie().find((value) => value.startsWith('fish_session='))?.split(';')[0] };
  }
  await get('shops', 401);
  await post('auth/otp', 404, { mobile: '01900000001' });
  await post('auth/register', 404, {});
  await request('auth/google', 403, { method: 'POST', body: {}, originHeader: 'https://other.example' });
  await post('auth/google-link', 401, {});
  const owner = await provision('01900000001', 'প্রথম মালিক');
  const other = await provision('01900000002', 'দ্বিতীয় মালিক');
  assert.equal((await googleFlow('owner-fixture-google')).location, '/?google=failed');
  assert.equal((await googleFlow('owner-fixture-google', { cookie: owner, wrongState: true })).location, '/?google=failed');
  assert.equal((await googleFlow('owner-fixture-google', { cookie: owner, wrongNonce: true })).location, '/?google=failed');
  assert.equal((await googleFlow('owner-fixture-google', { cookie: owner, tamper: true })).location, '/?google=failed');
  assert.equal((await googleFlow('owner-fixture-google', { cookie: owner })).location, '/?google=linked');
  assert.equal((await googleFlow('owner-fixture-google', { cookie: other })).location, '/?google=failed');
  const viaGoogle = await googleFlow('owner-fixture-google');
  assert.equal(viaGoogle.location, '/?google=signed-in');
  assert.equal((await get('auth/session', 200, viaGoogle.session)).user.mobile, '01900000001');
  assert.equal((await get('auth/session', 200, viaGoogle.session)).user.googleLinked, true);
  await get('super/workspaces', 403, viaGoogle.session);
  const { user, workspace } = await get('auth/session', 200, owner);
  const root = 'shops/' + user.shopId + '/';
  const otherId = (await get('auth/session', 200, other)).user.shopId;
  assert.notEqual(otherId, user.shopId);
  assert.equal((await get('shops', 200, owner)).shops.length, 1);
  await get(root + 'dashboard?day=' + today(), 401);
  await get(root + 'dashboard?day=' + today(), 404, other);
  await get('shops/' + otherId + '/dashboard?day=' + today(), 404, owner);
  await get('super/workspaces', 403, owner);
  const { json: buyer } = await post(root + 'buyers', 201, { name: 'পাইকার', market: 'বাজার', openingAmount: '500' }, owner);
  const { json: foreignBuyer } = await post('shops/' + otherId + '/buyers', 201, { name: 'পাইকার', market: 'বাজার' }, other);
  await get(root + 'history/' + foreignBuyer.id, 400, owner);
  await post(root + 'entries', 400, { buyerId: foreignBuyer.id, kind: 'payment', day: today(), amount: '100' }, owner);

  const baseAssistant = { password, permissions: ['payments'], name: 'সহকারী' };
  const { json: assistant } = await post('owner/assistants', 201, { ...baseAssistant, mobile: '01900000003' }, owner);
  let secondMobile = '01900000004';
  let thirdMobile = '01900000005';
  if (mongo) {
    const calls = await Promise.all([secondMobile, thirdMobile].map((mobile) =>
      post('owner/assistants', undefined, { ...baseAssistant, mobile }, owner)));
    assert.deepEqual(calls.map(({ status }) => status).sort(), [201, 400]);
    if (calls[0].status !== 201) [secondMobile, thirdMobile] = [thirdMobile, secondMobile];
  } else await post('owner/assistants', 201, { ...baseAssistant, mobile: secondMobile }, owner);
  const { session: secondAssistant } = await post('auth/login', 200, { mobile: secondMobile, password });
  await post('owner/assistants', 400, { ...baseAssistant, mobile: thirdMobile }, owner);
  await patch('owner/assistants/' + assistant.id, 400, { active: false }, other);
  await post('auth/login', 401, { mobile: '01900000003', password: 'wrong-password' });
  const { session: assistantSession } = await post('auth/login', 200, { mobile: '01900000003', password });
  await get('owner/audit', 403, assistantSession);
  await post(root + 'entries', 403, { buyerId: buyer.id, day: today(), kind: 'sale', rate: '20', weight: '2' }, assistantSession);
  const deposit = { buyerId: buyer.id, day: today(), kind: 'payment', amount: '100', receiverId: user.id };
  if (mongo) {
    const operation = { accountId: assistant.id, uuid: randomUUID(), resource: 'entries', id: null, method: 'POST', fields: deposit, expected: null };
    const retries = await Promise.all([post(root + 'offline', 200, operation, assistantSession),
      post(root + 'offline', 200, operation, assistantSession)]);
    assert.deepEqual(retries[0].json, retries[1].json);
    await post(root + 'offline', 403, operation, owner);
  } else await post(root + 'entries', 201, deposit, assistantSession);
  const payment = (await get(root + 'history/' + buyer.id, 200, owner)).find((item) => item.kind === 'payment');
  async function checkBuyerBalance(expected) {
    const dashboard = await get(root + 'dashboard?day=' + today(), 200, owner);
    const statement = await get(root + 'history/' + buyer.id, 200, owner);
    const balance = statement.reduce((sum, item) => sum + (item.kind === 'payment' ? -item.amount : item.amount), 0);
    assert.equal(balance, expected);
    assert.equal(dashboard.buyers.find((item) => item.id === buyer.id).balance, balance);
    assert.equal(dashboard.totalPayments, statement.filter((item) => item.kind === 'payment').reduce((sum, item) => sum + item.amount, 0));
  }
  const activityPath = 'profile/activity';
  const assistantPath = activityPath + '/' + assistant.id;
  const secondId = (await get('auth/session', 200, secondAssistant)).user.id;
  const secondPath = activityPath + '/' + secondId;
  await get(activityPath, 401);
  await get(activityPath, 403, owner);
  await get(secondPath, 403, assistantSession);
  await get(assistantPath, 404, other);
  await get(assistantPath + '?day=2099-01-01', 400, owner);
  const firstReport = await get(assistantPath, 200, owner);
  assert.equal(firstReport.day, today());
  assert.deepEqual(firstReport.collection, { amount: 10000, count: 1 });
  assert.deepEqual(await get(activityPath, 200, assistantSession), firstReport);
  assert.ok(firstReport.activity.some((row) => row.resource === 'entries' && row.action === 'insert' && row.count === 1));
  assert.ok(firstReport.activity.some((row) => row.resource === 'account' && row.action === 'login'));
  assert.deepEqual((await get(secondPath, 200, owner)).collection, { amount: 0, count: 0 });
  assert.deepEqual(await get(secondPath + '?day=2000-01-01', 200, owner), {
    day: '2000-01-01', collection: { amount: 0, count: 0 }, activity: [],
  });
  await checkBuyerBalance(40000);
  assert.equal(payment.receiverId, assistant.id);
  assert.equal(payment.receiverName, 'সহকারী');
  assert.ok(Number.isFinite(Date.parse(payment.receivedAt)));
  await patch(root + 'entries/' + payment.id, 403, { kind: 'payment', amount: '120' }, assistantSession);
  await patch(root + 'entries/' + payment.id, 400, { kind: 'opening', amount: '120' }, assistantSession);
  await patch(root + 'entries/' + payment.id, 200, { kind: 'payment', amount: '120' }, owner);
  await checkBuyerBalance(38000);
  const correctedReport = await get(assistantPath, 200, owner);
  assert.deepEqual(correctedReport.collection, { amount: 12000, count: 1 });
  assert.deepEqual(correctedReport.activity, firstReport.activity, 'Admin edits are not attributed to the Moderator');
  const history = await get(root + 'history/' + buyer.id, 200, owner);
  assert.equal(history.find((item) => item.id === payment.id).receiverId, assistant.id);
  const audit = await get('owner/audit', 200, owner);
  const correction = audit.find((row) => row.resource === 'entries' && row.action === 'update');
  assert.equal(correction.actor_id, user.id);
  assert.equal(JSON.parse(correction.before_json).amount, 10000);
  assert.equal(JSON.parse(correction.after_json).amount, 12000);
  assert.ok(audit.some((row) => row.actor_id === assistant.id && row.resource === 'entries'));
  assert.ok(audit.every((row) => row.shop_id === user.shopId));
  await patch('owner/assistants/' + assistant.id, 200, { active: false }, owner);
  await get(root + 'dashboard?day=' + today(), 401, assistantSession);
  await get(activityPath, 401, assistantSession);
  assert.deepEqual((await get(assistantPath, 200, owner)).collection, { amount: 12000, count: 1 });
  await request('owner/assistants/' + assistant.id, 200, { cookie: owner, method: 'DELETE', body: {} });
  await post('owner/assistants', 201, { ...baseAssistant, mobile: thirdMobile }, owner);
  assert.equal((await get(root + 'history/' + buyer.id, 200, owner)).find((item) => item.id === payment.id).receiverName, 'সহকারী');

  if (!mongo) await ledger.accounts.bootstrap({ name: 'সুপার অ্যাডমিন', mobile: '01900000009', password });
  const { session: superSession } = await post('auth/login', 200, { mobile: '01900000009', password });
  await get(root + 'dashboard?day=' + today(), 404, superSession);
  await get(secondPath, 403, superSession);
  const shops = await get('super/workspaces', 200, superSession);
  assert.equal(shops.length, 2);
  const fields = { business: 'নতুন গ্রাহকের আড়ৎ', proprietor: 'নতুন গ্রাহক', mobile: '01900000008', password };
  await post('super/workspaces', 403, fields, owner);
  const created = await post('super/workspaces', 201, fields, superSession);
  const newAdmin = await post('auth/login', 200, fields);
  const { user: createdUser } = await get('auth/session', 200, newAdmin.session);
  assert.equal(createdUser.id, created.json.accountId);
  assert.equal(createdUser.role, 'owner');
  const superUser = (await get('auth/session', 200, superSession)).user;
  assert.ok((await get('owner/audit', 200, newAdmin.session)).some((row) =>
    row.action === 'provision' && row.actor_id === superUser.id));
  assert.equal((await get('super/workspaces', 200, superSession)).length, 3);
  const { json: plan } = await post('super/plans', 200, { name: 'মাসিক', days: 30, price: '450', active: true }, superSession);
  await patch('super/workspaces/' + user.shopId, 200, { active: false }, superSession);
  assert.equal((await get(root + 'dashboard?day=' + today(), 403, owner)).code, 'workspace_unavailable');
  assert.equal((await get('owner/audit', 403, owner)).code, 'workspace_unavailable');
  await get(secondPath, 403, owner);
  await get(activityPath, 403, secondAssistant);
  for (const session of [owner, secondAssistant]) {
    const paused = await get('auth/session', 200, session);
    assert.equal(paused.available, false);
    assert.equal(paused.workspace.active, 0);
    assert.equal(paused.user.shopId, user.shopId);
  }
  assert.equal((await get('auth/session', 200, other)).available, true);
  await get('shops/' + otherId + '/dashboard?day=' + today(), 200, other);
  const renewal = { active: true, planId: plan.id, reference: 'fixture-renewal-1' };
  const renew = () => patch('super/workspaces/' + user.shopId, 200, renewal, superSession);
  const [{ json: renewed }, repeated] = mongo ? await Promise.all([renew(), renew()]) : [await renew()];
  if (repeated) assert.deepEqual(repeated.json, renewed);
  assert.ok(renewed.expires > workspace.expires);
  assert.deepEqual((await patch('super/workspaces/' + user.shopId, 200, renewal, superSession)).json, renewed);
  await patch('super/workspaces/' + otherId, 400, renewal, superSession);
  await get(root + 'dashboard?day=' + today(), 200, owner);
  for (const session of [owner, secondAssistant]) {
    const updated = await get('auth/session', 200, session);
    assert.equal(updated.available, true);
    assert.equal(updated.workspace.plan_id, plan.id);
    assert.equal(updated.workspace.expires, renewed.expires);
  }
  await get(root + 'dashboard?day=' + today(), 200, secondAssistant);
  await request(root + 'entries/' + payment.id, 200, { cookie: owner, method: 'DELETE', body: { kind: 'payment', confirmation: 'confirm' } });
  await checkBuyerBalance(50000);
  const { json: secondDeposit } = await post(root + 'entries', 201,
    { buyerId: buyer.id, day: today(), kind: 'payment', amount: '42.35' }, secondAssistant);
  const secondReport = await get(secondPath + '?day=' + today(), 200, owner);
  assert.deepEqual(secondReport.collection, { amount: 4235, count: 1 });
  assert.deepEqual(secondReport, await get(activityPath, 200, secondAssistant));
  await request(root + 'entries/' + secondDeposit.id, 200, { cookie: owner, method: 'DELETE', body: { kind: 'payment', confirmation: 'confirm' } });
  assert.deepEqual((await get(secondPath, 200, owner)).collection, { amount: 0, count: 0 });

  const { json: disposableBuyer } = await post(root + 'buyers', 201,
    { name: 'মুছার পরীক্ষার পাইকার', market: 'বাজার', openingAmount: '40' }, owner);
  await post(root + 'entries', 201,
    { buyerId: disposableBuyer.id, day: today(), kind: 'payment', amount: '10' }, owner);
  const deletePath = root + 'buyers/' + disposableBuyer.id;
  const confirmation = { confirmation: 'CONFIRM' };
  const deleteRequest = (status, cookie, body) => request(deletePath, status, { cookie, method: 'DELETE', body });
  await deleteRequest(403, secondAssistant, confirmation);
  await patch('owner/assistants/' + secondId, 200, { active: true, permissions: ['buyers'] }, owner);
  await deleteRequest(403, secondAssistant, confirmation);
  await patch('owner/assistants/' + secondId, 200, { active: true, permissions: ['buyers', 'corrections'] }, owner);
  await request('shops/' + otherId + '/buyers/' + foreignBuyer.id, 404,
    { cookie: secondAssistant, method: 'DELETE', body: confirmation });
  await deleteRequest(400, secondAssistant, {});
  const snapshot = await get(root + 'offline', 200, secondAssistant);
  const operation = { accountId: secondId, uuid: randomUUID(), resource: 'buyers', id: disposableBuyer.id, method: 'DELETE',
    fields: confirmation, expected: mutationVersion(snapshot, 'buyers', disposableBuyer.id, 'DELETE', confirmation) };
  const firstDelete = await post(root + 'offline', 200, operation, secondAssistant);
  assert.deepEqual((await post(root + 'offline', 200, operation, secondAssistant)).json, firstDelete.json);
  const remaining = await get(root + 'offline', 200, owner);
  assert.ok(!remaining.buyers.some((row) => row.id === disposableBuyer.id));
  assert.ok(!remaining.entries.some((row) => row.buyerId === disposableBuyer.id));
  await get('shops/' + otherId + '/history/' + foreignBuyer.id, 200, other);
  assert.ok((await get('owner/audit', 200, owner)).some((row) =>
    row.resource === 'buyers' && row.action === 'delete' && row.record_id === disposableBuyer.id && row.actor_id === secondId));

  if (mongo) {
    assert.equal(await db.collection('subscription_renewals').countDocuments({ reference: renewal.reference }), 1);
    await db.collection('workspaces').updateOne({ _id: user.shopId }, { $set: { expires: '2000-01-01' } });
  } else {
    const fixture = new DatabaseSync(file);
    fixture.prepare('UPDATE workspaces SET expires = ? WHERE shop_id = ?').run('2000-01-01', user.shopId);
    fixture.close();
  }
  await get(root + 'dashboard?day=' + today(), 403, owner);
  assert.equal((await get('auth/session', 200, owner)).available, false);
  await post('auth/logout', 200, {}, owner);
  assert.equal((await get('auth/session', 200, owner)).user, null);

  const workspacePath = 'super/workspaces/' + user.shopId;
  const remove = (status, cookie, body) => request(workspacePath, status, { cookie, body, method: 'DELETE' });
  await remove(401, undefined, { password });
  await remove(403, other, { password });
  await remove(403, superSession, {});
  await remove(403, superSession, { password: 'wrong-password' });
  assert.ok((await get('super/workspaces', 200, superSession)).some((row) => row.shop_id === user.shopId));
  await remove(200, superSession, { password });
  await remove(404, superSession, { password });
  assert.ok(!(await get('super/workspaces', 200, superSession)).some((row) => row.shop_id === user.shopId));
  assert.equal((await get('auth/session', 200, secondAssistant)).user, null);
  await get(root + 'dashboard?day=' + today(), 401, secondAssistant);
  await post('auth/login', 403, { mobile: '01900000001', password });
  await patch(workspacePath, 400, { active: true }, superSession);
  await get('shops/' + otherId + '/dashboard?day=' + today(), 200, other);
  assert.ok((await ledger.history(user.shopId, buyer.id)).length > 0);
  const deletion = (await ledger.accounts.auditLog(user.shopId)).find((row) =>
    row.action === 'delete' && row.resource === 'workspace');
  assert.equal(deletion.actor_id, superUser.id);
  assert.equal(deletion.record_id, user.shopId);
  assert.ok(JSON.parse(deletion.after_json).deleted_at);
}

test('verified SQLite accounts enforce tenant, permissions, attribution and subscription access', (t) => verifyWorkspaceBackend(t));
test('full MongoDB backend verifies Google sign-in, permissions, offline receipts and concurrent renewals',
  { skip: !localMongo }, (t) => verifyWorkspaceBackend(t, true));

test('attaches a legacy ledger without losing transactions and verifies an online backup', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'fish-ledger-migration-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, 'legacy.sqlite');
  const snapshot = join(folder, 'backup.sqlite');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE shops(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE) STRICT;
    CREATE TABLE buyers(id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES shops(id), name TEXT NOT NULL,
      market TEXT NOT NULL, UNIQUE(shop_id, name, market), UNIQUE(shop_id, id)) STRICT;
    CREATE TABLE entries(id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL, buyer_id INTEGER NOT NULL, day TEXT NOT NULL,
      kind TEXT NOT NULL, amount INTEGER NOT NULL, fish TEXT, grams INTEGER, rate INTEGER,
      FOREIGN KEY (shop_id, buyer_id) REFERENCES buyers(shop_id, id)) STRICT;
    INSERT INTO shops VALUES (4, 'পুরোনো আড়ৎ');
    INSERT INTO buyers VALUES (9, 4, 'আগের পাইকার', 'বাজার');
    INSERT INTO entries VALUES (10, 4, 9, '2020-01-01', 'payment', 30000, NULL, NULL, NULL);`);
  old.close();
  const ledger = createLedger(file);
  try {
    await assert.rejects(ledger.accounts.bootstrap({ business: 'ভুল আড়ৎ', proprietor: 'মালিক', mobile: '01900000001', password }, 99));
    assert.equal(ledger.accounts.workspace(4), undefined);
    const id = await ledger.accounts.bootstrap({ business: 'পুরোনো আড়ৎ', proprietor: 'আগের মালিক', mobile: '01900000001', password }, 4);
    const session = await ledger.accounts.login({ mobile: '01900000001', password }, 'fixture');
    const user = ledger.accounts.session(session);
    assert.equal(user.id, id);
    assert.equal(user.shopId, 4);
    assert.equal(ledger.history(4, 9)[0].receiverId, null);
    ledger.asUser(user, () => ledger.addEntry(4, { buyerId: 9, day: today(), kind: 'payment', amount: '80' }));
    const command = fileURLToPath(new URL('./manage.js', import.meta.url));
    const result = spawnSync(process.execPath, [command, 'backup', snapshot], { env: { ...process.env, FISH_LEDGER_DB: file } });
    assert.equal(result.status, 0, result.stderr.toString());
    const restored = createLedger(snapshot);
    try {
      assert.equal(restored.accounts.workspace(4).business, 'পুরোনো আড়ৎ'.normalize('NFC'));
      assert.deepEqual(restored.history(4, 9), ledger.history(4, 9));
      assert.ok(restored.accounts.auditLog(4).some((row) => row.actor_id === id && row.resource === 'entries'));
    } finally { restored.close(); }
  } finally { ledger.close(); }
});

test('an operator can provision separate pilot owners without opening public registration', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'fish-ledger-pilot-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, 'pilot.sqlite');
  const command = fileURLToPath(new URL('./manage.js', import.meta.url));
  const owners = [
    { business: 'প্রথম টেস্ট আড়ৎ', proprietor: 'প্রথম মালিক', mobile: '01900000001', password },
    { business: 'দ্বিতীয় টেস্ট আড়ৎ', proprietor: 'দ্বিতীয় মালিক', mobile: '01900000002', password },
  ];
  const provision = (owner) => spawnSync(process.execPath, [command, 'create-owner'], {
    env: { ...process.env, FISH_LEDGER_DB: file }, input: JSON.stringify(owner),
  });
  for (const owner of owners) {
    const result = provision(owner);
    assert.equal(result.status, 0, result.stderr.toString());
  }
  assert.equal(provision(owners[0]).status, 1);

  const ledger = createLedger(file);
  try {
    const users = [];
    for (const owner of owners) {
      const token = await ledger.accounts.login(owner, 'fixture');
      const user = ledger.accounts.session(token);
      assert.equal(user.role, 'owner');
      assert.equal(ledger.accounts.workspace(user.shopId).business, owner.business.normalize('NFC'));
      assert.ok(ledger.accounts.auditLog(user.shopId).some((row) => row.action === 'provision' && row.actor_id === null));
      users.push(user);
    }
    assert.notEqual(users[0].shopId, users[1].shopId);
    assert.equal(ledger.shops().length, 2);
  } finally { ledger.close(); }
});

test('offline sync is isolated, retries are idempotent, and concurrent edits are rejected', async (t) => {
  const ledger = createLedger(':memory:');
  const { id: shop } = ledger.addShop({ name: 'নমুনা আড়ৎ' });
  const accountId = await ledger.accounts.bootstrap({ business: 'নমুনা আড়ৎ', proprietor: 'মালিক', mobile: '01900000001', password }, shop);
  const { id: buyerId } = ledger.addBuyer(shop, { name: 'পরীক্ষার পাইকার', market: 'বাজার' });
  const server = createLedgerServer({ ledger });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); ledger.close(); });
  const base = 'http://127.0.0.1:' + server.address().port + '/api/';
  const headers = { 'Content-Type': 'application/json' };
  const login = await fetch(base + 'auth/login', { method: 'POST', headers, body: JSON.stringify({ mobile: '01900000001', password }) });
  assert.equal(login.status, 200);
  const profile = await fetch(base + 'auth/session').then((response) => response.json());
  assert.equal(profile.googleEnabled, false);
  assert.equal((await fetch(base + 'auth/google', { method: 'POST', headers, body: '{}' })).status, 404);
  assert.equal((await fetch(base + 'auth/google-link', { method: 'POST', headers, body: '{}' })).status, 404);
  assert.equal((await fetch(base + 'auth/google-callback')).status, 404);
  const endpoint = base + 'shops/' + shop + '/offline';
  assert.equal((await fetch(endpoint)).status, 401);
  headers.Cookie = login.headers.get('set-cookie').split(';')[0];
  const send = async (body, status) => {
    const response = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(body) });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  };
  const create = { accountId, uuid: randomUUID(), resource: 'entries', id: null, method: 'POST', expected: null,
    fields: { buyerId, kind: 'payment', day: today(), amount: '70' } };
  await send({ ...create, accountId: accountId + 1 }, 403);
  const result = await send(create, 200);
  assert.deepEqual(await send(create, 200), result);
  assert.equal(ledger.history(shop, buyerId).length, 1);
  const snapshot = await (await fetch(endpoint, { headers })).json();
  const fields = { kind: 'payment', amount: '95' };
  const edit = { accountId, uuid: randomUUID(), resource: 'entries', id: result.id, method: 'PATCH', fields,
    expected: mutationVersion(snapshot, 'entries', result.id, 'PATCH', fields) };
  ledger.updatePayment(shop, result.id, { amount: '80' });
  assert.equal((await send(edit, 409)).code, 'sync_conflict');
  assert.equal(ledger.history(shop, buyerId)[0].amount, 8000);
});
