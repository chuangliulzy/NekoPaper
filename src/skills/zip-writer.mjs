import zlib from 'node:zlib';

const UTF8_FLAG = 0x0800;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC32_TABLE[i] = c >>> 0;
}

/**
 * Compute standard IEEE 802.3 CRC-32 checksum.
 * @param {Uint8Array | Buffer} buf
 * @returns {number}
 */
export function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Convert a Date into DOS time/date fields (clamped to >= 1980-01-01).
 * @param {Date} date
 * @returns {{ dosTime: number, dosDate: number }}
 */
export function toDosDateTime(date = new Date()) {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Normalize and validate a ZIP entry path using POSIX forward slashes.
 * Rejects absolute paths, drive letters, null bytes, and parent traversals.
 * @param {string} rawPath
 * @returns {string}
 */
export function normalizeZipPath(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    throw new Error('ZIP entry path must be a non-empty string.');
  }
  if (rawPath.includes('\0')) {
    throw new Error(`ZIP entry path contains null byte: ${rawPath}`);
  }
  let p = rawPath.replace(/\\/g, '/').replace(/^\.\/+/, '');
  if (p.startsWith('/') || /^[a-zA-Z]:/.test(p)) {
    throw new Error(`ZIP entry path must be relative: ${rawPath}`);
  }
  const parts = p.split('/').filter((seg) => seg.length > 0 && seg !== '.');
  if (parts.length === 0) {
    throw new Error(`ZIP entry path resolves to empty: ${rawPath}`);
  }
  for (const seg of parts) {
    if (seg === '..') {
      throw new Error(`ZIP entry path traversal is not allowed: ${rawPath}`);
    }
  }
  return parts.join('/');
}

/**
 * Build a deterministic, UTF-8 safe ZIP archive in memory using Node built-in zlib.
 * Compatible with Windows Explorer, macOS Archive Utility, and Gemini Skill uploads.
 *
 * @param {Array<{ path: string, content: string | Buffer | Uint8Array }>} entries
 * @param {{ date?: Date }} [options]
 * @returns {Buffer}
 */
export function createZipBuffer(entries, options = {}) {
  if (!Array.isArray(entries)) {
    throw new Error('entries must be an array');
  }

  const timestamp = options.date instanceof Date
    ? options.date
    : new Date('2026-12-26T00:00:00Z');
  const { dosTime, dosDate } = toDosDateTime(timestamp);

  const seenPaths = new Set();
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;

  for (const entry of entries) {
    const entryPath = normalizeZipPath(entry.path);
    if (seenPaths.has(entryPath)) {
      throw new Error(`Duplicate ZIP entry path: ${entryPath}`);
    }
    seenPaths.add(entryPath);

    const nameBuf = Buffer.from(entryPath, 'utf8');
    const rawBuf = typeof entry.content === 'string'
      ? Buffer.from(entry.content, 'utf8')
      : Buffer.from(entry.content);

    const checksum = crc32(rawBuf);
    let method = METHOD_STORE;
    let payload = rawBuf;

    if (rawBuf.length > 0) {
      const deflated = zlib.deflateRawSync(rawBuf, { level: zlib.constants.Z_DEFAULT_COMPRESSION });
      if (deflated.length < rawBuf.length) {
        method = METHOD_DEFLATE;
        payload = deflated;
      }
    }

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // Signature
    localHeader.writeUInt16LE(20, 4);         // Version needed (2.0)
    localHeader.writeUInt16LE(UTF8_FLAG, 6);  // General purpose bit flag (UTF-8)
    localHeader.writeUInt16LE(method, 8);     // Compression method
    localHeader.writeUInt16LE(dosTime, 10);   // Last mod file time
    localHeader.writeUInt16LE(dosDate, 12);   // Last mod file date
    localHeader.writeUInt32LE(checksum, 14);  // CRC-32
    localHeader.writeUInt32LE(payload.length, 18); // Compressed size
    localHeader.writeUInt32LE(rawBuf.length, 22);  // Uncompressed size
    localHeader.writeUInt16LE(nameBuf.length, 26); // File name length
    localHeader.writeUInt16LE(0, 28);              // Extra field length

    localChunks.push(localHeader, nameBuf, payload);

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // Signature
    centralHeader.writeUInt16LE(0x0314, 4);     // Version made by (Unix, 2.0)
    centralHeader.writeUInt16LE(20, 6);         // Version needed (2.0)
    centralHeader.writeUInt16LE(UTF8_FLAG, 8);  // General purpose bit flag (UTF-8)
    centralHeader.writeUInt16LE(method, 10);    // Compression method
    centralHeader.writeUInt16LE(dosTime, 12);   // Last mod file time
    centralHeader.writeUInt16LE(dosDate, 14);   // Last mod file date
    centralHeader.writeUInt32LE(checksum, 16);  // CRC-32
    centralHeader.writeUInt32LE(payload.length, 20); // Compressed size
    centralHeader.writeUInt32LE(rawBuf.length, 24);  // Uncompressed size
    centralHeader.writeUInt16LE(nameBuf.length, 28); // File name length
    centralHeader.writeUInt16LE(0, 30);              // Extra field length
    centralHeader.writeUInt16LE(0, 32);              // File comment length
    centralHeader.writeUInt16LE(0, 34);              // Disk number start
    centralHeader.writeUInt16LE(0, 36);              // Internal file attrs
    centralHeader.writeUInt32LE(0x81a40000, 38);     // External file attrs (-rw-r--r--)
    centralHeader.writeUInt32LE(offset, 42);         // Relative offset of local header

    centralChunks.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDirSize = centralChunks.reduce((sum, buf) => sum + buf.length, 0);
  const centralDirOffset = offset;

  // End of Central Directory (22 bytes)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(seenPaths.size, 8);
  eocd.writeUInt16LE(seenPaths.size, 10);
  eocd.writeUInt32LE(centralDirSize, 12);
  eocd.writeUInt32LE(centralDirOffset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, ...centralChunks, eocd]);
}

function findEocdOffset(buf) {
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      return i;
    }
  }
  throw new Error('Invalid ZIP buffer: End of Central Directory record not found.');
}

/**
 * Parse the central directory of a ZIP buffer and list all entries.
 * @param {Buffer | Uint8Array} input
 * @returns {Array<{
 *   path: string,
 *   method: number,
 *   flags: number,
 *   crc32: number,
 *   compressedSize: number,
 *   uncompressedSize: number,
 *   localHeaderOffset: number
 * }>}
 */
export function listZipEntries(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const eocdOffset = findEocdOffset(buf);
  const entryCount = buf.readUInt16LE(eocdOffset + 10);
  let pos = buf.readUInt32LE(eocdOffset + 16);

  const entries = [];
  for (let i = 0; i < entryCount; i++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error(`Invalid central directory signature at offset ${pos}`);
    }
    const flags = buf.readUInt16LE(pos + 8);
    const method = buf.readUInt16LE(pos + 10);
    const entryCrc = buf.readUInt32LE(pos + 16);
    const compressedSize = buf.readUInt32LE(pos + 20);
    const uncompressedSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const path = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');

    entries.push({
      path,
      method,
      flags,
      crc32: entryCrc,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });

    pos += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}

/**
 * Extract a single entry from a ZIP buffer and verify its CRC-32 checksum.
 * @param {Buffer | Uint8Array} input
 * @param {string} targetPath
 * @returns {Buffer}
 */
export function readZipEntry(input, targetPath) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const normalizedTarget = normalizeZipPath(targetPath);
  const entry = listZipEntries(buf).find((item) => item.path === normalizedTarget);
  if (!entry) {
    throw new Error(`ZIP entry not found: ${normalizedTarget}`);
  }

  const lh = entry.localHeaderOffset;
  if (buf.readUInt32LE(lh) !== 0x04034b50) {
    throw new Error(`Invalid local file header signature for: ${normalizedTarget}`);
  }
  const nameLen = buf.readUInt16LE(lh + 26);
  const extraLen = buf.readUInt16LE(lh + 28);
  const dataStart = lh + 30 + nameLen + extraLen;
  const compressed = buf.subarray(dataStart, dataStart + entry.compressedSize);

  let data;
  if (entry.method === METHOD_STORE) {
    data = Buffer.from(compressed);
  } else if (entry.method === METHOD_DEFLATE) {
    data = zlib.inflateRawSync(compressed);
  } else {
    throw new Error(`Unsupported ZIP compression method ${entry.method} for: ${normalizedTarget}`);
  }

  const actualCrc = crc32(data);
  if (actualCrc !== entry.crc32) {
    throw new Error(`CRC-32 mismatch for ${normalizedTarget}: expected ${entry.crc32}, got ${actualCrc}`);
  }
  return data;
}
