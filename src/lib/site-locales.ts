const base = import.meta.env.BASE_URL.replace(/\/$/, '');

export const languages = [
  { code: 'pt-BR', label: 'Português (Brasil)', short: 'PT', flag: 'br', prefix: '' },
  { code: 'en', label: 'English', short: 'EN', flag: 'us', prefix: null },
  { code: 'es', label: 'Español', short: 'ES', flag: 'es', prefix: null },
] as const;

// A null prefix keeps untranslated routes out of the navigation.
export const activeLanguage = languages[0];
export const routes = {
  download: base + '/download/',
  faq: base + '/faq/',
  feedback: base + '/feedback/',
};

export function languageUrl(prefix: string | null, pathname: string) {
  if (prefix === null) return null;
  return base + prefix + pathname.slice(base.length);
}
