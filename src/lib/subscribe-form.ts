import { currentConfirmationPath, formAccountHeaders, formSessionMessage } from './form-confirmation';
import { checkoutOrigin } from './pro-plans';

for (const form of document.querySelectorAll<HTMLFormElement>('form[data-subscribe]')) {
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const status = form.querySelector<HTMLElement>('[role="status"]')!;

  const account = form.closest<HTMLElement>('[data-form-account]')?.dataset.formAccount ?? '';

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    status.textContent = 'Preparando checkout…';

    try {
      const response = await fetch(form.action, {
        method: 'POST',
        body: new FormData(form),
        headers: { Accept: 'application/json', ...formAccountHeaders(account) },
        credentials: 'same-origin',
        redirect: 'error',
      });
      const auth = formSessionMessage(response.status);
      if (auth) {
        const signIn = document.createElement('a');
        signIn.href = currentConfirmationPath();
        signIn.target = '_blank';
        signIn.rel = 'noopener';
        signIn.textContent = 'Confirmar acesso';
        status.replaceChildren(auth + ' ', signIn);
        return;
      }
      if (!response.ok) throw Error('Checkout indisponível');
      const { location: destination } = await response.json();
      if (typeof destination !== 'string' || !destination) throw Error('Endereço indisponível');
      const url = new URL(destination, location.origin);
      if (url.origin !== location.origin && url.origin !== checkoutOrigin) {
        throw Error('Endereço inválido');
      }
      const link = document.createElement('a');
      link.href = url.href;
      link.rel = 'noreferrer';
      link.click();
    } catch {
      status.textContent = 'Não foi possível abrir o checkout. Tente novamente.';
    } finally {
      button.disabled = false;
    }
  });
}
