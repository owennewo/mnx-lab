// Run after npm run build. Production Studio with a fixture LibraryClient and
// seekable HTTP PCM; authorization and R2 behavior are covered by library-access.
import { chromeBin, TEST_BROWSER_FLAGS } from './chromeBin.mjs';
import os from 'node:os';
import fs from 'node:fs';
import http from 'node:http';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { serveStatic } from './staticServer.mjs';
import { devtoolsPort, connect, client } from './browserHarness.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url));
const fixture=JSON.parse(fs.readFileSync(root+'scenarios/lab/20-tab-part/01-standard-tuning-both/document.mnx.json'));
const hz=8000, pcm=Buffer.alloc(44+hz*30*2);
pcm.write('RIFF');pcm.writeUInt32LE(pcm.length-8,4);pcm.write('WAVEfmt ',8);pcm.writeUInt32LE(16,16);pcm.writeUInt16LE(1,20);pcm.writeUInt16LE(1,22);pcm.writeUInt32LE(hz,24);pcm.writeUInt32LE(hz*2,28);pcm.writeUInt16LE(2,32);pcm.writeUInt16LE(16,34);pcm.write('data',36);pcm.writeUInt32LE(pcm.length-44,40);
for(let i=0;i<hz*30;i++)pcm.writeInt16LE(Math.round(500*Math.sin(i*2*Math.PI*220/hz)),44+i*2);
let ranges=0;
const audio=http.createServer((req,res)=>{
 const match=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range??''),start=match?Number(match[1]):0,end=match&&match[2]?Math.min(Number(match[2]),pcm.length-1):pcm.length-1;
 if(match)ranges++;
 res.writeHead(match?206:200,{'Content-Type':'audio/wav','Accept-Ranges':'bytes','Content-Length':end-start+1,...(match?{'Content-Range':`bytes ${start}-${end}/${pcm.length}`}:{})});res.end(pcm.subarray(start,end+1));
});
await new Promise(r=>audio.listen(0,'127.0.0.1',r));
const server=await serveStatic(root+'dist/client'),profile=fs.mkdtempSync(`${os.tmpdir()}/recording-studio-`);
const chrome=spawn(chromeBin(),[...TEST_BROWSER_FLAGS, '--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:'ignore'});
let ws;
try {
 ws=new WebSocket(await connect(await devtoolsPort(profile)));await new Promise(r=>ws.addEventListener('open',r));const c=client(ws);
 await c.send('Page.enable');await c.send('Runtime.enable');
 await c.send('Page.addScriptToEvaluateOnNewDocument',{source:`const realFetch=window.fetch;window.fetch=(...args)=>String(args[0]).includes('/api/')?Promise.resolve(new Response('{}',{status:401})):realFetch(...args);`});
 await c.send('Page.navigate',{url:`http://127.0.0.1:${server.port}/studio/`});
 for(let i=0;i<80;i++){if(await c.evaluate(`!!customElements.get('mnx-studio-piece')`))break;await new Promise(r=>setTimeout(r,100));}
 const result=await c.evaluate(`(async()=>{
   const check=(v,m)=>{if(!v)throw new Error(m);},delay=ms=>new Promise(r=>setTimeout(r,ms));
   document.body.replaceChildren();const page=document.createElement('mnx-studio-piece');page.style.height='800px';
   const score=${JSON.stringify(fixture)};score.global.measures[0].repeatStart={};score.global.measures.at(-1).repeatEnd={};
   const saved=[];let gate;page.client={canonical:async id=>{if(id==='next')await new Promise(r=>gate=r);return {bytes:new TextEncoder().encode(JSON.stringify(score)),filename:'fixture.mnx.json'};},piece:async id=>({snapshot:{piece:{id,revision:0},tags:[],...(id==='kept'?{prefs:{source:'audio',videoDividerPercent:60}}:{}),recordings:[{id:'audio',kind:'audio',name:'Studio take',syncpoints:JSON.stringify([[0,1],[1,6],[2,11]])},{id:'youtube',kind:'youtube',name:'Linked video',external_id:'M7lc1UVf-VE',syncpoints:'[[0,1],[1,6],[2,11]]'}]}}),opened:async()=>{},savePrefs:async(id,prefs)=>{saved.push([id,prefs]);},recordingUrl:()=>${JSON.stringify(`http://127.0.0.1:${audio.address().port}/audio.wav`)}};
   page.pieceId='first';document.body.append(page);
   for(let i=0;i<100&&!page.shadowRoot?.querySelector('mnx-player')?.performance;i++)await delay(50);
   const player=page.shadowRoot.querySelector('mnx-player'),viewer=page.shadowRoot.querySelector('mnx-document-viewer');
   check(player.recordings.length===2&&player.recordings[0].name==='Studio take','Studio did not pass audio rows to player');
   check(player.recordings[1].kind==='youtube'&&player.recordings[1].video==='M7lc1UVf-VE','Studio missed YouTube rows');
   check(await player.selectSource('audio'),'Studio source could not map');await player.play();
   // The take's first bar is at 1s: play from 0 runs through its pre-roll before the score lights.
   for(let i=0;i<60&&!(viewer.playbackState?.highlight.length>0);i++)await delay(50);
   check(player.playback.state==='playing'&&viewer.playbackState.highlight.length>0,'Studio media did not follow');
   const frame=page.shadowRoot.querySelector('mnx-score-frame');
   // The position readout is the tray's (the frame's own went with its edge grips): BAR a bar
   // number (its time through raised), BEAT the beat beside it.
   check(/^\\d+$/.test(player.shadowRoot.querySelector('.field.pos output .place > span')?.textContent ?? '')
     && /^\\d/.test(player.shadowRoot.querySelector('.field.beat output .place > span')?.textContent ?? ''),'Tray did not read media position');
   // Follow plays along to the recording: its cursor is where the sync says the recording is, and the music does not stop for the switch.
   const at=()=>{const p=player.scorePosition,m=player.performance.measures[p.ordinal],n=r=>Number(r.num)/Number(r.den);return (n(m.position)+n(p.metricOffset)-n(m.from))*4;};
   page.setMode('follow');let follow;for(let i=0;i<100&&!((follow=page.shadowRoot.querySelector('mnx-play-along'))?.session?.timeline&&follow.session.following.cursor.beat>0);i++)await delay(50);
   await delay(300);await new Promise(r=>requestAnimationFrame(r));
   check(player.playback.state==='playing'&&player.sourceId==='audio','Follow stopped the recording');
   check(at()>0&&Math.abs(follow.session.following.cursor.beat-at())<.3,'Follow is not with the recording: '+follow.session.following.cursor.beat+' for '+at());
   page.setMode('edit');await page.updateComplete;check(player.playback.state==='playing','Edit stopped the recording');
   await player.seekScorePosition({ordinal:1,metricOffset:{num:0n,den:1n}});check(Math.abs(player.playback.mediaTime-6)<.1,'HTTP audio could not seek');
   await delay(900);// The recording alone: the synth plays along only once it is asked to.
   const layers={synth:false,click:false,clickLevel:0.6,recordingLevel:1,synthLevel:1};check(JSON.stringify(saved)===JSON.stringify([['first',{source:'audio',layers}]]),'Studio did not store the source it was left on: '+JSON.stringify(saved));
   // The video divider is kept beside the source, as the frame's share.
   frame.shadowRoot.querySelector('.video-divider').dispatchEvent(new KeyboardEvent('keydown',{key:'End'}));await delay(900);
   check(JSON.stringify(saved.at(-1))===JSON.stringify(['first',{source:'audio',layers,videoDividerPercent:75}]),'Studio did not store the video divider: '+JSON.stringify(saved));
   page.pieceId='kept';for(let i=0;i<100&&player.sourceId!=='audio';i++)await delay(50);
   check(player.sourceId==='audio','Stored source was not cued on open');
   for(let i=0;i<100&&frame.videoDividerPercent!==60;i++)await delay(50);check(frame.videoDividerPercent===60,'Stored video divider was not restored on open');
   // Settled, not instantaneous: what the previous piece was playing tails off
   // through the navigation, and the cue must leave this one PAUSED.
   await delay(200);check(!player.playback||!player.playback.wantsPlayback,'Cueing the stored source started playback');
   page.pieceId='next';await page.updateComplete;await delay(60);check(!player.playback||!player.playback.wantsPlayback,'Old piece played during loading');
   gate();await delay(250);check(player.documentId==='library:next'&&player.sourceId==='synth','New piece retained old source');
   check(frame.videoDividerPercent===null,'New piece retained old video divider');
   // The panel or the video, never both. The panel is in the video's place, over the footer, and the video comes back after it.
   await player.selectSource('youtube');player.youtubeNotice=false;await delay(300);
   const box=e=>e.getBoundingClientRect(),surface=frame.shadowRoot.querySelector('.video-surface'),video=box(surface);
   check(video.height>=200,'No video to begin with');check(!player.shadowRoot.querySelector('.bar-toggle'),'Studio offers the sync bar');
   page.openPanel('play');await page.updateComplete;await delay(100);
   const panel=box(page.shadowRoot.querySelector('mnx-studio-play-panel')),stage=box(frame.shadowRoot.querySelector('.stage')),tray=box(frame.shadowRoot.querySelector('.strip.bottom'));
   check(box(surface).height===0,'The video shows beside the panel');
   check(Math.abs(panel.left-video.left)<1&&Math.abs(panel.top-video.top)<1&&stage.left>=panel.right&&Math.abs(panel.bottom-tray.top)<2,'The panel is not in the video’s place: '+JSON.stringify([video,panel,stage,tray]));
   // Play waits until the video can be seen.
   let seen=-1;const play=player.session.play;player.session.play=async()=>{seen=box(surface).height;};player.toggle();await delay(300);player.session.play=play;
   check(!page.shadowRoot.querySelector('mnx-studio-play-panel')&&seen>=200,'Play did not wait for the video: '+seen);
   // Opening it stops what plays; choosing closes it, and starts nothing.
   await player.selectSource('audio');await player.play();for(let i=0;i<60&&player.playback.state!=='playing';i++)await delay(50);check(player.playback.state==='playing','Nothing to stop');
   page.openPanel('play');await page.updateComplete;await delay(100);check(!player.playback.wantsPlayback,'Opening the panel did not stop the music');
   const open=page.shadowRoot.querySelector('mnx-studio-play-panel');await open.updateComplete;open.shadowRoot.querySelector('[data-source=synth]').click();await delay(300);
   check(!page.shadowRoot.querySelector('mnx-studio-play-panel')&&page.loaded==='synth'&&!player.playback.wantsPlayback,'Choosing did not load it and close the panel');page.remove();
   return {studioRows:true,httpSeek:true,frameReadout:true,navigationStops:true,prefsStored:true,prefsCued:true,dividerStored:true,dividerRestored:true};
 })()`);
 assert.ok(ranges>0,'Browser did not request a byte range');console.log('recording Studio OK',JSON.stringify({...result,ranges}));
 if(c.logs.length)throw new Error(c.logs.join('\n'));
} finally {ws?.close();chrome.kill();server.server.close();audio.close();}
