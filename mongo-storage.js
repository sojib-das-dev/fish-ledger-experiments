const transactionOptions = { readPreference: 'primary', readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } };

export const withMongoTransaction = (client, work) =>
  client.withSession((session) => session.withTransaction(() => work(session), transactionOptions));

export async function seedMongoIds(db, tables) {
  const counters = db.collection('_ledger_ids');
  for (const table of tables) {
    const last = await db.collection(table).findOne({}, { sort: { _id: -1 }, projection: { id: 1 } });
    await counters.updateOne({ _id: table }, { $max: { value: last?.id ?? 0 } }, { upsert: true });
  }
}

export async function insertMongoRecord(db, table, fields, session) {
  const counter = await db.collection('_ledger_ids').findOneAndUpdate({ _id: table }, { $inc: { value: 1 } },
    { session, returnDocument: 'after' });
  const id = counter?.value;
  if (!Number.isSafeInteger(id)) throw new Error('Ledger numeric ID counter is missing or exhausted.');
  const record = { _id: id, id, ...fields };
  await db.collection(table).insertOne(record, { session });
  return record;
}

export async function seedWorkspaceLock(db, shop, session) {
  await db.collection('_ledger_write_locks').updateOne({ _id: shop }, { $setOnInsert: { revision: 0 } },
    { session, upsert: true });
}

export async function lockWorkspace(db, shop, session) {
  const result = await db.collection('_ledger_write_locks').updateOne({ _id: shop }, { $inc: { revision: 1 } }, { session });
  return result.matchedCount === 1;
}
