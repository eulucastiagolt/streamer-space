const port = Number(process.argv[2] ?? 21213);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('Informe uma porta entre 1 e 65535.');
}

const endpoint = `ws://127.0.0.1:${port}/`;
let pontos = 0;

function handleMessage({ data: frame }) {
  let message;
  try {
    message = JSON.parse(frame);
  } catch {
    return;
  }

  const { event, data } = message ?? {};
  if (!data || typeof data !== 'object') return;

  if (event === 'chat' && typeof data.comment === 'string') {
    const pula = data.comment.trim().toLowerCase() === '!pular';
    console.log(pula ? 'Comando recebido. Pular!' : 'Mensagem de chat recebida.');
  }

  if (event === 'gift' && data.repeatEnd === true &&
      Number.isSafeInteger(data.repeatCount) && data.repeatCount > 0) {
    pontos += data.repeatCount;
    console.log(`Placar: ${pontos}`);
  }
}

function connect() {
  const socket = new WebSocket(endpoint);
  socket.addEventListener('open', () => console.log(`Conectado a ${endpoint}`));
  socket.addEventListener('message', handleMessage);
  socket.addEventListener('error', () => console.error('Falha na conexão com o Streamer Space.'));
  socket.addEventListener('close', () => setTimeout(connect, 2000));
}

connect();
