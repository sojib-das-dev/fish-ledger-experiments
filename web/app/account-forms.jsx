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

export function AuthForms({ api, run, report }) {
  const [tab, setTab] = useState('login');
  const [challenge, setChallenge] = useState('');
  const [sending, setSending] = useState(false);

  function selectTab(value) {
    setTab(value);
    report('');
  }

  async function requestOtp(event) {
    const { form } = event.currentTarget;
    const mobile = form.elements.mobile.value;
    setSending(true);
    try {
      const result = await api('auth/otp', { mobile });
      if (form.elements.mobile.value === mobile) {
        setChallenge(result.challenge);
        form.elements.code.focus();
        report('WhatsApp-এ পাঠানো কোডটি লিখুন।');
      }
    } catch (error) { report(error.message, true); }
    finally { setSending(false); }
  }

  function authenticate(action, fields) {
    if (action === 'register' && !challenge) return;
    return run(async () => {
      await api('auth/' + action, { ...Object.fromEntries(fields), challenge });
      window.location.reload();
    });
  }

  return (
    <section className="panel account-panel auth-panel">
      <div className="entry-tabs" role="group" aria-label="অ্যাকাউন্ট">
        <button type="button" aria-pressed={tab === 'login'} onClick={() => selectTab('login')}>লগইন</button>
        <button type="button" aria-pressed={tab === 'register'} onClick={() => selectTab('register')}>রেজিস্ট্রেশন</button>
      </div>
      <AccountForm hidden={tab !== 'login'} onAction={(fields) => authenticate('login', fields)}>
        {(saving) => <><Mobile /><Password current /><button className="primary" type="submit" disabled={saving}>লগইন করুন</button></>}
      </AccountForm>
      <AccountForm hidden={tab !== 'register'} onAction={(fields) => authenticate('register', fields)}>
        {(saving) => <>
          <label>আড়তের নাম<input name="business" maxLength={100} autoComplete="organization" required /></label>
          <label>প্রোপাইটরের নাম<input name="proprietor" maxLength={100} autoComplete="name" required /></label>
          <Mobile onChange={() => setChallenge('')} /><Password />
          <button className="action-button" type="button" disabled={sending} onClick={requestOtp}>WhatsApp OTP পাঠান</button>
          <label>WhatsApp OTP<input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={10} required /></label>
          <button className="primary" type="submit" disabled={saving || !challenge}>আড়ৎ খুলুন</button>
        </>}
      </AccountForm>
    </section>
  );
}
