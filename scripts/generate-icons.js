// Ikony PNG z public/favicon.svg. `sharp` nie jest zależnością projektu: npm install --no-save sharp
import sharp from 'sharp'
import { readFileSync } from 'fs'

// Bez zaokrągleń: telefon sam przycina rogi, a przezroczyste wypełnia czernią.
const svg = Buffer.from(readFileSync('./public/favicon.svg', 'utf8').replace(' rx="14"', ''))

for (const [size, file] of [[512, 'icon-512.png'], [192, 'icon-192.png'], [180, 'apple-touch-icon.png']]) {
  await sharp(svg, { density: 600 }).resize(size, size).png().toFile(`./public/${file}`)
}

console.log('Wygenerowano ikony: icon-512.png, icon-192.png, apple-touch-icon.png')
