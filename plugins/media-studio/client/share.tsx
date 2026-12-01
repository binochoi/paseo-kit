// 파일 자체를 다른 앱으로 보내는 공유 버튼.
// - 웹: 파일을 다 받아 Web Share(navigator.share)로 넘긴다. 받는 데 오래 걸리면 브라우저가
//   "누른 직후가 아니다"라며 막으므로, 그때는 받아 둔 파일을 쥐고 있다가 한 번 더 누를 때 넘긴다.
// - 휴대폰 앱: 플러그인은 기기에 파일을 쓸 수 없어서, 앱 안 웹 화면을 빌려 그 안에서 공유창을 띄운다.
//   iOS 공유창에는 "파일에 저장", "이미지 저장"도 있어서 저장도 이걸로 한다.
//   안드로이드 웹 화면은 파일 공유가 안 되므로, 같은 와이파이면 휴대폰 브라우저로 내려받기를 연다.
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { DocumentFrame, Modal, useToast } from "@getpaseo/plugin/client/ui";
import { createElement, useRef, useState } from "react";
import { Linking, Text, View } from "react-native";
import { baseName } from "../shared/media";
import { directRpc, pieceRpc, type MediaInfo } from "../shared/rpc";
import { downloadFile } from "./transfers";
import { IconButton } from "./ui";
import { isWeb } from "./web";

const TYPES: Record<string, string> = {
  mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm",
  mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", wav: "audio/wav", ogg: "audio/ogg", flac: "audio/flac",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
};
const typeOf = (name: string) => TYPES[name.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";

const web = globalThis as any;
/** 이 브라우저가 파일 공유를 할 수 있는지. */
const webCanShare = (() => {
  try {
    return isWeb && !!web.navigator?.canShare?.({ files: [new web.File(["x"], "x.txt", { type: "text/plain" })] });
  } catch {
    return false;
  }
})();

/** 다 받았지만 아직 못 넘긴 파일. 다시 누르면 바로 넘긴다. */
const ready = new Map<string, unknown>();

async function shareOnWeb(info: MediaInfo, cwd: string | null | undefined, again: () => void): Promise<void> {
  let file = ready.get(info.path);
  if (!file) {
    const parts: Uint8Array[] = [];
    let closed = false;
    await downloadFile(info.path, info.size, cwd, async () => ({
      write: async (bytes) => void parts.push(bytes),
      close: async () => void (closed = true),
      abort: async () => void (parts.length = 0),
    }));
    if (!closed) return;
    file = new web.File(parts, info.name, { type: typeOf(info.name) });
  }
  try {
    await web.navigator.share({ files: [file] });
    ready.delete(info.path);
  } catch (error) {
    const name = (error as { name?: string }).name;
    if (name === "NotAllowedError") {
      ready.set(info.path, file);
      again();
    } else if (name !== "AbortError") throw error;
  }
}

/** 미디어 뷰어에 다는 공유 버튼. 공유할 수 없는 곳이면 아무것도 그리지 않는다. */
export function ShareButton({ theme, info, cwd, size }: { theme: PluginTheme; info: MediaInfo; cwd?: string | null; size?: "sm" | "md" }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  if (isWeb && !webCanShare) return null;
  const press = () => {
    if (!isWeb) return setOpen(true);
    void shareOnWeb(info, cwd, () => toast.show("다 받았어요. 한 번 더 누르면 공유해요.", { durationMs: 4000 })).catch((error: unknown) =>
      toast.error(error instanceof Error ? error.message : String(error)),
    );
  };
  return (
    <>
      <IconButton theme={theme} icon="Share2" label="공유" onPress={press} size={size} />
      {open ? <NativeShare theme={theme} info={info} cwd={cwd} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** DocumentFrame 안의 WebView 부품을 꺼낸다. native-player.tsx와 같은 방법. */
function useWebViewType(): unknown {
  const frame = DocumentFrame as any;
  const call = typeof frame === "function" ? frame : frame?.render ?? frame?.type;
  if (typeof call !== "function") return null;
  return call({ url: "file:///media-studio-share.html" }, null)?.type ?? null;
}

const PIECE_BYTES = 1024 * 1024;
const PARALLEL = 6;

function NativeShare({ theme, info, cwd, onClose }: { theme: PluginTheme; info: MediaInfo; cwd?: string | null; onClose(): void }) {
  const WebView = useWebViewType();
  const view = useRef<any>(null);
  const piece = useRpc(pieceRpc);
  const directUrls = useRpc(directRpc);
  const [text, setText] = useState("준비 중");
  const colors = theme.colors;
  const send = (code: string) => view.current?.injectJavaScript(code + ";true;");

  // 같은 와이파이로 못 받으면 서버에서 조각을 받아 웹 화면에 순서대로 넘긴다.
  const relay = async () => {
    const count = Math.max(1, Math.ceil(info.size / PIECE_BYTES));
    let next = 0;
    let got = 0;
    const worker = async () => {
      while (next < count) {
        const index = next++;
        const part = await piece({ path: info.path, cwd, offset: index * PIECE_BYTES, length: PIECE_BYTES });
        send(`addPart(${index},"${part.base64}")`);
        got += 1;
        setText(`중계로 받는 중 · ${Math.round((got / count) * 100)}%`);
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, count) }, worker));
    send("finish()");
  };

  const onMessage = (event: { nativeEvent: { data: string } }) => {
    const msg = JSON.parse(event.nativeEvent.data);
    if (msg.t === "start") {
      directUrls({ path: info.path, cwd }).then(
        ({ urls }) => send(`start(${JSON.stringify(urls)})`),
        () => send("start([])"),
      );
    } else if (msg.t === "relay") relay().catch((e) => setText(`실패: ${e instanceof Error ? e.message : String(e)}`));
    else if (msg.t === "step") setText(msg.s);
    else if (msg.t === "no-share") {
      if (msg.url) {
        void Linking.openURL(`${msg.url}&dl=1`);
        onClose();
      } else setText("이 기기는 같은 와이파이에서만 저장할 수 있어요.");
    } else if (msg.t === "done") onClose();
    else if (msg.t === "error") setText(`실패: ${msg.message}`);
  };

  return (
    <Modal title={`공유 · ${baseName(info.path)}`} open onOpenChange={(value) => !value && onClose()}>
      <Modal.Content scrollable={false}>
        <View style={{ gap: 8 }}>
          {WebView ? (
            <View style={{ height: 56, borderRadius: 8, overflow: "hidden" }}>
              {createElement(WebView as any, {
                ref: view,
                style: { flex: 1, backgroundColor: "transparent" },
                source: { html: sharePage(info.name, typeOf(info.name), colors.accent), baseUrl: "about:blank" },
                originWhitelist: ["*"],
                javaScriptEnabled: true,
                scrollEnabled: false,
                onMessage,
              })}
            </View>
          ) : null}
          <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{WebView ? text : "이 앱에서는 공유할 수 없어요."}</Text>
        </View>
      </Modal.Content>
    </Modal>
  );
}

/** 웹 화면 안 페이지. 파일을 다 받으면 버튼을 켜고, 누르면 공유창을 띄운다. (공유창은 웹 화면 안을 직접 눌러야 뜬다.) */
function sharePage(name: string, type: string, accent: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<style>html,body{margin:0;height:100%;background:transparent}button{width:100%;height:100%;border:0;border-radius:8px;font-size:17px;font-weight:600;color:#fff;background:${accent}}button:disabled{opacity:.45}</style></head>
<body><button id="b" disabled>받는 중…</button>
<script>
var b=document.getElementById('b'),NAME=${JSON.stringify(name)},TYPE=${JSON.stringify(type)},parts=[],file=null;
var post=function(o){window.ReactNativeWebView.postMessage(JSON.stringify(o));};
var can=!!(navigator.canShare&&navigator.share);
function bytes(s){s=atob(s);var a=new Uint8Array(s.length);for(var j=0;j<s.length;j++)a[j]=s.charCodeAt(j);return a;}
// 응답이 2.5초 안에 오면 그 주소를 쓴다.
function reach(u,method){var c=new AbortController(),t=setTimeout(function(){c.abort();},2500);
return fetch(u,{method:method,signal:c.signal}).then(function(r){clearTimeout(t);if(!r.ok)throw r.status;return r;});}
function first(urls,method){var i=0;function next(){if(i>=urls.length)return Promise.reject();var u=urls[i++];return reach(u,method).then(function(r){return {u:u,r:r};},next);}return next();}
function done(blob){file=new File([blob],NAME,{type:TYPE});
if(!navigator.canShare({files:[file]})){post({t:'no-share',url:null});return;}
b.disabled=false;b.textContent='공유하기';post({t:'step',s:'눌러서 공유하거나 저장하세요.'});}
window.start=function(urls){
if(!can){post({t:'step',s:'내려받기 여는 중'});first(urls,'HEAD').then(function(x){post({t:'no-share',url:x.u});},function(){post({t:'no-share',url:null});});return;}
post({t:'step',s:'와이파이로 받는 중'});
first(urls,'GET').then(function(x){return x.r.blob();}).then(done,function(){post({t:'relay'});});};
window.addPart=function(i,s){parts[i]=bytes(s);};
window.finish=function(){done(new Blob(parts,{type:TYPE}));parts=[];};
b.onclick=function(){navigator.share({files:[file]}).then(function(){post({t:'done'});},function(e){if(e.name!=='AbortError')post({t:'error',message:String(e)});});};
post({t:'start'});
</script></body></html>`;
}
