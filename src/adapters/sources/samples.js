// FileSourcePort for the sample data. The single-file build embeds the samples (base64) because a
// page opened from file:// may not fetch files next to it; the website fetches them instead.
import embedded from 'virtual:samples'

function decodeBase64(b64) {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}

/** @returns {Promise<import('../../ports/index.js').FileEntry[]>} */
export async function listSamples() {
  if (embedded) {
    return Object.entries(embedded).map(([name, b64]) => ({
      path: `samples/${name}`,
      size: Math.floor((b64.length * 3) / 4),
      getFile: async () => new File([decodeBase64(b64)], name),
    }))
  }
  if (!location.protocol.startsWith('http')) return []
  try {
    const res = await fetch('./samples/index.json')
    if (!res.ok) return []
    const names = await res.json()
    return names.map(name => ({
      path: `samples/${name}`,
      getFile: async () => new File([await (await fetch(`./samples/${name}`)).blob()], name),
    }))
  } catch {
    return []
  }
}
