import {createShader} from '../../packages/js/dist/index.js'

const elements = new Map()
const $ = id => {
    if (!elements.has(id)) elements.set(id, document.getElementById(id))
    return elements.get(id)
}
const domValues = new WeakMap()
function writeDOM(element, property, value, style = false) {
    let values = domValues.get(element)
    if (!values) {values = new Map(); domValues.set(element, values)}
    const key = (style ? 'style.' : '') + property
    if (values.get(key) === value) return
    values.set(key, value)
    if (style) element.style[property] = value
    else element[property] = value
}
const shaderValues = {}
function updateChangedProps(values) {
    const changed = {}
    for (const [key, value] of Object.entries(values)) {
        const previous = shaderValues[key]
        const vector = value !== null && typeof value === 'object'
        if (vector ? previous?.x === value.x && previous?.y === value.y : previous === value) continue
        changed[key] = value
        shaderValues[key] = vector ? {...value} : value
    }
    if (Object.keys(changed).length) shader.update('presence', changed)
}
const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x))
const ease = (a, b, t) => {const x = clamp((t - a) / (b - a)); return x * x * (3 - 2 * x)}
const lerp = (a, b, t) => a + (b - a) * t
// These DOM colors are displayed in 8-bit sRGB. Do not invalidate a blurred
// control for floating-point changes below a display channel's precision.
const channel = (a, b, t) => Math.round(lerp(a, b, t))
let shader, decoder, hasReference = false, seconds = 0, running = false, previousTime = 0, requestedFrame = 0, animationFrame = 0
let mode = 'reference'
const renderOnly = new URLSearchParams(location.search).has('renderOnly')
const targets = [{x: .70, y: .32, strength: 1}, {x: .23, y: .725, strength: 1}, {x: .70, y: .32, strength: 1}]

// Manually authored timing from visual observations of the reference. This is
// animation input, not extracted image data or a claimed similarity result.
function sequence(t) {
    let formation = ease(2.8, 3.3, t) * (1 - ease(15.6, 16.0, t)) + ease(16.5, 16.9, t)
    formation *= 1 - .88 * (ease(17.4, 17.7, t) - ease(18.2, 18.5, t))
    const energy = clamp((ease(2.9, 3.3, t) - ease(4.6, 4.7, t)) + (ease(16.5, 16.9, t) - ease(17.4, 17.7, t)) + (ease(18.2, 18.6, t) - ease(21.4, 21.5, t)) + ease(42.4, 42.9, t))
    const first = clamp(ease(2.8, 3.2, t) - ease(15.6, 15.9, t) + ease(16.5, 16.9, t))
    const second = ease(20.8, 21.1, t)
    const third = ease(42.3, 42.7, t)
    const orbit = ease(20.9, 21.7, t)
    const theta = lerp(-.68, -3.82, orbit)
    let a = {x: .47 + Math.cos(theta) * .305, y: .528 + Math.sin(theta) * .329}
    a = {x: lerp(a.x, .563, third), y: lerp(a.y, .825, third)}
    const arrival = ease(2.8, 3.2, t)
    if (t < 3.2) a = {x: lerp(.71, a.x, arrival), y: lerp(.70, a.y, arrival)}
    const b = {x: lerp(.697, .182, third), y: lerp(.32, .45, third)}
    return {formation: clamp(formation), energy, a, b, c: {x: .655, y: .334}, first, second, third, creating: t >= 17.5 && t < 18.4}
}

function paint(t) {
    let state = sequence(t)
    if (mode !== 'reference') {
        state = {formation: mode === 'cloud' ? 0 : 1, energy: mode === 'three' ? .85 : 0,
            a: targets[0], b: targets[1], c: targets[2], first: ['one', 'two', 'three'].includes(mode) ? targets[0].strength : 0,
            second: ['two', 'three'].includes(mode) ? targets[1].strength : 0, third: mode === 'three' ? targets[2].strength : 0}
    }
    const colorPhase = mode === 'reference' ? ease(42.5, 43.9, t) * 2.5 : 0
    const surfaceGlow = mode === 'reference' ? (t < 21.5 ? .15 + .85 * ease(9, 14, t) : .15 + .85 * ease(25, 30, t)) : 1
    updateChangedProps({phase: t, formation: state.formation, energy: state.energy, colorPhase, surfaceGlow,
        center: {x: .47 + .013 * state.third, y: .522}, radius: .16 + .004 * state.third,
        targetA: state.a, targetB: state.b, targetC: state.c, strengthA: state.first, strengthB: state.second, strengthC: state.third,
        lightA: mode === 'reference' && t > 21.5 ? lerp(.12, .8, state.third) : 1})
    const positions = [state.a, state.b, state.c]
    const strengths = [state.first, state.second, state.third]
    ;['a', 'b', 'c'].forEach((key, i) => {
        const object = $('object-' + key)
        writeDOM(object, 'hidden', strengths[i] < .01)
        if (strengths[i] < .01) return
        writeDOM(object, 'left', positions[i].x * 100 + '%', true)
        writeDOM(object, 'top', positions[i].y * 100 + '%', true)
        writeDOM(object, 'opacity', strengths[i], true)
        const tint = Math.pow(.5 + .5 * Math.sin(t * .945 - .46), 6)
        const neutral = mode === 'reference' && t > 21.5
        const aTint = .5 + .5 * Math.sin(t * .945 - .46 + .3)
        if (i < 2) writeDOM(object, 'backgroundColor', neutral ? (i === 0 ? `rgb(${channel(208, 117, Math.pow(aTint, 9))} ${channel(200, 214, Math.pow(aTint, 9))} ${channel(202, 223, Math.pow(aTint, 9))})` : `rgb(${channel(157, 129, tint)} ${channel(147, 168, tint)} ${channel(159, 186, tint)})`) : state.energy > .5 ? '#c7c5cd' : `rgb(${channel(235, 171, tint)} ${channel(154, 204, tint)} ${channel(233, 222, tint)})`, true)
        writeDOM(object, 'scale', mode === 'reference' && i === 0 && t > 21.5 ? String(lerp(.8, 1, ease(29.2, 29.5, t))) : '1', true)
        if (i < 2) writeDOM(object, 'boxShadow', `0 0 2.5cqw rgba(${channel(216, 143, tint)}, ${channel(130, 170, tint)}, 225, .35)`, true)
    })
    writeDOM($('prompt'), 'opacity', 1 - state.formation, true)
    writeDOM($('prompt'), 'innerHTML', state.creating ? 'Creating image with ChatGPT…' : 'Describe an image or add a<br>suggestion from the list.')
    writeDOM($('time'), 'textContent', t.toFixed(1) + ' s')
    writeDOM($('render-label'), 'textContent', mode === 'reference' ? `Frame ${Math.floor(t * 10) + 1}` : 'Interactive · continuously animated')
    window.presenceState = {time: t, mode, ...state}
}

function showReferenceNotice(message) {
    const canvas = $('reference')
    const context = canvas.getContext('2d')
    context.fillStyle = '#0b0b0f'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.fillStyle = '#8b8a96'
    context.font = '500 18px -apple-system, BlinkMacSystemFont, sans-serif'
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(message, canvas.width / 2, canvas.height / 2)
}

// Exactly one explicitly requested frame is decoded for a stationary review.
// There is no loop over GIF frames, batch extraction, or automated image scoring.
async function showFrame(frame) {
    const index = clamp(Math.round(frame) - 1, 0, 438)
    const request = ++requestedFrame
    setRunning(false)
    mode = 'reference'
    $('scene').value = mode
    seconds = index / 10
    $('reference-playback').hidden = true
    $('reference').hidden = false
    $('frame').value = index + 1
    $('scrubber').value = index + 1
    $('reference-label').textContent = hasReference ? `Frame ${index + 1}` : 'Reference GIF not present locally'
    paint(seconds)
    if (!hasReference || !decoder) {
        showReferenceNotice('Reference GIF not present locally')
        if (request === requestedFrame) document.body.dataset.frame = String(index + 1)
        return
    }
    const {image} = await decoder.decode({frameIndex: index, completeFramesOnly: true})
    if (request === requestedFrame) {
        const context = $('reference').getContext('2d')
        context.fillStyle = '#000'
        context.fillRect(0, 0, 710, 640)
        context.drawImage(image, 140, 0, 710, 640, 0, 0, 710, 640)
        document.body.dataset.frame = String(index + 1)
    }
    image.close()
}

function tick(now) {
    animationFrame = 0
    if (running && shader) {
        seconds += Math.min((now - previousTime) / 1000, .1)
        if (mode === 'reference' && seconds >= 43.9) seconds %= 43.9
        paint(seconds)
        if (mode === 'reference') {
            writeDOM($('frame'), 'value', Math.floor(seconds * 10) % 439 + 1)
            writeDOM($('scrubber'), 'value', $('frame').value)
        }
    }
    previousTime = now
    if (running) animationFrame = requestAnimationFrame(tick)
}

function setRunning(next) {
    running = next
    if (next) {
        previousTime = performance.now()
        shader.resume()
        if (!animationFrame) animationFrame = requestAnimationFrame(tick)
    } else {
        shader.pause()
        cancelAnimationFrame(animationFrame)
        animationFrame = 0
    }
}

$('play').onclick = () => {
    seconds = 0
    mode = 'reference'
    $('scene').value = mode
    if (hasReference) {
        $('reference-playback').src = '/reference.gif?play=' + Date.now()
        $('reference-playback').hidden = false
        $('reference').hidden = true
        $('reference-label').textContent = 'Original GIF playback'
    } else {
        $('reference-playback').hidden = true
        $('reference').hidden = false
        $('reference-label').textContent = 'Reference GIF not present locally'
        showReferenceNotice('Reference GIF not present locally')
    }
    setRunning(true)
}
$('pause').onclick = () => {
    if (mode === 'reference') return showFrame(Math.floor(seconds * 10) % 439 + 1)
    setRunning(false)
}
$('frame').onchange = event => showFrame(Number(event.target.value))
$('scrubber').oninput = event => showFrame(Number(event.target.value))
$('previous').onclick = () => showFrame(Number($('frame').value) - 1)
$('next').onclick = () => showFrame(Number($('frame').value) + 1)
window.addEventListener('keydown', event => {
    if (event.target instanceof HTMLInputElement) return
    if (event.key === 'ArrowLeft') $('previous').click()
    if (event.key === 'ArrowRight') $('next').click()
})
$('scene').onchange = event => {
    mode = event.target.value
    if (mode === 'reference') return showFrame(Number($('frame').value))
    targets.forEach(target => {target.strength = 1})
    if (mode === 'three') {targets[0].x = .54; targets[0].y = .83; targets[1].x = .195; targets[1].y = .45}
    else {targets[0].x = .70; targets[0].y = .32; targets[1].x = .23; targets[1].y = .725}
    setRunning(true)
}
;['a', 'b', 'c'].forEach((key, i) => {
    const button = $('object-' + key)
    let dragging = false
    button.onpointerdown = event => {
        if (mode === 'reference') return
        if (event.target.classList.contains('remove')) {targets[i].strength = 0; if (!running) paint(seconds); return}
        dragging = true
        button.setPointerCapture(event.pointerId)
    }
    button.onpointermove = event => {
        if (!dragging) return
        const box = $('render-scene').getBoundingClientRect()
        targets[i].x = clamp((event.clientX - box.left) / box.width, .08, .92)
        targets[i].y = clamp((event.clientY - box.top) / box.height, .12, .9)
        if (!running) paint(seconds)
    }
    button.onpointerup = () => {dragging = false}
    button.onpointercancel = () => {dragging = false}
})

try {
    if (!renderOnly) {
        const response = await fetch('/reference.gif')
        if (response.status === 200 && response.headers.get('content-type')?.includes('image/gif')) {
            const data = await response.arrayBuffer()
            decoder = new ImageDecoder({data, type: 'image/gif'})
            await decoder.tracks.ready
            hasReference = true
        } else {
            hasReference = false
            $('reference-label').textContent = 'Reference GIF not present locally'
            showReferenceNotice('Reference GIF not present locally')
        }
    }
    shader = await createShader($('shader'), {components: [{type: 'PresenceOrb', id: 'presence', props: {speed: 0}}]}, {
        disableTelemetry: true,
        onError(reason) {$('status').textContent = `Rendering failed: ${reason}`; document.body.dataset.error = reason},
    })
    if (shader.getFailureReason()) throw new Error(shader.getFailureReason())
    window.showPresenceFrame = showFrame
    window.presenceShader = shader
    window.renderPresenceAt = t => {setRunning(false); mode = 'reference'; seconds = t; paint(t)}
    if (renderOnly) {shader.pause(); paint(0)}
    else await showFrame(Number(new URLSearchParams(location.search).get('frame')) || 1)
    $('status').textContent = 'WebGPU · new PresenceOrb shader'
    document.body.dataset.ready = 'true'
    const initialScene = new URLSearchParams(location.search).get('scene')
    if (!renderOnly && ['idle', 'cloud', 'one', 'two', 'three'].includes(initialScene)) {
        $('scene').value = initialScene
        $('scene').dispatchEvent(new Event('change'))
    } else if (!renderOnly && !new URLSearchParams(location.search).has('frame')) $('play').click()
} catch (error) {
    $('status').textContent = error.message
    document.body.dataset.error = error.message
    console.error(error)
}
window.addEventListener('pagehide', () => {shader?.destroy(); decoder?.close()})
