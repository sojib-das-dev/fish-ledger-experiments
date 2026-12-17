import { createMongoLedger } from './mongo-ledger-writes.js';
import { createLedgerServer } from './server.js';
import { openMongoBackend } from './mongo-backend.js';
import { createVercelLedgerHandler } from './vercel-ledger.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { MongoClient } from 'mongodb';
import { createLedger, today } from './ledger.js';
import { migrateMongo } from './migrate-mongo.js';
import { readMongoOfflineSnapshot, migrationCollection, migrationId } from './mongo-ledger.js';
import { mutationVersion } from './public/sync-model.js';

async function fixture(t, keepOpen = false) {
  const folder = await mkdtemp(join(tmpdir(), 'fish-ledger-mongo-'));
  if (!keepOpen) t.after(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, 'ledger.sqlite');
  const ledger = createLedger(file);
  const password = 'fixture-password-only';
  try {
    await ledger.accounts.provisionOwner({ business: 'প্রথম আড়ৎ', proprietor: 'প্রথম মালিক', mobile: '01900000001', password });
    await ledger.accounts.provisionOwner({ business: 'দ্বিতীয় আড়ৎ', proprietor: 'দ্বিতীয় মালিক', mobile: '01900000002', password });
    const token = await ledger.accounts.login({ mobile: '01900000001', password }, 'fixture');
    const user = ledger.accounts.session(token);
    const shop = user.shopId;
    const other = ledger.shops().find((item) => item.id !== shop).id;
    const day = today();
    const { id: buyerId } = ledger.asUser(user, () => ledger.addBuyer(shop, { name: 'একই নাম', market: 'বাজার' }));
    ledger.addBuyer(other, { name: 'একই নাম', market: 'বাজার' });
    ledger.asUser(user, () => ledger.addEntry(shop, { kind: 'opening', day, buyerId, amount: '105.01', note: 'আগের খাতা' }));
    ledger.asUser(user, () => ledger.addEntry(shop, { kind: 'payment', day, buyerId, amount: '9.17' }));
    const operation = { uuid: randomUUID(), resource: 'entries', id: null, method: 'POST',
      fields: { kind: 'sale', day, buyerId, fish: 'ইলিশ', rate: '73.49', weight: '2.001' }, expected: null };
    const write = () => ledger.addEntry(shop, operation.fields);
    const result = ledger.offlineWrite(shop, user, operation, write);
    assert.deepEqual(ledger.offlineWrite(shop, user, operation, write), result);
    const debt = ledger.asUser(user, () => ledger.addDebt(shop, { day, name: 'পাওনাদার', amount: '23.09' }));
    ledger.asUser(user, () => ledger.payDebt(shop, debt.id, { amount: '2.07' }));
    return { folder, file, shop, other, buyerId, day, operation, result, user,
      snapshot: ledger.offlineSnapshot(shop), otherSnapshot: ledger.offlineSnapshot(other) };
  } finally { ledger.close(); }
}

test('Mongo migration dry-run validates the SQLite copy and reports durable rows', async (t) => {
  const { file } = await fixture(t);
  const manifest = await migrateMongo(file);
  assert.deepEqual(await migrateMongo(file), manifest);
  assert.equal(manifest.buyers.count, 2);
  assert.equal(manifest.entries.count, 3);
  assert.equal(manifest.debt_payments.count, 1);
  assert.equal(manifest.offline_operations.count, 1);
  assert.ok(manifest.audit_events.count > 0);
  for (const name of ['sessions', 'verification_challenges', 'access_limits']) {
    assert.equal(manifest[name], undefined);
  }

  const source = new DatabaseSync(file);
  source.function('ledger_actor_id', () => null);
  try { source.prepare('UPDATE entries SET amount = ? WHERE kind = ?').run(9007199254740993n, 'opening'); }
  finally { source.close(); }
  await assert.rejects(migrateMongo(file), /Unsafe integer/);
});

const localMongo = process.env.FISH_LEDGER_MONGO_TEST_URI;
test('MongoDB import is repeatable and preserves workspace isolation and offline snapshots', { skip: !localMongo }, async (t) => {
  assert.match(localMongo, /^mongodb:\/\/127\.0\.0\.1:\d+\/?$/);
  const { file, shop, other, buyerId, day, operation, result, user, snapshot, otherSnapshot } = await fixture(t);
  const client = new MongoClient(localMongo, { serverSelectionTimeoutMS: 5000 });
  t.after(() => client.close());
  const target = client.db('fish_ledger_test_' + randomUUID().replaceAll('-', ''));
  const previous = await migrateMongo(file);
  await assert.rejects(readMongoOfflineSnapshot(target, shop), /import is incomplete/);
  assert.deepEqual(await migrateMongo(file, { target }), previous);
  assert.deepEqual(await migrateMongo(file, { target }), previous);
  const imported = await readMongoOfflineSnapshot(target, shop);
  assert.equal(JSON.stringify(imported.entries.map((row) => mutationVersion(imported, 'entries', row.id, 'PATCH', {}))),
    JSON.stringify(snapshot.entries.map((row) => mutationVersion(snapshot, 'entries', row.id, 'PATCH', {}))));
  assert.deepEqual(imported, JSON.parse(JSON.stringify(snapshot)));
  assert.deepEqual(await readMongoOfflineSnapshot(target, other), JSON.parse(JSON.stringify(otherSnapshot)));
  assert.equal(imported.entries.find(({ kind }) => kind === 'payment').receiverId, user.id);
  assert.equal(imported.debts[0].payments[0].amount, 207);
  const receipt = await target.collection('offline_operations').findOne({ shop_id: shop, account_id: user.id, operation: operation.uuid });
  assert.deepEqual(JSON.parse(receipt.result), result);
  assert.equal((await target.collection(migrationCollection).findOne({ _id: migrationId })).counts.entries, 3);
  await assert.rejects(target.collection('entries').insertOne({ _id: 999, id: 999, shop_id: shop, buyer_id: buyerId, day, kind: 'opening' }),
    { code: 11000 });

  const conflicting = client.db('fish_ledger_test_' + randomUUID().replaceAll('-', ''));
  await conflicting.collection('buyers').insertOne({ _id: 99, id: 99 });
  await assert.rejects(migrateMongo(file, { target: conflicting }), /dedicated to this import/);
  assert.equal(await conflicting.collection('buyers').countDocuments(), 1);

  const source = new DatabaseSync(file);
  source.function('ledger_actor_id', () => null);
  try { source.prepare('UPDATE entries SET amount = ? WHERE kind = ?').run(1, 'opening'); }
  finally { source.close(); }
  await assert.rejects(migrateMongo(file, { target }), /different SQLite snapshot/);
  assert.deepEqual(await readMongoOfflineSnapshot(target, shop), imported);
});

test('Mongo ledger HTTP writes match SQLite and commit offline retries exactly once', { skip: !localMongo }, async (t) => {
  const { folder, file, shop, other, buyerId, day, operation, result, user } = await fixture(t, true);
  let sqlite;
  let server;
  const client = new MongoClient(localMongo, { serverSelectionTimeoutMS: 5000 });
  t.after(async () => {
    if (server?.listening) await new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    });
    await client.close();
    sqlite?.close();
    await rm(folder, { recursive: true, force: true });
  });
  const target = client.db('fish_ledger_write_test_' + randomUUID().replaceAll('-', ''));
  await migrateMongo(file, { target });
  sqlite = createLedger(file);
  const mongo = await createMongoLedger(client, target);
  server = createLedgerServer({ ledger: sqlite, workspaceLedger: mongo });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const root = 'http://127.0.0.1:' + server.address().port + '/api/';
  const password = 'fixture-password-only';

  async function login(mobile) {
    const response = await fetch(root + 'auth/login', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mobile, password }) });
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  }
  const owner = await login('01900000001');
  const outside = await login('01900000002');
  const base = 'shops/' + shop + '/';
  async function send(path, method, body, status, cookie = owner) {
    const response = await fetch(root + path, { method, headers: { cookie, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  }

  const sync = (op, status = 200, cookie = owner) => send(base + 'offline', 'POST', { accountId: user.id, ...op }, status, cookie);
  assert.deepEqual(await sync(operation), result, 'preserve the original SQLite receipt after moving data');
  await send(base + 'offline', 'GET', undefined, 404, outside);
  await sync({ ...operation, accountId: user.id + 999 }, 403);

  const makeBuyer = { name: 'নতুন পাইকার', market: 'নতুন বাজার', openingAmount: '8.01', openingNote: 'আগের হিসাব' };
  const { id: newBuyer } = await send(base + 'buyers', 'POST', makeBuyer, 201);
  const sqliteBuyer = sqlite.asUser(user, () => sqlite.addBuyer(shop, makeBuyer)).id;
  assert.equal(newBuyer, sqliteBuyer);

  // Failed multi-document writes must roll back buyer, audit rows and retry receipt.
  const rejected = { uuid: randomUUID(), resource: 'buyers', id: null, method: 'POST', expected: null,
    fields: { ...makeBuyer, name: 'বাতিল পাইকার', openingAmount: 'bad' } };
  const auditCount = await target.collection('audit_events').countDocuments({ shop_id: shop });
  await sync(rejected, 400);
  assert.equal(await target.collection('buyers').countDocuments({ shop_id: shop, name: rejected.fields.name }), 0);
  assert.equal(await target.collection('offline_operations').countDocuments({ operation: rejected.uuid }), 0);
  assert.equal(await target.collection('audit_events').countDocuments({ shop_id: shop }), auditCount);

  const updateOpening = { kind: 'opening', buyerId: newBuyer, amount: '9.50', note: 'সংশোধন' };
  await send(base + 'entries', 'POST', updateOpening, 201);
  sqlite.asUser(user, () => sqlite.addEntry(shop, updateOpening));
  const rename = { kind: 'buyer', name: 'সংশোধিত পাইকার', market: 'নতুন বাজার' };
  await send(base + 'buyers/' + newBuyer, 'PATCH', rename, 200);
  sqlite.asUser(user, () => sqlite.updateBuyer(shop, newBuyer, rename));
  const phone = { phone: '০১৯০০০০০০৩৩' };
  await send(base + 'buyers/' + newBuyer, 'PATCH', phone, 200);
  sqlite.asUser(user, () => sqlite.setBuyerPhone(shop, newBuyer, phone.phone));

  const sale = { uuid: randomUUID(), resource: 'entries', id: null, method: 'POST', expected: null,
    fields: { kind: 'sale', buyerId: newBuyer, day, fish: 'রুই', rate: '13.61', weight: '2.002' } };
  // Race the first delivery with a duplicate, then retry after ignoring the first response.
  const [, one] = await Promise.all([sync(sale), sync(sale)]);
  const two = await sync(sale);
  assert.deepEqual(one, two);
  assert.deepEqual(one, sqlite.offlineWrite(shop, user, sale, () => sqlite.addEntry(shop, sale.fields)));
  assert.equal(await target.collection('entries').countDocuments({ shop_id: shop, buyer_id: newBuyer, kind: 'sale' }), 1);
  const changedRetry = await sync({ ...sale, fields: { ...sale.fields, rate: '31' } }, 409);
  assert.equal(changedRetry.code, 'sync_conflict');

  const initial = await send(base + 'offline', 'GET', undefined, 200);
  const correction = { uuid: randomUUID(), resource: 'entries', id: one.id, method: 'PATCH',
    fields: { kind: 'sale', rate: '31.13', weight: '3.011' } };
  correction.expected = mutationVersion(initial, correction.resource, correction.id, correction.method, correction.fields);
  const correctionResult = await sync(correction);
  assert.deepEqual(await sync(correction), correctionResult, 'retry even after the original precondition became stale');
  assert.deepEqual(correctionResult, sqlite.offlineWrite(shop, user, correction, () => sqlite.updateSale(shop, one.id, correction.fields)));
  assert.equal((await sync({ ...correction, uuid: randomUUID() }, 409)).code, 'sync_conflict');

  const deposit = { kind: 'payment', buyerId: newBuyer, day, amount: '5.18' };
  const { id: payment } = await send(base + 'entries', 'POST', deposit, 201);
  assert.equal(sqlite.asUser(user, () => sqlite.addEntry(shop, deposit)).id, payment);
  await send(base + 'entries/' + payment, 'PATCH', { kind: 'payment', amount: '5.19' }, 200);
  sqlite.asUser(user, () => sqlite.updatePayment(shop, payment, { amount: '5.19' }));
  assert.equal((await target.collection('entries').findOne({ id: payment, shop_id: shop })).receiver_id, user.id);

  const debt = { day, name: 'পরীক্ষার পাওনাদার', amount: '30.00', note: 'নোট' };
  const { id: debtId } = await send(base + 'debts', 'POST', debt, 201);
  assert.equal(sqlite.asUser(user, () => sqlite.addDebt(shop, debt)).id, debtId);
  const pay = { uuid: randomUUID(), resource: 'debts', id: debtId, method: 'POST', expected: null,
    fields: { amount: '18.10', offlineDay: day } };
  // Two clients cannot both use an available balance from the same snapshot.
  const first = fetch(root + base + 'offline', { method: 'POST', headers: { cookie: owner, 'Content-Type': 'application/json' },
    body: JSON.stringify({ accountId: user.id, ...pay }) });
  const second = fetch(root + base + 'offline', { method: 'POST', headers: { cookie: owner, 'Content-Type': 'application/json' },
    body: JSON.stringify({ accountId: user.id, ...pay, uuid: randomUUID() }) });
  const both = await Promise.all([first, second]);
  assert.deepEqual(both.map((response) => response.status).sort(), [200, 400]);
  for (const response of both) await response.json();
  sqlite.asUser(user, () => sqlite.payDebt(shop, debtId, pay.fields, day));
  await send(base + 'debts/' + debtId, 'PATCH', { ...debt, amount: '18.09' }, 400);
  const validDebt = { ...debt, amount: '27.01' };
  await send(base + 'debts/' + debtId, 'PATCH', validDebt, 200);
  sqlite.asUser(user, () => sqlite.updateDebt(shop, debtId, validDebt));

  const dash = await send(base + 'dashboard?day=' + day, 'GET', undefined, 200);
  assert.deepEqual(dash, JSON.parse(JSON.stringify(sqlite.dashboard(shop, day))));
  const history = await send(base + 'history/' + newBuyer, 'GET', undefined, 200);
  const stableHistory = (items) => items.map(({ receivedAt, ...fields }) => fields);
  assert.deepEqual(stableHistory(history), stableHistory(JSON.parse(JSON.stringify(sqlite.history(shop, newBuyer)))));
  assert.ok(history.find((row) => row.id === payment).receivedAt);
  await send('shops/' + other + '/history/' + buyerId, 'GET', undefined, 400, outside);

  const auditRows = await target.collection('audit_events').find({ shop_id: shop, record_id: one.id, resource: 'entries' }).sort({ id: 1 }).toArray();
  assert.equal(auditRows.filter((row) => row.action === 'insert').length, 1);
  assert.equal(auditRows.filter((row) => row.action === 'update').length, 1);
  const edit = auditRows.find((row) => row.action === 'update');
  assert.notEqual(JSON.parse(edit.before_json).amount, JSON.parse(edit.after_json).amount);

  await send(base + 'entries/' + payment, 'DELETE', { kind: 'payment', confirmation: 'confirm' }, 200);
  sqlite.asUser(user, () => sqlite.deletePayment(shop, payment, 'confirm'));
  await send(base + 'entries/' + one.id, 'DELETE', { kind: 'sale', confirmation: 'confirm' }, 200);
  sqlite.asUser(user, () => sqlite.deleteSale(shop, one.id, 'confirm'));
  await send(base + 'debts/' + debtId, 'DELETE', { confirmation: 'confirm' }, 200);
  sqlite.asUser(user, () => sqlite.deleteDebt(shop, debtId, 'confirm'));
  await send(base + 'buyers/' + newBuyer, 'DELETE', { confirmation: 'CONFIRM' }, 200);
  sqlite.asUser(user, () => sqlite.deleteBuyer(shop, newBuyer, 'CONFIRM'));
  assert.equal(await target.collection('debt_payments').countDocuments({ shop_id: shop, debt_id: debtId }), 0);
  assert.equal(await target.collection('entries').countDocuments({ shop_id: shop, buyer_id: newBuyer }), 0);
  const summary = await send(base + 'dashboard?day=' + day, 'GET', undefined, 200);
  assert.deepEqual(summary, JSON.parse(JSON.stringify(sqlite.dashboard(shop, day))));

  const restarted = await createMongoLedger(client, target);
  const next = await restarted.asUser(user, () => restarted.addBuyer(shop, { name: 'আরেক পাইকার', market: 'নতুন বাজার' }));
  assert.ok(next.id > newBuyer, 'do not recycle an ID from an offline receipt after deletion and restart');
  assert.deepEqual(await restarted.offlineWrite(shop, user, sale, () => {
    throw new Error('receipt replay must not rerun the mutation');
  }), one);
});

test('Vercel validates the origin and route before opening MongoDB', async () => {
  let opens = 0;
  const domain = 'fish-ledger-preview.vercel.app';
  const root = 'https://' + domain;
  const handler = createVercelLedgerHandler({
    env: { VERCEL_URL: domain },
    async openBackend() {
      opens += 1;
      return { accounts: { session: () => null, available: () => false } };
    },
  });
  assert.equal((await handler(new Request('https://unapproved.example/api/auth/session'))).status, 403);
  assert.equal((await handler(new Request(root + '/api/auth/session', { headers: { Origin: 'https://unapproved.example' } }))).status, 403);
  assert.equal((await handler(new Request(root + '/api/ledger?ledgerRoute=auth%2F..%2Fsession'))).status, 404);
  assert.equal(opens, 0);
  const paths = ['/api/auth/session', '/api/ledger?ledgerRoute=auth%2Fsession'];
  const replies = await Promise.all(paths.map((path) => handler(new Request(root + path))));
  assert.deepEqual(replies.map((reply) => reply.status), [200, 200]);
  assert.equal(opens, 1, 'overlapping requests reuse the same backend');
});

test('Vercel routes secure login, dated queries and offline retries to MongoDB', { skip: !localMongo }, async (t) => {
  const { file, shop, operation, result, user, snapshot } = await fixture(t);
  assert.match(localMongo, /^mongodb:\/\/127\.0\.0\.1:\d+\/?$/);
  const client = new MongoClient(localMongo, { serverSelectionTimeoutMS: 5000 });
  const db = client.db('fish_ledger_vercel_' + randomUUID().replaceAll('-', ''));
  let backend;
  t.after(async () => {
    await backend?.close();
    await client.close();
  });
  await migrateMongo(file, { target: db });
  const root = 'https://ledger-preview.example';
  const handler = createVercelLedgerHandler({
    env: { FISH_LEDGER_ORIGIN: root, FISH_LEDGER_MONGO_URI: localMongo, FISH_LEDGER_MONGO_DB: db.databaseName },
    async openBackend(env) {
      backend = await openMongoBackend(env);
      return backend;
    },
  });
  const login = await handler(new Request(root + '/api/ledger?ledgerRoute=auth%2Flogin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: root },
    body: JSON.stringify({ mobile: '01900000001', password: 'fixture-password-only' }),
  }));
  assert.equal(login.status, 200);
  const session = login.headers.get('set-cookie');
  assert.match(session, /^__Host-fish_session=.+; Path=\/; HttpOnly; SameSite=Strict; Max-Age=43200; Secure$/);
  assert.equal(login.headers.get('cache-control'), 'no-store');
  const headers = { Cookie: session.split(';')[0] };
  const day = '2020-01-01';
  const dated = await handler(new Request(root + '/api/ledger?ledgerRoute=shops%2F' + shop + '%2Fdashboard&day=' + day, { headers }));
  assert.equal(dated.status, 200);
  assert.deepEqual(await dated.json(), await backend.dashboard(shop, day));
  const path = root + '/api/ledger?ledgerRoute=shops%2F' + shop + '%2Foffline';
  const replay = async (mutation) => {
    const reply = await handler(new Request(path, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', Origin: root },
      body: JSON.stringify({ ...mutation, accountId: user.id }),
    }));
    assert.equal(reply.status, 200);
    return reply.json();
  };
  assert.deepEqual(await replay(operation), result, 'reuse the imported SQLite receipt');
  const newOperation = { ...operation, uuid: randomUUID() };
  const [one, two] = await Promise.all([replay(newOperation), replay(newOperation)]);
  assert.deepEqual(one, two);
  assert.equal((await backend.offlineSnapshot(shop)).entries.length, snapshot.entries.length + 1);
});
