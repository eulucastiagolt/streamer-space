import { getStore } from '@netlify/blobs';
import { z } from 'astro/zod';
import { macosPackages, matchesPackage, packages, type Package } from './downloads';

export const repository = 'eulucastiagolt/streamer-space';
const releaseEndpoint = `https://api.github.com/repos/${repository}/releases`;
const downloadBase = `https://github.com/${repository}/releases/download/`;
const releaseTag = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-beta\.([1-9]\d*))?$/;

export type Channel = 'stable' | 'beta';

const releaseSchema = z.object({
  tag_name: z.string(),
  draft: z.boolean(),
  prerelease: z.boolean(),
  assets: z.array(z.object({ name: z.string(), browser_download_url: z.string(), state: z.string() })),
});
const releasesSchema = z.array(releaseSchema);
const snapshotSchema = z.object({ checkedAt: z.number(), releases: releasesSchema });
type Release = z.infer<typeof releaseSchema>;
type Snapshot = z.infer<typeof snapshotSchema>;

export function versionFromTag(tag: string) {
  return releaseTag.test(tag) ? tag.slice(1) : undefined;
}

function releaseChannel(release: Release): Channel | undefined {
  if (release.draft || !releaseTag.test(release.tag_name)) return;
  return release.prerelease ? 'beta' : 'stable';
}

function compareReleases(left: Release, right: Release) {
  const a = releaseTag.exec(left.tag_name)!;
  const b = releaseTag.exec(right.tag_name)!;
  return Number(b[1]) - Number(a[1]) ||
    Number(b[2]) - Number(a[2]) ||
    Number(b[3]) - Number(a[3]) ||
    Number(!b[4]) - Number(!a[4]) ||
    Number(b[4] ?? 0) - Number(a[4] ?? 0);
}

export function getReleaseAsset(release: Release, matchesName: (name: string) => boolean) {
  return release.assets.find(({ name, state, browser_download_url }) =>
    matchesName(name) && state === 'uploaded' &&
    browser_download_url === `${downloadBase}${release.tag_name}/${encodeURIComponent(name)}`,
  )?.browser_download_url;
}

const refreshInterval = 5 * 60_000;
const retryInterval = 60_000;
const snapshotKey = 'github-releases-v2';
let snapshot: Snapshot | undefined;
let nextRetry = 0;
let releasesRequest: Promise<Release[]> | undefined;

async function useSnapshotStore<T>(operation: (store: ReturnType<typeof getStore>) => Promise<T>) {
  try {
    const signal = AbortSignal.timeout(2000);
    const store = getStore({
      name: 'release-cache',
      consistency: 'strong',
      fetch: (input, options) => fetch(input, { ...options, signal }),
    });
    const timeout = new Promise<undefined>(resolve => {
      signal.addEventListener('abort', () => resolve(undefined), { once: true });
    });
    return await Promise.race([operation(store), timeout]);
  } catch {
    return undefined;
  }
}

async function getReleases() {
  const now = Date.now();
  if (snapshot && (now - snapshot.checkedAt < refreshInterval || now < nextRetry)) return snapshot.releases;
  if (now < nextRetry) throw new Error('A consulta de versões está temporariamente indisponível.');

  releasesRequest ??= refreshReleases().finally(() => {
    releasesRequest = undefined;
  });
  return releasesRequest;
}

async function refreshReleases() {
  const stored = await useSnapshotStore(store => store.getWithMetadata(snapshotKey, { type: 'json' }));
  const saved = snapshotSchema.safeParse(stored?.data).data;
  if (saved && (!snapshot || saved.checkedAt > snapshot.checkedAt)) snapshot = saved;
  if (snapshot && Date.now() - snapshot.checkedAt < refreshInterval) return snapshot.releases;

  try {
    const releases = await fetchReleases();
    const refreshed = { checkedAt: Date.now(), releases };
    snapshot = refreshed;
    const conditions = stored?.etag ? { onlyIfMatch: stored.etag } : { onlyIfNew: true };
    await useSnapshotStore(store => store.setJSON(snapshotKey, refreshed, conditions));
    return releases;
  } catch (error) {
    nextRetry = Date.now() + retryInterval;
    if (snapshot) return snapshot.releases;
    throw error;
  }
}

async function fetchReleases() {
  const releases: Release[] = [];
  const signal = AbortSignal.timeout(10000);
  const perPage = 100;

  for (let page = 1; ; page += 1) {
    const response = await fetch(`${releaseEndpoint}?per_page=${perPage}&page=${page}`, {
      cache: 'no-cache',
      signal,
    });

    if (!response.ok) throw new Error('Falha ao consultar as versões.');
    const batch = releasesSchema.parse(await response.json());

    releases.push(...batch.filter(release => releaseChannel(release)));
    if (batch.length < perPage) break;
  }

  return releases.sort(compareReleases);
}

export async function getLatestRelease(channel: Channel) {
  return (await getReleases()).find(release => releaseChannel(release) === channel);
}

function releaseDownloads(release: Release | undefined, formats: readonly Package[] = Object.keys(packages) as Package[]) {
  if (!release) return null;

  const version = versionFromTag(release.tag_name)!;
  const urls: Partial<Record<Package, string>> = {};
  for (const key of formats) {
    const url = getReleaseAsset(release, matchesPackage(key, version));
    if (url) urls[key] = url;
  }
  return { version, urls };
}

function latestMacosDownloads(releases: Release[]) {
  for (const release of releases) {
    const downloads = releaseDownloads(release, macosPackages);
    if (downloads && Object.keys(downloads.urls).length > 0) {
      return { ...downloads, channel: releaseChannel(release)! };
    }
  }
  return null;
}

export async function getReleaseCatalog() {
  const releases = await getReleases();
  return {
    tags: releases.map(release => release.tag_name),
    downloads: {
      stable: releaseDownloads(releases.find(release => releaseChannel(release) === 'stable')),
      beta: releaseDownloads(releases.find(release => releaseChannel(release) === 'beta')),
    },
    macosFallback: latestMacosDownloads(releases),
  };
}
