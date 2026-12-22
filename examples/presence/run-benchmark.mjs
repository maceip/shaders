import {chromium} from '/Users/mac/outbox/web/w-motion/node_modules/playwright/index.mjs'
import {writeFile, readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
const browser = await chromium.launch({headless:true,channel:'chrome',args:['--enable-unsafe-webgpu']})
const page = await browser.newPage({viewport:{width:1488,height:960},deviceScaleFactor:Number(process.env.BENCH_DPR || 1)})
const errors = []
page.on('pageerror',e=>errors.push(e.message))
page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
await page.route('**/reference.gif*',r=>{errors.push('Unexpected reference request');return r.abort()})
const results = []
try {
    await page.goto('http://127.0.0.1:5174/benchmark.html')
    await page.waitForFunction(()=>window.benchmarkReady)
    const cases = JSON.parse(process.env.BENCH_CASES || '[{"kind":"current","count":1},{"kind":"current","count":3}]')
    for (const config of cases) {
        const result = await page.evaluate(config=>window.measurePresence(config),config)
        results.push(result)
        console.log(JSON.stringify({...result,raw:undefined}))
        if (result.gpuPassMs.p95 > 200) {console.log('Stopped: pass exceeds 200 ms; avoid prolonged GPU monopolization.');break}
    }
    const sourceSha256=createHash('sha256').update(await readFile('packages/core/src/shaders/PresenceOrb/index.ts')).digest('hex')
    await writeFile(`artifacts/presence/benchmark-${process.env.BENCH_LABEL || 'current'}.json`,JSON.stringify({sourceSha256,browser:await browser.version(),errors,results},null,2))
    if(errors.length) throw new Error(JSON.stringify(errors))
} finally {await browser.close()}
