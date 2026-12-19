import { currentConfirmationPath, formAccountHeaders, formSessionMessage } from './form-confirmation';
import { checkoutOrigin } from './pro-plans';

const form = document.querySelector<HTMLFormElement>('form[data-subscribe]');
const status = form?.querySelector<HTMLElement>('[data-checkout-status]');

if (form && status) {
  const account = form.closest<HTMLElement>('[data-form-account]')?.dataset.formAccount ?? '';

  form.addEventListener('submit', async event => {
    const button = event.submitter;
    if (!(button instanceof HTMLButtonElement) || button.name !== 'plan') return;
    event.preventDefault();
    if (form.hasAttribute('aria-busy')) return;

    const data = new FormData(form, button);
    const buttons = Array.from(form.elements)
      .filter((item): item is HTMLButtonElement => item instanceof HTMLButtonElement && !item.disabled);
    form.setAttribute('aria-busy', 'true');
    buttons.forEach(item => { item.disabled = true; });
    status.textContent = 'Preparando checkout…';

    try {
      const endpoint = form.getAttribute('action');
      if (!endpoint) throw Error('Checkout indisponível');
      const url = new URL(endpoint, document.baseURI);
      if (url.origin !== location.origin) throw Error('Endereço inválido');
      const response = await fetch(url, {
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
        const coupon = error === 'invalid_coupon';
        status.textContent = coupon
          ? 'Cupom indisponível. Confira o código ou deixe o campo em branco.'
          : 'Indicação indisponível. Confira o código ou deixe o campo em branco.';
        form.querySelector<HTMLInputElement>(coupon ? '#coupon-code' : '#referral-code')?.focus();
        return;
      }
      if (!response.ok) throw Error('Checkout indisponível');
      const { location: destination } = await response.json();
      if (typeof destination !== 'string' || !destination) throw Error('Endereço indisponível');
      const target = new URL(destination, location.origin);
      if (target.origin !== location.origin && target.origin !== checkoutOrigin) {
        throw Error('Endereço inválido');
      }
      const link = document.createElement('a');
      link.href = target.href;
      link.rel = 'noreferrer';
      link.click();
    } catch {
      status.textContent = 'Não foi possível abrir o checkout. Tente novamente.';
    } finally {
      form.removeAttribute('aria-busy');
      buttons.forEach(item => { item.disabled = false; });
    }
  });
}
