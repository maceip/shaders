// Main-thread task time for the running preview; reference GIF is never loaded.
import {chromium} from '/Users/mac/outbox/web/w-motion/node_modules/playwright/index.mjs'
import {writeFile,readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
const browser = await chromium.launch({headless:true,channel:'chrome',args:['--enable-unsafe-webgpu']})
const page = await browser.newPage({viewport:{width:1488,height:960},deviceScaleFactor:2})
const errors=[]
const scene=process.env.BENCH_SCENE || 'one'
const label=process.env.BENCH_LABEL || 'live-cpu'
const sourceSha256=createHash('sha256').update(await readFile('packages/core/src/shaders/PresenceOrb/index.ts')).digest('hex')
await page.addInitScript(()=>{
    window.gpuCounters={submits:0,writes:0}
    const submit=GPUQueue.prototype.submit, write=GPUQueue.prototype.writeBuffer
    GPUQueue.prototype.submit=function(...args){window.gpuCounters.submits++;return submit.apply(this,args)}
    GPUQueue.prototype.writeBuffer=function(...args){window.gpuCounters.writes++;return write.apply(this,args)}
})
page.on('pageerror',e=>errors.push(e.message))
await page.route('**/reference.gif*',r=>{errors.push('Unexpected GIF request');return r.abort()})
try {
    await page.goto(process.env.BENCH_BARE ? 'http://127.0.0.1:5174/bare.html' : 'http://127.0.0.1:5174/?renderOnly=1')
    await page.waitForFunction(()=>document.body.dataset.ready==='true')
    if (!process.env.BENCH_BARE) await page.locator('#scene').selectOption(scene)
    await page.waitForTimeout(2000)
    const cdp=await page.context().newCDPSession(page)
    const browserCdp=await browser.newBrowserCDPSession()
    await cdp.send('Performance.enable')
    const metric = async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(x=>[x.name,x.value]))
    await page.evaluate(()=>{
        window.benchmarkFrameIntervals=[]
        let previous=performance.now()
        window.benchmarkFrameTick=now=>{window.benchmarkFrameIntervals.push(now-previous);previous=now;window.benchmarkRaf=requestAnimationFrame(window.benchmarkFrameTick)}
        window.benchmarkRaf=requestAnimationFrame(window.benchmarkFrameTick)
    })
    const before=await metric()
    const gpuBefore=await page.evaluate(()=>({...window.gpuCounters}))
    const processesBefore=(await browserCdp.send('SystemInfo.getProcessInfo')).processInfo
    await page.waitForTimeout(10000)
    const after=await metric()
    const processesAfter=(await browserCdp.send('SystemInfo.getProcessInfo')).processInfo
    const visual=await page.evaluate(()=>{
        cancelAnimationFrame(window.benchmarkRaf)
        return {intervals:window.benchmarkFrameIntervals,canvasPixels:[document.querySelector('#shader').width,document.querySelector('#shader').height],state:window.presenceState,gpuCounters:window.gpuCounters}
    })
    const elapsed=after.Timestamp-before.Timestamp
    if (!visual.intervals || !visual.state) throw new Error('Page reloaded during measurement; run again after builds and edits finish')
    const processCpu=processesAfter.map(p=>({type:p.type,id:p.id,cpuSeconds:p.cpuTime-(processesBefore.find(q=>q.id===p.id)?.cpuTime||0)}))
    const result={sourceSha256,browser:await browser.version(),elapsedSeconds:elapsed,mainThreadBusySeconds:after.TaskDuration-before.TaskDuration,
        percentOfOneMainThread:100*(after.TaskDuration-before.TaskDuration)/elapsed,
        scriptSeconds:after.ScriptDuration-before.ScriptDuration,layoutSeconds:after.LayoutDuration-before.LayoutDuration,
        recalcStyleSeconds:after.RecalcStyleDuration-before.RecalcStyleDuration,
        rafFps:visual.intervals.length/elapsed,canvasPixels:visual.canvasPixels,dpr:2,mode:visual.state.mode,errors,
        gpuSubmitsPerSecond:(visual.gpuCounters.submits-gpuBefore.submits)/elapsed,
        gpuBufferWritesPerSecond:(visual.gpuCounters.writes-gpuBefore.writes)/elapsed,
        processCpu,chromeProcessCpuPercentOfOneCore:100*processCpu.reduce((s,p)=>s+p.cpuSeconds,0)/elapsed,
        notes:`${process.env.BENCH_BARE ? 'Bare component without controls' : 'Actual preview including controls'} in isolated headless Chrome, excluding the reference GIF. Process CPU includes this browser, renderers and GPU driver process; 100% means one CPU core, not the entire machine. RAF FPS is callback rate. GPU submits counted separately. Not GPU utilization.`}
    await writeFile(`artifacts/presence/benchmark-${label}.json`,JSON.stringify(result,null,2))
    console.log(JSON.stringify(result))
} finally {await browser.close()}
