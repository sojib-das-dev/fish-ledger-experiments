'use client';

import { ledgerAction } from './ledger-form-actions';

export default function BuyerHistory() {
  return (
    <section className="panel history" id="history" hidden>
      <header className="panel-head">
        <div><h2>পাইকার খুঁজুন</h2><p>তারিখ ধরে মাছ বিক্রি ও জমার বিস্তারিত</p></div>
        <label className="search-box"><span data-icon="search" aria-hidden="true"></span><input id="history-search" onInput={ledgerAction('searchHistory')} type="search" aria-label="পুরোনো হিসাব খুঁজুন" placeholder="পাইকার বা বাজার খুঁজুন" /></label>
      </header>
      <div className="history-body">
        <div id="history-buyers" className="history-buyers"></div>
        <div className="history-detail">
          <header className="history-toolbar" id="history-toolbar" hidden>
            <button type="button" className="action-button" id="change-history-buyer"><span data-icon="back"></span>বাকি তালিকায় ফিরুন</button>
            <div className="history-profile">
              <h2 id="history-buyer-name"></h2>
              <button type="button" className="action-button" data-allow="buyers corrections" id="edit-buyer" onClick={ledgerAction('editBuyer')} title="নাম ও ঠিকানা সংশোধন" aria-label="নাম ও ঠিকানা সংশোধন"><span data-icon="pencil"></span></button>
            </div>
            <div className="history-filter">
              <div className="profile-actions">
                <button type="button" className="action-button" data-allow="buyers corrections" id="add-phone" onClick={ledgerAction('addPhone')} hidden><span data-icon="phone"></span>মোবাইল নম্বর যোগ করুন</button>
                <a className="action-button" id="history-phone" hidden></a>
                <button type="button" className="action-button" data-allow="buyers corrections" id="edit-opening" onClick={ledgerAction('editOpening')}><span data-icon="wallet"></span>শুরুর বকেয়া</button>
              </div>
              <label htmlFor="history-day">তারিখ দিয়ে খুঁজুন <input type="date" id="history-day" onChange={ledgerAction('historyDay')} /></label>
              <button type="button" className="text-button" id="clear-history-day" hidden>সাম্প্রতিক হিসাব</button>
            </div>
          </header>
          <div id="history-detail" aria-live="polite"></div>
          <button type="button" className="action-button danger-outline" data-allow="buyers corrections" id="delete-buyer" onClick={ledgerAction('deleteBuyer')} title="পাইকার মুছুন" aria-label="পাইকার মুছুন" hidden><span data-icon="trash"></span></button>
        </div>
      </div>
    </section>
  );
}
