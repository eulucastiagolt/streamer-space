import { getStore, type Store } from '@netlify/blobs';

type PartState = {
  totalParts: number;
  status: 'sending' | 'confirmed' | 'retryable';
};

type Admission = { reportId: string; acceptedAt: number };

const reportInterval = 60_000;
const reportsPerInterval = 5;
const maxAttempts = 5;

export function diagnosticPartStore() {
  return getStore({
    name: 'diagnostic-parts',
    consistency: 'strong',
    fetch: (input, options) => fetch(input, { ...options, signal: AbortSignal.timeout(2000) }),
  });
}

async function readEntry<T>(store: Store, key: string) {
  const entry = await store.getWithMetadata(key, { type: 'json' });
  if (!entry) return null;
  if (!entry.etag) throw new Error('Estado do diagnóstico sem ETag');
  return { data: entry.data as T, etag: entry.etag };
}

async function admitReport(store: Store, address: string, reportId: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(address));
  const key = 'limit/' + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const entry = await readEntry<Admission[]>(store, key);
    const now = Date.now();
    const active = (entry?.data ?? []).filter(event => now - event.acceptedAt < reportInterval);
    if (active.some(event => event.reportId === reportId)) return true;
    if (active.length >= reportsPerInterval) return false;
    const result = await store.setJSON(key, [...active, { reportId, acceptedAt: now }],
      entry ? { onlyIfMatch: entry.etag } : { onlyIfNew: true });
    if (result.modified) return true;
  }
  throw new Error('Limite de diagnósticos concorrido');
}

export async function claimDiagnosticPart(store: Store, address: string, reportId: string, part: number, totalParts: number) {
  const prefix = 'report/' + reportId;
  const key = prefix + '/' + part;
  if (part > 1) {
    const first = await readEntry<PartState>(store, prefix + '/1');
    if (!first || first.data.status !== 'confirmed') return { status: 'first-required' } as const;
    if (first.data.totalParts !== totalParts) return { status: 'total-conflict' } as const;
  }

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const entry = await readEntry<PartState>(store, key);
    if (entry) {
      if (entry.data.totalParts !== totalParts) return { status: 'total-conflict' } as const;
      if (entry.data.status === 'confirmed') return { status: 'confirmed' } as const;
      if (entry.data.status === 'sending') return { status: 'pending' } as const;
    } else if (part === 1 && !await admitReport(store, address, reportId)) {
      return { status: 'rate-limited' } as const;
    }

    const sending: PartState = { totalParts, status: 'sending' };
    const result = await store.setJSON(key, sending, entry ? { onlyIfMatch: entry.etag } : { onlyIfNew: true });
    if (result.modified && result.etag) return { status: 'claimed', key, etag: result.etag } as const;
    if (result.modified) throw new Error('Reserva do diagnóstico sem ETag');
  }
  throw new Error('Parte do diagnóstico concorrida');
}

export async function finishDiagnosticPart(store: Store, key: string, etag: string, state: PartState) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const result = await store.setJSON(key, state, { onlyIfMatch: etag });
      if (result.modified) return;
      const current = await readEntry<PartState>(store, key);
      if (current?.data.status === state.status) return;
      break;
    } catch {
      continue;
    }
  }
  throw new Error('Falha ao registrar o resultado da entrega do diagnóstico');
}
