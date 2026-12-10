'use client';

import { useSyncExternalStore } from 'react';

const defaults = {
  saleControls: { disabled: true, saving: false },
  'preview-total': '৳০',
  'update-preview': '৳০',
};
let values = defaults;
const listeners = new Set();

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setFormState(key, value) {
  values = { ...values, [key]: value };
  for (const listener of listeners) listener();
}

export function useFormState(key) {
  return useSyncExternalStore(subscribe, () => values[key], () => defaults[key]);
}

export function ledgerAction(name) {
  return (event) => {
    const action = document.getElementById('ledger-runtime')?.ledger?.actions[name];
    if (!action && event.type === 'submit') event.preventDefault();
    return action?.(event);
  };
}

export function FormStatus({ id, role = 'status' }) {
  const status = useFormState(id);
  return <p id={id} className={'form-status' + (status?.error ? ' error' : '')}
    role={role} hidden={!status?.message}>{status?.message}</p>;
}

export function FormAmount({ id }) {
  return <strong id={id}>{useFormState(id)}</strong>;
}
