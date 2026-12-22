import {createPresenceOrb} from '../../packages/presence-orb/dist/index.js'

const SUGGESTIONS = [
    'An alligator wearing overalls',
    'Fantasy',
    'Cyberpunk city',
    'Origami dragon',
    'Neon forest',
    'Glass astronaut',
]

const host = document.getElementById('orb-host')
const form = document.getElementById('prompt-form')
const input = document.getElementById('prompt-input')
const suggestionsEl = document.getElementById('suggestions')
const stateButtons = Array.from(document.querySelectorAll('[data-state]'))
const pauseBtn = document.getElementById('pause-btn')
const orbitBtn = document.getElementById('orbit-btn')
const readout = document.getElementById('status-readout')

let currentState = 'orbiting'
let currentOrbitMode = 'floating'
let paused = false
let nextId = 1

function slugId(label) {
    return label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `item-${nextId++}`
}

let orb = mountOrb([
    {id: slugId('An alligator wearing overalls'), label: 'An alligator wearing overalls'},
    {id: slugId('Fantasy'), label: 'Fantasy'},
])

function mountOrb(initialAttractors) {
    host.replaceChildren()
    const instance = createPresenceOrb(host, {
        label: 'Image Playground',
        attractors: initialAttractors,
        state: currentState,
        orbitMode: currentOrbitMode,
        draggable: true,
        paused,
        onSelect(item) {
            readout.textContent = `Selected: ${item.label} (${instance.getAttractors().length} active)`
        },
        onAttractorsChange(items) {
            syncUI(items)
        },
        onError(reason) {
            readout.textContent = `Error: ${reason}`
        },
    })
    syncUI(instance.getAttractors())
    return instance
}

function syncUI(items = orb.getAttractors()) {
    const activeIds = new Set(items.map(item => item.id))
    for (const chip of suggestionsEl.querySelectorAll('button[data-chip-id]')) {
        chip.classList.toggle('active', activeIds.has(chip.dataset.chipId))
    }
    for (const btn of stateButtons) {
        btn.classList.toggle('active', btn.dataset.state === currentState)
    }
    pauseBtn.classList.toggle('active', paused)
    pauseBtn.textContent = paused ? 'Resume' : 'Pause'
    orbitBtn.textContent = currentOrbitMode === 'floating' ? 'Orbit: Floating' : 'Orbit: Fixed'
    readout.textContent = `${items.length} ${items.length === 1 ? 'element' : 'elements'} · ${currentState}${paused ? ' (paused)' : ''}`
}

for (const text of SUGGESTIONS) {
    const id = slugId(text)
    const chip = document.createElement('button')
    chip.type = 'button'
    chip.className = 'btn'
    chip.textContent = text
    chip.dataset.chipId = id
    chip.addEventListener('click', () => {
        const existing = orb.getAttractors().some(item => item.id === id)
        if (existing) {
            orb.removeAttractor(id)
        } else {
            orb.addAttractor({id, label: text})
        }
        syncUI()
    })
    suggestionsEl.append(chip)
}

form.addEventListener('submit', event => {
    event.preventDefault()
    const text = input.value.trim()
    if (!text) return
    let id = slugId(text)
    if (orb.getAttractors().some(item => item.id === id)) {
        id = `${id}-${nextId++}`
    }
    orb.addAttractor({id, label: text})
    input.value = ''
    syncUI()
})

for (const btn of stateButtons) {
    btn.addEventListener('click', () => {
        currentState = btn.dataset.state
        orb.setState(currentState)
        syncUI()
    })
}

pauseBtn.addEventListener('click', () => {
    paused = !paused
    if (paused) orb.pause()
    else orb.resume()
    syncUI()
})

orbitBtn.addEventListener('click', () => {
    const existing = orb.getAttractors()
    currentOrbitMode = currentOrbitMode === 'floating' ? 'fixed' : 'floating'
    orb.destroy()
    orb = mountOrb(existing)
})

syncUI()
window.presencePlayground = {
    get orb() { return orb },
    get state() { return currentState },
    get orbitMode() { return currentOrbitMode },
}
