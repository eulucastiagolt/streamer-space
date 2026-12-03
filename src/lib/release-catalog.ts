import type { getReleaseCatalog as loadCatalog } from './releases';

type ReleaseCatalog = Awaited<ReturnType<typeof loadCatalog>>;
const catalogPath = `${import.meta.env.BASE_URL.replace(/\/$/, '')}/api/releases`;
let pending: Promise<ReleaseCatalog> | undefined;

export function getReleaseCatalog() {
  pending ??= fetch(catalogPath).then(async response => {
    if (!response.ok) throw new Error('Falha ao consultar as versões.');
    return await response.json() as ReleaseCatalog;
  }).finally(() => {
    pending = undefined;
  });
  return pending;
}
