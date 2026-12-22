import {test} from 'node:test'
import assert from 'node:assert/strict'
import {
    ORB_CENTER,
    ORB_RADIUS,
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
} from '../src/model.ts'

test('identity survives rename/reorder; input objects are never mutated', () => {
    const original = Object.freeze([{id: 'a', label: 'First'}, {id: 'b', label: 'Second', x: .8, y: .3}].map(Object.freeze))
    const placed = normalizeAttractors(original, 16)
    const reordered = normalizeAttractors([{...placed[1], label: 'Renamed'}, placed[0]], 16)
    assert.equal(reordered[0].id, 'b')
    assert.equal(reordered[0].label, 'Renamed')
    assert.equal(reordered[0].x, .8)
    assert.equal(original[1].label, 'Second')
})

test('capacity and invalid values fail instead of dropping or poisoning records', () => {
    assert.throws(() => validateCapacity(33), RangeError)
    assert.throws(() => validateCapacity(1.5), RangeError)
    assert.throws(() => normalizeAttractors([{id:'a',label:'A'},{id:'b',label:'B'}], 1), RangeError)
    assert.throws(() => normalizeAttractors([{id:'a',label:'A'},{id:'a',label:'B'}], 16), TypeError)
    assert.throws(() => normalizeAttractors([{id:'a',label:'A',x:NaN}], 16), RangeError)
    assert.throws(() => normalizeAttractors([{id:'a',label:'A',strength:2}], 16), RangeError)
    assert.throws(() => normalizeAttractors([{id:'a',label:' '}], 16), TypeError)
    assert.equal(normalizeAttractors([], 16).length, 0)
})

test('beam identities are independent, bounded and survive record edits', () => {
    const records = normalizeAttractors(['http', 'mcp', 'smtp'].map(id => ({id, label:id})), 16)
    const profiles = records.map(record => beamProfile(record.id))
    assert.equal(new Set(profiles.map(profile => JSON.stringify(profile))).size, 3)
    const edited = normalizeAttractors(records.map(record => ({...record, label:'Renamed', x:.2})).reverse(), 16)
    assert.deepEqual(edited.map(record => beamProfile(record.id)).reverse(), profiles)
    for (const profile of profiles) {
        assert.ok(profile.beamPhase >= 0 && profile.beamPhase < Math.PI * 2)
        assert.ok(profile.beamRate >= .25 && profile.beamRate <= .6)
        assert.ok(profile.beamWidth >= .45 && profile.beamWidth <= 1.65)
        assert.ok(Math.abs(profile.beamBend) <= .35)
        assert.ok(profile.beamCurl >= .4 && profile.beamCurl <= 1.6)
    }
})

test('stepSpring converges critically damped without oscillation and overshoots when underdamped', () => {
    const stiffness = 140
    const criticalDamping = 2 * Math.sqrt(stiffness)
    let x = 0, vx = 0
    for (let i = 0; i < 60; i++) {
        [x, vx] = stepSpring(x, vx, 1, stiffness, criticalDamping, 1 / 60)
        assert.ok(x <= 1.005, `critically damped spring should not meaningfully overshoot: ${x}`)
    }
    assert.ok(Math.abs(x - 1) < 0.01, `expected convergence near 1, got ${x}`)

    // Underdamped pop-in scale spring overshoots > 1.0 and settles back to 1.0
    let scale = 0.2, vScale = 0, maxScale = 0
    for (let i = 0; i < 90; i++) {
        [scale, vScale] = stepSpring(scale, vScale, 1, 260, 20.5, 1 / 60)
        if (scale > maxScale) maxScale = scale
    }
    assert.ok(maxScale > 1.02 && maxScale < 1.15, `expected slight pop-in overshoot, got max ${maxScale}`)
    assert.ok(Math.abs(scale - 1) < 0.01, `expected scale settlement near 1, got ${scale}`)

    // dt <= 0 is a no-op; huge dt is clamped safely
    assert.deepEqual(stepSpring(0.5, 1, 1, 140, criticalDamping, 0), [0.5, 1])
    const [hugeVal] = stepSpring(0, 0, 1, 140, criticalDamping, 10)
    assert.ok(Number.isFinite(hugeVal) && hugeVal > 0 && hugeVal < 1.5)
})

test('createSpringState spawns near orb edge on emerge and settled otherwise', () => {
    const [item] = normalizeAttractors([{id: 'dragon', label: 'Origami dragon'}], 16)
    const emerged = createSpringState(item, {emerge: true, pinned: false})
    const spawnDist = Math.hypot(emerged.x - ORB_CENTER.x, emerged.y - ORB_CENTER.y)
    assert.ok(spawnDist <= ORB_RADIUS, `expected spawn near orb edge (<= ${ORB_RADIUS}), got ${spawnDist}`)
    assert.equal(emerged.scale, 0.2)
    assert.equal(emerged.strength, 0)
    assert.ok(emerged.response > 0.5)

    const settled = createSpringState(item, {emerge: false, pinned: true})
    assert.equal(settled.x, item.x)
    assert.equal(settled.y, item.y)
    assert.equal(settled.scale, 1)
    assert.equal(settled.strength, item.strength)
    assert.equal(settled.pinned, true)
})

test('lifecycle states, orbitMode validation, floatingOffset and clampNormalized behave deterministically', () => {
    assert.equal(validateState('cloud'), 'cloud')
    assert.equal(validateState('idle'), 'idle')
    assert.equal(validateState('orbiting'), 'orbiting')
    assert.equal(validateState('generating'), 'generating')
    assert.throws(() => validateState('invalid'), TypeError)

    assert.equal(validateOrbitMode('floating'), 'floating')
    assert.equal(validateOrbitMode('fixed'), 'fixed')
    assert.throws(() => validateOrbitMode('chaotic'), TypeError)

    assert.equal(stateTargets('cloud').formation, 0)
    assert.equal(stateTargets('cloud').generating, 0)
    assert.equal(stateTargets('idle').formation, 1)
    assert.equal(stateTargets('orbiting').formation, 1)
    assert.equal(stateTargets('generating').generating, 1)
    assert.ok(stateTargets('generating').energy > stateTargets('idle').energy)

    const offset = floatingOffset(1.25, 0.8)
    assert.ok(Math.abs(offset.dx) < 0.02 && Math.abs(offset.dy) < 0.02)
    assert.deepEqual(floatingOffset(1.25, 0.8), offset)

    assert.equal(clampNormalized(-1), 0.06)
    assert.equal(clampNormalized(2), 0.94)
    assert.equal(clampNormalized(0.5), 0.5)
    assert.equal(clampNormalized(NaN), 0.5)
})
