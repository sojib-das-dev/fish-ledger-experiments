import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLedger, today } from './ledger.js';

function setup(t) {
  const ledger = createLedger(':memory:');
  t.after(() => ledger.close());
  const { id: shop } = ledger.addShop({ name: 'নতুন বাজার আড়ৎ' });
  const { id: buyerId } = ledger.addBuyer(shop, { name: 'রুবেল', market: 'নতুন বাজার' });
  const add = (day, kind, input) => ledger.addEntry(shop, { day, kind, buyerId, ...input });
  const balance = (day) => ledger.dashboard(shop, day).buyers[0];
  return { ledger, shop, buyerId, add, balance };
}

test('groups sales, applies a partial payment and carries the balance across absent days', (t) => {
  const { add, balance, ledger, shop, buyerId } = setup(t);
  add('2026-01-01', 'sale', { fish: 'রুই', weight: '১২.৫', rate: '২০০' });
  add('2026-01-01', 'sale', { fish: 'কাতলা', weight: 10, rate: 250 });
  assert.equal(balance('2026-01-01').sales, 500000);
  add('2026-01-02', 'payment', { amount: 4000 });
  assert.equal(balance('2026-01-02').balance, 100000);
  add('2026-01-02', 'sale', { fish: 'ইলিশ', weight: 10, rate: 800 });
  assert.equal(balance('2026-01-02').balance, 900000);
  assert.equal(balance('2026-01-05').previous, 900000);
  assert.equal(balance('2026-01-05').activity, 0);
  assert.equal(ledger.dashboard(shop, '2026-01-01').totalPayments, 0);
  assert.equal(ledger.dashboard(shop, '2026-01-05').totalPayments, 400000);
  assert.deepEqual(ledger.history(shop, buyerId).map(({ fish }) => fish), ['রুই', 'কাতলা', null, 'ইলিশ']);
});

test('opening balance is available on its date, editable without duplication and excluded from sales', (t) => {
  const { add, balance, ledger, shop } = setup(t);
  add('2026-01-02', 'opening', { amount: 1000 });
  assert.equal(balance('2026-01-01').balance, 0);
  assert.equal(balance('2026-01-02').balance, 100000);
  assert.equal(balance('2026-01-02').sales, 0);
  assert.equal(balance('2026-01-02').activity, 0);
  add('2026-01-02', 'opening', { amount: 1200 });
  assert.equal(ledger.dashboard(shop, '2026-01-02').opening.length, 1);
  add('2026-01-02', 'sale', { fish: 'রুই', weight: 10, rate: 300 });
  add('2026-01-02', 'payment', { amount: 500 });
  assert.equal(balance('2026-01-02').balance, 370000);
  assert.throws(() => add('2026-01-03', 'opening', { amount: 1200 }));
});

test('same-name buyers and separate shops keep separate ledgers', (t) => {
  const { add, ledger, shop, buyerId } = setup(t);
  const { id: otherShop } = ledger.addShop({ name: 'পুরান বাজার আড়ৎ' });
  ledger.addBuyer(shop, { name: 'রুবেল', market: 'পৌর মার্কেট' });
  ledger.addBuyer(otherShop, { name: 'রুবেল', market: 'নতুন বাজার' });
  add('2026-01-02', 'opening', { amount: 1000 });
  assert.deepEqual(ledger.dashboard(shop, '2026-01-02').buyers.map(({ balance }) => balance), [100000, 0]);
  assert.equal(ledger.dashboard(otherShop, '2026-01-02').buyers[0].balance, 0);
  assert.throws(() => ledger.history(otherShop, buyerId));
  assert.throws(() => ledger.addEntry(otherShop, { buyerId, day: '2026-01-02', kind: 'payment', amount: 100 }));
  assert.throws(() => ledger.addBuyer(shop, { name: 'রুবেল', market: 'নতুন বাজার' }));
});

test('editing an old sale replaces its amount and updates later balances without changing payments', (t) => {
  const { add, balance, ledger, shop, buyerId } = setup(t);
  add('2026-01-01', 'sale', { fish: 'রুই', weight: 20, rate: 250 });
  add('2026-01-02', 'payment', { amount: 500 });
  const [sale, payment] = ledger.history(shop, buyerId);
  const { id: otherShop } = ledger.addShop({ name: 'অন্য আড়ৎ' });
  assert.throws(() => ledger.updateSale(otherShop, sale.id, { rate: 200, weight: 10 }));
  assert.throws(() => ledger.updateSale(shop, payment.id, { rate: 200, weight: 10 }));
  assert.throws(() => ledger.updateSale(shop, sale.id, { rate: 200, weight: 0 }));
  assert.equal(balance('2026-01-02').balance, 450000);
  ledger.updateSale(shop, sale.id, { rate: '২০০', weight: '১০' });
  assert.deepEqual(ledger.history(shop, buyerId).map(({ id, day, amount }) => [id, day, amount]), [
    [sale.id, '2026-01-01', 200000],
    [payment.id, '2026-01-02', 50000],
  ]);
  assert.equal(balance('2026-01-01').sales, 200000);
  assert.equal(balance('2026-01-02').previous, 200000);
  assert.equal(balance('2026-01-03').balance, 150000);
});

test('fish name is optional and blank names do not appear in suggestions', (t) => {
  const { add, ledger, shop, buyerId } = setup(t);
  const day = '2026-01-02';
  add(day, 'sale', { weight: 2, rate: 100 });
  add(day, 'sale', { fish: ' ', weight: 1, rate: 100 });
  add(day, 'sale', { fish: 'রুই', weight: 1, rate: 100 });
  const dashboard = ledger.dashboard(shop, day);
  assert.equal(dashboard.buyers[0].sales, 40000);
  assert.deepEqual(dashboard.fish, ['রুই']);
  assert.deepEqual(ledger.history(shop, buyerId).map(({ fish }) => fish), [null, null, 'রুই']);
});

test('a mobile number is optional, accepts Bangla digits, and belongs to one buyer and shop', (t) => {
  const { ledger, shop, buyerId, balance } = setup(t);
  const { id: otherShop } = ledger.addShop({ name: 'অন্য আড়ৎ' });
  assert.equal(balance('2026-01-01').phone, null);
  assert.throws(() => ledger.setBuyerPhone(shop, buyerId, '123'));
  assert.throws(() => ledger.setBuyerPhone(otherShop, buyerId, '01700000000'));
  ledger.setBuyerPhone(shop, buyerId, '+৮৮০ ১৭০০-০০০০০০');
  assert.equal(balance('2026-01-01').phone, '01700000000');
});

test('a new buyer and optional opening balance save together', (t) => {
  const { ledger, shop } = setup(t);
  const { id } = ledger.addBuyer(shop, {
    name: 'লিটন', market: 'সানখিপাড়া', openingAmount: '১২৫০.৫০', openingDay: '2026-01-02',
  });
  const buyer = ledger.dashboard(shop, '2026-01-02').buyers.find((row) => row.id === id);
  assert.equal(buyer.previous, 125050);
  assert.equal(buyer.activity, 0);
  assert.equal(ledger.history(shop, id)[0].kind, 'opening');
  assert.throws(() => ledger.addBuyer(shop, {
    name: 'লিটন', market: 'নতুন বাজার', openingAmount: '৫০০', openingDay: '',
  }));
  assert.equal(ledger.dashboard(shop, '2026-01-02').buyers.length, 2);
});

test('payment corrections and confirmed sale deletion recalculate the balances', (t) => {
  const { add, balance, ledger, shop, buyerId } = setup(t);
  add('2026-01-01', 'sale', { fish: 'রুই', weight: 20, rate: 250 });
  add('2026-01-02', 'payment', { amount: 500 });
  const [sale, payment] = ledger.history(shop, buyerId);
  assert.throws(() => ledger.updatePayment(shop, sale.id, { amount: 200 }));
  ledger.updatePayment(shop, payment.id, { amount: '১৫০০' });
  assert.equal(balance('2026-01-02').balance, 350000);
  assert.throws(() => ledger.deleteSale(shop, sale.id, 'CONFIRM'));
  assert.throws(() => ledger.deleteSale(shop, payment.id, 'confirm'));
  ledger.deleteSale(shop, sale.id, 'confirm');
  assert.equal(balance('2026-01-03').balance, -150000);
  assert.deepEqual(ledger.dashboard(shop, '2026-01-03').fish, []);
  assert.equal(ledger.dashboard(shop, '2026-01-03').latest.buyerId, buyerId);
});

test('buyer deletion requires exact confirmation and removes only that buyer’s records', (t) => {
  const { add, ledger, shop, buyerId } = setup(t);
  add('2026-01-01', 'opening', { amount: 200 });
  add('2026-01-02', 'payment', { amount: 100 });
  const { id: keptBuyer } = ledger.addBuyer(shop, { name: 'আলম', market: 'বাজার' });
  const { id: otherShop } = ledger.addShop({ name: 'অন্য আড়ৎ' });
  assert.throws(() => ledger.deleteBuyer(shop, buyerId, 'confirm'));
  assert.throws(() => ledger.deleteBuyer(otherShop, buyerId, 'CONFIRM'));
  assert.equal(ledger.history(shop, buyerId).length, 2);
  ledger.deleteBuyer(shop, buyerId, 'CONFIRM');
  const snapshot = ledger.dashboard(shop, '2026-01-02');
  assert.deepEqual(snapshot.buyers.map(({ id }) => id), [keptBuyer]);
  assert.deepEqual(snapshot.opening, []);
  assert.equal(snapshot.latest, null);
});

test('deleting a payment restores dues on its day and later days', (t) => {
  const { add, balance, ledger, shop, buyerId } = setup(t);
  add('2026-01-01', 'sale', { fish: 'রুই', weight: 10, rate: 250 });
  add('2026-01-02', 'payment', { amount: 500 });
  const [sale, payment] = ledger.history(shop, buyerId);
  const { id: otherShop } = ledger.addShop({ name: 'অন্য আড়ৎ' });
  assert.throws(() => ledger.deletePayment(shop, sale.id, 'confirm'));
  assert.throws(() => ledger.deletePayment(shop, payment.id, 'CONFIRM'));
  assert.throws(() => ledger.deletePayment(otherShop, payment.id, 'confirm'));
  assert.equal(balance('2026-01-03').balance, 200000);
  ledger.deletePayment(shop, payment.id, 'confirm');
  assert.equal(balance('2026-01-02').payments, 0);
  assert.equal(balance('2026-01-03').balance, 250000);
  assert.deepEqual(ledger.history(shop, buyerId), [sale]);
});

test('opening balance notes save without a date and preserve the existing opening date', (t) => {
  const { add, balance, ledger, shop, buyerId } = setup(t);
  add('2026-01-02', 'payment', { amount: 100 });
  ledger.addEntry(shop, { buyerId, kind: 'opening', amount: 500, note: 'পুরোনো খাতার হিসাব' });
  const opening = ledger.dashboard(shop, '2026-01-02').opening[0];
  assert.equal(opening.day, '2026-01-02');
  assert.equal(opening.note, 'পুরোনো খাতার হিসাব');
  assert.equal(balance('2026-01-02').balance, 40000);
  ledger.addEntry(shop, { buyerId, kind: 'opening', amount: 600 });
  assert.equal(ledger.history(shop, buyerId)[0].note, opening.note);
  assert.throws(() => ledger.addEntry(shop, { buyerId, kind: 'opening', amount: 200, note: 'ক'.repeat(501) }));
  ledger.addEntry(shop, { buyerId, kind: 'opening', amount: 600, note: '' });
  const [saved] = ledger.dashboard(shop, '2026-01-02').opening;
  assert.equal(saved.day, opening.day);
  assert.equal(saved.note, '');
});

test('debts can be edited or removed from their own date and shop', (t) => {
  const { add, ledger, shop } = setup(t);
  const { id: otherShop } = ledger.addShop({ name: 'অন্য আড়ৎ' });
  const day = '2026-01-02';
  const previousDay = '2026-01-01';
  add(previousDay, 'opening', { amount: 2500 });
  assert.throws(() => ledger.addDebt(shop, { day, name: ' ', amount: 500 }));
  assert.throws(() => ledger.addDebt(shop, { day, name: 'করিম', amount: 0 }));
  ledger.addDebt(shop, { day: previousDay, name: 'রহিম', amount: 800 });
  const { id } = ledger.addDebt(shop, { day, name: 'করিম', amount: '৫০০.২৫', note: 'পুরোনো দেনা' });
  ledger.addDebt(shop, { day, name: 'সালাম', amount: 300 });
  assert.throws(() => ledger.updateDebt(otherShop, id, { name: 'করিম', amount: 100 }));
  assert.equal(ledger.dashboard(shop, day).debts.reduce((sum, item) => sum + item.amount, 0), 80025);
  assert.equal(ledger.dashboard(shop, day).debts[0].note, 'পুরোনো দেনা'.normalize('NFC'));
  ledger.updateDebt(shop, id, { name: 'করিম মিয়া', amount: 600, note: 'আগের হিসাব মিলিয়ে সংশোধন' });
  const savedDebt = ledger.dashboard(shop, day).debts[0];
  assert.deepEqual({ ...savedDebt }, { id, name: 'করিম মিয়া'.normalize('NFC'), amount: 60000, note: 'আগের হিসাব মিলিয়ে সংশোধন'.normalize('NFC'), paid: 0 });
  ledger.updateDebt(shop, id, { name: 'করিম মিয়া', amount: 600 });
  assert.equal(ledger.dashboard(shop, day).debts[0].note, savedDebt.note);
  assert.equal(ledger.dashboard(shop, day).buyers[0].balance, 250000);
  assert.equal(ledger.dashboard(shop, previousDay).debts[0].amount, 80000);
  assert.deepEqual(ledger.dashboard(otherShop, day).debts, []);
  assert.throws(() => ledger.deleteDebt(shop, id, 'No'));
  assert.throws(() => ledger.deleteDebt(otherShop, id, 'confirm'));
  ledger.deleteDebt(shop, id, 'confirm');
  assert.deepEqual(ledger.dashboard(shop, day).debts.map((item) => item.amount), [30000]);
  assert.equal(ledger.dashboard(shop, previousDay).debts[0].amount, 80000);
  assert.equal(ledger.dashboard(shop, day).buyers[0].balance, 250000);
});

test('settling a debt preserves the original amount and rejects excess or non-today payments', (t) => {
  const { ledger, shop } = setup(t);
  const day = today();
  const { id } = ledger.addDebt(shop, { day, name: 'করিম', amount: '500.75' });
  const { id: prior } = ledger.addDebt(shop, { day: '2020-01-01', name: 'রহিম', amount: 200 });
  const { id: other } = ledger.addShop({ name: 'অন্য আড়ৎ' });
  assert.throws(() => ledger.payDebt(other, id, { amount: 100 }));
  assert.throws(() => ledger.payDebt(shop, prior, { amount: 100 }));
  ledger.payDebt(shop, id, { amount: '৩০০.২৫' });
  assert.throws(() => ledger.payDebt(shop, id, { amount: '200.51' }));
  assert.throws(() => ledger.updateDebt(shop, id, { name: 'করিম', amount: 300 }));
  const partial = ledger.dashboard(shop, day).debts[0];
  assert.equal(partial.amount - partial.paid, 20050);
  ledger.payDebt(shop, id, { amount: '200.50' });
  assert.equal(ledger.dashboard(shop, day).debts[0].paid, 50075);
  assert.throws(() => ledger.payDebt(shop, id, { amount: 1 }));
});

test('renaming a buyer preserves the same ledger and rejects a duplicate in that shop', (t) => {
  const { ledger, shop, buyerId, add } = setup(t);
  const day = today();
  add(day, 'sale', { fish: 'রুই', weight: 2, rate: 100 });
  ledger.addBuyer(shop, { name: 'নমুনা', market: 'বাজার' });
  const { id: other } = ledger.addShop({ name: 'অন্য আড়ৎ' });
  assert.throws(() => ledger.updateBuyer(other, buyerId, { name: 'রুবেল', market: 'নতুন বাজার' }));
  assert.throws(() => ledger.updateBuyer(shop, buyerId, { name: 'নমুনা', market: 'বাজার' }));
  ledger.updateBuyer(shop, buyerId, { name: 'রুবেল মিয়া', market: 'পৌর বাজার' });
  const saved = ledger.dashboard(shop, day).buyers.find(({ id }) => id === buyerId);
  assert.equal(saved.name, 'রুবেল মিয়া'.normalize('NFC'));
  assert.equal(saved.market, 'পৌর বাজার');
  assert.equal(ledger.history(shop, buyerId)[0].amount, 20000);
});
