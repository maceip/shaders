import {shaderRendererGPU, createGpuUniformsMap, rootPassthrough} from 'shaders-core'
import {createPresenceOrbDefinition} from 'shaders-core/PresenceOrb'
import {
    DEFAULT_CAPACITY,
    MAX_ATTRACTORS,
    ORB_CENTER,
    PRESENCE_STATES,
    RETRACT_DURATION_SEC,
    beamProfile,
    clampNormalized,
    createSpringState,
    floatingOffset,
    normalizeAttractors,
    stateTargets,
    stepSpring,
    validateCapacity,
    validateOrbitMode,
    validateState,
} from './model.js'
import type {Attractor, OrbitMode, PositionedAttractor, PresenceOrbState, SpringState} from './model.js'
import styles from './style.css?inline'
export {DEFAULT_CAPACITY, MAX_ATTRACTORS, PRESENCE_STATES}
export type {Attractor, OrbitMode, PositionedAttractor, PresenceOrbState}

export interface PresenceOrbOptions {
    /** The heading above the orb. It never creates a stream or consumes a slot. */
    label: string
    attractors?: readonly Attractor[]
    /** Explicit simultaneous-stream budget, 1–32; default 16. */
    capacity?: number
    energy?: number
    formation?: number
    speed?: number
    /** Visual lifecycle mode: 'idle' | 'cloud' | 'orbiting' | 'generating'. */
    state?: PresenceOrbState
    /** Orbital motion style: 'floating' (gentle micro-bobbing) or 'fixed'. Default 'floating'. */
    orbitMode?: OrbitMode
    /** Enable pointer-capture drag-to-reposition on attractor pills. Default true. */
    draggable?: boolean
    paused?: boolean
    removable?: boolean
    respectReducedMotion?: boolean
    onSelect?: (attractor: PositionedAttractor) => void
    onAttractorsChange?: (attractors: PositionedAttractor[]) => void
    onError?: (reason: string) => void
}
export interface PresenceOrbInstance {
    readonly element: HTMLElement
    readonly ready: Promise<void>
    setLabel(label: string): void
    setAttractors(items: readonly Attractor[]): void
    addAttractor(item: Attractor): void
    updateAttractor(id: string, update: Partial<Omit<Attractor, 'id'>>): void
    removeAttractor(id: string): void
    getAttractors(): PositionedAttractor[]
    setAppearance(values: Partial<Pick<PresenceOrbOptions, 'energy' | 'formation' | 'speed'>>): void
    setState(state: PresenceOrbState): void
    pause(): void
    resume(): void
    retry(): Promise<void>
    destroy(): void
}

const POS_STIFFNESS = 140
const POS_DAMPING = 2 * Math.sqrt(POS_STIFFNESS)
const SCALE_STIFFNESS = 260
const SCALE_DAMPING = 20.5
const RETRACT_SCALE_STIFFNESS = 380
const RETRACT_SCALE_DAMPING = 2 * Math.sqrt(RETRACT_SCALE_STIFFNESS)
const STRENGTH_STIFFNESS = 180
const STRENGTH_DAMPING = 2 * Math.sqrt(STRENGTH_STIFFNESS)
const DRAG_THRESHOLD_PX = 5

interface ControlNodes {
    container: HTMLElement
    motion: HTMLElement
    button: HTMLButtonElement
    remove: HTMLButtonElement
}

interface RetractingEntry {
    item: PositionedAttractor
    spring: SpringState
    targetX: number
    targetY: number
    width: number
    height: number
    corner: number
}

interface DragState {
    id: string
    pointerId: number
    startClientX: number
    startClientY: number
    lastClientX: number
    lastClientY: number
    lastTime: number
    dragging: boolean
    offsetX: number
    offsetY: number
}

function numeric(name: string, value: number, max = 1): number {
    if (!Number.isFinite(value) || value < 0 || value > max) throw new RangeError(`${name} must be between 0 and ${max}`)
    return value
}
function checkedLabel(value: string): string {
    if (typeof value !== 'string' || !value.trim()) throw new TypeError('The orb label must be nonempty text')
    return value
}

/** Mount one self-contained, accessible scene. No telemetry, external assets or network requests. */
export function createPresenceOrb(host: HTMLElement, options: PresenceOrbOptions): PresenceOrbInstance {
    const capacity = validateCapacity(options.capacity ?? DEFAULT_CAPACITY)
    const orbitMode: OrbitMode = options.orbitMode !== undefined ? validateOrbitMode(options.orbitMode) : 'floating'
    const draggable = options.draggable !== false
    let labelText = checkedLabel(options.label)
    const initialRaw = options.attractors ?? []
    let items = normalizeAttractors(initialRaw, capacity)
    const autoPositionedIds = new Set<string>()
    for (const raw of initialRaw) {
        if (raw.x === undefined && raw.y === undefined) autoPositionedIds.add(raw.id)
    }

    let lifecycleState: PresenceOrbState = options.state !== undefined
        ? validateState(options.state)
        : (items.length > 0 ? 'orbiting' : 'idle')
    const baseState = options.state !== undefined ? stateTargets(lifecycleState) : null
    const targetAppearance = {
        energy: options.energy !== undefined ? numeric('energy', options.energy) : (baseState ? baseState.energy : 0.7),
        formation: options.formation !== undefined ? numeric('formation', options.formation) : (baseState ? baseState.formation : 1),
        generating: baseState ? baseState.generating : 0,
        speed: numeric('speed', options.speed ?? 1, 3),
    }
    const liveAppearance = {
        energy: targetAppearance.energy,
        formation: targetAppearance.formation,
        generating: targetAppearance.generating,
    }
    let energySurge = 0

    let disposed = false, paused = options.paused ?? false, inView = true, generation = 0
    let renderer: ReturnType<typeof shaderRendererGPU> | null = null
    let initialized = false, failed = false

    const element = document.createElement('section')
    element.className = 'presence-orb'
    element.setAttribute('aria-label', labelText)
    element.dataset.draggable = String(draggable)
    element.dataset.orbitMode = orbitMode
    element.dataset.lifecycle = lifecycleState
    const shadow = element.attachShadow({mode: 'open'})
    const style = document.createElement('style'); style.textContent = styles
    const scene = document.createElement('div'); scene.className = 'scene'; scene.setAttribute('part', 'scene')
    const canvas = document.createElement('canvas'); canvas.setAttribute('aria-hidden', 'true'); canvas.style.width = '100%'; canvas.style.height = '100%'
    const label = document.createElement('h2'); label.className = 'label'; label.setAttribute('part', 'label'); label.textContent = labelText
    const controls = document.createElement('div'); controls.className = 'attractors'; controls.setAttribute('aria-label', 'Attractors')
    const status = document.createElement('p'); status.className = 'status'; status.setAttribute('role', 'status'); status.textContent = 'Starting orb…'
    scene.append(canvas, label, controls, status); shadow.append(style, scene); host.append(element)

    const media = matchMedia('(prefers-reduced-motion: reduce)')
    const buttons = new Map<string, ControlNodes>()
    const springs = new Map<string, SpringState>()
    const retracting = new Map<string, RetractingEntry>()
    const uniformValues = new Map<string, unknown>()
    const wobbles = new Map<string, {start: number; amplitude: number; response: number}>()
    let hoveredId: string | null = null
    let dragState: DragState | null = null
    let suppressClickId: string | null = null
    let physicsFrame = 0
    let lastFrameTime = 0

    for (const item of items) {
        springs.set(item.id, createSpringState(item, {emerge: false, pinned: !autoPositionedIds.has(item.id)}))
    }

    const isReducedMotion = () => options.respectReducedMotion !== false && media.matches
    const canAnimate = () => !disposed && initialized && !failed && !paused && !document.hidden && inView && targetAppearance.speed > 0 && !isReducedMotion()

    function snapshot(): PositionedAttractor[] {
        return items.map(item => ({...item}))
    }
    const emit = () => options.onAttractorsChange?.(snapshot())
    const assertAlive = () => {if (disposed) throw new Error('PresenceOrb was destroyed')}

    function write(name: string, value: unknown) {
        if (!initialized || !renderer) return
        const previous = uniformValues.get(name)
        const vector = typeof value === 'object' && value !== null
        if (vector) {
            const p = previous as {x: number; y: number} | undefined
            const v = value as {x: number; y: number}
            if (p && Math.abs(p.x - v.x) < 1e-5 && Math.abs(p.y - v.y) < 1e-5) return
            uniformValues.set(name, {x: v.x, y: v.y})
        } else if (typeof value === 'number' && typeof previous === 'number') {
            if (Math.abs(previous - value) < 1e-5) return
            uniformValues.set(name, value)
        } else {
            if (previous === value) return
            uniformValues.set(name, value)
        }
        renderer.updateUniformValue('orb', name, value)
    }

    function measureButton(button: HTMLButtonElement): {width: number; height: number; corner: number} {
        const width = scene.clientWidth, height = scene.clientHeight
        if (!width || !height) return {width: 0, height: 0, corner: 0}
        return {
            width: button.offsetWidth / width,
            height: button.offsetHeight / height,
            corner: Math.min(24, button.offsetWidth / 2, button.offsetHeight / 2) / height,
        }
    }

    function syncTargetSizes() {
        if (disposed || !initialized) return
        const width = scene.clientWidth, height = scene.clientHeight
        if (!width || !height) return
        items.forEach((item, index) => {
            const button = buttons.get(item.id)?.button
            if (!button) return
            const m = measureButton(button)
            write(`targetWidth${index}`, m.width)
            write(`targetHeight${index}`, m.height)
            write(`targetCorner${index}`, m.corner)
        })
        let slot = items.length
        for (const entry of retracting.values()) {
            if (slot >= capacity) break
            write(`targetWidth${slot}`, entry.width)
            write(`targetHeight${slot}`, entry.height)
            write(`targetCorner${slot}`, entry.corner)
            slot++
        }
    }
    const controlObserver = new ResizeObserver(syncTargetSizes)
    controlObserver.observe(scene)

    function cleanupControl(id: string) {
        const control = buttons.get(id)
        if (control) {
            controlObserver.unobserve(control.button)
            control.container.remove()
            buttons.delete(id)
        }
        wobbles.delete(id)
        springs.delete(id)
        retracting.delete(id)
        if (hoveredId === id) hoveredId = null
        if (dragState?.id === id) dragState = null
    }

    function snapAllToTargets() {
        liveAppearance.energy = targetAppearance.energy
        liveAppearance.formation = targetAppearance.formation
        liveAppearance.generating = targetAppearance.generating
        energySurge = 0
        for (const id of [...retracting.keys()]) cleanupControl(id)
        wobbles.clear()
        for (const item of items) {
            const spring = springs.get(item.id)
            if (spring) {
                spring.x = item.x
                spring.y = item.y
                spring.vx = 0
                spring.vy = 0
                spring.scale = 1
                spring.vScale = 0
                spring.strength = item.strength
                spring.vStrength = 0
                spring.response = 0
            }
            const control = buttons.get(item.id)
            if (control) {
                control.container.style.left = `${item.x * 100}%`
                control.container.style.top = `${item.y * 100}%`
                control.motion.style.removeProperty('transform')
                control.motion.style.removeProperty('filter')
                control.motion.style.removeProperty('opacity')
            }
        }
    }

    function stopPhysicsLoop() {
        if (physicsFrame) {
            cancelAnimationFrame(physicsFrame)
            physicsFrame = 0
        }
        lastFrameTime = 0
    }

    function syncUniforms(nowSec = performance.now() / 1000) {
        const activeRetracting = Math.min(retracting.size, Math.max(0, capacity - items.length))
        write('attractorCount', items.length + activeRetracting)
        items.forEach((item, index) => {
            const spring = springs.get(item.id)
            let renderX = spring ? spring.x : item.x
            let renderY = spring ? spring.y : item.y
            if (spring && orbitMode === 'floating' && canAnimate() && dragState?.id !== item.id) {
                const drift = floatingOffset(nowSec, spring.floatPhase)
                renderX = clampNormalized(renderX + drift.dx, 0.02, 0.98)
                renderY = clampNormalized(renderY + drift.dy, 0.02, 0.98)
            }
            const scale = spring ? Math.max(0, Math.min(1.3, spring.scale)) : 1
            const strength = spring ? Math.max(0, Math.min(1, spring.strength)) : item.strength
            const wobbleResp = wobbles.get(item.id)?.response ?? 0
            const totalResp = Math.max(-1, Math.min(1, (spring?.response ?? 0) + wobbleResp))
            write(`target${index}`, {x: renderX, y: renderY})
            write(`strength${index}`, strength)
            write(`scale${index}`, scale)
            write(`light${index}`, item.light)
            write(`response${index}`, totalResp)
            for (const [name, value] of Object.entries(beamProfile(item.id))) write(`${name}${index}`, value)
        })
        let slot = items.length
        for (const entry of retracting.values()) {
            if (slot >= capacity) break
            const s = entry.spring
            write(`target${slot}`, {x: s.x, y: s.y})
            write(`strength${slot}`, Math.max(0, Math.min(1, s.strength)))
            write(`scale${slot}`, Math.max(0, Math.min(1.3, s.scale)))
            write(`light${slot}`, entry.item.light)
            write(`response${slot}`, Math.max(-1, Math.min(1, s.response)))
            write(`targetWidth${slot}`, entry.width)
            write(`targetHeight${slot}`, entry.height)
            write(`targetCorner${slot}`, entry.corner)
            for (const [name, value] of Object.entries(beamProfile(entry.item.id))) write(`${name}${slot}`, value)
            slot++
        }
        write('energy', Math.min(1, liveAppearance.energy + energySurge * 0.28))
        write('formation', liveAppearance.formation)
        write('generating', liveAppearance.generating)
    }

    function schedulePhysics() {
        if (!canAnimate()) {
            stopPhysicsLoop()
            return
        }
        if (!physicsFrame) {
            lastFrameTime = performance.now()
            physicsFrame = requestAnimationFrame(tickPhysics)
        }
    }

    function tickPhysics(now: number) {
        physicsFrame = 0
        if (!canAnimate()) {
            stopPhysicsLoop()
            return
        }
        const dt = lastFrameTime ? Math.min(Math.max((now - lastFrameTime) / 1000, 0.001), 0.05) : 1 / 60
        lastFrameTime = now
        const nowSec = now / 1000
        let needsNextFrame = (orbitMode === 'floating' && items.length > 0) || dragState !== null || hoveredId !== null

        // Smooth lifecycle uniforms & surge decay
        const stateLerp = 1 - Math.exp(-dt * 5.5)
        liveAppearance.energy += (targetAppearance.energy - liveAppearance.energy) * stateLerp
        liveAppearance.formation += (targetAppearance.formation - liveAppearance.formation) * stateLerp
        liveAppearance.generating += (targetAppearance.generating - liveAppearance.generating) * stateLerp
        if (Math.abs(liveAppearance.energy - targetAppearance.energy) > 0.001 ||
            Math.abs(liveAppearance.formation - targetAppearance.formation) > 0.001 ||
            Math.abs(liveAppearance.generating - targetAppearance.generating) > 0.001) {
            needsNextFrame = true
        } else {
            liveAppearance.energy = targetAppearance.energy
            liveAppearance.formation = targetAppearance.formation
            liveAppearance.generating = targetAppearance.generating
        }
        if (energySurge > 0.002) {
            energySurge *= Math.exp(-dt * 4.5)
            needsNextFrame = true
        } else {
            energySurge = 0
        }

        // Update wobbles
        for (const [id, w] of wobbles) {
            const elapsed = (now - w.start) / 1000
            if (elapsed >= 0.9 || !springs.has(id)) {
                wobbles.delete(id)
            } else {
                w.response = Math.sin(elapsed * 25) * Math.exp(-elapsed * 5) * w.amplitude
                needsNextFrame = true
            }
        }

        // Step active attractor springs
        const respLerp = 1 - Math.exp(-dt * 9)
        for (const item of items) {
            const spring = springs.get(item.id)
            if (!spring) continue
            const isDragged = dragState?.id === item.id && dragState.dragging
            if (!isDragged) {
                const [nx, nvx] = stepSpring(spring.x, spring.vx, item.x, POS_STIFFNESS, POS_DAMPING, dt)
                const [ny, nvy] = stepSpring(spring.y, spring.vy, item.y, POS_STIFFNESS, POS_DAMPING, dt)
                spring.x = nx; spring.vx = nvx
                spring.y = ny; spring.vy = nvy
            }
            const [nScale, nvScale] = stepSpring(spring.scale, spring.vScale, 1, SCALE_STIFFNESS, SCALE_DAMPING, dt)
            spring.scale = Math.max(0, nScale); spring.vScale = nvScale
            const [nStr, nvStr] = stepSpring(spring.strength, spring.vStrength, item.strength, STRENGTH_STIFFNESS, STRENGTH_DAMPING, dt)
            spring.strength = Math.max(0, Math.min(1, nStr)); spring.vStrength = nvStr

            const targetResp = isDragged ? 0.95 : (hoveredId === item.id ? 0.38 : 0)
            spring.response += (targetResp - spring.response) * respLerp
            if (Math.abs(spring.response - targetResp) < 0.002) spring.response = targetResp

            if (Math.abs(spring.x - item.x) > 0.0004 || Math.abs(spring.y - item.y) > 0.0004 ||
                Math.abs(spring.vx) > 0.002 || Math.abs(spring.vy) > 0.002 ||
                Math.abs(spring.scale - 1) > 0.001 || Math.abs(spring.vScale) > 0.005 ||
                Math.abs(spring.strength - item.strength) > 0.002 || Math.abs(spring.vStrength) > 0.005 ||
                Math.abs(spring.response - targetResp) > 0.002) {
                needsNextFrame = true
            }

            // Apply to DOM
            const control = buttons.get(item.id)
            if (control) {
                let renderX = spring.x, renderY = spring.y
                if (orbitMode === 'floating' && !isDragged) {
                    const drift = floatingOffset(nowSec, spring.floatPhase)
                    renderX = clampNormalized(renderX + drift.dx, 0.02, 0.98)
                    renderY = clampNormalized(renderY + drift.dy, 0.02, 0.98)
                }
                control.container.style.left = `${renderX * 100}%`
                control.container.style.top = `${renderY * 100}%`
                const wResp = wobbles.get(item.id)?.response ?? 0
                const sx = spring.scale * (1 + wResp * 0.065)
                const sy = spring.scale * (1 - wResp * 0.045)
                if (Math.abs(sx - 1) > 0.001 || Math.abs(sy - 1) > 0.001 || Math.abs(wResp) > 0.001) {
                    control.motion.style.transform = `rotate(${wResp * 7}deg) scale(${sx.toFixed(4)},${sy.toFixed(4)})`
                } else {
                    control.motion.style.removeProperty('transform')
                }
                if (Math.abs(wResp) > 0.001) {
                    control.motion.style.filter = `brightness(${1 + Math.abs(wResp) * 0.18}) hue-rotate(${wResp * 7}deg)`
                } else {
                    control.motion.style.removeProperty('filter')
                }
                if (spring.scale < 0.96) {
                    control.motion.style.opacity = String(Math.max(0, Math.min(1, spring.scale / 0.85)))
                } else {
                    control.motion.style.removeProperty('opacity')
                }
            }
        }

        // Step retracting attractors
        const finishedRetracts: string[] = []
        for (const [id, entry] of retracting) {
            const s = entry.spring
            s.removeElapsed += dt
            const [nx, nvx] = stepSpring(s.x, s.vx, entry.targetX, POS_STIFFNESS, POS_DAMPING, dt)
            const [ny, nvy] = stepSpring(s.y, s.vy, entry.targetY, POS_STIFFNESS, POS_DAMPING, dt)
            s.x = nx; s.vx = nvx; s.y = ny; s.vy = nvy
            const [nScale, nvScale] = stepSpring(s.scale, s.vScale, 0, RETRACT_SCALE_STIFFNESS, RETRACT_SCALE_DAMPING, dt)
            s.scale = Math.max(0, nScale); s.vScale = nvScale
            const [nStr, nvStr] = stepSpring(s.strength, s.vStrength, 0, RETRACT_SCALE_STIFFNESS, RETRACT_SCALE_DAMPING, dt)
            s.strength = Math.max(0, nStr); s.vStrength = nvStr
            s.response *= Math.exp(-dt * 10)

            if (s.removeElapsed >= RETRACT_DURATION_SEC || (s.scale < 0.04 && s.strength < 0.03)) {
                finishedRetracts.push(id)
            } else {
                needsNextFrame = true
                const control = buttons.get(id)
                if (control) {
                    control.container.style.left = `${s.x * 100}%`
                    control.container.style.top = `${s.y * 100}%`
                    control.motion.style.transform = `scale(${s.scale.toFixed(4)})`
                    control.motion.style.opacity = String(Math.max(0, Math.min(1, s.scale)))
                }
            }
        }
        for (const id of finishedRetracts) cleanupControl(id)

        syncUniforms(nowSec)
        if (finishedRetracts.length) syncTargetSizes()

        if (needsNextFrame) {
            physicsFrame = requestAnimationFrame(tickPhysics)
        }
    }

    function wobble(id: string, amplitude: number) {
        if (!canAnimate()) return
        wobbles.set(id, {start: performance.now(), amplitude, response: wobbles.get(id)?.response ?? 0})
        schedulePhysics()
    }

    function syncAnimation() {
        const reduced = isReducedMotion()
        if (!canAnimate()) {
            stopPhysicsLoop()
            if (reduced) snapAllToTargets()
        }
        if (!initialized || !renderer || failed) return
        write('speed', paused || reduced ? 0 : targetAppearance.speed)
        if (paused || reduced || document.hidden || !inView || targetAppearance.speed === 0) {
            renderer.stopAnimation()
        } else {
            renderer.startAnimation()
            schedulePhysics()
        }
    }

    function makeControl(id: string): ControlNodes {
        const container = document.createElement('div'); container.className = 'attractor'; container.dataset.attractorId = id; container.setAttribute('part', 'attractor')
        const motion = document.createElement('div'); motion.className = 'attractor-motion'; motion.setAttribute('part', 'attractor-motion')
        const button = document.createElement('button'); button.type = 'button'; button.className = 'target'; button.setAttribute('part', 'target')
        const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'remove'; remove.textContent = '×'; remove.setAttribute('part', 'remove')
        remove.hidden = options.removable === false
        remove.onclick = event => {
            event.stopPropagation()
            api.removeAttractor(id)
            emit()
        }
        container.onpointerenter = event => {
            if (event.pointerType !== 'touch' && event.target !== remove) {
                hoveredId = id
                wobble(id, 0.65)
            }
        }
        container.onpointerleave = () => {
            if (hoveredId === id) {
                hoveredId = null
                schedulePhysics()
            }
        }

        if (draggable) {
            button.onpointerdown = event => {
                if (event.button !== 0 && event.pointerType === 'mouse') return
                const spring = springs.get(id)
                if (!spring || retracting.has(id)) return
                const rect = scene.getBoundingClientRect()
                if (!rect.width || !rect.height) return
                const pointerX = (event.clientX - rect.left) / rect.width
                const pointerY = (event.clientY - rect.top) / rect.height
                dragState = {
                    id,
                    pointerId: event.pointerId,
                    startClientX: event.clientX,
                    startClientY: event.clientY,
                    lastClientX: event.clientX,
                    lastClientY: event.clientY,
                    lastTime: performance.now(),
                    dragging: false,
                    offsetX: spring.x - pointerX,
                    offsetY: spring.y - pointerY,
                }
                try {button.setPointerCapture(event.pointerId)} catch {}
            }
            button.onpointermove = event => {
                if (!dragState || dragState.id !== id || dragState.pointerId !== event.pointerId) return
                const dxPx = event.clientX - dragState.startClientX
                const dyPx = event.clientY - dragState.startClientY
                if (!dragState.dragging && Math.hypot(dxPx, dyPx) < DRAG_THRESHOLD_PX) return
                const spring = springs.get(id)
                const rect = scene.getBoundingClientRect()
                if (!spring || !rect.width || !rect.height) return
                if (!dragState.dragging) {
                    dragState.dragging = true
                    container.dataset.dragging = 'true'
                }
                const now = performance.now()
                const dt = Math.max((now - dragState.lastTime) / 1000, 0.004)
                const nx = clampNormalized((event.clientX - rect.left) / rect.width + dragState.offsetX, 0.06, 0.94)
                const ny = clampNormalized((event.clientY - rect.top) / rect.height + dragState.offsetY, 0.06, 0.94)
                spring.vx = (nx - spring.x) / dt
                spring.vy = (ny - spring.y) / dt
                spring.x = nx
                spring.y = ny
                spring.response = Math.min(1, Math.max(spring.response, 0.9))
                dragState.lastClientX = event.clientX
                dragState.lastClientY = event.clientY
                dragState.lastTime = now
                container.style.left = `${nx * 100}%`
                container.style.top = `${ny * 100}%`
                if (!canAnimate()) {
                    const item = items.find(entry => entry.id === id)
                    if (item) {item.x = nx; item.y = ny}
                    syncUniforms()
                } else {
                    schedulePhysics()
                }
            }
            const endDrag = (event: PointerEvent) => {
                if (!dragState || dragState.id !== id || dragState.pointerId !== event.pointerId) return
                const wasDragging = dragState.dragging
                dragState = null
                delete container.dataset.dragging
                try {if (button.hasPointerCapture(event.pointerId)) button.releasePointerCapture(event.pointerId)} catch {}
                if (wasDragging) {
                    suppressClickId = id
                    const spring = springs.get(id)
                    const item = items.find(entry => entry.id === id)
                    if (spring && item) {
                        const targetX = clampNormalized(spring.x + Math.max(-0.18, Math.min(0.18, spring.vx * 0.05)), 0.06, 0.94)
                        const targetY = clampNormalized(spring.y + Math.max(-0.18, Math.min(0.18, spring.vy * 0.05)), 0.06, 0.94)
                        item.x = targetX
                        item.y = targetY
                        autoPositionedIds.delete(id)
                        spring.pinned = true
                        spring.angle = Math.atan2(targetY - ORB_CENTER.y, targetX - ORB_CENTER.x)
                        spring.orbitRadius = Math.hypot(targetX - ORB_CENTER.x, targetY - ORB_CENTER.y)
                        emit()
                        if (canAnimate()) schedulePhysics()
                        else {snapAllToTargets(); syncUniforms()}
                    }
                }
            }
            button.onpointerup = endDrag
            button.onpointercancel = endDrag
        }

        button.onclick = () => {
            if (suppressClickId === id) {
                suppressClickId = null
                return
            }
            wobble(id, 1)
            const item = items.find(entry => entry.id === id)
            if (item) options.onSelect?.({...item})
        }
        motion.append(button, remove); container.append(motion); controls.append(container)
        const control: ControlNodes = {container, motion, button, remove}
        buttons.set(id, control)
        controlObserver.observe(button)
        return control
    }

    function renderControls() {
        const active = new Set(items.map(item => item.id))
        for (const [id] of buttons) {
            if (!active.has(id) && !retracting.has(id)) cleanupControl(id)
        }
        for (const [index, item] of items.entries()) {
            const control = buttons.get(item.id) ?? makeControl(item.id)
            delete control.container.dataset.retracting
            control.container.removeAttribute('aria-hidden')
            if (controls.children[index] !== control.container) controls.insertBefore(control.container, controls.children[index] ?? null)
            control.button.textContent = item.label
            control.button.title = item.label
            control.button.setAttribute('aria-label', item.label)
            control.button.setAttribute('aria-description', draggable
                ? 'Drag to reposition, or hover and activate to wobble and respond'
                : 'Hover or activate to wobble and respond; position is fixed')
            control.remove.setAttribute('aria-label', `Remove ${item.label}`)
            const spring = springs.get(item.id)
            const x = spring ? spring.x : item.x
            const y = spring ? spring.y : item.y
            control.container.style.left = `${x * 100}%`
            control.container.style.top = `${y * 100}%`
        }
        element.dataset.attractorCount = String(items.length)
    }

    function buildRawItems(source: readonly PositionedAttractor[]): Attractor[] {
        return source.map(item => autoPositionedIds.has(item.id)
            ? {id: item.id, label: item.label, strength: item.strength, light: item.light}
            : {...item})
    }

    function failure(reason: string) {
        if (disposed || failed) return
        failed = true; stopPhysicsLoop(); renderer?.stopAnimation(); element.dataset.state = 'unavailable'
        status.hidden = false; status.textContent = `Orb rendering unavailable: ${reason}`
        options.onError?.(reason)
    }

    async function start() {
        stopPhysicsLoop()
        const attempt = ++generation
        initialized = false; failed = false; uniformValues.clear()
        renderer?.cleanup()
        const next = shaderRendererGPU(); renderer = next
        element.dataset.state = 'loading'; status.hidden = false; status.textContent = 'Starting orb…'
        next.setOnUnavailable(reason => {if (attempt === generation) failure(reason)})
        try {
            await next.initialize({canvas})
            if (disposed || attempt !== generation) {next.cleanup(); return}
            if (next.getFailureReason()) throw new Error(next.getFailureReason()!)
            const definition = createPresenceOrbDefinition(capacity)
            const props = Object.fromEntries(Object.entries(definition.props).map(([key, config]) => [key, config.default]))
            Object.assign(props, {
                center: {x: ORB_CENTER.x, y: ORB_CENTER.y},
                radius: 0.16,
                energy: liveAppearance.energy,
                formation: liveAppearance.formation,
                generating: liveAppearance.generating,
                speed: 0,
            })
            const metadata = {blendMode: 'normal' as const, opacity: 1, renderOrder: 0}
            next.registerNode('root', rootPassthrough.fragment, null, metadata, {}, rootPassthrough)
            next.registerNode('orb', definition.fragment, 'root', metadata, createGpuUniformsMap(definition, props, 'orb'), definition)
            initialized = true
            syncUniforms()
            syncTargetSizes()
            await next.renderAndWait()
            if (disposed || attempt !== generation) return
            if (next.getFailureReason()) throw new Error(next.getFailureReason()!)
            element.dataset.state = 'ready'; status.hidden = true; syncAnimation()
        } catch (error) {
            if (disposed || attempt !== generation) return
            failure(error instanceof Error ? error.message : String(error))
        }
    }

    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
        inView = entries[0]?.isIntersecting ?? true; syncAnimation()
    })
    observer?.observe(element)
    media.addEventListener('change', syncAnimation)
    document.addEventListener('visibilitychange', syncAnimation)

    let ready: Promise<void>
    const api: PresenceOrbInstance = {
        element,
        get ready() {return ready},
        setLabel(value) {assertAlive(); labelText = checkedLabel(value); label.textContent = labelText; element.setAttribute('aria-label', labelText)},
        setAttractors(value) {
            assertAlive()
            const next = normalizeAttractors(value, capacity)
            const nextAuto = new Set<string>()
            for (const raw of value) {
                if (raw.x === undefined && raw.y === undefined) nextAuto.add(raw.id)
            }
            const prevById = new Map(items.map(item => [item.id, item]))
            const nextIds = new Set(next.map(item => item.id))
            const animate = canAnimate()
            let addedAny = false

            // Handle removed items
            for (const [id, prevItem] of prevById) {
                if (nextIds.has(id)) continue
                if (dragState?.id === id) dragState = null
                if (hoveredId === id) hoveredId = null
                const spring = springs.get(id)
                const control = buttons.get(id)
                if (animate && spring && control && next.length + retracting.size < capacity) {
                    spring.removing = true
                    spring.removeElapsed = 0
                    const measured = measureButton(control.button)
                    retracting.set(id, {
                        item: prevItem,
                        spring,
                        targetX: spring.x + (ORB_CENTER.x - spring.x) * 0.35,
                        targetY: spring.y + (ORB_CENTER.y - spring.y) * 0.35,
                        width: measured.width,
                        height: measured.height,
                        corner: measured.corner,
                    })
                    springs.delete(id)
                    control.container.dataset.retracting = 'true'
                    control.container.setAttribute('aria-hidden', 'true')
                } else {
                    cleanupControl(id)
                }
            }

            // Update autoPositionedIds
            autoPositionedIds.clear()
            for (const id of nextAuto) autoPositionedIds.add(id)

            // Handle added & updated items
            for (const item of next) {
                const pinned = !autoPositionedIds.has(item.id)
                const wasRetracting = retracting.get(item.id)
                if (wasRetracting) {
                    retracting.delete(item.id)
                    wasRetracting.spring.removing = false
                    wasRetracting.spring.removeElapsed = 0
                    wasRetracting.spring.pinned = pinned
                    springs.set(item.id, wasRetracting.spring)
                    addedAny = true
                } else if (!springs.has(item.id)) {
                    springs.set(item.id, createSpringState(item, {emerge: animate, pinned}))
                    addedAny = true
                } else {
                    const spring = springs.get(item.id)!
                    spring.pinned = pinned
                    spring.angle = Math.atan2(item.y - ORB_CENTER.y, item.x - ORB_CENTER.x)
                    spring.orbitRadius = Math.hypot(item.x - ORB_CENTER.x, item.y - ORB_CENTER.y)
                    if (!animate) {
                        spring.x = item.x; spring.y = item.y
                        spring.vx = 0; spring.vy = 0
                        spring.scale = 1; spring.vScale = 0
                        spring.strength = item.strength; spring.vStrength = 0
                        spring.response = 0
                    }
                }
            }

            if (addedAny && animate) {
                energySurge = 1
            }

            items = next
            renderControls()
            syncUniforms()
            syncTargetSizes()
            if (animate) schedulePhysics()
        },
        addAttractor(item) {
            assertAlive()
            api.setAttractors([...buildRawItems(items), item])
        },
        updateAttractor(id, update) {
            assertAlive()
            if (!items.some(item => item.id === id)) throw new Error(`Unknown attractor: ${id}`)
            if (update.x !== undefined || update.y !== undefined) autoPositionedIds.delete(id)
            const rawList = buildRawItems(items).map(item => item.id === id ? {...item, ...update, id} : item)
            api.setAttractors(rawList)
        },
        removeAttractor(id) {
            assertAlive()
            const rawList = buildRawItems(items.filter(item => item.id !== id))
            api.setAttractors(rawList)
        },
        getAttractors() {return snapshot()},
        setAppearance(values) {
            assertAlive()
            const next = {...targetAppearance}
            for (const key of ['energy', 'formation', 'speed'] as const) {
                if (values[key] !== undefined) next[key] = numeric(key, values[key]!, key === 'speed' ? 3 : 1)
            }
            Object.assign(targetAppearance, next)
            if (!canAnimate()) {
                liveAppearance.energy = targetAppearance.energy
                liveAppearance.formation = targetAppearance.formation
                syncUniforms()
            } else {
                schedulePhysics()
            }
            syncAnimation()
        },
        setState(nextState) {
            assertAlive()
            lifecycleState = validateState(nextState)
            element.dataset.lifecycle = lifecycleState
            const targets = stateTargets(lifecycleState)
            targetAppearance.formation = targets.formation
            targetAppearance.energy = targets.energy
            targetAppearance.generating = targets.generating
            if (!canAnimate()) {
                liveAppearance.formation = targets.formation
                liveAppearance.energy = targets.energy
                liveAppearance.generating = targets.generating
                syncUniforms()
            } else {
                schedulePhysics()
            }
        },
        pause() {assertAlive(); paused = true; syncAnimation()},
        resume() {assertAlive(); paused = false; syncAnimation()},
        retry() {assertAlive(); return start()},
        destroy() {
            if (disposed) return
            stopPhysicsLoop(); disposed = true; generation++
            controlObserver.disconnect(); observer?.disconnect()
            media.removeEventListener('change', syncAnimation)
            document.removeEventListener('visibilitychange', syncAnimation)
            renderer?.cleanup(); renderer = null
            buttons.clear(); springs.clear(); retracting.clear(); wobbles.clear()
            element.remove()
        },
    }
    renderControls(); ready = start()
    return api
}
