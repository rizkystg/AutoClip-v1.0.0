export interface ZipBlobEntry {
  /** Relative file path inside the root folder (no leading slash, no `..`) */
  name: string;
  data: Blob | Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function updateCrc32(crc: number, bytes: Uint8Array): number {
  let c = crc;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return c;
}

async function computeBlobCrc32(data: Blob | Uint8Array): Promise<{ crc: number; size: number }> {
  if (data instanceof Uint8Array) {
    const crc = (updateCrc32(0xffffffff, data) ^ 0xffffffff) >>> 0;
    return { crc, size: data.byteLength };
  }

  const chunkSize = 4 * 1024 * 1024;
  let crc = 0xffffffff;
  for (let offset = 0; offset < data.size; offset += chunkSize) {
    const slice = data.slice(offset, Math.min(data.size, offset + chunkSize));
    const buf = new Uint8Array(await slice.arrayBuffer());
    crc = updateCrc32(crc, buf);
  }
  return { crc: (crc ^ 0xffffffff) >>> 0, size: data.size };
}

function encodeDosDateTime(date: Date): { modTime: number; modDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const mins = date.getMinutes();
  const secs = Math.floor(date.getSeconds() / 2);

  const modTime = ((hours & 0x1f) << 11) | ((mins & 0x3f) << 5) | (secs & 0x1f);
  const modDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { modTime, modDate };
}

function sanitizeZipPathSegment(seg: string): string {
  return seg
    .replace(/[<>:"\\|?*\x00-\x1f]/g, '')
    .replace(/^\.+$/, '')
    .trim();
}

/**
 * Builds a standard STORE (uncompressed, method 0) ZIP Blob containing all entries
 * under `folderName/`. Using STORE avoids wasting CPU re-compressing video files
 * while preserving instant single-file downloads across all browsers.
 */
export async function buildFolderZipBlob(
  folderName: string,
  entries: ZipBlobEntry[],
  onProgress?: (current: number, total: number, fileName: string) => void
): Promise<Blob> {
  const encoder = new TextEncoder();
  const { modTime, modDate } = encodeDosDateTime(new Date());
  const safeFolder = sanitizeZipPathSegment(folderName) || 'AutoClip-Export';

  const parts: BlobPart[] = [];
  const centralParts: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;

  const MAX_ZIP32 = 0xffffff00;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const cleanFileName = sanitizeZipPathSegment(entry.name.split('/').pop() || entry.name);
    if (!cleanFileName) continue;

    onProgress?.(i + 1, entries.length, cleanFileName);

    const { crc, size } = await computeBlobCrc32(entry.data);
    if (offset + size > MAX_ZIP32) {
      throw new Error(
        'Total ukuran klip melebihi batas 4 GB untuk arsip ZIP browser. Gunakan aplikasi AutoClip Desktop untuk menyimpan langsung ke folder tanpa batas ukuran, atau unduh bertahap.'
      );
    }

    const zipEntryPath = `${safeFolder}/${cleanFileName}`;
    const nameBytes = encoder.encode(zipEntryPath);

    // Local file header (30 bytes + nameBytes)
    const localHeader = new Uint8Array(30);
    const ldv = new DataView(localHeader.buffer);
    ldv.setUint32(0, 0x04034b50, true); // signature
    ldv.setUint16(4, 20, true); // version needed (2.0)
    ldv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    ldv.setUint16(8, 0, true); // STORE (no compression)
    ldv.setUint16(10, modTime, true);
    ldv.setUint16(12, modDate, true);
    ldv.setUint32(14, crc, true);
    ldv.setUint32(18, size, true); // compressed size === uncompressed size
    ldv.setUint32(22, size, true);
    ldv.setUint16(26, nameBytes.byteLength, true);
    ldv.setUint16(28, 0, true); // extra field len

    parts.push(localHeader, nameBytes);
    if (entry.data instanceof Uint8Array) {
      parts.push(new Uint8Array(entry.data));
    } else {
      parts.push(entry.data);
    }

    // Central directory header (46 bytes + nameBytes)
    const centralHeader = new Uint8Array(46);
    const cdv = new DataView(centralHeader.buffer);
    cdv.setUint32(0, 0x02014b50, true); // signature
    cdv.setUint16(4, 0x0314, true); // version made by (Unix, 2.0)
    cdv.setUint16(6, 20, true); // version needed
    cdv.setUint16(8, 0x0800, true); // UTF-8 filename flag
    cdv.setUint16(10, 0, true); // STORE
    cdv.setUint16(12, modTime, true);
    cdv.setUint16(14, modDate, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, size, true);
    cdv.setUint32(24, size, true);
    cdv.setUint16(28, nameBytes.byteLength, true);
    cdv.setUint16(30, 0, true); // extra len
    cdv.setUint16(32, 0, true); // comment len
    cdv.setUint16(34, 0, true); // disk number
    cdv.setUint16(36, 0, true); // internal attrs
    cdv.setUint32(38, (0o100644 << 16) >>> 0, true); // external attrs
    cdv.setUint32(42, offset, true);

    centralParts.push(centralHeader, nameBytes);
    offset += localHeader.byteLength + nameBytes.byteLength + size;
  }

  let cdSize = 0;
  for (const cp of centralParts) {
    parts.push(cp);
    cdSize += cp.byteLength;
  }

  // End of central directory record (22 bytes)
  const eocd = new Uint8Array(22);
  const edv = new DataView(eocd.buffer);
  edv.setUint32(0, 0x06054b50, true);
  edv.setUint16(4, 0, true);
  edv.setUint16(6, 0, true);
  edv.setUint16(8, centralParts.length / 2, true);
  edv.setUint16(10, centralParts.length / 2, true);
  edv.setUint32(12, cdSize, true);
  edv.setUint32(16, offset, true);
  edv.setUint16(20, 0, true);

  parts.push(eocd);

  return new Blob(parts, { type: 'application/zip' });
}
