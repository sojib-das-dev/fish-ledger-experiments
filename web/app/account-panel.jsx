'use client';

import { useEffect, useState } from 'react';
import { AuthForms, GoogleLink, date } from './account-forms';
import OwnerDashboard from './owner-dashboard';
import SuperDashboard from './super-dashboard';
import LedgerRuntime from './ledger-runtime';

const byId = (id) => document.getElementById(id);

function showAccountScreen(visible) {
  document.body.classList.toggle('account-screen', visible);
  byId('ledger-sidebar').hidden = byId('ledger-main').hidden = visible;
}

export default function AccountPanel() {
  const [api, setApi] = useState(null);
  const [session, setSession] = useState(null);
  const [visible, setVisible] = useState(false);
  const [status, setStatus] = useState({ message: '', error: false });
  const [data, setData] = useState(null);

  const user = session?.user;
  const available = Boolean(session?.available);
  const superAdmin = user?.role === 'super';
  const workspace = session?.workspace;
  const userId = user?.id;
  const role = user?.role === 'owner' ? 'Admin' : user?.role === 'assistant' ? 'Moderator' : '';

  function report(message = '', error = false) {
    setStatus({ message, error });
  }

  async function run(command, { message = '', clear = true } = {}) {
    if (clear) report();
    try {
      await command();
      if (message) report(message);
    } catch (error) { report(error.message, true); }
  }

  async function initializeAccount(request) {
    setApi(() => request);
    let current;
    try { current = await request('auth/session'); }
    catch (error) { report(error.message, true); }

    const url = new URL(window.location.href);
    const googleResult = url.searchParams.get('google');
    if (googleResult) {
      url.searchParams.delete('google');
      window.history.replaceState(window.history.state, '', url);
    }

    setSession(current ?? null);
    const activeUser = current?.user;
    const canOpenLedger = current?.available && activeUser && activeUser.role !== 'super';
    const showAccount = !canOpenLedger || googleResult === 'linked' || googleResult === 'failed';
    setVisible(showAccount);
    if (showAccount) showAccountScreen(true);
    if (googleResult === 'linked') report('Google অ্যাকাউন্ট যুক্ত হয়েছে।');
    if (googleResult === 'failed') report('Google দিয়ে এগোনো যায়নি। মোবাইল নম্বর ও পাসওয়ার্ড দিয়ে লগইন করে Google অ্যাকাউন্ট যুক্ত করুন।', true);
    if (!canOpenLedger) return null;
    byId('open-account').hidden = false;
    byId('business-name').textContent = current.workspace.business;
    byId('proprietor-name').textContent = 'প্রোপাইটর - ' + current.workspace.proprietor;
    document.title = current.workspace.business;
    return activeUser;
  }

  async function refresh() {
    if (superAdmin) {
      const [workspaces, plans] = await Promise.all([api('super/workspaces'), api('super/plans')]);
      setData((previous) => ({ workspaces, plans, revision: (previous?.revision ?? 0) + 1 }));
    } else if (available && user?.role === 'owner') {
      const [assistants, audit] = await Promise.all([api('owner/assistants'), api('owner/audit')]);
      setData((previous) => ({ assistants, audit, moreAudit: audit.length === 50, revision: (previous?.revision ?? 0) + 1 }));
    }
  }

  useEffect(() => {
    if (visible && api && userId) run(refresh, { clear: false });
    // Load the relevant dashboard when it is opened. Mutations explicitly refresh it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, api, userId]);

  useEffect(() => {
    if (superAdmin) document.title = 'সুপার অ্যাডমিন · আড়ৎ হিসাব';
    if (!available || !workspace) return;
    const plan = byId('workspace-plan');
    plan.textContent = workspace.plan + ' · ' + date(workspace.expires) + ' পর্যন্ত';
    plan.hidden = false;
  }, [available, workspace, superAdmin]);

  useEffect(() => {
    if (!api || !userId || superAdmin) return;
    let checking = false;
    let active = true;
    async function syncWorkspace() {
      if (checking || document.hidden) return;
      checking = true;
      try {
        const current = await api('auth/session');
        if (!active) return;
        if (current.user?.id !== userId || Boolean(current.available) !== available) {
          window.location.reload();
          return;
        }
        setSession((previous) => current.workspace ? { ...previous, workspace: current.workspace } : previous);
      } catch {
        // Retry non-persistent connectivity failures on the next session check.
      } finally { checking = false; }
    }
    const interval = window.setInterval(syncWorkspace, 15000);
    function onPageShow(event) { if (event.persisted) syncWorkspace(); }
    window.addEventListener('focus', syncWorkspace);
    window.addEventListener('online', syncWorkspace);
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', syncWorkspace);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener('focus', syncWorkspace);
      window.removeEventListener('online', syncWorkspace);
      window.removeEventListener('pageshow', onPageShow);
      document.removeEventListener('visibilitychange', syncWorkspace);
    };
  }, [api, userId, superAdmin, available]);

  function setScreen(show) {
    showAccountScreen(show);
    setVisible(show);
    report();
  }

  function appendAudit(rows) {
    setData((previous) => ({ ...previous, audit: [...previous.audit, ...rows], moreAudit: rows.length === 50 }));
  }

  return <>
    <main id="account-main" className={superAdmin ? 'super-admin' : undefined} hidden={!visible}>
      <header className="page-head">
        <div>
          <h1 id="account-title">{superAdmin ? 'সুপার অ্যাডমিন' : workspace?.business ?? 'আড়ৎ হিসাব'}</h1>
          <p id="account-subtitle">{user ? [user.name, role].filter(Boolean).join(' · ') : 'নিজের আড়তের খাতা খুলুন'}</p>
        </div>
        <div className="account-actions" id="account-navigation" hidden={!user}>
          <button className="action-button" id="back-to-ledger" type="button" hidden={!available || superAdmin}
            onClick={() => setScreen(false)}>খাতায় ফিরুন</button>
          <button className="action-button" id="logout" type="button"
            onClick={() => run(async () => { await api('auth/logout', {}); window.location.reload(); })}>লগআউট</button>
        </div>
      </header>
      <p id="account-status" className={'form-status' + (status.error ? ' error' : '')} role="status" hidden={!status.message}>{status.message}</p>
      <div id="account-content">
        {api && user && session?.googleEnabled && <GoogleLink {...{ api, run, user }} />}
        {api && (!user ? <AuthForms {...{ api, run }} googleEnabled={session?.googleEnabled} /> : superAdmin ?
          <SuperDashboard {...{ api, run, data, refresh }} /> : workspace &&
          <OwnerDashboard {...{ api, run, session, data, refresh, appendAudit }} />)}
      </div>
    </main>
    <LedgerRuntime initializeAccount={initializeAccount} openAccount={() => setScreen(true)} />
  </>;
}
