// Run only in the original Bilibili document. Only the extension's own
// views can open this port. Browser CORS and the page's referrer policy apply.
chrome.runtime.onConnect.addListener(port=>{
  if(port.name!=='streamsnap-track' || port.sender?.id!==chrome.runtime.id ||
    !(!port.sender.tab && (!port.sender.url || port.sender.url===chrome.runtime.getURL('background.js'))) &&
    !['merge','popup','studio'].some(page=>port.sender.url?.split('#')[0]===chrome.runtime.getURL(page+'.html'))) return
  const abort=new AbortController()
  port.onDisconnect.addListener(()=>abort.abort())
  let reader,busy=false,started=false
  const send=msg=>{if(!abort.signal.aborted) port.postMessage(msg)}
  port.onMessage.addListener(async msg=>{
    if(busy || abort.signal.aborted) return
    busy=true
    try {
      if(!started) {
        started=true
        const url=new URL(msg.url)
        if(url.protocol!=='https:' || !/(^|\.)bilivideo\.(com|cn)$/.test(url.hostname) ||
          url.username || url.password || !/^bytes=\d+-$/.test(msg.range)) throw Error()
        const res=await fetch(url,{headers:{Range:msg.range},credentials:'omit',mode:'cors',
          redirect:'error',signal:abort.signal})
        if(!res.ok || !res.body) {
          res.body?.cancel().catch(()=>{})
          return send({status:res.status})
        }
        reader=res.body.getReader()
        const headers={}
        for(const name of ['content-type','content-length','content-range','content-encoding']) {
          if(res.headers.has(name)) headers[name]=res.headers.get(name)
        }
        send({status:res.status,headers})
      } else if(msg.pull && reader) {
        const {done,value}=await reader.read()
        if(done) return send({done:true})
        // One chunk per pull bounds the data in flight even for large tracks.
        let bytes=''
        for(let i=0;i<value.length;i+=16384) bytes+=String.fromCharCode(...value.subarray(i,i+16384))
        send({data:btoa(bytes)})
      }
    } catch {send({failed:true})}
    finally {busy=false}
  })
})
