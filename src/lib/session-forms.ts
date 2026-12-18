import { currentConfirmationPath, formAccountHeaders, formSessionMessage } from './form-confirmation';

const pending = new WeakSet<HTMLFormElement>();

function feedback(form: HTMLFormElement) {
  const current = form.querySelector<HTMLElement>('[data-session-feedback]');
  if (current) return current;
  const message = document.createElement('p');
  message.setAttribute('role', 'status');
  message.dataset.sessionFeedback = '';
  form.append(message);
  return message;
}

async function submit(form: HTMLFormElement, submitter: HTMLElement | null) {
  if (pending.has(form)) return;
  // Um campo name="action" pode ocultar a propriedade form.action.
  const target = form.getAttribute('action')?.trim();
  let action: URL;
  try {
    if (!target) throw new Error();
    action = new URL(target, document.baseURI);
    if (action.origin !== location.origin) throw new Error();
  } catch {
    feedback(form).textContent = 'Destino do formulário inválido. Recarregue a página e tente novamente.';
    return;
  }
  const account = form.closest<HTMLElement>('[data-form-account]')?.dataset.formAccount ?? '';
  const data = new FormData(form, submitter);
  const message = feedback(form);
  const csrf = form.querySelector<HTMLInputElement>('input[name="csrf"]');
  const headers = formAccountHeaders(account);
  const send = () => fetch(action, {
    method: 'POST', body: new URLSearchParams([...data].map(([key, value]) => [key, String(value)])),
    headers, redirect: 'error',
  });
  pending.add(form);
  form.setAttribute('aria-busy', 'true');
  message.textContent = 'Enviando…';
  try {
    let response = await send();
    if (response.status === 419 && csrf) {
      const page = await fetch(location.href, { cache: 'no-store' });
      if (page.ok) {
        const html = new DOMParser().parseFromString(await page.text(), 'text/html');
        const refreshed = html.querySelector<HTMLInputElement>('form[data-session-form] input[name="csrf"]');
        if (refreshed?.value) {
          csrf.value = refreshed.value;
          data.set('csrf', refreshed.value);
          response = await send();
        }
      }
    }
    const auth = formSessionMessage(response.status);
    if (auth) {
      const link = document.createElement('a');
      link.href = currentConfirmationPath();
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = 'Confirmar acesso';
      message.replaceChildren(auth + ' ', link);
      return;
    }
    if (response.ok && response.headers.get('Content-Type')?.includes('application/json')) {
      const { location: destination } = await response.json();
      if (typeof destination === 'string' && new URL(destination, location.href).origin === location.origin) {
        window.location.assign(destination);
        return;
      }
    }
    const result = document.querySelector<HTMLElement>('[data-form-result]');
    if (response.headers.get('Content-Type')?.includes('text/html') && result) {
      const html = new DOMParser().parseFromString(await response.text(), 'text/html');
      const updated = html.querySelector('[data-form-result]');
      if (updated?.childNodes.length) {
        result.replaceChildren(...updated.childNodes);
        message.textContent = '';
        if (response.ok) form.reset();
        result.focus();
        return;
      }
    }
    message.textContent = response.headers.get('Content-Type')?.includes('text/plain') && await response.text() ||
      'Não foi possível concluir. Os dados continuam preenchidos para você tentar novamente.';
  } catch {
    message.textContent = 'Não foi possível verificar o envio. Confira a conexão antes de tentar novamente. Os dados continuam preenchidos.';
  } finally {
    pending.delete(form);
    form.removeAttribute('aria-busy');
  }
}

document.addEventListener('submit', event => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || !form.hasAttribute('data-session-form') || event.defaultPrevented) return;
  event.preventDefault();
  void submit(form, event.submitter);
});
