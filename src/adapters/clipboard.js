// Clipboard access. Returns whether the text was copied; telling the user is the caller's job.
export async function writeClipboard(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
