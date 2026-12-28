import { useEffect, useRef, useState, type ReactNode } from 'react'
import { X, Check, ChevronLeft, ChevronRight, Shuffle, FolderClosed } from 'lucide-react'
import { dateOf, weekdays, request, type Project } from './data'

// Match the Mac modifier used by ProseMirror's Mod shortcuts.
export const isMac = navigator.platform.startsWith('Mac')
export const saveShortcut = isMac ? '⌘ + Enter' : 'Ctrl + Enter'

export function Wordmark() {
  return (
    <>
      <img src="/leaf.svg" alt="" />
      <span className="wordmark">
        拾页 <small lang="en">Dayleaf</small>
      </span>
    </>
  )
}

export function Picture({ src, alt }: { src: string; alt: string }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    if (src.startsWith('data:image/')) return
    let live = true,
      blob = ''
    request(src)
      .then((r) => r.blob())
      .then((data) => {
        if (live) {
          blob = URL.createObjectURL(data)
          setUrl(blob)
        }
      })
      .catch(() => {
        if (live) setUrl('')
      })
    return () => {
      live = false
      if (blob) URL.revokeObjectURL(blob)
    }
  }, [src])
  return <img src={src.startsWith('data:image/') ? src : url || undefined} alt={alt} />
}

export function Modal({
  title,
  close,
  children,
  wide = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    const focus = d.querySelector<HTMLElement>('[data-focus]')
    focus?.focus()
    return () => d.close()
  }, [])
  return (
    <dialog
      className={wide ? 'wide' : ''}
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="modal-inner">
        <header className="modal-head">
          <h2>{title}</h2>
          <button className="icon" title="关闭" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}

export function Popover({
  close,
  children,
  align = 'right',
  above = false,
}: {
  close: () => void
  children: ReactNode
  align?: string
  above?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [flip, setFlip] = useState(above)
  useEffect(() => {
    const el = ref.current!
    const rect = el.getBoundingClientRect()
    if (rect.bottom > window.innerHeight - 8 && rect.top > rect.height + 50) setFlip(true)
    const outside = (e: Event) => {
      if (!el.parentElement?.contains(e.target as Node)) close()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        e.preventDefault()
        close()
      }
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', key, true)
    }
  }, [close])
  return (
    <div ref={ref} className={'popover ' + align + (flip ? ' above' : '')} onClick={close}>
      {children}
    </div>
  )
}

export function ProjectName({ project }: { project: Project }) {
  return (
    <span className={'project-label ' + project.color}>
      <FolderClosed size={16} />
      <span>{project.name}</span>
    </span>
  )
}
export function ProjectList({
  projects,
  id,
  select,
}: {
  projects: Project[]
  id: number | null
  select: (v: number | null) => void
}) {
  return (
    <>
      <button onClick={() => select(null)}>未归类{!id && <Check />}</button>
      {projects.map((p) => (
        <button key={p.id} onClick={() => select(p.id)}>
          <ProjectName project={p} />
          {p.id === id && <Check />}
        </button>
      ))}
    </>
  )
}

export function Calendar({
  days,
  active,
  pick,
  today,
}: {
  days: Map<string, number>
  active: string
  pick: (d: string) => void
  today: string
}) {
  const [month, setMonth] = useState(() => new Date((active || today).slice(0, 7) + '-01T12:00:00'))
  useEffect(() => {
    if (active) setMonth(new Date(active.slice(0, 7) + '-01T12:00:00'))
  }, [active])
  const year = month.getFullYear(),
    m = month.getMonth()
  const cells = ((month.getDay() + 6) % 7) + new Date(year, m + 1, 0).getDate()
  const dates = Array.from(
    { length: Math.ceil(cells / 7) * 7 },
    (_, i) => new Date(year, m, i + 1 - ((month.getDay() + 6) % 7)),
  )
  return (
    <div className="calendar">
      <header>
        <button
          className="month"
          title="回到本月"
          onClick={() => setMonth(new Date(today.slice(0, 7) + '-01T12:00:00'))}
        >
          {year}年{m + 1}月
        </button>
        <span className="push" />
        <button className="icon" title="上个月" onClick={() => setMonth(new Date(year, m - 1, 1))}>
          <ChevronLeft />
        </button>
        <button className="icon" title="下个月" onClick={() => setMonth(new Date(year, m + 1, 1))}>
          <ChevronRight />
        </button>
      </header>
      <div className="days">
        {weekdays.map((d) => (
          <span className="weekday" key={d}>
            {d}
          </span>
        ))}
        {dates.map((d) => {
          const key = dateOf(d),
            count = days.get(key) ?? 0
          return (
            <button
              key={key}
              title={key + ' · ' + count + ' 条笔记'}
              aria-pressed={key === active}
              className={
                (d.getMonth() !== m ? 'dim ' : '') +
                (key === today ? 'today ' : '') +
                (count ? 'marked ' : '') +
                (active === key ? 'selected' : '')
              }
              onClick={() => pick(key === active ? '' : key)}
            >
              {d.getDate()}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function Wander({ open }: { open: () => void }) {
  return (
    <button className="wander" onClick={open}>
      <span>
        <Shuffle />
        随机漫步
      </span>
      <small>重逢一条过去的笔记</small>
    </button>
  )
}
