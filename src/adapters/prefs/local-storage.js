// PrefsPort backed by localStorage (keys are prefixed "bp."). Fails quietly in private mode.

/** @returns {import('../../ports/index.js').Prefs} */
export function createLocalPrefs(prefix = 'bp.') {
  return {
    get(key) {
      try { return localStorage.getItem(prefix + key) } catch { return null }
    },
    set(key, value) {
      try { localStorage.setItem(prefix + key, value) } catch { /* private mode */ }
    },
  }
}
