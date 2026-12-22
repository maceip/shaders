// One generated shader moment, no GIF data or requests.
import {chromium} from '/Users/mac/outbox-presence/research/sinkhole/presence-ui/node_modules/playwright/index.mjs';
import sharp from 'sharp';
const time=Number(process.argv[2]??6.4);
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-webgpu']});
try{
 const page=await browser.newPage({viewport:{width:710,height:640},deviceScaleFactor:2});
 await page.route('**/*.gif*',route=>route.abort());
 await page.goto('http://127.0.0.1:5174/wisp-review.html');await page.waitForFunction(()=>window.flowReady);
 const result=await page.evaluate(time=>window.renderFlow(time,'after',1,{targets:[{id:'reference-position',x:.707,y:.321}],props:{center:{x:.47,y:.522},energy:0,surfaceGlow:.15,beamPhase0:1.212655,beamRate0:.3935,beamWidth0:.702,beamBend0:.161,beamCurl0:.784,targetWidth0:.197,targetHeight0:.087,targetCorner0:.04}}),time);
 if(result.state)throw Error(result.state);
 const frame=await page.screenshot({path:`artifacts/presence/wisp-flow/reference-position-${time}.png`});
 await sharp(frame).extract({left:540,top:240,width:660,height:560}).png().toFile(`artifacts/presence/wisp-flow/reference-position-${time}-detail.png`);
}finally{await browser.close()}
