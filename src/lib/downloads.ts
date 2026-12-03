import { getLatestRelease, repository, versionFromTag } from './releases';

export const packages = {
  windows: { label: 'Instalador', extension: '.exe', suffix: '_x64-setup.exe' },
  portable: { label: 'Versão portátil', extension: '.zip', suffix: '_x64-portable.zip' },
  appimage: { label: 'AppImage', extension: '.AppImage', suffix: '_amd64.AppImage' },
  deb: { label: 'Debian / Ubuntu', extension: '.deb', suffix: '_amd64.deb' },
  rpm: { label: 'Fedora / openSUSE', extension: '.rpm', suffix: '-1.x86_64.rpm' },
  macosDmg: { label: 'Apple Silicon · Imagem de disco', extension: '.dmg', suffix: '_arm64-macos.dmg' },
  macos: { label: 'Apple Silicon · Aplicativo', extension: '.zip', suffix: '_arm64-macos.zip' },
  macosIntelDmg: { label: 'Intel · Imagem de disco', extension: '.dmg', suffix: '_x64-macos.dmg' },
  macosIntel: { label: 'Intel · Aplicativo', extension: '.zip', suffix: '_x64-macos.zip' },
} as const;

export type Package = keyof typeof packages;

const downloadBase = `https://github.com/${repository}/releases/download/`;

export async function getLatestDownloads() {
  const release = await getLatestRelease();
  if (!release) return null;

  const version = versionFromTag(release.tag_name);
  if (!version || !Array.isArray(release.assets)) throw new Error('Release inválida.');

  const urls: Partial<Record<Package, string>> = {};

  for (const key of Object.keys(packages) as Package[]) {
    const separator = key === 'rpm' ? '-' : '_';
    const ending = `${separator}${version}${packages[key].suffix}`;
    const names = [`Streamer-Space${ending}`];
    if (key === 'macos') names.push(`Streamer Space${ending}`, `Streamer.Space${ending}`);

    const asset = release.assets.find(({ name, state, browser_download_url }) =>
      names.includes(name) && state === 'uploaded' &&
      browser_download_url === `${downloadBase}${release.tag_name}/${encodeURIComponent(name)}`,
    );
    if (asset) urls[key] = asset.browser_download_url;
  }

  return { version, urls };
}

type ClientHints = {
  platform: string;
  mobile: boolean;
  getHighEntropyValues?: (hints: string[]) => Promise<{ architecture?: string; bitness?: string }>;
};

export async function recommendedPackage(browser: Navigator, urls: Partial<Record<Package, string>>): Promise<Package | undefined> {
  const hints = (browser as Navigator & { userAgentData?: ClientHints }).userAgentData;
  const agent = browser.userAgent;

  if (hints?.mobile || /Android|iPhone|iPad|iPod|CrOS|Mobile/i.test(agent)) return;

  const platform = hints?.platform || browser.platform;
  const mac = /Mac/i.test(platform) || /Macintosh/i.test(agent);
  const windows = /Windows|Win32|Win64/i.test(platform) || /Windows NT/i.test(agent);
  const linux = /Linux/i.test(platform) || /Linux/i.test(agent);
  if (!mac && !windows && !linux) return;

  const hardware = await hints?.getHighEntropyValues?.(['architecture', 'bitness']).catch(() => undefined);
  if (mac) {
    if (hardware?.bitness && hardware.bitness !== '64') return;
    const silicon = hardware?.architecture
      ? hardware.architecture === 'arm' || hardware.architecture === 'arm64'
      : /aarch64|arm64/i.test(`${platform} ${agent}`);
    if (silicon) return urls.macosDmg ? 'macosDmg' : 'macos';
    if (hardware?.architecture === 'x86') return urls.macosIntelDmg ? 'macosIntelDmg' : 'macosIntel';
    return;
  }

  if (hardware?.architecture && hardware.architecture !== 'x86') return;
  if (hardware?.bitness && hardware.bitness !== '64') return;
  if (/aarch64|armv\d|arm64|i[3-6]86|WOW64/i.test(`${platform} ${agent}`)) return;

  return windows ? 'windows' : 'appimage';
}
