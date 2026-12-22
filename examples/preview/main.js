import { createShader, getWebGPUSupport } from '../../packages/shaders/dist/js/index.js'

const $ = (id) => document.getElementById(id)
const descriptions = {
  tracker: 'Animated blobs with the ObjectTracker detection overlay. Enable “Follow cursor” to move the central blob.',
  blob: 'An organic, animated shape with 3D lighting. Adjust its deformation or let it follow your cursor.',
  boids: 'Move your cursor across the canvas to attract the flock. Switch to Repel to scatter it.',
}
const titles = { tracker: 'ObjectTracker + Blob', blob: 'Blob', boids: 'Boids · cursor attractor' }
const requestedEffect = new URLSearchParams(location.search).get('effect')
if (requestedEffect in titles) $('effect').value = requestedEffect

let shader
let paused = false
let revision = 0
const center = () => $('follow').checked
  ? { type: 'mouse-position', smoothing: 0.12, momentum: 0.15 }
  : { x: 0.5, y: 0.5 }

function fail(reason) {
  $('message').textContent = `The shader could not start: ${reason}. This preview needs a browser with WebGPU enabled.`
  $('status').textContent = 'UNAVAILABLE'
  $('pause').disabled = true
}

async function mount() {
  const current = ++revision
  shader?.destroy()
  shader = undefined
  paused = false
  $('pause').textContent = 'Pause'
  $('pause').disabled = true
  $('message').textContent = 'Starting the shader…'
  $('status').textContent = 'INITIALIZING'
  const effect = $('effect').value
  $('title').textContent = titles[effect]
  document.title = `${titles[effect]} · Shaders`
  $('description').textContent = descriptions[effect]
  $('deformation-control').hidden = effect === 'boids'
  $('follow-control').hidden = effect === 'boids'
  $('interaction-control').hidden = effect !== 'boids'
  const speed = Number($('speed').value)
  const blobProps = {
    colorA: '#ff723e', colorB: '#ee3575', highlightColor: '#ffeab0',
    size: effect === 'blob' ? 0.7 : 0.5, deformation: Number($('deformation').value),
    softness: 0.08, speed, center: center(),
  }
  const components = [{ type: 'SolidColor', props: { color: '#0b0e12' } }]
  if (effect === 'boids') {
    components.push({ type: 'Boids', id: 'subject', props: {
      count: 1400, speed: speed * 2, colorA: '#c0ed9e', colorB: '#ffbe78',
      size: 1.6, cursorMode: $('interaction').value, cursorStrength: 2,
    } })
  } else {
    components.push({ type: 'Blob', id: 'subject', props: blobProps })
    if (effect === 'tracker') {
      components.push(
        { type: 'Blob', id: 'satellite-a', props: { ...blobProps, size: 0.22, center: { x: 0.2, y: 0.33 }, seed: 7, colorA: '#d7f69d', colorB: '#449b78' } },
        { type: 'Blob', id: 'satellite-b', props: { ...blobProps, size: 0.18, center: { x: 0.8, y: 0.66 }, seed: 14, colorA: '#ffdb96', colorB: '#f88c35' } },
        { type: 'ObjectTracker', id: 'tracker', props: {
          detectionMode: 'bright', threshold: 0.12, layout: 'mosaic', cellSize: 400,
          boxStyle: 'corners', strokeColor: '#c0ed9e', lineWidth: 1.5,
          fillColor: '#c0ed9e08', labelMode: 'none',
        } },
      )
    }
  }
  try {
    const support = await getWebGPUSupport()
    if (current !== revision) return
    if (!support.supported) return fail(support.reason || 'WebGPU is unavailable')
    const instance = await createShader($('shader'), { components }, {
      disableTelemetry: true,
      onReady: () => {
        if (current !== revision) return
        $('message').textContent = ''
        $('status').textContent = 'WEBGPU / RUNNING'
        $('pause').disabled = false
      },
      onError: (reason) => { if (current === revision) fail(reason) },
    })
    if (current !== revision) { instance.destroy(); return }
    shader = instance
    if (shader.getFailureReason()) return fail(shader.getFailureReason())
  } catch (error) {
    if (current === revision) fail(error.message)
    console.error(error)
  }
}

$('effect').addEventListener('change', () => {
  history.replaceState(null, '', `?effect=${$('effect').value}`)
  mount()
})
$('pause').addEventListener('click', () => {
  if (!shader) return
  paused = !paused
  if (paused) shader.pause()
  else shader.resume()
  $('pause').textContent = paused ? 'Resume' : 'Pause'
  $('status').textContent = paused ? 'WEBGPU / PAUSED' : 'WEBGPU / RUNNING'
})
for (const key of ['speed', 'deformation']) {
  $(key).addEventListener('input', () => {
    const value = Number($(key).value)
    $(`${key}-value`).textContent = String(value)
    if ($('effect').value === 'boids') {
      if (key === 'speed') shader?.update('subject', { speed: value * 2 })
    } else {
      const ids = $('effect').value === 'tracker' ? ['subject', 'satellite-a', 'satellite-b'] : ['subject']
      for (const id of ids) shader?.update(id, { [key]: value })
    }
  })
}
$('follow').addEventListener('change', () => shader?.update('subject', { center: center() }))
$('interaction').addEventListener('change', () => shader?.update('subject', { cursorMode: $('interaction').value }))
window.addEventListener('pagehide', () => shader?.destroy())
mount()
