// 生成 PWA 图标 PNG（无第三方依赖：手写 PNG 编码器）
// 用法: node scripts/gen-icons.mjs
import { deflateSync } from 'node:zlib'
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const outDir = join(__dirname, '..', 'public', 'icons')
mkdirSync(outDir, { recursive: true })

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])))
  return Buffer.concat([len, typeBuf, data, crcBuf])
}
function encodePng(size, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // color type RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0 // filter: none
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  }
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

// 画一个圆角方块背景 + 白色「书本」图形
function drawIcon(size) {
  const buf = Buffer.alloc(size * size * 4)
  const bg = [79, 70, 229] // indigo-600
  const fg = [255, 255, 255]
  const line = [129, 140, 248] // indigo-400
  const radius = size * 0.18
  const set = (x, y, c) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return
    const i = (y * size + x) * 4
    buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2]; buf[i + 3] = 255
  }
  const inRoundedRect = (x, y, x0, y0, x1, y1, r) => {
    if (x < x0 || y < y0 || x > x1 || y > y1) return false
    const cx = Math.max(x0 + r, Math.min(x, x1 - r))
    const cy = Math.max(y0 + r, Math.min(y, y1 - r))
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r || (x >= x0 + r && x <= x1 - r) || (y >= y0 + r && y <= y1 - r)
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (inRoundedRect(x, y, 0, 0, size - 1, size - 1, radius)) set(x, y, bg)
    }
  }
  // 书本：左侧书脊 + 两页
  const bx = size * 0.22, by = size * 0.2, bw = size * 0.56, bh = size * 0.6
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (inRoundedRect(x, y, bx, by, bx + bw, by + bh, size * 0.05)) set(x, y, fg)
    }
  }
  // 书脊
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      if (x >= bx + bw * 0.45 && x <= bx + bw * 0.55 && y >= by && y <= by + bh) set(x, y, bg)
  // 文本行
  const rows = [0.32, 0.47, 0.62]
  for (const r of rows) {
    for (const side of [0, 1]) {
      const x0 = side === 0 ? bx + bw * 0.12 : bx + bw * 0.63
      const x1 = side === 0 ? bx + bw * 0.38 : bx + bw * 0.88
      const y0 = by + bh * r
      const y1 = y0 + bh * 0.07
      for (let y = Math.floor(y0); y <= y1; y++)
        for (let x = Math.floor(x0); x <= x1; x++) if (inRoundedRect(x, y, bx, by, bx + bw, by + bh, size * 0.05)) set(x, y, line)
    }
  }
  return encodePng(size, buf)
}

for (const size of [192, 512, 180]) {
  const file = join(outDir, size === 180 ? 'icon-180.png' : `icon-${size}.png`)
  writeFileSync(file, drawIcon(size))
  console.log('wrote', file)
}

writeFileSync(
  join(outDir, 'favicon.svg'),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#4f46e5"/><rect x="14" y="12" width="36" height="40" rx="3" fill="#fff"/><rect x="29" y="12" width="6" height="40" fill="#4f46e5"/><rect x="18" y="20" width="9" height="3" fill="#818cf8"/><rect x="37" y="20" width="9" height="3" fill="#818cf8"/><rect x="18" y="28" width="9" height="3" fill="#818cf8"/><rect x="37" y="28" width="9" height="3" fill="#818cf8"/><rect x="18" y="36" width="9" height="3" fill="#818cf8"/><rect x="37" y="36" width="9" height="3" fill="#818cf8"/></svg>\n`,
)
console.log('wrote favicon.svg')
