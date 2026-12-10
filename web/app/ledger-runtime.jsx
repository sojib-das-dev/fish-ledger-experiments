'use client';

import { useEffect, useRef } from 'react';
import { setFormState } from './ledger-form-actions';

export default function LedgerRuntime({ initializeAccount, openAccount }) {
  const callbacks = useRef({ initializeAccount, openAccount });

  useEffect(() => { callbacks.current = { initializeAccount, openAccount }; }, [initializeAccount, openAccount]);

  useEffect(() => {
    if (document.getElementById('ledger-runtime')) return;

    const script = document.createElement('script');
    script.id = 'ledger-runtime';
    script.type = 'module';
    script.src = new URL('./app.js', window.location.href).href;
    script.ledger = {
      setFormState,
      initializeAccount: (api) => callbacks.current.initializeAccount(api),
      actions: { openAccount: () => callbacks.current.openAccount() },
    };
    script.addEventListener('error', () => {
      const error = document.getElementById('global-error');
      error.textContent = 'হিসাবের অ্যাপ লোড হয়নি। পেইজটি আবার খুলুন।';
      error.hidden = false;
      document.getElementById('ledger-main').hidden = false;
    });
    document.body.append(script);
  }, []);

  return null;
}
