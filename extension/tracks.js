import {t} from './i18n.js'
import {
  Input, MP4, MP3, BlobSource, UrlSource, Output, Mp4OutputFormat, StreamTarget,
  EncodedPacketSink, EncodedAudioPacketSource, EncodedVideoPacketSource
} from './vendor/mediabunny/mediabunny.min.mjs'
import {httpURL,workId} from './media.js'
import {fetchTrack} from './track-fetch.js'

export {workId}

export function compatible(a,b) {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b)<=Math.min(2,Math.max(.35,Math.min(a,b)*.002))
}

export function choose(primary,others) {
  const id=workId(primary.item)
  const eligible=others.filter(t=>compatible(primary.duration,t.duration) && (!id || !workId(t.item) || id===workId(t.item)))
  const same=id ? eligible.filter(t=>workId(t.item)===id) : []
  const matches=same.length?same:eligible
  if(same.length>1 && same.every(t=>t.item.name===same[0].item.name && t.duration===same[0].duration)) return same[0]
  return matches.length===1 ? matches[0] : null
}

function inputFor(item,signal) {
  const source=item.file ? new BlobSource(item.file) : new UrlSource(httpURL(item.url),{
    maxCacheSize:12*1024*1024,parallelism:1,
    requestInit:{credentials:'omit',referrerPolicy:'no-referrer'},
    getRetryDelay:()=>null,
    fetchFn:async(url,init)=>{
      const timeout=new AbortController()
      const timer=setTimeout(()=>timeout.abort(),20000)
      try {
        return await fetchTrack(item,url,init,AbortSignal.any([signal,timeout.signal,init?.signal].filter(Boolean)))
      } finally { clearTimeout(timer) }
    }
  })
  return new Input({formats:[MP4,MP3],source})
}

async function describe(track,kind) {
  if(!track) return null
  const codec=await track.getCodec()
  if(!codec) throw Error('此轨道加密或编码不受支持。')
  let duration=await track.getDurationFromMetadata()
  if(!duration || !Number.isFinite(duration)) duration=await track.computeDuration()
  if(!Number.isFinite(duration) || duration<=0) throw Error('未找到完整媒体时长，请选择完整轨道。')
  if(kind==='audio') {
    const channels=await track.getNumberOfChannels()
    return {codec,duration,channels,details:channels+t(' 声道')}
  }
  return {codec,duration,details:(await track.getCodedWidth())+' × '+(await track.getCodedHeight())}
}

export async function probe(item,signal) {
  signal.throwIfAborted()
  const input=inputFor(item,signal)
  // Dispose the reader synchronously on cancel. A pending prefetch can
  // otherwise reject after its last consumer has already read its slice.
  const dispose=()=>input.dispose()
  signal.addEventListener('abort',dispose,{once:true})
  try {
    const v=await input.getPrimaryVideoTrack()
    const a=await input.getPrimaryAudioTrack()
    if(!v && !a) throw Error('没有可用的音视频轨道。')
    const video=await describe(v,'video')
    const audio=await describe(a,'audio')
    return {item,video,audio,duration:(video||audio).duration}
  } catch(e) {
    signal.throwIfAborted()
    throw e
  } finally {
    signal.removeEventListener('abort',dispose)
    dispose()
  }
}

// Interleave packets in decode order. Only containers change, no encoding step.
export async function combine(picture,sound,writer,signal,progress) {
  signal.throwIfAborted()
  const vi=inputFor(picture.item,signal)
  let ai,output,finished=false
  const dispose=()=>{
    vi.dispose()
    if(ai && ai!==vi) ai.dispose()
  }
  signal.addEventListener('abort',dispose,{once:true})
  try {
    ai=picture===sound?vi:inputFor(sound.item,signal)
    const v=await vi.getPrimaryVideoTrack()
    const a=await ai.getPrimaryAudioTrack()
    if(!v || !a) throw Error('缺少视频或音频，已停止保存。')
    const [vc,ac]=await Promise.all([v.getCodec(),a.getCodec()])
    if(!vc || !ac) throw Error('无法读取编码，可能是受保护的轨道。')
    const vs=new EncodedVideoPacketSource(vc)
    const as=new EncodedAudioPacketSource(ac)
    const target=new StreamTarget(new WritableStream({
      write(chunk) {signal.throwIfAborted(); return writer.write(chunk)}
    }),{chunked:true,chunkSize:2*1024*1024})
    output=new Output({format:new Mp4OutputFormat({fastStart:false}),target})
    output.addVideoTrack(vs,{rotation:await v.getRotation()})
    output.addAudioTrack(as)
    const [vconfig,aconfig]=await Promise.all([v.getDecoderConfig(),a.getDecoderConfig()])
    if(!vconfig || !aconfig) throw Error('缺少媒体初始化信息，请选择完整轨道。')
    await output.start()
    const video=new EncodedPacketSink(v).packets()
    const audio=new EncodedPacketSink(a).packets()
    let [vp,ap]=await Promise.all([video.next(),audio.next()])
    if(vp.done || ap.done) throw Error('音频或视频没有有效数据。')
    let vEnd=0,aEnd=0,count=0
    let firstVideo=true,firstAudio=true
    while(!vp.done || !ap.done) {
      signal.throwIfAborted()
      if(ap.done || (!vp.done && vp.value.timestamp<=ap.value.timestamp)) {
        const p=vp.value
        await vs.add(p,firstVideo?{decoderConfig:vconfig}:undefined)
        firstVideo=false
        vEnd=Math.max(vEnd,p.timestamp+p.duration)
        vp=await video.next()
      } else {
        const p=ap.value
        await as.add(p,firstAudio?{decoderConfig:aconfig}:undefined)
        firstAudio=false
        aEnd=Math.max(aEnd,p.timestamp+p.duration)
        ap=await audio.next()
      }
      if(++count%64===0) progress(Math.min(.99,vEnd/picture.duration,aEnd/sound.duration))
    }
    if(!compatible(vEnd,aEnd) || vEnd<picture.duration-2 || aEnd<sound.duration-2) throw Error('音画时长不匹配或轨道不完整，已停止保存。')
    vs.close()
    as.close()
    signal.throwIfAborted()
    await output.finalize()
    finished=true
    progress(1)
  } catch(e) {
    signal.throwIfAborted()
    throw e
  } finally {
    signal.removeEventListener('abort',dispose)
    dispose()
    if(output && !finished) await output.cancel().catch(()=>{})
  }
}
