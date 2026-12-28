import {createRecorder} from './record-engine.js'
import './mux-engine.js'
let job
async function handle({op,token,streamId,fps,sound}) {
  if(op==='start') {
    if(job) throw Error('上次录制仍在保存。')
    const notify=(op,extra)=>chrome.runtime.sendMessage({target:'recording',token,op,...extra})
    const constraints={mandatory:{chromeMediaSource:'tab',chromeMediaSourceId:streamId}}
    const stream=await navigator.mediaDevices.getUserMedia({audio:constraints,video:constraints})
    try {
      const max=[24,30,60].includes(fps)?fps:30
      await stream.getVideoTracks()[0].applyConstraints({frameRate:{max}})
      const engine=await createRecorder(stream,notify,sound!==false)
      job={token,engine}
      engine.done.then(outcome=>{if(job?.token===token && !outcome) job=null})
      engine.start()
    } catch(e) {
      stream.getTracks().forEach(t=>t.stop())
      if(job?.token===token) await job.engine.discard()
      job=null
      throw e
    }
    return true
  }
  if(!job || job.token!==token) return false
  const {engine}=job
  if(op==='pauseVideo') engine.pause()
  if(op==='playVideo') engine.resume()
  if(op==='stop') engine.stop()
  if(op==='abort' || op==='release'){
    job=null
    if(op==='abort') await engine.discard()
    else await engine.release()
  }
  return true
}
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
  if(msg.target!=='recorder' || sender.id!==chrome.runtime.id || sender.tab) return
  handle(msg).then(ok=>reply({ok}),e=>reply({ok:false,error:e.message}))
  return true
})
