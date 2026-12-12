import { writeFileSync, mkdirSync } from 'fs'
import { PNG } from 'pngjs'

mkdirSync('build', { recursive: true })
mkdirSync('src/renderer/public', { recursive: true })

// Draw a crisp TOKO badge: Dark Navy rounded square (#0f172a), Orange accent ring/plate (#f97316), White geometric "T"
function drawIcon(size) {
  const png = new PNG({ width: size, height: size })
  const cx = size / 2
  const cy = size / 2
  const rCorner = size * 0.2

  function setPixel(x, y, r, g, b, a = 255) {
    if (x < 0 || y < 0 || x >= size || y >= size) return
    const idx = (size * y + x) << 2
    png.data[idx] = r
    png.data[idx + 1] = g
    png.data[idx + 2] = b
    png.data[idx + 3] = a
  }

  function inRoundedRect(x, y, x0, y0, x1, y1, rad) {
    if (x < x0 || x > x1 || y < y0 || y > y1) return false
    const dx = Math.max(x0 + rad - x, 0, x - (x1 - rad))
    const dy = Math.max(y0 + rad - y, 0, y - (y1 - rad))
    return dx * dx + dy * dy <= rad * rad
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!inRoundedRect(x, y, 0, 0, size - 1, size - 1, rCorner)) {
        setPixel(x, y, 0, 0, 0, 0)
        continue
      }
      // Dark Navy background (#0f172a) with subtle top-left sheen
      const t = (x + y) / (2 * size)
      let r = Math.round(15 + t * 15)
      let g = Math.round(23 + t * 18)
      let b = Math.round(42 + t * 28)

      // Orange circular badge in center (#f97316)
      const dist = Math.hypot(x - cx, y - cy)
      if (dist <= size * 0.39) {
        r = 249; g = 115; b = 22
      }
      // Inner navy cutout ring
      if (dist <= size * 0.31 && dist >= size * 0.275) {
        r = 15; g = 23; b = 42
      }
      // Bold white "T" mark
      const topBar = inRoundedRect(x, y, size * 0.27, size * 0.29, size * 0.73, size * 0.40, size * 0.03)
      const stem = inRoundedRect(x, y, size * 0.435, size * 0.35, size * 0.565, size * 0.72, size * 0.03)
      if (topBar || stem) {
        r = 255; g = 255; b = 255
      }
      setPixel(x, y, r, g, b, 255)
    }
  }
  return PNG.sync.write(png)
}

// Pack multiple PNGs into a valid Windows ICO file (PNG-compressed ICO entries supported since Vista / Win10 / Win11)
function buildIco(sizes) {
  const images = sizes.map((s) => ({ size: s, buf: drawIcon(s) }))
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // icon type
  header.writeUInt16LE(images.length, 4)

  const entries = []
  let offset = 6 + images.length * 16
  for (const img of images) {
    const entry = Buffer.alloc(16)
    entry.writeUInt8(img.size >= 256 ? 0 : img.size, 0)
    entry.writeUInt8(img.size >= 256 ? 0 : img.size, 1)
    entry.writeUInt8(0, 2)
    entry.writeUInt8(0, 3)
    entry.writeUInt16LE(1, 4)
    entry.writeUInt16LE(32, 6)
    entry.writeUInt32LE(img.buf.length, 8)
    entry.writeUInt32LE(offset, 12)
    entries.push(entry)
    offset += img.buf.length
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.buf)])
}

writeFileSync('build/icon.png', drawIcon(512))
writeFileSync('build/icon.ico', buildIco([16, 24, 32, 48, 64, 128, 256]))

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <rect width="128" height="128" rx="26" fill="#0f172a"/>
  <circle cx="64" cy="64" r="48" fill="#f97316"/>
  <circle cx="64" cy="64" r="38" fill="none" stroke="#0f172a" stroke-width="5"/>
  <rect x="34" y="38" width="60" height="14" rx="4" fill="#ffffff"/>
  <rect x="56" y="46" width="16" height="46" rx="4" fill="#ffffff"/>
</svg>`
writeFileSync('src/renderer/public/logo.svg', svg)
console.log('Generated build/icon.png, build/icon.ico, src/renderer/public/logo.svg')
