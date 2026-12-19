import { currentConfirmationPath, formAccountHeaders, formSessionMessage } from './form-confirmation';
import { checkoutOrigin } from './pro-plans';

const modal = document.querySelector<HTMLDialogElement>('#recommend');
const promptForm = modal?.querySelector('form');
const input = promptForm?.querySelector('input');
let proceed: ((code?: string) => void) | undefined;
modal?.querySelector('[data-close]')?.addEventListener('click', () => modal.close());
modal?.querySelector('[data-skip]')?.addEventListener('click', () => proceed?.());
promptForm?.addEventListener('submit', event => {
  event.preventDefault();
  proceed?.(input!.value);
});
modal?.addEventListener('cancel', event => {
  if (modal.hasAttribute('aria-busy')) event.preventDefault();
});

for (const form of document.querySelectorAll<HTMLFormElement>('form[data-subscribe]')) {
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const status = (modal ?? form).querySelector<HTMLElement>('[role="status"]')!;

  const account = form.closest<HTMLElement>('[data-form-account]')?.dataset.formAccount ?? '';

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!modal) return void checkout();
    proceed = checkout;
    promptForm?.reset();
    status.textContent = '';
    modal.showModal();
  });

  async function checkout(code?: string) {
    if (button.disabled) return;
    button.disabled = true;
    const data = new FormData(form);
    if (code) data.set('referral', code);
    modal?.setAttribute('aria-busy', 'true');
    modal?.querySelectorAll('button, input').forEach(el => el.setAttribute('disabled', ''));
    status.textContent = 'Preparando checkout…';

    try {
      const response = await fetch(form.action, {
        method: 'POST',
        body: data,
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
      if (response.status === 422) {
        const { error } = await response.json();
        if (error === 'invalid_coupon') {
          modal?.close();
          form.querySelector<HTMLElement>('[role="status"]')!.textContent =
            'Cupom de assinatura indisponível. Confira o código ou deixe o campo em branco.';
          form.querySelector<HTMLInputElement>('[name="coupon"]')?.focus();
          return;
        }
        status.textContent = 'Não foi possível aplicar a indicação. Confira o código de um amigo ou continue sem código.';
        input?.select();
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
      modal?.close();
      link.click();
    } catch {
      status.textContent = 'Não foi possível abrir o checkout. Tente novamente.';
    } finally {
      button.disabled = false;
      modal?.removeAttribute('aria-busy');
      modal?.querySelectorAll('button, input').forEach(el => el.removeAttribute('disabled'));
    }
  }
}
