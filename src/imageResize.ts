const minWidth = 10
const clamp = (value: number) => Math.max(minWidth, Math.min(100, Math.round(value)))

// Preview locally during a drag. Only the final size belongs in history and the draft.
export function imageResize(
  figure: HTMLElement,
  initial: number,
  options: {
    column: HTMLElement
    change: (width: number) => void | Promise<boolean>
    focus?: () => void
    history?: (redo: boolean) => void
    editable?: () => boolean
  },
) {
  const handle = document.createElement('span')
  handle.className = 'image-resize'
  handle.title = '调整图片大小'
  handle.tabIndex = 0
  handle.setAttribute('role', 'slider')
  handle.setAttribute('aria-label', handle.title)
  handle.setAttribute('aria-valuemin', String(minWidth))
  handle.setAttribute('aria-valuemax', '100')
  const root = document.createElement('span')
  root.className = 'image-sizing'
  const toggle = document.createElement('button')
  toggle.type = 'button'
  toggle.className = 'image-size-toggle'
  toggle.title = '设置图片大小'
  toggle.setAttribute('aria-expanded', 'false')
  const panel = document.createElement('span')
  panel.className = 'image-size-panel'
  panel.popover = 'auto'
  panel.setAttribute('role', 'group')
  panel.setAttribute('aria-label', '图片大小')
  const presets = document.createElement('span')
  presets.className = 'image-presets'
  const range = document.createElement('input')
  range.type = 'range'
  range.min = String(minWidth)
  range.max = '100'
  range.setAttribute('aria-label', '图片宽度')
  const value = document.createElement('output')
  const buttons = new Map<number, HTMLButtonElement>()
  for (const [label, width] of [
    ['小图', 25],
    ['半宽', 50],
    ['全宽', 100],
    ['自动', 0],
  ] as const) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = label
    button.title = width ? '正文宽度的 ' + width + '%' : '恢复自动宽度'
    button.onclick = () => commit(width)
    presets.append(button)
    buttons.set(width, button)
  }
  panel.append(presets, range, value)
  root.append(toggle, panel, handle)
  figure.append(root)
  const editable = () => !pending && (options.editable?.() ?? true)
  let pending = false

  function position() {
    const rect = toggle.getBoundingClientRect()
    const above = rect.top - panel.offsetHeight - 5
    panel.style.left = Math.max(6, Math.min(rect.left, innerWidth - panel.offsetWidth - 8)) + 'px'
    panel.style.top =
      Math.max(6, above > 6 ? above : Math.min(rect.bottom + 5, innerHeight - panel.offsetHeight - 8)) + 'px'
  }
  function dismiss(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.isComposing || drag) return
    e.preventDefault()
    e.stopPropagation()
    panel.hidePopover()
    if (options.focus) options.focus()
    else toggle.focus({ preventScroll: true })
  }
  function stopWatching() {
    document.removeEventListener('keydown', dismiss, true)
    document.removeEventListener('scroll', position, true)
    window.removeEventListener('resize', position)
  }
  toggle.popoverTargetElement = panel
  toggle.onclick = (e) => {
    e.preventDefault()
    if (panel.matches(':popover-open')) return panel.hidePopover()
    if (!editable()) return
    panel.showPopover()
    position()
    toggle.setAttribute('aria-expanded', 'true')
    document.addEventListener('keydown', dismiss, true)
    document.addEventListener('scroll', position, true)
    window.addEventListener('resize', position)
  }
  panel.onbeforetoggle = (e) => {
    if (e.newState === 'closed') {
      toggle.setAttribute('aria-expanded', 'false')
      if (!pending) preview(saved)
      stopWatching()
    }
  }
  root.ondragstart = (e) => e.preventDefault()
  range.oninput = () => {
    if (editable()) preview(range.valueAsNumber, true)
  }
  range.onchange = () => commit(range.valueAsNumber)

  let saved = initial
  let drag: { id: number; x: number; y: number; width: number; height: number; percent: number } | null = null

  function columnWidth() {
    const css = getComputedStyle(options.column)
    return Math.max(
      1,
      options.column.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight),
    )
  }
  function autoWidth() {
    return clamp((figure.getBoundingClientRect().width * 100) / columnWidth())
  }
  function label(width: number) {
    handle.dataset.size = width ? width + '%' : '自动'
    const percent = String(width || autoWidth())
    if (range.value !== percent) range.value = percent
    value.value = percent + '%'
    toggle.textContent = '大小 ' + handle.dataset.size
    for (const [size, button] of buttons) button.setAttribute('aria-pressed', String(width === size))
    handle.setAttribute('aria-valuenow', percent)
    handle.setAttribute('aria-valuetext', handle.dataset.size)
  }
  function preview(width: number, sliding = false) {
    figure.classList.toggle('sized-image', !!width)
    figure.style.width = width ? width + '%' : ''
    figure.style.setProperty('--display-width', figure.style.width)
    label(width)
    // A preset can wrap the image to a different row. Keep the slider still until release.
    if (!sliding && panel.matches(':popover-open')) position()
  }
  function commit(width: number) {
    if (pending) return
    if (!editable() || width === saved) return preview(saved)
    preview(width)
    const result = options.change(width)
    if (result) {
      pending = true
      panel.setAttribute('aria-busy', 'true')
      void result.then((ok) => {
        pending = false
        panel.removeAttribute('aria-busy')
        if (ok) saved = width
        preview(saved)
      })
    }
  }

  function finish(cancel: boolean) {
    if (!drag) return
    const { id, percent } = drag
    drag = null
    figure.classList.remove('resizing')
    if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id)
    if (cancel) preview(saved)
    else commit(percent)
    options.focus?.()
  }

  handle.onpointerdown = (e) => {
    if (!editable() || e.button !== 0 || drag) return
    e.preventDefault()
    handle.focus({ preventScroll: true })
    handle.setPointerCapture(e.pointerId)
    const { width, height } = figure.getBoundingClientRect()
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, width, height, percent: saved }
    figure.classList.add('resizing')
  }
  handle.onpointermove = (e) => {
    if (!drag || drag.id !== e.pointerId) return
    // Project the pointer onto the original diagonal so diagonal drags have no axis-switch jump.
    const { x, y, width, height } = drag
    const scale =
      1 + ((e.clientX - x) * width + (e.clientY - y) * height) / Math.max(1, width ** 2 + height ** 2)
    drag.percent = clamp((width * scale * 100) / columnWidth())
    preview(drag.percent)
  }
  handle.onpointerup = (e) => {
    if (drag?.id === e.pointerId) finish(false)
  }
  handle.onpointercancel = handle.onlostpointercapture = () => finish(true)
  handle.onkeydown = (e) => {
    if (e.isComposing || !editable()) return
    if (e.key === 'Escape' && drag) finish(true)
    else if (drag) return
    else if ((e.ctrlKey || e.metaKey) && ['z', 'y'].includes(e.key.toLowerCase())) {
      if (!options.history) return
      options.history(e.shiftKey || e.key.toLowerCase() === 'y')
    } else if (e.key === 'Home' || e.key === 'End') commit(e.key === 'Home' ? minWidth : 100)
    else if (e.key.startsWith('Arrow')) {
      const sign = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 1
      commit(clamp((saved || autoWidth()) + sign * (e.shiftKey ? 1 : 5)))
    } else return
    e.preventDefault()
    e.stopPropagation()
  }

  const observer = new ResizeObserver(() => {
    if (!drag && !saved && !pending && !figure.classList.contains('sized-image')) label(0)
  })
  observer.observe(figure)
  preview(initial)
  return {
    root,
    update(width: number) {
      saved = width
      if (!drag) preview(width)
    },
    reset() {
      commit(0)
      options.focus?.()
    },
    destroy() {
      stopWatching()
      observer.disconnect()
      root.remove()
    },
  }
}
