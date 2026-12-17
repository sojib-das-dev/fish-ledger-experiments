import { Fragment, useState } from 'react';
import { AccountForm, Mobile, Password, date, numbers, time } from './account-forms';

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
        {row.before_json && <><h3>আগের তথ্য</h3><pre>{JSON.stringify(JSON.parse(row.before_json), null, 2)}</pre></>}
        {row.after_json && <><h3>পরের তথ্য</h3><pre>{JSON.stringify(JSON.parse(row.after_json), null, 2)}</pre></>}
      </details>)}
    </div>
    <button className="action-button" type="button" data-more-audit={rows.at(-1)?.id ?? ''} hidden={!more} disabled={loading} onClick={loadMore}>আরও দেখুন</button>
  </section>;
}

export default function OwnerDashboard({ session, data, api, run, refresh, appendAudit }) {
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
