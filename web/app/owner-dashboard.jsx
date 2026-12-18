import { Fragment, useEffect, useState } from 'react';
import { receiptEyePaths, splitAuditReceipt } from '../../public/receipt-details.js';
import { today } from '../../public/ledger-values.js';
import { AccountForm, Mobile, Password, date, money, numbers, time } from './account-forms';

const permissions = {
  sales: 'মাছ বিক্রি', payments: 'টাকা জমা', buyers: 'পাইকার যোগ', debts: 'দেনা যোগ', corrections: 'সংশোধন ও মোছা',
};
const labels = { insert: 'যোগ', update: 'সংশোধন', delete: 'মুছেছেন', create: 'তৈরি', remove: 'অ্যাকাউন্ট সরিয়েছেন',
  register: 'রেজিস্ট্রেশন', attach: 'পুরোনো খাতা যুক্ত', buyers: 'পাইকার', entries: 'লেনদেন', debts: 'দেনা',
  workspace: 'আড়ৎ', subscription: 'সাবস্ক্রিপশন', assistant: 'মডারেটর', plan: 'প্ল্যান',
  account: 'অ্যাকাউন্ট', login: 'লগইন', logout: 'লগআউট', debt_payments: 'দেনা পরিশোধ' };

function Icon({ remove = false }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <path d={remove ? 'M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5' : 'm14 5 5 5M4 20l1-5L17 3l4 4L9 19l-5 1Z'} />
  </svg>;
}

function PermissionFields({ values }) {
  return <fieldset className="permission-list"><legend>অনুমতি</legend>
    {Object.entries(permissions).map(([key, label]) =>
      <label key={key}><input type="checkbox" name="permission" value={key} defaultChecked={values.includes(key)} /> {label}</label>)}
  </fieldset>;
}

function Subscription({ workspace, available }) {
  const state = !workspace.active ? 'অ্যাকাউন্ট বন্ধ' : available ? 'সক্রিয়' : 'মেয়াদ শেষ';
  const notice = !workspace.active ? 'এই আড়তের খাতা বন্ধ আছে।' : 'সাবস্ক্রিপশনের মেয়াদ শেষ হয়েছে।';
  return <section className="panel account-panel" id="workspace-subscription">
    <h2>সাবস্ক্রিপশন</h2>
    {!available && <p className="form-status error" role="status">{notice} সুপার অ্যাডমিনের সঙ্গে যোগাযোগ করুন।</p>}
    <dl className="subscription-info">
      <div><dt>প্ল্যান</dt><dd>{workspace.plan}</dd></div><div><dt>অবস্থা</dt><dd>{state}</dd></div>
      <div><dt>শুরু</dt><dd>{date(workspace.starts)}</dd></div><div><dt>মেয়াদ শেষ</dt><dd>{date(workspace.expires)}</dd></div>
    </dl>
  </section>;
}

function AuditSnapshot({ json, title }) {
  if (!json) return null;
  const { record, receipt } = splitAuditReceipt(json);
  return <><h3>{title}</h3><pre>{JSON.stringify(record, null, 2)}</pre>
    {receipt && <details className="receipt-details"><summary aria-label="রেকর্ডের বিস্তারিত">
      {receiptEyePaths.map((path) => <svg key={path} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d={path} /></svg>)}</summary>
      <span className="opening-note">{receipt}</span></details>}</>;
}

function Audit({ rows, more, api, run, appendAudit }) {
  const [loading, setLoading] = useState(false);
  async function loadMore() {
    setLoading(true);
    try { await run(async () => appendAudit(await api('owner/audit?before=' + rows.at(-1).id)), { clear: false }); }
    finally { setLoading(false); }
  }
  return <section className="panel account-panel"><h2>কার্যক্রমের রেকর্ড</h2>
    <div id="audit-rows">
      {rows.length === 0 && <p className="field-note">এখনো কোনো কার্যক্রম নেই।</p>}
      {rows.map((row) => <details className="account-record" key={row.id}>
        <summary>{labels[row.resource] ?? row.resource} #{numbers.format(row.record_id)} · {labels[row.action] ?? row.action} · {row.actorName ?? ''} · {time(row.created_at)}</summary>
        <AuditSnapshot json={row.before_json} title="আগের তথ্য" />
        <AuditSnapshot json={row.after_json} title="পরের তথ্য" />
      </details>)}
    </div>
    <button className="action-button" type="button" data-more-audit={rows.at(-1)?.id ?? ''} hidden={!more} disabled={loading} onClick={loadMore}>আরও দেখুন</button>
  </section>;
}

function ModeratorActivity({ user, assistants, api, visible }) {
  const [selected, setSelected] = useState(null);
  const [day, setDay] = useState(today);
  const [result, setResult] = useState(null);
  const admin = user.role === 'owner';
  const moderator = admin ? assistants.find(({ id }) => id === selected) ?? assistants[0] : user;
  const path = moderator ? 'profile/activity' + (admin ? '/' + moderator.id : '') + '?day=' + encodeURIComponent(day) : '';
  useEffect(() => {
    if (!visible || !path) return;
    let active = true;
    async function load() {
      try {
        const summary = await api(path);
        if (active) setResult({ path, summary });
      } catch (error) {
        if (active) setResult({ path, error: error.message });
      }
    }
    load();
    document.addEventListener('ledger-sync', load);
    window.addEventListener('online', load);
    return () => {
      active = false;
      document.removeEventListener('ledger-sync', load);
      window.removeEventListener('online', load);
    };
  }, [api, path, visible]);

  const current = result?.path === path ? result : null;
  return <section className="panel account-panel" aria-labelledby="moderator-activity-title">
    <header className="activity-heading">
      <h2 id="moderator-activity-title">{admin ? 'মডারেটরদের দৈনিক হিসাব' : 'আমার দৈনিক কার্যক্রম'}</h2>
      {moderator && <label>তারিখ<input type="date" value={day} max={today()}
        onChange={(event) => setDay(event.target.value || today())} /></label>}
    </header>
    {admin && assistants.length > 0 && <div className="entry-tabs activity-tabs" role="group" aria-label="মডারেটর বাছুন">
      {assistants.map(({ id, name, mobile }) => <button key={id} type="button" aria-pressed={id === moderator?.id}
        onClick={() => setSelected(id)}>{name}{assistants.some((item) => item.id !== id && item.name === name) ? ' · ' + mobile : ''}</button>)}
    </div>}
    <div aria-live="polite">
      {!moderator ? <p className="empty">এখনো কোনো মডারেটর যোগ করা হয়নি।</p> :
        current?.error ? <p className="form-status error">{current.error}</p> :
        !current?.summary ? <p className="field-note">হিসাব লোড হচ্ছে…</p> :
        <>
          <div className="activity-collection"><span>খাতার তারিখ অনুযায়ী মোট জমা</span>
            <strong>{money(current.summary.collection.amount)}</strong>
            <small>{numbers.format(current.summary.collection.count)}টি জমা</small>
          </div>
          <h3>এই দিনের কার্যক্রম</h3>
          {current.summary.activity.length === 0 ? <p className="field-note">এই দিনে কোনো কার্যক্রম নেই।</p> :
            <dl className="activity-counts">{current.summary.activity.map(({ resource, action, count }) =>
              <div key={resource + ':' + action}><dt>{labels[resource] ?? resource} · {labels[action] ?? action}</dt>
                <dd>{numbers.format(count)}</dd></div>)}</dl>}
        </>}
    </div>
  </section>;
}

export default function OwnerDashboard({ session, data, api, run, refresh, appendAudit, visible }) {
  function saveAssistant(fields, id) {
    return run(async () => {
      const request = { ...Object.fromEntries(fields), active: fields.has('active'), permissions: fields.getAll('permission') };
      await api('owner/assistants' + (id ? '/' + id : ''), request, id ? 'PATCH' : 'POST');
      await refresh();
    }, { message: 'সেভ হয়েছে।' });
  }

  function removeAssistant(id) {
    if (window.confirm('এই মডারেটরর অ্যাকাউন্ট সরাবেন?')) {
      return run(async () => {
        await api('owner/assistants/' + id, {}, 'DELETE');
        await refresh();
      });
    }
  }

  return <>
    <Subscription workspace={session.workspace} available={session.available} />
    {session.available && (session.user.role === 'assistant' || data) &&
      <ModeratorActivity user={session.user} assistants={data?.assistants ?? []} api={api} visible={visible} />}
    {data && <Fragment key={data.revision}>
      <section className="panel account-panel"><h2>মডারেটর ({numbers.format(data.assistants.length)}/২)</h2>
        {data.assistants.map((assistant) => <details className="account-record" key={assistant.id}>
          <summary><Icon />{assistant.name} · {assistant.mobile} · {assistant.active ? 'সক্রিয়' : 'বন্ধ'}</summary>
          <AccountForm onAction={(fields) => saveAssistant(fields, assistant.id)}>
            {(saving) => <>
              <PermissionFields values={assistant.permissions} />
              <label className="account-check"><input name="active" type="checkbox" defaultChecked={Boolean(assistant.active)} /> সক্রিয়</label>
              <div className="account-actions">
                <button className="primary" type="submit" disabled={saving}>সেভ করুন</button>
                <button className="action-button danger-outline" type="button" title="মডারেটর সরান" aria-label="মডারেটর সরান"
                  disabled={saving} onClick={() => removeAssistant(assistant.id)}><Icon remove /></button>
              </div>
            </>}
          </AccountForm>
        </details>)}
        {data.assistants.length < 2 && <details className="account-record"><summary>নতুন মডারেটর</summary>
          <AccountForm onAction={saveAssistant}>
            {(saving) => <>
              <label>নাম<input name="name" maxLength={100} required /></label><Mobile /><Password />
              <PermissionFields values={['sales', 'payments']} />
              <button className="primary" type="submit" disabled={saving}>মডারেটর যোগ করুন</button>
            </>}
          </AccountForm>
        </details>}
      </section>
      <Audit rows={data.audit} more={data.moreAudit} api={api} run={run} appendAudit={appendAudit} />
    </Fragment>}
  </>;
}
