import { confirmationPath } from './login-return';

export function formSessionMessage(status: number) {
  if (status === 401 || status === 428) return 'Confirme o acesso na outra aba. Depois, volte aqui e envie novamente. Seus dados continuam preenchidos.';
  if (status === 412) return 'A conta ativa mudou. Entre novamente com a conta que abriu este formulário para continuar.';
}

export function currentConfirmationPath() {
  return confirmationPath(window.location.pathname + window.location.search, true);
}

export function formAccountHeaders(accountId: string) {
  return { 'X-Session-Form': '1', 'X-Form-Account': accountId };
}
