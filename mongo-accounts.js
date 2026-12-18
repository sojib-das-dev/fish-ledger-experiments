import { randomUUID } from 'node:crypto';
import { AccessError, afterDays, assistantPermissions, available, checkPassword, digest, ownerFields,
  passwordHash, profile, sessionMinutes, timestamp, token, validToken } from './account-model.js';
import { insertMongoRecord, lockWorkspace, seedMongoIds, seedWorkspaceLock, withMongoTransaction } from './mongo-storage.js';
import { mobileNumber, name, requireValue, today, units } from './public/ledger-values.js';

const authTables = ['sessions', 'verification_challenges', 'access_limits'];

export async function createMongoAccounts(client, db) {
  const control = db.collection('_ledger_account_lock');
  await control.updateOne({ _id: 'accounts' }, { $setOnInsert: { revision: 0 } }, { upsert: true });
  await seedMongoIds(db, ['shops', 'accounts', 'plans', 'audit_events']);
  for (const table of authTables) await db.collection(table).createIndex({ expires: 1 }, { expireAfterSeconds: 0 });
  await db.collection('sessions').createIndex({ account_id: 1 });

  const accounts = db.collection('accounts');
  await accounts.createIndex({ google_sub: 1 }, {
    unique: true, partialFilterExpression: { google_sub: { $type: 'string' } },
  });
  const sessions = db.collection('sessions');
  const challenges = db.collection('verification_challenges');
  const limits = db.collection('access_limits');
  const workspaces = db.collection('workspaces');
  const planStore = db.collection('plans');
  const renewals = db.collection('subscription_renewals');

  async function change(work, shop) {
    return withMongoTransaction(client, async (session) => {
      // Some invariants span workspaces, such as unique mobile numbers and renewal references.
      await control.updateOne({ _id: 'accounts' }, { $inc: { revision: 1 } }, { session });
      if (shop !== undefined) await lockWorkspace(db, shop, session);
      return work(session);
    });
  }

  const audit = (session, shop, actor, action, resource, id, before, after) => insertMongoRecord(db, 'audit_events', {
    shop_id: shop, actor_id: actor, action, resource, record_id: id,
    before_json: before ? JSON.stringify(before) : null, after_json: after ? JSON.stringify(after) : null, created_at: timestamp(),
  }, session);

  const joinPlan = [
    { $lookup: { from: 'plans', localField: 'plan_id', foreignField: '_id', as: 'planRow' } },
    { $unwind: '$planRow' }, { $set: { plan: '$planRow.name' } }, { $project: { _id: 0, planRow: 0 } },
  ];
  async function workspace(id, session) {
    if (!id) return undefined;
    return await workspaces.aggregate([{ $match: { _id: id, deleted_at: null } }, ...joinPlan], { session }).next() ?? undefined;
  }
  const account = (mobile, session) => accounts.findOne({ mobile }, { session });
  const accountById = (id, session) => accounts.findOne({ _id: id }, { session });

  async function limit(key, max, minutes) {
    const now = new Date();
    const reset = { $lte: [{ $ifNull: ['$expires', now] }, now] };
    const selector = { _id: digest(key) };
    const update = [{ $set: {
      attempts: { $cond: [reset, 1, { $add: ['$attempts', 1] }] },
      expires: { $cond: [reset, new Date(now.getTime() + minutes * 60000), '$expires'] },
    } }];
    const options = { upsert: true, returnDocument: 'after' };
    let row;
    try { row = await limits.findOneAndUpdate(selector, update, options); }
    catch (error) {
      if (error.code !== 11000) throw error;
      row = await limits.findOneAndUpdate(selector, update, options);
    }
    if (row.attempts > max) throw new AccessError(429, 'অনেকবার চেষ্টা হয়েছে। কিছুক্ষণ পরে আবার চেষ্টা করুন।');
  }

  async function createSession(id, session) {
    const value = token();
    await sessions.insertOne({ _id: digest(value), account_id: id, expires: new Date(Date.now() + sessionMinutes * 60000) }, { session });
    return value;
  }

  async function getSession(value, session) {
    if (!validToken(value)) return null;
    const row = await sessions.findOne({ _id: digest(value), expires: { $gt: new Date() } }, { session });
    if (!row) return null;
    const user = await accounts.findOne({ _id: row.account_id, active: 1, removed_at: null }, { session });
    return user && (!user.shop_id || await workspace(user.shop_id, session)) ? profile(user) : null;
  }

  async function logout(value) {
    if (!validToken(value)) return;
    await withMongoTransaction(client, async (session) => {
      const row = await sessions.findOneAndDelete({ _id: digest(value) }, { session });
      if (!row || row.expires <= new Date()) return;
      const user = await accounts.findOne({ _id: row.account_id, active: 1, removed_at: null }, { session });
      if (user?.shop_id) await audit(session, user.shop_id, user.id, 'logout', 'account', user.id);
    });
  }

  async function login(input, ip) {
    await limit('login-ip:' + ip, 60, 15);
    const phone = mobileNumber(input.mobile);
    await limit('login-phone:' + phone, 12, 15);
    const row = await account(phone);
    const valid = await checkPassword(input.password, row?.password_hash);
    if (!valid) throw new AccessError(401, 'মোবাইল নম্বর বা পাসওয়ার্ড সঠিক নয়।');
    return change(async (session) => {
      const current = await accountById(row.id, session);
      if (!current?.active || current.removed_at || current.password_hash !== row.password_hash) {
        throw new AccessError(401, 'মোবাইল নম্বর বা পাসওয়ার্ড সঠিক নয়।');
      }
      await limits.deleteOne({ _id: digest('login-phone:' + phone) }, { session });
      if (current.shop_id && !await workspace(current.shop_id, session)) throw new AccessError(403, 'এই আড়তের অ্যাকাউন্ট বন্ধ আছে।');
      if (current.shop_id) await audit(session, current.shop_id, current.id, 'login', 'account', current.id);
      return createSession(current.id, session);
    });
  }

  async function linkGoogle(sessionToken, subject) {
    await change(async (session) => {
      const user = await getSession(sessionToken, session);
      if (!user) throw new AccessError(401, 'আবার লগইন করে Google অ্যাকাউন্ট যুক্ত করুন।');
      const linked = await accounts.findOne({ google_sub: subject }, { session });
      const row = await accountById(user.id, session);
      requireValue((!linked || linked.id === user.id) && (!row.google_sub || row.google_sub === subject),
        'এই Google অ্যাকাউন্ট যুক্ত করা যায়নি।');
      await accounts.updateOne({ _id: user.id }, { $set: { google_sub: subject } }, { session });
    });
  }

  async function loginGoogle(subject) {
    return change(async (session) => {
      const row = await accounts.findOne({ google_sub: subject, active: 1, removed_at: null }, { session });
      if (!row) throw new AccessError(401, 'এই Google অ্যাকাউন্ট দিয়ে লগইন করা যায়নি।');
      if (row.shop_id && !await workspace(row.shop_id, session)) throw new AccessError(403, 'এই আড়তের অ্যাকাউন্ট বন্ধ আছে।');
      if (row.shop_id) await audit(session, row.shop_id, row.id, 'login', 'account', row.id);
      return createSession(row.id, session);
    });
  }

  async function requestOtp(input, ip, delivery) {
    await limit('otp-ip:' + ip, 15, 60);
    const phone = mobileNumber(input.mobile);
    await limit('otp-phone-minute:' + phone, 1, 1);
    await limit('otp-phone-hour:' + phone, 4, 60);
    requireValue(!await account(phone), 'এই মোবাইল নম্বরে রেজিস্ট্রেশন করা যাচ্ছে না।');
    const provider_id = await delivery.send(phone);
    const value = token();
    await challenges.replaceOne({ _id: phone }, { _id: phone, digest: digest(value), provider_id,
      expires: new Date(Date.now() + 10 * 60000) }, { upsert: true });
    return { challenge: value };
  }

  const newAccount = (session, fields) => insertMongoRecord(db, 'accounts', {
    permissions: '[]', active: 1, removed_at: null, ...fields,
  }, session);

  async function addOwner(input, hash, session, legacyId, action = 'register', actorId = null) {
    requireValue(!await account(input.mobile, session), 'এই মোবাইল নম্বরে আগে থেকেই একটি অ্যাকাউন্ট আছে।');
    const shop = legacyId ?? (await insertMongoRecord(db, 'shops', { name: 'workspace-' + randomUUID() }, session)).id;
    requireValue(!await workspace(shop, session) && await db.collection('shops').findOne({ _id: shop }, { session }),
      'আড়ৎটি খালি বা পাওয়া যায়নি।');
    await seedWorkspaceLock(db, shop, session);
    const day = today();
    const trial = await planStore.findOne({ _id: 1 }, { session });
    await workspaces.insertOne({ _id: shop, shop_id: shop, business: input.business, proprietor: input.proprietor,
      active: 1, plan_id: 1, starts: day, expires: afterDays(day, trial.days - 1), created_at: timestamp() }, { session });
    const { id } = await newAccount(session, { shop_id: shop, name: input.owner ?? input.proprietor,
      mobile: input.mobile, password_hash: hash, role: 'owner' });
    await audit(session, shop, action === 'provision' ? actorId : id, action, 'workspace', shop, null, await workspace(shop, session));
    return id;
  }

  async function register(input, ip, delivery) {
    await limit('registration-ip:' + ip, 40, 15);
    const fields = ownerFields({ ...input, owner: undefined });
    const code = String(input.code ?? '').replace(/[০-৯]/g, (digit) => '০১২৩৪৫৬৭৮৯'.indexOf(digit));
    requireValue(/^\d{4,10}$/.test(code) && validToken(input.challenge), 'সঠিক WhatsApp OTP দিন।');
    const key = digest(input.challenge);
    const match = { _id: fields.mobile, digest: key };
    const request = await challenges.findOne({ ...match, expires: { $gt: new Date() } });
    requireValue(request && !await account(fields.mobile), 'নতুন WhatsApp OTP নিন।');
    await limit('otp-check:' + key, 5, 10);
    const hash = await passwordHash(input.password);
    requireValue(await delivery.check(request.provider_id, code), 'OTP সঠিক নয় বা মেয়াদ শেষ হয়েছে।');
    return change(async (session) => {
      const result = await challenges.deleteOne({ ...match, expires: { $gt: new Date() } }, { session });
      requireValue(result.deletedCount === 1, 'নতুন WhatsApp OTP নিন।');
      const id = await addOwner(fields, hash, session);
      return createSession(id, session);
    });
  }

  async function bootstrap(input, legacyId) {
    const hash = await passwordHash(input.password);
    if (legacyId !== undefined) return change((session) => addOwner(ownerFields(input), hash, session, legacyId, 'attach'), legacyId);
    const mobile = mobileNumber(input.mobile);
    const label = name(input.name, 'সুপার অ্যাডমিনের নাম');
    return change(async (session) => {
      requireValue(!await account(mobile, session), 'এই মোবাইল নম্বরে একটি অ্যাকাউন্ট আছে।');
      const { id } = await newAccount(session, { shop_id: null, name: label, mobile, password_hash: hash, role: 'super' });
      return id;
    });
  }

  async function provisionOwner(input, actorId) {
    const fields = ownerFields(input);
    const hash = await passwordHash(input.password);
    return change((session) => addOwner(fields, hash, session, undefined, 'provision', actorId));
  }

  const assistantFilter = (shop) => ({ shop_id: shop, role: 'assistant', removed_at: null });
  async function assistants(shop) {
    return (await accounts.find(assistantFilter(shop)).sort({ id: 1 }).toArray()).map(profile);
  }

  async function addAssistant(user, input) {
    const mobile = mobileNumber(input.mobile);
    const label = name(input.name, 'মডারেটরর নাম');
    const rules = assistantPermissions(input.permissions);
    const hash = await passwordHash(input.password);
    return change(async (session) => {
      requireValue(available(await workspace(user.shopId, session)), 'আড়তের সাবস্ক্রিপশন সক্রিয় করুন।');
      requireValue(await accounts.countDocuments(assistantFilter(user.shopId), { session }) < 2, 'সর্বোচ্চ দুইজন মডারেটর রাখা যাবে।');
      requireValue(!await account(mobile, session), 'এই মোবাইল নম্বরে একটি অ্যাকাউন্ট আছে।');
      const saved = await newAccount(session, { shop_id: user.shopId, name: label, mobile, password_hash: hash,
        role: 'assistant', permissions: JSON.stringify(rules) });
      await audit(session, user.shopId, user.id, 'create', 'assistant', saved.id, null, profile(saved));
      return { id: saved.id };
    }, user.shopId);
  }

  function changeAssistant(user, id, input, remove) {
    return change(async (session) => {
      if (!available(await workspace(user.shopId, session))) {
        throw new AccessError(403, 'আড়ৎ বা সাবস্ক্রিপশন সক্রিয় নেই।', 'workspace_unavailable');
      }
      const filter = { _id: id, ...assistantFilter(user.shopId) };
      const row = await accounts.findOne(filter, { session });
      requireValue(row, 'মডারেটর পাওয়া যায়নি।');
      requireValue(remove || typeof input.active === 'boolean', 'অ্যাকাউন্টের অবস্থা বাছুন।');
      const rules = input.permissions === undefined ? row.permissions : JSON.stringify(assistantPermissions(input.permissions));
      const changes = { active: Number(!remove && input.active), removed_at: remove ? timestamp() : null, permissions: rules };
      await accounts.updateOne(filter, { $set: changes }, { session });
      if (!changes.active) await sessions.deleteMany({ account_id: id }, { session });
      await audit(session, user.shopId, user.id, remove ? 'remove' : 'update', 'assistant', id, profile(row), profile({ ...row, ...changes }));
      return {};
    }, user.shopId);
  }

  const plans = () => planStore.find({}, { projection: { _id: 0 } }).sort({ id: 1 }).toArray();
  function savePlan(user, id, input) {
    const label = name(input.name, 'প্ল্যানের নাম');
    const days = Number(input.days);
    const price = units(input.price, 2, 'প্ল্যানের মূল্য', true);
    requireValue(Number.isInteger(days) && days >= 1 && days <= 3660, 'প্ল্যানের মেয়াদ ১ থেকে ৩৬৬০ দিন দিন।');
    requireValue(typeof input.active === 'boolean', 'প্ল্যানের অবস্থা বাছুন।');
    return change(async (session) => {
      const before = id && await planStore.findOne({ _id: id }, { session, projection: { _id: 0 } });
      requireValue(!id || before, 'প্ল্যান পাওয়া যায়নি।');
      requireValue(!await planStore.findOne({ name: label, _id: { $ne: id } }, { session }), 'এই নামে একটি প্ল্যান আছে।');
      requireValue(id !== 1 || (input.active && price === 0), 'প্রাথমিক ট্রায়াল প্ল্যান বিনামূল্যে ও সক্রিয় রাখুন।');
      const changes = { name: label, days, price, active: Number(input.active) };
      const planId = before ? id : (await insertMongoRecord(db, 'plans', changes, session)).id;
      if (before) await planStore.updateOne({ _id: id }, { $set: changes }, { session });
      await audit(session, null, user.id, before ? 'update' : 'create', 'plan', planId, before, { id: planId, ...changes });
      return { id: planId };
    });
  }

  async function listWorkspaces() {
    const rows = await workspaces.aggregate([
      { $match: { deleted_at: null } }, { $sort: { created_at: -1, shop_id: -1 } }, ...joinPlan,
    ]).toArray();
    return rows.map((row) => ({ ...row, available: available(row) }));
  }

  function updateSubscription(user, id, input) {
    return change(async (session) => {
      const before = await workspace(id, session);
      requireValue(before, 'আড়ৎ পাওয়া যায়নি।');
      let { plan_id: planId, starts, expires, active } = before;
      const reference = String(input.reference ?? '').trim();
      requireValue(reference.length <= 150, 'পেমেন্ট রেফারেন্স সর্বোচ্চ ১৫০ অক্ষর দিন।');
      if (input.active !== undefined) {
        requireValue(typeof input.active === 'boolean', 'অ্যাকাউন্টের অবস্থা বাছুন।');
        active = Number(input.active);
      }
      if (input.planId !== undefined) {
        const plan = await planStore.findOne({ _id: Number(input.planId), active: 1 }, { session });
        requireValue(plan, 'সক্রিয় প্ল্যান বাছুন।');
        const recorded = reference && await renewals.findOne({ _id: reference }, { session });
        if (recorded) {
          requireValue(recorded.shop_id === id && recorded.plan_id === plan.id, 'পেমেন্ট রেফারেন্স আগে ব্যবহৃত হয়েছে।');
          return { expires: recorded.expires };
        }
        planId = plan.id;
        const day = today();
        if (expires < day) {
          starts = day;
          expires = afterDays(day, plan.days - 1);
        } else expires = afterDays(expires, plan.days);
        if (reference) await renewals.insertOne({ _id: reference, reference, shop_id: id, plan_id: plan.id, price: plan.price, expires }, { session });
      } else requireValue(!reference, 'রেফারেন্সের সঙ্গে একটি প্ল্যান বাছুন।');
      await workspaces.updateOne({ _id: id }, { $set: { plan_id: planId, starts, expires, active } }, { session });
      await audit(session, id, user.id, 'update', 'subscription', id, before, await workspace(id, session));
      return { expires };
    }, id);
  }

  async function deleteWorkspace(user, id, password, sessionToken) {
    const key = 'workspace-delete:' + user.id;
    await limit(key, 5, 15);
    const actor = await accountById(user.id);
    if (!await checkPassword(password, actor?.password_hash)) {
      throw new AccessError(403, 'সুপার অ্যাডমিনের পাসওয়ার্ড সঠিক নয়।');
    }
    return change(async (session) => {
      const current = await getSession(sessionToken, session);
      if (current?.id !== user.id || current.role !== 'super' ||
          (await accountById(user.id, session)).password_hash !== actor.password_hash) {
        throw new AccessError(403, 'সুপার অ্যাডমিন হিসেবে আবার লগইন করুন।');
      }
      const before = await workspace(id, session);
      if (!before) throw new AccessError(404, 'আড়ৎ পাওয়া যায়নি।');
      const removedAt = timestamp();
      await workspaces.updateOne({ _id: id }, { $set: { active: 0, deleted_at: removedAt } }, { session });
      const members = await accounts.distinct('id', { shop_id: id }, { session });
      await sessions.deleteMany({ account_id: { $in: members } }, { session });
      await audit(session, id, user.id, 'delete', 'workspace', id, before, { deleted_at: removedAt });
      await limits.deleteOne({ _id: digest(key) }, { session });
      return {};
    }, id);
  }

  function auditLog(shop, before = Number.MAX_SAFE_INTEGER) {
    return db.collection('audit_events').aggregate([
      { $match: { shop_id: shop, id: { $lt: before } } }, { $sort: { id: -1 } }, { $limit: 50 },
      { $lookup: { from: 'accounts', localField: 'actor_id', foreignField: '_id', as: 'actor' } },
      { $set: { actorName: { $ifNull: [{ $first: '$actor.name' }, null] } } }, { $project: { _id: 0, actor: 0 } },
    ]).toArray();
  }

  async function cleanup() {
    const expires = { $lte: new Date() };
    for (const table of authTables) await db.collection(table).deleteMany({ expires });
  }

  return { workspace, available, session: getSession, logout, login, linkGoogle, loginGoogle, requestOtp, register, bootstrap, provisionOwner, assistants,
    addAssistant, changeAssistant, plans, savePlan, listWorkspaces, updateSubscription, deleteWorkspace, auditLog, cleanup };
}
