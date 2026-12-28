import {checkResponse} from './access.js'

const pageError='原播放页无法读取该轨道。请保持原页打开，刷新后重新播放并匹配。若仍被拒绝，请使用平台允许的下载方式。'

// Forward the unchanged URL only to the original document. Do not reconstruct
// signatures, read cookies or copy authentication headers.
function requestFromPage(item,range,signal) {
  signal.throwIfAborted()
  const port=chrome.tabs
    ?chrome.tabs.connect(item.sourceTab,{name:'streamsnap-track',documentId:item.documentId})
    :chrome.runtime.connect({name:'mux-track'})
  if(!chrome.tabs) port.postMessage({tabId:item.sourceTab,documentId:item.documentId})
  let pending,closed=false,timer
  function finish(error) {
    if(closed) return
    closed=true
    signal.removeEventListener('abort',cancel)
    clearTimeout(timer)
    port.disconnect()
    pending?.reject(error || Error(pageError))
    pending=null
  }
  const cancel=()=>finish(signal.reason)
  signal.addEventListener('abort',cancel,{once:true})
  port.onDisconnect.addListener(()=>{
    void chrome.runtime.lastError
    finish(Error('原播放页已关闭或刷新，请回原页播放后点「重新匹配」。'))
  })
  port.onMessage.addListener(msg=>{
    if(msg.failed) return finish(Error(pageError))
    clearTimeout(timer)
    pending?.resolve(msg)
    pending=null
  })
  const receive=msg=>new Promise((resolve,reject)=>{
    if(closed) return reject(signal.reason || Error(pageError))
    pending={resolve,reject}
    timer=setTimeout(()=>finish(Error('原播放页读取超时，请检查网络后重试。')),30000)
    port.postMessage(msg)
  })
  return receive({url:item.url,range}).then(({status,headers})=>{
    if(!headers) {
      finish()
      checkResponse({status,ok:false})
      throw Error(pageError)
    }
    const body=new ReadableStream({
      async pull(controller) {
        const msg=await receive({pull:true})
        if(msg.done) {controller.close();finish();return}
        const binary=atob(msg.data)
        const bytes=new Uint8Array(binary.length)
        for(let i=0;i<bytes.length;i++) bytes[i]=binary.charCodeAt(i)
        controller.enqueue(bytes)
      },
      cancel:()=>finish()
    })
    return new Response(body,{status,headers})
  })
}

// A server may ignore Range and return a complete file. Slice that stream
// locally from the requested offset. Never keep the entire file in memory.
export function trackResponse(res,range,knownSize) {
  try {
    checkResponse(res)
    if(/^(text\/|application\/(?:json|xml))/i.test(res.headers.get('content-type')||''))
      throw Error('媒体地址返回了网页或错误信息，请回原页确认权限。')
    if(!res.body) throw Error('轨道内容为空。')
    const offset=Number(/^bytes=(\d+)-$/.exec(range)?.[1])
    if(!Number.isSafeInteger(offset)) throw Error('无效的轨道读取范围。')
    if(res.status===206) {
      const cr=res.headers.get('content-range')
      if(cr && Number(/^bytes (\d+)-/i.exec(cr)?.[1])!==offset) throw Error('服务器返回了错误的轨道位置。')
      return res
    }
    const size=Number(res.headers.get('content-length')) || knownSize
    if(res.status!==200 || res.headers.has('content-encoding') || !Number.isSafeInteger(size) || size<=offset ||
      (knownSize && knownSize!==size)) throw Error('服务器未提供有效的分段或完整文件长度，请重新播放并匹配。')
    let skip=offset,received=0
    const body=res.body.pipeThrough(new TransformStream({
      transform(chunk,controller) {
        received+=chunk.length
        if(received>size) throw Error('轨道长度发生变化，请重新匹配。')
        if(skip>=chunk.length) {skip-=chunk.length;return}
        controller.enqueue(chunk.subarray(skip))
        skip=0
      },
      flush(){if(received!==size) throw Error('轨道数据不完整，请重新匹配。')}
    }))
    return new Response(body,{status:206,headers:{
      'Content-Range':'bytes '+offset+'-'+(size-1)+'/'+size,
      'Content-Length':String(size-offset)
    }})
  } catch(e) {
    res.body?.cancel().catch(()=>{})
    throw e
  }
}

export async function fetchTrack(item,url,init,signal) {
  const range=new Headers(init.headers).get('range')
  const fromPage=Number.isInteger(item.sourceTab) && item.documentId && item.bili
  const res=fromPage?await requestFromPage(item,range,signal):await fetch(url,{...init,signal})
  return trackResponse(res,range,item.size)
}
