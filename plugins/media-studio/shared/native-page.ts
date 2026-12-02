// 휴대폰 재생기가 앱 안 웹 화면에 띄우는 페이지.
// 이 글자는 앱이 아니라 웹 화면 안에서 실행된다. 그래서 웹 전용 이름(document, window)을 써도 된다.
// - tryDirect: 같은 와이파이로 바로 받기를 해 보고, 결과를 앱에 알린다.
// - stream: 받는 대로 바로 트는 방식. 앱에 조각을 달라고 하고(open, read), 받은 조각을 MediaSource에 붙인다.
//   보던 곳보다 30초 넘게 앞서 받아 두었으면 쉬고, 받지 않은 곳으로 건너뛰면 그 시점부터 새로 받는다.
// - addPart, finish: MediaSource가 없는 기기에서 쓰는 옛 방식. 조각을 다 모아 하나로 합친다.

// 영상 위에 얹는 조작 막대. 작은 화면과 전체화면에서 같은 것을 쓴다.
// 전체화면은 막대까지 함께 키운다. 기기가 막으면(아이폰) 영상만 기기 기본 재생기로 연다.
const icon = (body: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const ICONS = {
  play: icon('<path d="M6 3l14 9-14 9z" fill="currentColor"/>'),
  pause: icon('<path d="M7 4v16M17 4v16" stroke-width="4"/>'),
  back: icon('<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><text x="12" y="15" text-anchor="middle" font-size="8" font-weight="700" fill="currentColor" stroke="none">10</text>'),
  next: icon('<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><text x="12" y="15" text-anchor="middle" font-size="8" font-weight="700" fill="currentColor" stroke="none">10</text>'),
  big: icon('<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>'),
  small: icon('<path d="M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3M16 21v-3a2 2 0 0 1 2-2h3"/>'),
};

const CONTROLS_CSS = `#box{position:relative;width:100%;height:100%;background:#000;overflow:hidden;font:600 13px -apple-system,Roboto,sans-serif;color:#fff;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent}
#ui{position:absolute;inset:0;transition:opacity .2s}#ui.off{opacity:0}#ui.off *{pointer-events:none}
#mid{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;gap:28px}#ui.drag #mid{visibility:hidden}
button{all:unset;display:flex;align-items:center;justify-content:center;width:44px;height:44px;border-radius:50%}svg{width:46%;height:46%}
#mid button{background:rgba(0,0,0,.5)}#back svg,#next svg{width:58%;height:58%}#mid #play{width:60px;height:60px}
#low{position:absolute;left:0;right:0;bottom:0;padding:32px max(14px,env(safe-area-inset-right)) max(2px,env(safe-area-inset-bottom)) max(14px,env(safe-area-inset-left));background:linear-gradient(transparent,rgba(0,0,0,.75))}
#row{display:flex;align-items:center;justify-content:space-between;font-variant-numeric:tabular-nums;margin-bottom:-12px}#row i{font-style:normal;font-weight:400;opacity:.65}#full{margin-right:-12px}
#bar{position:relative;height:40px;touch-action:none}#bar div{position:absolute;top:18px;left:0;height:4px;border-radius:2px;background:rgba(255,255,255,.3)}
#bar #track{right:0}#bar #fill{background:#fff}#bar #knob{width:14px;height:14px;border-radius:50%;top:13px;margin-left:-7px;background:#fff}
#ui.drag #knob{width:20px;height:20px;top:10px;margin-left:-10px}
#bar #tip{display:none;top:-66px;height:auto;padding:4px 10px;border-radius:6px;background:rgba(0,0,0,.8);transform:translateX(-50%)}#ui.drag #tip{display:block}
#box:fullscreen #mid{gap:44px}#box:fullscreen #mid button{width:56px;height:56px}#box:fullscreen #mid #play{width:76px;height:76px}#box:fullscreen #low{padding-bottom:max(12px,env(safe-area-inset-bottom))}`;

const CONTROLS_HTML = `<div id="ui"><div id="mid"><button id="back" aria-label="10초 뒤로">${ICONS.back}</button><button id="play" aria-label="재생·일시정지">${ICONS.play}</button><button id="next" aria-label="10초 앞으로">${ICONS.next}</button></div>
<div id="low"><div id="row"><span><b id="now">0:00</b><i id="all"></i></span><button id="full" aria-label="전체화면">${ICONS.big}</button></div>
<div id="bar" role="slider" aria-label="재생 위치"><div id="track"></div><div id="got"></div><div id="fill"></div><div id="knob"></div><div id="tip"></div></div></div></div>`;

const CONTROLS_JS = `(function(){
var ICONS=${JSON.stringify(ICONS)},$=function(id){return document.getElementById(id);},box=$('box'),ui=$('ui'),bar=$('bar'),drag=null,timer;
function total(){return isFinite(m.duration)&&m.duration>0?m.duration:DUR;}
function text(s){s=Math.floor(s);var h=Math.floor(s/3600),n=Math.floor(s/60)%60,z=function(v){return v<10?'0'+v:v;};return (h?h+':'+z(n):n)+':'+z(s%60);}
function ready(t){for(var i=0;i<m.buffered.length;i++)if(t>=m.buffered.start(i)&&t<m.buffered.end(i))return m.buffered.end(i);return 0;}
function draw(){var d=total()||1,t=drag===null?m.currentTime:drag,p=Math.min(100,t/d*100)+'%';
$('fill').style.width=$('knob').style.left=$('tip').style.left=p;$('got').style.width=Math.min(100,ready(t)/d*100)+'%';
$('now').textContent=$('tip').textContent=text(t);$('all').textContent=' / '+text(total());}
function show(){ui.classList.remove('off');clearTimeout(timer);timer=setTimeout(function(){if(!m.paused&&drag===null)ui.classList.add('off');},2500);}
function seek(t){m.currentTime=Math.max(0,Math.min(total()-0.05,t));draw();show();}
function at(e){var r=bar.getBoundingClientRect();return Math.max(0,Math.min(1,(e.clientX-r.left)/r.width))*total();}
function move(e){drag=at(e);if(ready(drag))m.currentTime=drag;draw();}
function stop(e){if(drag===null)return;var t=drag;drag=null;ui.classList.remove('drag');if(e.type==='pointerup')seek(t);else{draw();show();}}
bar.onpointerdown=function(e){bar.setPointerCapture(e.pointerId);ui.classList.add('drag');move(e);};
bar.onpointermove=function(e){if(drag!==null)move(e);};bar.onpointerup=bar.onpointercancel=stop;
$('play').onclick=function(){if(m.paused)m.play().catch(function(){});else m.pause();};
$('back').onclick=function(){seek(m.currentTime-10);};$('next').onclick=function(){seek(m.currentTime+10);};
$('full').onclick=function(){if(document.fullscreenElement)document.exitFullscreen();else if(box.requestFullscreen&&document.fullscreenEnabled)box.requestFullscreen().catch(function(){});else if(m.webkitEnterFullscreen)m.webkitEnterFullscreen();};
document.addEventListener('fullscreenchange',function(){$('full').innerHTML=document.fullscreenElement?ICONS.small:ICONS.big;show();});
box.onclick=function(e){if(e.target.closest('button,#bar'))return;if(ui.classList.contains('off')||m.paused)show();else ui.classList.add('off');};
['play','pause'].forEach(function(n){m.addEventListener(n,function(){$('play').innerHTML=m.paused?ICONS.play:ICONS.pause;show();});});
['timeupdate','progress','durationchange','seeked'].forEach(function(n){m.addEventListener(n,draw);});draw();})();`;

export function pageHtml(tag: "video" | "audio", type: string, duration: number): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
<style>html,body{margin:0;height:100%;background:#000}${tag}{width:100%;height:100%;display:block}${tag === "video" ? CONTROLS_CSS : ""}</style></head>
<body><div id="box" style="height:100%"><${tag} id="m" ${tag === "video" ? "" : "controls"} playsinline preload="auto"></${tag}>${tag === "video" ? CONTROLS_HTML : ""}</div>
<script>
var m=document.getElementById('m'),post=function(o){window.ReactNativeWebView.postMessage(JSON.stringify(o));};
var parts=[];
window.addPart=function(i,b64){parts[i]=bytes(b64);};
window.finish=function(){m.src=URL.createObjectURL(new Blob(parts,{type:${JSON.stringify(type)}}));parts=[];};
function bytes(b64){var s=atob(b64),a=new Uint8Array(s.length);for(var j=0;j<s.length;j++)a[j]=s.charCodeAt(j);return a;}
window.tryDirect=function(urls){var i=0,timer=null;
function next(){if(i>=urls.length){m.removeAttribute('src');post({t:'direct-fail'});return;}
var u=urls[i++];clearTimeout(timer);timer=setTimeout(next,2500);m.onloadedmetadata=function(){clearTimeout(timer);m.onerror=null;m.onloadedmetadata=null;post({t:'direct-ok'});};m.onerror=function(){next();};m.src=u;m.load();}
next();};

var DUR=${duration},AHEAD=30,MS=window.ManagedMediaSource||window.MediaSource,ms,sb,sess=null,mime='',sessAt=-1,opening=false,reading=false,done=false,first=true;
function has(t){for(var i=0;sb&&i<sb.buffered.length;i++)if(t>=sb.buffered.start(i)-0.2&&t<sb.buffered.end(i))return sb.buffered.end(i);return -1;}
function open(at){if(!sb)post({t:'step',s:'서버에 세션 여는 중'});opening=true;sessAt=at;reading=false;done=false;post({t:'open',at:at,h264:MS.isTypeSupported('video/mp4; codecs="avc1.640028, mp4a.40.2"')});}
function tick(){if(opening||reading||!sb||sb.updating)return;var now=m.currentTime,end=has(now);
if(end<0&&!(sess&&!done&&Math.abs(now-sessAt)<1)){if(now<DUR-0.1)open(now);return;}
if(end>=0&&end>=DUR-0.3){try{if(ms.readyState==='open'&&!sb.updating)ms.endOfStream();}catch(e){}return;}
if(end>=0&&end-now>AHEAD){setTimeout(tick,1000);return;}
if(done){open(end);return;}
reading=true;post({t:'read',id:sess});}
// 새 MediaSource를 만들어 붙인다. 조각 형식이 바뀌면(건너뛸 때 등) 기존 것을 버리고 다시 만든다.
function setup(then){var t=m.currentTime,ok=false;sb=null;ms=new MS();
// 앱 안 웹 화면은 주소가 about:blank라 blob 주소가 안 될 수 있어, 되면 srcObject로 바로 붙인다.
if(window.ManagedMediaSource&&'srcObject' in m)m.srcObject=ms;else m.src=URL.createObjectURL(ms);post({t:'step',s:'MediaSource 여는 중'});
// 3초 안에 열리지 않으면 이 기기에서는 못 쓰는 것으로 보고 옛 방식으로 돌린다.
setTimeout(function(){if(!ok){m.srcObject=null;m.removeAttribute('src');post({t:'no-stream'});}},3000);
ms.addEventListener('sourceopen',function(){ok=true;post({t:'step',s:'조각 요청 중'});try{ms.duration=DUR;}catch(e){}if(t)m.currentTime=t;then();},{once:true});}
window.stream=function(){if(!MS){post({t:'no-stream'});return;}if(window.ManagedMediaSource)m.disableRemotePlayback=true;
m.addEventListener('seeking',function(){if(has(m.currentTime)<0&&!opening&&Math.abs(m.currentTime-sessAt)>=1)open(m.currentTime);});
m.addEventListener('timeupdate',tick);setup(function(){open(0);});};
// 붙이는 중이면 끝날 때까지 기다렸다가 붙인다.
function put(b){if(sb.updating){sb.addEventListener('updateend',function f(){sb.removeEventListener('updateend',f);put(b);});return;}sb.appendBuffer(b);}
window.opened=function(id,start,type){sess=id;
if(sb&&mime!==type){setup(function(){window.opened(id,start,type);});return;}
opening=false;try{
if(!sb){sb=ms.addSourceBuffer(type);sb.mode='segments';sb.addEventListener('updateend',tick);}else if(ms.readyState==='open')sb.abort();
mime=type;sb.timestampOffset=start;}catch(e){post({t:'error',message:'opened '+e});return;}tick();};
window.data=function(id,b64,end){if(id!==sess)return;reading=false;done=end;
if(!b64){tick();return;}
try{put(bytes(b64));}catch(e){if(e.name==='QuotaExceededError'){var c=m.currentTime;if(c>25)sb.remove(0,c-20);reading=true;setTimeout(function(){window.data(id,b64,end);},300);}else post({t:'error',message:String(e)});}
if(first){first=false;post({t:'playing'});m.play().catch(function(){});}};
window.failed=function(message){opening=false;reading=false;post({t:'error',message:message});};
${tag === "video" ? CONTROLS_JS : ""}
</script></body></html>`;
}
