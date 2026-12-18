import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { mobileNumber, name, requireValue, today } from './public/ledger-values.js';

const derive = promisify(scrypt);
const scryptOptions = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const digest = (value) => createHash('sha256').update(value).digest('hex');
export const token = () => randomBytes(32).toString('base64url');
export const afterDays = (day, days) => new Date(Date.parse(day) + days * 86400000).toISOString().slice(0, 10);
export const timestamp = () => new Date().toISOString();
export const permissions = ['sales', 'payments', 'buyers', 'debts', 'corrections'];
export const available = (shop) => Boolean(shop?.active && !shop.deleted_at && shop.expires >= today());
export const profile = (row) => ({ id: row.id, name: row.name, mobile: row.mobile, role: row.role,
  shopId: row.shop_id, active: Boolean(row.active), permissions: JSON.parse(row.permissions), googleLinked: Boolean(row.google_sub) });
export const sessionMinutes = 12 * 60;
export const validToken = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);

export function ownerFields(input) {
  return { business: name(input.business, 'আড়তের নাম'), proprietor: name(input.proprietor, 'প্রোপাইটরের নাম'),
    owner: input.owner === undefined ? undefined : name(input.owner, 'মালিকের নাম'), mobile: mobileNumber(input.mobile) };
}

export function assistantPermissions(input) {
  requireValue(Array.isArray(input) && input.every((item) => permissions.includes(item)), 'সঠিক অনুমতি বাছুন।');
  return [...new Set(input)];
}

export async function passwordHash(value) {
  requireValue(typeof value === 'string' && value.length >= 12 && value.length <= 128,
    'পাসওয়ার্ড ১২ থেকে ১২৮ অক্ষরের মধ্যে দিন।');
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + (await derive(value, salt, 64, scryptOptions)).toString('hex');
}

export async function checkPassword(value, hash) {
  if (typeof value !== 'string' || value.length > 128) return false;
  const [salt, expected] = (hash ?? '0'.repeat(32) + ':' + '0'.repeat(128)).split(':');
  return timingSafeEqual(await derive(value, salt, 64, scryptOptions), Buffer.from(expected, 'hex')) && Boolean(hash);
}

export class AccessError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}
