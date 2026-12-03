export const repository = 'eulucastiagolt/streamer-space';
const releaseEndpoint = `https://api.github.com/repos/${repository}/releases`;
const stableTag = /^v(\d+\.\d+\.\d+)$/;

type Release = {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  assets: { name: string; browser_download_url: string; state: string }[];
};

export function versionFromTag(tag: string) {
  return stableTag.exec(tag)?.[1];
}

let latestRequest: Promise<Release | null> | undefined;

export function getLatestRelease() {
  latestRequest ??= fetch(`${releaseEndpoint}/latest`, {
    cache: 'no-cache',
    signal: AbortSignal.timeout(10000),
  }).then(async response => {
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('Falha ao consultar a release.');
    return await response.json() as Release;
  }).finally(() => {
    latestRequest = undefined;
  });

  return latestRequest;
}

export async function getReleaseTags() {
  const tags = new Set<string>();
  const signal = AbortSignal.timeout(10000);
  const perPage = 100;

  for (let page = 1; ; page += 1) {
    const response = await fetch(`${releaseEndpoint}?per_page=${perPage}&page=${page}`, {
      cache: 'no-cache',
      signal,
    });

    if (!response.ok) throw new Error('Falha ao consultar as versões.');
    const releases: Release[] = await response.json();
    if (!Array.isArray(releases)) throw new Error('Lista de versões inválida.');

    for (const { tag_name, draft, prerelease } of releases) {
      if (!draft && !prerelease && versionFromTag(tag_name)) tags.add(tag_name);
    }

    if (releases.length < perPage) break;
  }

  return Array.from(tags).sort((left, right) => right.localeCompare(left, 'en', { numeric: true }));
}
