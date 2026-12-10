import LedgerSidebar from './ledger-sidebar';
import DailyLedger from './daily-ledger';
import DuesLedger from './dues-ledger';
import BuyerHistory from './buyer-history';
import DebtLedger from './debt-ledger';
import AccountPanel from './account-panel';
import LedgerDialogs from './ledger-dialogs';

export default function LedgerPage() {
  return (
    <>
      <LedgerSidebar />
      <main id="ledger-main" hidden>
        <header className="page-head" id="ledger-page-head">
          <div>
            <h1 id="page-title">দিনের হিসাব</h1>
            <p id="page-subtitle">মাছ বিক্রি, জমা ও পাওনা এক জায়গায়</p>
          </div>
        </header>
        <div className="global-error" id="global-error" role="alert" hidden />
        <DailyLedger />
        <DuesLedger />
        <BuyerHistory />
        <DebtLedger />
      </main>
      <AccountPanel />
      <LedgerDialogs />

    </>
  );
}
