// 여러 파일을 압축 없이 묶은 zip 파일 하나를 만든다. (영상·이미지는 이미 압축돼 있어 더 줄지 않는다.)
// 휴대폰 공유창은 파일을 하나만 받으므로, "모두 저장"은 이걸 넘긴다.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { crc32 } from "node:zlib";
import { locate, type Located } from "./hosts";
import { statLocated } from "./probe";

const STEP = 8 * 1024 * 1024;
const DIR = path.join(os.tmpdir(), "media-studio-zip");

export async function makeZip(paths: string[], cwd?: string | null): Promise<{ path: string; size: number }> {
  await fs.mkdir(DIR, { recursive: true });
  // 하루 지난 묶음은 지운다.
  for (const name of await fs.readdir(DIR)) {
    const file = path.join(DIR, name);
    const { mtimeMs } = await fs.stat(file);
    if (Date.now() - mtimeMs > 86_400_000) await fs.rm(file, { force: true });
  }
  const out = path.join(DIR, `${randomUUID()}.zip`);
  const handle = await fs.open(out, "w");
  const central: Buffer[] = [];
  const used = new Set<string>();
  let at = 0;
  try {
    for (const ref of paths) {
      const location: Located = await locate(ref, cwd);
      const { size } = await statLocated(location);
      // 같은 이름이 있으면 뒤에 번호를 붙인다.
      let name = path.posix.basename(location.path);
      for (let n = 2; used.has(name); n++) name = name.replace(/(\.[^.]*)?$/, ` (${n})$1`);
      used.add(name);
      const nameBytes = Buffer.from(name);
      if (at + size > 0xffffffff - 1e6) throw new Error("4GB가 넘어서 한꺼번에 묶을 수 없어요.");
      const head = Buffer.alloc(30);
      head.writeUInt32LE(0x04034b50, 0);
      head.writeUInt16LE(20, 4);
      head.writeUInt16LE(0x0800, 6); // 이름이 UTF-8
      head.writeUInt32LE(size, 18);
      head.writeUInt32LE(size, 22);
      head.writeUInt16LE(nameBytes.length, 26);
      const start = at;
      await handle.write(Buffer.concat([head, nameBytes]), 0, 30 + nameBytes.length, at);
      at += 30 + nameBytes.length;
      let crc = 0;
      for (let offset = 0; offset < size; offset += STEP) {
        const data = await location.host.readRange(location.path, offset, Math.min(STEP, size - offset));
        crc = crc32(data, crc);
        await handle.write(data, 0, data.length, at);
        at += data.length;
      }
      const crcBytes = Buffer.alloc(4);
      crcBytes.writeUInt32LE(crc >>> 0);
      await handle.write(crcBytes, 0, 4, start + 14);
      const entry = Buffer.alloc(46);
      entry.writeUInt32LE(0x02014b50, 0);
      entry.writeUInt16LE(20, 4);
      entry.writeUInt16LE(20, 6);
      entry.writeUInt16LE(0x0800, 8);
      entry.writeUInt32LE(crc >>> 0, 16);
      entry.writeUInt32LE(size, 20);
      entry.writeUInt32LE(size, 24);
      entry.writeUInt16LE(nameBytes.length, 28);
      entry.writeUInt32LE(start, 42);
      central.push(entry, nameBytes);
    }
    const list = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(used.size, 8);
    end.writeUInt16LE(used.size, 10);
    end.writeUInt32LE(list.length, 12);
    end.writeUInt32LE(at, 16);
    await handle.write(Buffer.concat([list, end]), 0, list.length + 22, at);
    at += list.length + 22;
  } catch (error) {
    await handle.close();
    await fs.rm(out, { force: true });
    throw error;
  }
  await handle.close();
  return { path: out, size: at };
}
