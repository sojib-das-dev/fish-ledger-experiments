import { backup, DatabaseSync } from 'node:sqlite';
import { closeSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLedger, InputError } from './ledger.js';

const file = resolve(process.env.FISH_LEDGER_DB ?? fileURLToPath(new URL('./data/ledger.sqlite', import.meta.url)));
const mongo = process.argv[2] === '--mongo';
const [command, argument] = process.argv.slice(mongo ? 3 : 2);

async function manage() {
  if (command === 'backup') {
    if (mongo) throw new InputError('MongoDB ব্যাকআপের জন্য MongoDB সার্ভারের ব্যাকআপ ব্যবস্থা ব্যবহার করুন।');
    if (!argument) throw new InputError('ব্যাকআপ ফাইলের পথ দিন।');
    const source = new DatabaseSync(file, { readOnly: true });
    try {
      const destination = resolve(argument);
      closeSync(openSync(destination, 'wx'));
      await backup(source, destination);
      const copy = new DatabaseSync(destination, { readOnly: true });
      try {
        if (copy.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('Backup check failed');
      } finally { copy.close(); }
      console.log('ব্যাকআপের ডেটাবেজ যাচাই হয়েছে।');
    } finally { source.close(); }
    return;
  }
  if (!['create-super', 'create-owner', 'attach-owner', 'list-shops'].includes(command)) {
    throw new InputError('create-super, create-owner, attach-owner, list-shops অথবা backup বাছুন।');
  }
  let ledger;
  if (mongo) {
    const { openMongoBackend } = await import('./mongo-backend.js');
    ledger = await openMongoBackend();
  } else {
    if (command === 'create-super' || command === 'create-owner') mkdirSync(dirname(file), { recursive: true });
    else {
      const check = openSync(file, 'r');
      closeSync(check);
    }
    ledger = createLedger(file);
  }
  try {
    if (command === 'list-shops') {
      console.table(await Promise.all((await ledger.shops()).map(async (shop) => {
        const workspace = await ledger.accounts.workspace(shop.id);
        return { id: shop.id, name: workspace?.business ?? shop.name, attached: Boolean(workspace) };
      })));
      return;
    }
    const id = command === 'attach-owner' ? Number(argument) : undefined;
    if (command === 'attach-owner' && (!Number.isSafeInteger(id) || id < 1)) throw new InputError('সঠিক আড়ৎ আইডি দিন।');
    if (process.stdin.isTTY) throw new InputError('সুরক্ষিত ইনপুট থেকে JSON পাঠান।');
    const input = JSON.parse(readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
    if (command === 'create-owner') await ledger.accounts.provisionOwner(input);
    else await ledger.accounts.bootstrap(input, id);
    console.log('অ্যাকাউন্ট তৈরি হয়েছে।');
  } finally { await ledger.close(); }
}

try { await manage(); } catch (error) {
  console.error(error instanceof InputError ? error.message : 'কমান্ড সম্পন্ন হয়নি। ডেটাবেজ, ইনপুট ও ফাইলের পথ যাচাই করুন।');
  process.exitCode = 1;
}
