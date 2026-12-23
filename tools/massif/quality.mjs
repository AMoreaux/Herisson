import { clamp } from './path.mjs'

export const presets = [
  {
    id: 'standard',
    name: 'Standard',
    grid: 0.25,
    ratio: 1.6,
    minimum: 1,
    pixels: 4200000,
    shadow: 2048,
  },
  { id: 'ultra', name: 'Ultra', grid: 0.25, ratio: 2, minimum: 1.3, pixels: 8294400, shadow: 3072 },
  {
    id: 'cinema',
    name: 'Cinématique',
    grid: 0.125,
    ratio: 2.5,
    minimum: 1.8,
    pixels: 33177600,
    shadow: 4096,
  },
]

export function resolution(mode, width, height, dpr, limit) {
  const size = presets[mode]
  return Math.min(
    clamp(mode === 2 ? dpr * 1.2 : dpr, size.minimum, size.ratio),
    Math.sqrt(size.pixels / (width * height)),
    limit / width,
    limit / height,
  )
}
