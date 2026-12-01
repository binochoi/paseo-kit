// 휴대폰 재생기가 앱 안 웹 화면에 띄우는 페이지.
// 이 글자는 앱이 아니라 웹 화면 안에서 실행된다. 그래서 웹 전용 이름(document, window)을 써도 된다.
// - tryDirect: 같은 와이파이로 바로 받기를 해 보고, 결과를 앱에 알린다.
// - stream: 받는 대로 바로 트는 방식. 앱에 조각을 달라고 하고(open, read), 받은 조각을 MediaSource에 붙인다.
//   보던 곳보다 30초 넘게 앞서 받아 두었으면 쉬고, 받지 않은 곳으로 건너뛰면 그 시점부터 새로 받는다.
// - addPart, finish: MediaSource가 없는 기기에서 쓰는 옛 방식. 조각을 다 모아 하나로 합친다.

export function pageHtml(tag: "video" | "audio", type: string, duration: number): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<style>html,body{margin:0;height:100%;background:#000}${tag}{width:100%;height:100%;display:block}</style></head>
<body><${tag} id="m" controls playsinline preload="auto"></${tag}>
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
</script></body></html>`;
}
