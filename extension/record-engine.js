export function recorderOptions(supports) {
  const types=['video/mp4;codecs=avc1.42E01E,mp4a.40.2','video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm']
  const mimeType=types.find(type=>supports(type))
  if(!mimeType) throw Error('此浏览器不支持所需的音视频录制格式。')
  return {mimeType,videoBitsPerSecond:6000000,audioBitsPerSecond:160000}
}

export async function createRecorder(stream,notify,sound=true) {
  if(!stream.getVideoTracks().length || !stream.getAudioTracks().length) throw Error('没有同时获得标签页画面和音频。')
  const options=recorderOptions(type=>MediaRecorder.isTypeSupported(type))
  const ext=options.mimeType.startsWith('video/mp4')?'mp4':'webm'
  // Keep playing the source tab's sound even when saving a silent recording.
  const output=sound?stream:new MediaStream(stream.getVideoTracks())
  if(!sound) options.mimeType=options.mimeType.split(',')[0]
  const recorder=new MediaRecorder(output,options)
  const audio=new AudioContext()
  const root=await navigator.storage.getDirectory()
  const dir=await root.getDirectoryHandle('streamsnap-recordings',{create:true})
  const temp='capture-'+crypto.randomUUID()+'.'+ext
  let writer,url,elapsed=0,since=0,queue=Promise.resolve(),failure,discarded=false,closing=false
  let resolve
  const done=new Promise(r=>{resolve=r})
  function detach(){
    for(const track of stream.getTracks()) track.stop()
    if(audio.state!=='closed') audio.close().catch(()=>{})
  }
  async function release(){
    if(url) URL.revokeObjectURL(url)
    url=null
    await dir.removeEntry(temp).catch(()=>{})
  }
  async function finalize(){
    if(closing) return
    closing=true
    detach()
    try {
      await queue
      if(failure || discarded) throw Error('录制已停止。')
      await writer.close()
      writer=null
      const file=await (await dir.getFileHandle(temp)).getFile()
      if(!file.size) throw Error('没有录到视频，请等待画面正常播放后重试。')
      url=URL.createObjectURL(file)
      const result=await notify('file',{url,ext})
      if(!result?.ok) throw Error('下载服务不可用。')
      resolve(true)
    } catch(e) {
      await writer?.abort().catch(()=>{})
      await release()
      if(!discarded) await notify('error',{error:failure || '录制保存失败，请检查编码支持和磁盘剩余空间。'}).catch(()=>{})
      resolve(false)
    }
  }
  function stop(){
    if(recorder.state!=='inactive') recorder.stop()
    else if(!since) finalize()
  }
  function state() {
    notify('state',{phase:recorder.state==='paused'?'paused':'recording',format:ext.toUpperCase(),since,elapsed}).catch(()=>stop())
  }
  try {
    audio.createMediaStreamSource(stream).connect(audio.destination)
    await audio.resume()
    writer=await (await dir.getFileHandle(temp,{create:true})).createWritable()
  } catch(e) {detach();await release();throw e}
  recorder.ondataavailable=e=>{
    if(!e.data.size || discarded) return
    queue=queue.then(()=>{if(!failure && !discarded) return writer.write(e.data)}).catch(()=>{
      failure='录制写入失败，请检查剩余磁盘空间。'
      stop()
    })
  }
  recorder.onerror=()=>{failure='标签页录制中断，请检查音视频编码和浏览器权限。';stop()}
  recorder.onstop=finalize
  for(const track of stream.getTracks()) track.addEventListener('ended',stop,{once:true})
  return {
    done,stop,release,
    start(){
      recorder.start(2000)
      since=Date.now()
      state()
    },
    pause(){
      if(recorder.state!=='recording') return
      recorder.pause()
      elapsed+=Date.now()-since
      state()
    },
    resume(){
      if(recorder.state!=='paused') return
      recorder.resume()
      since=Date.now()
      state()
    },
    async discard(){
      discarded=true
      stop()
      await done
      await release()
    }
  }
}
