import { DatabaseSync } from 'node:sqlite';
import { activityWindow, auditFields, offlineRequestHash } from './ledger-model.js';
import { AccessError, createAccounts } from './accounts.js';
import { mutationVersion } from './public/sync-model.js';
import { requireValue, name, date, units, saleAmounts, mobileNumber, ledgerNote, today } from './public/ledger-values.js';
export { today, InputError } from './public/ledger-values.js';

export function createLedger(file) {
  const db = new DatabaseSync(file);
  let actor = null;
  db.function('ledger_actor_id', () => actor?.id ?? null);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS shops (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE
    ) STRICT;
    CREATE TABLE IF NOT EXISTS buyers (
      id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES shops(id),
      name TEXT NOT NULL, market TEXT NOT NULL, phone TEXT,
      UNIQUE(shop_id, name, market), UNIQUE(shop_id, id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS entries (
      id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL, buyer_id INTEGER NOT NULL,
      day TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('sale', 'payment', 'opening')),
      amount INTEGER NOT NULL CHECK(amount >= 0), fish TEXT, grams INTEGER, rate INTEGER, note TEXT NOT NULL DEFAULT '',
      FOREIGN KEY(shop_id, buyer_id) REFERENCES buyers(shop_id, id)
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS one_opening ON entries(shop_id, buyer_id) WHERE kind = 'opening';
    CREATE INDEX IF NOT EXISTS entry_lookup ON entries(shop_id, buyer_id, day);
    CREATE INDEX IF NOT EXISTS entry_shop_day ON entries(shop_id, day, kind);
    CREATE TABLE IF NOT EXISTS debts (
      id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES shops(id),
      day TEXT NOT NULL, name TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK(amount >= 0), note TEXT NOT NULL DEFAULT ''
    ) STRICT;
    CREATE INDEX IF NOT EXISTS debt_day_lookup ON debts(shop_id, day);
    CREATE UNIQUE INDEX IF NOT EXISTS debt_shop_record ON debts(shop_id, id);
    CREATE TABLE IF NOT EXISTS debt_payments (
      id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL, debt_id INTEGER NOT NULL,
      day TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0),
      paid_at TEXT NOT NULL, payer_id INTEGER REFERENCES accounts(id),
      FOREIGN KEY(shop_id, debt_id) REFERENCES debts(shop_id, id) ON DELETE CASCADE
    ) STRICT;
    CREATE INDEX IF NOT EXISTS debt_payment_lookup ON debt_payments(shop_id, debt_id);
  `);
  const accounts = createAccounts(db);
  db.exec(`CREATE TABLE IF NOT EXISTS offline_operations (
    shop_id INTEGER NOT NULL REFERENCES shops(id), account_id INTEGER NOT NULL REFERENCES accounts(id),
    operation TEXT NOT NULL, request_hash TEXT NOT NULL, result TEXT NOT NULL,
    PRIMARY KEY (shop_id, account_id, operation)
  ) STRICT`);
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!db.prepare('PRAGMA table_info(buyers)').all().some(({ name }) => name === 'phone')) {
      db.exec('ALTER TABLE buyers ADD COLUMN phone TEXT');
    }
    if (!db.prepare('PRAGMA table_info(entries)').all().some(({ name }) => name === 'note')) {
      db.exec("ALTER TABLE entries ADD COLUMN note TEXT NOT NULL DEFAULT ''");
    }
    if (!db.prepare('PRAGMA table_info(debts)').all().some(({ name }) => name === 'note')) {
      db.exec("ALTER TABLE debts ADD COLUMN note TEXT NOT NULL DEFAULT ''");
    }
    const entryColumns = new Set(db.prepare('PRAGMA table_info(entries)').all().map(({ name }) => name));
    for (const [column, type] of [['receiver_id', 'INTEGER REFERENCES accounts(id)'], ['receiver_name', 'TEXT'], ['received_at', 'TEXT']]) {
      if (!entryColumns.has(column)) db.exec('ALTER TABLE entries ADD COLUMN ' + column + ' ' + type);
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS entries_receiver_day ON entries(shop_id, receiver_id, day) WHERE kind = 'payment';
      CREATE INDEX IF NOT EXISTS audit_actor_time ON audit_events(shop_id, actor_id, created_at);
    `);
    for (const [table, columns] of Object.entries(auditFields)) {
      const snapshot = (row) => 'json_object(' + columns.map((column) => "'" + column + "', " + row + '.' + column).join(', ') + ')';
      for (const [operation, row, before, after] of [
        ['insert', 'NEW', 'NULL', snapshot('NEW')], ['update', 'NEW', snapshot('OLD'), snapshot('NEW')],
        ['delete', 'OLD', snapshot('OLD'), 'NULL'],
      ]) {
        db.exec(`CREATE TRIGGER IF NOT EXISTS audit_${table}_${operation} AFTER ${operation} ON ${table}
          WHEN ledger_actor_id() IS NOT NULL BEGIN
            INSERT INTO audit_events(shop_id, actor_id, action, resource, record_id, before_json, after_json, created_at)
            VALUES (${row}.shop_id, ledger_actor_id(), '${operation}', '${table}', ${row}.id, ${before}, ${after},
              strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
          END;`);
      }
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    db.close();
    throw error;
  }
  const shops = () => db.prepare('SELECT * FROM shops ORDER BY id').all();
  function asUser(user, work) {
    const previous = actor;
    actor = user;
    try { return work(); } finally { actor = previous; }
  }
  function atomic(work, write = true) {
    if (db.isTransaction) return work();
    db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function addShop(input) {
    const label = name(input.name, 'আড়তের নাম');
    const existing = db.prepare('SELECT id FROM shops WHERE name = ?').get(label);
    requireValue(!existing, 'এই নামে একটি আড়ৎ আছে।');
    return { id: Number(db.prepare('INSERT INTO shops(name) VALUES (?)').run(label).lastInsertRowid) };
  }
  function addBuyer(shop, input) {
    const buyer = name(input.name, 'পাইকারের নাম');
    const market = name(input.market, 'বাজারের নাম');
    const openingAmount = String(input.openingAmount ?? '').trim();
    return atomic(() => {
      const existing = db.prepare('SELECT id FROM buyers WHERE shop_id = ? AND name = ? AND market = ?').get(shop, buyer, market);
      requireValue(!existing, 'এই নাম ও বাজারে একজন পাইকার আছে। তালিকা থেকে বাছুন।');
      const id = Number(db.prepare('INSERT INTO buyers(shop_id, name, market) VALUES (?, ?, ?)').run(shop, buyer, market).lastInsertRowid);
      if (openingAmount) addEntry(shop, { buyerId: id, kind: 'opening', day: input.openingDay, amount: openingAmount, note: input.openingNote });
      return { id };
    });
  }
  function setBuyerPhone(shop, buyer, value) {
    const phone = mobileNumber(value);
    const result = db.prepare('UPDATE buyers SET phone = ? WHERE shop_id = ? AND id = ?').run(phone, shop, buyer);
    requireValue(result.changes === 1, 'পাইকার খুঁজে পাওয়া যায়নি।');
    return { phone };
  }
  function updateBuyer(shop, id, input) {
    const buyer = name(input.name, 'পাইকারের নাম');
    const market = name(input.market, 'বাজার বা ঠিকানা');
    const result = db.prepare(`UPDATE buyers SET name = ?, market = ? WHERE shop_id = ? AND id = ?
      AND NOT EXISTS (SELECT 1 FROM buyers WHERE shop_id = ? AND id <> ? AND name = ? AND market = ?)`)
      .run(buyer, market, shop, id, shop, id, buyer, market);
    requireValue(result.changes === 1, 'পাইকার পাওয়া যায়নি অথবা এই নাম ও ঠিকানায় একজন পাইকার আছেন।');
    return { name: buyer, market };
  }
  function updateSale(shop, id, input) {
    const { grams, rate, amount } = saleAmounts(input);
    const result = db.prepare(`
      UPDATE entries SET grams = ?, rate = ?, amount = ?
      WHERE shop_id = ? AND id = ? AND kind = 'sale'
    `).run(grams, rate, amount, shop, id);
    requireValue(result.changes === 1, 'এই আড়তে বিক্রির এন্ট্রিটি পাওয়া যায়নি।');
    return { amount };
  }
  function updatePayment(shop, id, input) {
    const amount = units(input.amount, 2, 'জমার পরিমাণ');
    const result = db.prepare("UPDATE entries SET amount = ? WHERE shop_id = ? AND id = ? AND kind = 'payment'")
      .run(amount, shop, id);
    requireValue(result.changes === 1, 'এই আড়তে জমার এন্ট্রিটি পাওয়া যায়নি।');
    return { amount };
  }
  function deleteEntry(shop, id, confirmation, kind) {
    const description = kind === 'payment' ? 'জমার' : 'বিক্রির';
    requireValue(confirmation === 'confirm', description + ' এন্ট্রি মুছতে confirm লিখুন।');
    const result = db.prepare('DELETE FROM entries WHERE shop_id = ? AND id = ? AND kind = ?').run(shop, id, kind);
    requireValue(result.changes === 1, 'এই আড়তে ' + description + ' এন্ট্রিটি পাওয়া যায়নি।');
    return {};
  }
  const deleteSale = (shop, id, confirmation) => deleteEntry(shop, id, confirmation, 'sale');
  const deletePayment = (shop, id, confirmation) => deleteEntry(shop, id, confirmation, 'payment');
  function deleteBuyer(shop, id, confirmation) {
    requireValue(confirmation === 'CONFIRM', 'পাইকার মুছতে CONFIRM লিখুন।');
    return atomic(() => {
      db.prepare('DELETE FROM entries WHERE shop_id = ? AND buyer_id = ?').run(shop, id);
      const result = db.prepare('DELETE FROM buyers WHERE shop_id = ? AND id = ?').run(shop, id);
      requireValue(result.changes === 1, 'পাইকার খুঁজে পাওয়া যায়নি।');
      return {};
    });
  }
  function addEntry(shop, input) {
    const buyer = Number(input.buyerId);
    requireValue(Number.isSafeInteger(buyer) && db.prepare('SELECT id FROM buyers WHERE shop_id = ? AND id = ?').get(shop, buyer),
      'এই আড়তের একজন পাইকার বাছুন।');
    const kind = input.kind;
    requireValue(['sale', 'payment', 'opening'].includes(kind), 'লেনদেনের ধরন বাছুন।');
    let fish = null;
    let grams = null;
    let rate = null;
    let amount;
    if (kind === 'sale') {
      fish = name(input.fish, 'মাছের নাম', true) || null;
      ({ grams, rate, amount } = saleAmounts(input));
    } else {
      amount = units(input.amount, 2, 'টাকার পরিমাণ', kind === 'opening');
    }
    if (kind === 'opening') {
      const saved = db.prepare("SELECT day, note FROM entries WHERE shop_id = ? AND buyer_id = ? AND kind = 'opening'").get(shop, buyer);
      const { firstDay } = db.prepare("SELECT MIN(day) AS firstDay FROM entries WHERE shop_id = ? AND buyer_id = ? AND kind != 'opening'").get(shop, buyer);
      const day = date(input.day ?? saved?.day ?? firstDay ?? today());
      const note = ledgerNote(input.note ?? saved?.note);
      requireValue(!firstDay || day <= firstDay, 'শুরুর বকেয়ার তারিখ পাইকারের প্রথম লেনদেনের দিন বা তার আগে দিন।');
      db.prepare(`
        INSERT INTO entries(shop_id, buyer_id, day, kind, amount, note) VALUES (?, ?, ?, 'opening', ?, ?)
        ON CONFLICT(shop_id, buyer_id) WHERE kind = 'opening'
        DO UPDATE SET day = excluded.day, amount = excluded.amount, note = excluded.note
      `).run(shop, buyer, day, amount, note);
      return {};
    }
    const day = date(input.day);
    const laterOpening = db.prepare(`
      SELECT id FROM entries WHERE shop_id = ? AND buyer_id = ? AND kind = 'opening' AND day > ?
    `).get(shop, buyer, day);
    requireValue(!laterOpening, 'শুরুর বকেয়ার তারিখ থেকে লেনদেন দিন।');
    const receiver = kind === 'payment' ? actor : null;
    const result = db.prepare(`
      INSERT INTO entries(shop_id, buyer_id, day, kind, amount, fish, grams, rate, receiver_id, receiver_name, received_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(shop, buyer, day, kind, amount, fish, grams, rate,
      receiver?.id ?? null, receiver?.name ?? null, receiver ? new Date().toISOString() : null);
    return { id: Number(result.lastInsertRowid) };
  }
  function moderatorActivity(shop, actorId, day) {
    const [start, end] = activityWindow(day);
    return atomic(() => {
      const collection = db.prepare(`SELECT COALESCE(SUM(amount), 0) AS amount, COUNT(*) AS count
        FROM entries WHERE shop_id = ? AND receiver_id = ? AND day = ? AND kind = 'payment'`).get(shop, actorId, day);
      const activity = db.prepare(`SELECT resource, action, COUNT(*) AS count FROM audit_events
        WHERE shop_id = ? AND actor_id = ? AND created_at >= ? AND created_at < ?
        GROUP BY resource, action ORDER BY resource, action`).all(shop, actorId, start, end);
      return { day, collection, activity };
    }, false);
  }

  function dashboard(shop, value) {
    const day = date(value);
    const buyers = db.prepare(`
      SELECT b.id, b.name, b.market, b.phone,
        COALESCE(SUM(CASE
          WHEN e.kind = 'opening' OR e.day < ? THEN
            CASE WHEN e.kind = 'payment' THEN -e.amount ELSE e.amount END
          ELSE 0 END), 0) AS previous,
        COALESCE(SUM(CASE WHEN e.day = ? AND e.kind = 'sale' THEN e.amount ELSE 0 END), 0) AS sales,
        COALESCE(SUM(CASE WHEN e.day = ? AND e.kind = 'payment' THEN e.amount ELSE 0 END), 0) AS payments,
        COUNT(CASE WHEN e.day = ? AND e.kind != 'opening' THEN 1 END) AS activity
      FROM buyers b LEFT JOIN entries e ON e.shop_id = b.shop_id AND e.buyer_id = b.id AND e.day <= ?
      WHERE b.shop_id = ? GROUP BY b.id ORDER BY b.id
    `).all(day, day, day, day, day, shop).map((buyer) => ({
      ...buyer, balance: buyer.previous + buyer.sales - buyer.payments,
    }));
    const opening = db.prepare(`
      SELECT buyer_id AS buyerId, day, amount, note FROM entries WHERE shop_id = ? AND kind = 'opening'
    `).all(shop);
    const entries = db.prepare(`
      SELECT id, buyer_id AS buyerId, kind, amount, fish, grams, rate
      FROM entries WHERE shop_id = ? AND day = ? AND kind != 'opening' ORDER BY id
    `).all(shop, day);
    const fish = db.prepare("SELECT DISTINCT fish FROM entries WHERE shop_id = ? AND kind = 'sale' AND fish <> ''").all(shop)
      .map((item) => item.fish);
    const latest = db.prepare(`
      SELECT buyer_id AS buyerId, kind, day FROM entries
      WHERE shop_id = ? AND day <= ? AND kind != 'opening' ORDER BY id DESC LIMIT 1
    `).get(shop, day) ?? null;
    const debts = db.prepare(`SELECT d.id, d.name, d.amount, d.note, COALESCE(SUM(p.amount), 0) AS paid
      FROM debts d LEFT JOIN debt_payments p ON p.shop_id = d.shop_id AND p.debt_id = d.id
      WHERE d.shop_id = ? AND d.day = ? GROUP BY d.id ORDER BY d.id`).all(shop, day);
    const { totalPayments } = db.prepare(`
      SELECT COALESCE(SUM(amount), 0) AS totalPayments
      FROM entries WHERE shop_id = ? AND kind = 'payment' AND day <= ?
    `).get(shop, day);
    return { buyers, opening, entries, fish, latest, debts, totalPayments };
  }
  function addDebt(shop, input) {
    const day = date(input.day);
    const creditor = name(input.name, 'পাওনাদারের নাম');
    const amount = units(input.amount, 2, 'দেনার পরিমাণ');
    const note = ledgerNote(input.note);
    const result = db.prepare('INSERT INTO debts(shop_id, day, name, amount, note) VALUES (?, ?, ?, ?, ?)')
      .run(shop, day, creditor, amount, note);
    return { id: Number(result.lastInsertRowid) };
  }
  function updateDebt(shop, id, input) {
    const creditor = name(input.name, 'পাওনাদারের নাম');
    const amount = units(input.amount, 2, 'দেনার পরিমাণ', true);
    const note = input.note === undefined ? null : ledgerNote(input.note);
    const result = db.prepare(`UPDATE debts SET name = ?, amount = ?, note = COALESCE(?, note) WHERE shop_id = ? AND id = ?
      AND ? >= (SELECT COALESCE(SUM(amount), 0) FROM debt_payments WHERE shop_id = ? AND debt_id = ?)`)
      .run(creditor, amount, note, shop, id, amount, shop, id);
    requireValue(result.changes === 1, 'দেনাটি পাওয়া যায়নি অথবা পরিশোধিত টাকার চেয়ে নতুন অঙ্ক কম।');
    return {};
  }
  function payDebt(shop, id, input, paymentDay = today()) {
    const amount = units(input.amount, 2, 'পরিশোধের পরিমাণ');
    const day = date(paymentDay);
    const result = db.prepare(`INSERT INTO debt_payments(shop_id, debt_id, day, amount, paid_at, payer_id)
      SELECT d.shop_id, d.id, ?, ?, ?, ? FROM debts d WHERE d.shop_id = ? AND d.id = ? AND d.day = ?
      AND ? <= d.amount - (SELECT COALESCE(SUM(amount), 0) FROM debt_payments WHERE shop_id = d.shop_id AND debt_id = d.id)`)
      .run(day, amount, new Date().toISOString(), actor?.id ?? null, shop, id, day, amount);
    requireValue(result.changes === 1, 'আজকের দেনাটি পাওয়া যায়নি অথবা পরিশোধের অঙ্ক বাকি দেনার চেয়ে বেশি।');
    return { id: Number(result.lastInsertRowid) };
  }
  function deleteDebt(shop, id, confirmation) {
    requireValue(confirmation === 'confirm', 'দেনা মুছতে নিশ্চিত করুন।');
    const result = db.prepare('DELETE FROM debts WHERE shop_id = ? AND id = ?').run(shop, id);
    requireValue(result.changes === 1, 'এই আড়তে দেনার এন্ট্রিটি পাওয়া যায়নি।');
    return {};
  }
  function history(shop, buyer) {
    requireValue(db.prepare('SELECT id FROM buyers WHERE shop_id = ? AND id = ?').get(shop, buyer), 'পাইকার খুঁজে পাওয়া যায়নি।');
    return db.prepare(`
      SELECT id, day, kind, amount, fish, grams, rate, note,
        receiver_id AS receiverId, receiver_name AS receiverName, received_at AS receivedAt FROM entries
      WHERE shop_id = ? AND buyer_id = ? ORDER BY day, kind != 'opening', id
    `).all(shop, buyer);
  }
  function offlineSnapshot(shop) {
    return atomic(() => {
      const buyers = db.prepare('SELECT id, name, market, phone FROM buyers WHERE shop_id = ? ORDER BY id').all(shop);
      const entries = db.prepare(`SELECT id, buyer_id AS buyerId, day, kind, amount, fish, grams, rate, note,
        receiver_id AS receiverId, receiver_name AS receiverName, received_at AS receivedAt
        FROM entries WHERE shop_id = ? ORDER BY id`).all(shop);
      const debts = db.prepare('SELECT id, day, name, amount, note FROM debts WHERE shop_id = ? ORDER BY id').all(shop);
      const payments = new Map();
      for (const payment of db.prepare('SELECT debt_id AS debtId, amount, paid_at AS paidAt FROM debt_payments WHERE shop_id = ? ORDER BY id').all(shop)) {
        if (!payments.has(payment.debtId)) payments.set(payment.debtId, []);
        payments.get(payment.debtId).push(payment);
      }
      return { buyers, entries, debts: debts.map((debt) => ({ ...debt, payments: payments.get(debt.id) ?? [] })) };
    }, false);
  }

  function offlineWrite(shop, user, operation, write) {
    const { uuid, resource, id, method, fields, expected } = operation;
    const hash = offlineRequestHash(operation);
    return atomic(() => {
      const stored = db.prepare('SELECT request_hash, result FROM offline_operations WHERE shop_id = ? AND account_id = ? AND operation = ?')
        .get(shop, user.id, uuid);
      if (stored) {
        if (stored.request_hash !== hash) throw new AccessError(409, 'সিঙ্ক এন্ট্রির পরিচয় মেলেনি।', 'sync_conflict');
        return JSON.parse(stored.result);
      }
      const needsRecord = method !== 'POST' || fields.kind === 'opening';
      const current = needsRecord ? mutationVersion(offlineSnapshot(shop), resource, id, method, fields) : null;
      if (JSON.stringify(current) !== JSON.stringify(expected)) {
        throw new AccessError(409, 'একই হিসাব অনলাইনে বদলেছে। অফলাইন পরিবর্তনটি এই ব্রাউজারে রাখা হয়েছে।', 'sync_conflict');
      }
      const result = asUser(user, write);
      db.prepare('INSERT INTO offline_operations VALUES (?, ?, ?, ?, ?)').run(shop, user.id, uuid, hash, JSON.stringify(result));
      return result;
    });
  }
  return { accounts, asUser, shops, addShop, addBuyer, setBuyerPhone, updateBuyer, addEntry, updateSale, updatePayment, deleteSale, deletePayment, deleteBuyer, addDebt, updateDebt, payDebt, deleteDebt, dashboard, history, moderatorActivity, offlineSnapshot, offlineWrite, close: () => db.close() };
}
