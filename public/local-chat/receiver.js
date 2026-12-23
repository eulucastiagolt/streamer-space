export function connectLocalChat({ id, secret, receive, status }) {
  if (location.origin !== 'https://live.streamerspace.com.br' ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) ||
      !/^[\w-]{43}$/.test(secret)) return;
  const local = 'http://127.0.0.1:38741';
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.referrerPolicy = 'no-referrer';
  frame.title = 'Conexão local';
  let stopped = false, controller, timer;
  const probe = () => {
    if (stopped) return;
    frame.src = local + '/overlay-ready.html';
    timer = setTimeout(probe, 4000);
  };
  function stop() {
    stopped = true;
    clearTimeout(timer);
    window.removeEventListener('message', ready);
    controller?.abort();
    frame.remove();
  }
  async function ready(event) {
    if (stopped || controller || event.origin !== local || event.source !== frame.contentWindow ||
        event.data !== 'streamer-space:ready') return;
    clearTimeout(timer);
    controller = new AbortController();
    timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(local + '/api/local-overlay/chat', {
        headers: { Authorization: 'Bearer ' + id + '.' + secret },
        credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
        signal: controller.signal,
      });
      if (response.status === 403) {
        stop();
        status('denied');
        return;
      }
      if (!response.ok || !response.body) throw Error();
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done || stopped) break;
        clearTimeout(timer);
        timer = setTimeout(() => controller.abort(), 35000);
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();
        if (buffer.length > 262144) throw Error();
        for (const line of lines) {
          const packet = JSON.parse(line);
          if (packet.type === 'snapshot') status('connected');
          if (packet.type !== 'heartbeat') receive(packet);
        }
      }
    } catch {
    } finally {
      clearTimeout(timer);
      controller.abort();
      controller = undefined;
      if (!stopped) {
        status('waiting');
        timer = setTimeout(probe, 2500);
      }
    }
  }
  window.addEventListener('message', ready);
  document.body.append(frame);
  status('waiting');
  probe();
  return stop;
}
