import { browserLedger } from './demo.js';
import { date, today } from './ledger-values.js';
import { mutationVersion } from './sync-model.js';

const sessionKey = 'session';
const demoKey = 'browser-demo';
const leaseMs = 12 * 60 * 60 * 1000;
const ledgerPath = /^shops\/(\d+)\/(buyers|entries|debts|history|dashboard)(?:\/(-?\d+))?(?:\?.*)?$/;
let database;

function storage() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('fish-ledger-offline', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('records');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('ব্রাউজারের খাতা খোলা যায়নি।'));
  });
  return database;
}

async function stored(key, change) {
  const db = await storage();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('records', change ? 'readwrite' : 'readonly');
    const records = transaction.objectStore('records');
    const request = records.get(key);
    let value;
    let error;
    request.onsuccess = () => {
      try {
        value = change ? change(request.result) : request.result;
        if (change) records.put(value, key);
      } catch (cause) {
        error = cause;
        transaction.abort();
      }
    };
    transaction.oncomplete = () => resolve(value);
    transaction.onabort = () => reject(error ?? transaction.error ?? new Error('ব্রাউজারে হিসাব সেভ করা যায়নি।'));
  });
}

const newRecord = (data) => ({ data, queue: [], maps: { buyers: {}, entries: {}, debts: {} }, version: 0, error: '' });
const keyFor = (user) => 'shop:' + user.shopId + ':account:' + user.id;
const mapped = (record, resource, id) => record.maps[resource]?.[id] ?? id;

function allocate() {
  const random = crypto.getRandomValues(new Uint32Array(2));
  return -(1 + (random[0] & 0x000fffff) * 0x100000000 + random[1]);
}

function migrateDemo() {
  const previous = globalThis.localStorage.getItem('jonoseba-ledger-demo-v1');
  const data = previous ? JSON.parse(previous) : { buyers: [], entries: [], debts: [] };
  data.debts ??= [];
  return newRecord(data);
}

function acknowledge(record, operation, result) {
  if (record.queue[0]?.uuid !== operation.uuid) return record;
  if (operation.localId && result.id) {
    const { resource, localId } = operation;
    record.maps[resource][localId] = result.id;
    const item = record.data[resource].find((row) => row.id === localId);
    if (item) item.id = result.id;
    if (resource === 'buyers') {
      for (const entry of record.data.entries) if (entry.buyerId === localId) entry.buyerId = result.id;
    }
  }
  record.queue.shift();
  record.error = '';
  record.version++;
  return record;
}

export function createOfflineLedger(network, { browserDemo = false } = {}) {
  let user;
  let key = browserDemo ? demoKey : null;
  let syncRequest;
  let ready = false;
  let storageFailed = false;
  let connected = navigator.onLine;

  function showState(record) {
    const node = document.getElementById('offline-controls');
    if (!node) return;
    node.hidden = !key;
    const count = record?.queue.length ?? 0;
    document.getElementById('offline-state').textContent = storageFailed ? 'অফলাইন স্টোরেজ পাওয়া যায়নি' : record?.error ||
      (browserDemo ? (navigator.onLine ? 'ডেটা এই ব্রাউজারে সেভ হয়' : 'অফলাইন · এই ব্রাউজারে সেভ হচ্ছে') :
        count ? new Intl.NumberFormat('bn-BD').format(count) + 'টি এন্ট্রি সিঙ্কের অপেক্ষায়' :
          navigator.onLine && connected ? 'সিঙ্ক হয়েছে' : 'অফলাইন · স্থানীয় খাতা');
    document.getElementById('offline-retry').hidden = browserDemo || !count;
    document.getElementById('offline-archive').hidden = browserDemo || !record?.error || !count;
    document.getElementById('offline-export').disabled = !record;
    document.getElementById('offline-restore').closest('label').hidden = !browserDemo;
  }

  async function session() {
    try {
      const profile = await network('auth/session');
      connected = true;
      try {
        await stored(sessionKey, () => profile.available && profile.user?.shopId ? { profile, until: Date.now() + leaseMs } : null);
      } catch { storageFailed = true; }
      return profile;
    } catch (error) {
      if (!error.connection) throw error;
      connected = false;
      const cached = await stored(sessionKey);
      if (!cached || cached.until <= Date.now() || today() > cached.profile.workspace.expires ||
          !await stored(keyFor(cached.profile.user))) throw error;
      return cached.profile;
    }
  }

  async function sync({ pull = false, notify = true } = {}) {
    if (!key || browserDemo || storageFailed || !navigator.onLine) return;
    if (syncRequest) return syncRequest;
    const syncingUser = user;
    const syncingKey = key;
    const endpoint = 'shops/' + syncingUser.shopId + '/offline';
    let applied = false;
    let updated = false;
    syncRequest = (async () => {
      try {
        let record = await stored(syncingKey);
        while (record?.queue.length) {
          const top = record.queue[0];
          const { uuid, resource, id, method, expected } = top;
          const fields = { ...top.fields };
          if (resource === 'entries' && method === 'POST') fields.buyerId = mapped(record, 'buyers', fields.buyerId);
          const outcome = await network(endpoint, { uuid, resource, id: mapped(record, resource, id), method, fields, expected, accountId: syncingUser.id });
          record = await stored(syncingKey, (current) => acknowledge(current, top, outcome));
          applied = true;
        }
        if (pull || applied || !record) {
          const version = record?.version;
          const snapshot = await network(endpoint);
          record = await stored(syncingKey, (current) => {
            if (current?.queue.length || current?.version !== version || JSON.stringify(current?.data) === JSON.stringify(snapshot)) return current;
            updated = true;
            return { ...newRecord(snapshot), maps: current?.maps ?? newRecord(snapshot).maps,
              archived: current?.archived ?? [], version: (version ?? 0) + 1 };
          });
        }
        connected = true;
        if (key === syncingKey) {
          showState(record);
          if (record && notify && (applied || updated)) document.dispatchEvent(new CustomEvent('ledger-sync', { detail: record.maps }));
        }
      } catch (error) {
        connected = !error.connection;
        const record = await stored(syncingKey, (current) => {
          if (current?.queue.length) current.error = error.connection ? '' : error.message;
          return current ?? null;
        });
        if (key === syncingKey) {
          showState(record);
          if (record && applied && notify) document.dispatchEvent(new CustomEvent('ledger-sync', { detail: record.maps }));
        }
        if (!record && !error.connection) throw error;
      }
    })();
    try { await syncRequest; } finally { syncRequest = null; }
  }

  async function prepare(account) {
    user = account;
    if (!browserDemo) key = keyFor(account);
    try {
      const record = await stored(key, browserDemo ? (saved) => saved ?? migrateDemo() : undefined);
      ready = !!record;
      showState(record);
    } catch {
      storageFailed = true;
      showState(null);
      if (browserDemo) throw new Error('এই ব্রাউজারে স্থায়ী স্টোরেজ খোলা যায়নি।');
      return;
    }
    if (!browserDemo) {
      await sync({ pull: true, notify: false });
      ready = !!await stored(key);
    }
  }

  async function call(path, fields, method) {
    if (path === 'shops' && (browserDemo || ready)) {
      return { day: today(), demo: browserDemo, shops: [{ id: browserDemo ? 1 : user.shopId }] };
    }
    const match = ledgerPath.exec(path);
    if (!ready || !match || (!browserDemo && Number(match[1]) !== user.shopId)) return network(path, fields, method);
    const [, shop, resource, rawId] = match;
    if (fields === undefined) {
      const record = await stored(key);
      const resolved = resource === 'history' ? path.replace(/-?\d+$/, mapped(record, 'buyers', Number(rawId))) : path;
      return browserLedger(record.data, resolved);
    }

    let result;
    const record = await stored(key, (current) => {
      const id = rawId ? mapped(current, resource, Number(rawId)) : null;
      const input = { ...fields };
      if (input.buyerId !== undefined) input.buyerId = mapped(current, 'buyers', input.buyerId);
      if (resource === 'debts' && id && method === 'POST') input.offlineDay = today();
      const expected = mutationVersion(current.data, resource, id, method, input);
      const resolved = 'shops/' + shop + '/' + resource + (id ? '/' + id : '');
      result = browserLedger(current.data, resolved, input, method, browserDemo ? {} : { allocate, actor: user });
      current.version++;
      if (!browserDemo) current.queue.push({ uuid: crypto.randomUUID(), resource, id, method, fields: input, expected, localId: result.id });
      return current;
    });
    showState(record);
    if (!browserDemo) sync().catch(() => {});
    return result;
  }

  async function logout() {
    await network('auth/logout', {});
    const former = key;
    key = null;
    user = null;
    await stored(sessionKey, () => null).catch(() => {});
    // Keep unsynced entries tied to this account so the same user can send them after signing in again.
    if (former) await stored(former, (record) => record?.queue.length || record?.archived?.length ? record : null).catch(() => {});
    return {};
  }

  async function buyerId(id) {
    if (!key || browserDemo || storageFailed) return id;
    const record = await stored(key);
    return record ? mapped(record, 'buyers', id) : id;
  }

  function listen() {
    const check = (pull = false) => {
      if (!document.hidden && key) {
        if (browserDemo || !navigator.onLine) stored(key).then(showState).catch(() => {});
        else sync({ pull }).catch(() => {});
      }
    };
    window.addEventListener('online', () => check(true));
    window.addEventListener('offline', () => check());
    document.addEventListener('visibilitychange', () => check(true));
    window.addEventListener('focus', () => check(true));
    window.setInterval(() => check(true), 15000);
    document.getElementById('offline-retry').addEventListener('click', () => check(true));
    document.getElementById('offline-archive').addEventListener('click', async () => {
      if (!key || browserDemo || !confirm('আটকে থাকা এন্ট্রিগুলো ব্যাকআপে রেখে সার্ভারের খাতা খুলবেন?')) return;
      const activeKey = key;
      try {
        await syncRequest;
        const previous = await stored(activeKey);
        const data = await network('shops/' + user.shopId + '/offline');
        const record = await stored(activeKey, (current) => {
          if (!current.queue.length || current.version !== previous.version) throw new Error('সিঙ্কের অবস্থা বদলেছে। আবার চেষ্টা করুন।');
          return { ...newRecord(data), maps: current.maps, version: current.version + 1, archived: [
            ...(current.archived ?? []), { savedAt: new Date().toISOString(), queue: current.queue, data: current.data },
          ] };
        });
        showState(record);
        document.dispatchEvent(new CustomEvent('ledger-sync', { detail: record.maps }));
      } catch (error) { document.getElementById('offline-state').textContent = error.message; }
    });
    document.getElementById('offline-export').addEventListener('click', async () => {
      if (!key) return;
      const record = await stored(key);
      const url = URL.createObjectURL(new Blob([JSON.stringify({ format: 'fish-ledger-backup-v1', demo: browserDemo, ...record }, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'fish-ledger-' + today() + '.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    });
    document.getElementById('offline-restore').addEventListener('change', async ({ target }) => {
      if (!browserDemo || !target.files[0]) return;
      try {
        const backup = JSON.parse(await target.files[0].text());
        if (backup.format !== 'fish-ledger-backup-v1' || backup.demo !== true ||
            !['buyers', 'entries', 'debts'].every((name) => Array.isArray(backup.data?.[name]))) throw new Error('সঠিক খাতার ব্যাকআপ ফাইল দিন।');
        const { buyers, entries, debts } = backup.data;
        const ids = new Set(buyers.map(({ id }) => id));
        if (ids.size !== buyers.length || !buyers.every((item) => Number.isSafeInteger(item.id) && typeof item.name === 'string' && typeof item.market === 'string') ||
            !entries.every((item) => Number.isSafeInteger(item.id) && ids.has(item.buyerId) && date(item.day) && Number.isSafeInteger(item.amount) &&
              ['opening', 'sale', 'payment'].includes(item.kind)) || !debts.every((item) => Number.isSafeInteger(item.id) && date(item.day) &&
                Number.isSafeInteger(item.amount) && typeof item.name === 'string' && (item.payments ?? []).every((payment) => Number.isSafeInteger(payment.amount)))) {
          throw new Error('ব্যাকআপের খাতার তথ্য সঠিক নয়।');
        }
        if (!confirm('এই ব্রাউজারের বর্তমান খাতার জায়গায় ব্যাকআপের খাতা আনবেন?')) return;
        await stored(demoKey, () => newRecord(backup.data));
        location.reload();
      } catch (error) { document.getElementById('offline-state').textContent = error.message; }
      finally { target.value = ''; }
    });
  }

  return { call, prepare, session, logout, listen, buyerId };
}
