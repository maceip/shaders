import {defineShader} from '@coreroot/std/lower'
import {wgsl} from '@coreroot/std/wgsl'
import {transformPosition} from '@coreroot/utilities/transformations'
import type {GpuShaderDefinition} from '@coreroot/gpu/contract'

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

/** Shared visual program; only the uniform slot declarations vary by capacity. */
export function presenceOrbSource(suffixes: readonly string[] = ['A', 'B', 'C'], dynamic = false): string {
    // Fixed-slot shader callers also get distinct profiles. The packaged
    // component supplies profiles seeded by stable record IDs instead of slots.
    const beamDefaults: Record<string, (index: number) => number> = {
        beamPhase: i => ((i * .618034 + .193) % 1) * 6.283185,
        beamRate: i => .25 + ((i * .381966 + .41) % 1) * .35,
        beamWidth: i => .45 + ((i * .754878 + .21) % 1) * 1.2,
        beamBend: i => (((i * .56984 + .73) % 1) * 2 - 1) * .35,
        beamCurl: i => .4 + ((i * .43829 + .32) % 1) * 1.2,
    }
    const loopCount = dynamic ? `min(i32(attractorCount), ${suffixes.length})` : `${suffixes.length}`
    return String.raw`
        let t = time + phase;
        let solid = clamp(formation, 0.0, 1.0);
        let power = clamp(energy, 0.0, 1.0);
        let gen = clamp(generating, 0.0, 1.0);
        let unit = max(radius, 0.0001);
        let motion = vec2f(sin(t * 0.53) + 0.4 * sin(t * 0.93), cos(t * 0.47) - 0.4 * sin(t * 0.7)) * 0.055 * drift * (1.0 - gen * 0.35);
        let q0 = (uv - center) * vec2f(aspect, 1.0) / unit - motion;
        let q = q0 * vec2f(1.0, 1.0 - 0.035 * cos(t * 0.53) * deformation);
        let angle = atan2(q.y, q.x);
        let distance = length(q);
        let qDir = select(vec2f(1.0, 0.0), q / distance, distance > 0.0001);

        let targets = array<vec2f, ${suffixes.length}>(${suffixes.map(s => 'target' + s).join(', ')});
        let weights = array<f32, ${suffixes.length}>(${suffixes.map(s => 'strength' + s).join(', ')});
        let lightWeights = array<f32, ${suffixes.length}>(${suffixes.map(s => 'light' + s).join(', ')});
        ${dynamic ? `let responses = array<f32, ${suffixes.length}>(${suffixes.map(s => 'response' + s).join(', ')});
        let scales = array<f32, ${suffixes.length}>(${suffixes.map(s => 'scale' + s).join(', ')});` : ''}
        ${Object.entries(beamDefaults).map(([name, value]) => `let ${name}s = array<f32, ${suffixes.length}>(${suffixes.map((s, i) => dynamic ? name + s : value(i).toFixed(6)).join(', ')});`).join('\n')}
        ${dynamic ? `let targetSizes = array<vec2f, ${suffixes.length}>(${suffixes.map(s => `vec2f(targetWidth${s}, targetHeight${s})`).join(', ')});
        let targetCorners = array<f32, ${suffixes.length}>(${suffixes.map(s => 'targetCorner' + s).join(', ')});` : ''}

        // Magnetic silhouette bulge: active attractors physically pull and deform
        // the orb boundary toward them, intensifying with response and generating.
        var magneticBulge = 0.0;
        let activeCount = ${loopCount};
        if (solid > 0.0) {
            for (var i = 0; i < activeCount; i++) {
                let bResp = ${dynamic ? 'clamp(responses[i], -1.0, 1.0)' : '0.0'};
                let bScale = ${dynamic ? 'clamp(scales[i], 0.0, 1.3)' : '1.0'};
                let bWeight = clamp(weights[i], 0.0, 1.0) * clamp(bScale, 0.0, 1.25);
                if (bWeight <= 0.0001) { continue; }
                let bDest = (targets[i] - center) * vec2f(aspect, 1.0) / unit - motion;
                let bLen = length(bDest);
                if (bLen <= 0.001) { continue; }
                let bDir = bDest / bLen;
                let bFacing = max(0.0, dot(qDir, bDir));
                let responseBoost = 1.0 + abs(bResp) * 1.15 + max(bResp, 0.0) * 0.45 + gen * 0.35;
                let proximity = clamp(2.5 / max(bLen, 1.05), 0.55, 1.55);
                magneticBulge += bWeight * pow(bFacing, 4.0) * 0.135 * responseBoost * proximity;
            }
        }

        let tFlow = t * (1.0 + gen * 0.90);
        let distortion = deformation * (
            0.040 * sin(2.0 * angle + tFlow * 1.40)
            + 0.023 * cos(3.0 * angle - tFlow * 0.86)
            + 0.012 * sin(angle + tFlow * 0.91)
            + gen * 0.026 * sin(5.0 * angle - t * 3.4)
        );
        let genPull = -gen * (0.042 + 0.024 * sin(t * 4.2));
        let bodyRadius = 1.0 + distortion + 0.009 * sin(t * 1.3) + genPull + min(magneticBulge, 0.28) * solid;
        let signedDistance = distance - bodyRadius;
        let edgeSoftness = 0.020 + (1.0 - solid) * 0.24;
        let coverage = 1.0 - smoothstep(-edgeSoftness, edgeSoftness, signedDistance);
        let radial = min(distance / max(bodyRadius, 0.01), 1.0);
        let depth = sqrt(max(0.0, 1.0 - radial * radial));

        // Continuously rotating optical coordinate on the deformed convex sphere.
        let surface = normalize(vec3f(q / max(bodyRadius, 0.01), depth + 0.001));
        let rotation = t * (0.21 + gen * 0.38);
        let cRot = cos(rotation);
        let sRot = sin(rotation);
        let material = vec3f(surface.x * cRot + surface.z * sRot, surface.y, surface.z * cRot - surface.x * sRot);
        let curls = sin(material.x * 3.8 + material.y * 2.1 + tFlow * 0.36) * cos(material.y * 3.2 - material.z * 2.7 - tFlow * 0.21);

        // Rich volumetric caustic palette: magenta, electric cyan, solar amber, soft violet.
        let pink = vec3f(0.96, 0.24, 0.58);
        let cyan = vec3f(0.18, 0.78, 1.0);
        let amber = vec3f(1.0, 0.60, 0.18);
        let violet = vec3f(0.48, 0.30, 0.90);
        let spectralPhase = angle + colorPhase - 0.25 * sin(tFlow * 0.43) + 0.42 * curls + depth * 0.32 * sin(tFlow * 0.7 + angle * 2.0);
        let hueA = 0.5 + 0.5 * sin(spectralPhase + 2.3 + 0.32 * sin(tFlow * 0.62));
        let hueB = 0.5 + 0.5 * sin(spectralPhase + 0.3 + 0.28 * cos(tFlow * 0.52));
        let spectrum = mix(mix(pink, cyan, pow(hueA, 2.0)), amber, pow(hueB, 5.0) * 0.85);

        // Unformed cloud state: luminous advected volumetric lobes.
        var cloud = vec3f(0.0);
        if (solid < 1.0) {
            let cloudQ = q * 0.82 + vec2f(0.11 * sin(tFlow * 0.41 + q.y), 0.10 * cos(tFlow * 0.33 + q.x));
            let cloudA = cloudQ - vec2f(-0.50 + 0.12 * sin(tFlow * 0.25), 0.26);
            let cloudB = cloudQ - vec2f(0.37, 0.32 + 0.12 * cos(tFlow * 0.29));
            let cloudC = cloudQ - vec2f(0.0, -0.53);
            let cloudD = cloudQ - vec2f(-0.30, 0.80);
            cloud = vec3f(0.24, 0.12, 0.04) * exp(-dot(cloudA, cloudA) * 1.35)
                + vec3f(0.04, 0.16, 0.22) * exp(-dot(cloudB, cloudB) * 1.3)
                + vec3f(0.22, 0.06, 0.26) * exp(-dot(cloudC, cloudC) * 1.25)
                + vec3f(0.11, 0.09, 0.04) * exp(-dot(cloudD, cloudD) * 1.4);
        }

        var directedLight = vec3f(0.0);
        var plumes = vec3f(0.0);
        var broadGlow = vec3f(0.0);
        var depletion = 0.0;
        var liftedLight = vec3f(0.0);
        ${dynamic ? 'var targetPaint = vec4f(0.0);' : ''}

        // Evaluate active analytic energy tendrils, surface extraction swirls,
        // contact-absorption halos, and frosted glass pill SDFs on the GPU.
        for (var i = 0; i < activeCount; i++) {
            let response = ${dynamic ? 'clamp(responses[i], -1.0, 1.0)' : '0.0'};
            let scaleFactor = ${dynamic ? 'clamp(scales[i], 0.0, 1.3)' : '1.0'};
            let weight = clamp(weights[i], 0.0, 1.0) * clamp(scaleFactor, 0.0, 1.25) * (1.0 + abs(response) * 0.35);
            ${dynamic ? '' : 'if (weight <= 0.0001) { continue; }'}
            let beamPhase = beamPhases[i];
            let beamRate = beamRates[i];
            let beamWidth = beamWidths[i];
            let beamBend = beamBends[i];
            let beamCurl = beamCurls[i];
            let destination = (targets[i] - center) * vec2f(aspect, 1.0) / unit - motion;
            let rawDestLen = length(destination);
            let targetDistance = max(rawDestLen, 1.1);
            let direction = destination / max(rawDestLen, 0.001);
            let perpendicular = vec2f(-direction.y, direction.x);
            let along = dot(q, direction);
            let across = dot(q, perpendicular);
            let hue = pow(0.5 + 0.5 * sin(t * (0.75 + beamRate * 0.45) + beamPhase - 0.46), 5.0);
            let redShift = 0.5 + 0.5 * sin(t * 1.9 + beamPhase);
            let warmLight = mix(vec3f(0.97, 0.45, 0.92), vec3f(0.96, 0.24, 0.45), redShift * 0.55);
            let sourceAngle = atan2(direction.y, direction.x) + response * 0.18 + colorPhase - 0.25 * sin(tFlow * 0.43);
            let sourceBlue = 0.5 + 0.5 * sin(sourceAngle + 2.3 + 0.32 * sin(tFlow * 0.62));
            let sourceAmber = 0.5 + 0.5 * sin(sourceAngle + 0.3 + 0.28 * cos(tFlow * 0.52));
            let energizedColor = mix(mix(pink, cyan, pow(sourceBlue, 2.0)), amber, pow(sourceAmber, 5.0) * 0.85);
            let targetColor = mix(mix(warmLight, cyan, hue), energizedColor, clamp(power + gen * 0.5, 0.0, 1.0));
            ${dynamic ? `// Frosted glass pill SDF with directional orb-facing inner-bevel specular
            // highlight, soft glass tint, and per-attractor scale for pop-in/retract.
            let halfSize = targetSizes[i] * vec2f(aspect, 1.0) / (2.0 * unit) * scaleFactor;
            if (halfSize.x > 0.001 && halfSize.y > 0.001 && scaleFactor > 0.01) {
                let pillPoint = (uv - targets[i]) * vec2f(aspect, 1.0) / unit;
                let pillRot = response * 0.12217305;
                let cPill = cos(pillRot);
                let sPill = sin(pillRot);
                let local = vec2f(cPill * pillPoint.x + sPill * pillPoint.y,
                    -sPill * pillPoint.x + cPill * pillPoint.y)
                    / vec2f(1.0 + response * 0.065, 1.0 - response * 0.045);
                let corner = min((targetCorners[i] / unit) * scaleFactor, min(halfSize.x, halfSize.y));
                let rounded = abs(local) - halfSize + vec2f(corner);
                let pillDistance = length(max(rounded, vec2f(0.0))) + min(max(rounded.x, rounded.y), 0.0) - corner;
                let pixel = 1.0 / (viewport.y * unit);
                let fill = 1.0 - smoothstep(-pixel, pixel, pillDistance);
                let incidence = clamp(weight * lightWeights[i] * solid, 0.0, 1.0);

                // Exact outward rounded-box SDF gradient in local pill space.
                let qCorner = max(rounded, vec2f(0.0));
                let signLocal = vec2f(select(-1.0, 1.0, local.x >= 0.0), select(-1.0, 1.0, local.y >= 0.0));
                let edgeAxis = select(vec2f(0.0, signLocal.y), vec2f(signLocal.x, 0.0), rounded.x > rounded.y);
                let gradRaw = select(edgeAxis, qCorner * signLocal, length(qCorner) > 0.0001);
                let sdfGrad = gradRaw / max(length(gradRaw), 0.0001);

                // Orb-facing direction transformed into local pill coordinates.
                let orbDir = -direction;
                let orbDirLocal = vec2f(cPill * orbDir.x + sPill * orbDir.y, -sPill * orbDir.x + cPill * orbDir.y);
                let orbFacingEdge = max(0.0, dot(sdfGrad, orbDirLocal));

                // Soft frosted glass interior tint with subtle orb-side luminous scatter.
                let orbSideScatter = smoothstep(-max(halfSize.x, halfSize.y), max(halfSize.x, halfSize.y) * 0.55, dot(local, orbDirLocal));
                let glassBase = mix(vec3f(0.84, 0.82, 0.89), mix(targetColor, vec3f(0.98, 0.96, 1.0), 0.52), incidence * (0.55 + 0.35 * orbSideScatter));
                let verticalFrost = mix(1.04, 0.94, clamp(local.y / max(halfSize.y, 0.001) * 0.5 + 0.5, 0.0, 1.0));
                let tintedGlass = glassBase * verticalFrost;

                // Directional orb-facing inner-bevel specular + top glass catchlight.
                let bevelWidth = max(pixel * 9.0, min(halfSize.x, halfSize.y) * 0.24);
                let innerBevel = smoothstep(-bevelWidth, 0.0, pillDistance) * fill;
                let orbBevelSpec = pow(orbFacingEdge, 2.2) * innerBevel * (0.36 + 0.48 * incidence);
                let topCatch = pow(max(0.0, dot(sdfGrad, vec2f(-0.22, -0.975))), 2.6) * innerBevel * 0.24;

                // Hairline specular rim, brightest where energy meets the pill.
                let rimLine = 1.0 - smoothstep(0.0, pixel * 2.2, abs(pillDistance));
                let rimStrength = rimLine * (0.24 + 0.44 * pow(orbFacingEdge, 1.8) * incidence);
                let rimColor = mix(vec3f(1.0), mix(targetColor, vec3f(1.0), 0.55), orbFacingEdge * 0.65);

                // Contact-absorption outer halo around the pill, strongest on the orb-facing side.
                let contactGlow = exp(-max(pillDistance, 0.0) * 10.5) * incidence * (0.14 + 0.24 * pow(orbFacingEdge, 1.5)) * (1.0 - fill);

                let fillOpacity = fill * (0.86 + 0.08 * incidence) * clamp(scaleFactor, 0.0, 1.0);
                let glassColor = tintedGlass
                    + mix(targetColor, vec3f(1.0, 0.98, 1.0), 0.58) * orbBevelSpec
                    + vec3f(1.0) * topCatch;
                let alpha = clamp(fillOpacity + rimStrength * 0.35 + contactGlow, 0.0, 1.0);
                let paint = mix(glassColor, rimColor, clamp(rimStrength, 0.0, 1.0)) * fillOpacity
                    + mix(targetColor, vec3f(1.0, 0.96, 1.0), 0.25) * contactGlow;
                targetPaint = vec4f(paint + targetPaint.rgb * (1.0 - alpha), alpha + targetPaint.a * (1.0 - alpha));
            }` : ''}
            if (weight <= 0.0001) { continue; }

            if (coverage > 0.0 && solid > 0.0) {
                let lightAxis = normalize(vec3f(direction, 0.17));
                let facing = max(0.0, dot(surface, lightAxis));
                let grazing = pow(max(0.0, 1.0 - depth), 1.35);
                directedLight += targetColor * weight * max(lightWeights[i], 0.0) * (pow(facing, 4.5) * (0.16 + 1.45 * grazing));

                // Bright surface extraction swirl on the orb where the energy stream detaches.
                let extractionPulse = 0.5 + 0.5 * sin(-t * (beamRate * 4.2 + gen * 2.5) + beamPhase);
                let tangent = dot(q / max(bodyRadius, 0.01), perpendicular);
                let swirlAngle = atan2(tangent, max(0.001, 1.0 - facing)) + t * (2.6 + beamRate * 2.1 + gen * 2.0) + beamPhase;
                let swirlArms = 0.5 + 0.5 * sin(swirlAngle * 3.0 - radial * 8.5);
                let sourcePatch = pow(facing, 6.0) * smoothstep(0.32, 0.98, radial);
                depletion += weight * vapor * sourcePatch * (0.16 + 0.18 * extractionPulse);
                liftedLight += mix(targetColor, vec3f(1.0, 0.96, 1.0), 0.42) * weight * vapor * sourcePatch
                    * (0.24 + 0.56 * swirlArms + 0.34 * grazing) * (0.85 + 0.35 * (1.0 - extractionPulse)) * (1.0 + abs(response) * 0.55 + gen * 0.45);
            }

            // Dual-layer volumetric energy bridge from orb surface to active attractor:
            // (1) luminous curved core filament with traveling pulses,
            // (2) soft advected plasma wisps, and
            // (3) fine micro-sparkle flecks along the stream.
            let source = 0.68;
            let reach = max(targetDistance - source, 0.4);
            let progress = clamp((along - source) / reach, 0.0, 1.0);
            let interval = smoothstep(0.46, 0.90, along) * (1.0 - smoothstep(targetDistance - 0.04, targetDistance + 0.18, along));
            let outside = 1.0 - coverage * solid;
            if (interval > 0.0 && outside > 0.0) {
                let pulseDir = mix(1.0, -1.0, smoothstep(0.35, 0.85, gen));
                let pulseSpeed = (3.4 + beamRate * 2.6) * (1.0 + gen * 0.85);
                let travel = log(1.0 + progress * 3.0) * 2.6 - t * (beamRate * 3.8 + gen * 2.2) * pulseDir + beamPhase;
                let sinArc = sin(progress * 3.14159265);
                let bend = beamBend * sinArc
                    + 0.085 * sin(progress * 6.2831853 - t * (2.5 + beamRate * 2.0) * pulseDir + beamPhase) * sinArc * (1.0 + abs(response) * 0.75 + gen * 0.65);

                // Layer 1: Luminous curved core filament with traveling energy pulses.
                let coreOffset = across - bend;
                let coreWidth = mix(0.095, 0.040, progress) * (0.82 + 0.24 * beamWidth) * (1.0 + gen * 0.22);
                let coreFilament = exp(-(coreOffset * coreOffset) / max(coreWidth * coreWidth, 0.0004));
                let pulseWave1 = pow(0.5 + 0.5 * sin(progress * 11.0 - t * pulseSpeed * pulseDir + beamPhase), 4.0);
                let pulseWave2 = pow(0.5 + 0.5 * sin(progress * 19.0 - t * (pulseSpeed * 1.45) * pulseDir + beamPhase * 2.1), 6.0);
                let filamentGlow = coreFilament * (0.50 + 0.85 * pulseWave1 + 0.45 * pulseWave2);
                let filamentColor = mix(targetColor, vec3f(1.0, 0.97, 1.0), clamp(0.52 * coreFilament + 0.28 * pulseWave1, 0.0, 0.88));

                // Layer 2: Soft advected plasma wisps surrounding the core filament.
                let width = mix(0.68, 0.17, progress) * (0.72 + 0.28 * beamWidth);
                let lateral = coreOffset / width;
                let roll = sin(travel * 0.85 + beamPhase + lateral * 0.6);
                let folded = lateral + (0.18 + 0.12 * beamCurl) * roll;
                var field = vec2f(travel * 1.1, lateral * 1.35 + beamPhase * 2.7);
                field += vec2f(0.38 * sin(lateral * 1.7 + travel * 0.6), 0.40 * sin(travel * 0.9 + lateral * 0.8));
                var density = 0.0;
                var amplitude = 0.67;
                for (var octave = 0; octave < 2; octave++) {
                    let cell = floor(field);
                    let fraction = fract(field);
                    let blend = fraction * fraction * fraction * (fraction * (fraction * 6.0 - 15.0) + 10.0);
                    let corners = vec4f(cell.x, cell.x + 1.0, cell.x, cell.x + 1.0) * 127.1
                        + vec4f(cell.y, cell.y, cell.y + 1.0, cell.y + 1.0) * 311.7;
                    let values = fract(sin(corners) * 43758.5453);
                    density += mix(mix(values.x, values.y, blend.x), mix(values.z, values.w, blend.x), blend.y) * amplitude;
                    field = field * 2.03 + vec2f(13.7, 7.9);
                    amplitude *= 0.5;
                }
                let veil = exp(-folded * folded * (0.95 + 0.5 * density));
                let fold = 0.5 + 0.5 * sin(lateral * 3.1 + density * 4.0 + travel * 0.7);
                let folds = 0.80 + 0.20 * fold * fold;
                let fog = smoothstep(0.10, 0.84, density);
                let dissipation = mix(1.0, 0.34, progress * progress);
                let wispVolume = veil * (0.04 + 0.78 * fog * fog * folds) * dissipation;

                // Layer 3: Fine micro-sparkle flecks advected along the stream.
                let sparkCoord = vec2f(
                    progress * 18.0 - t * (2.6 + beamRate * 1.9) * pulseDir + beamPhase * 3.1,
                    coreOffset * 14.0 + sin(progress * 7.0 + t * 2.1) * 0.55
                );
                let sparkCell = floor(sparkCoord);
                let sparkFract = fract(sparkCoord) - vec2f(0.5);
                let sparkHash = fract(sin(dot(sparkCell, vec2f(127.1, 311.7))) * 43758.5453);
                let sparkJitter = (vec2f(sparkHash, fract(sparkHash * 17.31)) - vec2f(0.5)) * 0.62;
                let sparkDist = length(sparkFract - sparkJitter);
                let sparkGate = step(0.75 - gen * 0.14, sparkHash);
                let sparkTwinkle = 0.5 + 0.5 * sin(t * 8.0 + sparkHash * 42.0);
                let sparkMask = exp(-coreOffset * coreOffset * 5.8) * sinArc;
                let microSparks = sparkGate * smoothstep(0.17, 0.02, sparkDist) * sparkTwinkle * sparkMask * 1.35;

                let streamWeight = weight * vapor * interval * outside * (0.72 + 0.28 * clamp(lightWeights[i], 0.0, 1.0));
                plumes += (targetColor * wispVolume + filamentColor * filamentGlow * 0.92 + mix(targetColor, vec3f(1.0), 0.78) * microSparks) * streamWeight;
            }

            // Glowing contact-absorption halo where the tendril enters each pill + ambient bridge haze.
            let contactDist = length(q - destination);
            let contactPulse = 0.86 + 0.14 * sin(t * 4.5 + beamPhase);
            let contactHalo = (exp(-contactDist * contactDist * 10.5) * 0.34 + exp(-contactDist * contactDist * 38.0) * 0.38) * contactPulse;
            let hazeDistance = q - destination * 0.74;
            let bridgeHaze = exp(-dot(hazeDistance, hazeDistance) * 3.0) * 0.085;
            broadGlow += mix(targetColor, vec3f(1.0, 0.96, 1.0), 0.30) * weight * vapor * contactHalo * (0.75 + 0.25 * clamp(lightWeights[i], 0.0, 1.0))
                + targetColor * weight * bridgeHaze;
        }

        // Multi-layered volumetric glass & caustic orb core.
        var body = vec3f(0.0);
        if (coverage > 0.0 && solid > 0.0) {
            // 1. Spherical lens refraction into 3D domain-warped fBM/curl caustic ribbons.
            let refractCoord = (q / max(bodyRadius, 0.01)) * (1.0 - depth * 0.42);
            let vortexAngle = gen * (1.0 - radial * 0.55) * 1.65;
            let cVor = cos(vortexAngle);
            let sVor = sin(vortexAngle);
            let swirlXY = vec2f(refractCoord.x * cVor - refractCoord.y * sVor, refractCoord.x * sVor + refractCoord.y * cVor);
            let pBase = vec3f(
                swirlXY.x * cRot + depth * sRot,
                swirlXY.y,
                depth * cRot - swirlXY.x * sRot
            );

            let warpT = t * (0.58 + gen * 1.25);
            var w3 = pBase * (2.35 + gen * 0.70);
            w3 += 0.55 * vec3f(
                sin(w3.y * 1.9 + warpT * 0.90 + w3.z * 1.3),
                cos(w3.z * 2.1 - warpT * 0.75 + w3.x * 1.4),
                sin(w3.x * 1.8 + warpT * 0.85 - w3.y * 1.5)
            );
            let w3b = w3 * 1.65 + 0.45 * vec3f(
                cos(w3.z * 2.3 + warpT * 1.10),
                sin(w3.x * 2.2 - warpT * 0.95),
                cos(w3.y * 2.0 + warpT * 1.05)
            );

            let ribbon1 = pow(max(0.0, 1.0 - abs(sin(w3.x * 1.8 + w3.y * 1.4 + warpT * 0.52))), 3.2);
            let ribbon2 = pow(max(0.0, 1.0 - abs(cos(w3b.y * 1.5 - w3b.z * 1.7 - warpT * 0.65))), 3.5);
            let ribbon3 = pow(max(0.0, 0.5 + 0.5 * sin(w3.z * 2.4 + w3b.x * 1.3 + colorPhase)), 2.4);
            let causticMix = (cyan * ribbon1 * 0.68
                + pink * ribbon2 * 0.62
                + mix(violet, amber, ribbon3) * (ribbon1 * ribbon2 * 1.25 + 0.30 * ribbon3))
                * (0.42 + 0.58 * depth);

            // Translucent deep glass volume + glowing inner subsurface core.
            let glassDepthTint = mix(vec3f(0.055, 0.036, 0.095), vec3f(0.14, 0.085, 0.22), depth * 0.75);
            let innerCoreGlow = mix(violet, mix(cyan, pink, 0.5 + 0.5 * sin(tFlow * 0.9)), 0.55)
                * pow(depth, 1.65) * (0.20 + 0.24 * power + 0.36 * gen);
            let volumetricCore = glassDepthTint + innerCoreGlow + causticMix * (0.48 + 0.40 * power + 0.52 * gen);

            // 2. Prismatic Fresnel chromatic dispersion rim (RGB-offset radial sampling).
            let rRad = clamp(radial * 0.962, 0.0, 1.0);
            let bRad = clamp(radial * 1.035, 0.0, 1.0);
            let rDepth = sqrt(max(0.0, 1.0 - rRad * rRad));
            let bDepth = sqrt(max(0.0, 1.0 - bRad * bRad));
            let fresnelRGB = vec3f(
                pow(max(0.0, 1.0 - rDepth), 2.35),
                pow(max(0.0, 1.0 - depth), 2.55),
                pow(max(0.0, 1.0 - bDepth), 2.10)
            );
            let rimPalette = mix(vec3f(1.06, 0.90, 1.14), mix(spectrum, vec3f(0.96, 0.94, 1.0), 0.30) * 1.35, 0.72);
            let prismaticRim = fresnelRGB * rimPalette * (0.48 + 0.42 * power + 0.36 * gen);

            // 3. Crisp directional glass specular highlight + secondary rim bounce.
            let keyLight = normalize(vec3f(-0.46, -0.58, 0.67));
            let halfKey = normalize(keyLight + vec3f(0.0, 0.0, 1.0));
            let specSharp = pow(max(0.0, dot(surface, halfKey)), 52.0) * 0.76;
            let specBroad = pow(max(0.0, dot(surface, halfKey)), 10.0) * 0.15;
            let backLight = normalize(vec3f(0.54, 0.62, 0.57));
            let halfBack = normalize(backLight + vec3f(0.0, 0.0, 1.0));
            let specBack = pow(max(0.0, dot(surface, halfBack)), 20.0) * 0.22;
            let specular = vec3f(1.0, 0.98, 1.0) * specSharp
                + mix(cyan, vec3f(1.0), 0.60) * specBroad
                + mix(pink, amber, 0.45) * specBack;

            // Traveling orbital surface sheen + target illumination.
            let travelingAngle = 1.0 + sin(tFlow * 1.5) * 0.50;
            let travelingFacing = max(0.0, dot(surface, normalize(vec3f(cos(travelingAngle), sin(travelingAngle), 0.14))));
            let travelingColor = mix(cyan, amber, 0.5 + 0.5 * sin(tFlow * 1.9));
            let travelingLight = travelingColor * pow(travelingFacing, 4.0) * pow(max(0.0, 1.0 - depth), 0.75) * (0.95 + 0.20 * sin(tFlow * 1.4)) * max(surfaceGlow, 0.0);

            let illumination = max(directedLight.r, max(directedLight.g, directedLight.b)) + max(travelingLight.r, max(travelingLight.g, travelingLight.b));
            let sdNorm = signedDistance / 0.042;
            let subsurfaceBloom = mix(vec3f(0.95, 0.88, 0.98), spectrum, 0.42) * (0.22 + illumination * 0.26 + gen * 0.30) * exp(-(sdNorm * sdNorm));
            let litBody = (volumetricCore + prismaticRim + directedLight * (0.72 + 0.28 * power) + travelingLight)
                * (1.0 - clamp(depletion, 0.0, 0.55))
                + liftedLight + specular + subsurfaceBloom;
            body = litBody * coverage;
        }

        // Soft subsurface outer bloom & prismatic atmosphere corona.
        let atmoEnergy = 0.24 + power * 0.76 + gen * 0.55;
        let atmosphere = (spectrum * exp(-abs(signedDistance) * 3.4) * atmoEnergy * 0.34
            + mix(violet, spectrum, 0.65) * exp(-dot(q, q) * 0.88) * atmoEnergy * 0.11) * smoothstep(0.28, 0.92, distance);
        var rgb = mix(cloud, body + atmosphere + plumes + broadGlow, solid);

        // Fine moving luminance grain, strongest where there is visible light.
        let pixels = floor(uv * viewport);
        let grainValue = fract(sin(dot(pixels, vec2f(12.9898, 78.233)) + floor(t * 10.0) * 17.17) * 43758.5453) - 0.5;
        let visibility = smoothstep(0.0, 0.08, max(rgb.r, max(rgb.g, rgb.b)));
        rgb = max(vec3f(0.0), rgb + vec3f(grainValue * grain * visibility));
        ${dynamic ? 'rgb = rgb * (1.0 - targetPaint.a) + targetPaint.rgb;' : ''}
        let alpha = mix(clamp(max(rgb.r, max(rgb.g, rgb.b)) * 3.0 + coverage * solid, 0.0, 1.0), 1.0, clamp(backgroundAlpha, 0.0, 1.0));
        // The preceding art-direction values are display RGB. The shared
        // renderer expects linear light and performs the final display transfer.
        let linear = select(pow((rgb + vec3f(0.055)) / 1.055, vec3f(2.4)), rgb / 12.92, rgb <= vec3f(0.04045));
        return vec4f(linear, alpha);
    `
}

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
