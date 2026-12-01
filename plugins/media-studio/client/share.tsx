// 파일 자체를 다른 앱으로 보내는 공유 버튼.
// - 웹: 파일을 다 받아 Web Share(navigator.share)로 넘긴다. 받는 데 오래 걸리면 브라우저가
//   "누른 직후가 아니다"라며 막으므로, 그때는 받아 둔 파일을 쥐고 있다가 한 번 더 누를 때 넘긴다.
// - 휴대폰 앱: 서버에서 조각으로 받아 앱 임시 폴더에 파일로 쓰고, 기기 공유창을 띄운다.
//   와이파이와 상관없이 된다. 공유창의 "파일에 저장", "Drive에 저장" 등으로 저장도 한다.
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Modal, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { baseName } from "../shared/media";
import { pieceRpc, type MediaInfo } from "../shared/rpc";
import { downloadFile } from "./transfers";
import { IconButton } from "./ui";
import { base64ToBytes, bytesToBase64, isWeb } from "./web";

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

// 휴대폰 앱에 들어 있는 Expo 부품(파일 쓰기, 공유창)을 직접 부른다.
const expo = (globalThis as any).expo?.modules ?? {};
const PIECE_BYTES = 1024 * 1024;
const PARALLEL = 6;

/** 앱 임시 폴더에 쓸 파일. 새 방식(조각씩 이어 쓰기)이 있으면 쓰고, 없으면 다 모아 한 번에 쓴다. */
function openCacheFile(name: string) {
  const fs = expo.FileSystem;
  const old = expo.ExponentFileSystem;
  const dir: string | undefined = fs?.cacheDirectory ?? old?.cacheDirectory;
  if (!dir) throw new Error("이 앱에서는 파일을 저장할 수 없어요.");
  const uri = `${dir.replace(/\/?$/, "/")}share-${Date.now()}-${name.replace(/[^\w.\-]+/g, "_")}`;
  if (fs?.FileSystemFile) {
    const file = new fs.FileSystemFile(uri);
    file.create();
    const handle = file.open();
    return { uri, write: (bytes: Uint8Array) => handle.writeBytes(bytes), close: async () => handle.close() };
  }
  const parts: Uint8Array[] = [];
  return {
    uri,
    write: (bytes: Uint8Array) => void parts.push(bytes),
    close: async () => {
      const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      parts.reduce((at, p) => (all.set(p, at), at + p.length), 0);
      await old.writeAsStringAsync(uri, bytesToBase64(all), { encoding: "base64" });
    },
  };
}

function NativeShare({ theme, info, cwd, onClose }: { theme: PluginTheme; info: MediaInfo; cwd?: string | null; onClose(): void }) {
  const piece = useRpc(pieceRpc);
  const [text, setText] = useState("받는 중");
  const [uri, setUri] = useState<string | null>(null);
  const colors = theme.colors;

  // 열리자마자 서버에서 조각을 여러 개 동시에 받아, 순서대로 임시 파일에 붙인다.
  useEffect(() => {
    let stop = false;
    void (async () => {
      const file = openCacheFile(info.name);
      const count = Math.max(1, Math.ceil(info.size / PIECE_BYTES));
      const got: (Uint8Array | undefined)[] = [];
      let next = 0;
      let written = 0;
      const worker = async () => {
        while (next < count && !stop) {
          const index = next++;
          const part = await piece({ path: info.path, cwd, offset: index * PIECE_BYTES, length: PIECE_BYTES });
          got[index] = base64ToBytes(part.base64);
          while (got[written]) {
            file.write(got[written]!);
            got[written++] = undefined;
          }
          setText(`받는 중 · ${Math.round((written / count) * 100)}%`);
        }
      };
      await Promise.all(Array.from({ length: Math.min(PARALLEL, count) }, worker));
      await file.close();
      if (!stop) {
        setUri(file.uri);
        setText("다 받았어요.");
      }
    })().catch((e) => setText(`실패: ${e instanceof Error ? e.message : String(e)}`));
    return () => {
      stop = true;
    };
  }, []);

  const share = () => {
    if (!uri) return;
    if (!expo.ExpoSharing) return setText("이 앱에서는 공유창을 열 수 없어요.");
    expo.ExpoSharing.shareAsync(uri, { mimeType: typeOf(info.name), dialogTitle: info.name }).then(onClose, (e: unknown) =>
      setText(`실패: ${e instanceof Error ? e.message : String(e)}`),
    );
  };

  return (
    <Modal title={`공유 · ${baseName(info.path)}`} open onOpenChange={(value) => !value && onClose()}>
      <Modal.Content scrollable={false}>
        <View style={{ gap: 10 }}>
          <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{text}</Text>
          <Pressable
            accessibilityRole="button"
            disabled={!uri}
            onPress={share}
            style={{ height: 44, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: colors.accent, opacity: uri ? 1 : 0.45 }}
          >
            <Text style={{ color: "#fff", fontSize: 15, fontWeight: "600" }}>공유하기 · 저장하기</Text>
          </Pressable>
        </View>
      </Modal.Content>
    </Modal>
  );
}
