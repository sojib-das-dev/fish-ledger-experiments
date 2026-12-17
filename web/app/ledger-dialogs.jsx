'use client';

import { ledgerAction, FormAmount, FormStatus } from './ledger-form-actions';

export default function LedgerDialogs() {
  return (
    <>
      <dialog id="debt-dialog" onCancel={ledgerAction('cancelDebt')} aria-labelledby="debt-dialog-title">
        <form id="debt-form" onSubmit={ledgerAction('saveDebt')}>
          <h2 id="debt-dialog-title">নতুন দেনা যোগ করুন</h2>
          <p className="field-note" id="debt-dialog-date"></p>
          <label>পাওনাদারের নাম<input name="name" maxLength="100" required /></label>
          <label>দেনার পরিমাণ (৳)<input name="amount" inputMode="decimal" maxLength="14" placeholder="০.০০" required /></label>
          <label>নোট (ঐচ্ছিক)<textarea name="note" rows="3" maxLength="500" placeholder="দেনার বিষয়ে নোট লিখুন"></textarea></label>
          <FormStatus id="debt-status" role="alert" />
          <div className="dialog-actions"><button type="button" id="debt-cancel" onClick={ledgerAction('closeDebt')}>বন্ধ করুন</button><button className="primary" type="submit">সেভ করুন</button></div>
        </form>
      </dialog>
      <dialog id="debt-note-dialog" aria-labelledby="debt-note-title">
        <h2 id="debt-note-title">দেনার নোট</h2>
        <p className="field-note" id="debt-note-creditor"></p>
        <p className="debt-note-text" id="debt-note-text"></p>
        <form method="dialog" className="dialog-actions"><button type="submit" autoFocus>বন্ধ করুন</button></form>
      </dialog>
      <dialog id="record-dialog" aria-labelledby="dialog-title">
        <form id="record-form" onSubmit={ledgerAction('saveBuyer')}>
          <h2 id="dialog-title"></h2>
          <label id="record-name-field">পাইকারের নাম<input name="name" maxLength="100" required /></label>
          <label id="market-field">বাজারের নাম<input name="market" list="market-names" maxLength="100" autoComplete="off" /></label>
          <datalist id="market-names"></datalist>
          <div id="record-opening-fields" data-allow="buyers corrections">
            <label><span id="opening-label">শুরুর বকেয়া (৳)</span><input name="openingAmount" onInput={ledgerAction('showOpeningNote')} inputMode="decimal" placeholder="০.০০" /></label>
            <label id="opening-note-box" hidden>নোট (ঐচ্ছিক)<textarea name="openingNote" rows="3" maxLength="500" placeholder="এই টাকা কেন যোগ হলো লিখুন"></textarea></label>
          </div>
          <FormStatus id="dialog-status" role="alert" />
          <div className="dialog-actions"><button type="button" id="dialog-cancel" onClick={ledgerAction('closeBuyerForm')}>বন্ধ করুন</button><button className="primary" type="submit">সেভ করুন</button></div>
        </form>
      </dialog>
      <dialog id="update-dialog" onCancel={ledgerAction('cancelUpdate')} aria-labelledby="update-title">
        <form id="update-form" onInput={ledgerAction('previewUpdate')} onSubmit={ledgerAction('saveUpdate')}>
          <h2 id="update-title"></h2>
          <p className="field-note" id="update-description"></p>
          <div id="update-sale-fields">
            <div className="field-pair">
              <label>দর (৳/কেজি)<input name="rate" inputMode="decimal" autoComplete="off" /></label>
              <label>ওজন (কেজি)<input name="weight" inputMode="decimal" autoComplete="off" /></label>
            </div>
            <div className="entry-total"><span>সংশোধিত মোট</span><FormAmount id="update-preview" /></div>
          </div>
          <label id="update-payment-field" hidden><span id="update-amount-label">জমার পরিমাণ (৳)</span><input name="amount" inputMode="decimal" /></label>
          <div id="update-buyer-fields" hidden>
            <label>পাইকারের নাম<input name="name" maxLength="100" autoComplete="off" /></label>
            <label>বাজার বা ঠিকানা<input name="market" list="market-names" maxLength="100" autoComplete="off" /></label>
          </div>
          <label id="update-phone-field">মোবাইল নম্বর<input name="phone" type="tel" autoComplete="tel" maxLength="25" placeholder="০১XXXXXXXXX" /></label>
          <FormStatus id="update-status" role="alert" />
          <div className="dialog-actions"><button type="button" id="update-cancel" onClick={ledgerAction('closeUpdate')}>বন্ধ করুন</button><button className="primary" type="submit">সেভ করুন</button></div>
        </form>
      </dialog>
      <dialog id="payment-surplus-dialog" aria-labelledby="payment-surplus-title" aria-describedby="payment-surplus-description">
        <h2 id="payment-surplus-title">বাকির চেয়ে বেশি জমা</h2>
        <p id="payment-surplus-description" className="field-note"></p>
        <form method="dialog" className="dialog-actions">
          <button type="submit" value="no" autoFocus>No</button>
          <button type="submit" value="yes" className="primary">Yes</button>
        </form>
      </dialog>
      <dialog id="delete-dialog" onCancel={ledgerAction('cancelDelete')} aria-labelledby="delete-title" aria-describedby="delete-description">
        <h2 id="delete-title"></h2>
        <p id="delete-description" className="field-note"></p>
        <FormStatus id="delete-status" role="alert" />
        <div className="dialog-actions">
          <button type="button" id="delete-cancel" onClick={ledgerAction('closeDelete')} autoFocus>No</button>
          <button type="button" className="primary danger-fill" id="delete-submit" onClick={ledgerAction('confirmDelete')}>Yes</button>
        </div>
      </dialog>
      <div id="success-toast" className="toast" role="status" hidden>
        <span className="toast-icon" data-icon="check" aria-hidden="true"></span>
        <span className="toast-copy"><strong id="toast-text"></strong><span id="toast-detail" hidden></span></span>
      </div>
    </>
  );
}
