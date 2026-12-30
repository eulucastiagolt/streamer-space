import { execFileSync } from 'node:child_process'
import { api } from './client.mjs'

export async function convite(url) {
  const match =
    /^https:\/\/live\.streamerspace\.com\.br\/o\/([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})#([\w-]{43})$/.exec(
      url,
    )
  if (!match) throw Error('Copie a URL da janela Chat de teste.')
  const [, id, token] = match
  const response = await api(
    'POST',
    '/api/v1/overlays/' + id + '/receiver',
    token,
    'https://live.streamerspace.com.br',
  )
  if (response.status !== 200)
    throw Error('Convite recusado. HTTP ' + response.status)
  const { ticket, expiresIn } = JSON.parse(response.body)
  if (expiresIn !== 60 || !/^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(ticket))
    throw Error('Resposta inválida.')
  return id + ':' + ticket
}

if (import.meta.main) {
  const url = pasted()
  const code = await convite(url)
  copy(code)
}

export function pasted() {
  try {
    return execFileSync('wl-paste', ['--no-newline'], {
      encoding: 'utf8',
      maxBuffer: 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    throw Error('Copie o link da fonte no aplicativo.')
  }
}

export function copy(code) {
  execFileSync('wl-copy', ['--paste-once'], {
    input: code,
    stdio: ['pipe', 'ignore', 'ignore'],
  })
  console.log(
    code.startsWith('https://widgets.streamerspace.com.br/')
      ? 'Link copiado. Válido enquanto este teste estiver ativo.'
      : code.startsWith('https://')
        ? 'Link copiado. Cole na fonte de navegador em até 60 segundos.'
        : 'Convite copiado. Cole em https://live.streamerspace.com.br/teste-chat/ em até 60 segundos.',
  )
}
