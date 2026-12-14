// Only short, displayable user codes may travel through the login transaction.
export function desktopUserCode(value: unknown) {
  if (typeof value !== 'string') return '';
  const code = value.trim().toUpperCase();
  return /^(?:[A-Z0-9]{4}-[A-Z0-9]{4}|[A-Z0-9]{5}-?[A-Z0-9]{5})$/.test(code) ? code : '';
}

export const userCodePattern = '[a-fA-F0-9]{5}-?[a-fA-F0-9]{5}';

export function validUserCode(code: string) {
  return new RegExp('^' + userCodePattern + '$').test(code);
}
