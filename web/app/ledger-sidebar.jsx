'use client';

import { ledgerAction } from './ledger-form-actions';

export default function LedgerSidebar() {
  return (
    <aside className="sidebar" id="ledger-sidebar" hidden>
      <div className="brand">
        <span className="brand-mark" data-icon="fish" aria-hidden="true"></span>
        <div><strong id="business-name">জনসেবা মৎস্য আড়ৎ</strong><small id="proprietor-name">প্রোপাইটর - সাকির আহাম্মেদ</small><small id="workspace-plan" hidden></small><small id="mode" hidden>ডেমো</small></div>
      </div>
      <nav aria-label="হিসাবের পাতা">
        <button type="button" data-view="daily" aria-current="page"><span data-icon="grid"></span>দিনের হিসাব</button>
        <button type="button" data-view="dues"><span data-icon="wallet"></span>বাকি তালিকা</button>
        <button type="button" data-view="debts"><span data-icon="cash"></span>দেনা সমূহ</button>
        <button type="button" id="open-account" aria-label="অ্যাকাউন্ট" onClick={ledgerAction('openAccount')} hidden><span data-icon="users" aria-hidden="true"></span><span data-icon="profile" className="account-avatar" aria-hidden="true"></span><span className="account-nav-label">অ্যাকাউন্ট</span></button>
      </nav>
      <div id="offline-controls" className="offline-controls" hidden>
        <p id="offline-state" role="status" aria-live="polite"></p>
        <div><button id="offline-retry" type="button" hidden>সিঙ্ক চেষ্টা করুন</button><button id="offline-archive" type="button" hidden>আটকে থাকা এন্ট্রি আলাদা রাখুন</button><button id="offline-export" type="button">ব্যাকআপ</button>
          <label className="offline-restore">ব্যাকআপ খুলুন<input id="offline-restore" type="file" accept="application/json,.json" /></label></div>
      </div>
    </aside>
  );
}
