// A filmstrip of the new shader only. This never requests or decodes the GIF.
import {chromium} from '/Users/mac/outbox/web/w-motion/node_modules/playwright/index.mjs'
import sharp from 'sharp'
import assert from 'node:assert/strict'
const browser = await chromium.launch({headless: true, channel: 'chrome', args: ['--enable-unsafe-webgpu']})
const page = await browser.newPage({viewport: {width: 1488, height: 960}})
let referenceRequested = false
await page.route('**/reference.gif*', route => {referenceRequested = true; return route.abort()})
try {
    await page.goto('http://127.0.0.1:5174/?renderOnly=1')
    await page.waitForFunction(() => document.body.dataset.ready === 'true')
    const pieces = []
    // These are our generated output states, not reference frames or a score.
    for (let index = 0; index < 8; index++) {
        const time = 6 + index * .2
        await page.evaluate(t => window.renderPresenceAt(t), time)
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        const png = await page.locator('#render-scene').screenshot()
        const crop = await sharp(png).extract({left: 220, top: 165, width: 380, height: 285}).png().toBuffer()
        const left = index % 4 * 380, top = Math.floor(index / 4) * 310
        pieces.push({input: crop, left, top})
        pieces.push({input: Buffer.from(`<svg width="380" height="25"><text x="10" y="17" fill="white" font-size="14">New shader: ${time.toFixed(1)} seconds</text></svg>`), left, top: top + 285})
    }
    await sharp({create: {width: 1520, height: 620, channels: 3, background: '#111'}}).composite(pieces).png().toFile('artifacts/presence/transport-motion.png')
    assert.equal(referenceRequested, false)
} finally {
    await browser.close()
}
