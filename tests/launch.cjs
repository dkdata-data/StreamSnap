const {chromium}=require('playwright')
const path=require('node:path')
module.exports = async function launch(language='zh-CN') {
  const dir=process.env.TEST_EXTENSION_DIR ? path.resolve(process.env.TEST_EXTENSION_DIR) : path.resolve(__dirname,'../extension')
  const ctx=await chromium.launchPersistentContext('',{
    channel:process.env.TEST_CHANNEL || 'msedge', headless:true,
    args:['--disable-extensions-except='+dir,'--load-extension='+dir,'--no-first-run','--disable-background-networking']
  })
  try {
    const worker=ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker',{timeout:6000})
    // Existing assertions use Chinese labels, independent of the test machine.
    if(language!=='auto') await worker.evaluate(language=>chrome.storage.local.set({language}),language)
    // Close test tabs while Edge is still running, so the shell has time to
    // remove individual tab entries before the temporary profile shuts down.
    const initial=ctx.pages()[0]
    async function cleanup() {
      try {
        for(const tab of ctx.pages().reverse()) {
          if(tab!==initial && !tab.isClosed() && !tab.url().endsWith('/recorder.html')) {
            // Edge can stall on a single tab after a download. Always
            // proceed to close the temporary browser context in that case.
            await Promise.race([tab.close().catch(()=>{}),new Promise(resolve=>setTimeout(resolve,2500).unref())])
          }
        }
        if(initial && !initial.isClosed()) await new Promise(resolve=>setTimeout(resolve,600))
      } finally {await ctx.close()}
    }
    return {ctx,worker,base:new URL('.',worker.url()).href,cleanup}
  } catch (err) { await ctx.close(); throw err }
}
if(require.main===module) module.exports().then(async ({cleanup,base})=>{console.log(base);await cleanup()})
