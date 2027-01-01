// npm run build:embed, then node harness/verify/youtube-smoke.mjs [--live]
// Default: deterministic official-API stand-in. --live: actual YouTube, never
// substitutes network responses. Both use the production CSP and referrer policy.
import { chromeBin, TEST_BROWSER_FLAGS } from './chromeBin.mjs';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { devtoolsPort, connect, client, stopChrome, settle } from './browserHarness.mjs';
const root=path.resolve(import.meta.dirname,'../..'),live=process.argv.includes('--live'),format=process.env.MNX_EMBED_FORMAT??'esm';
const headers=Object.fromEntries(fs.readFileSync(root+'/public/_headers','utf8').split('\n').filter(s=>s.startsWith('  ')).map(s=>{const at=s.indexOf(':');return [s.slice(0,at).trim(),s.slice(at+1).trim()];}));
const fixture=JSON.parse(fs.readFileSync(root+'/scenarios/lab/20-tab-part/01-standard-tuning-both/document.mnx.json'));
fixture.global.measures[0].repeatStart={};fixture.global.measures.at(-1).repeatEnd={};
const js=`(async()=>{
  const api=${format==='iife'?'window.MnxLab':"await import('/mnx-lab.esm.js')"};
  const frame=document.createElement('mnx-score-frame'),viewer=document.createElement('mnx-document-viewer'),player=document.createElement('mnx-player');
  frame.style.height='100vh';player.slot='player';frame.append(viewer,player);document.body.append(frame);
  window.test={frame,viewer,player};window.test.binding=api.bindPlayback(frame,viewer,player);
  test.binding.setDocument({id:'youtube-smoke',name:'YouTube recording',lastUpdated:0,mnxJson:${JSON.stringify(fixture)}});
  player.recordings=[{id:'youtube',kind:'youtube',name:'Official API example',video:'M7lc1UVf-VE',syncpoints:[[0,1],[1,6],[1,9,240],[2,14]]},{id:'second',kind:'youtube',name:'Another selection',video:'M7lc1UVf-VE',syncpoints:[[0,2],[1,8],[2,18]]}];
  await player.updateComplete;window.test.ready=true;
})()`;
const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://test');res.setHeader('Content-Security-Policy',headers['Content-Security-Policy']);res.setHeader('Referrer-Policy',headers['Referrer-Policy']);
  if(url.pathname==='/'){res.setHeader('Content-Type','text/html');return res.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>html,body{margin:0;height:100%;color-scheme:light}body{font:14px sans-serif}</style>${format==='iife'?'<script src="/mnx-lab.js"></script>':''}<script src="/test.js" defer></script></head><body></body></html>`);}
  if(url.pathname==='/test.js'){res.setHeader('Content-Type','text/javascript');return res.end(js);}
  const file=path.resolve(root+'/dist/embed','.'+decodeURIComponent(url.pathname));
  if(!file.startsWith(root+'/dist/embed/')||!fs.existsSync(file)){res.statusCode=404;return res.end();}
  res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.json')?'application/json':file.endsWith('.woff2')?'font/woff2':'application/octet-stream');fs.createReadStream(file).pipe(res);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const profile=fs.mkdtempSync(`${os.tmpdir()}/youtube-smoke-`),chrome=spawn(chromeBin(),[...TEST_BROWSER_FLAGS, '--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:'ignore'});
let ws,c;
const fake=`window.__ytInstances=[];window.YT={Player:class{
 constructor(frame,{events}){this.frame=frame;this.events=events;this.time=0;this.state=5;this.rate=1;this.volume=70;this.plays=0;this.last=performance.now();__ytInstances.push(this);queueMicrotask(()=>events.onReady());}
 getCurrentTime(){const now=performance.now();if(this.state===1)this.time+=(now-this.last)/1000*this.rate;this.last=now;return this.time;}
 getDuration(){return 30;}getPlayerState(){return this.state;}getPlaybackRate(){return this.rate;}getAvailablePlaybackRates(){return [.5,1,1.5,2];}getVolume(){return this.volume;}
 setPlaybackRate(rate){this.rate=rate;queueMicrotask(()=>this.events.onPlaybackRateChange({data:rate}));}setVolume(volume){this.volume=volume;}
 mute(){this.muted=true;}unMute(){this.muted=false;}isMuted(){return !!this.muted;}
 cueVideoById({startSeconds}){this.time=startSeconds;this.state=5;this.rate=1;queueMicrotask(()=>{this.events.onPlaybackRateChange({data:1});this.events.onStateChange({data:5});});}
 seekTo(time){this.time=time;this.last=performance.now();}playVideo(){this.plays++;this.last=performance.now();this.state=1;queueMicrotask(()=>this.events.onStateChange({data:1}));}
 pauseVideo(){this.getCurrentTime();this.state=2;}destroy(){this.destroyed=true;this.frame.remove();}
}};window.onYouTubeIframeAPIReady?.();`;
try{
 ws=new WebSocket(await connect(await devtoolsPort(profile)));await new Promise(r=>ws.addEventListener('open',r));c=client(ws);
 await c.send('Runtime.enable');await c.send('Page.enable');await c.send('Network.enable');
 let scripts=0;
 if(!live){await c.send('Fetch.enable',{patterns:[{urlPattern:'https://www.youtube.com/*'}]});ws.addEventListener('message',async event=>{
   const message=JSON.parse(event.data);if(message.method!=='Fetch.requestPaused')return;
   const {requestId,request}=message.params;const script=request.url.includes('/iframe_api');if(script)scripts++;
   if(script)await new Promise(r=>setTimeout(r,120));
   await c.send('Fetch.fulfillRequest',{requestId,responseCode:script&&scripts===1?503:200,responseHeaders:[{name:'Content-Type',value:script?'text/javascript':'text/html'}],body:Buffer.from(script?fake:'<!doctype html><html><body>YouTube API fixture</body></html>').toString('base64')});
 });}
 const wait=async(expr,seconds=20)=>{for(let i=0;i<seconds*10;i++){if(await c.evaluate(expr))return;await new Promise(r=>setTimeout(r,100));}throw new Error('Timed out: '+expr+'; '+await c.evaluate(`JSON.stringify({issue:test.player.playback?.issue,error:test.player.shadowRoot.textContent.slice(-800)})`));};
 await c.send('Emulation.setDeviceMetricsOverride',{width:1024,height:900,deviceScaleFactor:1,mobile:false});
 await c.send('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});await wait('window.test?.ready');
 await c.evaluate(`test.player.seek(1);const rate=test.player.shadowRoot.querySelector('input[aria-label="Playback rate"]');rate.value='1.5';rate.dispatchEvent(new Event('input'))`);
 await wait(`test.player.position.num===1n`);
 await c.evaluate(`test.player.selectSource('youtube')`);
 await wait(`!!test.frame.shadowRoot.querySelector('.youtube-notice')`);
 if(!await c.evaluate(`(()=>{const root=test.frame.shadowRoot,notice=root.querySelector('.youtube-notice'),pane=root.querySelector('.video-pane');return !pane.hidden && pane.contains(notice) && !test.player.shadowRoot.querySelector('.youtube-notice') && notice.getBoundingClientRect().top>=root.querySelector('.video-controls').getBoundingClientRect().bottom;})()`))throw new Error('Terms notice did not appear beneath the video controls');
 if(live)await wait(`!!document.querySelector('script[src*="youtube.com"]') || !!test.frame.shadowRoot.querySelector('iframe')`);
 else if(!scripts)throw new Error('YouTube did not begin loading with the terms notice');
 await c.evaluate(`[...test.frame.shadowRoot.querySelectorAll('button')].find(b=>b.textContent==='Hide').click()`);
 await wait(`!test.frame.shadowRoot.querySelector('.youtube-notice')`);
 if(!await c.evaluate(`localStorage.getItem('mnx-player-youtube-terms-hidden')==='true'`))throw new Error('Terms dismissal was not saved');
 if(!live){
   await wait(`test.player.playback?.kind==='youtube' && !test.player.playback.loading`,25);
   // The failure and its retry are the video's: in the pane, never under the tray.
   if(!await c.evaluate(`(()=>{const root=test.frame.shadowRoot,error=root.querySelector('.youtube-error');return !!error && root.querySelector('.video-pane').contains(error) && error.textContent.includes('Playback unavailable') && !test.player.shadowRoot.querySelector('[role=alert]');})()`))throw new Error('YouTube failure did not appear in the video pane');
   await c.evaluate(`[...test.frame.shadowRoot.querySelectorAll('button')].find(b=>b.textContent==='Retry video').click()`);
   await wait(`!test.frame.shadowRoot.querySelector('.youtube-error')`);
 }
 await wait(`test.player.playback?.kind==='youtube' && !test.player.playback.loading`,25);
 const ready=await c.evaluate(`({source:test.player.sourceId,issue:test.player.playback.issue,state:test.player.playback.state,time:test.player.playback.mediaTime,iframe:test.frame.shadowRoot.querySelector('iframe')?.src})`);
 console.log('YouTube ready',JSON.stringify({live,format,...ready}));
 if(ready.issue)throw new Error(ready.issue);
 await wait(`test.player.playback.rate===1.5`);
 const geometry=await c.evaluate(`(()=>{const f=test.frame.shadowRoot.querySelector('iframe'),b=f.getBoundingClientRect();return {width:b.width,height:b.height,top:b.top,bottom:b.bottom,referrer:f.referrerPolicy,controls:new URL(f.src).searchParams.get('controls')};})()`);
 if(geometry.width<200||geometry.height<200||geometry.bottom>900||geometry.controls!=='1')throw new Error('Invalid video geometry '+JSON.stringify(geometry));
 const controls=await c.evaluate(`(()=>{const root=test.frame.shadowRoot, video=root.querySelector('iframe').getBoundingClientRect(), buttons=root.querySelector('.video-controls').getBoundingClientRect();return buttons.top>=video.bottom && buttons.left>=video.left && buttons.right<=video.right && !test.player.shadowRoot.querySelector('.youtube-panel');})()`);
 if(!controls)throw new Error('YouTube controls are not beneath the left video');
 await c.evaluate(`[...test.frame.shadowRoot.querySelectorAll('button')].find(b=>b.textContent==='Terms and privacy').click()`);
 await wait(`!!test.frame.shadowRoot.querySelector('.youtube-notice')`);
 await c.evaluate(`[...test.frame.shadowRoot.querySelectorAll('button')].find(b=>b.textContent==='Hide').click()`);
 await c.evaluate(`window.dividerEvents=[];test.frame.addEventListener('video-divider-change',e=>dividerEvents.push(e.detail))`);
 const layout=await c.evaluate(`(()=>{const root=test.frame.shadowRoot, video=root.querySelector('iframe'), score=root.querySelector('.score');window.originalVideo=video;const divider=root.querySelector('.video-divider');divider.dispatchEvent(new KeyboardEvent('keydown',{key:'Home'}));return video.getBoundingClientRect().right<=score.getBoundingClientRect().left;})()`);
 if(!layout)throw new Error('Video is not left of the score');
 await new Promise(r=>setTimeout(r,100));
 if(!await c.evaluate(`test.frame.shadowRoot.querySelector('iframe').getBoundingClientRect().width===200`))throw new Error('Minimum video width failed');
 await c.evaluate(`test.frame.shadowRoot.querySelector('.video-divider').dispatchEvent(new KeyboardEvent('keydown',{key:'End'}))`);
 await new Promise(r=>setTimeout(r,100));
 if(!await c.evaluate(`Math.abs(test.frame.shadowRoot.querySelector('iframe').getBoundingClientRect().width-test.frame.clientWidth*.75)<1 && originalVideo===test.frame.shadowRoot.querySelector('iframe')`))throw new Error('Maximum width or stable iframe failed');
 // The divider leaves as a share of the frame, for a host to keep.
 if(!await c.evaluate(`dividerEvents.length===2 && dividerEvents[1]===75 && test.frame.videoDividerPercent===75`))throw new Error('Divider keys did not report the share '+await c.evaluate('JSON.stringify(dividerEvents)'));
 const divider=await c.evaluate(`(()=>{const b=test.frame.shadowRoot.querySelector('.video-divider').getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+100};})()`);
 await c.send('Input.dispatchMouseEvent',{type:'mouseMoved',...divider});
 await c.send('Input.dispatchMouseEvent',{type:'mousePressed',...divider,button:'left',clickCount:1});
 await c.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:divider.x+1,y:divider.y,button:'left',buttons:1});
 await new Promise(r=>setTimeout(r,100));
 await c.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:divider.y,button:'left',buttons:1});
 await c.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:1,y:divider.y,button:'left',clickCount:1});
 await new Promise(r=>setTimeout(r,100));
 if(!await c.evaluate(`test.frame.shadowRoot.querySelector('iframe').getBoundingClientRect().width===200 && originalVideo===test.frame.shadowRoot.querySelector('iframe') && originalVideo.style.pointerEvents==='' `))throw new Error('Pointer resize failed '+await c.evaluate(`JSON.stringify({width:test.frame.shadowRoot.querySelector('iframe').getBoundingClientRect().width,pointer:test.frame.shadowRoot.querySelector('iframe').style.pointerEvents})`));
 if(!await c.evaluate(`dividerEvents.length===3 && dividerEvents[2]===Math.round(200/test.frame.clientWidth*1000)/10`))throw new Error('Drag release did not report the share '+await c.evaluate('JSON.stringify(dividerEvents)'));
 // A host's share sizes the pane against the frame's width, not a remembered pixel count.
 await c.evaluate(`test.frame.videoDividerPercent=50`);await new Promise(r=>setTimeout(r,100));
 if(!await c.evaluate(`Math.abs(test.frame.shadowRoot.querySelector('.video-pane').getBoundingClientRect().width-test.frame.clientWidth*.5)<1 && dividerEvents.length===3`))throw new Error('Host divider share was not applied');
 if(live){
  await new Promise(r=>setTimeout(r,2000));
  const b=await c.evaluate(`(()=>{const b=test.frame.shadowRoot.querySelector('iframe').getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2};})()`);
  await c.send('Input.dispatchMouseEvent',{type:'mousePressed',...b,button:'left',clickCount:1});await c.send('Input.dispatchMouseEvent',{type:'mouseReleased',...b,button:'left',clickCount:1});
 }else await c.evaluate(`test.player.play()`);
 await wait(`test.player.playback.state==='playing'`,15);
 // The clock has to reach the repeat's second pass and light it: wait for that, not a second.
 await wait(`test.viewer.playbackState.highlight.length>0&&test.player.scorePosition?.ordinal===1`,10);
 const playing=await c.evaluate(`({time:test.player.playback.mediaTime,ordinal:test.player.scorePosition?.ordinal,highlight:test.viewer.playbackState.highlight.length,rates:test.player.playback.capabilities.rate.values,issue:test.player.playback.issue})`);
 console.log('YouTube playing',JSON.stringify(playing));
 if(!playing.highlight||playing.ordinal!==1)throw new Error('YouTube clock did not follow the mapped repeat');
 await c.evaluate(`test.player.pause()`);await c.evaluate(`test.player.seekScorePosition({ordinal:0,metricOffset:{num:0n,den:1n}})`);
 const sought=await c.evaluate(`({time:test.player.playback.mediaTime,ordinal:test.player.scorePosition?.ordinal,issue:test.player.playback.issue})`);console.log('YouTube seek',JSON.stringify(sought));
 if(sought.ordinal!==0)throw new Error('YouTube score seek failed');
 await c.evaluate(`test.frame.shadowRoot.querySelector('.video-divider').dispatchEvent(new KeyboardEvent('keydown',{key:'End'}))`);
 // More under the video than there is room for: that scrolls, and the video neither moves nor lies under its scrollbar.
 // (A desktop that draws scrollbars over the content put the column's own over the video, and Play was refused.)
 const crowd=await c.evaluate(`(async()=>{const r=test.frame.shadowRoot,video=r.querySelector('iframe'),e=document.createElement('div');e.id='tall';e.slot='lyrics';e.style.minHeight='900px';test.frame.append(e);await new Promise(d=>setTimeout(d,100));
  const top=video.getBoundingClientRect().top,holds=[],scrolled=[];for(let n=e.assignedSlot;n&&n!==r;n=n.parentNode){const was=n.scrollTop;n.scrollTop=50;if(n.scrollTop!==was){scrolled.push(n.className);if(n.contains(video))holds.push(n.className);}}
  const moved=video.getBoundingClientRect().top-top;return {holds,scrolled,moved};})()`);
 if(crowd.holds.length||crowd.moved||!crowd.scrolled.length)throw new Error('The video scrolls with what is under it '+JSON.stringify(crowd));
 await c.evaluate(`test.player.play()`);await wait(`test.player.playback.state==='playing'`);await c.evaluate(`test.player.pause();document.getElementById('tall').remove()`);await settle(c);
 await c.send('Emulation.setDeviceMetricsOverride',{width:360,height:800,deviceScaleFactor:1,mobile:true});await settle(c);
 // A phone held upright: the video across the top, a strip of lyrics under it, a side panel over the
 // score alone. Each is where it is so that the video stays uncovered and plays, and the score keeps real room.
 const phone=`(()=>{const r=test.frame.shadowRoot,box=e=>e.getBoundingClientRect(),b=box(r.querySelector('iframe')),score=box(r.querySelector('.pane')),lyrics=document.getElementById('lyrics');return {stacked:test.frame.stacked,width:b.width,height:b.height,top:b.top,bottom:b.bottom,scoreTop:score.top,scoreHeight:score.height,scoreWidth:score.width,divider:box(r.querySelector('.video-divider')).width,lyricsTop:lyrics?box(lyrics).top:null,lyricsHeight:lyrics?box(lyrics).height:null};})()`;
 const mobile=await c.evaluate(phone);
 if(!mobile.stacked||mobile.width!==360||mobile.height<200||mobile.bottom>mobile.scoreTop||mobile.scoreWidth!==360||mobile.divider!==0||mobile.scoreHeight<150)throw new Error('Video is not above the score on a phone '+JSON.stringify(mobile));
 await c.evaluate(`const add=(id,slot)=>{const e=document.createElement('div');e.id=id;e.slot=slot;e.style.background='white';test.frame.append(e);};add('lyrics','lyrics');add('side','side')`);await settle(c);
 const crowded=await c.evaluate(phone);
 if(crowded.lyricsTop<crowded.bottom||crowded.lyricsHeight>120||crowded.lyricsTop+crowded.lyricsHeight>crowded.scoreTop||crowded.scoreHeight<100)throw new Error('Lyrics are not a strip above the score '+JSON.stringify(crowded));
 const side=await c.evaluate(`(()=>{const s=document.getElementById('side').getBoundingClientRect(),p=test.frame.shadowRoot.querySelector('.pane').getBoundingClientRect();return s.top===p.top&&s.height===p.height&&s.width===p.width;})()`);
 if(!side)throw new Error('A side panel does not lie over the score');
 await c.evaluate(`test.player.play()`);await wait(`test.player.playback.state==='playing'`);await c.evaluate(`test.player.pause();document.getElementById('lyrics').remove();document.getElementById('side').remove()`);await settle(c);
 if(!live){
  // A browser that refuses the page's Play until a press on the video itself: words saying so, nothing that
  // reloads the video, and the press works. The stand-in can't be pressed, so it reports what the press reports.
  await c.evaluate(`{const p=__ytInstances.at(-1);window.ytPlay=p.playVideo;p.playVideo=function(){queueMicrotask(()=>this.events.onAutoplayBlocked());};test.player.play();}`);
  await wait(`test.frame.shadowRoot.querySelector('.youtube-error')?.textContent.includes('Press Play on the video itself')`);
  const blocked=await c.evaluate(`test.frame.shadowRoot.querySelector('.youtube-error').textContent`);
  if(blocked.includes('Playback unavailable')||blocked.includes('Retry'))throw new Error('A refused start reads as a failure: '+blocked);
  await c.evaluate(`{const p=__ytInstances.at(-1);p.playVideo=window.ytPlay;p.state=1;p.last=performance.now();p.events.onStateChange({data:1});}`);
  await wait(`test.player.playback.state==='playing'&&!test.frame.shadowRoot.querySelector('.youtube-error')`);
  await c.evaluate(`test.player.pause()`);
 }
 await c.evaluate(`test.player.play()`);await wait(`test.player.playback.state==='playing'`);
 // Focusing the score takes the tray away and pauses the video; the mark brings the tray back and Play resumes.
 await c.evaluate(`test.frame.shadowRoot.querySelector('.focus-mark').click()`);await wait(`test.frame.focused && !test.frame.shadowRoot.querySelector('.strip.bottom') && !test.player.playback.wantsPlayback`);
 await c.evaluate(`test.frame.shadowRoot.querySelector('.focus-mark').click()`);await wait(`!test.frame.focused && !!test.frame.shadowRoot.querySelector('.strip.bottom')`);
 await c.evaluate(`test.player.play()`);await wait(`test.player.playback.state==='playing'`);
 if(!live){
  const tab=await c.send('Target.createTarget',{url:'about:blank'});await wait(`!test.player.playback.wantsPlayback`);
  await c.send('Page.bringToFront');await c.send('Target.closeTarget',{targetId:tab.result.targetId});
  await new Promise(r=>setTimeout(r,150));if(await c.evaluate(`test.player.playback.wantsPlayback`))throw new Error('Hidden tab resumed automatically');
  await c.evaluate(`test.player.play()`);await wait(`test.player.playback.state==='playing'`);
  await c.evaluate(`test.frame.shadowRoot.querySelector('iframe').requestFullscreen()`);await new Promise(r=>setTimeout(r,150));
  if(!await c.evaluate(`test.player.playback.wantsPlayback`))throw new Error('Fullscreen incorrectly paused video');
  await c.evaluate(`document.exitFullscreen()`);
  await c.evaluate(`const cover=document.createElement('div');cover.id='cover';cover.style.cssText='position:fixed;inset:0;z-index:999999;background:white';document.body.append(cover)`);await wait(`!test.player.playback.wantsPlayback`);
  await c.evaluate(`document.getElementById('cover').remove();test.player.play()`);await wait(`test.player.playback.state==='playing'`);
  await c.evaluate(`test.frame.style.visibility='hidden'`);await wait(`!test.player.playback.wantsPlayback`);await c.evaluate(`test.frame.style.visibility=''`);await new Promise(r=>setTimeout(r,150));
  if(await c.evaluate(`test.player.playback.wantsPlayback`))throw new Error('Visibility resumed autoplay');
  await c.evaluate(`test.player.selectSource('second')`);await wait(`!test.player.playback.loading`);if(scripts!==2)throw new Error('API loaded more than once');
  await c.evaluate(`test.player.selectSource('synth');test.player.selectSource('youtube');test.player.selectSource('second')`);await wait(`test.player.sourceId==='second'&&!test.player.playback.loading`);
 }
 const shot=await c.send('Page.captureScreenshot');fs.writeFileSync(`/tmp/youtube-${live?'live':format}.png`,Buffer.from(shot.result.data,'base64'));
 await c.evaluate(`[...test.frame.shadowRoot.querySelectorAll('button')].find(b=>b.textContent==='Close video').click()`);
 await wait(`test.player.sourceId==='synth' && !test.player.playback.wantsPlayback`);
 if(!await c.evaluate(`test.frame.shadowRoot.querySelector('.video-pane').hidden && test.frame.shadowRoot.querySelector('.score').getBoundingClientRect().left===test.frame.getBoundingClientRect().left`))throw new Error('Video pane remained after switching to synth');
 await c.evaluate(`test.player.remove()`);
 if(!live && await c.evaluate(`__ytInstances.some(p=>!p.destroyed)`))throw new Error('YouTube instance leaked');
 if(c.logs.length)throw new Error(c.logs.join('\n'));
 console.log('YouTube smoke OK',JSON.stringify({live,format,geometry,mobile,scripts}));
}catch(error){if(c){const shot=await c.send('Page.captureScreenshot');if(shot.result?.data)fs.writeFileSync(`/tmp/youtube-${live?'live':format}-failure.png`,Buffer.from(shot.result.data,'base64'));}console.error('YouTube smoke FAILED',error.message);process.exitCode=1;}
finally{
 // Ask Chrome to close itself first; stopChrome() takes it down if it has not.
 if(chrome.exitCode===null&&c&&ws?.readyState===WebSocket.OPEN){let t;await Promise.race([c.send('Browser.close'),new Promise(r=>{t=setTimeout(r,1000);})]);clearTimeout(t);}
 await stopChrome(chrome,2000);
 ws?.close();server.close();
 await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});
}
