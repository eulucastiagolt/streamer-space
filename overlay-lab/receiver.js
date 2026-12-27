const {
  signal,
  ticket: ticketUrl,
  invite,
  overlay,
  source,
} = document.querySelector("script[data-signal]").dataset;
const visual = overlay !== undefined;
const reusable = visual && source !== undefined;
const singleUse = invite !== undefined || (visual && !reusable);
const ticketed = singleUse || reusable || !!ticketUrl;
const overlayId = location.pathname.split("/")[2];
const token = location.hash.slice(1);
const root = document.querySelector("main");
let delay = 500,
  historyRows = [],
  frame;
const canvas = visual && document.querySelector("canvas");
const ctx = canvas && canvas.getContext("2d");
function frames(channel, firstFrame) {
  channel.binaryType = "arraybuffer";
  let parts = [],
    size = 0,
    decoding = false;
  channel.onmessage = async ({ data }) => {
    if (
      !(data instanceof ArrayBuffer) ||
      (size += data.byteLength) > 4194304 ||
      parts.length > 256
    )
      return channel.close();
    if (data.byteLength) {
      parts.push(data);
      return;
    }
    const blob = new Blob(parts, { type: "image/png" });
    parts = [];
    size = 0;
    if (decoding) return;
    decoding = true;
    try {
      const header = new DataView(await blob.slice(0, 24).arrayBuffer());
      if (
        header.getUint32(0) !== 0x89504e47 ||
        header.getUint32(16) !== canvas.width ||
        header.getUint32(20) !== canvas.height
      )
        throw Error();
      const image = await createImageBitmap(blob);
      if (channel.onmessage && channel.readyState === "open") {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0);
        if (firstFrame) {
          firstFrame();
          firstFrame = null;
        }
      }
      image.close();
    } catch {
      channel.close();
    } finally {
      decoding = false;
    }
  };
}
function display(rows) {
  if (visual) return ctx.clearRect(0, 0, canvas.width, canvas.height);
  historyRows = rows.slice(-60);
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = null;
    root.replaceChildren(
      ...historyRows.map(({ author, text }) => {
        const line = document.createElement("div");
        line.textContent = author + ": " + text;
        return line;
      }),
    );
    if (singleUse) root.scrollTop = root.scrollHeight;
  });
}
function chat(channel) {
  let stream,
    seq,
    waiting = false;
  channel.onmessage = ({ data }) => {
    try {
      const m = JSON.parse(data);
      if (
        typeof m.streamId !== "string" ||
        !m.streamId ||
        !Number.isSafeInteger(m.seq) ||
        m.seq < 0
      )
        throw Error();
      if (m.type === "chat.message") {
        if (waiting || (m.streamId === stream && m.seq <= seq)) return;
        if (stream !== m.streamId || m.seq !== seq + 1) {
          waiting = true;
          channel.send(JSON.stringify({ type: "resync" }));
          return;
        }
      } else if (
        m.type !== "snapshot" ||
        (m.streamId === stream && m.seq < seq)
      )
        return;
      const rows =
        m.type === "snapshot" ? m.messages : [...historyRows, m.message];
      if (!Array.isArray(rows) || rows.length > 61) throw Error();
      const unique = new Map();
      for (const row of rows) {
        if (
          typeof row.id !== "string" ||
          typeof row.author !== "string" ||
          typeof row.text !== "string" ||
          !Number.isSafeInteger(row.timestamp)
        )
          throw Error();
        unique.set(row.id, row);
      }
      display([...unique.values()]);
      stream = m.streamId;
      seq = m.seq;
      waiting = false;
      delay = 500;
    } catch {
      channel.close();
    }
  };
}
function chatStatus(state) {
  if (visual) {
    document.title = "Overlay WebRTC · " + state;
    if (singleUse) document.querySelector("[role=status]").textContent = state;
    return;
  }
  if (singleUse) document.querySelector("[role=status]").textContent = state;
  if (ticketed) document.title = "Chat WebRTC · " + state;
}
function reconnect(room, grant) {
  chatStatus("Reconectando");
  setTimeout(connect, delay, room, grant);
  delay = Math.min(delay * 2, 15000);
}
async function connect(room, grant) {
  let ws;
  if (singleUse) {
    ws = new WebSocket(signal + room + "/signal", ["ss-v1", grant]);
  } else if (ticketUrl || reusable) {
    const exchange = reusable
      ? signal.replace(/^wss:/, "https:") + "exchange"
      : ticketUrl;
    try {
      const response = await fetch(exchange, {
        method: "POST",
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        headers: { Authorization: "Bearer " + (reusable ? grant : token) },
        signal: AbortSignal.timeout(10000),
      });
      if ([400, 401, 403, 404].includes(response.status)) {
        chatStatus("Acesso recusado");
        return display([]);
      }
      if (!response.ok) return reconnect(room, grant);
      const { ticket, id } = await response.json();
      if (reusable && !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id))
        return chatStatus("Resposta inválida");
      const endpoint = reusable ? signal + id + "/signal" : signal;
      if (!/^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(ticket)) {
        chatStatus("Resposta inválida");
        return display([]);
      }
      ws = new WebSocket(endpoint, ["ss-v1", ticket]);
    } catch {
      return reconnect(room, grant);
    }
  } else
    ws = signal.startsWith("https:")
      ? openHttpSignal(signal, (url, options) =>
          fetch(url, { ...options, keepalive: true }),
        )
      : new WebSocket(signal);
  let pc,
    session,
    iceServers,
    timeout,
    lease = Date.now(),
    disposeTicker,
    reachedPeer = false,
    connected = false,
    done = false;
  function clear() {
    clearTimeout(timeout);
    if (session?.channel) session.channel.onmessage = null;
    disposeTicker?.();
    disposeTicker = null;
    session = null;
    pc?.close();
    pc = null;
    chatStatus("Aguardando aplicativo");
    display([]);
  }
  const leave = () => retry(true);
  addEventListener("pagehide", leave, { once: true });
  function retry(permanent = false) {
    if (done) return;
    done = true;
    removeEventListener("pagehide", leave);
    clearInterval(timer);
    clear();
    ws.close();
    if (singleUse) {
      document.querySelector("form").hidden = false;
      if (visual) document.querySelector("section").hidden = false;
      chatStatus(
        visual && reachedPeer && !connected
          ? "Não foi possível receber a imagem. Confira se os dois computadores estão na mesma rede e gere outro convite."
          : "Sessão encerrada ou convite expirado. Gere outro convite.",
      );
    } else if (permanent) chatStatus("Conexão encerrada");
    else reconnect(room, grant);
  }
  const send = (m) => ws.send(JSON.stringify(m));
  const started = Date.now();
  const timer = setInterval(() => {
    if (
      Date.now() - lease > 35000 ||
      (ticketUrl && Date.now() - started >= 840000)
    )
      return retry();
    if (ws.readyState === 1) send({ type: "heartbeat" });
  }, 5000);
  ws.onopen = () => {
    if (!ticketed) send({ type: "auth", role: "receiver", overlayId, token });
    else if (ws.protocol !== "ss-v1") retry(true);
  };
  ws.onclose = (e) =>
    retry((ticketed ? [4002, 4003, 1009] : [4001, 4003]).includes(e.code));
  ws.onmessage = async ({ data }) => {
    if (done) return;
    const m = JSON.parse(data);
    if (m.type === "ready") {
      chatStatus("Aguardando aplicativo");
      iceServers = ticketed ? [] : m.iceServers;
      return;
    }
    if (m.type === "lease") {
      lease = Date.now();
      return;
    }
    if (m.type === "revoked") return retry(true);
    if (m.type === "peer") {
      clear();
      reachedPeer = true;
      chatStatus("Conectando ao aplicativo");
      const { peerId, sessionId } = m;
      const pending = [];
      const p = (pc = new RTCPeerConnection({ iceServers }));
      session = { peerId, sessionId, pending };
      timeout = setTimeout(() => retry(), 25000);
      p.onicecandidate = ({ candidate }) => {
        if (p === pc && candidate)
          send({ type: "ice-candidate", peerId, sessionId, candidate });
      };
      p.onconnectionstatechange = () => {
        if (p === pc && p.connectionState === "failed") retry();
      };
      p.ondatachannel = ({ channel: c }) => {
        const ticker = visual && c.label === "ss-ticker-v1";
        if (
          p !== pc ||
          (!ticker && c.label !== (visual ? "ss-png-v1" : "ss-overlay-v1")) ||
          !c.ordered ||
          c.maxRetransmits != null ||
          c.maxPacketLifeTime != null ||
          session.channel
        )
          return c.close();
        session.channel = c;
        clearTimeout(timeout);
        c.onclose = () => {
          if (p === pc) retry();
        };
        const ready = () => {
          if (p !== pc) return;
          clearTimeout(timeout);
          if (visual && singleUse)
            document.querySelector("section").hidden = true;
          connected = true;
          delay = 500;
          chatStatus("Conectado");
        };
        if (ticker) {
          c.onmessage = async ({ data }) => {
            try {
              if (typeof data !== "string" || data.length > 60000)
                throw Error();
              const { mountTicker } = await import("/teste-overlay/ticker.js");
              if (p !== pc || c.readyState !== "open") return;
              disposeTicker?.();
              disposeTicker = mountTicker(canvas, JSON.parse(data));
              ready();
            } catch {
              c.close();
            }
          };
        } else if (visual) frames(c, ready);
        else chat(c);
        c.onopen = () => {
          c.onopen = null;
          if (p !== pc) return;
          if (!visual) return ready();
          chatStatus("Aguardando a primeira imagem");
          timeout = setTimeout(() => retry(), 15000);
        };
        if (c.readyState === "open") c.onopen();
      };
      return;
    }
    if (
      !session ||
      session.sessionId !== m.sessionId ||
      (ticketed && session.peerId !== m.peerId)
    )
      return;
    const p = pc,
      s = session;
    try {
      if (m.type === "left") return visual ? retry(true) : clear();
      if (m.type === "ice-candidate") {
        if (!p.remoteDescription) s.pending.push(m.candidate);
        else await p.addIceCandidate(m.candidate);
      }
      if (m.type === "offer") {
        await p.setRemoteDescription({ type: "offer", sdp: m.sdp });
        for (const c of s.pending) await p.addIceCandidate(c);
        await p.setLocalDescription(await p.createAnswer());
        if (p === pc)
          send({
            type: "answer",
            peerId: m.peerId,
            sessionId: m.sessionId,
            sdp: p.localDescription.sdp,
          });
      }
    } catch {
      if (p === pc) retry();
    }
  };
}
function enter(value, form) {
  if (visual) {
    const prefix = "https://live.streamerspace.com.br/teste-overlay/#";
    if (value.startsWith(prefix)) value = value.slice(prefix.length);
    try {
      value = decodeURIComponent(value).trim();
    } catch {
      value = "";
    }
  }
  const match =
    /^([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}):([a-f0-9]{64}\.[a-f0-9]{64})$/.exec(
      value,
    );
  if (location.origin !== "https://live.streamerspace.com.br")
    return chatStatus("Abra o teste em live.streamerspace.com.br.");
  if (!match)
    return chatStatus(
      visual
        ? "Convite inválido ou incompleto. Confira se o link inclui tudo depois de #."
        : "Convite inválido. Cole o código de uso único.",
    );
  if (form) form.hidden = true;
  chatStatus("Conectando");
  connect(match[1], match[2]);
}
if (reusable) {
  const path = /^\/([a-zA-Z0-9_-]{22})\/?$/.exec(location.pathname);
  if (location.origin === "https://widgets.streamerspace.com.br" && path)
    connect(undefined, path[1]);
  else chatStatus("Link inválido");
} else if (singleUse) {
  const form = document.querySelector("form");
  const field = document.querySelector("#invite");
  if (visual) {
    const openLink = () => {
      if (form.hidden) return location.reload();
      document.querySelector("section").hidden = false;
      if (location.hash) enter(location.hash.slice(1), form);
      else chatStatus("Aguardando convite");
    };
    addEventListener("hashchange", openLink);
    openLink();
  }
  form.onsubmit = (event) => {
    event.preventDefault();
    if (form.hidden) return;
    const value = field.value.trim();
    field.value = "";
    enter(value, form);
  };
} else if (/^[\w-]{43}$/.test(token)) connect();
else chatStatus("Link incompleto ou inválido");
