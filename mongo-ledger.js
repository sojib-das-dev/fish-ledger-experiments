const index = (key, options = {}) => ({ key, ...options });

export const ledgerCollections = {
  shops: { primary: ['id'], indexes: [index({ name: 1 }, { unique: true })] },
  plans: { primary: ['id'], indexes: [index({ name: 1 }, { unique: true })] },
  workspaces: { primary: ['shop_id'], indexes: [index({ plan_id: 1 })] },
  accounts: { primary: ['id'], indexes: [
    index({ mobile: 1 }, { unique: true }),
    index({ shop_id: 1, role: 1 }),
    index({ shop_id: 1 }, { unique: true, partialFilterExpression: { role: 'owner' } }),
  ] },
  buyers: { primary: ['id'], indexes: [
    index({ shop_id: 1, id: 1 }),
    index({ shop_id: 1, name: 1, market: 1 }, { unique: true }),
  ] },
  entries: { primary: ['id'], indexes: [
    index({ shop_id: 1, id: 1 }),
    index({ shop_id: 1, buyer_id: 1, day: 1, id: 1 }),
    index({ shop_id: 1, day: 1, kind: 1 }),
    index({ shop_id: 1, buyer_id: 1 }, { unique: true, partialFilterExpression: { kind: 'opening' } }),
  ] },
  debts: { primary: ['id'], indexes: [index({ shop_id: 1, id: 1 }), index({ shop_id: 1, day: 1 })] },
  debt_payments: { primary: ['id'], indexes: [index({ shop_id: 1, id: 1 }), index({ shop_id: 1, debt_id: 1 })] },
  audit_events: { primary: ['id'], indexes: [index({ shop_id: 1, id: -1 })] },
  subscription_renewals: { primary: ['reference'], indexes: [index({ shop_id: 1 })] },
  offline_operations: { primary: ['shop_id', 'account_id', 'operation'], indexes: [
    index({ shop_id: 1, account_id: 1, operation: 1 }, { unique: true }),
  ] },
};

export const migrationCollection = '_ledger_migrations';
export const migrationId = 'sqlite-ledger-v1';

// This reader is used to compare an imported snapshot to SQLite before a backend cutover.
export async function readMongoOfflineSnapshot(db, shop, { session } = {}) {
  if (!Number.isSafeInteger(shop) || shop < 1) throw new TypeError('A numeric workspace ID is required.');
  const migration = await db.collection(migrationCollection).findOne({ _id: migrationId }, { session });
  if (!migration?.completedAt) throw new Error('The MongoDB ledger import is incomplete.');
  const load = (name, fields) => db.collection(name).find({ shop_id: shop }, {
    session,
    projection: Object.fromEntries([['_id', 0], ...fields.split(' ').map((field) => [field, 1])]),
  }).sort({ id: 1 }).toArray();

  const buyers = await load('buyers', 'id name market phone');
  const entries = await load('entries', 'id buyer_id day kind amount fish grams rate note receiver_id receiver_name received_at');
  const debts = await load('debts', 'id day name amount note');
  const debtPayments = await load('debt_payments', 'debt_id amount paid_at');
  const payments = new Map();
  for (const { debt_id: debtId, amount, paid_at: paidAt } of debtPayments) {
    if (!payments.has(debtId)) payments.set(debtId, []);
    payments.get(debtId).push({ debtId, amount, paidAt });
  }
  return {
    buyers,
    entries: entries.map((entry) => mongoEntry(entry, true)),
    debts: debts.map((debt) => ({ ...debt, payments: payments.get(debt.id) ?? [] })),
  };
}

export function mongoEntry(row, includeBuyer = false) {
  return {
    id: row.id, ...(includeBuyer ? { buyerId: row.buyer_id } : {}), day: row.day, kind: row.kind,
    amount: row.amount, fish: row.fish, grams: row.grams, rate: row.rate, note: row.note,
    receiverId: row.receiver_id, receiverName: row.receiver_name, receivedAt: row.received_at,
  };
}
