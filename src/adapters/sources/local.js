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
const safe = fn => { try { return fn() ?? null } catch { return null } }

/** Dropped items → FileEntry list. Files never need the entry API; folders do, and may be refused. */
async function readDropped(picked) {
  const files = []
  const folders = []
  const refused = []
  for (const { file, entry } of picked) {
    if (entry?.isDirectory) {
      try {
        files.push(...(await walkEntry(entry)))
        folders.push(entry.name)
      } catch {
        refused.push(entry.name)
      }
    } else if (file) {
      files.push(fromFile(file))
    }
  }
  if (refused.length && !files.length) {
    throw new Error(`this browser would not list the folder ${refused.join(', ')} from a drop`)
  }
  return { files, folder: folders.length === 1 && picked.length === 1 ? folders[0] : null }
}

/**
 * @param {{ folderButton: HTMLElement, filesButton: HTMLElement, input: HTMLInputElement, dropOverlay: HTMLElement,
 *           onError?: (message: string) => void }} els
 * @returns {import('../../ports/index.js').FileSource}
 */
export function createLocalSource({ folderButton, filesButton, input, dropOverlay, onError = msg => console.error(msg) }) {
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
        if (files.length) onFiles(files, null, true)
        input.value = ''
      }

      // Drag and drop. Everything is read from the DataTransfer synchronously, inside the event: the browser
      // empties it after the first await. Plain files come straight from getAsFile(), like the file input,
      // because on file:// pages (the desktop app) Chromium may refuse to read them through
      // webkitGetAsEntry. The entry API is used only for folders, which have no other way in.
      let depth = 0
      const hasFiles = e => Array.from(e.dataTransfer?.types ?? []).includes('Files')
      document.addEventListener('dragenter', e => { if (hasFiles(e)) { depth++; dropOverlay.hidden = false } })
      document.addEventListener('dragleave', e => { if (hasFiles(e) && --depth <= 0) { depth = 0; dropOverlay.hidden = true } })
      document.addEventListener('dragover', e => {
        e.preventDefault() // without this the browser opens the file itself instead of giving it to the page
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
      })
      document.addEventListener('drop', e => {
        e.preventDefault()
        depth = 0
        dropOverlay.hidden = true
        const dt = e.dataTransfer
        if (!dt) return
        const picked = Array.from(dt.items ?? [])
          .filter(i => i.kind === 'file')
          .map(i => ({ file: i.getAsFile(), entry: safe(() => i.webkitGetAsEntry?.()) }))
        if (!picked.length) for (const file of Array.from(dt.files ?? [])) picked.push({ file, entry: null })
        readDropped(picked)
          .then(({ files, folder }) => { if (files.length) onFiles(files, folder, !folder) }) // dropped files open the first one; a folder waits for a click
          .catch(err => onError(`Could not read the dropped files (${err?.message ?? err}). Try "Open files" or "Open folder".`))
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
