function exerciseStoragePath(value) {
  if (typeof value !== 'string') return ''
  if (value.startsWith('ejercicios/') && !value.includes('..')) return value
  try {
    const url = new URL(value)
    if (url.hostname !== 'firebasestorage.googleapis.com') return ''
    const match = url.pathname.match(/^\/v0\/b\/[^/]+\/o\/(.+)$/)
    const path = match ? decodeURIComponent(match[1]) : ''
    return path.startsWith('ejercicios/') && !path.includes('..') ? path : ''
  } catch { return '' }
}

/** Copia cada archivo una sola vez y reescribe las referencias de una copia. */
export async function copyExerciseAssetReferences(value, copyAsset) {
  const paths = new Set()
  const collect = (item) => {
    if (typeof item === 'string') { const path = exerciseStoragePath(item); if (path) paths.add(path); return }
    if (Array.isArray(item)) { item.forEach(collect); return }
    if (item && typeof item === 'object' && (Object.getPrototypeOf(item) === Object.prototype || Object.getPrototypeOf(item) === null)) Object.values(item).forEach(collect)
  }
  collect(value)
  const copies = new Map()
  for (const path of paths) copies.set(path, await copyAsset(path))
  const rewrite = (item) => {
    if (typeof item === 'string') {
      const path = exerciseStoragePath(item)
      const copied = copies.get(path)
      return copied ? (item.startsWith('ejercicios/') ? copied.path : copied.url) : item
    }
    if (Array.isArray(item)) return item.map(rewrite)
    if (item && typeof item === 'object' && (Object.getPrototypeOf(item) === Object.prototype || Object.getPrototypeOf(item) === null)) return Object.fromEntries(Object.entries(item).map(([key, child]) => [key, rewrite(child)]))
    return item
  }
  return rewrite(value)
}
