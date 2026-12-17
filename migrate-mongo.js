import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { MongoClient } from 'mongodb';
import { ledgerCollections, migrationCollection, migrationId } from './mongo-ledger.js';

class MigrationError extends Error {}
const collectionNames = Object.keys(ledgerCollections);
const batchSize = 500;

function sqliteRows(source, table) {
  const { primary } = ledgerCollections[table];
  const statement = source.prepare('SELECT * FROM ' + table + ' ORDER BY ' + primary.join(', '));
  statement.setReadBigInts(true);
  return statement.iterate();
}

function asDocument(row, table) {
  const document = Object.fromEntries(Object.entries(row).map(([key, value]) => {
    if (typeof value !== 'bigint') return [key, value];
    const number = Number(value);
    if (!Number.isSafeInteger(number)) throw new MigrationError('Unsafe integer found in ' + table + '.' + key + '.');
    return [key, number];
  }));
  // Preserve the fingerprint of previous imports when no Google identity is linked.
  if (table === 'accounts' && document.google_sub === null) delete document.google_sub;
  const identity = ledgerCollections[table].primary.map((field) => document[field]);
  if (identity.some((value) => value == null)) throw new MigrationError('Missing primary key in ' + table + '.');
  return { _id: identity.length === 1 ? identity[0] : JSON.stringify(identity), ...document };
}

function addToHash(hash, row) {
  const fields = Object.keys(row).sort();
  hash.update(JSON.stringify(fields.map((key) => [key, row[key]])) + '\n');
}

function describeSource(source) {
  if (source.prepare('PRAGMA quick_check').get().quick_check !== 'ok' || source.prepare('PRAGMA foreign_key_check').get()) {
    throw new MigrationError('SQLite integrity checks failed. Check the source backup.');
  }
  const existing = new Set(source.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map((row) => row.name));
  if (collectionNames.some((table) => !existing.has(table))) {
    throw new MigrationError('Use a backup with the current Fish Ledger SQLite schema.');
  }
  const expectedColumns = {
    buyers: ['phone'], entries: ['note', 'receiver_id', 'receiver_name', 'received_at'], debts: ['note'],
  };
  for (const [table, required] of Object.entries(expectedColumns)) {
    const fields = new Set(source.prepare('PRAGMA table_info(' + table + ')').all().map(({ name }) => name));
    if (required.some((field) => !fields.has(field))) {
      throw new MigrationError('Upgrade a copy of the SQLite backup to the current Fish Ledger schema first.');
    }
  }

  return Object.fromEntries(collectionNames.map((table) => {
    const hash = createHash('sha256');
    let count = 0;
    for (const row of sqliteRows(source, table)) {
      addToHash(hash, asDocument(row, table));
      count++;
    }
    return [table, { count, digest: hash.digest('hex') }];
  }));
}

async function importCollection(source, table, destination, expected) {
  const { primary, indexes } = ledgerCollections[table];
  if (indexes.length) await destination.createIndexes(indexes);
  let writes = [];
  for (const row of sqliteRows(source, table)) {
    const { _id, ...document } = asDocument(row, table);
    writes.push({ updateOne: { filter: { _id }, update: { $setOnInsert: document }, upsert: true } });
    if (writes.length === batchSize) {
      await destination.bulkWrite(writes);
      writes = [];
    }
  }
  if (writes.length) await destination.bulkWrite(writes);

  const order = Object.fromEntries(primary.map((field) => [field, 1]));
  const hash = createHash('sha256');
  let count = 0;
  for await (const document of destination.find({}).sort(order)) {
    addToHash(hash, document);
    count++;
  }
  if (count !== expected.count || hash.digest('hex') !== expected.digest) {
    throw new MigrationError('MongoDB verification failed for ' + table + '. The destination was left for inspection.');
  }
}

export async function migrateMongo(file, { target } = {}) {
  const source = new DatabaseSync(file, { readOnly: true });
  try {
    source.exec('BEGIN');
    const manifest = describeSource(source);
    if (!target) return manifest;

    const fingerprint = createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
    const metadata = target.collection(migrationCollection);
    const previous = await metadata.findOne({ _id: migrationId });
    const existing = await target.listCollections({}, { nameOnly: true }).toArray();
    const allowed = previous ? new Set([migrationCollection, ...collectionNames]) : new Set();
    if (existing.some(({ name }) => !allowed.has(name))) {
      throw new MigrationError('Choose an empty MongoDB database dedicated to this import.');
    }
    await metadata.updateOne({ _id: migrationId }, { $setOnInsert: { fingerprint, startedAt: new Date() } }, { upsert: true });
    const current = await metadata.findOne({ _id: migrationId });
    if (current.fingerprint !== fingerprint) {
      throw new MigrationError('This MongoDB database contains a different SQLite snapshot. Choose a new database.');
    }

    for (const table of collectionNames) {
      await importCollection(source, table, target.collection(table), manifest[table]);
    }
    await metadata.updateOne({ _id: migrationId, completedAt: { $exists: false } },
      { $set: { completedAt: new Date(), counts: Object.fromEntries(collectionNames.map((table) => [table, manifest[table].count])) } });
    return manifest;
  } finally {
    source.close();
  }
}

async function main() {
  const [, , command, file] = process.argv;
  if (!['dry-run', 'apply'].includes(command) || !file) {
    throw new MigrationError('Usage: npm run migrate:mongo -- <dry-run|apply> <sqlite-backup>');
  }

  const uri = process.env.FISH_LEDGER_MONGO_URI;
  const database = process.env.FISH_LEDGER_MONGO_DB;
  if (command === 'apply' && (!uri || !/^fish_ledger_[a-z0-9_]+$/.test(database ?? '') || database.length > 63)) {
    throw new MigrationError('Set FISH_LEDGER_MONGO_URI and a dedicated FISH_LEDGER_MONGO_DB beginning with fish_ledger_.');
  }

  const client = command === 'apply' ? new MongoClient(uri, { serverSelectionTimeoutMS: 6000 }) : null;
  try {
    const manifest = await migrateMongo(resolve(file), { target: client?.db(database) });
    const counts = Object.fromEntries(collectionNames.map((table) => [table, manifest[table].count]));
    console.log(command === 'apply' ? 'MongoDB rows copied and verified.' : 'SQLite snapshot checked. No MongoDB writes made.');
    console.log(JSON.stringify(counts, null, 2));
  } finally {
    await client?.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(); }
  catch (error) {
    console.error(error instanceof MigrationError ? error.message :
      'Migration failed. Check the SQLite backup, MongoDB connection and destination permissions.');
    process.exitCode = 1;
  }
}
