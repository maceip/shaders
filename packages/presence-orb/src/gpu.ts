import {presenceOrbSource} from 'shaders-core/PresenceOrb/source'
import {ORB_CENTER, ORB_RADIUS} from './model.js'

// Minimal structural WebGPU types so @maceip/presence-orb compiles cleanly
// without requiring @webgpu/types in consumer projects.
interface GPUQueueLike {
    writeBuffer(buffer: GPUBufferLike, bufferOffset: number, data: BufferSource): void
    submit(commandBuffers: readonly unknown[]): void
    onSubmittedWorkDone(): Promise<void>
}
interface GPUBufferLike {
    destroy(): void
}
interface GPUTextureLike {
    createView(): unknown
}
interface GPUCanvasContextLike {
    configure(config: {device: GPUDeviceLike; format: string; alphaMode?: 'opaque' | 'premultiplied'}): void
    getCurrentTexture(): GPUTextureLike
    unconfigure?(): void
}
interface GPUShaderModuleLike {
    getCompilationInfo?(): Promise<{messages: readonly {type: string; message: string; lineNum?: number}[]}>
}
interface GPURenderPassEncoderLike {
    setPipeline(pipeline: unknown): void
    setBindGroup(index: number, bindGroup: unknown): void
    draw(vertexCount: number): void
    end(): void
}
interface GPUCommandEncoderLike {
    beginRenderPass(descriptor: unknown): GPURenderPassEncoderLike
    finish(): unknown
}
interface GPUDeviceLike {
    readonly queue: GPUQueueLike
    readonly limits: {readonly maxTextureDimension2D: number}
    readonly lost: Promise<{reason?: string; message?: string}>
    addEventListener(type: 'uncapturederror', listener: (event: {error?: {message?: string}}) => void): void
    createShaderModule(descriptor: {code: string}): GPUShaderModuleLike
    createRenderPipeline(descriptor: unknown): {getBindGroupLayout(index: number): unknown}
    createBuffer(descriptor: {size: number; usage: number}): GPUBufferLike
    createBindGroup(descriptor: unknown): unknown
    createCommandEncoder(): GPUCommandEncoderLike
    destroy(): void
}
interface GPUAdapterLike {
    requestDevice(): Promise<GPUDeviceLike | null>
}
interface GPULike {
    requestAdapter(): Promise<GPUAdapterLike | null>
    getPreferredCanvasFormat(): string
}

const GPU_BUFFER_USAGE_UNIFORM = 0x0040
const GPU_BUFFER_USAGE_COPY_DST = 0x0008

// Header layout (5 x vec4f = 20 floats = 80 bytes):
// u0: (viewport.x, viewport.y, aspect, time)
// u1: (center.x, center.y, radius, formation)
// u2: (energy, generating, deformation, drift)
// u3: (vapor, grain, phase, colorPhase)
// u4: (surfaceGlow, backgroundAlpha, attractorCount, 0)
const HEADER_FLOATS = 20
// Per-slot layout (4 x vec4f = 16 floats = 64 bytes):
// p0: (target.x, target.y, strength, light)
// p1: (response, scale, targetWidth, targetHeight)
// p2: (targetCorner, beamPhase, beamRate, beamWidth)
// p3: (beamBend, beamCurl, 0, 0)
const SLOT_FLOATS = 16

const GLOBAL_SCALAR_INDEX: Record<string, number> = {
    radius: 6,
    formation: 7,
    energy: 8,
    generating: 9,
    deformation: 10,
    drift: 11,
    vapor: 12,
    grain: 13,
    phase: 14,
    colorPhase: 15,
    surfaceGlow: 16,
    backgroundAlpha: 17,
    attractorCount: 18,
}

const SLOT_SCALAR_OFFSET: Record<string, number> = {
    strength: 2,
    light: 3,
    response: 4,
    scale: 5,
    targetWidth: 6,
    targetHeight: 7,
    targetCorner: 8,
    beamPhase: 9,
    beamRate: 10,
    beamWidth: 11,
    beamBend: 12,
    beamCurl: 13,
}

function buildPresenceOrbWGSL(capacity: number): string {
    const suffixes = Array.from({length: capacity}, (_, i) => String(i))
    const slotBindings = suffixes.map(s => `
    let target${s} = uni.slots[${s}].p0.xy;
    let strength${s} = uni.slots[${s}].p0.z;
    let light${s} = uni.slots[${s}].p0.w;
    let response${s} = uni.slots[${s}].p1.x;
    let scale${s} = uni.slots[${s}].p1.y;
    let targetWidth${s} = uni.slots[${s}].p1.z;
    let targetHeight${s} = uni.slots[${s}].p1.w;
    let targetCorner${s} = uni.slots[${s}].p2.x;
    let beamPhase${s} = uni.slots[${s}].p2.y;
    let beamRate${s} = uni.slots[${s}].p2.z;
    let beamWidth${s} = uni.slots[${s}].p2.w;
    let beamBend${s} = uni.slots[${s}].p3.x;
    let beamCurl${s} = uni.slots[${s}].p3.y;`).join('')

    return `
struct AttractorSlot {
    p0: vec4f,
    p1: vec4f,
    p2: vec4f,
    p3: vec4f,
};

struct Uniforms {
    u0: vec4f,
    u1: vec4f,
    u2: vec4f,
    u3: vec4f,
    u4: vec4f,
    slots: array<AttractorSlot, ${capacity}>,
};

@group(0) @binding(0) var<uniform> uni: Uniforms;

@vertex
fn vsMain(@builtin(vertex_index) idx: u32) -> @builtin(position) vec4f {
    var pos = array<vec2f, 3>(
        vec2f(-1.0, -1.0),
        vec2f(3.0, -1.0),
        vec2f(-1.0, 3.0),
    );
    return vec4f(pos[idx], 0.0, 1.0);
}

fn evalOrb(uv: vec2f, viewport: vec2f, aspect: f32, time: f32) -> vec4f {
    let center = uni.u1.xy;
    let radius = uni.u1.z;
    let formation = uni.u1.w;
    let energy = uni.u2.x;
    let generating = uni.u2.y;
    let deformation = uni.u2.z;
    let drift = uni.u2.w;
    let vapor = uni.u3.x;
    let grain = uni.u3.y;
    let phase = uni.u3.z;
    let colorPhase = uni.u3.w;
    let surfaceGlow = uni.u4.x;
    let backgroundAlpha = uni.u4.y;
    let attractorCount = uni.u4.z;${slotBindings}
${presenceOrbSource(suffixes, true)}
}

@fragment
fn fsMain(@builtin(position) fragCoord: vec4f) -> @location(0) vec4f {
    let viewport = max(uni.u0.xy, vec2f(1.0));
    let uv = fragCoord.xy / viewport;
    let out = evalOrb(uv, viewport, uni.u0.z, uni.u0.w);
    let c = max(out.rgb, vec3f(0.0));
    let srgb = select(1.055 * pow(c, vec3f(1.0 / 2.4)) - vec3f(0.055), c * 12.92, c <= vec3f(0.0031308));
    let a = clamp(out.a, 0.0, 1.0);
    return vec4f(srgb * a, a);
}
`
}

export interface DirectOrbRenderer {
    initialize(options: {canvas: HTMLCanvasElement}): Promise<void>
    setUniform(name: string, value: unknown): void
    startAnimation(): void
    stopAnimation(): void
    renderOnce(): void
    renderAndWait(): Promise<void>
    setOnUnavailable(callback: (reason: string) => void): void
    getFailureReason(): string | null
    cleanup(): void
}

export function createDirectOrbRenderer(capacity: number): DirectOrbRenderer {
    const floatCount = HEADER_FLOATS + capacity * SLOT_FLOATS
    const uniforms = new Float32Array(floatCount)

    // Initialize defaults matching PresenceOrb definition
    uniforms[0] = 1
    uniforms[1] = 1
    uniforms[2] = 1
    uniforms[3] = 0
    uniforms[4] = ORB_CENTER.x
    uniforms[5] = ORB_CENTER.y
    uniforms[6] = ORB_RADIUS
    uniforms[7] = 1      // formation
    uniforms[8] = 0.7    // energy
    uniforms[9] = 0      // generating
    uniforms[10] = 1     // deformation
    uniforms[11] = 1     // drift
    uniforms[12] = 1     // vapor
    uniforms[13] = 0.025 // grain
    uniforms[14] = 0     // phase
    uniforms[15] = 0     // colorPhase
    uniforms[16] = 1     // surfaceGlow
    uniforms[17] = 1     // backgroundAlpha
    uniforms[18] = 0     // attractorCount
    for (let i = 0; i < capacity; i++) {
        const base = HEADER_FLOATS + i * SLOT_FLOATS
        uniforms[base + 0] = 0.5
        uniforms[base + 1] = 0.5
        uniforms[base + 2] = 0          // strength
        uniforms[base + 3] = 1          // light
        uniforms[base + 4] = 0          // response
        uniforms[base + 5] = 1          // scale
        uniforms[base + 6] = 0          // targetWidth
        uniforms[base + 7] = 0          // targetHeight
        uniforms[base + 8] = 0          // targetCorner
        uniforms[base + 9] = i * 2.31   // beamPhase
        uniforms[base + 10] = 0.42      // beamRate
        uniforms[base + 11] = 1         // beamWidth
        uniforms[base + 12] = 0.08      // beamBend
        uniforms[base + 13] = 1         // beamCurl
    }

    let canvas: HTMLCanvasElement | null = null
    let context: GPUCanvasContextLike | null = null
    let device: GPUDeviceLike | null = null
    let pipeline: unknown = null
    let uniformBuffer: GPUBufferLike | null = null
    let bindGroup: unknown = null
    let resizeObserver: ResizeObserver | null = null

    let speed = 0
    let elapsedTime = 0
    let running = false
    let rafId = 0
    let lastNow = 0
    let cleanedUp = false
    let failureReason: string | null = null
    let onUnavailable: ((reason: string) => void) | null = null

    function fail(reason: string) {
        if (cleanedUp || failureReason) return
        failureReason = reason
        stopAnimation()
        onUnavailable?.(reason)
    }

    function syncCanvasSize(): boolean {
        if (!canvas || !device) return false
        const dpr = Math.min(window.devicePixelRatio || 1, 2)
        const maxDim = device.limits?.maxTextureDimension2D ?? 8192
        const cssW = canvas.clientWidth || canvas.width || 1
        const cssH = canvas.clientHeight || canvas.height || 1
        const w = Math.max(1, Math.min(maxDim, Math.round(cssW * dpr)))
        const h = Math.max(1, Math.min(maxDim, Math.round(cssH * dpr)))
        let changed = false
        if (canvas.width !== w) {canvas.width = w; changed = true}
        if (canvas.height !== h) {canvas.height = h; changed = true}
        uniforms[0] = w
        uniforms[1] = h
        uniforms[2] = w / Math.max(h, 1)
        return changed
    }

    function renderFrame() {
        if (cleanedUp || failureReason || !device || !context || !pipeline || !bindGroup || !uniformBuffer) return
        syncCanvasSize()
        uniforms[3] = elapsedTime
        try {
            device.queue.writeBuffer(uniformBuffer, 0, uniforms)
            const view = context.getCurrentTexture().createView()
            const encoder = device.createCommandEncoder()
            const pass = encoder.beginRenderPass({
                colorAttachments: [{
                    view,
                    clearValue: {r: 0, g: 0, b: 0, a: 0},
                    loadOp: 'clear',
                    storeOp: 'store',
                }],
            })
            pass.setPipeline(pipeline)
            pass.setBindGroup(0, bindGroup)
            pass.draw(3)
            pass.end()
            device.queue.submit([encoder.finish()])
        } catch (error) {
            fail(error instanceof Error ? error.message : String(error))
        }
    }

    function loop(now: number) {
        rafId = 0
        if (!running || cleanedUp || failureReason) return
        const dt = lastNow ? Math.min(Math.max((now - lastNow) / 1000, 0), 0.1) : 0
        lastNow = now
        elapsedTime += dt * speed
        renderFrame()
        if (running && !cleanedUp && !failureReason) {
            rafId = requestAnimationFrame(loop)
        }
    }

    function startAnimation() {
        if (running || cleanedUp || failureReason || !device) return
        running = true
        lastNow = performance.now()
        rafId = requestAnimationFrame(loop)
    }

    function stopAnimation() {
        running = false
        if (rafId) {
            cancelAnimationFrame(rafId)
            rafId = 0
        }
        lastNow = 0
    }

    function setUniform(name: string, value: unknown) {
        if (name === 'speed') {
            if (typeof value === 'number' && Number.isFinite(value)) speed = value
            return
        }
        if (name === 'center') {
            const v = value as {x: number; y: number}
            uniforms[4] = v.x
            uniforms[5] = v.y
            return
        }
        const globalIdx = GLOBAL_SCALAR_INDEX[name]
        if (globalIdx !== undefined) {
            uniforms[globalIdx] = Number(value)
            return
        }
        // Per-slot uniforms: target0, strength0, beamPhase0, ...
        const match = /^([a-zA-Z]+)(\d+)$/.exec(name)
        if (!match) return
        const field = match[1]
        const slot = Number(match[2])
        if (slot < 0 || slot >= capacity) return
        const base = HEADER_FLOATS + slot * SLOT_FLOATS
        if (field === 'target') {
            const v = value as {x: number; y: number}
            uniforms[base + 0] = v.x
            uniforms[base + 1] = v.y
            return
        }
        const offset = SLOT_SCALAR_OFFSET[field]
        if (offset !== undefined) {
            uniforms[base + offset] = Number(value)
        }
    }

    async function initialize(options: {canvas: HTMLCanvasElement}): Promise<void> {
        canvas = options.canvas
        const gpu = (typeof navigator !== 'undefined' ? (navigator as Navigator & {gpu?: GPULike}).gpu : undefined)
        if (!gpu) {
            const reason = 'WebGPU is not supported in this browser'
            fail(reason)
            throw new Error(reason)
        }
        const adapter = await gpu.requestAdapter()
        if (cleanedUp) return
        if (!adapter) {
            const reason = 'No WebGPU adapter available'
            fail(reason)
            throw new Error(reason)
        }
        const acquired = await adapter.requestDevice()
        if (cleanedUp) {acquired?.destroy(); return}
        if (!acquired) {
            const reason = 'Failed to acquire WebGPU device'
            fail(reason)
            throw new Error(reason)
        }
        device = acquired
        device.addEventListener('uncapturederror', event => {
            fail(event.error?.message || 'WebGPU uncaptured error')
        })
        void device.lost.then(info => {
            if (!cleanedUp && info.reason !== 'destroyed') {
                fail(info.message || 'WebGPU device lost')
            }
        })

        const ctx = canvas.getContext('webgpu') as unknown as GPUCanvasContextLike | null
        if (!ctx) {
            const reason = 'Failed to acquire WebGPU canvas context'
            fail(reason)
            throw new Error(reason)
        }
        context = ctx
        const format = gpu.getPreferredCanvasFormat()
        context.configure({device, format, alphaMode: 'premultiplied'})
        syncCanvasSize()

        const module = device.createShaderModule({code: buildPresenceOrbWGSL(capacity)})
        if (module.getCompilationInfo) {
            const info = await module.getCompilationInfo()
            if (cleanedUp) return
            const err = info.messages.find(m => m.type === 'error')
            if (err) {
                const reason = `WGSL compilation error: ${err.message}`
                fail(reason)
                throw new Error(reason)
            }
        }

        const renderPipeline = device.createRenderPipeline({
            layout: 'auto',
            vertex: {module, entryPoint: 'vsMain'},
            fragment: {module, entryPoint: 'fsMain', targets: [{format}]},
            primitive: {topology: 'triangle-list'},
        })
        pipeline = renderPipeline

        uniformBuffer = device.createBuffer({
            size: uniforms.byteLength,
            usage: GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST,
        })
        bindGroup = device.createBindGroup({
            layout: renderPipeline.getBindGroupLayout(0),
            entries: [{binding: 0, resource: {buffer: uniformBuffer}}],
        })

        if (typeof ResizeObserver !== 'undefined') {
            resizeObserver = new ResizeObserver(() => {
                if (cleanedUp || failureReason) return
                syncCanvasSize()
            })
            resizeObserver.observe(canvas)
        }
    }

    async function renderAndWait(): Promise<void> {
        if (cleanedUp || failureReason || !device) return
        renderFrame()
        await device.queue.onSubmittedWorkDone()
    }

    function cleanup() {
        if (cleanedUp) return
        cleanedUp = true
        stopAnimation()
        resizeObserver?.disconnect()
        resizeObserver = null
        try {uniformBuffer?.destroy()} catch {}
        uniformBuffer = null
        try {context?.unconfigure?.()} catch {}
        context = null
        try {device?.destroy()} catch {}
        device = null
        pipeline = null
        bindGroup = null
        canvas = null
    }

    return {
        initialize,
        setUniform,
        startAnimation,
        stopAnimation,
        renderOnce: renderFrame,
        renderAndWait,
        setOnUnavailable(callback) {onUnavailable = callback},
        getFailureReason() {return failureReason},
        cleanup,
    }
}
