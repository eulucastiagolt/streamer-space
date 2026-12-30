import { readFile, writeFile } from 'node:fs/promises'

if (
  process.env.OVERLAY_WORKER === 'staging' &&
  process.env.CONTEXT !== 'production'
) {
  for (const name of ['_headers', '_redirects']) {
    const path = 'dist/' + name
    const content = await readFile(path, 'utf8')
    if (!content.startsWith('/o/') || !content.includes('\n/local/'))
      throw Error('Rotas locais inesperadas')
    await writeFile(path, content.slice(content.indexOf('\n/local/') + 1))
  }
}
