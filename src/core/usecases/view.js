// Use cases about what is shown: selection, sorting and the filters. Every filter narrows state.view.
//   select(rid, from)       select a row ('map' | 'table' | 'chart')
//   sortBy(col)             cycle sorting on a column
//   setBbox(bbox, filterOn) set or clear the bbox and the "only rows inside" filter
//   setFilter(text)         a typed filter (core/filter.js); '' clears it. Returns null or { message, at }
//   setItemFilter(keys)     only these items (keys of state.shape.items); null clears it
//   setFlagFilter(on)       only rows flagged as anomalies (state.quality.anomalies)
import { computeView, nextSort } from '../view.js'
import { compileFilter, FilterError } from '../filter.js'

/** The view (row ids) for a state, with a patch applied first. */
export function viewOf(state, patch = {}) {
  const s = { ...state, ...patch }
  const items = s.itemFilter && s.shape?.itemCol === s.itemFilter.col ? s.itemFilter : null
  return computeView(s.rows, {
    bbox: s.bboxFilter ? s.bbox : null,
    bboxes: s.geo?.bboxes,
    sort: s.sort,
    test: s.filter?.test ?? null,
    items,
    only: s.flagFilter ? s.quality?.anomalies?.flagged ?? new Set() : null,
  })
}

/** @param {import('../app.js').AppContext} ctx */
export function viewUseCases({ store }) {
  function select(rid, from) {
    store.set({ selection: rid === null ? null : { rid, from } }, ['selection'])
  }

  function sortBy(col) {
    const state = store.get()
    if (state.columns.find(c => c.name === col)?.isGeo) return
    const sort = nextSort(state.sort, col)
    store.set({ sort, view: viewOf(state, { sort }) }, ['view'])
  }

  function setBbox(bbox, filterOn = false) {
    const state = store.get()
    const bboxFilter = !!bbox && filterOn
    const changes = ['bbox']
    const patch = { bbox, bboxFilter }
    if (bboxFilter || state.bboxFilter) { patch.view = viewOf(state, patch); changes.push('view') }
    store.set(patch, changes)
  }

  function setFilter(text) {
    const state = store.get()
    const trimmed = (text ?? '').trim()
    let filter = null
    if (trimmed) {
      try {
        filter = { text: trimmed, test: compileFilter(trimmed, state.columns.filter(c => !c.isGeo).map(c => c.name)) }
      } catch (e) {
        if (e instanceof FilterError) return { message: e.message, at: e.at }
        throw e
      }
    }
    store.set({ filter, view: viewOf(state, { filter }) }, ['view', 'filter'])
    return null
  }

  function setItemFilter(keys) {
    const state = store.get()
    const itemFilter = keys && state.shape?.itemCol ? { col: state.shape.itemCol, keys: new Set(keys) } : null
    store.set({ itemFilter, view: viewOf(state, { itemFilter }) }, ['view', 'filter'])
  }

  function setFlagFilter(on) {
    const state = store.get()
    store.set({ flagFilter: !!on, view: viewOf(state, { flagFilter: !!on }) }, ['view', 'filter'])
  }

  return { select, sortBy, setBbox, setFilter, setItemFilter, setFlagFilter }
}
