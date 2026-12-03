export const packages = {
  windows: { label: 'Instalador', extension: '.exe', suffix: '_x64-setup.exe' },
  portable: { label: 'Versão portátil', extension: '.zip', suffix: '_x64-portable.zip' },
  appimage: { label: 'AppImage', extension: '.AppImage', suffix: '_amd64.AppImage' },
  deb: { label: 'Debian / Ubuntu', extension: '.deb', suffix: '_amd64.deb' },
  rpm: { label: 'Fedora / openSUSE', extension: '.rpm', suffix: '-1.x86_64.rpm' },
} as const;

export type Package = keyof typeof packages;

const repository = 'eulucastiagolt/streamer-space';
const releaseEndpoint = `https://api.github.com/repos/${repository}/releases/latest`;
const downloadBase = `https://github.com/${repository}/releases/download/`;

type Release = {
  tag_name: string;
  assets: { name: string; browser_download_url: string; state: string }[];
};

export async function getLatestDownloads() {
  const response = await fetch(releaseEndpoint, {
    cache: 'no-cache',
    signal: AbortSignal.timeout(10000),
  });

  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Falha ao consultar a release.');

  const release: Release = await response.json();
  const version = release.tag_name.match(/^v(\d+\.\d+\.\d+)$/)?.[1];
  if (!version || !Array.isArray(release.assets)) throw new Error('Release inválida.');

  const urls: Partial<Record<Package, string>> = {};

  for (const key of Object.keys(packages) as Package[]) {
    const separator = key === 'rpm' ? '-' : '_';
    const name = `Streamer-Space${separator}${version}${packages[key].suffix}`;
    const url = `${downloadBase}${release.tag_name}/${name}`;
    const asset = release.assets.find(asset => asset.name === name && asset.state === 'uploaded');

    if (asset?.browser_download_url === url) urls[key] = url;
  }

  return { version, urls };
}

type ClientHints = {
  platform: string;
  mobile: boolean;
  getHighEntropyValues?: (hints: string[]) => Promise<{ architecture?: string; bitness?: string }>;
};

export async function recommendedPackage(browser: Navigator): Promise<Package | undefined> {
  const hints = (browser as Navigator & { userAgentData?: ClientHints }).userAgentData;
  const agent = browser.userAgent;

  if (hints?.mobile || /Android|iPhone|iPad|iPod|CrOS|Mobile/i.test(agent)) return;

  const platform = hints?.platform || browser.platform;
  const windows = /Windows|Win32|Win64/i.test(platform) || /Windows NT/i.test(agent);
  const linux = /Linux/i.test(platform) || /Linux/i.test(agent);
  if (!windows && !linux) return;

  const hardware = await hints?.getHighEntropyValues?.(['architecture', 'bitness']).catch(() => undefined);
  if (hardware?.architecture && hardware.architecture !== 'x86') return;
  if (hardware?.bitness && hardware.bitness !== '64') return;
  if (/aarch64|armv\d|arm64|i[3-6]86|WOW64/i.test(`${platform} ${agent}`)) return;

  return windows ? 'windows' : 'appimage';
}
