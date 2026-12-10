const fields = (item, keys) => item ? keys.map((key) => item[key] ?? null) : null;
const entryFields = ['day', 'kind', 'amount', 'fish', 'grams', 'rate', 'note'];

function entryVersion(item) {
  const value = fields(item, entryFields);
  if (value) value[6] ??= '';
  return value;
}

export function mutationVersion(data, resource, id, method, input) {
  if (resource === 'entries') {
    if (method !== 'POST') return entryVersion(data.entries.find((item) => item.id === id));
    if (input.kind === 'opening') return entryVersion(data.entries.find((item) => item.buyerId === Number(input.buyerId) && item.kind === 'opening'));
    return null;
  }
  if (resource === 'buyers' && id) {
    const buyer = fields(data.buyers.find((item) => item.id === id), ['name', 'market', 'phone']);
    return method === 'DELETE' ? [buyer, data.entries.filter((item) => item.buyerId === id).map(entryVersion).sort((a, b) =>
      JSON.stringify(a).localeCompare(JSON.stringify(b)))] : buyer;
  }
  if (resource === 'debts' && id && method !== 'POST') {
    const debt = data.debts.find((item) => item.id === id);
    return debt ? [...fields(debt, ['name', 'day', 'amount', 'note']),
      (debt.payments ?? []).reduce((sum, payment) => sum + payment.amount, 0)] : null;
  }
  return null;
}
