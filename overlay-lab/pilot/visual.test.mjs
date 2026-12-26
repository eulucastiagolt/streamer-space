import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { transmit } from './visual.mjs'

test('Faixa em movimento preserva transparência e tamanho nativo', async (t) => {
  const browser = await chromium.launch({
    executablePath: '/usr/lib/chromium/chromium',
  })
  t.after(() => browser.close())
  const source = await browser.newPage()
  await source.setContent(`<style>
    @keyframes slide {to {transform:translateX(640px)}}
    div {background:red;width:440px;height:80px;animation:slide 2s linear infinite}
    </style><div>Chegou agora? Siga e participe do chat!</div>`)
  const page = await browser.newPage({ viewport: { width: 500, height: 760 } })
  await page.setContent(
    '<canvas id="overlay" width="1280" height="720"></canvas>',
  )
  await page.addStyleTag({ path: '../../public/local-overlay/overlay.css' })
  await page.addStyleTag({ path: '../../public/teste-overlay/fonte.css' })
  for (const [width, height] of [
    [500, 763],
    [1599, 769],
    [1280, 80],
  ]) {
    await page.setViewportSize({ width, height })
    assert.deepEqual(await page.locator('canvas').boundingBox(), {
      x: 0,
      y: 0,
      width: 1280,
      height: 720,
    })
  }
  await page.evaluate(() => {
    window.app = {
      peers: new Set([1]),
      count: 0,
      async frame(bytes) {
        const image = await createImageBitmap(
          new Blob([bytes], { type: 'image/png' }),
        )
        const ctx = document.querySelector('canvas').getContext('2d')
        ctx.clearRect(0, 0, 1280, 720)
        ctx.drawImage(image, 0, 0)
        image.close()
        this.count++
      },
    }
  })
  const controller = new AbortController()
  const running = transmit(source, page, controller.signal)
  try {
    await page.waitForFunction(() => app.count > 0, null, { timeout: 5000 })
    const start = await page.evaluate(() => app.count)
    await page.waitForTimeout(3000)
    const { count, alpha, red } = await page.evaluate(() => {
      const ctx = document.querySelector('canvas').getContext('2d')
      return {
        count: app.count,
        alpha: ctx.getImageData(1, 400, 1, 1).data[3],
        red: ctx
          .getImageData(0, 50, 1280, 1)
          .data.some((v, i) => i % 4 === 0 && v === 255),
      }
    })
    t.diagnostic(((count - start) / 3).toFixed(1) + ' fps')
    assert.ok(count - start > 39)
    assert.equal(alpha, 0)
    assert.ok(red)
  } finally {
    controller.abort()
    await running
  }
})
