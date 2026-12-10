'use client';

import { ledgerAction } from './ledger-form-actions';

export default function DebtLedger() {
  return (
    <div id="debts" hidden>
      <section className="metrics" aria-label="দেনার সারসংক্ষেপ">
        <article><span className="metric-icon amber" data-icon="wallet"></span><div><p id="debt-total-label">আজকের মোট দেনা</p><strong id="debt-total">৳০</strong></div></article>
        <article><span className="metric-icon mint" data-icon="users"></span><div><p>সব পাইকারের মোট পাওনা</p><strong id="debt-receivable">৳০</strong></div></article>
        <article><span className="metric-icon blue" data-icon="cash"></span><div><p>তফাত (পাওনা − দেনা)</p><strong id="debt-difference">৳০</strong></div></article>
      </section>
      <section className="panel">
        <header className="panel-head">
          <div><h2 id="debts-title">আজকের দেনা</h2><p id="debts-date"></p></div>
          <div className="debt-actions">
            <button type="button" className="action-button" id="debts-today" hidden><span data-icon="back"></span>আজকের দেনা</button>
            <button type="button" className="primary" id="add-debt" onClick={ledgerAction('addDebt')} data-allow="debts"><span data-icon="plus"></span>নতুন দেনা যোগ করুন</button>
            <label className="date-box debt-date"><span className="sr-only">দেনার তারিখ</span><input id="debt-day" onChange={ledgerAction('debtDay')} type="date" /></label>
          </div>
        </header>
        <ul id="debt-rows" className="dues-list" aria-label="দেনার তালিকা"></ul>
      </section>
    </div>
  );
}
