// 같은 와이파이의 휴대폰이 중계를 거치지 않고 이 컴퓨터에서 영상을 바로 받게 하는 작은 서버.
// 파일마다 비밀 열쇠로 만든 표를 붙여서, 표가 맞는 파일만 내준다.
// 건너뛰기를 위해 Range 요청(파일 일부만 달라는 요청)을 받는다.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const TYPES: Record<string, string> = {
  ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm",
  ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".aac": "audio/aac", ".wav": "audio/wav", ".ogg": "audio/ogg", ".flac": "audio/flac",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
};

export function createDirectServer() {
  const secret = randomBytes(32);
  const sign = (file: string) => createHmac("sha256", secret).update(file).digest("hex");
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://x");
      const file = url.searchParams.get("f") ?? "";
      const token = Buffer.from(url.searchParams.get("t") ?? "");
      const want = Buffer.from(sign(file));
      if (!file || token.length !== want.length || !timingSafeEqual(token, want)) {
        res.writeHead(403).end();
        return;
      }
      const { size } = await fs.stat(file);
      const type = TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
      let start = 0;
      let end = size - 1;
      if (range) {
        if (range[1]) start = Number(range[1]);
        if (range[2]) end = range[1] ? Math.min(Number(range[2]), size - 1) : size - 1;
        if (!range[1] && range[2]) start = Math.max(0, size - Number(range[2]));
      }
      const headers = { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Length": end - start + 1, "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } as Record<string, string | number>;
      // dl=1이면 브라우저가 열지 않고 내려받게 한다.
      if (url.searchParams.get("dl")) headers["Content-Disposition"] = `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(file))}`;
      if (range) res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${size}` });
      else res.writeHead(200, headers);
      if (req.method === "HEAD") return void res.end();
      createReadStream(file, { start, end }).pipe(res);
    } catch {
      if (!res.headersSent) res.writeHead(404);
      res.end();
    }
  });
  const ready = new Promise<number>((resolve) => server.listen(0, "0.0.0.0", () => resolve((server.address() as any).port)));

  /** 이 컴퓨터의 와이파이·랜 주소마다 하나씩, 휴대폰이 열어 볼 주소를 만든다. */
  async function urlsFor(file: string): Promise<string[]> {
    const port = await ready;
    const query = `f=${encodeURIComponent(file)}&t=${sign(file)}`;
    return Object.values(os.networkInterfaces())
      .flat()
      .filter((net) => net && net.family === "IPv4" && !net.internal)
      .map((net) => `http://${net!.address}:${port}/media?${query}`);
  }

  return { urlsFor, close: () => server.close() };
}
