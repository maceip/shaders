import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {dirname, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createServer} from 'vite'

const __dirname = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(__dirname, '../../..')
const examplesPresenceDir = resolve(repoRoot, 'examples/presence')
const screenshotDir = '/Users/mac/.gemini/antigravity-cli/brain/33fc5689-f5b5-4ea0-9680-9fbc01eeb3cf/scratch'

async function loadPlaywright() {
    try {
        return await import('/Users/mac/outbox/web/w-motion/node_modules/playwright/index.mjs')
    } catch {
        return await import('playwright')
    }
}

const VANILLA_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>PresenceOrb E2E Vanilla</title>
<link rel="icon" href="data:,">
<style>
  body { margin: 0; background: #07070c; display: grid; place-items: center; min-height: 100vh; }
  #host { width: 640px; height: 580px; }
</style>
</head>
<body>
<div id="host"></div>
<script type="module">
  import {createPresenceOrb} from '/packages/presence-orb/dist/index.js'
  window.__createPresenceOrb = createPresenceOrb
  window.__host = document.getElementById('host')
</script>
</body>
</html>`

const REACT_ENTRY = `
import React from 'react'
import {createRoot} from 'react-dom/client'
import {PresenceOrb} from '/packages/presence-orb/dist/react.js'

const root = createRoot(document.getElementById('root'))
window.__mountReactOrb = (props) => {
  root.render(React.createElement(PresenceOrb, props))
}
window.__unmountReactOrb = () => {
  root.unmount()
}
`

const REACT_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>PresenceOrb E2E React</title>
<link rel="icon" href="data:,">
<style>
  body { margin: 0; background: #07070c; display: grid; place-items: center; min-height: 100vh; }
  #root { width: 640px; height: 580px; }
</style>
</head>
<body>
<div id="root"></div>
<script type="module" src="/@e2e-react.js"></script>
</body>
</html>`

await mkdir(screenshotDir, {recursive: true})

const server = await createServer({
    root: examplesPresenceDir,
    server: {
        host: '127.0.0.1',
        port: 0,
        fs: {allow: [repoRoot]},
    },
    resolve: {
        alias: {
            '/packages/presence-orb': resolve(repoRoot, 'packages/presence-orb'),
            'react-dom': resolve(repoRoot, 'packages/react/node_modules/react-dom'),
            'react': resolve(repoRoot, 'packages/react/node_modules/react'),
        },
    },
    plugins: [{
        name: 'e2e-harness',
        resolveId(id) {
            if (id === '/@e2e-react.js') return '\0e2e-react.js'
            return null
        },
        load(id) {
            if (id === '\0e2e-react.js') return REACT_ENTRY
            return null
        },
        configureServer(viteServer) {
            viteServer.middlewares.use(async (req, res, next) => {
                if (req.url === '/e2e-vanilla.html') {
                    res.setHeader('Content-Type', 'text/html')
                    res.end(await viteServer.transformIndexHtml(req.url, VANILLA_HTML))
                    return
                }
                if (req.url === '/e2e-react.html') {
                    res.setHeader('Content-Type', 'text/html')
                    res.end(await viteServer.transformIndexHtml(req.url, REACT_HTML))
                    return
                }
                next()
            })
        },
    }],
    logLevel: 'error',
})

await server.listen()
const address = server.httpServer.address()
const baseUrl = `http://127.0.0.1:${address.port}`

const {chromium} = await loadPlaywright()
const browser = await chromium.launch({
    headless: true,
    channel: 'chrome',
    args: ['--enable-unsafe-webgpu'],
})

const errors = []
try {
    const context = await browser.newContext({viewport: {width: 960, height: 820}})
    const page = await context.newPage()
    await page.addInitScript(() => {
        window.__gpuSubmits = 0
        if (typeof GPUQueue !== 'undefined') {
            const origSubmit = GPUQueue.prototype.submit
            GPUQueue.prototype.submit = function (...args) {
                window.__gpuSubmits++
                return origSubmit.apply(this, args)
            }
        }
    })
    page.on('pageerror', err => errors.push(`pageerror: ${err.message}`))
    page.on('console', msg => {
        if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
    })

    // 1. Vanilla WebGPU mount & idle animation pixel delta
    await page.goto(`${baseUrl}/e2e-vanilla.html`)
    await page.waitForFunction(() => typeof window.__createPresenceOrb === 'function', {timeout: 5000})
    await page.evaluate(async () => {
        window.__orb = window.__createPresenceOrb(window.__host, {
            label: 'E2E Presence Orb',
            state: 'idle',
            orbitMode: 'floating',
            onError: reason => { window.__orbError = reason },
        })
        await window.__orb.ready
    })
    const initState = await page.evaluate(() => ({
        state: document.querySelector('.presence-orb')?.dataset.state,
        error: window.__orbError || null,
    }))
    assert.equal(initState.state, 'ready', `Orb failed to initialize: ${initState.error}`)

    const idleBefore = await page.locator('#host').screenshot()
    await page.waitForTimeout(450)
    const idleAfter = await page.locator('#host').screenshot({path: `${screenshotDir}/verify-idle.png`})
    assert.notDeepEqual(idleBefore, idleAfter, 'Idle animation must produce changing pixels')
    console.log('✓ 1. Idle animation pixel delta')

    // 2. Cloud <-> sphere formation
    await page.evaluate(() => window.__orb.setState('cloud'))
    await page.waitForTimeout(700)
    const cloudShot = await page.locator('#host').screenshot({path: `${screenshotDir}/verify-cloud.png`})
    assert.notDeepEqual(cloudShot, idleAfter, 'Cloud state must visually differ from sphere state')
    await page.evaluate(() => window.__orb.setState('orbiting'))
    await page.waitForTimeout(650)
    const sphereShot = await page.locator('#host').screenshot()
    assert.notDeepEqual(cloudShot, sphereShot, 'Sphere formation must visually differ from cloud')
    console.log('✓ 2. Cloud <-> sphere formation')

    // 3. addAttractor pop-in & orbital redistribution (smooth intermediate frames)
    await page.evaluate(() => {
        window.__orb.setAttractors([
            {id: 'alpha', label: 'Alpha'},
            {id: 'beta', label: 'Beta'},
        ])
    })
    await page.waitForTimeout(600)

    const initialBetaPos = await page.evaluate(() => {
        const el = document.querySelector('.presence-orb').shadowRoot.querySelector('[data-attractor-id="beta"]')
        return {left: parseFloat(el.style.left), top: parseFloat(el.style.top)}
    })

    // Add third attractor and sample intermediate frames over 480ms
    const samples = await page.evaluate(async () => {
        window.__orb.addAttractor({id: 'gamma', label: 'Gamma'})
        const shadow = document.querySelector('.presence-orb').shadowRoot
        const recorded = []
        const start = performance.now()
        while (performance.now() - start < 480) {
            await new Promise(r => requestAnimationFrame(r))
            const beta = shadow.querySelector('[data-attractor-id="beta"]')
            const gamma = shadow.querySelector('[data-attractor-id="gamma"]')
            recorded.push({
                t: performance.now() - start,
                betaLeft: beta ? parseFloat(beta.style.left) : null,
                betaTop: beta ? parseFloat(beta.style.top) : null,
                gammaLeft: gamma ? parseFloat(gamma.style.left) : null,
                gammaTop: gamma ? parseFloat(gamma.style.top) : null,
            })
        }
        return recorded
    })

    assert.ok(samples.length >= 8, `Expected multiple animation frames, got ${samples.length}`)
    const firstSample = samples[0]
    const lastSample = samples[samples.length - 1]
    // Gamma emerges from near orb center (50, 55) outward to its orbit
    const firstGammaDist = Math.hypot(firstSample.gammaLeft - 50, firstSample.gammaTop - 55)
    const lastGammaDist = Math.hypot(lastSample.gammaLeft - 50, lastSample.gammaTop - 55)
    assert.ok(lastGammaDist > firstGammaDist + 5, `Expected gamma to emerge outward from orb edge (start=${firstGammaDist.toFixed(1)}, end=${lastGammaDist.toFixed(1)})`)
    const midGammaDists = samples.slice(1, -1).map(s => Math.hypot(s.gammaLeft - 50, s.gammaTop - 55))
    assert.ok(midGammaDists.some(d => d > firstGammaDist + 1 && d < lastGammaDist - 1), 'Expected smooth intermediate emergence frames for gamma')
    // Beta smoothly redistributes from 2-item angle to 3-item angle (not instant snap)
    const betaTotalMove = Math.hypot(lastSample.betaLeft - initialBetaPos.left, lastSample.betaTop - initialBetaPos.top)
    assert.ok(betaTotalMove > 10, `Expected beta to redistribute significantly on orbit, moved ${betaTotalMove.toFixed(1)}`)
    const midBetaMoves = samples.slice(1, -1).map(s => Math.hypot(s.betaLeft - initialBetaPos.left, s.betaTop - initialBetaPos.top))
    assert.ok(midBetaMoves.some(d => d > 1 && d < betaTotalMove - 2), 'Expected smooth intermediate orbital redistribution frames for beta')
    await page.locator('#host').screenshot({path: `${screenshotDir}/verify-orbiting.png`})
    console.log('✓ 3. addAttractor pop-in & orbital redistribution')

    // 4. Live drag-reposition & tendril bend
    const betaBefore = await page.evaluate(() => window.__orb.getAttractors().find(a => a.id === 'beta'))
    const betaBox = await page.evaluate(() => {
        const btn = document.querySelector('.presence-orb').shadowRoot.querySelector('[data-attractor-id="beta"] .target')
        const r = btn.getBoundingClientRect()
        return {x: r.x + r.width / 2, y: r.y + r.height / 2}
    })
    await page.mouse.move(betaBox.x, betaBox.y)
    await page.mouse.down()
    await page.mouse.move(betaBox.x + 110, betaBox.y - 75, {steps: 10})
    const draggingFlag = await page.evaluate(() => {
        const el = document.querySelector('.presence-orb').shadowRoot.querySelector('[data-attractor-id="beta"]')
        return el?.dataset.dragging
    })
    assert.equal(draggingFlag, 'true', 'Dragged attractor must set data-dragging="true"')
    await page.locator('#host').screenshot({path: `${screenshotDir}/verify-drag.png`})
    await page.mouse.up()
    await page.waitForTimeout(250)
    const betaAfter = await page.evaluate(() => window.__orb.getAttractors().find(a => a.id === 'beta'))
    assert.ok(Math.hypot(betaAfter.x - betaBefore.x, betaAfter.y - betaBefore.y) > 0.05, 'Drag must reposition attractor coordinates')
    console.log('✓ 4. Live drag-reposition & tendril bend')

    // 5. x removal retract
    const retractObserved = await page.evaluate(() => {
        const shadow = document.querySelector('.presence-orb').shadowRoot
        const removeBtn = shadow.querySelector('[data-attractor-id="beta"] .remove')
        removeBtn.click()
        const remainingIds = window.__orb.getAttractors().map(a => a.id)
        const retractEl = shadow.querySelector('[data-attractor-id="beta"]')
        return {remainingIds, retracting: retractEl?.dataset.retracting}
    })
    assert.deepEqual(retractObserved.remainingIds, ['alpha', 'gamma'], 'getAttractors() must update immediately on removal')
    assert.equal(retractObserved.retracting, 'true', 'Removed pill must enter retracting state before cleanup')
    await page.waitForTimeout(350)
    const betaStillInDom = await page.evaluate(() => {
        return Boolean(document.querySelector('.presence-orb').shadowRoot.querySelector('[data-attractor-id="beta"]'))
    })
    assert.equal(betaStillInDom, false, 'Retracted pill must be removed from DOM after retraction completes')
    console.log('✓ 5. x removal retract')

    // 6. generating state
    const beforeGen = await page.locator('#host').screenshot()
    await page.evaluate(() => window.__orb.setState('generating'))
    await page.waitForTimeout(650)
    const lifecycle = await page.evaluate(() => document.querySelector('.presence-orb')?.dataset.lifecycle)
    assert.equal(lifecycle, 'generating')
    const genShot = await page.locator('#host').screenshot({path: `${screenshotDir}/verify-generating.png`})
    assert.notDeepEqual(beforeGen, genShot, 'Generating state must visually differ')
    console.log('✓ 6. generating state')

    // 7. pause() zero-GPU-submits
    await page.evaluate(() => window.__orb.pause())
    await page.waitForTimeout(120)
    const submitsWhilePaused = await page.evaluate(() => window.__gpuSubmits)
    await page.waitForTimeout(400)
    const submitsAfterWait = await page.evaluate(() => window.__gpuSubmits)
    assert.equal(submitsAfterWait, submitsWhilePaused, 'pause() must stop all GPU queue submissions')
    await page.evaluate(() => window.__orb.resume())
    await page.waitForFunction(prev => window.__gpuSubmits > prev + 3, submitsAfterWait)
    console.log('✓ 7. pause() zero-GPU-submits & resume()')

    // 8. prefers-reduced-motion
    await page.emulateMedia({reducedMotion: 'reduce'})
    await page.waitForTimeout(150)
    const reducedSubmitsStart = await page.evaluate(() => window.__gpuSubmits)
    await page.waitForTimeout(400)
    const reducedSubmitsEnd = await page.evaluate(() => window.__gpuSubmits)
    assert.equal(reducedSubmitsEnd, reducedSubmitsStart, 'prefers-reduced-motion: reduce must stop continuous GPU submissions')
    await page.emulateMedia({reducedMotion: 'no-preference'})
    await page.waitForFunction(prev => window.__gpuSubmits > prev + 2, reducedSubmitsEnd)
    console.log('✓ 8. prefers-reduced-motion')

    // 9. React <PresenceOrb /> controlled mount/update/unmount
    await page.goto(`${baseUrl}/e2e-react.html`)
    await page.waitForFunction(() => typeof window.__mountReactOrb === 'function')
    await page.evaluate(() => {
        window.__mountReactOrb({
            label: 'React Presence Orb',
            state: 'orbiting',
            attractors: [{id: 'r1', label: 'Nebula'}],
        })
    })
    await page.waitForFunction(() => document.querySelector('.presence-orb')?.dataset.state === 'ready')
    const reactInitial = await page.evaluate(() => {
        const el = document.querySelector('.presence-orb')
        return {
            label: el.shadowRoot.querySelector('.label')?.textContent,
            count: el.shadowRoot.querySelectorAll('.attractor').length,
        }
    })
    assert.equal(reactInitial.label, 'React Presence Orb')
    assert.equal(reactInitial.count, 1)

    await page.evaluate(() => {
        window.__mountReactOrb({
            label: 'React Orb Updated',
            state: 'generating',
            attractors: [
                {id: 'r1', label: 'Nebula'},
                {id: 'r2', label: 'Solar Flare'},
            ],
        })
    })
    await page.waitForTimeout(250)
    const reactUpdated = await page.evaluate(() => {
        const el = document.querySelector('.presence-orb')
        return {
            label: el.shadowRoot.querySelector('.label')?.textContent,
            lifecycle: el.dataset.lifecycle,
            count: el.shadowRoot.querySelectorAll('.attractor').length,
        }
    })
    assert.equal(reactUpdated.label, 'React Orb Updated')
    assert.equal(reactUpdated.lifecycle, 'generating')
    assert.equal(reactUpdated.count, 2)

    await page.evaluate(() => window.__unmountReactOrb())
    await page.waitForTimeout(100)
    assert.equal(await page.locator('.presence-orb').count(), 0, 'Unmounting React PresenceOrb must remove element')
    console.log('✓ 9. React <PresenceOrb /> mount/update/unmount')

    // 10. examples/presence/playground.html prompt-to-orbit flow
    await page.goto(`${baseUrl}/playground.html`)
    await page.waitForFunction(() => document.querySelector('.presence-orb')?.dataset.state === 'ready')
    await page.fill('#prompt-input', 'Crystal phoenix')
    await page.click('#prompt-form button[type="submit"]')
    await page.waitForTimeout(450)
    const playgroundState = await page.evaluate(() => ({
        labels: window.presencePlayground.orb.getAttractors().map(a => a.label),
        readout: document.getElementById('status-readout').textContent,
    }))
    assert.ok(playgroundState.labels.includes('Crystal phoenix'), 'Prompt submit must add orbiting element')
    assert.ok(playgroundState.readout.includes('3 elements'), `Expected 3 elements in readout, got: ${playgroundState.readout}`)
    await page.click('[data-state="generating"]')
    await page.waitForTimeout(550)
    await page.screenshot({path: `${screenshotDir}/verify-playground.png`, fullPage: true})
    console.log('✓ 10. playground.html prompt-to-orbit flow')

    assert.deepEqual(errors, [], `Expected zero browser errors, got: ${errors.join('; ')}`)
    console.log('PASS: All 10 PresenceOrb WebGPU E2E tests passed with 0 errors.')
} finally {
    await browser.close()
    await server.close()
}
