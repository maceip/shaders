// Isolated measurement harness. No GIF, image traversal, or product changes.
import {shaderRendererGPU, createGpuUniformsMap, rootPassthrough} from '../../packages/core/dist/index.js'
import {componentDefinition, presenceOrbSource} from '../../packages/core/dist/shaders/PresenceOrb/index.js'
import {defineShader, wgsl} from '../../packages/core/dist/std/index.js'

const canvas = document.querySelector('canvas')
const status = document.querySelector('#status')
const body = presenceOrbSource()
// This variant extends ONLY the loop for a scaling experiment. It is not the
// shipping three-slot component or a claim of supported product functionality.
const extendedBody = body
    .replace('i < 3', 'i < i32(benchmarkCount)')
    .replace('clamp(weights[i], 0.0, 1.0)', '1.0')
    .replace('let destination = (targets[i] - center) * vec2f(aspect, 1.0) / unit - motion;',
        'let orbitAngle = f32(i) * 6.2831853 / max(benchmarkCount, 1.0); let destination = vec2f(cos(orbitAngle), sin(orbitAngle)) * 2.0;')
    .replaceAll('lightWeights[i]', '1.0')
const extended = defineShader({name: 'PresenceOrbLoopBenchmark', role: 'generator',
    animatedTime: componentDefinition.animatedTime,
    props: {...componentDefinition.props, benchmarkCount: {default: 1}}, paint: wgsl(extendedBody)})
const percentile = (a, p) => [...a].sort((x,y)=>x-y)[Math.min(a.length-1, Math.floor(a.length*p))]
const stats = a => ({mean:a.reduce((sum,x)=>sum+x,0)/a.length,median: percentile(a,.5), p95: percentile(a,.95), min: Math.min(...a), max: Math.max(...a)})

window.measurePresence = async ({kind = 'current', count = 1, width = 710, height = 640, samples = 90, warmups = 20}) => {
    canvas.style.width = width + 'px'; canvas.style.height = height + 'px'
    const renderer = shaderRendererGPU()
    const adapter = await navigator.gpu.requestAdapter({powerPreference:'high-performance'})
    if (!adapter || !adapter.features.has('timestamp-query')) throw new Error('Hardware GPU timestamp queries unavailable')
    const device = await adapter.requestDevice({requiredFeatures:['timestamp-query',...adapter.features.has('float32-filterable')?['float32-filterable']:[]]})
    await renderer.initialize({canvas, forceFullFrameRate: true, observeElement:false, gpu:{device,adapter}})
    renderer.stopAnimation()
    renderer.setFrameLocked(true)
    const definition = kind === 'current' ? componentDefinition : extended
    const props = Object.fromEntries(Object.entries(definition.props).map(([key,value])=>[key,value.default]))
    Object.assign(props, {strengthA: count > 0 ? 1 : 0, strengthB: count > 1 ? 1 : 0, strengthC: count > 2 ? 1 : 0, benchmarkCount: count, phase: 6})
    renderer.registerNode('root', rootPassthrough.fragment, null, {}, {}, rootPassthrough)
    renderer.registerNode('orb', definition.fragment, 'root', {}, createGpuUniformsMap(definition, props, 'orb'), definition)
    const info = adapter?.info
    if (!device.features.has('timestamp-query')) throw new Error('Hardware GPU timestamp queries unavailable; no GPU timing claim can be made')
    const querySet = device.createQuerySet({type:'timestamp',count:2})
    const resolveBuffer = device.createBuffer({size:256, usage:GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC})
    const readBuffer = device.createBuffer({size:16, usage:GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ})
    const originalCreate = device.createCommandEncoder.bind(device)
    let measuring = false, passes = 0
    device.createCommandEncoder = (...args) => {
        const encoder = originalCreate(...args)
        if (!measuring) return encoder
        const begin = encoder.beginRenderPass.bind(encoder), finish = encoder.finish.bind(encoder)
        let captured = false
        encoder.beginRenderPass = descriptor => {
            passes++; captured = true
            if (passes !== 1) throw new Error('Harness expects exactly one render pass')
            return begin({...descriptor, timestampWrites:{querySet,beginningOfPassWriteIndex:0,endOfPassWriteIndex:1}})
        }
        encoder.finish = (...finishArgs) => {
            if (captured) {
                encoder.resolveQuerySet(querySet,0,2,resolveBuffer,0)
                encoder.copyBufferToBuffer(resolveBuffer,0,readBuffer,0,16)
            }
            return finish(...finishArgs)
        }
        return encoder
    }
    const cpu = [], gpu = [], wall = []
    try {
        for (let i=0;i<warmups;i++) await renderer.renderSyntheticFrame(1/60)
        if (renderer.getFailureReason()) throw new Error(renderer.getFailureReason())
        if (canvas.width !== Math.round(width*devicePixelRatio) || canvas.height !== Math.round(height*devicePixelRatio)) throw new Error(`Unexpected buffer size ${canvas.width}×${canvas.height}`)
        for (let i=0;i<samples;i++) {
            await new Promise(requestAnimationFrame)
            measuring = true; passes = 0
            const start = performance.now()
            const pending = renderer.renderSyntheticFrame(1/60,{waitForGpu:false})
            cpu.push(performance.now()-start)
            await pending
            measuring = false
            if (passes !== 1) throw new Error('No GPU timestamped render pass observed')
            await readBuffer.mapAsync(GPUMapMode.READ)
            const values = new BigUint64Array(readBuffer.getMappedRange())
            gpu.push(Number(values[1]-values[0])/1e6)
            readBuffer.unmap()
            wall.push(performance.now()-start)
        }
        const result = {kind,count,cssSize:[width,height],pixelSize:[canvas.width,canvas.height],dpr:devicePixelRatio,samples,
            adapter:info?{vendor:info.vendor,architecture:info.architecture,device:info.device,description:info.description}:null,
            cpuSubmissionMs:stats(cpu),gpuPassMs:stats(gpu),submitAndReadbackMs:stats(wall),
            raw:{cpu,gpu},notes:'GPU hardware timestamps for one pass. CPU is JS encode/submit duration, not total browser/driver utilization. Loop variant is an experiment, not supported product targets. No GIF loaded.'}
        status.textContent = JSON.stringify({...result,raw:undefined},null,2)
        return result
    } finally {
        measuring = false; device.createCommandEncoder = originalCreate
        await device.queue.onSubmittedWorkDone()
        querySet.destroy(); resolveBuffer.destroy(); readBuffer.destroy(); renderer.cleanup(); device.destroy()
    }
}
window.benchmarkReady = true
