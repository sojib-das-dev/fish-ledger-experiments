import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { MongoClient } from 'mongodb';
import { migrationCollection, migrationId } from './mongo-ledger.js';
import { withMongoTransaction } from './mongo-storage.js';

const tables = ['buyers', 'entries', 'debts'];
const buyerKey = ({ name, market }) => JSON.stringify([name.normalize('NFC'), market.normalize('NFC')]);
const titleKey = (value) => value.normalize('NFC');
const date = (value) => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const id = (value) => Number.isSafeInteger(value) && value > 0;
const integer = (value) => Number.isSafeInteger(value) && value >= 0;
const text = (value) => typeof value === 'string';
const optionalText = (value) => value === null || value === undefined || text(value);
const note = (value) => value === undefined || text(value);
const matchesKeys = (row, permitted) => row && typeof row === 'object' &&
  Object.keys(row).every((key) => permitted.includes(key));

function readBackup(raw) {
  const backup = JSON.parse(raw.replace(/^\uFEFF/, ''));
  assert.ok(backup.format === 'fish-ledger-backup-v1' && backup.demo === true, 'Expected a browser-ledger JSON backup.');
  assert.ok(Array.isArray(backup.queue) && !backup.queue.length, 'The backup has pending sync operations.');
  const data = backup.data;
  for (const table of tables) {
    const rows = data?.[table];
    assert.ok(Array.isArray(rows), 'Missing backup collection ' + table);
    assert.ok(rows.every((row) => id(row?.id)), 'Invalid source IDs in ' + table);
    assert.equal(new Set(rows.map((row) => row.id)).size, rows.length, 'Duplicate source IDs in ' + table);
  }
  const buyers = new Set(data.buyers.map((row) => row.id));
  assert.ok(data.buyers.every((row) => matchesKeys(row, ['id', 'name', 'market', 'phone']) &&
    text(row.name) && text(row.market) && optionalText(row.phone)), 'Invalid or unsupported buyer data.');
  assert.equal(new Set(data.buyers.map(buyerKey)).size, buyers.size, 'Duplicate buyer name and market in the backup.');
  assert.ok(data.entries.every((row) => matchesKeys(row, ['id', 'buyerId', 'day', 'kind', 'amount', 'fish', 'grams', 'rate', 'note']) &&
    buyers.has(row.buyerId) && date(row.day) && integer(row.amount) && note(row.note) &&
    (row.kind === 'sale' ? optionalText(row.fish) && id(row.grams) && id(row.rate) :
      ['opening', 'payment'].includes(row.kind) && row.fish == null && row.grams == null && row.rate == null)),
  'Invalid or unsupported entry data.');
  const openings = data.entries.filter((row) => row.kind === 'opening');
  assert.equal(new Set(openings.map((row) => row.buyerId)).size, openings.length, 'Multiple openings for a buyer.');
  assert.ok(data.debts.every((row) => matchesKeys(row, ['id', 'day', 'name', 'amount', 'note', 'payments']) &&
    date(row.day) && text(row.name) && integer(row.amount) && note(row.note) &&
    (row.payments === undefined || (Array.isArray(row.payments) && row.payments.length === 0))),
  'Invalid debt data or unsupported debt payments.');
  return data;
}

function entryFields(row, buyerId) {
  return { buyer_id: buyerId, day: row.day, kind: row.kind, amount: row.amount, fish: row.fish ?? null,
    grams: row.grams ?? null, rate: row.rate ?? null, note: row.note ?? '' };
}
function debtFields(row) {
  return { day: row.day, name: row.name, amount: row.amount, note: row.note ?? '' };
}

async function reserveIds(db, table, count, session) {
  const counter = await db.collection('_ledger_ids').findOneAndUpdate({ _id: table }, { $inc: { value: count } },
    { session, returnDocument: 'after' });
  assert.ok(Number.isSafeInteger(counter?.value), 'Missing or exhausted counter for ' + table);
  return counter.value - count + 1;
}

async function planImport(db, shop, data, session) {
  const filter = { shop_id: shop };
  const buyers = await db.collection('buyers').find(filter, { session }).toArray();
  const entries = await db.collection('entries').find(filter, { session }).toArray();
  const debts = await db.collection('debts').find(filter, { session }).toArray();
  const byKey = new Map(buyers.map((row) => [buyerKey(row), row]));
  assert.equal(byKey.size, buyers.length, 'Ambiguous buyer identity in the target workspace.');
  const matches = new Map();
  for (const buyer of data.buyers) {
    const found = byKey.get(buyerKey(buyer));
    if (!found) continue;
    assert.ok(found.name === buyer.name && found.market === buyer.market, 'Buyer spelling differs from the current identity.');
    assert.ok(found.phone == null || buyer.phone == null || found.phone === buyer.phone, 'Buyer phone values conflict.');
    matches.set(buyer.id, found);
  }
  const openingBuyers = new Set(entries.filter((row) => row.kind === 'opening').map((row) => row.buyer_id));
  const existingEntries = new Set(entries.map((row) => JSON.stringify(entryFields(row, row.buyer_id))));
  for (const row of data.entries) {
    const matched = matches.get(row.buyerId);
    if (!matched) continue;
    const fields = entryFields(row, matched.id);
    assert.ok(!existingEntries.has(JSON.stringify(fields)), 'An entry already exists in Atlas. Review the overlap before importing.');
    assert.ok(row.kind !== 'opening' || !openingBuyers.has(matched.id), 'Opening balances conflict.');
  }
  const existingDebts = new Set(debts.map((row) => JSON.stringify(debtFields(row))));
  assert.ok(data.debts.every((row) => !existingDebts.has(JSON.stringify(debtFields(row)))), 'A debt already exists in Atlas.');
  return { matches, before: { buyers: buyers.length, entries: entries.length, debts: debts.length } };
}

const totals = (rows) => rows.reduce((sum, row) => sum + BigInt(row.amount), 0n).toString();
const summary = (data) => ({
  buyers: data.buyers.length, entries: data.entries.length, debts: data.debts.length,
  amountsInPaisa: {
    opening: totals(data.entries.filter((row) => row.kind === 'opening')),
    sales: totals(data.entries.filter((row) => row.kind === 'sale')),
    payments: totals(data.entries.filter((row) => row.kind === 'payment')),
    debts: totals(data.debts),
  },
});

async function verify(db, shop, data, manifest, session) {
  const actual = {};
  for (const table of tables) {
    const mapping = manifest.ids[table];
    assert.equal(mapping.length, data[table].length, 'Incomplete source ID mapping.');
    const ids = new Map(mapping.map(({ sourceId, atlasId }) => [sourceId, atlasId]));
    actual[table] = new Map((await db.collection(table).find(
      { shop_id: shop, id: { $in: [...ids.values()] } }, { session },
    ).toArray()).map((row) => [row.id, row]));
    assert.equal(actual[table].size, data[table].length, 'Imported record count mismatch.');
    const buyerIds = new Map(manifest.ids.buyers.map(({ sourceId, atlasId }) => [sourceId, atlasId]));
    for (const row of data[table]) {
      const found = actual[table].get(ids.get(row.id));
      assert.ok(found, 'Missing Atlas record.');
      if (table === 'buyers') {
        assert.deepEqual([found.name, found.market], [row.name, row.market], 'Buyer values changed.');
        if (row.phone != null) assert.equal(found.phone, row.phone, 'Buyer phone changed.');
        continue;
      }
      const fields = table === 'entries' ? entryFields(row, buyerIds.get(row.buyerId)) : debtFields(row);
      assert.deepEqual(Object.fromEntries(Object.keys(fields).map((key) => [key, found[key]])), fields, 'Ledger values changed.');
      assert.equal(found.legacy_id, row.id, 'Original record ID changed.');
    }
  }
}

async function apply(db, shop, data, fingerprint, key, plan, session) {
  const ids = { buyers: [], entries: [], debts: [] };
  const newBuyers = [];
  const buyerIds = new Map();
  const numNew = data.buyers.length - plan.matches.size;
  let buyerId = numNew ? await reserveIds(db, 'buyers', numNew, session) : 0;
  for (const row of data.buyers) {
    const matched = plan.matches.get(row.id);
    const atlasId = matched?.id ?? buyerId++;
    ids.buyers.push({ sourceId: row.id, atlasId });
    buyerIds.set(row.id, atlasId);
    if (!matched) {
      const { name, market, phone } = row;
      newBuyers.push({ _id: atlasId, id: atlasId, shop_id: shop, legacy_id: row.id, name, market, phone: phone ?? null });
    } else if (matched.phone == null && row.phone != null) {
      await db.collection('buyers').updateOne({ _id: atlasId, shop_id: shop }, { $set: { phone: row.phone } }, { session });
    }
  }
  if (newBuyers.length) await db.collection('buyers').insertMany(newBuyers, { session });
  for (const table of ['entries', 'debts']) {
    if (!data[table].length) continue;
    let nextId = await reserveIds(db, table, data[table].length, session);
    const docs = data[table].map((row) => {
      const atlasId = nextId++;
      ids[table].push({ sourceId: row.id, atlasId });
      const fields = table === 'entries'
        ? { ...entryFields(row, buyerIds.get(row.buyerId)), receiver_id: null, receiver_name: null, received_at: null }
        : debtFields(row);
      return { _id: atlasId, id: atlasId, shop_id: shop, legacy_id: row.id, ...fields };
    });
    await db.collection(table).insertMany(docs, { session });
  }
  const manifest = { _id: key, shop_id: shop, fingerprint, ids, before: plan.before, matchedBuyers: plan.matches.size, completedAt: new Date() };
  await verify(db, shop, data, manifest, session);
  await db.collection(migrationCollection).insertOne(manifest, { session });
  return manifest;
}

async function main() {
  const [mode, file, target, business] = process.argv.slice(2);
  const shop = Number(target);
  assert.ok(['dry-run', 'apply', 'verify'].includes(mode) && file && id(shop) && business,
    'Usage: node import-browser-backup.js dry-run|apply|verify <file> <workspace-id> <business-name>');
  const raw = await readFile(file, 'utf8');
  const data = readBackup(raw);
  const fingerprint = createHash('sha256').update(JSON.stringify(data)).digest('hex');
  const name = process.env.FISH_LEDGER_MONGO_DB;
  assert.ok(process.env.FISH_LEDGER_MONGO_URI && /^fish_ledger_[a-z0-9_]+$/.test(name ?? ''), 'Set the Atlas URI and database.');
  const client = new MongoClient(process.env.FISH_LEDGER_MONGO_URI, { serverSelectionTimeoutMS: 9000 });
  try {
    const db = client.db(name);
    const key = 'browser-backup-v1:' + shop;
    const result = await withMongoTransaction(client, async (session) => {
      const workspace = await db.collection('workspaces').findOne({ _id: shop, deleted_at: null }, { session });
      assert.ok(workspace && titleKey(workspace.business) === titleKey(business), 'The target workspace name or ID does not match.');
      const migrations = db.collection(migrationCollection);
      assert.ok((await migrations.findOne({ _id: migrationId }, { session }))?.completedAt, 'The Atlas ledger is not initialized.');
      const previous = await migrations.findOne({ _id: key }, { session });
      if (previous) {
        assert.equal(previous.fingerprint, fingerprint, 'A different backup has already been imported to this workspace.');
        await verify(db, shop, data, previous, session);
        return { status: 'verified', matchedBuyers: previous.matchedBuyers, before: previous.before };
      }
      assert.notEqual(mode, 'verify', 'No completed import was found.');
      const plan = await planImport(db, shop, data, session);
      if (mode === 'dry-run') return { status: 'dry-run', matchedBuyers: plan.matches.size, before: plan.before };
      const lock = await db.collection('_ledger_write_locks').updateOne({ _id: shop }, { $inc: { revision: 1 } }, { session });
      assert.equal(lock.matchedCount, 1, 'The target workspace has no write lock.');
      const manifest = await apply(db, shop, data, fingerprint, key, plan, session);
      return { status: 'imported', matchedBuyers: manifest.matchedBuyers, before: manifest.before };
    });
    console.log(JSON.stringify({ ...result, workspaceId: shop, source: summary(data), fingerprint }));
  } finally {
    await client.close();
  }
}

try { await main(); }
catch (error) {
  console.error(error.code === 'ERR_ASSERTION' ? error.message.split('\n')[0] : 'Browser backup import failed: ' + error.name);
  process.exitCode = 1;
}
