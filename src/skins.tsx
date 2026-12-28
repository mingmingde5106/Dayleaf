import { useLayoutEffect, useRef, useState } from 'react'
import { Check, Palette } from 'lucide-react'
import { api, err } from './data'

export const skins = {
  lake: '湖山晨雾',
  coast: '落日海岸',
  spring: '花间春信',
  aurora: '极光雪夜',
  classic: '原版留白',
}
type Skin = keyof typeof skins
const choices = Object.keys(skins) as Skin[]

export function currentSkin(): Skin {
  return choices.find((key) => key === document.documentElement.dataset.skin) ?? 'lake'
}

export function SkinPicker({
  active,
  close,
  applied,
}: {
  active: Skin
  close: () => void
  applied: (skin: Skin) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const committed = useRef(active)
  const [selection, select] = useState(active)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    node.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
    return () => {
      document.documentElement.dataset.skin = committed.current
      node.close()
    }
  }, [])

  function preview(skin: Skin) {
    document.documentElement.dataset.skin = skin
    select(skin)
    setError('')
  }
  async function apply() {
    if (busy) return
    if (selection === active) return close()
    setBusy(true)
    try {
      await api('appearance', { skin: selection })
      committed.current = selection
      applied(selection)
    } catch (e) {
      setError(err(e))
      setBusy(false)
    }
  }

  return (
    <dialog
      ref={dialog}
      className="skin-picker"
      aria-label="更换皮肤"
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) close()
      }}
      onClick={(event) => {
        if (!busy && event.target === dialog.current) close()
      }}
    >
      <div className="skin-content">
        <header>
          <h2>
            <Palette size={20} />
            更换皮肤
          </h2>
          <small>选择一款预览效果</small>
          <span className="push" />
          <button className="plain" disabled={busy} onClick={close}>
            取消
          </button>
          <button className="primary" disabled={busy} onClick={apply}>
            {busy ? '应用中…' : '应用皮肤'}
          </button>
        </header>
        <div className="skin-grid">
          {choices.map((key) => (
            <button
              key={key}
              aria-pressed={selection === key}
              disabled={busy}
              onClick={() => preview(key)}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
                event.preventDefault()
                const step = event.key === 'ArrowLeft' ? -1 : 1
                const next = (choices.indexOf(key) + choices.length + step) % choices.length
                preview(choices[next])
                dialog.current?.querySelectorAll<HTMLButtonElement>('.skin-grid button')[next].focus()
              }}
            >
              {key === 'classic' ? (
                <span className="skin-classic" aria-hidden="true">
                  <img src="/leaf.svg" alt="" />
                </span>
              ) : (
                <img alt="" src={key === 'lake' ? '/lake.svg' : '/skins/' + key + '.svg'} />
              )}
              <span className="skin-caption">
                {skins[key]}
                {selection === key && <Check size={15} />}
              </span>
            </button>
          ))}
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </div>
    </dialog>
  )
}
