// Minimal ZIP writer (stored, no compression), enough for a folder of PNG frames.

import { ByteWriter, concat, crc32 } from './binary';

export function makeZip(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const local: Uint8Array[] = [];
  const central = new ByteWriter();
  let offset = 0;
  const enc = new TextEncoder();
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const header = new ByteWriter()
      .u32le(0x04034b50).u16le(20).u16le(0x0800).u16le(0) // signature, version, flags (UTF-8 names), stored
      .u16le(0).u16le(0x21) // time, date (1980-01-01)
      .u32le(crc).u32le(f.data.length).u32le(f.data.length)
      .u16le(name.length).u16le(0).bytes(name).toBytes();
    local.push(header, f.data);
    central
      .u32le(0x02014b50).u16le(20).u16le(20).u16le(0x0800).u16le(0)
      .u16le(0).u16le(0x21)
      .u32le(crc).u32le(f.data.length).u32le(f.data.length)
      .u16le(name.length).u16le(0).u16le(0).u16le(0).u16le(0).u32le(0)
      .u32le(offset).bytes(name);
    offset += header.length + f.data.length;
  }
  const cd = central.toBytes();
  const end = new ByteWriter()
    .u32le(0x06054b50).u16le(0).u16le(0).u16le(files.length).u16le(files.length)
    .u32le(cd.length).u32le(offset).u16le(0).toBytes();
  return concat([...local, cd, end]);
}
