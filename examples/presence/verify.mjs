// Functional browser checks. These do NOT assert reference similarity or
// substitute for manual visual review. No GIF-frame traversal takes place.
import {chromium} from '/Users/mac/outbox/web/w-motion/node_modules/playwright/index.mjs'
import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'

const browser = await chromium.launch({headless: true, channel: 'chrome', args: ['--enable-unsafe-webgpu']})
const page = await browser.newPage({viewport: {width: 1488, height: 960}})
const errors = []
await page.addInitScript(() => {
    window.gpuSubmits = 0
    const submit = GPUQueue.prototype.submit
    GPUQueue.prototype.submit = function(...args) {window.gpuSubmits++; return submit.apply(this,args)}
})
page.on('pageerror', error => errors.push(error.message))
page.on('console', message => {if (message.type() === 'error') errors.push(message.text())})
try {
    await page.goto('http://127.0.0.1:5174/?frame=1')
    await page.waitForFunction(() => document.body.dataset.ready === 'true')
    await page.locator('#next').click()
    await page.waitForFunction(() => document.body.dataset.frame === '2')
    assert.equal(await page.locator('#frame').inputValue(), '2')
    await page.screenshot({path: 'artifacts/presence/manual-frame-002.png', fullPage: true})

    await page.locator('#scene').selectOption('idle')
    await page.waitForFunction(() => window.presenceState.mode === 'idle' && window.presenceState.time > 1)
    assert.equal(await page.evaluate(() => window.presenceState.first + window.presenceState.second + window.presenceState.third), 0)
    const firstTime = await page.evaluate(() => window.presenceState.time)
    const first = await page.locator('#shader').screenshot({path: 'artifacts/presence/idle-before.png'})
    await page.waitForFunction(t => window.presenceState.time > t + 2, firstTime)
    const second = await page.locator('#shader').screenshot({path: 'artifacts/presence/idle-after.png'})
    assert.notDeepEqual(first, second, 'The new shader must keep drawing changing pixels with zero targets')

    await page.locator('#scene').selectOption('one')
    await page.waitForFunction(() => window.presenceState.first === 1)
    await page.locator('#render-scene').screenshot({path: 'artifacts/presence/one-target-live.png'})
    const bounds = await page.locator('#object-a').boundingBox()
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
    await page.mouse.down()
    await page.mouse.move(bounds.x - 90, bounds.y + 70, {steps: 8})
    await page.mouse.up()
    await page.waitForFunction(() => window.presenceState.a.x < .65)
    await page.locator('#render-scene').screenshot({path: 'artifacts/presence/target-dragged-live.png'})
    await page.locator('#object-a .remove').click()
    await page.waitForFunction(() => window.presenceState.first === 0)
    await page.locator('#pause').click()
    const pausedAt = await page.evaluate(() => window.presenceState.time)
    await page.waitForTimeout(100)
    const pausedSubmits = await page.evaluate(() => window.gpuSubmits)
    await page.waitForTimeout(350)
    assert.equal(await page.evaluate(() => window.presenceState.time), pausedAt)
    assert.equal(await page.evaluate(() => window.gpuSubmits), pausedSubmits, 'Pause must stop GPU submissions as well as the displayed clock')

    await page.locator('#scene').selectOption('two')
    await page.waitForFunction(() => window.presenceState.first + window.presenceState.second === 2)
    await page.waitForFunction(count => window.gpuSubmits > count + 3, pausedSubmits)
    await page.locator('#render-scene').screenshot({path: 'artifacts/presence/two-targets-live.png'})
    await page.locator('#scene').selectOption('three')
    await page.waitForFunction(() => window.presenceState.first + window.presenceState.second + window.presenceState.third === 3)
    await page.locator('#render-scene').screenshot({path: 'artifacts/presence/three-targets-live.png'})

    await page.setViewportSize({width: 390, height: 844})
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    await page.screenshot({path: 'artifacts/presence/mobile-controls.png', fullPage: true})

    await page.setViewportSize({width: 1488, height: 960})
    await page.goto('http://127.0.0.1:5174/?frame=65&scene=one')
    await page.waitForFunction(() => document.body.dataset.ready === 'true' && window.presenceState.mode === 'one' && window.presenceState.time > 6.8)
    assert.equal(await page.locator('#scene').inputValue(), 'one')
    await page.screenshot({path: 'artifacts/presence/live-stream-preview.png', fullPage: true})
    const flowingAt = await page.evaluate(() => window.presenceState.time)
    const flowingBefore = await page.locator('#render-scene').screenshot({path: 'artifacts/presence/live-stream-before.png'})
    await page.waitForFunction(t => window.presenceState.time > t + 1.2, flowingAt)
    const flowingAfter = await page.locator('#render-scene').screenshot({path: 'artifacts/presence/live-stream-after.png'})
    assert.notDeepEqual(flowingBefore, flowingAfter, 'The directly opened stream scene must keep rendering changing pixels')
    assert.deepEqual(errors, [])
    await writeFile('artifacts/presence/functional-checks.json', JSON.stringify({
        status: 'passed', checks: ['single-frame navigation', 'idle animation with zero targets', 'target drag updates input', 'target removal', 'pause stops GPU submissions', 'resume restarts GPU submissions', 'two and three targets render', 'mobile width', 'direct link starts animated stream', 'no browser errors'],
        fidelity: 'Not measured; these checks do not establish a visual match.',
    }, null, 2))
    console.log('PASS: frame control, idle animation, drag, removal, pause, mobile width, no browser errors. No fidelity claim.')
} finally {
    await browser.close()
}
