import { useEffect, useRef, useState } from 'react';
import { AccountForm, Mobile, Password, date, money, numbers, time } from './account-forms';

const states = { all: 'মোট আড়ৎ', active: 'সক্রিয়', expired: 'মেয়াদ শেষ', suspended: 'বন্ধ' };
const workspaceState = (shop) => !shop.active ? 'suspended' : shop.available ? 'active' : 'expired';

function PlanForm({ plan, onSave, inputRef }) {
  return <AccountForm onAction={(fields) => onSave(fields, plan?.id)}>
    {(saving) => <>
      <label>প্ল্যানের নাম<input ref={inputRef} name="name" defaultValue={plan?.name} maxLength={100} required /></label>
      <div className="field-pair">
        <label>দিন<input name="days" type="number" min="1" max="3660" defaultValue={plan?.days} required /></label>
        <label>মূল্য (৳)<input name="price" inputMode="decimal" defaultValue={plan ? plan.price / 100 : undefined} required /></label>
      </div>
      <label className="account-check"><input name="active" type="checkbox" defaultChecked={plan?.active !== 0} /> সক্রিয়</label>
      <button className="primary" type="submit" disabled={saving}>প্ল্যান সেভ করুন</button>
    </>}
  </AccountForm>;
}

function WorkspaceCard({ shop, plans, revision, renew, changeAccess, remove }) {
  const state = workspaceState(shop);
  const dialog = useRef(null);

  const [error, setError] = useState('');

  function openDelete() {
    setError('');
    dialog.current.showModal();
  }

  async function confirmDelete(fields) {
    setError('');
    try {
      await remove(shop.shop_id, fields.get('password'), () => dialog.current.close());
    } catch (failure) {
      setError(failure.message);
    }
  }
  return <details className="account-record admin-record" data-workspace={shop.shop_id}>
    <summary>
      <span className="admin-business"><strong>{shop.business}</strong><small>{shop.proprietor}</small></span>
      <span className="admin-record-plan">{shop.plan}</span>
      <span className="admin-record-expiry"><small>মেয়াদ শেষ</small>{date(shop.expires)}</span>
      <span className="admin-badge" data-status={state}>{states[state]}</span>
    </summary>
    <div className="admin-record-content">
      <dl className="subscription-info">
        <div><dt>রেজিস্ট্রেশন</dt><dd>{time(shop.created_at)}</dd></div>
        <div><dt>প্ল্যান</dt><dd>{shop.plan}</dd></div>
        <div><dt>সাবস্ক্রিপশন শুরু</dt><dd>{date(shop.starts)}</dd></div>
        <div><dt>মেয়াদ শেষ</dt><dd>{date(shop.expires)}</dd></div>
      </dl>
      <AccountForm key={revision} onAction={(fields) => renew(shop.shop_id, fields)}>
        {(saving) => <>
          <div className="field-pair">
            <label>মেয়াদ বাড়ানোর প্ল্যান<select name="planId" required defaultValue="">
              <option value="">প্ল্যান বাছুন</option>
              {plans.map((plan) => <option key={plan.id} value={plan.id}>{plan.name} · {numbers.format(plan.days)} দিন · {money(plan.price)}</option>)}
            </select></label>
            <label>পেমেন্ট রেফারেন্স (ঐচ্ছিক)<input name="reference" maxLength={150} autoComplete="off" /></label>
          </div>
          <button className="primary" type="submit" disabled={saving}>মেয়াদ বাড়ান</button>
        </>}
      </AccountForm>
      <AccountForm className="admin-access" onAction={() => changeAccess(shop.shop_id, !shop.active)}>
        {(saving) => <button className={'action-button' + (shop.active ? ' danger-outline' : '')} type="submit" disabled={saving}>
          {shop.active ? 'অ্যাকাউন্ট বন্ধ করুন' : 'অ্যাকাউন্ট চালু করুন'}
        </button>}
      </AccountForm>
      <button className="action-button danger-outline" type="button" onClick={openDelete}>আড়ৎ মুছুন</button>
      <dialog ref={dialog} aria-labelledby={'remove-workspace-' + shop.shop_id}
        onClose={(event) => event.currentTarget.querySelector('form').reset()}>
        <h2 id={'remove-workspace-' + shop.shop_id}>আড়ৎ মুছবেন?</h2>
        <p><strong>{shop.business}</strong> তালিকা থেকে সরে যাবে এবং ব্যবহারকারীদের অ্যাক্সেস বন্ধ হবে। হিসাব সংরক্ষিত থাকবে।</p>
        <AccountForm onAction={confirmDelete}>
          {(saving) => <>
            <Password current />
            {error && <p className="form-status error" role="alert">{error}</p>}
            <div className="dialog-actions">
              <button type="button" disabled={saving} onClick={() => dialog.current.close()}>বাতিল</button>
              <button className="primary danger-fill" type="submit" disabled={saving}>আড়ৎ মুছুন</button>
            </div>
          </>}
        </AccountForm>
      </dialog>
    </div>
  </details>;
}

export default function SuperDashboard({ data, api, refresh, run }) {
  const [tab, setTab] = useState('workspaces');
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('newest');
  const [adding, setAdding] = useState(false);
  const [addingWorkspace, setAddingWorkspace] = useState(false);
  const nameInput = useRef(null);
  useEffect(() => { if (adding) nameInput.current?.focus(); }, [adding]);
  if (!data) return null;

  const { workspaces, plans, revision } = data;
  const counts = { all: workspaces.length, active: 0, expired: 0, suspended: 0 };
  const planCounts = new Map();
  for (const shop of workspaces) {
    counts[workspaceState(shop)]++;
    planCounts.set(shop.plan_id, (planCounts.get(shop.plan_id) ?? 0) + 1);
  }
  const terms = search.normalize('NFC').trim().toLowerCase().split(/\s+/);
  const rows = workspaces.filter((shop) => {
    const fields = (shop.business + ' ' + shop.proprietor + ' ' + shop.plan).normalize('NFC').toLowerCase();
    return (filter === 'all' || workspaceState(shop) === filter) && terms.every((term) => fields.includes(term));
  });
  if (sort === 'expiry') rows.sort((first, second) => first.expires.localeCompare(second.expires));
  const activePlans = plans.filter((plan) => plan.active);

  function createWorkspace(fields) {
    return run(async () => {
      await api('super/workspaces', Object.fromEntries(fields));
      setAddingWorkspace(false);
      setFilter('all');
      setSearch('');
      await refresh();
    }, { message: 'নতুন আড়ৎ ও Admin অ্যাকাউন্ট তৈরি হয়েছে।' });
  }

  function renew(id, fields) {
    return run(async () => {
      await api('super/workspaces/' + id, { planId: fields.get('planId'), reference: fields.get('reference') }, 'PATCH');
      await refresh();
    }, { message: 'সাবস্ক্রিপশনের মেয়াদ আপডেট হয়েছে।' });
  }

  function changeAccess(id, active) {
    if (!window.confirm(active ? 'এই আড়তের অ্যাকাউন্ট চালু করবেন?' : 'এই আড়তের মালিক ও মডারেটরদের খাতার অ্যাক্সেস বন্ধ করবেন?')) return;
    return run(async () => {
      await api('super/workspaces/' + id, { active }, 'PATCH');
      await refresh();
    }, { message: active ? 'অ্যাকাউন্ট চালু হয়েছে।' : 'অ্যাকাউন্ট বন্ধ হয়েছে।' });
  }

  async function remove(id, password, close) {
    await api('super/workspaces/' + id, { password }, 'DELETE');
    close();
    await run(refresh, { message: 'আড়ৎ মুছে দেওয়া হয়েছে।' });
  }

  function savePlan(fields, id) {
    return run(async () => {
      await api('super/plans' + (id ? '/' + id : ''), { ...Object.fromEntries(fields), active: fields.has('active') }, id ? 'PATCH' : 'POST');
      await refresh();
      setAdding(false);
    }, { message: 'সেভ হয়েছে।' });
  }

  return <>
    <div className="admin-metrics" role="group" aria-label="আড়তের অবস্থা অনুযায়ী ফিল্টার">
      {Object.entries(states).map(([key, title]) => <button key={key} type="button" className="panel admin-metric" data-admin-filter={key}
        aria-pressed={tab === 'workspaces' && key === filter} onClick={() => { setTab('workspaces'); setFilter(key); }}>
        <span>{title}</span><strong>{numbers.format(counts[key])}</strong>
      </button>)}
    </div>
    <div className="entry-tabs admin-tabs" role="group" aria-label="সুপার অ্যাডমিন বিভাগ">
      <button type="button" aria-pressed={tab === 'workspaces'} onClick={() => setTab('workspaces')}>রেজিস্টার করা আড়ৎ</button>
      <button type="button" aria-pressed={tab === 'plans'} onClick={() => setTab('plans')}>সাবস্ক্রিপশন প্ল্যান</button>
    </div>
    <section className="panel account-panel" id="admin-workspaces" aria-labelledby="admin-workspaces-title" hidden={tab !== 'workspaces'}>
      <header className="admin-list-head">
        <div><h2 id="admin-workspaces-title">রেজিস্টার করা আড়ৎ</h2><p className="field-note" id="admin-list-count" aria-live="polite">{numbers.format(rows.length)}টি আড়ৎ</p></div>
        <div className="admin-controls">
          <label className="search-box"><span className="sr-only">আড়ৎ খুঁজুন</span>
            <input id="admin-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="আড়ৎ, মালিক বা প্ল্যান খুঁজুন" />
          </label>
          <label><span className="sr-only">সাজানোর ধরন</span><select id="admin-sort" value={sort} onChange={(event) => setSort(event.target.value)}>
            <option value="newest">নতুন রেজিস্ট্রেশন আগে</option><option value="expiry">নিকটতম মেয়াদ আগে</option>
          </select></label>
        </div>
      </header>
      <button className="action-button" type="button" onClick={() => setAddingWorkspace(!addingWorkspace)}>
        {addingWorkspace ? 'ফর্ম বন্ধ করুন' : 'নতুন আড়ৎ যোগ করুন'}
      </button>
      {addingWorkspace && <AccountForm onAction={createWorkspace}>
        {(saving) => <>
          <label>আড়তের নাম<input name="business" maxLength={100} required /></label>
          <label>প্রোপাইটরের নাম<input name="proprietor" maxLength={100} required /></label>
          <Mobile /><Password />
          <button className="primary" type="submit" disabled={saving}>আড়ৎ ও Admin তৈরি করুন</button>
        </>}
      </AccountForm>}
      <div id="admin-workspace-rows" key={JSON.stringify([filter, search, sort])}>
        {rows.length ? rows.map((shop) => <WorkspaceCard key={shop.shop_id} {...{ shop, plans: activePlans, revision, renew, changeAccess, remove }} />) :
          <p className="empty">{workspaces.length ? 'এই ফিল্টারে কোনো আড়ৎ পাওয়া যায়নি।' : 'এখনো কোনো আড়ৎ রেজিস্ট্রেশন করেনি।'}</p>}
      </div>
    </section>
    <section className="panel account-panel" id="admin-plans" aria-labelledby="admin-plans-title" hidden={tab !== 'plans'}>
      <header className="admin-list-head"><h2 id="admin-plans-title">সাবস্ক্রিপশন প্ল্যান</h2>
        <button className="primary" type="button" onClick={() => setAdding(!adding)}>{adding ? 'ফর্ম বন্ধ করুন' : 'নতুন প্ল্যান'}</button>
      </header>
      <div id="admin-new-plan" hidden={!adding}><PlanForm key={revision} onSave={savePlan} inputRef={nameInput} /></div>
      {plans.map((plan) => <details className="account-record admin-record" key={plan.id + ':' + revision}>
        <summary><span className="admin-business"><strong>{plan.name}</strong><small>{numbers.format(planCounts.get(plan.id) ?? 0)}টি আড়ৎ</small></span>
          <span className="admin-record-plan">{numbers.format(plan.days)} দিন</span><strong>{money(plan.price)}</strong>
          <span className="admin-badge" data-status={plan.active ? 'active' : 'suspended'}>{plan.active ? 'সক্রিয়' : 'বন্ধ'}</span>
        </summary>
        <PlanForm plan={plan} onSave={savePlan} />
      </details>)}
    </section>
  </>;
}
