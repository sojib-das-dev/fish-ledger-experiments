import { receiptDisclosure, splitAuditReceipt } from './receipt-details.js';
import { today } from './ledger-values.js';

const byId = (id) => document.getElementById(id);
const content = byId('account-content');
const status = byId('account-status');
const permissionNames = {
  sales: 'মাছ বিক্রি', payments: 'টাকা জমা', buyers: 'পাইকার যোগ', debts: 'দেনা যোগ', corrections: 'সংশোধন ও মোছা',
};
const labels = { insert: 'যোগ', update: 'সংশোধন', delete: 'মুছেছেন', create: 'তৈরি', remove: 'অ্যাকাউন্ট সরিয়েছেন',
  register: 'রেজিস্ট্রেশন', attach: 'পুরোনো খাতা যুক্ত', buyers: 'পাইকার', entries: 'লেনদেন', debts: 'দেনা',
  workspace: 'আড়ৎ', subscription: 'সাবস্ক্রিপশন', assistant: 'মডারেটর', plan: 'প্ল্যান',
  account: 'অ্যাকাউন্ট', login: 'লগইন', logout: 'লগআউট', debt_payments: 'দেনা পরিশোধ' };
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (character) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const numbers = new Intl.NumberFormat('bn-BD', { maximumFractionDigits: 2 });
const money = (cents) => '৳' + numbers.format(cents / 100);
const date = (day) => new Date(day).toLocaleDateString('bn-BD', { dateStyle: 'long', timeZone: 'Asia/Dhaka' });
const time = (value) => new Date(value).toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka' });
const pencil = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m14 5 5 5M4 20l1-5L17 3l4 4L9 19l-5 1Z"/></svg>';
const trash = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/></svg>';
const workspaceStates = { all: 'মোট আড়ৎ', active: 'সক্রিয়', expired: 'মেয়াদ শেষ', suspended: 'বন্ধ' };
const workspaceState = (shop) => !shop.active ? 'suspended' : shop.available ? 'active' : 'expired';

function report(message, error = false) {
  status.hidden = !message;
  status.textContent = message;
  status.classList.toggle('error', error);
}

function showAccount(title, subtitle) {
  document.body.classList.add('account-screen');
  byId('ledger-sidebar').hidden = byId('ledger-main').hidden = true;
  byId('account-main').hidden = false;
  byId('account-title').textContent = title;
  byId('account-subtitle').textContent = subtitle;
  report('');
}

function showLedger() {
  document.body.classList.remove('account-screen');
  byId('ledger-sidebar').hidden = byId('ledger-main').hidden = false;
  byId('account-main').hidden = true;
}

const mobileInput = '<label>মোবাইল নম্বর<input name="mobile" type="tel" autocomplete="tel" maxlength="25" required></label>';
const passwordInput = (current) => '<label>পাসওয়ার্ড<input name="password" type="password" autocomplete="' +
  (current ? 'current-password' : 'new-password') + '" maxlength="128"' + (current ? '' : ' minlength="12"') + ' required></label>';

function showAuth() {
  showAccount('আড়ৎ হিসাব', 'নিজের আড়তের খাতা খুলুন');
  content.innerHTML = `<section class="panel account-panel auth-panel">
    <form data-action="login">${mobileInput}${passwordInput(true)}<button class="primary" type="submit">লগইন করুন</button></form>
    </section>`;
}

function permissionFields(values = []) {
  return '<fieldset class="permission-list"><legend>অনুমতি</legend>' + Object.entries(permissionNames).map(([key, label]) =>
    '<label><input type="checkbox" name="permission" value="' + key + '"' + (values.includes(key) ? ' checked' : '') + '> ' + label + '</label>').join('') + '</fieldset>';
}

function subscription(workspace, available) {
  const state = !workspace.active ? 'অ্যাকাউন্ট বন্ধ' : available ? 'সক্রিয়' : 'মেয়াদ শেষ';
  const notice = !workspace.active ? 'এই আড়তের খাতা বন্ধ আছে।' : 'সাবস্ক্রিপশনের মেয়াদ শেষ হয়েছে।';
  return `<section class="panel account-panel" id="workspace-subscription"><h2>সাবস্ক্রিপশন</h2>
    ${available ? '' : '<p class="form-status error" role="status">' + notice + ' সুপার অ্যাডমিনের সঙ্গে যোগাযোগ করুন।</p>'}
    <dl class="subscription-info"><div><dt>প্ল্যান</dt><dd>${escape(workspace.plan)}</dd></div>
    <div><dt>অবস্থা</dt><dd>${state}</dd></div><div><dt>শুরু</dt><dd>${date(workspace.starts)}</dd></div>
    <div><dt>মেয়াদ শেষ</dt><dd>${date(workspace.expires)}</dd></div></dl></section>`;
}

function auditSnapshot(json, title) {
  if (!json) return '';
  const { record, receipt } = splitAuditReceipt(json);
  return '<h3>' + title + '</h3><pre>' + escape(JSON.stringify(record, null, 2)) + '</pre>' +
    (receipt ? receiptDisclosure(receipt) : '');
}

function auditRows(rows) {
  return rows.map((row) => `<details class="account-record"><summary>${escape(labels[row.resource] ?? row.resource)} #${numbers.format(row.record_id)} · ${escape(labels[row.action] ?? row.action)} · ${escape(row.actorName ?? '')} · ${time(row.created_at)}</summary>
    ${auditSnapshot(row.before_json, 'আগের তথ্য')}
    ${auditSnapshot(row.after_json, 'পরের তথ্য')}</details>`).join('');
}

function planForm(plan) {
  return `<form data-action="plan" data-id="${plan?.id ?? ''}">
    <label>প্ল্যানের নাম<input name="name" value="${escape(plan?.name)}" maxlength="100" required></label>
    <div class="field-pair"><label>দিন<input name="days" type="number" min="1" max="3660" value="${plan?.days ?? ''}" required></label>
    <label>মূল্য (৳)<input name="price" inputmode="decimal" value="${plan ? plan.price / 100 : ''}" required></label></div>
    <label class="account-check"><input name="active" type="checkbox" ${plan?.active === 0 ? '' : 'checked'}> সক্রিয়</label>
    <button class="primary" type="submit">প্ল্যান সেভ করুন</button></form>`;
}

function workspaceCard(shop, planOptions, open) {
  const state = workspaceState(shop);
  return `<details class="account-record admin-record" data-workspace="${shop.shop_id}" ${open ? 'open' : ''}>
    <summary><span class="admin-business"><strong>${escape(shop.business)}</strong><small>${escape(shop.proprietor)}</small></span>
      <span class="admin-record-plan">${escape(shop.plan)}</span>
      <span class="admin-record-expiry"><small>মেয়াদ শেষ</small>${date(shop.expires)}</span>
      <span class="admin-badge" data-status="${state}">${workspaceStates[state]}</span></summary>
    <div class="admin-record-content">
      <dl class="subscription-info">
        <div><dt>রেজিস্ট্রেশন</dt><dd>${time(shop.created_at)}</dd></div>
        <div><dt>প্ল্যান</dt><dd>${escape(shop.plan)}</dd></div>
        <div><dt>সাবস্ক্রিপশন শুরু</dt><dd>${date(shop.starts)}</dd></div>
        <div><dt>মেয়াদ শেষ</dt><dd>${date(shop.expires)}</dd></div>
      </dl>
      <form data-action="subscription-renew" data-id="${shop.shop_id}">
        <div class="field-pair">
          <label>মেয়াদ বাড়ানোর প্ল্যান<select name="planId" required><option value="">প্ল্যান বাছুন</option>${planOptions}</select></label>
          <label>পেমেন্ট রেফারেন্স (ঐচ্ছিক)<input name="reference" maxlength="150" autocomplete="off"></label>
        </div>
        <button class="primary" type="submit">মেয়াদ বাড়ান</button>
      </form>
      <form class="admin-access" data-action="subscription-access" data-id="${shop.shop_id}" data-active="${shop.active ? 'false' : 'true'}">
        <button class="action-button${shop.active ? ' danger-outline' : ''}" type="submit">${shop.active ? 'অ্যাকাউন্ট বন্ধ করুন' : 'অ্যাকাউন্ট চালু করুন'}</button>
      </form>
      <button class="action-button danger-outline" type="button" data-workspace-delete>আড়ৎ মুছুন</button>
      <dialog aria-labelledby="remove-workspace-${shop.shop_id}">
        <h2 id="remove-workspace-${shop.shop_id}">আড়ৎ মুছবেন?</h2>
        <p><strong>${escape(shop.business)}</strong> তালিকা থেকে সরে যাবে এবং ব্যবহারকারীদের অ্যাক্সেস বন্ধ হবে। হিসাব সংরক্ষিত থাকবে।</p>
        <form data-action="workspace-delete" data-id="${shop.shop_id}">
          <label>পাসওয়ার্ড<input name="password" type="password" autocomplete="current-password" maxlength="128" required></label>
          <p class="form-status error" role="alert" hidden></p>
          <div class="dialog-actions">
            <button type="button" data-cancel-workspace-delete>বাতিল</button>
            <button class="primary danger-fill" type="submit">আড়ৎ মুছুন</button>
          </div>
        </form>
      </dialog>
    </div></details>`;
}

export async function initWorkspace(api) {
  let session;
  try { session = await api('auth/session'); } catch (error) {
    showAuth();
    report(error.message, true);
  }
  const { user, available } = session ?? {};
  const role = user?.role === 'owner' ? 'Admin' : 'Moderator';
  let { workspace } = session ?? {};
  let checkingSession = false;
  let adminWorkspaces = [];
  let adminPlans = [];
  const adminView = { tab: 'workspaces', filter: 'all', search: '', sort: 'newest' };
  const accountNav = byId('account-navigation');
  accountNav.hidden = !user;
  byId('back-to-ledger').hidden = !available;
  byId('back-to-ledger').addEventListener('click', showLedger);
  byId('logout').addEventListener('click', async () => {
    try { await api('auth/logout', {}); location.reload(); } catch (error) { report(error.message, true); }
  });

  function showWorkspacePlan() {
    const node = byId('workspace-plan');
    node.textContent = workspace.plan + ' · ' + date(workspace.expires) + ' পর্যন্ত';
    node.hidden = false;
  }

  async function syncWorkspace() {
    if (checkingSession || document.hidden) return;
    checkingSession = true;
    try {
      const current = await api('auth/session');
      if (current.user?.id !== user.id || current.available !== available) {
        location.reload();
        return;
      }
      const next = current.workspace;
      if (next.active === workspace.active && next.plan === workspace.plan &&
          next.starts === workspace.starts && next.expires === workspace.expires) return;
      workspace = next;
      if (available) showWorkspacePlan();
      const panel = byId('workspace-subscription');
      if (panel) panel.outerHTML = subscription(workspace, available);
    } catch {
      // A temporary network problem is retried on the next check.
    } finally {
      checkingSession = false;
    }
  }

  let activityModerators = [];
  let activityModerator;
  let activityDay = today();
  let activityRequest = 0;

  function renderActivity() {
    const admin = user.role === 'owner';
    if (!activityModerators.some(({ id }) => id === activityModerator)) activityModerator = activityModerators[0]?.id;
    const tabs = admin && activityModerators.length ?
      '<div class="entry-tabs activity-tabs" role="group" aria-label="মডারেটর বাছুন">' +
      activityModerators.map(({ id, name, mobile }) => '<button type="button" aria-pressed="' + (id === activityModerator) +
        '" data-activity-moderator="' + id + '">' + escape(name) +
        (activityModerators.some((item) => item.id !== id && item.name === name) ? ' · ' + escape(mobile) : '') + '</button>').join('') +
      '</div>' : '';
    content.insertAdjacentHTML('beforeend', '<section class="panel account-panel" aria-labelledby="moderator-activity-title">' +
      '<header class="activity-heading"><h2 id="moderator-activity-title">' +
      (admin ? 'মডারেটরদের দৈনিক হিসাব' : 'আমার দৈনিক কার্যক্রম') + '</h2>' +
      (activityModerator ? '<label>তারিখ<input id="activity-day" type="date" value="' + escape(activityDay) + '" max="' + today() + '"></label>' : '') +
      '</header>' + tabs + '<div id="activity-results" aria-live="polite"></div></section>');
    return loadActivity();
  }

  async function loadActivity() {
    const node = byId('activity-results');
    if (!node || byId('account-main').hidden) return;
    const request = ++activityRequest;
    if (!activityModerator) {
      node.innerHTML = '<p class="empty">এখনো কোনো মডারেটর যোগ করা হয়নি।</p>';
      return;
    }
    node.textContent = 'হিসাব লোড হচ্ছে…';
    try {
      const target = user.role === 'owner' ? '/' + activityModerator : '';
      const summary = await api('profile/activity' + target + '?day=' + encodeURIComponent(activityDay));
      if (request !== activityRequest) return;
      node.innerHTML = '<div class="activity-collection"><span>খাতার তারিখ অনুযায়ী মোট জমা</span><strong>' +
        money(summary.collection.amount) + '</strong><small>' + numbers.format(summary.collection.count) + 'টি জমা</small></div>' +
        '<h3>এই দিনের কার্যক্রম</h3>' + (summary.activity.length ?
          '<dl class="activity-counts">' + summary.activity.map(({ resource, action, count }) =>
            '<div><dt>' + escape(labels[resource] ?? resource) + ' · ' + escape(labels[action] ?? action) +
            '</dt><dd>' + numbers.format(count) + '</dd></div>').join('') + '</dl>' :
          '<p class="field-note">এই দিনে কোনো কার্যক্রম নেই।</p>');
    } catch (error) {
      if (request === activityRequest) node.textContent = error.message;
    }
  }

  async function ownerScreen() {
    showAccount(workspace.business, user.name + ' · ' + role);
    content.innerHTML = subscription(workspace, available);
    if (!available) return;
    if (user.role === 'assistant') {
      activityModerators = [user];
      await renderActivity();
      return;
    }
    const [assistants, audit] = await Promise.all([api('owner/assistants'), api('owner/audit')]);
    activityModerators = assistants;
    renderActivity();
    content.insertAdjacentHTML('beforeend', `<section class="panel account-panel"><h2>মডারেটর (${numbers.format(assistants.length)}/২)</h2>
      ${assistants.map((assistant) => `<details class="account-record"><summary>${pencil}${escape(assistant.name)} · ${escape(assistant.mobile)} · ${assistant.active ? 'সক্রিয়' : 'বন্ধ'}</summary>
        <form data-action="assistant-update" data-id="${assistant.id}">${permissionFields(assistant.permissions)}
          <label class="account-check"><input name="active" type="checkbox" ${assistant.active ? 'checked' : ''}> সক্রিয়</label>
          <div class="account-actions"><button class="primary" type="submit">সেভ করুন</button><button class="action-button danger-outline" type="button" data-remove="${assistant.id}" title="মডারেটর সরান" aria-label="মডারেটর সরান">${trash}</button></div>
        </form></details>`).join('')}
      ${assistants.length < 2 ? `<details class="account-record"><summary>নতুন মডারেটর</summary><form data-action="assistant-create"><label>নাম<input name="name" maxlength="100" required></label>
        ${mobileInput}${passwordInput(false)}${permissionFields(['sales', 'payments'])}<button class="primary" type="submit">মডারেটর যোগ করুন</button></form></details>` : ''}</section>
      <section class="panel account-panel"><h2>কার্যক্রমের রেকর্ড</h2><div id="audit-rows">${auditRows(audit) || '<p class="field-note">এখনো কোনো কার্যক্রম নেই।</p>'}</div>
      <button class="action-button" type="button" data-more-audit="${audit.at(-1)?.id ?? ''}" ${audit.length < 50 ? 'hidden' : ''}>আরও দেখুন</button></section>`);
  }

  function renderAdminWorkspaces(open = new Set()) {
    const search = adminView.search.normalize('NFC').trim().toLowerCase().split(/\s+/);
    const rows = adminWorkspaces.filter((shop) => {
      const fields = (shop.business + ' ' + shop.proprietor + ' ' + shop.plan).normalize('NFC').toLowerCase();
      return (adminView.filter === 'all' || workspaceState(shop) === adminView.filter) && search.every((term) => fields.includes(term));
    });
    if (adminView.sort === 'expiry') rows.sort((first, second) => first.expires.localeCompare(second.expires));
    const planOptions = adminPlans.filter((plan) => plan.active).map((plan) => '<option value="' + plan.id + '">' + escape(plan.name) + ' · ' +
      numbers.format(plan.days) + ' দিন · ' + money(plan.price) + '</option>').join('');
    byId('admin-list-count').textContent = numbers.format(rows.length) + 'টি আড়ৎ';
    byId('admin-workspace-rows').innerHTML = rows.map((shop) => workspaceCard(shop, planOptions, open.has(String(shop.shop_id)))).join('') ||
      '<p class="empty">' + (adminWorkspaces.length ? 'এই ফিল্টারে কোনো আড়ৎ পাওয়া যায়নি।' : 'এখনো কোনো আড়ৎ রেজিস্ট্রেশন করেনি।') + '</p>';
  }

  function syncAdminNavigation() {
    byId('admin-workspaces').hidden = adminView.tab !== 'workspaces';
    byId('admin-plans').hidden = adminView.tab !== 'plans';
    for (const control of content.querySelectorAll('[data-admin-tab], [data-admin-filter]')) {
      const active = control.dataset.adminTab ? control.dataset.adminTab === adminView.tab
        : adminView.tab === 'workspaces' && control.dataset.adminFilter === adminView.filter;
      control.setAttribute('aria-pressed', String(active));
    }
  }

  async function superScreen() {
    showAccount('সুপার অ্যাডমিন', user.name);
    byId('account-main').classList.add('super-admin');
    document.title = 'সুপার অ্যাডমিন · আড়ৎ হিসাব';
    const open = new Set(Array.from(content.querySelectorAll('[data-workspace][open]'), (row) => row.dataset.workspace));
    [adminWorkspaces, adminPlans] = await Promise.all([api('super/workspaces'), api('super/plans')]);
    const counts = { all: adminWorkspaces.length, active: 0, expired: 0, suspended: 0 };
    const planCounts = new Map();
    for (const shop of adminWorkspaces) {
      counts[workspaceState(shop)]++;
      planCounts.set(shop.plan_id, (planCounts.get(shop.plan_id) ?? 0) + 1);
    }
    const metrics = Object.entries(workspaceStates).map(([key, label]) =>
      `<button type="button" class="panel admin-metric" data-admin-filter="${key}"><span>${label}</span><strong>${numbers.format(counts[key])}</strong></button>`).join('');
    content.innerHTML = `<div class="admin-metrics" role="group" aria-label="আড়তের অবস্থা অনুযায়ী ফিল্টার">${metrics}</div>
      <div class="entry-tabs admin-tabs" role="group" aria-label="সুপার অ্যাডমিন বিভাগ">
        <button type="button" data-admin-tab="workspaces">রেজিস্টার করা আড়ৎ</button><button type="button" data-admin-tab="plans">সাবস্ক্রিপশন প্ল্যান</button>
      </div>
      <section class="panel account-panel" id="admin-workspaces" aria-labelledby="admin-workspaces-title">
        <header class="admin-list-head"><div><h2 id="admin-workspaces-title">রেজিস্টার করা আড়ৎ</h2><p class="field-note" id="admin-list-count" aria-live="polite"></p></div>
          <div class="admin-controls"><label class="search-box"><span class="sr-only">আড়ৎ খুঁজুন</span><input id="admin-search" type="search" value="${escape(adminView.search)}" placeholder="আড়ৎ, মালিক বা প্ল্যান খুঁজুন"></label>
          <label><span class="sr-only">সাজানোর ধরন</span><select id="admin-sort"><option value="newest">নতুন রেজিস্ট্রেশন আগে</option><option value="expiry">নিকটতম মেয়াদ আগে</option></select></label></div></header>
        <details class="account-record"><summary>নতুন আড়ৎ যোগ করুন</summary>
          <form data-action="workspace-create">
            <label>আড়তের নাম<input name="business" maxlength="100" required></label>
            <label>প্রোপাইটরের নাম<input name="proprietor" maxlength="100" required></label>
            ${mobileInput}${passwordInput(false)}<button type="submit" class="primary">আড়ৎ ও Admin তৈরি করুন</button>
          </form>
        </details><div id="admin-workspace-rows"></div>
      </section>
      <section class="panel account-panel" id="admin-plans" aria-labelledby="admin-plans-title">
        <header class="admin-list-head"><h2 id="admin-plans-title">সাবস্ক্রিপশন প্ল্যান</h2><button class="primary" type="button" data-new-plan>নতুন প্ল্যান</button></header>
        <div id="admin-new-plan" hidden>${planForm()}</div>
        ${adminPlans.map((plan) => `<details class="account-record admin-record"><summary><span class="admin-business"><strong>${escape(plan.name)}</strong><small>${numbers.format(planCounts.get(plan.id) ?? 0)}টি আড়ৎ</small></span>
          <span class="admin-record-plan">${numbers.format(plan.days)} দিন</span><strong>${money(plan.price)}</strong>
          <span class="admin-badge" data-status="${plan.active ? 'active' : 'suspended'}">${plan.active ? 'সক্রিয়' : 'বন্ধ'}</span></summary>${planForm(plan)}</details>`).join('')}
      </section>`;
    byId('admin-sort').value = adminView.sort;
    syncAdminNavigation();
    renderAdminWorkspaces(open);
  }

  const renderPanel = () => (user.role === 'super' ? superScreen() : ownerScreen()).catch((error) => report(error.message, true));
  content.addEventListener('click', async (event) => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    if (button.hasAttribute('data-workspace-delete')) {
      const dialog = button.closest('[data-workspace]').querySelector('dialog');
      dialog.querySelector('form').reset();
      dialog.querySelector('[role="alert"]').hidden = true;
      dialog.showModal();
      return;
    }
    if (button.hasAttribute('data-cancel-workspace-delete')) {
      button.closest('dialog').close();
      return;
    }
    if (button.dataset.activityModerator) {
      activityModerator = Number(button.dataset.activityModerator);
      content.querySelectorAll('[data-activity-moderator]').forEach((tab) =>
        tab.setAttribute('aria-pressed', String(tab === button)));
      await loadActivity();
      return;
    }
    if (button.dataset.adminFilter) {
      adminView.tab = 'workspaces';
      adminView.filter = button.dataset.adminFilter;
      syncAdminNavigation();
      renderAdminWorkspaces();
    }
    if (button.dataset.adminTab) {
      adminView.tab = button.dataset.adminTab;
      syncAdminNavigation();
    }
    if (button.hasAttribute('data-new-plan')) {
      const form = byId('admin-new-plan');
      form.hidden = !form.hidden;
      button.textContent = form.hidden ? 'নতুন প্ল্যান' : 'ফর্ম বন্ধ করুন';
      if (!form.hidden) form.querySelector('input').focus();
    }
    if (button.dataset.remove && confirm('এই মডারেটরর অ্যাকাউন্ট সরাবেন?')) {
      button.disabled = true;
      try { await api('owner/assistants/' + button.dataset.remove, {}, 'DELETE'); await renderPanel(); }
      catch (error) { report(error.message, true); }
      finally { button.disabled = false; }
    }
    if (button.dataset.moreAudit) {
      button.disabled = true;
      try {
        const rows = await api('owner/audit?before=' + button.dataset.moreAudit);
        byId('audit-rows').insertAdjacentHTML('beforeend', auditRows(rows));
        button.hidden = rows.length < 50;
        button.dataset.moreAudit = rows.at(-1)?.id ?? '';
      } catch (error) { report(error.message, true); }
      finally { button.disabled = false; }
    }
  });
  content.addEventListener('input', (event) => {
    if (event.target.id === 'admin-search') {
      adminView.search = event.target.value;
      renderAdminWorkspaces();
    }
  });
  document.addEventListener('ledger-sync', loadActivity);
  window.addEventListener('online', loadActivity);
  content.addEventListener('change', (event) => {
    if (event.target.id === 'activity-day') {
      activityDay = event.target.value || today();
      event.target.value = activityDay;
      loadActivity();
      return;
    }
    if (event.target.id === 'admin-sort') {
      adminView.sort = event.target.value;
      renderAdminWorkspaces();
    }
  });
  content.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    const button = form.querySelector('[type="submit"]');
    if (button.disabled) return;
    const { action, id } = form.dataset;
    const fields = new FormData(form);
    const data = Object.fromEntries(fields);
    const access = action === 'subscription-access';
    const active = form.dataset.active === 'true';
    if (access && !confirm(active ? 'এই আড়তের অ্যাকাউন্ট চালু করবেন?' : 'এই আড়তের মালিক ও মডারেটরদের খাতার অ্যাক্সেস বন্ধ করবেন?')) return;
    button.disabled = true;
    report('');
    try {
      if (action === 'workspace-delete') {
        await api('super/workspaces/' + id, { password: data.password }, 'DELETE');
        form.closest('dialog').close();
        await renderPanel();
        report('আড়ৎ মুছে দেওয়া হয়েছে।');
        return;
      }
      if (action === 'login') {
        await api('auth/login', data);
        location.reload();
        return;
      }
      if (action.startsWith('assistant-')) {
        const request = { ...data, active: fields.has('active'), permissions: fields.getAll('permission') };
        await api('owner/assistants' + (id ? '/' + id : ''), request, id ? 'PATCH' : 'POST');
      }
      if (action === 'workspace-create') await api('super/workspaces', data);
      if (action === 'plan') await api('super/plans' + (id ? '/' + id : ''), { ...data, active: fields.has('active') }, id ? 'PATCH' : 'POST');
      if (action === 'subscription-renew') await api('super/workspaces/' + id, { planId: data.planId, reference: data.reference }, 'PATCH');
      if (access) await api('super/workspaces/' + id, { active }, 'PATCH');
      await renderPanel();
      report(access ? (active ? 'অ্যাকাউন্ট চালু হয়েছে।' : 'অ্যাকাউন্ট বন্ধ হয়েছে।') :
        action === 'subscription-renew' ? 'সাবস্ক্রিপশনের মেয়াদ আপডেট হয়েছে।' : 'সেভ হয়েছে।');
    } catch (error) {
      if (action === 'workspace-delete') {
        const status = form.querySelector('[role="alert"]');
        status.textContent = error.message;
        status.hidden = false;
      } else report(error.message, true);
    }
    finally { button.disabled = false; }
  });

  if (!user) {
    if (session) showAuth();
    return null;
  }
  if (workspace) {
    setInterval(syncWorkspace, 15000);
    window.addEventListener('focus', syncWorkspace);
    window.addEventListener('online', syncWorkspace);
    window.addEventListener('pageshow', (event) => { if (event.persisted) syncWorkspace(); });
    document.addEventListener('visibilitychange', syncWorkspace);
  }
  if (!available || user.role === 'super') { await renderPanel(); return null; }
  byId('business-name').textContent = workspace.business;
  byId('proprietor-name').textContent = 'প্রোপাইটর - ' + workspace.proprietor;
  showWorkspacePlan();
  document.title = workspace.business;
  const accountButton = byId('open-account');
  accountButton.hidden = false;
  accountButton.addEventListener('click', () => { renderPanel(); syncWorkspace(); });
  return user;
}
