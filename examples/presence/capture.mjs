// Development render check: captures one explicitly chosen comparison frame.
// No batch traversal, image analysis or similarity scoring takes place here.
import {chromium} from '/Users/mac/outbox/web/w-motion/node_modules/playwright/index.mjs'
import {writeFile, readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
const frame = Number(process.argv[2] || 1)
if (!Number.isInteger(frame) || frame < 1 || frame > 439) throw new Error('Choose one frame from 1 to 439')
const label = process.argv[3] || `frame-${String(frame).padStart(3, '0')}`
const browser = await chromium.launch({headless: true, channel: 'chrome', args: ['--enable-unsafe-webgpu']})
const page = await browser.newPage({viewport: {width: 1488, height: 960}, deviceScaleFactor: 1})
const errors = []
page.on('pageerror', error => {errors.push(error.message); console.error(error.message)})
page.on('console', message => {if (message.type() === 'error') {errors.push(message.text()); console.error(message.text())}})
try {
    await page.goto(`http://127.0.0.1:5174/?frame=${frame}`)
    await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {timeout: 30000})
    await page.waitForTimeout(700)
    const state = await page.evaluate(() => ({ready: document.body.dataset.ready, error: document.body.dataset.error, frame: document.body.dataset.frame, shader: window.presenceState}))
    await page.screenshot({path: `artifacts/presence/${label}.png`, fullPage: true})
    await page.locator('#render-scene').screenshot({path: `artifacts/presence/${label}-render.png`})
    const source = await readFile('packages/core/src/shaders/PresenceOrb/index.ts')
    const sourceSha256 = createHash('sha256').update(source).digest('hex')
    await writeFile(`artifacts/presence/${label}.json`, JSON.stringify({sourceSha256, state, errors, similarity: 'Not measured'}, null, 2))
    console.log(JSON.stringify({state, errors}))
    if (errors.length || state.error || !state.ready) process.exitCode = 1
} finally {
    await browser.close()
}
