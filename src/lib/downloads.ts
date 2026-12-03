import { getLatestRelease, repository, versionFromTag } from './releases';

export const packages = {
  windows: { label: 'Instalador', extension: '.exe', suffix: '_x64-setup.exe' },
  portable: { label: 'Versão portátil', extension: '.zip', suffix: '_x64-portable.zip' },
  appimage: { label: 'AppImage', extension: '.AppImage', suffix: '_amd64.AppImage' },
  deb: { label: 'Debian / Ubuntu', extension: '.deb', suffix: '_amd64.deb' },
  rpm: { label: 'Fedora / openSUSE', extension: '.rpm', suffix: '-1.x86_64.rpm' },
  macosDmg: { label: 'Apple Silicon · Imagem de disco', extension: '.dmg', architecture: 'arm64|aarch64' },
  macos: { label: 'Apple Silicon · Aplicativo', extension: '.zip', architecture: 'arm64|aarch64' },
  macosIntelDmg: { label: 'Intel · Imagem de disco', extension: '.dmg', architecture: 'x64|x86[_-]64|amd64' },
  macosIntel: { label: 'Intel · Aplicativo', extension: '.zip', architecture: 'x64|x86[_-]64|amd64' },
  macosUniversalDmg: { label: 'Universal · Imagem de disco', extension: '.dmg', architecture: 'universal2?' },
  macosUniversal: { label: 'Universal · Aplicativo', extension: '.zip', architecture: 'universal2?' },
} as const;

export type Package = keyof typeof packages;

const downloadBase = `https://github.com/${repository}/releases/download/`;

function matchesPackage(key: Package, version: string) {
  const format = packages[key];
  if ('suffix' in format) {
    const separator = key === 'rpm' ? '-' : '_';
    const expectedName = `Streamer-Space${separator}${version}${format.suffix}`;
    return (name: string) => name === expectedName;
  }

  const prefix = `^Streamer[- .]Space[-_]${version.replaceAll('.', '\\.')}`;
  const architecture = `[-_](?:${format.architecture})`;
  const platform = '[-_](?:macos|mac|darwin)';
  const variants = [`${architecture}${platform}`, `${platform}${architecture}`];
  if (format.extension === '.dmg') variants.push(architecture);

  const pattern = new RegExp(`${prefix}(?:${variants.join('|')})\\${format.extension}$`, 'i');
  return (name: string) => pattern.test(name);
}

export async function getLatestDownloads() {
  const release = await getLatestRelease();
  if (!release) return null;

  const version = versionFromTag(release.tag_name);
  if (!version || !Array.isArray(release.assets)) throw new Error('Release inválida.');

  const urls: Partial<Record<Package, string>> = {};

  for (const key of Object.keys(packages) as Package[]) {
    const matchesName = matchesPackage(key, version);
    const asset = release.assets.find(({ name, state, browser_download_url }) =>
      matchesName(name) && state === 'uploaded' &&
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

export async function recommendedDownload(browser: Navigator, urls: Partial<Record<Package, string>>): Promise<{ platform: string; format?: Package } | undefined> {
  const hints = (browser as Navigator & { userAgentData?: ClientHints }).userAgentData;
  const agent = browser.userAgent;

  if (hints?.mobile || /Android|iPhone|iPad|iPod|CrOS|Mobile/i.test(agent)) return;

  const platform = hints?.platform || browser.platform;
  const mac = /Mac/i.test(platform) || /Macintosh/i.test(agent);
  const windows = /Windows|Win32|Win64/i.test(platform) || /Windows NT/i.test(agent);
  const linux = /Linux/i.test(platform) || /Linux/i.test(agent);
  if (!mac && !windows && !linux) return;
  if (mac && browser.maxTouchPoints > 1) return;

  const hardware = await hints?.getHighEntropyValues?.(['architecture', 'bitness']).catch(() => undefined);
  if (mac) {
    const candidates: Package[] = [];
    const architecture = hardware?.architecture || `${platform} ${agent}`;
    if (!hardware?.bitness || hardware.bitness === '64') {
      if (/\b(?:arm|arm64|aarch64)\b/i.test(architecture)) candidates.push('macosDmg', 'macos');
      if (/\b(?:x86|x64|x86[_-]64|amd64)\b/i.test(architecture)) candidates.push('macosIntelDmg', 'macosIntel');
      candidates.push('macosUniversalDmg', 'macosUniversal');
    }
    return { platform: 'macOS', format: candidates.find(format => urls[format]) };
  }

  if (hardware?.architecture && hardware.architecture !== 'x86') return;
  if (hardware?.bitness && hardware.bitness !== '64') return;
  if (/aarch64|armv\d|arm64|i[3-6]86|WOW64/i.test(`${platform} ${agent}`)) return;

  return windows ? { platform: 'Windows', format: 'windows' } : { platform: 'Linux', format: 'appimage' };
}
