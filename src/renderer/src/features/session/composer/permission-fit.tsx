import { useLayoutEffect, useRef } from 'react'

/** Rounding of a row that fits to the pixel. */
const SLACK = 0.01

/**
 * Shows the permission's whole name while the row has room for it beside the model and everything
 * else at their own widths, and its icon alone otherwise, so the name is never cut and takes no
 * room from the model. It stands after the options, to be measured once they have folded
 * (option-fold.ts). The state is an attribute the styles read, set before the paint.
 */
export function PermissionFit() {
  const mark = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const row = mark.current?.closest<HTMLElement>('.ui-ccc__tools')
    const composer = row?.closest<HTMLElement>('.kettu-composer')
    const start = row?.querySelector(':scope > .ui-ccc__group')
    const end = row?.querySelector(':scope > .ui-ccc__swap')
    if (!row || !composer || !start || !end || typeof ResizeObserver === 'undefined') return

    // Measured with every name whole, whatever shows now, so the answer never depends on itself.
    const fit = (): void => {
      composer.dataset.permission = 'measure'
      const over = end.getBoundingClientRect().right > row.getBoundingClientRect().right + SLACK
      composer.dataset.permission = over ? 'icon' : 'name'
    }

    // The first call comes before the first paint. Either side's width changes with what it holds.
    const sizes = new ResizeObserver(fit)
    for (const element of [row, start, end]) sizes.observe(element)
    // Another mode behind the icon changes no width.
    const names = new MutationObserver(fit)
    names.observe(start, { childList: true, characterData: true, subtree: true })
    return () => {
      sizes.disconnect()
      names.disconnect()
      delete composer.dataset.permission
    }
  }, [])
  return <span ref={mark} hidden />
}
