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

function GoogleButton({ api, run, link }) {
  return <AccountForm onAction={() => run(async () => {
    const { url } = await api(link ? 'auth/google-link' : 'auth/google', {});
    window.location.assign(url);
  })}>
    {(saving) => <button className="action-button" type="submit" disabled={saving}>
      {link ? 'Google অ্যাকাউন্ট যুক্ত করুন' : 'Sign in with Google'}
    </button>}
  </AccountForm>;
}

export function GoogleLink({ api, run, user }) {
  return <section className="panel account-panel">
    <h2>Google সাইন ইন</h2>
    {user.googleLinked ? <p className="field-note">Google অ্যাকাউন্ট যুক্ত আছে।</p> :
      <GoogleButton {...{ api, run }} link />}
  </section>;
}

export function AuthForms({ api, run, googleEnabled }) {
  return <section className="panel account-panel auth-panel">
    <AccountForm onAction={(fields) => run(async () => {
      await api('auth/login', Object.fromEntries(fields));
      window.location.reload();
    })}>
      {(saving) => <><Mobile /><Password current /><button className="primary" type="submit" disabled={saving}>লগইন করুন</button></>}
    </AccountForm>
    {googleEnabled ? <GoogleButton {...{ api, run }} /> :
      <button className="action-button" type="button" disabled>Sign in with Google</button>}
  </section>;
}
