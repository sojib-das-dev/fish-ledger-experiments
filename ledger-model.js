import { createHash } from 'node:crypto';

export function activityWindow(day) {
  const start = Date.parse(day + 'T00:00:00+06:00');
  return [new Date(start).toISOString(), new Date(start + 86400000).toISOString()];
}

export const auditFields = {
  buyers: ['name', 'market', 'phone'],
  debts: ['name', 'day', 'amount', 'note'],
  debt_payments: ['debt_id', 'day', 'amount', 'paid_at', 'payer_id'],
  entries: ['buyer_id', 'day', 'kind', 'amount', 'fish', 'grams', 'rate', 'note', 'receiver_id', 'receiver_name', 'received_at'],
};

export function offlineRequestHash({ resource, id, method, fields, expected }) {
  return createHash('sha256').update(JSON.stringify([resource, id, method, fields, expected])).digest('hex');
}
