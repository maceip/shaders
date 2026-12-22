import {defineShader} from '@coreroot/std/lower'
import {wgsl} from '@coreroot/std/wgsl'
import {transformPosition} from '@coreroot/utilities/transformations'
import type {GpuShaderDefinition} from '@coreroot/gpu/contract'
import {presenceOrbSource} from './source'

export {presenceOrbSource}

/**
 * Written for this library on 2026-10-19, after 05:40 UTC.
 * The visual program below is new code. It does not compose Blob, ThinFilm,
 * LightEdge, a preset, an image texture, or the earlier Outbox implementation.
 * The library's existing definition, uniform and rendering infrastructure is used.
 */
export interface ComponentProps {
    center: {x: number; y: number}
    radius: number
    formation: number
    energy: number
    generating: number
    deformation: number
    drift: number
    vapor: number
    grain: number
    speed: number
    phase: number
    targetA: {x: number; y: number}
    targetB: {x: number; y: number}
    targetC: {x: number; y: number}
    strengthA: number
    strengthB: number
    strengthC: number
    lightA: number
    lightB: number
    lightC: number
    colorPhase: number
    surfaceGlow: number
    backgroundAlpha: number
}

export const componentDefinition: GpuShaderDefinition<ComponentProps> = defineShader<ComponentProps>({
    name: 'PresenceOrb',
    role: 'generator',
    category: 'Interactive',
    description: 'Continuously moving, volumetric optical sphere with refracted caustics, prismatic dispersion, magnetic silhouette deformation, and dual-layer energy tendrils drawn toward attractors.',
    animatedTime: {speed: 'speed'},
    props: {
        center: {default: {x: 0.47, y: 0.52}, transform: transformPosition, ui: {type: 'position', label: 'Center', group: 'Position'}},
        radius: {default: 0.16, description: 'Radius as a fraction of canvas height.', ui: {type: 'range', min: 0.01, max: 0.5, step: 0.005, label: 'Radius', group: 'Shape'}},
        formation: {default: 1, description: 'Zero is a diffuse cloud; one is a shaded sphere.', ui: {type: 'range', min: 0, max: 1, step: 0.01, label: 'Formation', group: 'Shape'}},
        energy: {default: 0, description: 'Broad surface illumination and bloom, independent of continuous idle motion.', ui: {type: 'range', min: 0, max: 1, step: 0.01, label: 'Energy', group: 'Light'}},
        generating: {default: 0, description: 'Ramps internal plasma turbulence, brightness, and inward gravitational pull during generation.', ui: {type: 'range', min: 0, max: 1, step: 0.01, label: 'Generating', group: 'Animation'}},
        deformation: {default: 1, ui: {type: 'range', min: 0, max: 2, step: 0.01, label: 'Undulation', group: 'Shape'}},
        drift: {default: 1, ui: {type: 'range', min: 0, max: 2, step: 0.01, label: 'Drift', group: 'Animation'}},
        vapor: {default: 1, ui: {type: 'range', min: 0, max: 2, step: 0.01, label: 'Vapor', group: 'Light'}},
        grain: {default: 0.025, ui: {type: 'range', min: 0, max: 0.2, step: 0.005, label: 'Grain', group: 'Light'}},
        speed: {default: 1, description: 'The orb moves even with no targets. Zero pauses its internal clock.', ui: {type: 'range', min: 0, max: 3, step: 0.05, label: 'Speed', group: 'Animation'}},
        phase: {default: 0, description: 'Seconds added to the internal clock. With speed zero this permits deterministic scrubbing.', ui: {type: 'range', min: 0, max: 60, step: 0.1, label: 'Phase', group: 'Animation'}},
        targetA: {default: {x: 0.7, y: 0.32}, transform: transformPosition, ui: {type: 'position', label: 'Target A', group: 'Targets'}},
        targetB: {default: {x: 0.23, y: 0.72}, transform: transformPosition, ui: {type: 'position', label: 'Target B', group: 'Targets'}},
        targetC: {default: {x: 0.7, y: 0.32}, transform: transformPosition, ui: {type: 'position', label: 'Target C', group: 'Targets'}},
        strengthA: {default: 0, ui: {type: 'range', min: 0, max: 1, step: 0.01, label: 'Target A strength', group: 'Targets'}},
        strengthB: {default: 0, ui: {type: 'range', min: 0, max: 1, step: 0.01, label: 'Target B strength', group: 'Targets'}},
        strengthC: {default: 0, ui: {type: 'range', min: 0, max: 1, step: 0.01, label: 'Target C strength', group: 'Targets'}},
        lightA: {default: 1, description: 'How strongly target A illuminates the surface, independent of its vapor connection.'},
        lightB: {default: 1, description: 'How strongly target B illuminates the surface, independent of its vapor connection.'},
        lightC: {default: 1, description: 'How strongly target C illuminates the surface, independent of its vapor connection.'},
        colorPhase: {default: 0, description: 'Rotation of the surface color field in radians.'},
        surfaceGlow: {default: 1, description: 'Strength of the moving surface light, independent of target illumination.'},
        backgroundAlpha: {default: 1, description: 'One renders on black; zero leaves the area around the light transparent.'},
    },
    paint: wgsl(presenceOrbSource()),
})

/** Compile a bounded dynamic layout without importing the entire shader registry. */
export function createPresenceOrbDefinition(capacity = 16): GpuShaderDefinition {
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 32) {
        throw new RangeError('PresenceOrb capacity must be an integer from 1 to 32')
    }
    const suffixes = Array.from({length: capacity}, (_, i) => String(i))
    const props: Record<string, any> = Object.fromEntries(
        Object.entries(componentDefinition.props).filter(([key]) => !/^(target|strength|light)[ABC]$/.test(key)),
    )
    props.attractorCount = {default: 0}
    for (const suffix of suffixes) {
        props['target' + suffix] = {default: {x: 0.5, y: 0.5}, transform: transformPosition}
        props['strength' + suffix] = {default: 0}
        props['light' + suffix] = {default: 1}
        props['response' + suffix] = {default: 0}
        props['scale' + suffix] = {default: 1}
        props['targetWidth' + suffix] = {default: 0}
        props['targetHeight' + suffix] = {default: 0}
        props['targetCorner' + suffix] = {default: 0}
        for (const [name, value] of Object.entries({beamPhase: Number(suffix) * 2.31, beamRate: .42, beamWidth: 1, beamBend: .08, beamCurl: 1})) props[name + suffix] = {default: value}
    }
    return defineShader({
        name: 'PresenceOrbDynamic' + capacity,
        role: 'generator',
        animatedTime: {speed: 'speed'},
        props,
        paint: wgsl(presenceOrbSource(suffixes, true)),
    })
}
