const labeledSecret = /((?:"|')?\b(?:authorization|proxy-authorization|(?:set-)?cookie|password|senha|api[_ -]?key|(?:access|refresh|session|device)[_ -]?token|client[_ -]?secret|sessionid|refreshToken|accessToken)\b(?:"|')?\s*[:=]\s*)(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\r\n,}]+)/gi;

function youtubeLink(value: string) {
  const url = URL.parse(value);
  if (!url || url.username || url.password || url.port) return;
  const video = /^[A-Za-z0-9_-]{11}$/;
  if (url.hostname === 'youtu.be' && video.test(url.pathname.slice(1))) return 'https://youtu.be' + url.pathname;
  if (!['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname)) return;
  const id = url.pathname === '/watch' ? url.searchParams.get('v') : /^\/(?:shorts|live|embed)\/([\w-]+)$/.exec(url.pathname)?.[1];
  if (id && video.test(id)) return 'https://www.youtube.com/watch?v=' + id;
}

export function redactReportText(value: string, preserveYoutube = false) {
  return value
    .replace(/https?:\/\/[^\s"'<>]+/gi, url => {
      const youtube = preserveYoutube ? youtubeLink(url) : undefined;
      if (youtube) return youtube;
      const prefix = url.slice(url.indexOf('//') + 2).split('/', 1)[0];
      return url.includes('?') || prefix.includes('@') || /discord(?:app)?\.com\/api\/webhooks\//i.test(url)
        ? '[URL omitida]' : url;
    })
    .replace(labeledSecret, '$1[omitido]')
    .replace(/\b(?:Bearer|Basic)[ \t]+[a-z0-9+/_=.-]+/gi, '[credencial omitida]')
    .replace(/\beyJ[a-z0-9_-]{1,2048}\.[a-z0-9_-]{1,8192}\.[a-z0-9_-]{1,2048}\b/gi, '[token omitido]')
    .replace(/\b(?:sk_(?:test|live)_|gh[pousr]_|github_pat_|re_)[a-z0-9_]{8,}\b/gi, '[chave omitida]')
    .replace(/\b[A-Z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Z0-9-]{1,63}(?:\.[A-Z0-9-]{1,63}){1,10}\b/gi, '[e-mail omitido]');
}
