import { MongoClient } from 'mongodb';
import { createMongoAccounts } from './mongo-accounts.js';
import { createMongoLedger } from './mongo-ledger-writes.js';

export async function createMongoBackend(client, db) {
  const ledger = await createMongoLedger(client, db);
  const accounts = await createMongoAccounts(client, db);
  const shops = () => db.collection('shops').find({}, { projection: { _id: 0 } }).sort({ id: 1 }).toArray();
  return { ...ledger, accounts, shops };
}

export async function openMongoBackend(env = process.env) {
  const uri = env.FISH_LEDGER_MONGO_URI;
  const database = env.FISH_LEDGER_MONGO_DB;
  if (!uri || !/^fish_ledger_[a-z0-9_]+$/.test(database ?? '') || database.length > 63) {
    throw new Error('Set FISH_LEDGER_MONGO_URI and a dedicated FISH_LEDGER_MONGO_DB beginning with fish_ledger_.');
  }

  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 6000 });
  try {
    const backend = await createMongoBackend(client, client.db(database));
    return { ...backend, close: () => client.close() };
  } catch (error) {
    await client.close();
    throw error;
  }
}
