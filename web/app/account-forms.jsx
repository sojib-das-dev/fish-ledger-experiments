import { useState } from 'react';

export const numbers = new Intl.NumberFormat('bn-BD', { maximumFractionDigits: 2 });
export const money = (cents) => '৳' + numbers.format(cents / 100);
export const date = (day) => new Date(day).toLocaleDateString('bn-BD', { dateStyle: 'long', timeZone: 'Asia/Dhaka' });
export const time = (value) => new Date(value).toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka' });

export function Mobile({ onChange }) {
  return <label>মোবাইল নম্বর<input name="mobile" type="tel" autoComplete="tel" maxLength={25} required onChange={onChange} /></label>;
}

export function Password({ current = false }) {
  return <label>পাসওয়ার্ড<input name="password" type="password" autoComplete={current ? 'current-password' : 'new-password'}
    maxLength={128} minLength={current ? undefined : 12} required /></label>;
}

export function AccountForm({ onAction, children, ...attributes }) {
  const [saving, setSaving] = useState(false);
  async function submit(event) {
    event.preventDefault();
    if (saving) return;
    const fields = new FormData(event.currentTarget);
    setSaving(true);
    try { await onAction(fields); }
    finally { setSaving(false); }
  }
  return <form {...attributes} onSubmit={submit}>{children(saving)}</form>;
}

export function AuthForms({ api, run }) {
  return <section className="panel account-panel auth-panel">
    <AccountForm onAction={(fields) => run(async () => {
      await api('auth/login', Object.fromEntries(fields));
      window.location.reload();
    })}>
      {(saving) => <><Mobile /><Password current /><button className="primary" type="submit" disabled={saving}>লগইন করুন</button></>}
    </AccountForm>
  </section>;
}
