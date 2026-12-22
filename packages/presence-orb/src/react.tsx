import {createElement, useEffect, useRef} from 'react'
import type {CSSProperties} from 'react'
import {createPresenceOrb} from './index.js'
import type {PresenceOrbInstance, PresenceOrbOptions} from './index.js'
export type {Attractor, OrbitMode, PositionedAttractor, PresenceOrbInstance, PresenceOrbOptions, PresenceOrbState} from './index.js'
export interface PresenceOrbProps extends PresenceOrbOptions {className?: string; style?: CSSProperties}
/** Controlled React wrapper; the GPU scene is created only after mount (SSR-safe). */
export function PresenceOrb(props: PresenceOrbProps) {
    const host = useRef<HTMLDivElement>(null)
    const scene = useRef<PresenceOrbInstance | null>(null)
    const current = useRef(props); current.current = props
    useEffect(() => {
        if (!host.current) return
        const instance = createPresenceOrb(host.current, {...current.current,
            onSelect: item => current.current.onSelect?.(item),
            onAttractorsChange: items => current.current.onAttractorsChange?.(items),
            onError: reason => current.current.onError?.(reason),
        })
        scene.current = instance
        return () => {scene.current = null; instance.destroy()}
    }, [props.capacity, props.removable, props.respectReducedMotion, props.orbitMode, props.draggable])
    useEffect(() => {scene.current?.setLabel(props.label)}, [props.label])
    useEffect(() => {scene.current?.setAttractors(props.attractors ?? [])}, [props.attractors])
    useEffect(() => {if (props.state !== undefined) scene.current?.setState(props.state)}, [props.state])
    useEffect(() => {
        const update: Partial<Pick<PresenceOrbOptions, 'energy' | 'formation' | 'speed'>> = {}
        if (props.energy !== undefined) update.energy = props.energy
        if (props.formation !== undefined) update.formation = props.formation
        if (props.speed !== undefined) update.speed = props.speed
        if (Object.keys(update).length) scene.current?.setAppearance(update)
    }, [props.energy, props.formation, props.speed])
    useEffect(() => {if (props.paused) scene.current?.pause(); else scene.current?.resume()}, [props.paused])
    return createElement('div', {ref: host, className: props.className, style: props.style})
}
