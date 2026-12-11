import { extname } from 'node:path'
import { crc32, inflateRawSync } from 'node:zlib'
import { TtsProviderError } from './provider-error.js'
import { ALLOWED_MEME_EXTENSIONS } from './qqbot-meme-moods.js'

export const DEFAULT_MAX_ZIP_BYTES = 50 * 1024 * 1024
export const DEFAULT_MAX_ZIP_ENTRIES = 2000
export const DEFAULT_MAX_ZIP_ENTRY_BYTES = 16 * 1024 * 1024
export const DEFAULT_MAX_ZIP_TOTAL_BYTES = 120 * 1024 * 1024

const MAX_EOCD_SCAN_BYTES = 65_557
const SIG_LOCAL_HEADER = 0x04034b50
const SIG_CENTRAL_HEADER = 0x02014b50
const SIG_EOCD = 0x06054b50
const UNIX_FILE_TYPE_MASK = 0o170000
const UNIX_SYMLINK_TYPE = 0o120000
const UNIX_DIR_TYPE = 0o040000

const DISALLOWED_EXECUTABLE_EXTENSIONS = new Set([
  '.js', '.cjs', '.mjs', '.ts', '.mts', '.cts', '.jsx', '.tsx',
  '.sh', '.bash', '.zsh', '.bat', '.cmd', '.ps1', '.vbs',
  '.exe', '.dll', '.so', '.dylib', '.node', '.wasm', '.msi', '.app',
])

export interface ExtractedZipEntry {
  path: string
  data: Buffer
}

export interface SafeZipOptions {
  maxZipBytes?: number
  maxEntries?: number
  maxEntryBytes?: number
  maxTotalBytes?: number
}

function invalidZip(message: string): TtsProviderError {
  return new TtsProviderError('pack-invalid', message, 400)
}

function tooLargeZip(message: string): TtsProviderError {
  return new TtsProviderError('pack-too-large', message, 413)
}

function findEocdOffset(buffer: Buffer): number {
  const minOffset = Math.max(0, buffer.length - MAX_EOCD_SCAN_BYTES)
  for (let offset = buffer.length - 22; offset >= minOffset; offset -= 1) {
    if (buffer.readUInt32LE(offset) !== SIG_EOCD) continue
    const commentLength = buffer.readUInt16LE(offset + 20)
    if (offset + 22 + commentLength === buffer.length) return offset
  }
  return -1
}

function normalizeZipEntryPath(rawName: string): string {
  if (!rawName || rawName.includes('\0')) throw invalidZip('Invalid ZIP entry path.')
  const normalized = rawName.replaceAll('\\', '/')
  if (normalized.startsWith('/') || /^[a-zA-Z]:/u.test(normalized)) {
    throw invalidZip(`Absolute path is not allowed in meme pack: ${rawName}`)
  }
  const segments = normalized.split('/')
  const clean: string[] = []
  for (const segment of segments) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') throw invalidZip(`Path traversal is not allowed in meme pack: ${rawName}`)
    clean.push(segment)
  }
  return clean.join('/')
}

function classifyPackEntry(normalizedPath: string): 'allow' | 'ignore' | 'reject' {
  if (!normalizedPath) return 'ignore'
  const lower = normalizedPath.toLowerCase()
  if (lower.startsWith('__macosx/') || lower.endsWith('/.ds_store') || lower === '.ds_store') return 'ignore'
  const ext = extname(lower)
  if (DISALLOWED_EXECUTABLE_EXTENSIONS.has(ext)) return 'reject'
  if (normalizedPath === 'manifest.json' || normalizedPath === 'index.db') return 'allow'
  if (normalizedPath.startsWith('memes/') && ALLOWED_MEME_EXTENSIONS.has(ext)) return 'allow'
  return 'ignore'
}

/** 零依赖安全解包社区表情包 ZIP：防路径穿越、防软链、防脚本注入、防 ZIP 炸弹并校验 CRC32 */
export function extractSafeMemeZip(buffer: Buffer, options: SafeZipOptions = {}): ExtractedZipEntry[] {
  const maxZipBytes = options.maxZipBytes ?? DEFAULT_MAX_ZIP_BYTES
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ZIP_ENTRIES
  const maxEntryBytes = options.maxEntryBytes ?? DEFAULT_MAX_ZIP_ENTRY_BYTES
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_ZIP_TOTAL_BYTES

  if (buffer.byteLength > maxZipBytes) throw tooLargeZip('Meme pack archive exceeds size limit.')
  if (buffer.byteLength < 22) throw invalidZip('Archive is too small to be a valid ZIP.')

  const eocdOffset = findEocdOffset(buffer)
  if (eocdOffset < 0) throw invalidZip('Missing ZIP end-of-central-directory record.')

  const diskNumber = buffer.readUInt16LE(eocdOffset + 4)
  const cdDisk = buffer.readUInt16LE(eocdOffset + 6)
  const diskEntries = buffer.readUInt16LE(eocdOffset + 8)
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10)
  const cdSize = buffer.readUInt32LE(eocdOffset + 12)
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16)

  if (diskNumber !== 0 || cdDisk !== 0 || diskEntries !== totalEntries) {
    throw invalidZip('Multi-disk ZIP archives are not supported.')
  }
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw invalidZip('ZIP64 archives are not supported.')
  }
  if (totalEntries > maxEntries) throw tooLargeZip('Meme pack contains too many files.')
  if (cdOffset + cdSize > eocdOffset) throw invalidZip('ZIP central directory exceeds archive bounds.')

  const entries: ExtractedZipEntry[] = []
  const seen = new Set<string>()
  let cursor = cdOffset
  let totalBytes = 0

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > cdOffset + cdSize) throw invalidZip('Truncated ZIP central directory header.')
    if (buffer.readUInt32LE(cursor) !== SIG_CENTRAL_HEADER) throw invalidZip('Invalid ZIP central directory signature.')

    const flags = buffer.readUInt16LE(cursor + 8)
    const method = buffer.readUInt16LE(cursor + 10)
    const expectedCrc = buffer.readUInt32LE(cursor + 16)
    const compressedSize = buffer.readUInt32LE(cursor + 20)
    const uncompressedSize = buffer.readUInt32LE(cursor + 24)
    const nameLen = buffer.readUInt16LE(cursor + 28)
    const extraLen = buffer.readUInt16LE(cursor + 30)
    const commentLen = buffer.readUInt16LE(cursor + 32)
    const externalAttrs = buffer.readUInt32LE(cursor + 38)
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42)

    const nameStart = cursor + 46
    const nextCursor = nameStart + nameLen + extraLen + commentLen
    if (nextCursor > cdOffset + cdSize) throw invalidZip('ZIP entry metadata exceeds central directory bounds.')
    cursor = nextCursor

    if ((flags & 0x0001) !== 0) throw invalidZip('Encrypted ZIP archives are not supported.')
    const unixMode = (externalAttrs >>> 16) & UNIX_FILE_TYPE_MASK
    if (unixMode === UNIX_SYMLINK_TYPE) throw invalidZip('Symbolic links are not allowed in meme packs.')

    const rawName = buffer.subarray(nameStart, nameStart + nameLen).toString('utf8')
    const isDirectory = rawName.endsWith('/') || rawName.endsWith('\\') || unixMode === UNIX_DIR_TYPE
    const normalizedPath = normalizeZipEntryPath(rawName)
    if (isDirectory) continue

    const verdict = classifyPackEntry(normalizedPath)
    if (verdict === 'reject') throw invalidZip(`Disallowed executable file in meme pack: ${normalizedPath}`)
    if (verdict === 'ignore') continue

    if (seen.has(normalizedPath)) throw invalidZip(`Duplicate file in meme pack: ${normalizedPath}`)
    seen.add(normalizedPath)

    if (uncompressedSize > maxEntryBytes) throw tooLargeZip(`File exceeds size limit: ${normalizedPath}`)
    if (totalBytes + uncompressedSize > maxTotalBytes) throw tooLargeZip('Extracted meme pack exceeds total size limit.')

    if (localHeaderOffset + 30 > cdOffset) throw invalidZip('ZIP local file header exceeds bounds.')
    if (buffer.readUInt32LE(localHeaderOffset) !== SIG_LOCAL_HEADER) throw invalidZip('Invalid ZIP local file header signature.')

    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26)
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28)
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen
    const dataEnd = dataStart + compressedSize
    if (dataEnd > cdOffset) throw invalidZip('ZIP entry data exceeds archive bounds.')

    const compressed = buffer.subarray(dataStart, dataEnd)
    let data: Buffer
    if (method === 0) {
      if (compressedSize !== uncompressedSize) throw invalidZip('Mismatched stored ZIP entry size.')
      data = Buffer.from(compressed)
    } else if (method === 8) {
      try {
        data = inflateRawSync(compressed, { maxOutputLength: maxEntryBytes })
      } catch {
        throw tooLargeZip(`Failed to decompress file within size limit: ${normalizedPath}`)
      }
      if (data.byteLength !== uncompressedSize) throw invalidZip('Decompressed size mismatch in ZIP entry.')
    } else {
      throw invalidZip(`Unsupported ZIP compression method: ${method}`)
    }

    if ((crc32(data) >>> 0) !== expectedCrc) throw invalidZip(`CRC mismatch in ZIP entry: ${normalizedPath}`)

    totalBytes += data.byteLength
    if (totalBytes > maxTotalBytes) throw tooLargeZip('Extracted meme pack exceeds total size limit.')
    entries.push({ path: normalizedPath, data })
  }

  return entries
}

/** 构造 STORE 模式 ZIP 缓冲区（主要用于单元测试和校验） */
export function buildStoreZip(
  files: ReadonlyArray<{ name: string; data: Buffer | string; externalAttrs?: number; crcOverride?: number }>,
): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0

  for (const file of files) {
    const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data)
    const nameBuf = Buffer.from(file.name, 'utf8')
    const checksum = file.crcOverride ?? (crc32(data) >>> 0)

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(SIG_LOCAL_HEADER, 0)
    localHeader.writeUInt16LE(20, 4)
    localHeader.writeUInt16LE(0x0800, 6)
    localHeader.writeUInt16LE(0, 8)
    localHeader.writeUInt32LE(checksum, 14)
    localHeader.writeUInt32LE(data.length, 18)
    localHeader.writeUInt32LE(data.length, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localParts.push(localHeader, nameBuf, data)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(SIG_CENTRAL_HEADER, 0)
    centralHeader.writeUInt16LE(20, 4)
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(0x0800, 8)
    centralHeader.writeUInt16LE(0, 10)
    centralHeader.writeUInt32LE(checksum, 16)
    centralHeader.writeUInt32LE(data.length, 20)
    centralHeader.writeUInt32LE(data.length, 24)
    centralHeader.writeUInt16LE(nameBuf.length, 28)
    centralHeader.writeUInt32LE((file.externalAttrs ?? 0) >>> 0, 38)
    centralHeader.writeUInt32LE(offset, 42)
    centralParts.push(centralHeader, nameBuf)

    offset += localHeader.length + nameBuf.length + data.length
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(SIG_EOCD, 0)
  eocd.writeUInt16LE(files.length, 8)
  eocd.writeUInt16LE(files.length, 10)
  eocd.writeUInt32LE(centralSize, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...localParts, ...centralParts, eocd])
}
