import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'

test('duas fontes universais e reconexão isolada', async t => {
  const browser = await chromium.launch({ executablePath: '/usr/lib/chromium/chromium' })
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
        if(e.origin === '${live}' && e.data.credential === '${secret}') {
          document.body.textContent = e.data.id
          send('connected')
        }
      }
      send('ready')
    </script>`})
    if (url.origin !== live) return route.abort()
    if (process.env.PUBLISHED) return route.continue()
    if (url.pathname.startsWith('/local/')) return route.fulfill({path:'../public/local-overlay/index.html',headers:{
      'content-security-policy':readFileSync('../public/_headers','utf8').split('Content-Security-Policy: ')[2].trim()
    }})
    return route.fulfill({path:'../public'+url.pathname})
  })
  const pages = await Promise.all([1,2].map(async () => {
    const page = await ctx.newPage()
    const id = crypto.randomUUID()
    await page.goto(live+'/local/'+id+'#'+secret)
    await page.frameLocator('iframe').getByText(id).waitFor()
    return page
  }))
  const count = requests.length
  await pages[0].frames()[1].evaluate(() => send('unavailable'))
  await pages[0].frameLocator('iframe').getByText(pages[0].url().split('/').pop().split('#')[0]).waitFor()
  assert.deepEqual(requests.slice(count),[bridge])
  await pages[1].goto(live+'/local/'+crypto.randomUUID()+'#invalid')
  assert.equal(await pages[1].locator('iframe').count(),0)
  assert.ok(requests.every(url => !url.includes(secret)))
})
