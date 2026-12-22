// Only our own shader output is generated/sampled here. No GIF/image inputs.
import {chromium} from '/Users/mac/outbox-presence/research/sinkhole/presence-ui/node_modules/playwright/index.mjs'
import sharp from 'sharp'
import {mkdir,writeFile} from 'node:fs/promises'
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-webgpu']})
const page=await browser.newPage({viewport:{width:710,height:640},deviceScaleFactor:2})
const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
await page.route('**/*.gif*',route=>{errors.push('Unexpected GIF request');return route.abort()})
await mkdir('artifacts/presence/smooth-flow',{recursive:true})
try{
    await page.goto('http://127.0.0.1:5174/flow-review.html');await page.waitForFunction(()=>window.flowReady)
    const pieces=[]
    for(const [row,variant] of ['before','after'].entries()){
        for(let i=0;i<8;i++){
            const time=6+i*.25
            const result=await page.evaluate(({time,variant})=>window.renderFlow(time,variant),{time,variant})
            if(result.state)throw Error(result.state)
            const frame=await page.screenshot({path:`artifacts/presence/smooth-flow/${variant}-${i}.png`})
            const crop=await sharp(frame).extract({left:720,top:420,width:520,height:310}).resize(390,233).png().toBuffer()
            pieces.push({input:crop,left:(i%4)*390,top:row*526+Math.floor(i/4)*263})
            pieces.push({input:Buffer.from(`<svg width="390" height="30"><text x="8" y="21" fill="white" font-size="16">${variant}: ${time.toFixed(2)} s</text></svg>`),left:(i%4)*390,top:row*526+Math.floor(i/4)*263+233})
        }
    }
    await sharp({create:{width:1560,height:1052,channels:3,background:'#111'}}).composite(pieces).png().toFile('artifacts/presence/smooth-flow/comparison.png')
    // Inspect a longer run at several phases and with one attractor as well.
    await page.evaluate(()=>window.renderFlow(13.4,'after',1));await page.screenshot({path:'artifacts/presence/smooth-flow/one-attractor.png'})
    await page.evaluate(()=>window.renderFlow(23.8,'after',3));await page.screenshot({path:'artifacts/presence/smooth-flow/three-later.png'})
    await writeFile('artifacts/presence/smooth-flow/results.json',JSON.stringify({errors,scope:'Generated shader at matched phases; reference GIF never loaded',phases:[6,6.25,6.5,6.75,7,7.25,7.5,7.75,13.4,23.8]},null,2))
    if(errors.length)throw Error(errors.join('\n'))
}finally{await browser.close()}
