// Reading design tokens (CSS variables of the active theme) from JavaScript.
export function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

/** #rrggbb plus an alpha (0..1) as #rrggbbaa; other colour formats are returned unchanged. */
export function withAlpha(color, alpha) {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return color
  return color + Math.round(alpha * 255).toString(16).padStart(2, '0')
}
