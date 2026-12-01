// 휴대폰 앱용 재생기.
// 휴대폰 앱에는 브라우저 재생 기능이 없어서, 앱 안에 들어 있는 웹 화면을 빌려 쓴다.
// 플러그인이 받는 DocumentFrame은 안에서 진짜 WebView를 만들어 돌려주므로,
// 그것을 함수처럼 불러 WebView 부품만 꺼낸 뒤 JavaScript를 켜고 직접 띄운다.
// 같은 와이파이면 이 컴퓨터에서 바로 받고, 아니면 서버가 보내 주는 조각을 받는 대로 튼다.
// 웹 화면에 MediaSource가 없는 옛 기기만 파일을 다 받은 뒤에 튼다.
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { DocumentFrame, Icon } from "@getpaseo/plugin/client/ui";
import { createElement, useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { formatBytes } from "../shared/media";
import { ShareButton } from "./share";
import { pageHtml } from "../shared/native-page";
import { directRpc, pieceRpc, streamCloseRpc, streamOpenRpc, streamReadRpc, type MediaInfo } from "../shared/rpc";

/** 한 번에 받는 조각 크기와, 동시에 받는 조각 수. */
const PIECE_BYTES = 1024 * 1024;
const PARALLEL = 6;

/** DocumentFrame 안의 WebView 부품을 꺼낸다. 매번 같은 순서로 불러야 해서 hook처럼 쓴다. */
function useWebViewType(): unknown {
  const frame = DocumentFrame as any;
  const call = typeof frame === "function" ? frame : frame?.render ?? frame?.type;
  if (typeof call !== "function") return null;
  return call({ url: "file:///media-studio.html" }, null)?.type ?? null;
}

const TYPES: Record<string, string> = {
  mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm",
  mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", wav: "audio/wav", ogg: "audio/ogg", flac: "audio/flac",
};

export function NativePlayer({ theme, info, cwd, inline }: { theme: PluginTheme; info: MediaInfo; cwd?: string | null; inline: boolean }) {
  const WebView = useWebViewType();
  const web = useRef<any>(null);
  const piece = useRpc(pieceRpc);
  const [state, setState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [got, setGot] = useState(0);
  const [error, setError] = useState("");
  const [timing, setTiming] = useState("");
  // 웹 화면이 다 뜨기 전에 받은 조각은 여기 모아 뒀다가 뜬 뒤에 넘긴다.
  const pageReady = useRef(false);
  const queue = useRef<string[]>([]);
  const fetched = useRef<Promise<void> | null>(null);
  const began = useRef(0);

  const ext = info.name.split(".").pop()?.toLowerCase() ?? "";
  const tag = info.hasVideo ? "video" : "audio";
  const type = TYPES[ext] ?? (tag === "video" ? "video/mp4" : "audio/mpeg");
  const height = tag === "audio" ? 64 : inline ? 220 : 320;
  const colors = theme.colors;

  const send = (code: string) => {
    if (pageReady.current) web.current?.injectJavaScript(code + ";true;");
    else queue.current.push(code);
  };

  // 서버에서 조각을 여러 개 동시에 받는다. 웹 화면에는 순서대로 넘긴다.
  const fetchAll = () => {
    if (fetched.current) return fetched.current;
    began.current = Date.now();
    fetched.current = (async () => {
      began.current = Date.now();
      const size = info.size;
      const count = Math.max(1, Math.ceil(size / PIECE_BYTES));
      const done: (string | undefined)[] = new Array(count);
      let next = 0;
      let sent = 0;
      let bytes = 0;
      let netMs = 0;
      let injectMs = 0;
      const flush = () => {
        while (sent < count && done[sent] !== undefined) {
          const t = Date.now();
          send(`addPart(${sent},"${done[sent]}")`);
          injectMs += Date.now() - t;
          done[sent] = "";
          sent += 1;
        }
      };
      const worker = async () => {
        while (next < count) {
          const index = next++;
          const t = Date.now();
          const got = await piece({ path: info.path, cwd, offset: index * PIECE_BYTES, length: PIECE_BYTES });
          netMs += Date.now() - t;
          done[index] = got.base64;
          bytes += Math.floor((got.base64.length * 3) / 4);
          setGot(Math.min(size, bytes));
          flush();
        }
      };
      await Promise.all(Array.from({ length: Math.min(PARALLEL, count) }, worker));
      send("finish()");
      const total = Date.now() - began.current;
      setTiming(`전체 ${total}ms · ${Math.round(size / 1024 / (total / 1000))}KB/s · 조각 평균 ${Math.round(netMs / count)}ms · 넘기기 ${injectMs}ms`);
    })();
    fetched.current.then(
      () => setState("ready"),
      (e) => {
        fetched.current = null;
        setError(e instanceof Error ? e.message : String(e));
        setState("error");
      },
    );
    return fetched.current;
  };

  const directUrls = useRpc(directRpc);
  const streamOpen = useRpc(streamOpenRpc);
  const streamRead = useRpc(streamReadRpc);
  const streamClose = useRpc(streamCloseRpc);
  const session = useRef<string | null>(null);
  const [phase, setPhase] = useState("");
  const [tries, setTries] = useState(0);
  const relay = () => {
    setPhase("중계로 받는 중");
    void fetchAll();
  };
  const fail = (e: unknown) => send(`failed(${JSON.stringify(e instanceof Error ? e.message : String(e))})`);
  const closeSession = () => {
    if (session.current) void streamClose({ sessionId: session.current }).catch(() => undefined);
    session.current = null;
  };
  useEffect(() => closeSession, []);

  // 웹 화면이 보내는 부탁을 들어준다. 조각을 달라고 하면 서버에서 받아 다시 넘긴다.
  const onMessage = (event: { nativeEvent: { data: string } }) => {
    const msg = JSON.parse(event.nativeEvent.data);
    if (msg.t === "direct-ok") {
      setState("ready");
      setTiming(`와이파이로 바로 연결 (${Date.now() - began.current}ms)`);
    } else if (msg.t === "direct-fail") {
      setPhase("스트리밍 준비 중");
      send("stream()");
    } else if (msg.t === "no-stream") relay();
    else if (msg.t === "step") setPhase(msg.s);
    else if (msg.t === "open") {
      closeSession();
      streamOpen({ path: info.path, cwd, start: msg.at, quality: "auto", h264: msg.h264, bridge: false }).then((s) => {
        session.current = s.sessionId;
        send(`opened(${JSON.stringify(s.sessionId)},${s.start},${JSON.stringify(s.mimeType)})`);
      }, fail);
    } else if (msg.t === "read") {
      streamRead({ sessionId: msg.id }).then((r) => send(`data(${JSON.stringify(msg.id)},"${r.base64}",${r.done})`), fail);
    } else if (msg.t === "playing") {
      setState("ready");
      setTiming(`스트리밍 · 첫 화면까지 ${Date.now() - began.current}ms`);
    } else if (msg.t === "error") {
      setError(msg.message);
      setState("error");
    }
  };

  // 누르기 전에는 아무것도 받지 않는다. 누르면 와이파이로 바로 받기를 먼저 해 보고, 안 되면 중계로 받는다.
  const start = () => {
    if (state === "loading" || state === "ready") return;
    setState("loading");
    setGot(0);
    // 다시 누를 때는 웹 화면을 새로 띄워 처음부터 한다.
    if (state === "error") {
      closeSession();
      pageReady.current = false;
      setTries((n) => n + 1);
    }
    began.current = Date.now();
    setPhase("연결 확인 중");
    const stream = () => {
      setPhase("스트리밍 준비 중");
      send("stream()");
    };
    directUrls({ path: info.path, cwd }).then(({ urls }) => (urls.length ? send(`tryDirect(${JSON.stringify(urls)})`) : stream()), stream);
  };

  if (!WebView) return <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>이 앱에서는 재생할 수 없어요.</Text>;

  return (
    <View style={{ gap: 6 }}>
      <View style={{ height, borderRadius: 8, overflow: "hidden", backgroundColor: "#000" }}>
        {state !== "idle"
          ? createElement(WebView as any, {
              key: tries,
              ref: web,
              style: { flex: 1, backgroundColor: "#000" },
              source: { html: pageHtml(tag, type, info.duration ?? 0), baseUrl: "about:blank" },
              originWhitelist: ["*"],
              javaScriptEnabled: true,
              allowsInlineMediaPlayback: true,
              allowsFullscreenVideo: true,
              mediaPlaybackRequiresUserAction: false,
              scrollEnabled: false,
              onMessage,
              onLoadEnd: () => {
                pageReady.current = true;
                for (const code of queue.current.splice(0)) web.current?.injectJavaScript(code + ";true;");
              },
            })
          : null}
        {state !== "ready" ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="재생 준비"
            onPress={start}
            style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, alignItems: "center", justifyContent: "center", backgroundColor: "#000", gap: 8 }}
          >
            {state === "loading" ? null : (
              <>
                <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: "rgba(255,255,255,0.15)", alignItems: "center", justifyContent: "center" }}>
                  <Icon name={state === "error" ? "RotateCcw" : "Play"} size={22} color="#fff" />
                </View>
                <Text style={{ color: "#fff", fontSize: 12 }}>
                  {state === "error" ? `실패: ${error} (눌러서 다시)` : `${info.name} · ${formatBytes(info.size)}`}
                </Text>
              </>
            )}
            {state === "loading" ? (
              <View style={{ position: "absolute", left: 12, right: 12, bottom: 12, gap: 6 }}>
                <Text style={{ color: "#fff", fontSize: 11 }}>
                  {phase} · {formatBytes(got)} / {formatBytes(info.size)}
                </Text>
                <View style={{ height: 4, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.2)", overflow: "hidden" }}>
                  <View style={{ height: 4, width: `${Math.round((got / Math.max(1, info.size)) * 100)}%`, backgroundColor: colors.accent }} />
                </View>
              </View>
            ) : null}
          </Pressable>
        ) : null}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 11, flex: 1 }}>{timing}</Text>
        <ShareButton theme={theme} info={info} cwd={cwd} size="sm" />
      </View>
    </View>
  );
}
