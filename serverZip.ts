import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

const ALLOWED_ROOT_FILES = [
  '.env.example',
  '.gitignore',
  'README.md',
  'build-desktop-windows.bat',
  'release-desktop-windows.bat',
  'index.html',
  'metadata.json',
  'package.json',
  'server.ts',
  'serverAudioScanner.ts',
  'serverStreamImporter.ts',
  'serverVideoEngine.ts',
  'serverZip.ts',
  'start-mac-linux.sh',
  'start-windows.bat',
  'tsconfig.json',
  'vite.config.ts',
];

const ALLOWED_DIRS = ['src', 'scripts', 'dist', 'desktop', '.github'];

const BLOCKED_NAMES = new Set([
  '.env',
  '.git',
  'node_modules',
  'dist-installer',
  '.DS_Store',
]);

function makeCrcTable(): Uint32Array {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
}

const CRC_TABLE = makeCrcTable();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function collectFilesInDir(baseDir: string, relDir: string, out: { absPath: string; relPath: string }[]) {
  const fullDir = path.join(baseDir, relDir);
  if (!fs.existsSync(fullDir)) return;
  const entries = fs.readdirSync(fullDir, { withFileTypes: true });
  for (const entry of entries) {
    if (BLOCKED_NAMES.has(entry.name) || entry.name.startsWith('.env')) continue;
    const childRel = path.posix.join(relDir, entry.name);
    const childAbs = path.join(baseDir, childRel);
    if (entry.isDirectory()) {
      collectFilesInDir(baseDir, childRel, out);
    } else if (entry.isFile()) {
      out.push({ absPath: childAbs, relPath: childRel });
    }
  }
}

export function buildStandaloneZipBuffer(rootDir: string, folderPrefix = 'AutoClip-v1.0.0'): Buffer {
  const files: { absPath: string; relPath: string }[] = [];

  for (const name of ALLOWED_ROOT_FILES) {
    const absPath = path.join(rootDir, name);
    if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) {
      files.push({ absPath, relPath: name });
    }
  }

  for (const dir of ALLOWED_DIRS) {
    collectFilesInDir(rootDir, dir, files);
  }

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const rawData = fs.readFileSync(file.absPath);
    const compressed = zlib.deflateRawSync(rawData, { level: 6 });
    const checksum = crc32(rawData);
    const zipEntryName = `${folderPrefix}/${file.relPath}`;
    const nameBuf = Buffer.from(zipEntryName, 'utf8');
    const isExecutable = file.relPath.endsWith('.sh');
    const extAttrs = isExecutable ? (0o100755 << 16) >>> 0 : (0o100644 << 16) >>> 0;

    // Local file header (30 bytes + name)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0x5421, 12); // mod date
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, compressed);

    // Central directory header (46 bytes + name)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // signature
    centralHeader.writeUInt16LE(0x0314, 4); // version made by (Unix, 2.0)
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(8, 10); // deflate
    centralHeader.writeUInt16LE(0, 12); // mod time
    centralHeader.writeUInt16LE(0x5421, 14); // mod date
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk number
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(extAttrs, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42); // local header offset

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // signature
  eocd.writeUInt16LE(0, 4); // disk num
  eocd.writeUInt16LE(0, 6); // cd start disk
  eocd.writeUInt16LE(files.length, 8); // entries on disk
  eocd.writeUInt16LE(files.length, 10); // total entries
  eocd.writeUInt32LE(centralDirBuf.length, 12); // cd size
  eocd.writeUInt32LE(offset, 16); // cd offset
  eocd.writeUInt16LE(0, 20); // comment len

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}
