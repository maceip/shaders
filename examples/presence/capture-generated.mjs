// Captures our output only; never requests or processes the reference GIF.
import {chromium} from '/Users/mac/outbox/web/w-motion/node_modules/playwright/index.mjs'
const browser=await chromium.launch({headless:true,channel:'chrome',args:['--enable-unsafe-webgpu']})
const page=await browser.newPage({viewport:{width:1488,height:960},deviceScaleFactor:2})
await page.route('**/reference.gif*',()=>{throw new Error('Reference must not be requested')})
try {
    await page.goto('http://127.0.0.1:5174/?renderOnly=1')
    await page.waitForFunction(()=>document.body.dataset.ready==='true')
    await page.evaluate(t=>window.renderPresenceAt(t),Number(process.argv[2]||6.4))
    await page.waitForTimeout(500)
    await page.locator('#render-scene').screenshot({path:`artifacts/presence/${process.argv[3]||'generated'}.png`})
} finally {await browser.close()}
