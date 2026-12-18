export const receiptEyePaths = [
  'M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  'm3 3 18 18M10 6c7-1 12 6 12 6a17 17 0 0 1-3 3M6 7a17 17 0 0 0-4 5s3.6 6 10 6c1.5 0 2.8-.3 4-.9',
];

const escape = (value) => String(value).replace(/[&<>"']/g, (character) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

export function receiptDisclosure(text, payment) {
  const eyes = receiptEyePaths.map((path) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="' + path + '"></path></svg>').join('');
  if (payment) {
    return '<details class="receipt-details receipt-payment"><summary>' +
      '<span class="edit-chip receipt-eye" aria-hidden="true">' + eyes + '</span><strong>' + escape(payment.label) +
      '</strong><strong class="paid">' + escape(payment.amount) + '</strong></summary>' +
      '<span class="opening-note receipt-note">' + escape(text) + '</span></details>';
  }
  return '<details class="receipt-details"><summary aria-label="রেকর্ডের বিস্তারিত">' + eyes + '</summary><span class="opening-note">' +
    escape(text) + '</span></details>';
}

export function splitAuditReceipt(json) {
  const { receiver_id, receiver_name, received_at, payer_id, paid_at, ...record } = JSON.parse(json);
  const parts = [];
  if (receiver_name || receiver_id) parts.push('গ্রহণ করেছেন ' + (receiver_name || '#' + receiver_id));
  if (payer_id) parts.push('পরিশোধ করেছেন #' + payer_id);
  const recorded = received_at ?? paid_at;
  if (recorded) parts.push('রেকর্ড হয়েছে ' + new Date(recorded).toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka' }));
  return { record, receipt: parts.join(' · ') };
}
