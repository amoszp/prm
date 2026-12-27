// iPhone notifications sent by the server, so they arrive with the app closed
// (server mode only). The switch says where alerts go: this device, or
// Telegram. /iphone and /telegram in the bot do the same.

import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '@/i18n';
import { apiRequest, ApiError, failureText, SERVER_MODE } from './server';

interface PushState {
  key: string;
  on: boolean;
}

const ON_KEY = 'prm:push-on';

export function pushSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/** This device gets the server's notifications: the ones made while the app is open would repeat them. */
export function pushActive(): boolean {
  try {
    return SERVER_MODE && localStorage.getItem(ON_KEY) === '1';
  } catch {
    return false;
  }
}

function remember(on: boolean): void {
  try {
    if (on) localStorage.setItem(ON_KEY, '1');
    else localStorage.removeItem(ON_KEY);
  } catch {
    // storage blocked — worst case an alert shows twice
  }
}

export function keyBytes(text: string): Uint8Array<ArrayBuffer> {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, '='));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function subscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  return (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) ?? null;
}

export async function pushState(): Promise<PushState> {
  const state = await apiRequest<PushState>('POST', '/push/state', { endpoint: (await subscription())?.endpoint });
  remember(state.on);
  return state;
}

/** Signing out: this device must not keep getting the account's alerts. */
export async function forgetPush(): Promise<void> {
  remember(false);
  const sub = await subscription();
  if (sub) await apiRequest('POST', '/push/forget', { endpoint: sub.endpoint });
}

export type PushResult = 'on' | 'off' | 'blocked' | 'failed';

export function usePush() {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const why = useRef('');

  const refresh = useCallback(() => pushState().then(setState, () => setState(null)), []);
  useEffect(() => {
    if (SERVER_MODE) void refresh();
  }, [refresh]);

  const set = async (on: boolean): Promise<PushResult> => {
    why.current = '';
    if (!state) return 'failed';
    // First of all: iOS only asks for permission straight after a tap.
    if (on && (await Notification.requestPermission()) !== 'granted') return 'blocked';
    setBusy(true);
    try {
      let next: PushState;
      if (on) {
        const { pushManager } = await navigator.serviceWorker.ready;
        await (await pushManager.getSubscription())?.unsubscribe(); // a fresh address: an old one may be dead
        const sub = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(state.key) });
        next = await apiRequest<PushState>('POST', '/push/on', { sub: sub.toJSON() });
      } else {
        next = await apiRequest<PushState>('POST', '/push/off', {});
      }
      remember(next.on);
      setState(next);
      return next.on ? 'on' : 'off';
    } catch (err) {
      why.current = err instanceof ApiError ? failureText(err.status, true) : t('Not saved: this device did not allow it.');
      await refresh();
      return 'failed';
    } finally {
      setBusy(false);
    }
  };

  return { ready: state !== null && !busy, on: state?.on ?? false, set, why };
}
