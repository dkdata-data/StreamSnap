// A single public watch-page smoke test, in a temporary browser profile.
// Only report playback state and resource counts. No media download.
const launch=require('./launch.cjs')
async function check() {
  const {ctx,base,worker,cleanup}=await launch()
  try {
    const page=await ctx.newPage()
    page.setDefaultTimeout(15000)
    const res=await page.goto('https://www.youtube.com/watch?v=7OFVKTmT1pI',{waitUntil:'domcontentloaded'})
    console.log('HTTP status',res.status())
    const id=await worker.evaluate(async()=> (await chrome.tabs.query({active:true,currentWindow:true}))[0].id)
    await page.waitForTimeout(5500)
    console.log('Page title',await page.title())
    console.log('Player',await page.evaluate(()=>{
      const v=document.querySelector('video')
      return {found:!!v,playing:v?!v.paused:false,ready:v?.readyState,width:v?.videoWidth,
        notice:document.querySelector('.ytp-error-content-wrap,.yt-playability-error-supported-renderers')?.innerText?.slice(0,200) || document.body.innerText.slice(0,180)}
    }))
    const popup=await ctx.newPage()
    await popup.addInitScript(tabId=>{if(location.protocol==='chrome-extension:')chrome.tabs.query=async()=>[await chrome.tabs.get(tabId)]},id)
    await popup.goto(base+'popup.html')
    await popup.waitForTimeout(1200)
    console.log('Plugin result',await popup.locator('#count').innerText(),await popup.locator('#siteHint').innerText(),await popup.locator('article .meta p').allInnerTexts())
    await popup.click('#pageQuality')
    await popup.waitForTimeout(1600)
    console.log('Page quality selector',await popup.locator('#pageMenu').innerText())
  } finally {await cleanup()}
}
check().catch(e=>{console.error(e.message);process.exitCode=1})
