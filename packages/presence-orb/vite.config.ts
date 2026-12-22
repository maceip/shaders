import {defineConfig} from 'vite'

const RESERVED_WGSL = new Set([
    'uv', 'viewport', 'aspect', 'time', 'center', 'radius', 'formation', 'energy',
    'generating', 'deformation', 'drift', 'vapor', 'grain', 'phase', 'colorPhase',
    'surfaceGlow', 'backgroundAlpha', 'attractorCount', 'i', 't', 'q', 'q0',
    'targets', 'weights', 'lightWeights', 'responses', 'scales', 'targetSizes', 'targetCorners',
    'beamPhases', 'beamRates', 'beamWidths', 'beamBends', 'beamCurls',
    'f32', 'i32', 'u32', 'vec2f', 'vec3f', 'vec4f', 'array', 'var', 'let', 'if', 'else', 'for', 'continue', 'return', 'rgb', 'targetPaint',
])

function shortName(index: number): string {
    const single = 'cdefhjklmnopsuvABCDEFGHIJKLMNOPQRSTUVWXYZ'
    if (index < single.length) return single[index]
    const rest = index - single.length
    const a = single[rest % single.length]
    const b = Math.floor(rest / single.length)
    return `${a}${b}`
}

function compactWgsl(wgslText: string): string {
    return wgslText
        .replace(/\/\/[^\n]*/g, '')
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean)
        .join(' ')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/ ?([;,(){}=+*/:]) ?/g, '$1')
        .replace(/ (&&|\|\||<=|>=|!=|==|\+=|\*=|-=|\/=) /g, '$1')
        .replace(/ - /g, '-')
}

function mangleWgslLocals(wgslWithInterpolations: string): string {
    // Split into static WGSL segments and ${...} interpolations, also handling nested `...` in targetPaint
    const parts: {static: boolean; text: string}[] = []
    let i = 0
    while (i < wgslWithInterpolations.length) {
        const exprStart = wgslWithInterpolations.indexOf('${', i)
        if (exprStart === -1) {
            parts.push({static: true, text: compactWgsl(wgslWithInterpolations.slice(i))})
            break
        }
        parts.push({static: true, text: compactWgsl(wgslWithInterpolations.slice(i, exprStart))})
        let depth = 1
        let j = exprStart + 2
        let inBacktick = false
        while (j < wgslWithInterpolations.length && depth > 0) {
            const ch = wgslWithInterpolations[j]
            if (ch === '`') inBacktick = !inBacktick
            else if (!inBacktick) {
                if (ch === '{') depth++
                else if (ch === '}') depth--
            }
            j++
        }
        let expr = wgslWithInterpolations.slice(exprStart, j)
        if (expr.includes('Frosted glass pill SDF')) {
            const bt1 = expr.indexOf('`')
            const bt2 = expr.lastIndexOf('`')
            if (bt1 !== -1 && bt2 > bt1) {
                parts.push({static: false, text: expr.slice(0, bt1 + 1)})
                parts.push({static: true, text: compactWgsl(expr.slice(bt1 + 1, bt2))})
                parts.push({static: false, text: expr.slice(bt2)})
                i = j
                continue
            }
        }
        parts.push({static: false, text: expr})
        i = j
    }

    // Collect local variable declarations across static WGSL parts
    const locals = new Set<string>()
    for (const part of parts) {
        if (!part.static) continue
        for (const match of part.text.matchAll(/\b(?:let|var) ([a-zA-Z_][a-zA-Z0-9_]*)(?=[=:])/g)) {
            const name = match[1]
            if (name.length > 2 && !RESERVED_WGSL.has(name)) locals.add(name)
        }
    }

    const renameMap = new Map<string, string>()
    let idx = 0
    for (const name of locals) {
        renameMap.set(name, shortName(idx++))
    }

    const pattern = renameMap.size
        ? new RegExp(`(?<!\\.)\\b(${[...renameMap.keys()].sort((a, b) => b.length - a.length).join('|')})\\b`, 'g')
        : null

    return parts
        .map(part => (part.static && pattern ? part.text.replace(pattern, m => renameMap.get(m) ?? m) : part.text))
        .join('')
}

function minifyWgslPlugin() {
    return {
        name: 'minify-wgsl',
        transform(code: string, id: string) {
            if (code.includes('let t = time + phase;')) {
                const start = code.indexOf('String.raw`')
                if (start !== -1) {
                    const end = code.lastIndexOf('`')
                    if (end > start) {
                        const header = code.slice(0, start + 'String.raw`'.length)
                        const body = code.slice(start + 'String.raw`'.length, end)
                        const tail = code.slice(end)
                        return {code: header + mangleWgslLocals(body) + tail, map: null}
                    }
                }
            }
            if (id.endsWith('/gpu.ts')) {
                const start = code.indexOf('return `\nstruct AttractorSlot')
                if (start !== -1) {
                    const tplStart = code.indexOf('`', start)
                    const tplEnd = code.indexOf('`\n}', tplStart)
                    if (tplEnd > tplStart) {
                        const header = code.slice(0, tplStart + 1)
                        const body = code.slice(tplStart + 1, tplEnd)
                        const tail = code.slice(tplEnd)
                        return {code: header + compactWgsl(body) + tail, map: null}
                    }
                }
            }
            if (id.includes('style.css')) {
                const compact = code
                    .replace(/\/\*[\s\S]*?\*\//g, '')
                    .replace(/\\n/g, '')
                    .replace(/\s{2,}/g, ' ')
                    .replace(/ ?([:;{},>]) ?/g, '$1')
                return {code: compact, map: null}
            }
            return null
        },
    }
}

export default defineConfig({
    define: {'process.env.NODE_ENV': JSON.stringify('production')},
    plugins: [minifyWgslPlugin()],
    build: {
        lib: {
            entry: {index: 'src/index.ts', react: 'src/react.tsx'},
            formats: ['es'],
            fileName: (_format, name) => `${name}.js`,
            cssFileName: 'presence-orb',
        },
        target: 'es2022',
        minify: true,
        cssMinify: true,
        rolldownOptions: {
            external: ['react', 'react/jsx-runtime'],
            output: {
                minify: true,
            },
        },
    },
})
