// The single source of truth. Only use cases (core/app.js) and the shell change it;
// panels read it and get told which parts changed.

/** Change names panels can react to. */
export const CHANGES = ['status', 'dataset', 'rows', 'view', 'selection', 'bbox', 'shape', 'filter', 'theme', 'geo']

export function createStore(initial) {
  let state = initial
  const listeners = new Set()
  return {
    get: () => state,
    /** Merges a patch into the state and tells listeners which parts changed. */
    set(patch, changes) {
      state = { ...state, ...patch }
      const set = new Set(changes)
      for (const fn of listeners) fn(state, set)
    },
    /** Tells listeners that something outside the state changed (for example the theme). */
    notify(changes) {
      const set = new Set(changes)
      for (const fn of listeners) fn(state, set)
    },
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }
}
