// Capture ONLY newly generated shader output for subsequent human inspection.
// This page never loads, decodes or processes the reference GIF. A request to
// the reference URL is an error. These sheets are NOT visual validation results.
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
    let cells = []
    // This loop draws the new component. It has no GIF input, no decoder and
    // no comparison function. Every resulting sheet still needs visual review.
    for (let index = 0; index < 439; index++) {
        await page.evaluate(t => window.renderPresenceAt(t), index / 10)
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        const png = await page.locator('#render-scene').screenshot()
        const thumbnail = await sharp(png).resize(129, 116).png().toBuffer()
        const position = index % 90
        const left = position % 10 * 180
        const top = Math.floor(position / 10) * 136
        cells.push({input: thumbnail, left: left + 25, top})
        const label = Buffer.from(`<svg width="180" height="20"><text x="3" y="12" font-size="10" fill="white" font-family="Arial">${(index / 10).toFixed(1)}s · frame ${index + 1}</text></svg>`)
        cells.push({input: label, left, top: top + 116})
        if (position === 89 || index === 438) {
            const sheet = Math.floor(index / 90) + 1
            await sharp({create: {width: 1800, height: 1224, channels: 3, background: '#202126'}}).composite(cells).jpeg({quality: 95}).toFile(`artifacts/presence/new-output-sheet-${sheet}.jpg`)
            console.log(`New shader output sheet ${sheet} ready for manual inspection. No similarity assertion.`)
            cells = []
        }
    }
    assert.equal(referenceRequested, false, 'Rendering these sheets must never request the GIF')
} finally {
    await browser.close()
}
