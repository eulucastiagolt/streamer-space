export function mountLocalOverlay(container, id, credential, status = () => {}) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id) ||
      !/^[\w-]{43}$/.test(credential)) throw new Error('Link inválido');
  const origin = 'http://127.0.0.1:38741';
  let frame, timer, delay = 1000;
  function connect() {
    frame = document.createElement('iframe');
    frame.title = 'Streamer Space';
    frame.allow = 'autoplay';
    frame.referrerPolicy = 'no-referrer';
    frame.src = origin + '/local-overlay-v1';
    container.replaceChildren(frame);
    timer = setTimeout(retry, 6000);
  }
  function retry() {
    clearTimeout(timer);
    frame?.remove();
    frame = null;
    timer = setTimeout(connect, delay);
    delay = Math.min(5000, delay * 2);
    status('waiting');
  }
  function receive(event) {
    if (!frame || event.source !== frame.contentWindow || event.origin !== origin ||
        event.data?.type !== 'ss-local-v1') return;
    switch (event.data.state) {
      case 'ready':
        frame.contentWindow.postMessage({ type: 'ss-local-v1', id, credential }, origin);
        clearTimeout(timer);
        timer = setTimeout(retry, 15000);
        break;
      case 'connected':
      case 'alive':
        delay = 1000;
        clearTimeout(timer);
        timer = setTimeout(retry, 22000);
        status(event.data.state);
        break;
      case 'unavailable':
        retry();
    }
  }
  window.addEventListener('message', receive);
  connect();
  return () => {
    clearTimeout(timer);
    window.removeEventListener('message', receive);
    frame?.remove();
  };
}
