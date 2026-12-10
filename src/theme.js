// Colour themes. The saved theme is applied by a tiny inline script in index.html before
// the page paints; this module adds the picker and lets charts and the map follow it.
export const THEMES = [
  ['cosmic', 'Cosmic'],
  ['utility', 'Utility'],
  ['ember', 'Ember'],
]

export function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

/** #rrggbb plus an alpha (0..1) as #rrggbbaa; other colour formats are returned unchanged. */
export function withAlpha(color, alpha) {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return color
  return color + Math.round(alpha * 255).toString(16).padStart(2, '0')
}

export function setupThemes(onChange) {
  const select = document.getElementById('themeSelect')
  const current = document.documentElement.dataset.theme || 'cosmic'
  for (const [id, label] of THEMES) select.add(new Option(label, id, false, id === current))
  select.onchange = () => {
    document.documentElement.dataset.theme = select.value
    try { localStorage.setItem('bp.theme', select.value) } catch { /* private mode */ }
    onChange()
  }
}
