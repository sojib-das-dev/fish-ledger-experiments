'use client';

import { ledgerAction } from './ledger-form-actions';

export default function DuesLedger() {
  return (
    <section className="panel" id="dues" hidden>
      <header className="panel-head">
        <div className="dues-heading"><div><h2>বাকি তালিকা</h2><p id="dues-count"></p></div>
          <button type="button" className="action-button" id="download-dues"><span data-icon="download"></span><span id="download-dues-label">আজকের বাকির PDF</span></button>
        </div>
        <div className="dues-toolbar">
          <div className="entry-tabs dues-tabs" role="group" aria-label="বাকি দেখার ধরন">
            <button type="button" data-dues-mode="today" aria-pressed="true"><span data-icon="calendar"></span>আজকের বাকি</button>
            <button type="button" data-dues-mode="all" aria-pressed="false"><span data-icon="wallet"></span>সমস্ত বাকি</button>
          </div>
          <label className="minimum-box"><input id="minimum-due" onInput={ledgerAction('minimumDue')} inputMode="decimal" placeholder="১০০০" maxLength="14" aria-label="পাওনার সর্বনিম্ন পরিমাণ" /><span>এর বেশি পাওনা (৳)</span></label>
        </div>
      </header>
      <div className="dues-controls">
        <label className="search-box"><span data-icon="search" aria-hidden="true"></span><input id="dues-search" onInput={ledgerAction('searchDues')} type="search" aria-label="পাইকার খুঁজুন" placeholder="পাইকার বা বাজার খুঁজুন" /></label>
      </div>
      <ul id="dues-rows" className="dues-list" aria-label="পাইকারের পাওনা"></ul>
    </section>
  );
}
