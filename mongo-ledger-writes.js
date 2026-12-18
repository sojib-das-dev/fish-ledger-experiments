import { AsyncLocalStorage } from 'node:async_hooks';
import { AccessError, available } from './account-model.js';
import { insertMongoRecord, lockWorkspace, seedMongoIds, seedWorkspaceLock, withMongoTransaction } from './mongo-storage.js';
import { activityWindow, auditFields, offlineRequestHash } from './ledger-model.js';
import { migrationCollection, migrationId, mongoEntry, readMongoOfflineSnapshot } from './mongo-ledger.js';
import { date, ledgerNote, mobileNumber, name, requireValue, saleAmounts, today, units } from './public/ledger-values.js';
import { mutationVersion } from './public/sync-model.js';

const idTables = [...Object.keys(auditFields), 'audit_events'];
const duplicateBuyer = 'এই নাম ও বাজারে একজন পাইকার আছে। তালিকা থেকে বাছুন।';
const invalidBuyer = 'পাইকার পাওয়া যায়নি অথবা এই নাম ও ঠিকানায় একজন পাইকার আছেন।';
const missingBuyer = 'পাইকার খুঁজে পাওয়া যায়নি।';
const syncConflict = (message) => new AccessError(409, message, 'sync_conflict');

export async function createMongoLedger(client, db) {
  const migration = await db.collection(migrationCollection).findOne({ _id: migrationId });
  if (!migration?.completedAt) throw new Error('A verified MongoDB ledger import is required.');
  const topology = await db.command({ hello: 1 });
  if (!topology.setName && topology.msg !== 'isdbgrid') throw new Error('MongoDB ledger writes require a replica set or sharded cluster.');

  const context = new AsyncLocalStorage();
  await seedMongoIds(db, idTables);
  await db.collection('entries').createIndex({ shop_id: 1, receiver_id: 1, day: 1 }, {
    partialFilterExpression: { kind: 'payment' },
  });
  await db.collection('audit_events').createIndex({ shop_id: 1, actor_id: 1, created_at: 1 });
  for await (const { id } of db.collection('shops').find({}, { projection: { id: 1 } })) {
    await seedWorkspaceLock(db, id);
  }

  function asUser(actor, work) {
    return context.run({ ...context.getStore(), actor }, work);
  }

  function inWorkspace(shop, write, work) {
    const active = context.getStore();
    if (!Number.isSafeInteger(shop) || shop < 1 || (active?.actor && active.actor.shopId !== shop) ||
        (active?.session && active.shop !== shop)) throw new AccessError(404, 'আড়ৎটি পাওয়া যায়নি।');
    if (active?.session) return work();
    return withMongoTransaction(client, (session) => context.run({ ...active, shop, session }, async () => {
      if (write) {
        // This lock is shared with subscription and assistant changes.
        if (!await lockWorkspace(db, shop, session)) throw new AccessError(404, 'আড়ৎটি পাওয়া যায়নি।');
        if (active?.actor) {
          const { actor } = active;
          const workspace = await db.collection('workspaces').findOne({ _id: shop }, { session });
          if (!available(workspace)) throw new AccessError(403, 'আড়ৎ বা সাবস্ক্রিপশন সক্রিয় নেই।', 'workspace_unavailable');
          const account = await db.collection('accounts').findOne({ _id: actor.id, shop_id: shop, active: 1, removed_at: null }, { session });
          if (!account) throw new AccessError(401, 'হিসাব দেখতে লগইন করুন।');
          if (account.role !== actor.role || JSON.stringify(JSON.parse(account.permissions)) !== JSON.stringify(actor.permissions)) {
            throw new AccessError(403, 'এই কাজের অনুমতি নেই।');
          }
        }
      }
      return work();
    }));
  }

  const write = (shop, work) => inWorkspace(shop, true, work);
  const read = (shop, work) => inWorkspace(shop, false, work);
  const options = () => ({ session: context.getStore().session });
  const shopFilter = (filter = {}) => ({ ...filter, shop_id: context.getStore().shop });
  const get = (table, filter, extra) => db.collection(table).findOne(shopFilter(filter), { ...options(), ...extra });
  const rows = (table, filter = {}) => db.collection(table).find(shopFilter(filter), options()).sort({ id: 1 });

  const insert = (table, fields) => insertMongoRecord(db, table, shopFilter(fields), options().session);

  async function audit(table, action, before, after) {
    const actor = context.getStore().actor;
    if (!actor) return;
    const snapshot = (row) => row ? JSON.stringify(Object.fromEntries(auditFields[table].map((field) => [field, row[field]]))) : null;
    await insert('audit_events', {
      actor_id: actor.id, action, resource: table, record_id: (after ?? before).id,
      before_json: snapshot(before), after_json: snapshot(after), created_at: new Date().toISOString(),
    });
  }

  async function create(table, fields) {
    const after = await insert(table, fields);
    await audit(table, 'insert', null, after);
    return after;
  }

  async function update(table, before, changes) {
    await db.collection(table).updateOne(shopFilter({ _id: before._id }), { $set: changes }, options());
    await audit(table, 'update', before, { ...before, ...changes });
  }

  async function remove(table, before) {
    await db.collection(table).deleteOne(shopFilter({ _id: before._id }), options());
    await audit(table, 'delete', before, null);
  }

  async function addEntry(shop, input) {
    return write(shop, async () => {
      const buyerId = Number(input.buyerId);
      requireValue(Number.isSafeInteger(buyerId) && await get('buyers', { id: buyerId }), 'এই আড়তের একজন পাইকার বাছুন।');
      const { kind } = input;
      requireValue(['sale', 'payment', 'opening'].includes(kind), 'লেনদেনের ধরন বাছুন।');
      const buyer_id = buyerId;
      const base = { buyer_id, kind, fish: null, grams: null, rate: null, note: '',
        receiver_id: null, receiver_name: null, received_at: null };
      if (kind === 'opening') {
        const amount = units(input.amount, 2, 'টাকার পরিমাণ', true);
        const saved = await get('entries', { buyer_id, kind: 'opening' });
        const first = await get('entries', { buyer_id, kind: { $ne: 'opening' } }, { sort: { day: 1 } });
        const day = date(input.day ?? saved?.day ?? first?.day ?? today());
        const note = ledgerNote(input.note ?? saved?.note);
        requireValue(!first || day <= first.day, 'শুরুর বকেয়ার তারিখ পাইকারের প্রথম লেনদেনের দিন বা তার আগে দিন।');
        const changes = { day, amount, note };
        if (saved) await update('entries', saved, changes);
        else await create('entries', { ...base, ...changes });
        return {};
      }

      const sale = kind === 'sale'
        ? { fish: name(input.fish, 'মাছের নাম', true) || null, ...saleAmounts(input) }
        : { amount: units(input.amount, 2, 'টাকার পরিমাণ') };
      const day = date(input.day);
      const laterOpening = await get('entries', { buyer_id, kind: 'opening', day: { $gt: day } });
      requireValue(!laterOpening, 'শুরুর বকেয়ার তারিখ থেকে লেনদেন দিন।');
      const receiver = kind === 'payment' ? context.getStore().actor : null;
      const { id } = await create('entries', { ...base, day, ...sale,
        receiver_id: receiver?.id ?? null, receiver_name: receiver?.name ?? null,
        received_at: receiver ? new Date().toISOString() : null });
      return { id };
    });
  }

  function addBuyer(shop, input) {
    const buyer = name(input.name, 'পাইকারের নাম');
    const market = name(input.market, 'বাজারের নাম');
    const opening = String(input.openingAmount ?? '').trim();
    return write(shop, async () => {
      requireValue(!await get('buyers', { name: buyer, market }), duplicateBuyer);
      const { id } = await create('buyers', { name: buyer, market, phone: null });
      if (opening) await addEntry(shop, { buyerId: id, kind: 'opening', day: input.openingDay, amount: opening, note: input.openingNote });
      return { id };
    });
  }

  function setBuyerPhone(shop, id, value) {
    const phone = mobileNumber(value);
    return write(shop, async () => {
      const buyer = await get('buyers', { id });
      requireValue(buyer, missingBuyer);
      await update('buyers', buyer, { phone });
      return { phone };
    });
  }

  function updateBuyer(shop, id, input) {
    const buyerName = name(input.name, 'পাইকারের নাম');
    const market = name(input.market, 'বাজার বা ঠিকানা');
    return write(shop, async () => {
      const buyer = await get('buyers', { id });
      const duplicate = await get('buyers', { id: { $ne: id }, name: buyerName, market });
      requireValue(buyer && !duplicate, invalidBuyer);
      const changes = { name: buyerName, market };
      await update('buyers', buyer, changes);
      return changes;
    });
  }

  function deleteBuyer(shop, id, confirmation) {
    requireValue(confirmation === 'CONFIRM', 'পাইকার মুছতে CONFIRM লিখুন।');
    return write(shop, async () => {
      const buyer = await get('buyers', { id });
      requireValue(buyer, missingBuyer);
      const entries = await rows('entries', { buyer_id: id }).toArray();
      for (const entry of entries) await remove('entries', entry);
      await remove('buyers', buyer);
      return {};
    });
  }

  function changeEntry(shop, id, kind, changes, confirmation) {
    const description = kind === 'sale' ? 'বিক্রির' : 'জমার';
    if (!changes) requireValue(confirmation === 'confirm', description + ' এন্ট্রি মুছতে confirm লিখুন।');
    return write(shop, async () => {
      const entry = await get('entries', { id, kind });
      requireValue(entry, 'এই আড়তে ' + description + ' এন্ট্রিটি পাওয়া যায়নি।');
      if (!changes) { await remove('entries', entry); return {}; }
      await update('entries', entry, changes);
      return { amount: changes.amount };
    });
  }

  function addDebt(shop, input) {
    const fields = { day: date(input.day), name: name(input.name, 'পাওনাদারের নাম'),
      amount: units(input.amount, 2, 'দেনার পরিমাণ'), note: ledgerNote(input.note) };
    return write(shop, async () => ({ id: (await create('debts', fields)).id }));
  }

  async function paidDebt(id) {
    const [payment] = await db.collection('debt_payments').aggregate([
      { $match: shopFilter({ debt_id: id }) }, { $group: { _id: null, total: { $sum: '$amount' } } },
    ], options()).toArray();
    return payment?.total ?? 0;
  }

  function updateDebt(shop, id, input) {
    const creditor = name(input.name, 'পাওনাদারের নাম');
    const amount = units(input.amount, 2, 'দেনার পরিমাণ', true);
    const note = input.note === undefined ? undefined : ledgerNote(input.note);
    return write(shop, async () => {
      const debt = await get('debts', { id });
      requireValue(debt && amount >= await paidDebt(id), 'দেনাটি পাওয়া যায়নি অথবা পরিশোধিত টাকার চেয়ে নতুন অঙ্ক কম।');
      await update('debts', debt, { name: creditor, amount, note: note ?? debt.note });
      return {};
    });
  }

  function payDebt(shop, id, input, paymentDay = today()) {
    const amount = units(input.amount, 2, 'পরিশোধের পরিমাণ');
    const day = date(paymentDay);
    return write(shop, async () => {
      const debt = await get('debts', { id, day });
      requireValue(debt && amount <= debt.amount - await paidDebt(id),
        'আজকের দেনাটি পাওয়া যায়নি অথবা পরিশোধের অঙ্ক বাকি দেনার চেয়ে বেশি।');
      const payment = await create('debt_payments', {
        debt_id: id, day, amount, paid_at: new Date().toISOString(), payer_id: context.getStore().actor?.id ?? null,
      });
      return { id: payment.id };
    });
  }

  function deleteDebt(shop, id, confirmation) {
    requireValue(confirmation === 'confirm', 'দেনা মুছতে নিশ্চিত করুন।');
    return write(shop, async () => {
      const debt = await get('debts', { id });
      requireValue(debt, 'এই আড়তে দেনার এন্ট্রিটি পাওয়া যায়নি।');
      const payments = await rows('debt_payments', { debt_id: id }).toArray();
      for (const payment of payments) await remove('debt_payments', payment);
      await remove('debts', debt);
      return {};
    });
  }

  const snapshot = (shop) => read(shop, () => readMongoOfflineSnapshot(db, shop, options()));

  function offlineWrite(shop, user, operation, apply) {
    const { uuid, resource, id, method, fields, expected } = operation;
    const requestHash = offlineRequestHash(operation);
    return asUser(user, () => write(shop, async () => {
      const key = { account_id: user.id, operation: uuid };
      const receipt = await get('offline_operations', key);
      if (receipt) {
        if (receipt.request_hash !== requestHash) throw syncConflict('সিঙ্ক এন্ট্রির পরিচয় মেলেনি।');
        return JSON.parse(receipt.result);
      }
      const current = method !== 'POST' || fields.kind === 'opening'
        ? mutationVersion(await snapshot(shop), resource, id, method, fields) : null;
      if (JSON.stringify(current) !== JSON.stringify(expected)) {
        throw syncConflict('একই হিসাব অনলাইনে বদলেছে। অফলাইন পরিবর্তনটি এই ব্রাউজারে রাখা হয়েছে।');
      }
      const result = await apply();
      await db.collection('offline_operations').insertOne(shopFilter({
        _id: JSON.stringify([shop, user.id, uuid]), ...key, request_hash: requestHash, result: JSON.stringify(result),
      }), options());
      return result;
    }));
  }

  function history(shop, buyer) {
    return read(shop, async () => {
      requireValue(await get('buyers', { id: buyer }), missingBuyer);
      const entries = await rows('entries', { buyer_id: buyer }).toArray();
      return entries.sort((a, b) => a.day.localeCompare(b.day) || Number(b.kind === 'opening') - Number(a.kind === 'opening') || a.id - b.id)
        .map((entry) => mongoEntry(entry));
    });
  }

  function moderatorActivity(shop, actorId, day) {
    const [start, end] = activityWindow(day);
    return read(shop, async () => {
      const collection = await db.collection('entries').aggregate([
        { $match: shopFilter({ receiver_id: actorId, day, kind: 'payment' }) },
        { $group: { _id: null, amount: { $sum: '$amount' }, count: { $sum: 1 } } },
        { $project: { _id: 0, amount: 1, count: 1 } },
      ], options()).next();
      const activity = await db.collection('audit_events').aggregate([
        { $match: shopFilter({ actor_id: actorId, created_at: { $gte: start, $lt: end } }) },
        { $group: { _id: { resource: '$resource', action: '$action' }, count: { $sum: 1 } } },
        { $project: { _id: 0, resource: '$_id.resource', action: '$_id.action', count: 1 } },
        { $sort: { resource: 1, action: 1 } },
      ], options()).toArray();
      return { day, collection: collection ?? { amount: 0, count: 0 }, activity };
    });
  }

  function dashboard(shop, value) {
    const day = date(value);
    return read(shop, async () => {
      const data = await snapshot(shop);
      const buyers = new Map(data.buyers.map((buyer) => [buyer.id, { ...buyer, previous: 0, sales: 0, payments: 0, activity: 0, balance: 0 }]));
      const opening = [];
      const entries = [];
      const fish = new Set();
      let latest = null;
      let totalPayments = 0;
      const byDay = [...data.entries].sort((a, b) => a.day.localeCompare(b.day) || a.id - b.id);
      for (const row of byDay) if (row.kind === 'sale' && row.fish) fish.add(row.fish);

      for (const row of data.entries) {
        const { id, buyerId, kind, amount, fish: fishName, grams, rate, note } = row;
        if (kind === 'opening') opening.push({ buyerId, day: row.day, amount, note });
        if (row.day > day) continue;
        const buyer = buyers.get(buyerId);
        if (kind === 'payment') totalPayments += amount;
        if (kind !== 'opening') latest = { buyerId, kind, day: row.day };
        if (kind === 'opening' || row.day < day) buyer.previous += kind === 'payment' ? -amount : amount;
        else {
          entries.push({ id, buyerId, kind, amount, fish: fishName, grams, rate });
          buyer.activity++;
          if (kind === 'sale') buyer.sales += amount;
          else buyer.payments += amount;
        }
      }
      for (const buyer of buyers.values()) buyer.balance = buyer.previous + buyer.sales - buyer.payments;
      const debts = data.debts.filter((debt) => debt.day === day).map(({ id, name, amount, note, payments }) =>
        ({ id, name, amount, note, paid: payments.reduce((sum, payment) => sum + payment.amount, 0) }));
      return { buyers: [...buyers.values()], opening, entries, fish: [...fish], latest, debts, totalPayments };
    });
  }

  return {
    asUser, addBuyer, setBuyerPhone, updateBuyer, deleteBuyer, addEntry, addDebt, updateDebt, payDebt, deleteDebt,
    updateSale: (shop, id, input) => changeEntry(shop, id, 'sale', saleAmounts(input)),
    updatePayment: (shop, id, input) => changeEntry(shop, id, 'payment', { amount: units(input.amount, 2, 'জমার পরিমাণ') }),
    deleteSale: (shop, id, confirmation) => changeEntry(shop, id, 'sale', null, confirmation),
    deletePayment: (shop, id, confirmation) => changeEntry(shop, id, 'payment', null, confirmation),
    dashboard, history, moderatorActivity, offlineSnapshot: snapshot, offlineWrite,
  };
}
