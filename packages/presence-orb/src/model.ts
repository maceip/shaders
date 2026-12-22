export interface Attractor {
    /** Stable application identity. Labels are display text, never identity. */
    id: string
    label: string
    /** Normalized coordinates in the scene, with y increasing downward. */
    x?: number
    y?: number
    strength?: number
    light?: number
}
export interface PositionedAttractor extends Attractor {x: number; y: number; strength: number; light: number}
export type PresenceOrbState = 'idle' | 'cloud' | 'orbiting' | 'generating'
export type OrbitMode = 'floating' | 'fixed'

export interface LifecycleTargets {
    formation: number
    energy: number
    generating: number
}

export interface SpringState {
    x: number
    y: number
    vx: number
    vy: number
    scale: number
    vScale: number
    strength: number
    vStrength: number
    response: number
    angle: number
    orbitRadius: number
    pinned: boolean
    floatPhase: number
    removing: boolean
    removeElapsed: number
}

export const MAX_ATTRACTORS = 32
export const DEFAULT_CAPACITY = 16
export const ORB_CENTER = Object.freeze({x: 0.5, y: 0.55})
export const ORB_RADIUS = 0.16
export const ORBIT_RX = 0.34
export const ORBIT_RY = 0.31
export const RETRACT_DURATION_SEC = 0.22
export const PRESENCE_STATES: readonly PresenceOrbState[] = ['idle', 'cloud', 'orbiting', 'generating']

export function validateCapacity(value: number): number {
    if (!Number.isInteger(value) || value < 1 || value > MAX_ATTRACTORS) throw new RangeError(`capacity must be 1–${MAX_ATTRACTORS}`)
    return value
}

export function validateState(value: string): PresenceOrbState {
    if (value !== 'idle' && value !== 'cloud' && value !== 'orbiting' && value !== 'generating') {
        throw new TypeError(`state must be one of ${PRESENCE_STATES.join(', ')}`)
    }
    return value
}

export function validateOrbitMode(value: string): OrbitMode {
    if (value !== 'floating' && value !== 'fixed') {
        throw new TypeError(`orbitMode must be 'floating' or 'fixed'`)
    }
    return value
}

export function stateTargets(state: PresenceOrbState): LifecycleTargets {
    switch (state) {
        case 'cloud':
            return {formation: 0, energy: 0.35, generating: 0}
        case 'idle':
            return {formation: 1, energy: 0.45, generating: 0}
        case 'orbiting':
            return {formation: 1, energy: 0.72, generating: 0}
        case 'generating':
            return {formation: 1, energy: 0.96, generating: 1}
    }
}

export function clampNormalized(value: number, min = 0.06, max = 0.94): number {
    if (!Number.isFinite(value)) return (min + max) * 0.5
    return Math.min(max, Math.max(min, value))
}

export function normalizeAttractors(items: readonly Attractor[], capacity: number): PositionedAttractor[] {
    if (items.length > capacity) throw new RangeError(`Attractor capacity is ${capacity}; received ${items.length}. No items were dropped.`)
    const ids = new Set<string>()
    return items.map((item, index) => {
        if (!item || typeof item.id !== 'string' || !item.id.trim() || ids.has(item.id)) throw new TypeError('Attractor IDs must be nonempty and unique')
        if (typeof item.label !== 'string' || !item.label.trim()) throw new TypeError('Every attractor needs a nonempty label')
        ids.add(item.id)
        const angle = (index / Math.max(items.length, 1)) * Math.PI * 2 - Math.PI / 4
        const x = item.x ?? ORB_CENTER.x + Math.cos(angle) * ORBIT_RX
        const y = item.y ?? ORB_CENTER.y + Math.sin(angle) * ORBIT_RY
        const strength = item.strength ?? 1, light = item.light ?? 1
        for (const [name, value] of Object.entries({x, y, strength, light})) {
            if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError(`${item.id}.${name} must be finite and between 0 and 1`)
        }
        return {...item, x, y, strength, light}
    })
}

/** Semi-implicit Euler spring step. Use damping = 2*sqrt(stiffness) for critical damping. */
export function stepSpring(
    value: number,
    velocity: number,
    target: number,
    stiffness: number,
    damping: number,
    dt: number,
): [number, number] {
    const clampedDt = Math.min(Math.max(dt, 0), 0.05)
    if (clampedDt === 0) return [value, velocity]
    const accel = (target - value) * stiffness - velocity * damping
    const nextVelocity = velocity + accel * clampedDt
    const nextValue = value + nextVelocity * clampedDt
    return [nextValue, nextVelocity]
}

/** Create initial spring state for an attractor; `emerge` spawns it near the orb edge. */
export function createSpringState(
    item: PositionedAttractor,
    options: {emerge?: boolean; pinned?: boolean} = {},
): SpringState {
    const dx = item.x - ORB_CENTER.x
    const dy = item.y - ORB_CENTER.y
    const angle = Math.atan2(dy, dx)
    const orbitRadius = Math.hypot(dx, dy)
    const emerge = options.emerge ?? false
    const spawnRadius = Math.min(orbitRadius, ORB_RADIUS * 0.9)
    const x = emerge ? ORB_CENTER.x + Math.cos(angle) * spawnRadius : item.x
    const y = emerge ? ORB_CENTER.y + Math.sin(angle) * spawnRadius : item.y
    return {
        x,
        y,
        vx: 0,
        vy: 0,
        scale: emerge ? 0.2 : 1,
        vScale: 0,
        strength: emerge ? 0 : item.strength,
        vStrength: 0,
        response: emerge ? 0.85 : 0,
        angle,
        orbitRadius,
        pinned: options.pinned ?? false,
        floatPhase: beamProfile(item.id).beamPhase,
        removing: false,
        removeElapsed: 0,
    }
}

/** Subtle weightless micro-bobbing/elliptical drift for floating orbit mode. */
export function floatingOffset(timeSec: number, phase: number): {dx: number; dy: number} {
    const dx = Math.cos(timeSec * 0.72 + phase) * 0.0085 + Math.sin(timeSec * 1.13 + phase * 1.7) * 0.0035
    const dy = Math.sin(timeSec * 0.85 + phase * 1.3) * 0.0095 + Math.cos(timeSec * 0.51 + phase) * 0.003
    return {dx, dy}
}

/** Pseudorandom beam identity: independent of labels, array slots and wall time. */
export function beamProfile(id: string) {
    let state = 2166136261
    for (let i = 0; i < id.length; i++) state = Math.imul(state ^ id.charCodeAt(i), 16777619)
    const random = () => {
        state = (state + 0x6D2B79F5) | 0
        let value = Math.imul(state ^ state >>> 15, 1 | state)
        value ^= value + Math.imul(value ^ value >>> 7, 61 | value)
        return ((value ^ value >>> 14) >>> 0) / 4294967296
    }
    return {beamPhase: random() * Math.PI * 2, beamRate: .25 + random() * .35,
        beamWidth: .45 + random() * 1.2, beamBend: (random() * 2 - 1) * .35,
        beamCurl: .4 + random() * 1.2}
}
