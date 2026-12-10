// The theme picker. The saved theme is applied by an inline script in index.html before the page
// paints; this module adds the picker and tells the panels (store change "theme") when it changes.
export const THEMES = [
  ['cosmic', 'Cosmic'],
  ['utility', 'Utility'],
  ['ember', 'Ember'],
]

export function setupThemes(select, { prefs, onChange }) {
  const current = document.documentElement.dataset.theme || 'cosmic'
  for (const [id, label] of THEMES) select.add(new Option(label, id, false, id === current))
  select.onchange = () => {
    document.documentElement.dataset.theme = select.value
    prefs.set('theme', select.value)
    onChange()
  }
}
