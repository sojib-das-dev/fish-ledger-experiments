export function today() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const part = (name) => parts.find(({ type }) => type === name).value;
  return [part('year'), part('month'), part('day')].join('-');
}

export class InputError extends Error {}

export function requireValue(condition, message) {
  if (!condition) throw new InputError(message);
}

export function name(value, label, optional = false) {
  const result = String(value ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
  requireValue((optional || result) && result.length <= 100, label + ' সঠিকভাবে লিখুন।');
  return result;
}

export function ledgerNote(value) {
  const note = String(value ?? '').normalize('NFC').trim();
  requireValue(note.length <= 500, 'নোট ৫০০ অক্ষরের মধ্যে লিখুন।');
  return note;
}

export function date(value) {
  const time = Date.parse(value);
  requireValue(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
    && value <= today(), 'আজকের বা আগের একটি সঠিক তারিখ দিন।');
  return value;
}

export function units(value, places, label, allowZero = false) {
  const input = String(value ?? '').trim().replace(/[০-৯]/g, (digit) => '০১২৩৪৫৬৭৮৯'.indexOf(digit));
  requireValue(new RegExp('^\\d{1,8}(\\.\\d{1,' + places + '})?$').test(input), label + ' সঠিকভাবে লিখুন।');
  const [whole, fraction = ''] = input.split('.');
  const result = Number(whole) * 10 ** places + Number(fraction.padEnd(places, '0'));
  requireValue(allowZero || result > 0, label + ' শূন্যের বেশি হতে হবে।');
  return result;
}

export function saleAmounts(input) {
  const grams = units(input.weight, 3, 'ওজন');
  const rate = units(input.rate, 2, 'দর');
  const rounded = (BigInt(grams) * BigInt(rate) + 500n) / 1000n;
  requireValue(rounded > 0n && rounded <= 999999999999n, 'বিক্রির মোট টাকা সঠিক সীমার মধ্যে দিন।');
  return { grams, rate, amount: Number(rounded) };
}

export function mobileNumber(value) {
  const phone = String(value ?? '').trim()
    .replace(/[০-৯]/g, (digit) => '০১২৩৪৫৬৭৮৯'.indexOf(digit))
    .replace(/[\s-]/g, '').replace(/^\+?880(?=1)/, '0');
  requireValue(/^01\d{9}$/.test(phone), '১১ সংখ্যার একটি সঠিক মোবাইল নম্বর দিন।');
  return phone;
}
