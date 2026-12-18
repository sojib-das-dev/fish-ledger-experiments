import { randomUUID } from 'node:crypto';
import { name, mobileNumber, requireValue, today, units } from './public/ledger-values.js';
import { AccessError, afterDays, assistantPermissions, available, checkPassword, digest, ownerFields, passwordHash,
  profile, sessionMinutes, timestamp, token, validToken } from './account-model.js';
export { AccessError, permissions } from './account-model.js';

export function createAccounts(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS plans (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, days INTEGER NOT NULL CHECK (days > 0),
      price INTEGER NOT NULL CHECK (price >= 0), active INTEGER NOT NULL DEFAULT 1
    ) STRICT;
    INSERT OR IGNORE INTO plans(id, name, days, price) VALUES(1, 'ট্রায়াল', 14, 0);
    CREATE TABLE IF NOT EXISTS workspaces (
      shop_id INTEGER PRIMARY KEY REFERENCES shops(id), business TEXT NOT NULL, proprietor TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1, plan_id INTEGER NOT NULL REFERENCES plans(id),
      starts TEXT NOT NULL, expires TEXT NOT NULL, created_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY, shop_id INTEGER REFERENCES workspaces(shop_id), name TEXT NOT NULL,
      mobile TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, role TEXT NOT NULL,
      permissions TEXT NOT NULL DEFAULT '[]', active INTEGER NOT NULL DEFAULT 1, removed_at TEXT,
      CHECK ((role = 'super' AND shop_id IS NULL) OR (role IN ('owner', 'assistant') AND shop_id IS NOT NULL))
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS workspace_owner ON accounts(shop_id) WHERE role = 'owner';
    CREATE INDEX IF NOT EXISTS account_workspace ON accounts(shop_id, role);
    CREATE TABLE IF NOT EXISTS sessions (
      digest TEXT PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id), expires INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS session_account ON sessions(account_id);
    CREATE TABLE IF NOT EXISTS verification_challenges (
      digest TEXT PRIMARY KEY, mobile TEXT NOT NULL, provider_id TEXT NOT NULL, expires INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS access_limits (
      key TEXT PRIMARY KEY, expires INTEGER NOT NULL, attempts INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS audit_events (
      id INTEGER PRIMARY KEY, shop_id INTEGER REFERENCES shops(id), actor_id INTEGER REFERENCES accounts(id),
      action TEXT NOT NULL, resource TEXT NOT NULL, record_id INTEGER NOT NULL,
      before_json TEXT, after_json TEXT, created_at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS audit_workspace ON audit_events(shop_id, id DESC);
    CREATE TABLE IF NOT EXISTS subscription_renewals (
      reference TEXT PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES workspaces(shop_id),
      plan_id INTEGER NOT NULL REFERENCES plans(id), price INTEGER NOT NULL, expires TEXT NOT NULL
    ) STRICT;
  `);

  transaction(() => {
    if (!db.prepare('PRAGMA table_info(accounts)').all().some((column) => column.name === 'google_sub')) {
      db.exec('ALTER TABLE accounts ADD COLUMN google_sub TEXT');
    }
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS account_google_subject ON accounts(google_sub)');
    if (!db.prepare('PRAGMA table_info(workspaces)').all().some((column) => column.name === 'deleted_at')) {
      db.exec('ALTER TABLE workspaces ADD COLUMN deleted_at TEXT');
    }
  });

  function transaction(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function audit(shop, actor, action, resource, id, before, after) {
    db.prepare(`INSERT INTO audit_events(shop_id, actor_id, action, resource, record_id, before_json, after_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(shop, actor, action, resource, id,
      before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, timestamp());
  }

  const workspace = (id) => db.prepare(`SELECT w.*, p.name AS plan FROM workspaces w JOIN plans p ON p.id = w.plan_id
    WHERE w.shop_id = ? AND w.deleted_at IS NULL`).get(id);
  const account = (mobile) => db.prepare('SELECT * FROM accounts WHERE mobile = ?').get(mobile);
  const accountById = (id) => db.prepare('SELECT * FROM accounts WHERE id = ?').get(id);

  function limit(key, max, minutes) {
    const now = Date.now();
    const { attempts } = db.prepare(`INSERT INTO access_limits(key, expires, attempts) VALUES (?, ?, 1)
      ON CONFLICT(key) DO UPDATE SET attempts = CASE WHEN expires <= ? THEN 1 ELSE attempts + 1 END,
      expires = CASE WHEN expires <= ? THEN excluded.expires ELSE expires END RETURNING attempts`)
      .get(digest(key), now + minutes * 60000, now, now);
    if (attempts > max) throw new AccessError(429, 'অনেকবার চেষ্টা হয়েছে। কিছুক্ষণ পরে আবার চেষ্টা করুন।');
  }

  function createSession(id) {
    const value = token();
    db.prepare('DELETE FROM sessions WHERE expires <= ?').run(Date.now());
    db.prepare('INSERT INTO sessions(digest, account_id, expires) VALUES (?, ?, ?)')
      .run(digest(value), id, Date.now() + sessionMinutes * 60000);
    return value;
  }

  function session(value) {
    if (!validToken(value)) return null;
    const row = db.prepare(`SELECT a.* FROM sessions s JOIN accounts a ON a.id = s.account_id
      WHERE s.digest = ? AND s.expires > ? AND a.active = 1 AND a.removed_at IS NULL`).get(digest(value), Date.now());
    return row && (!row.shop_id || workspace(row.shop_id)) ? profile(row) : null;
  }

  function logout(value) {
    if (!value) return;
    transaction(() => {
      const user = session(value);
      db.prepare('DELETE FROM sessions WHERE digest = ?').run(digest(value));
      if (user?.shopId) audit(user.shopId, user.id, 'logout', 'account', user.id);
    });
  }

  async function login(input, ip) {
    limit('login-ip:' + ip, 60, 15);
    const phone = mobileNumber(input.mobile);
    limit('login-phone:' + phone, 12, 15);
    const row = account(phone);
    const valid = await checkPassword(input.password, row?.password_hash);
    const current = valid && accountById(row.id);
    if (!current?.active || current.removed_at || current.password_hash !== row.password_hash) {
      throw new AccessError(401, 'মোবাইল নম্বর বা পাসওয়ার্ড সঠিক নয়।');
    }
    db.prepare('DELETE FROM access_limits WHERE key = ?').run(digest('login-phone:' + phone));
    return transaction(() => {
      if (row.shop_id && !workspace(row.shop_id)) throw new AccessError(403, 'এই আড়তের অ্যাকাউন্ট বন্ধ আছে।');
      if (row.shop_id) audit(row.shop_id, row.id, 'login', 'account', row.id);
      return createSession(row.id);
    });
  }

  function linkGoogle(sessionToken, subject) {
    return transaction(() => {
      const user = session(sessionToken);
      if (!user) throw new AccessError(401, 'আবার লগইন করে Google অ্যাকাউন্ট যুক্ত করুন।');
      const linked = db.prepare('SELECT id FROM accounts WHERE google_sub = ?').get(subject);
      const row = accountById(user.id);
      requireValue((!linked || linked.id === user.id) && (!row.google_sub || row.google_sub === subject),
        'এই Google অ্যাকাউন্ট যুক্ত করা যায়নি।');
      db.prepare('UPDATE accounts SET google_sub = ? WHERE id = ?').run(subject, user.id);
    });
  }

  function loginGoogle(subject) {
    return transaction(() => {
      const row = db.prepare('SELECT * FROM accounts WHERE google_sub = ? AND active = 1 AND removed_at IS NULL').get(subject);
      if (!row) throw new AccessError(401, 'এই Google অ্যাকাউন্ট দিয়ে লগইন করা যায়নি।');
      if (row.shop_id && !workspace(row.shop_id)) throw new AccessError(403, 'এই আড়তের অ্যাকাউন্ট বন্ধ আছে।');
      if (row.shop_id) audit(row.shop_id, row.id, 'login', 'account', row.id);
      return createSession(row.id);
    });
  }

  async function requestOtp(input, ip, delivery) {
    limit('otp-ip:' + ip, 15, 60);
    const phone = mobileNumber(input.mobile);
    limit('otp-phone-minute:' + phone, 1, 1);
    limit('otp-phone-hour:' + phone, 4, 60);
    requireValue(!account(phone), 'এই মোবাইল নম্বরে রেজিস্ট্রেশন করা যাচ্ছে না।');
    const providerId = await delivery.send(phone);
    const value = token();
    const now = Date.now();
    db.prepare('DELETE FROM verification_challenges WHERE expires <= ? OR mobile = ?').run(now, phone);
    db.prepare('INSERT INTO verification_challenges(digest, mobile, provider_id, expires) VALUES (?, ?, ?, ?)')
      .run(digest(value), phone, providerId, now + 10 * 60000);
    return { challenge: value };
  }

  function addOwner(input, hash, legacyId, action = 'register', actorId = null) {
    requireValue(!account(input.mobile), 'এই মোবাইল নম্বরে আগে থেকেই একটি অ্যাকাউন্ট আছে।');
    const shop = legacyId ?? Number(db.prepare('INSERT INTO shops(name) VALUES (?)').run('workspace-' + randomUUID()).lastInsertRowid);
    requireValue(!workspace(shop) && db.prepare('SELECT id FROM shops WHERE id = ?').get(shop), 'আড়ৎটি খালি বা পাওয়া যায়নি।');
    const day = today();
    const { days } = db.prepare('SELECT days FROM plans WHERE id = 1').get();
    db.prepare(`INSERT INTO workspaces(shop_id, business, proprietor, plan_id, starts, expires, created_at)
      VALUES (?, ?, ?, 1, ?, ?, ?)`).run(shop, input.business, input.proprietor, day, afterDays(day, days - 1), timestamp());
    const id = Number(db.prepare(`INSERT INTO accounts(shop_id, name, mobile, password_hash, role)
      VALUES (?, ?, ?, ?, 'owner')`).run(shop, input.owner ?? input.proprietor, input.mobile, hash).lastInsertRowid);
    audit(shop, action === 'provision' ? actorId : id, action, 'workspace', shop, null, workspace(shop));
    return id;
  }

  async function register(input, ip, delivery) {
    limit('registration-ip:' + ip, 40, 15);
    const fields = ownerFields({ ...input, owner: undefined });
    const code = String(input.code ?? '').replace(/[০-৯]/g, (digit) => '০১২৩৪৫৬৭৮৯'.indexOf(digit));
    requireValue(/^\d{4,10}$/.test(code) && typeof input.challenge === 'string' && /^[A-Za-z0-9_-]{43}$/.test(input.challenge), 'সঠিক WhatsApp OTP দিন।');
    const key = digest(input.challenge);
    const request = db.prepare('SELECT * FROM verification_challenges WHERE digest = ? AND mobile = ? AND expires > ?')
      .get(key, fields.mobile, Date.now());
    requireValue(request && !account(fields.mobile), 'নতুন WhatsApp OTP নিন।');
    limit('otp-check:' + key, 5, 10);
    const hash = await passwordHash(input.password);
    requireValue(await delivery.check(request.provider_id, code), 'OTP সঠিক নয় বা মেয়াদ শেষ হয়েছে।');
    return transaction(() => {
      requireValue(db.prepare('DELETE FROM verification_challenges WHERE digest = ? AND expires > ?')
        .run(key, Date.now()).changes === 1, 'নতুন WhatsApp OTP নিন।');
      return createSession(addOwner(fields, hash));
    });
  }

  async function bootstrap(input, legacyId) {
    const hash = await passwordHash(input.password);
    if (legacyId !== undefined) return transaction(() => addOwner(ownerFields(input), hash, legacyId, 'attach'));
    const mobile = mobileNumber(input.mobile);
    const label = name(input.name, 'সুপার অ্যাডমিনের নাম');
    return transaction(() => {
      requireValue(!account(mobile), 'এই মোবাইল নম্বরে একটি অ্যাকাউন্ট আছে।');
      return Number(db.prepare("INSERT INTO accounts(name, mobile, password_hash, role) VALUES (?, ?, ?, 'super')")
        .run(label, mobile, hash).lastInsertRowid);
    });
  }

  async function provisionOwner(input, actorId) {
    const fields = ownerFields(input);
    const hash = await passwordHash(input.password);
    return transaction(() => addOwner(fields, hash, undefined, 'provision', actorId));
  }

  function assistants(shop) {
    return db.prepare("SELECT * FROM accounts WHERE shop_id = ? AND role = 'assistant' AND removed_at IS NULL ORDER BY id")
      .all(shop).map(profile);
  }

  async function addAssistant(user, input) {
    const phone = mobileNumber(input.mobile);
    const label = name(input.name, 'মডারেটরর নাম');
    const rules = assistantPermissions(input.permissions);
    const hash = await passwordHash(input.password);
    return transaction(() => {
      requireValue(available(workspace(user.shopId)), 'আড়তের সাবস্ক্রিপশন সক্রিয় করুন।');
      requireValue(assistants(user.shopId).length < 2, 'সর্বোচ্চ দুইজন মডারেটর রাখা যাবে।');
      requireValue(!account(phone), 'এই মোবাইল নম্বরে একটি অ্যাকাউন্ট আছে।');
      const id = Number(db.prepare(`INSERT INTO accounts(shop_id, name, mobile, password_hash, role, permissions)
        VALUES (?, ?, ?, ?, 'assistant', ?)`).run(user.shopId, label, phone, hash, JSON.stringify(rules)).lastInsertRowid);
      audit(user.shopId, user.id, 'create', 'assistant', id, null, profile(accountById(id)));
      return { id };
    });
  }

  function changeAssistant(user, id, input, remove) {
    return transaction(() => {
      const row = accountById(id);
      requireValue(row?.shop_id === user.shopId && row.role === 'assistant' && !row.removed_at, 'মডারেটর পাওয়া যায়নি।');
      requireValue(remove || typeof input.active === 'boolean', 'অ্যাকাউন্টের অবস্থা বাছুন।');
      const rules = input.permissions === undefined ? row.permissions : JSON.stringify(assistantPermissions(input.permissions));
      db.prepare('UPDATE accounts SET active = ?, removed_at = ?, permissions = ? WHERE id = ?')
        .run(Number(!remove && input.active), remove ? timestamp() : null, rules, id);
      if (remove || !input.active) db.prepare('DELETE FROM sessions WHERE account_id = ?').run(id);
      audit(user.shopId, user.id, remove ? 'remove' : 'update', 'assistant', id, profile(row), profile(accountById(id)));
      return {};
    });
  }

  const plans = () => db.prepare('SELECT * FROM plans ORDER BY id').all();
  function savePlan(user, id, input) {
    const label = name(input.name, 'প্ল্যানের নাম');
    const days = Number(input.days);
    const price = units(input.price, 2, 'প্ল্যানের মূল্য', true);
    requireValue(Number.isInteger(days) && days >= 1 && days <= 3660, 'প্ল্যানের মেয়াদ ১ থেকে ৩৬৬০ দিন দিন।');
    requireValue(typeof input.active === 'boolean', 'প্ল্যানের অবস্থা বাছুন।');
    return transaction(() => {
      const before = id && plans().find((plan) => plan.id === id);
      requireValue(!id || before, 'প্ল্যান পাওয়া যায়নি।');
      requireValue(!plans().some((plan) => plan.name === label && plan.id !== id), 'এই নামে একটি প্ল্যান আছে।');
      requireValue(id !== 1 || (input.active && price === 0), 'প্রাথমিক ট্রায়াল প্ল্যান বিনামূল্যে ও সক্রিয় রাখুন।');
      if (id) db.prepare('UPDATE plans SET name = ?, days = ?, price = ?, active = ? WHERE id = ?')
        .run(label, days, price, Number(input.active), id);
      else id = Number(db.prepare('INSERT INTO plans(name, days, price, active) VALUES (?, ?, ?, ?)')
        .run(label, days, price, Number(input.active)).lastInsertRowid);
      audit(null, user.id, before ? 'update' : 'create', 'plan', id, before, plans().find((plan) => plan.id === id));
      return { id };
    });
  }

  function listWorkspaces() {
    return db.prepare(`SELECT w.*, p.name AS plan FROM workspaces w JOIN plans p ON p.id = w.plan_id
      WHERE w.deleted_at IS NULL ORDER BY w.created_at DESC, w.shop_id DESC`).all().map((row) => ({ ...row, available: available(row) }));
  }

  function updateSubscription(user, id, input) {
    return transaction(() => {
      const before = workspace(id);
      requireValue(before, 'আড়ৎ পাওয়া যায়নি।');
      let { plan_id: planId, starts, expires, active } = before;
      const reference = String(input.reference ?? '').trim();
      requireValue(reference.length <= 150, 'পেমেন্ট রেফারেন্স সর্বোচ্চ ১৫০ অক্ষর দিন।');
      if (input.active !== undefined) {
        requireValue(typeof input.active === 'boolean', 'অ্যাকাউন্টের অবস্থা বাছুন।');
        active = Number(input.active);
      }
      if (input.planId !== undefined) {
        const plan = plans().find((item) => item.id === Number(input.planId) && item.active);
        requireValue(plan, 'সক্রিয় প্ল্যান বাছুন।');
        const recorded = reference && db.prepare('SELECT * FROM subscription_renewals WHERE reference = ?').get(reference);
        if (recorded) {
          requireValue(recorded.shop_id === id && recorded.plan_id === plan.id, 'পেমেন্ট রেফারেন্স আগে ব্যবহৃত হয়েছে।');
          return { expires: recorded.expires };
        }
        planId = plan.id;
        const day = today();
        if (expires < day) { starts = day; expires = afterDays(day, plan.days - 1); }
        else expires = afterDays(expires, plan.days);
        if (reference) db.prepare('INSERT INTO subscription_renewals VALUES (?, ?, ?, ?, ?)')
          .run(reference, id, plan.id, plan.price, expires);
      } else requireValue(!reference, 'রেফারেন্সের সঙ্গে একটি প্ল্যান বাছুন।');
      db.prepare('UPDATE workspaces SET plan_id = ?, starts = ?, expires = ?, active = ? WHERE shop_id = ?')
        .run(planId, starts, expires, active, id);
      audit(id, user.id, 'update', 'subscription', id, before, workspace(id));
      return { expires };
    });
  }

  async function deleteWorkspace(user, id, password, sessionToken) {
    const key = 'workspace-delete:' + user.id;
    limit(key, 5, 15);
    const actor = accountById(user.id);
    if (!await checkPassword(password, actor?.password_hash)) {
      throw new AccessError(403, 'সুপার অ্যাডমিনের পাসওয়ার্ড সঠিক নয়।');
    }
    return transaction(() => {
      const current = session(sessionToken);
      if (current?.id !== user.id || current.role !== 'super' || accountById(user.id).password_hash !== actor.password_hash) {
        throw new AccessError(403, 'সুপার অ্যাডমিন হিসেবে আবার লগইন করুন।');
      }
      const before = workspace(id);
      if (!before) throw new AccessError(404, 'আড়ৎ পাওয়া যায়নি।');
      const removedAt = timestamp();
      db.prepare('UPDATE workspaces SET active = 0, deleted_at = ? WHERE shop_id = ?').run(removedAt, id);
      db.prepare('DELETE FROM sessions WHERE account_id IN (SELECT id FROM accounts WHERE shop_id = ?)').run(id);
      audit(id, user.id, 'delete', 'workspace', id, before, { deleted_at: removedAt });
      db.prepare('DELETE FROM access_limits WHERE key = ?').run(digest(key));
      return {};
    });
  }

  function auditLog(shop, before = Number.MAX_SAFE_INTEGER) {
    return db.prepare(`SELECT e.*, a.name AS actorName FROM audit_events e LEFT JOIN accounts a ON a.id = e.actor_id
      WHERE e.shop_id = ? AND e.id < ? ORDER BY e.id DESC LIMIT 50`).all(shop, before);
  }

  function cleanup() {
    const now = Date.now();
    for (const table of ['sessions', 'verification_challenges', 'access_limits']) db.prepare('DELETE FROM ' + table + ' WHERE expires <= ?').run(now);
  }

  return { workspace, available, session, logout, login, linkGoogle, loginGoogle, requestOtp, register, bootstrap, provisionOwner, assistants, addAssistant,
    changeAssistant, plans, savePlan, listWorkspaces, updateSubscription, deleteWorkspace, auditLog, cleanup };
}
