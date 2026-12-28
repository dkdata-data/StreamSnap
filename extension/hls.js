import {t} from './i18n.js'
import {httpURL} from './media.js'
import {options,checkResponse,inspect} from './access.js'

function attrs(line) {
  const matches = line.slice(line.indexOf(':')+1).matchAll(/(?:^|,)\s*([\w-]+)=("[^"]*"|[^,]*)/g)
  return Object.fromEntries(Array.from(matches, ([,k,v])=>[k,v.replace(/^"|"$/g,'')]))
}

function piece(url, range, previous) {
  if (!range) return {url}
  const m = /^(\d+)(?:@(\d+))?$/.exec(range)
  if (!m) throw Error(t('无法识别分片字节范围'))
  const start = m[2] !== undefined ? Number(m[2]) : previous?.url === url ? previous.end + 1 : NaN
  const end = start + Number(m[1]) - 1
  if (!Number.isSafeInteger(end) || end < start) throw Error(t('分片字节范围不完整'))
  return {url,start,end}
}

export function parse(text, base) {
  const lines = text.trim().split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
  if (lines.shift() !== '#EXTM3U') throw Error(t('没有读到 M3U8 清单，请检查链接是否过期或需要登录'))
  const variants = [], parts = [], tracks = []
  let stream, range, init, duration=0, closed=false, discontinuous=false, marked=false
  function resolve(uri) {
    if (!uri || uri.includes('{$')) throw Error(t('清单地址缺失或含未解析的变量'))
    return httpURL(uri,base)
  }
  for (const line of lines) {
    if (/^#EXT-X-(SESSION-)?KEY:/.test(line) && attrs(line).METHOD !== 'NONE')
      throw Error(t('此播放列表受加密保护，流闪不支持下载或预览'))
    if (line.startsWith('#EXT-X-STREAM-INF:')) stream = attrs(line)
    else if (line.startsWith('#EXT-X-MEDIA:')) {
      const a = attrs(line)
      if (a.TYPE === 'AUDIO' && a.URI) tracks.push({get label(){return t('音频 · ')+(a.NAME || a.LANGUAGE || t('独立音轨'))}, group:a['GROUP-ID'],audio:true,url:resolve(a.URI)})
    } else if (line.startsWith('#EXT-X-MAP:')) {
      const a = attrs(line)
      const map = piece(resolve(a.URI),a.BYTERANGE,init)
      if (init && JSON.stringify(init) !== JSON.stringify(map)) throw Error(t('清单含多组不同的初始化分片，暂不支持合并'))
      init = map
    } else if (line.startsWith('#EXT-X-BYTERANGE:')) range = line.split(':')[1]
    else if (line.startsWith('#EXTINF:')) {
      marked = true
      duration += parseFloat(line.slice(8)) || 0
    } else if (line === '#EXT-X-ENDLIST') closed = true
    else if (line === '#EXT-X-GAP' || line.startsWith('#EXT-X-SKIP:')) throw Error(t('清单中有缺失分片，无法完整下载'))
    else if (line === '#EXT-X-DISCONTINUITY' && parts.length) discontinuous = true
    else if (!line.startsWith('#')) {
      const url = resolve(line)
      if (stream) {
        const rate = Number(stream['AVERAGE-BANDWIDTH'] || stream.BANDWIDTH) || 0
        const resolution=stream.RESOLUTION?.replace('x',' × ')
        variants.push({url, rate, group:stream.AUDIO,get label(){
          return [resolution || t('默认画质'),rate && Math.round(rate/1000)+' kbps'].filter(Boolean).join(' · ')
        }})
        stream = undefined
      } else {
        if (!marked) throw Error(t('此链接不是标准 HLS 媒体清单'))
        parts.push(piece(url,range,parts.at(-1)))
        range = undefined
        marked = false
      }
    }
  }
  if (variants.length || tracks.length) {
    for (const v of variants) v.separate = !!v.group && tracks.some(t=>t.group === v.group)
    return {variants:variants.sort((a,b)=>b.rate-a.rate).concat(tracks)}
  }
  if (!parts.length) throw Error(t('没有找到可用的媒体分片'))
  if (!closed) throw Error(t('这是直播或未结束的清单，暂时只支持已结束的点播内容'))
  const ext = new URL(parts[0].url).pathname.split('.').pop().toLowerCase()
  const format = init || ['m4s','mp4','cmfv','cmfa','m4a'].includes(ext) ? 'mp4' : ['aac','mp3'].includes(ext) ? ext : 'ts'
  return {init,parts,duration,format,discontinuous}
}

async function request(item, signal, list=false, origin=null) {
  const {url,start,end}=item
  const headers = start == null ? {} : {Range:'bytes='+start+'-'+end}
  for (let attempt=0; ; attempt++) {
    signal.throwIfAborted()
    try {
      const res = await fetch(url,options(url,origin,{headers,signal:AbortSignal.any([signal,AbortSignal.timeout(35000)])}))
      checkResponse(res)
      if (start != null && (res.status !== 206 || !res.headers.get('content-range')?.startsWith('bytes '+start+'-'+end+'/')))
        throw Error(t('服务器没有返回指定的分片范围'))
      const limit = list ? 8*1024**2 : 128*1024**2
      if (Number(res.headers.get('content-length')) > limit) throw Error(t('单个分片或清单过大'))
      if (list) {
        const body=await res.text()
        const restricted=inspect(body)
        if(restricted) return {restricted,url:res.url}
        return parse(body,res.url)
      }
      if (/^(text\/html|application\/json|image\/)/i.test(res.headers.get('content-type'))) throw Error(t('服务器未返回媒体数据'))
      const buf = new Uint8Array(await res.arrayBuffer())
      if (!buf.length || (start != null && buf.length !== end-start+1)) throw Error(t('分片长度不正确'))
      return buf
    } catch (e) {
      if (signal.aborted) throw signal.reason
      if (attempt >= 2 || !(e instanceof TypeError || e.name === 'TimeoutError' || /^HTTP 5/.test(e.message))) throw e
      await new Promise(r=>setTimeout(r,350*(attempt+1)))
    }
  }
}

export function load(url,signal,origin) { return request({url:httpURL(url)},signal,true,origin) }

// Keep only a small window of outstanding parts and always commit in playlist order.
export async function transfer(plan, convert, signal, write, progress, origin=null) {
  const parts=plan.parts
  let bytes=0, initialized=false
  async function output(data) {
    signal.throwIfAborted()
    await write(data)
    bytes+=data.byteLength
  }
  if (plan.init) await output(await request(plan.init,signal,false,origin))
  const audioOnly=convert==='audio'
  const mux=convert ? new globalThis.muxjs.mp4.Transmuxer({remux:!audioOnly}) : null
  const chunks=[]
  mux?.on('data', event=>{
    if (audioOnly && event.type!=='audio') return
    if (!initialized) chunks.push(event.initSegment)
    initialized=true
    chunks.push(event.data)
  })
  const pending=[]
  let cursor=0
  for (let i=0;i<parts.length;i++) {
    while (pending.length < 4 && cursor < parts.length) {
      pending.push(request(parts[cursor++],signal,false,origin).then(data=>({data}),error=>({error})))
    }
    const {data,error}=await pending.shift()
    if (error) throw Error(t('第 ')+(i+1)+t(' 个分片失败 · ')+error.message)
    signal.throwIfAborted()
    if (mux) {
      mux.push(data)
      mux.flush()
      if (!chunks.length) throw Error(audioOnly?t('没有可提取的 AAC 音轨，请检查是否有独立音轨'):t('无法转换此编码，请改选原始格式'))
      for (const chunk of chunks) await output(chunk)
      chunks.length=0
    } else await output(data)
    progress(i+1,parts.length,bytes)
  }
  return bytes
}
