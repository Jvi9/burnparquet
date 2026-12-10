// FileSourcePort for files on this computer: folder picker, file input, drag and drop,
// and files the OS hands to the installed app ("Open with").

/** Recursively lists a folder handle (File System Access API). */
async function walkHandle(handle, path = '') {
  const out = []
  for await (const [name, entry] of handle.entries()) {
    if (name.startsWith('.')) continue
    if (entry.kind === 'file') out.push({ path: path + name, getFile: () => entry.getFile() })
    else out.push(...(await walkHandle(entry, `${path}${name}/`)))
  }
  return out
}

/** Recursively lists a dropped folder (webkitGetAsEntry works in every browser). */
async function walkEntry(entry, path = '') {
  if (entry.isFile) {
    const file = await new Promise((res, rej) => entry.file(res, rej))
    return [{ path: path + entry.name, getFile: async () => file, size: file.size }]
  }
  const reader = entry.createReader()
  const children = []
  for (;;) {
    const batch = await new Promise((res, rej) => reader.readEntries(res, rej))
    if (!batch.length) break
    children.push(...batch)
  }
  const out = []
  for (const c of children) if (!c.name.startsWith('.')) out.push(...(await walkEntry(c, `${path}${entry.name}/`)))
  return out
}

const fromFile = f => ({ path: f.name, getFile: async () => f, size: f.size })

/**
 * @param {{ folderButton: HTMLElement, filesButton: HTMLElement, input: HTMLInputElement, dropOverlay: HTMLElement }} els
 * @returns {import('../../ports/index.js').FileSource}
 */
export function createLocalSource({ folderButton, filesButton, input, dropOverlay }) {
  return {
    id: 'local',
    available: () => true,
    start(onFiles) {
      folderButton.hidden = !('showDirectoryPicker' in window) // Firefox and Safari: drop the folder instead
      folderButton.onclick = async () => {
        try {
          const dir = await window.showDirectoryPicker()
          onFiles(await walkHandle(dir, ''), dir.name)
        } catch (e) {
          if (e.name !== 'AbortError') throw e
        }
      }
      filesButton.onclick = () => input.click()
      input.onchange = () => {
        const files = [...input.files].map(fromFile)
        if (files.length) onFiles(files, null, files.length === 1)
        input.value = ''
      }

      let depth = 0
      document.addEventListener('dragenter', e => { if (e.dataTransfer?.types.includes('Files')) { depth++; dropOverlay.hidden = false } })
      document.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; dropOverlay.hidden = true } })
      document.addEventListener('dragover', e => e.preventDefault())
      document.addEventListener('drop', async e => {
        e.preventDefault()
        depth = 0
        dropOverlay.hidden = true
        const entries = [...(e.dataTransfer?.items ?? [])].map(i => i.webkitGetAsEntry?.()).filter(Boolean)
        let files = []
        if (entries.length) for (const entry of entries) files.push(...(await walkEntry(entry)))
        else files = [...(e.dataTransfer?.files ?? [])].map(fromFile)
        if (files.length) onFiles(files, entries.length === 1 && entries[0].isDirectory ? entries[0].name : null, files.length === 1)
      })

      if ('launchQueue' in window) {
        window.launchQueue.setConsumer(async params => {
          if (!params.files?.length) return
          onFiles(params.files.map(h => ({ path: h.name, getFile: () => h.getFile() })), null, true)
        })
      }
    },
  }
}
