import assert from 'node:assert/strict'

export async function noRoute(browser, url) {
  const blocked = await browser.newPage()
  try {
    await blocked.addInitScript(() => {
      window.attempts = 0
      window.channels = 0
      window.RTCPeerConnection = class extends RTCPeerConnection {
        constructor(config) {
          if (config.iceServers.length) throw Error()
          super({ ...config, iceTransportPolicy: 'relay' })
          window.attempts++
          this.addEventListener('datachannel', () => window.channels++)
        }
      }
    })
    await blocked
      .goto(url)
      .catch(() => assert.fail('Falha ao abrir fonte isolada'))
    await blocked.waitForFunction(() => window.attempts >= 2, null, {
      timeout: 45000,
    })
    assert.equal(await blocked.evaluate(() => window.channels), 0)
    assert.ok(!(await blocked.locator('main').textContent()))
  } finally {
    await blocked.close()
  }
}
