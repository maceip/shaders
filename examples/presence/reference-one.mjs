// Decode one explicitly selected reference frame. No iteration over GIF frames.
import {chromium} from '/Users/mac/outbox-presence/research/sinkhole/presence-ui/node_modules/playwright/index.mjs'
import {writeFile} from 'node:fs/promises'
import sharp from 'sharp'
const frame=Number(process.argv[2]);
if(!Number.isInteger(frame)||frame<1||frame>439)throw Error('Choose one frame, 1 through 439');
const browser=await chromium.launch({channel:'chrome',headless:true});
try {
 const page=await browser.newPage();await page.goto('http://127.0.0.1:5174/flow-review.html');
 const data=await page.evaluate(async frame=>{
  const data=await(await fetch('/reference.gif')).arrayBuffer();
  const decoder=new ImageDecoder({data,type:'image/gif'});await decoder.tracks.ready;
  const {image}=await decoder.decode({frameIndex:frame-1,completeFramesOnly:true});
  const canvas=document.createElement('canvas');canvas.width=990;canvas.height=640;
  canvas.getContext('2d').drawImage(image,0,0);image.close();decoder.close();
  return canvas.toDataURL('image/png').split(',')[1];
 },frame);
 const bytes=Buffer.from(data,'base64');
 await writeFile(`artifacts/presence/wisp-ref-${frame}.png`,bytes);
 await sharp(bytes).extract({left:410,top:120,width:330,height:280}).resize(660,560).png().toFile(`artifacts/presence/wisp-ref-${frame}-detail.png`);
}finally{await browser.close()}
