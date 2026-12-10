'use client';

import { ledgerAction, FormAmount, FormStatus, useFormState } from './ledger-form-actions';

export default function DailyLedger() {
  const { disabled, saving } = useFormState('saleControls');
  return (
    <div className="layout" id="daily">
      <section className="panel entry" id="entry">
        <header className="entry-head"><span className="entry-icon" data-icon="edit"></span><div><h2>নতুন এন্ট্রি</h2><p className="field-note" id="latest-entry" hidden>সর্বশেষ এন্ট্রি · <strong id="latest-buyer"></strong><span id="latest-market"></span></p><p className="field-note" id="sale-count" aria-live="polite">আজকে মোট দাগ ০ টি</p></div></header>
        <div className="entry-tabs" id="entry-tabs" role="group" aria-label="এন্ট্রির ধরন">
          <button type="button" data-kind="sale" onClick={ledgerAction('changeKind')} data-allow="sales" aria-pressed="true">মাছ বিক্রি</button>
          <button type="button" data-kind="payment" onClick={ledgerAction('changeKind')} data-allow="payments" aria-pressed="false">জমা</button>
        </div>
        <form id="entry-form" noValidate onInput={ledgerAction('previewSale')} onSubmit={ledgerAction('saveSale')}>
          <div className="buyer-wrap">
            <div className="field-head"><label htmlFor="buyer-input">পাইকার</label><button id="add-buyer" onClick={ledgerAction('addBuyer')} className="action-button" data-allow="buyers" type="button"><span data-icon="add-user"></span>নতুন পাইকার</button></div>
            <input id="buyer-input" onFocus={ledgerAction('showBuyers')} onClick={ledgerAction('openBuyers')}
              onBlur={ledgerAction('closeBuyers')} onInput={ledgerAction('searchBuyers')} onKeyDown={ledgerAction('buyerKeys')} role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="buyer-options" autoComplete="off" placeholder="নাম বা বাজার লিখুন" />
            <div className="suggestions" id="buyer-options" onMouseDown={ledgerAction('keepBuyerFocus')} role="listbox" hidden></div>
            <p id="buyer-note" className="buyer-note" hidden></p>
          </div>
          <div id="sale-fields">
            <label>মাছের নাম (ঐচ্ছিক)<input name="fish" list="fish-names" maxLength="100" autoComplete="off" placeholder="যেমন রুই" disabled={disabled} /></label>
            <datalist id="fish-names"></datalist>
            <div className="field-pair">
              <label>দর (৳/কেজি)<input name="rate" inputMode="decimal" placeholder="০.০০" disabled={disabled} /></label>
              <label>ওজন (কেজি)<input name="weight" inputMode="decimal" placeholder="০.০০" disabled={disabled} /></label>
            </div>
            <div className="entry-total"><span>মোট বিক্রি</span><FormAmount id="preview-total" /></div>
          </div>
          <FormStatus id="entry-status" />
          <div className="entry-actions"><button className="action-button" id="clear-entry" onClick={ledgerAction('clearSale')} type="button" disabled={saving}>Clear</button><button className="primary" id="save-entry" type="submit" disabled={disabled}><span data-icon="check"></span> এন্ট্রি সেভ করুন</button></div>
        </form>
      </section>
      <section className="panel daily-chart" id="daily-chart" aria-labelledby="daily-chart-title">
        <header><h2 id="daily-chart-title">দিনের হিসাবের গ্রাফ</h2><p id="daily-chart-date"></p></header>
        <div className="chart-series chart-sales">
          <div><span id="chart-sales-label">দিনের মোট বিক্রি</span><strong id="total-sales">৳০</strong></div>
          <meter id="chart-sales" min="0" max="1" value="0" aria-labelledby="chart-sales-label"></meter>
        </div>
        <div className="chart-series chart-payments">
          <div><span id="chart-payments-label">দিনের মোট জমা</span><strong id="total-payments">৳০</strong></div>
          <meter id="chart-payments" min="0" max="1" value="0" aria-labelledby="chart-payments-label"></meter>
        </div>
        <div className="chart-series chart-receivable">
          <div><span id="chart-receivable-label">সমস্ত বাকি</span><strong id="total-receivable">৳০</strong></div>
          <meter id="chart-receivable" min="0" max="1" value="0" aria-labelledby="chart-receivable-label"></meter>
        </div>
        <div className="chart-series chart-total-payments">
          <div><span id="chart-total-payments-label">সব পাইকারের মোট জমা</span><strong id="total-all-payments">৳০</strong></div>
          <meter id="chart-all-payments" min="0" max="1" value="0" aria-labelledby="chart-total-payments-label"></meter>
        </div>
        <div className="chart-difference" id="chart-difference" aria-live="polite">
          <span id="chart-difference-label">বিক্রি ও জমার তফাত</span><strong id="chart-difference-percent">—</strong>
        </div>
      </section>
      <section className="panel daily-chart" id="entry-ledger" aria-labelledby="entry-ledger-title" hidden>
        <header><h2 id="entry-ledger-title"></h2></header>
        <div id="entry-ledger-details" aria-live="polite"></div>
      </section>
    </div>
  );
}
