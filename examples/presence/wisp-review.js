// Isolated generated-output review. Never loads the reference GIF.
import {shaderRendererGPU, createGpuUniformsMap, rootPassthrough} from '../../packages/core/dist/index.js'
import {createPresenceOrbDefinition} from '../../packages/core/dist/shaders/PresenceOrb/index.js'
import {defineShader, wgsl} from '../../packages/core/dist/std/index.js'
import {beamProfile} from '../../packages/presence-orb/src/model.ts'
import beforeSource from '../../artifacts/presence/flow-cone-source.json'
let renderer, mode
const all=[{id:'http',x:.2,y:.45},{id:'mcp',x:.8,y:.39},{id:'smtp',x:.55,y:.85}]
window.renderFlow=async(time,variant='after',count=3,options={})=>{
    if(mode!==variant){
        renderer?.cleanup();renderer=shaderRendererGPU();mode=variant
        await renderer.initialize({canvas:document.querySelector('canvas')})
        renderer.stopAnimation();renderer.setFrameLocked(true)
        const current=createPresenceOrbDefinition(3)
        const definition=variant==='before'?defineShader({name:'PresenceFlowBefore',role:'generator',animatedTime:{speed:'speed'},props:current.props,paint:wgsl(beforeSource)}):current
        const props=Object.fromEntries(Object.entries(definition.props).map(([key,value])=>[key,value.default]))
        Object.assign(props,{center:{x:.5,y:.55},radius:.16,energy:.7,formation:1,speed:0,phase:time})
        renderer.registerNode('root',rootPassthrough.fragment,null,{}, {},rootPassthrough)
        renderer.registerNode('orb',definition.fragment,'root',{},createGpuUniformsMap(definition,props,'orb'),definition)
    }
    renderer.updateUniformValue('orb','phase',time)
    const items=options.targets ?? (count===1?[all[1]]:all)
    renderer.updateUniformValue('orb','attractorCount',items.length)
    items.forEach((item,i)=>{
        renderer.updateUniformValue('orb','target'+i,{x:item.x,y:item.y})
        renderer.updateUniformValue('orb','strength'+i,1)
        renderer.updateUniformValue('orb','light'+i,1)
        renderer.updateUniformValue('orb','targetWidth'+i,.18)
        renderer.updateUniformValue('orb','targetHeight'+i,.055)
        renderer.updateUniformValue('orb','targetCorner'+i,.0275)
        Object.entries(beamProfile(item.id)).forEach(([key,value])=>renderer.updateUniformValue('orb',key+i,value))
    })
    Object.entries(options.props ?? {}).forEach(([key,value])=>renderer.updateUniformValue('orb',key,value))
    await renderer.renderSyntheticFrame(0)
    return {state:renderer.getFailureReason(),width:document.querySelector('canvas').width,height:document.querySelector('canvas').height}
}
window.flowReady=true
