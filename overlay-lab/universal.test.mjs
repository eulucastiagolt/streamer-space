import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'

test('duas fontes universais e reconexão isolada', async t => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/lib/chromium/chromium' })
  t.after(() => browser.close())
  const ctx = await browser.newContext()
  ctx.setDefaultTimeout(7000)
  const live = 'https://live.streamerspace.com.br'
  const bridge = 'http://127.0.0.1:38741/local-overlay-v1'
  const secret = 'a'.repeat(43)
  const requests = []
  await ctx.route('**/*', route => {
    const url = new URL(route.request().url())
    requests.push(url.href)
    if (url.href === bridge) return route.fulfill({contentType:'text/html',body:`<body><script>
      const send = state => parent.postMessage({type:'ss-local-v1',state},'${live}')
      onmessage = e => {
        if(e.origin === '${live}' && e.data.type === 'ss-local-v1' && e.data.credential === '${secret}') {
          document.body.textContent = e.data.id
          send('connected')
          window.heartbeat = setInterval(() => send('alive'), 5000)
        }
      }
      send('ready')
    </script>`})
    if (url.origin !== live) return route.abort()
    if (process.env.PUBLISHED) return route.continue()
    if (url.pathname.startsWith('/local/')) return route.fulfill({path:'../public/local-overlay/index.html',headers:{
      'content-security-policy':readFileSync('../public/_headers','utf8').split('Content-Security-Policy: ')[2].split('\n')[0].trim()
    }})
    return route.fulfill({path:'../public'+url.pathname})
  })
  const pages = await Promise.all(['?winName=LIVE%20Studio', ''].map(async query => {
    const page = await ctx.newPage()
    const id = crypto.randomUUID()
    await page.goto(live+'/local/'+id+query+'#'+secret)
    await page.frameLocator('iframe').getByText(id).waitFor()
    return page
  }))
  const page = pages[0]
  const id = new URL(page.url()).pathname.split('/').pop()
  // Reinício abrupto do desktop, sem aviso de indisponibilidade.
  await page.frames()[1].evaluate(() => clearInterval(window.heartbeat))
  const count = requests.length
  await page.locator('iframe').waitFor({state:'detached', timeout:30000})
  await page.frameLocator('iframe').getByText(id).waitFor()
  assert.deepEqual(requests.slice(count),[bridge])
  await page.frames()[1].evaluate(() => send('unavailable'))
  await page.locator('iframe').waitFor({state:'detached'})
  await page.frameLocator('iframe').getByText(id).waitFor()
  for (const suffix of [
    id+'#invalid', id+'?winName=x#invalid', id+'?winName=x#'+secret.slice(1)+'!',
    id+'?other=x#'+secret, id+'?winName=x&other=y#'+secret,
    id+'?winName=x&winName=y#'+secret, 'invalid?winName=x#'+secret,
  ]) {
    await pages[1].goto(live+'/local/'+suffix)
    assert.equal(await pages[1].locator('iframe').count(),0)
  }
  assert.ok(requests.every(url => !url.includes(secret)))
})
