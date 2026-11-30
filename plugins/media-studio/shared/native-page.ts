// 휴대폰 재생기가 앱 안 웹 화면에 띄우는 페이지.
// 이 글자는 앱이 아니라 웹 화면 안에서 실행된다. 그래서 웹 전용 이름(document, window)을 써도 된다.
// - addPart: 받은 조각을 순서대로 모은다.
// - finish: 모은 조각을 하나로 합쳐 플레이어에 넣는다.
// - tryDirect: 같은 와이파이로 바로 받기를 해 보고, 결과를 앱에 알린다.

export function pageHtml(tag: "video" | "audio", type: string): string {
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<style>html,body{margin:0;height:100%;background:#000}${tag}{width:100%;height:100%;display:block}</style></head>
<body><${tag} id="m" controls playsinline preload="auto"></${tag}>
<script>
var parts=[];
window.addPart=function(i,b64){var s=atob(b64),a=new Uint8Array(s.length);for(var j=0;j<s.length;j++)a[j]=s.charCodeAt(j);parts[i]=a;};
window.tryDirect=function(urls){var m=document.getElementById('m'),i=0,timer=null;
function next(){if(i>=urls.length){m.removeAttribute('src');window.ReactNativeWebView.postMessage('direct-fail');return;}
var u=urls[i++];clearTimeout(timer);timer=setTimeout(next,2500);m.onloadedmetadata=function(){clearTimeout(timer);m.onerror=null;m.onloadedmetadata=null;window.ReactNativeWebView.postMessage('direct-ok');};m.onerror=function(){next();};m.src=u;m.load();}
next();};
window.finish=function(){var m=document.getElementById('m');m.src=URL.createObjectURL(new Blob(parts,{type:${JSON.stringify(type)}}));parts=[];};
</script></body></html>`;
}
