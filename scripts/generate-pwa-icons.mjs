// Generates the PWA / iOS icons from public/favicon.svg.
// Run with: npm run icons:pwa
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const publicDir = path.join(root, 'public')

// Matches the app's dark background so the purple mark has contrast.
const BACKGROUND = '#0b0d13'

// `logoRatio` is the width of the logo relative to the icon size. Maskable
// icons need extra padding to stay inside the launcher's safe zone.
const icons = [
  { file: 'pwa-192x192.png', size: 192, logoRatio: 0.7 },
  { file: 'pwa-512x512.png', size: 512, logoRatio: 0.7 },
  { file: 'maskable-icon-512x512.png', size: 512, logoRatio: 0.55 },
  { file: 'apple-touch-icon.png', size: 180, logoRatio: 0.7 },
]

const source = await readFile(path.join(publicDir, 'favicon.svg'))

await mkdir(publicDir, { recursive: true })

for (const { file, size, logoRatio } of icons) {
  const logoSize = Math.round(size * logoRatio)
  // Rasterize the SVG at the target size instead of upscaling a small bitmap.
  const density = Math.ceil((72 * logoSize) / 48)

  const logo = await sharp(source, { density })
    .resize(logoSize, logoSize, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer()

  await sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: BACKGROUND,
    },
  })
    .composite([{ input: logo, gravity: 'centre' }])
    .png()
    .toFile(path.join(publicDir, file))

  console.log(`generated public/${file}`)
}
