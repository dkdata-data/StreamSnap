// Package the supplied 2048px StreamSnap artwork at Chrome's icon sizes.
const sharp = require('sharp')
const path = require('node:path')
async function build(source) {
  const {data, info} = await sharp(source).ensureAlpha().raw().toBuffer({resolveWithObject:true})
  if (info.width!==2048 || info.height!==2048) throw Error('Expected the original 2048px StreamSnap icon')
  // Use the logo bounds, excluding only the exterior white canvas.
  const size=1232
  for(let y=0;y<size;y++) for(let x=0;x<size;x++) {
    if(Math.min(x,y,size-1-x,size-1-y)>190) continue
    const i=((y+408)*info.width+x+408)*4
    const min=Math.min(data[i],data[i+1],data[i+2])
    data[i+3]=Math.max(0,Math.min(255,(248-min)*1.15))
  }
  const icon=sharp(data,{raw:info}).extract({left:408,top:408,width:size,height:size})
  for(const width of [16,32,48,128]) {
    await icon.clone().resize(width,width).png().toFile(path.join(__dirname,'../extension',width+'.png'))
  }
}
build(process.argv[2]).catch(e=>{console.error(e);process.exitCode=1})
