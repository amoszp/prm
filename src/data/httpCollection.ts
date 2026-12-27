// HTTP implementation of the storage contract (phase 2: talks to the backend
// API — see backend/src/router.ts for the matching generic REST routes).
// Swapped in through the same seam as idbCollection; see DataStore.tsx's
// defaultCollections(), gated by VITE_STORAGE_MODE.

import { STORE_NAMES, type Collection, type Entity, type StoreName } from './collection';
import { t } from '@/i18n';
import { ApiError, failureText, signalSignedOut } from '@/lib/server';

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '/api';

/** fetch that fails with the reason in words, whether or not the server answered. */
async function send(path: string, init?: RequestInit, allow404 = false): Promise<Response> {
  const saving = (init?.method ?? 'GET') !== 'GET';
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { ...init, credentials: 'same-origin', cache: 'no-store' });
  } catch {
    throw new ApiError(0, failureText(0, saving));
  }
  if (res.status === 401) signalSignedOut();
  if (!res.ok && !(allow404 && res.status === 404)) throw new ApiError(res.status, failureText(res.status, saving));
  return res;
}

async function request<R>(path: string, init?: RequestInit): Promise<R> {
  const res = await send(path, { ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } });
  if (res.status === 204) return undefined as R;
  return (await res.json()) as R;
}

export function httpCollection<T extends Entity>(store: StoreName): Collection<T> {
  if (!STORE_NAMES.includes(store)) {
    throw new Error(t('Unknown store "{store}".', { store }));
  }
  return {
    list: () => request<T[]>(`/${store}`),
    get: async (id) => {
      const res = await send(`/${store}/${encodeURIComponent(id)}`, undefined, true);
      if (res.status === 404) return undefined;
      return (await res.json()) as T;
    },
    put: (item) => request<T>(`/${store}/${encodeURIComponent(item.id)}`, { method: 'PUT', body: JSON.stringify(item) }),
    putMany: async (items) => {
      if (items.length === 0) return;
      await request<void>(`/${store}/bulk`, { method: 'POST', body: JSON.stringify(items) });
    },
    remove: async (id) => {
      await request<void>(`/${store}/${encodeURIComponent(id)}`, { method: 'DELETE' });
    },
    clear: async () => {
      await request<void>(`/${store}`, { method: 'DELETE' });
    },
  };
}
