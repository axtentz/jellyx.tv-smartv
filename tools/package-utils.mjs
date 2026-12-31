import { createHash } from 'node:crypto';
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
} from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { deflateRawSync, gzipSync } from 'node:zlib';

export const MAX_INITIAL_JS_GZIP_BYTES = 350 * 1024; // 350 KiB (includes vendor-hls ~182 KiB gzip)

/**
 * Recursively collects all file paths under `dirPath` sorted deterministically.
 */
export function walkFiles(dirPath) {
  const results = [];
  const entries = readdirSync(dirPath, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    const full = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

/**
 * Extracts initial JS module scripts and modulepreload links referenced in `index.html`,
 * and measures their exact gzipped byte sizes.
 */
export function measureInitialJsBudget(distDir) {
  const indexPath = join(distDir, 'index.html');
  if (!existsSync(indexPath)) {
    throw new Error(`Missing index.html in ${distDir}`);
  }

  const html = readFileSync(indexPath, 'utf8');
  const scriptSrcs = new Set();

  const moduleScriptRegex = /<script[^>]+type=["']module["'][^>]+src=["']([^"']+)["'][^>]*>/gi;
  let match;
  while ((match = moduleScriptRegex.exec(html)) !== null) {
    if (match[1]) scriptSrcs.add(match[1]);
  }

  const preloadRegex = /<link[^>]+rel=["']modulepreload["'][^>]+href=["']([^"']+)["'][^>]*>/gi;
  while ((match = preloadRegex.exec(html)) !== null) {
    if (match[1]) scriptSrcs.add(match[1]);
  }

  const chunks = [];
  let totalRawBytes = 0;
  let totalGzipBytes = 0;

  for (const rawRef of scriptSrcs) {
    const cleanRef = rawRef.replace(/^\.\//, '').replace(/^\//, '');
    const filePath = resolve(distDir, cleanRef);
    if (!existsSync(filePath)) {
      throw new Error(`Referenced initial JS chunk missing: ${filePath}`);
    }
    const content = readFileSync(filePath);
    const gzipped = gzipSync(content, { level: 9 });
    totalRawBytes += content.length;
    totalGzipBytes += gzipped.length;
    chunks.push({
      file: relative(distDir, filePath),
      rawBytes: content.length,
      gzipBytes: gzipped.length,
    });
  }

  // Fallback if index.html pattern did not match: measure largest assets/*.js
  if (chunks.length === 0) {
    const allFiles = walkFiles(distDir).filter((f) => f.endsWith('.js'));
    for (const filePath of allFiles) {
      const content = readFileSync(filePath);
      const gzipped = gzipSync(content, { level: 9 });
      totalRawBytes += content.length;
      totalGzipBytes += gzipped.length;
      chunks.push({
        file: relative(distDir, filePath),
        rawBytes: content.length,
        gzipBytes: gzipped.length,
      });
    }
  }

  const allFiles = walkFiles(distDir);
  let totalDistBytes = 0;
  for (const f of allFiles) {
    totalDistBytes += statSync(f).size;
  }

  return {
    chunks,
    totalRawBytes,
    totalGzipBytes,
    totalDistBytes,
    fileCount: allFiles.length,
    withinBudget: totalGzipBytes <= MAX_INITIAL_JS_GZIP_BYTES,
  };
}

export function sha256File(filePath) {
  const content = readFileSync(filePath);
  return createHash('sha256').update(content).digest('hex');
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc ^= buffer[i];
    for (let j = 0; j < 8; j += 1) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Pure Node.js standard ZIP builder (PKZIP 2.0, deflate level 9) requiring zero external deps.
 */
export function buildZipBuffer(rootDir) {
  const files = walkFiles(rootDir);
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const absPath of files) {
    const relPath = relative(rootDir, absPath).replace(/\\/g, '/');
    const nameBuf = Buffer.from(relPath, 'utf8');
    const rawBuf = readFileSync(absPath);
    const compressedBuf = deflateRawSync(rawBuf, { level: 9 });
    const useDeflate = compressedBuf.length < rawBuf.length;
    const dataBuf = useDeflate ? compressedBuf : rawBuf;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(rawBuf);

    // Local file header (30 bytes + name)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0x5421, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, dataBuf);

    // Central directory header (46 bytes + name)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x5421, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(files.length, 8);
  endRecord.writeUInt16LE(files.length, 10);
  endRecord.writeUInt32LE(centralBuf.length, 12);
  endRecord.writeUInt32LE(offset, 16);
  endRecord.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, endRecord]);
}

export function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(2)} KB`;
}
