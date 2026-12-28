import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowDownWideNarrow,
  ArrowUpWideNarrow,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  Ellipsis,
  Eraser,
  FileText,
  Folder,
  Hash,
  History,
  Inbox,
  LockKeyhole,
  NotebookText,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Search,
  Settings as Gear,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react'
import {
  api,
  atTime,
  dateOf,
  dayLabel,
  shortDate,
  emptyDraft,
  err,
  type Change,
  type Draft,
  type Note,
  type Notebook,
  type Project,
  setSession,
} from './data'
import { Body, Card, formats, formatIcons } from './notes'
import { Editor, type EditorProps } from './editor'
import { hasTodo, noteTags } from './format'
import { Calendar, Modal, Popover, ProjectName, Wander, Wordmark, isMac, saveShortcut } from './ui'
import { Lightbox, Organize, Preferences, ProjectEditor } from './dialogs'
import { Access, PasswordDialog, type Boot } from './account'
import { ProjectMemory } from './memory'
import { currentSkin, SkinPicker, skins } from './skins'
import './style.css'
import './modals.css'
import './skins.css'

type Scope = 'all' | 'star' | 'free' | 'reports' | 'trash' | { project: Project } | { tag: string }
type Popup =
  | 'skins'
  | 'settings'
  | 'password'
  | 'clear'
  | 'organize'
  | 'calendar'
  | 'add'
  | 'assign'
  | { purge: Note }
  | { remove: number }
  | { viewer: Note; random: boolean }
  | { project: Project }
  | null
const names = { all: '全部笔记', star: '星标笔记', free: '未归类', reports: '整理记录', trash: '回收站' }
const notDeleted = (n: Note) => !n.deletedAt

function App({ initial }: { initial: Boot }) {
  const [book, setBook] = useState(initial.book)
  const [model, setModel] = useState(initial.settings)
  const [draft, setDraft] = useState(initial.draft)
  const [edit, setEdit] = useState<{ note: Note; draft: Draft; point?: EditorProps['point'] } | null>(null)
  const [draftStatus, setStatus] = useState(
    initial.draft.text || initial.draft.images.length ? '已恢复草稿' : '',
  )
  const [scope, setScope] = useState<Scope>('all')
  const [popup, open] = useState<Popup>(null)
  const [skin, setSkin] = useState(currentSkin)
  const [large, zoom] = useState('')
  const [calendarDate, setDate] = useState('')
  const [query, search] = useState('')
  const [format, setFormat] = useState('')
  const [oldest, setOldest] = useState(false)
  const [compact, setCompact] = useState(window.innerWidth < 780)
  const [hideProjects, collapseProjects] = useState(false)
  const [hideTags, collapseTags] = useState(false)
  const [moreTags, showMoreTags] = useState(false)
  const [menu, setMenu] = useState('')
  const [limit, setLimit] = useState(50)
  const [toast, setToast] = useState('')
  const [locking, setLocking] = useState(false)
  const [today, setToday] = useState(dateOf(new Date()))
  const toastTimer = useRef<number>(0)
  const searchBox = useRef<HTMLInputElement>(null)
  const scroller = useRef<HTMLElement>(null)
  const draftQueue = useRef(Promise.resolve())
  const draftVersion = useRef(0)
  const saveDraftTimer = useRef<number>(0)
  const { projects, notes, reports } = book
  const live = useMemo(() => notes.filter(notDeleted), [notes])
  const [days, tags] = useMemo(() => {
    const days = new Map<string, number>()
    const tags = new Map<string, number>()
    for (const n of live) {
      const date = dateOf(n.createdAt)
      days.set(date, (days.get(date) ?? 0) + 1)
      for (const t of noteTags(n)) tags.set(t, (tags.get(t) ?? 0) + 1)
    }
    return [days, [...tags].sort((a, b) => b[1] - a[1])] as const
  }, [live])
  const trash = scope === 'trash',
    history = scope === 'reports'
  const project = typeof scope === 'object' && 'project' in scope ? scope.project : null
  const tag = typeof scope === 'object' && 'tag' in scope ? scope.tag : ''
  const title = typeof scope === 'string' ? names[scope] : project?.name || '#' + tag
  const queryWords = query.toLowerCase().trim().split(/\s+/)
  const matches = (text: string) => queryWords.every((w) => text.toLowerCase().includes(w))
  const projectName = (id: number | null) => projects.find((p) => p.id === id)?.name || '未归类'
  const filtered = useMemo(() => {
    const words = query.toLowerCase().trim().split(/\s+/)
    const names = new Map(projects.map((p) => [p.id, p.name]))
    const matching = (trash ? notes.filter((n) => n.deletedAt) : live).filter((n) => {
      if (project && project.id !== n.projectId) return false
      if (tag && !noteTags(n).some((t) => t === tag || t.startsWith(tag + '/'))) return false
      if ((scope === 'star' && !n.starred) || (scope === 'free' && n.projectId)) return false
      if (calendarDate && dateOf(n.createdAt) !== calendarDate) return false
      if ((format === 'todo' && !hasTodo(n)) || (format === 'image' && !n.images.length)) return false
      if (!query) return true
      const haystack = (n.text + ' ' + (n.projectId ? names.get(n.projectId) : '未归类')).toLowerCase()
      return words.every((w) => haystack.includes(w))
    })
    return oldest ? matching.reverse() : matching
  }, [trash, notes, live, scope, project, tag, calendarDate, format, query, projects, oldest])
  const byDay = new Map<string, Note[]>()
  for (const n of filtered.slice(0, limit)) {
    const date = dateOf(n.createdAt)
    if (!byDay.has(date)) byDay.set(date, [])
    byDay.get(date)!.push(n)
  }
  function notify(message: string) {
    setToast(message)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 3100)
  }
  const change: Change = async (action, data, message) => {
    try {
      const next = await api<Notebook>(action, data)
      setBook((old) => (next.revision >= old.revision ? next : old))
      if (message) notify(message)
      return next
    } catch (e) {
      notify(err(e))
      return null
    }
  }
  function storeDraft(next: Draft) {
    window.clearTimeout(saveDraftTimer.current)
    const version = ++draftVersion.current
    draftQueue.current = draftQueue.current.then(async () => {
      try {
        await api('draft', next)
        if (draftVersion.current === version) setStatus(next.text || next.images.length ? '草稿已保存' : '')
      } catch {
        if (draftVersion.current === version) setStatus('草稿未保存')
      }
    })
    return draftQueue.current
  }
  function updateDraft(next: Draft) {
    draftVersion.current++
    setDraft(next)
    setStatus('')
    window.clearTimeout(saveDraftTimer.current)
    saveDraftTimer.current = window.setTimeout(() => void storeDraft(next), 240)
  }
  async function lock() {
    if (locking) return
    if (edit && edit.note !== edit.draft && !window.confirm('还有未保存的笔记修改，放弃修改并锁定拾页？'))
      return
    setLocking(true)
    try {
      await storeDraft(draft)
      await api('auth.lock', {})
    } finally {
      setSession('')
      window.dispatchEvent(new Event('shiye-lock'))
    }
  }
  function top() {
    scroller.current?.scrollTo({ top: 0 })
    setLimit(50)
  }
  function go(next: Scope, day = '') {
    setScope(next)
    setDate(day)
    search('')
    setFormat('')
    setMenu('')
    open(null)
    top()
    if (window.innerWidth < 780) setCompact(true)
    if (!draft.text && !draft.images.length)
      setDraft({
        ...emptyDraft,
        projectId: typeof next === 'object' && 'project' in next ? next.project.id : null,
      })
  }
  const editingVisible = edit && !history && filtered.slice(0, limit).some((n) => n.id === edit.note.id)
  function resumeEdit() {
    if (!edit) return
    if (!editingVisible) {
      go('all')
      setOldest(false)
      setLimit(Math.max(50, live.findIndex((n) => n.id === edit.note.id) + 1))
    }
    requestAnimationFrame(() => {
      const field = document.getElementById('edit-text')
      field?.scrollIntoView({ block: 'nearest' })
      field?.focus({ preventScroll: true })
    })
  }
  function pickDate(d: string) {
    if (history || trash) go('all', d)
    else {
      setDate(d)
      top()
      open(null)
    }
  }
  const selectTag = (tag: string) => go({ tag })
  function randomNote() {
    const others = live.filter(
      (n) => !(popup && typeof popup === 'object' && 'viewer' in popup && popup.viewer.id === n.id),
    )
    if (!live.length) {
      notify('先记录一条笔记，再来随机漫步吧')
      return
    }
    open({ viewer: others[Math.floor(Math.random() * others.length)] || live[0], random: true })
  }
  function startWriting() {
    if (trash || history) go('all')
    else if (query) search('')
    top()
    const field = document.getElementById('compose')
    if (field && !field.hasAttribute('disabled')) field.focus()
    else requestAnimationFrame(() => document.getElementById('compose')?.focus())
  }
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (popup || e.isComposing || large || document.querySelector('dialog[open]')) return
      if (e.key === 'Escape') {
        if (edit && document.querySelector('.card.editing')?.contains(e.target as Node)) {
          if (
            !document.querySelector('.card.editing .popover') &&
            (edit.note === edit.draft || window.confirm('放弃这次修改？'))
          )
            setEdit(null)
          return
        }
        setMenu('')
        search('')
        searchBox.current?.blur()
        return
      }
      if (!e.ctrlKey && !e.metaKey) return
      if (e.key.toLowerCase() === 'k') {
        e.preventDefault()
        searchBox.current?.focus()
        searchBox.current?.select()
      } else if (e.key === '/' || e.key.toLowerCase() === 'n') {
        e.preventDefault()
        startWriting()
      }
    }
    document.addEventListener('keydown', shortcut)
    return () => document.removeEventListener('keydown', shortcut)
  })
  useEffect(() => {
    const timer = setInterval(() => setToday(dateOf(new Date())), 30000)
    return () => clearInterval(timer)
  }, [])
  async function add() {
    window.clearTimeout(saveDraftTimer.current)
    const result = await change('note.add', draft)
    if (!result) {
      await storeDraft(draft)
      return
    }
    const stay = project?.id === draft.projectId && project
    go(stay ? { project: stay } : 'all')
    setOldest(false)
    setDraft({ ...emptyDraft, projectId: stay ? stay.id : null })
    await storeDraft(emptyDraft)
    startWriting()
  }
  const close = () => open(null)
  const activeProjects = projects.map((p) => [p, live.filter((n) => n.projectId === p.id).length] as const)
  const cal = <Calendar active={calendarDate} days={days} pick={pickDate} today={today} />
  const quickFilters = !!calendarDate || !!query || !!format
  const relevant = reports.filter(
    (r) =>
      (!project || r.projectId === project.id) &&
      (!query || matches(r.summary + ' ' + projectName(r.projectId))),
  )
  const toggleMenu = (key: string) => setMenu(menu === key ? '' : key)
  const current = popup && typeof popup === 'object' ? popup : null
  const view = current && 'viewer' in current ? current : undefined
  const isProjectPopup = popup === 'add' || popup === 'assign' || (current && 'project' in current)
  const navItems = [
    ['all', NotebookText, live.length],
    ['star', Star, live.filter((n) => n.starred).length],
    ['free', Inbox, live.filter((n) => !n.projectId).length],
    ['reports', History, reports.length],
  ] as const
  return (
    <div
      className={'app' + (compact ? ' compact' : '')}
      data-unsaved={
        (edit && edit.note !== edit.draft) ||
        ((draft.text || draft.images.length) && draftStatus !== '草稿已保存' && draftStatus !== '已恢复草稿')
          ? ''
          : undefined
      }
    >
      {!compact && <button className="shade" aria-label="隐藏导航" onClick={() => setCompact(true)} />}
      <aside>
        <div className="brand">
          <Wordmark />
          <span className="push" />
          <button title="收起侧边栏" className="icon" onClick={() => setCompact(true)}>
            <PanelLeftClose />
          </button>
        </div>
        <nav>
          {navItems.map(([id, Icon, count]) => (
            <button key={id} className={scope === id ? 'chosen' : ''} onClick={() => go(id)}>
              <Icon />
              <span>{names[id]}</span>
              {count > 0 && <small>{count}</small>}
            </button>
          ))}
          <div className="nav-heading">
            <button onClick={() => collapseProjects(!hideProjects)}>
              {hideProjects ? <ChevronRight /> : <ChevronDown />}项目
            </button>
            <span className="push" />
            <button className="icon" title="新建项目" onClick={() => open('add')}>
              <Plus />
            </button>
          </div>
          {!hideProjects && (
            <>
              {activeProjects.map(([p, count]) => (
                <div className="project-row" key={p.id}>
                  <button className={project?.id === p.id ? 'chosen' : ''} onClick={() => go({ project: p })}>
                    <ProjectName project={p} />
                    <small>{count}</small>
                  </button>
                  <button
                    className="icon over"
                    title={'编辑项目 ' + p.name}
                    onClick={() => open({ project: p })}
                  >
                    <Ellipsis />
                  </button>
                </div>
              ))}
              {!projects.length && (
                <button className="new-project" onClick={() => open('add')}>
                  <Folder />
                  新建项目
                </button>
              )}
            </>
          )}
          <div className="nav-heading">
            <button onClick={() => collapseTags(!hideTags)}>
              {hideTags ? <ChevronRight /> : <ChevronDown />}标签
            </button>
          </div>
          {!hideTags && (
            <>
              {tags.slice(0, moreTags ? undefined : 6).map(([t, n]) => (
                <button
                  className={'tag-item ' + (tag === t ? 'chosen' : '')}
                  key={t}
                  onClick={() => selectTag(t)}
                >
                  <Hash />
                  <span>{t}</span>
                  <small>{n}</small>
                </button>
              ))}
              {!tags.length && <p className="nav-tip">在正文输入 #标签</p>}
              {tags.length > 6 && (
                <button className="more-tags" onClick={() => showMoreTags(!moreTags)}>
                  {moreTags ? '收起标签' : '全部 ' + tags.length + ' 个标签'}
                  <ChevronDown />
                </button>
              )}
            </>
          )}
        </nav>
        <div className="bottom-nav">
          {book.canClear && (
            <button onClick={() => open('clear')}>
              <Eraser />
              移除示例
            </button>
          )}
          <button className={trash ? 'chosen' : ''} onClick={() => go('trash')}>
            <Trash2 />
            回收站
          </button>
          <button
            className="skin-open"
            title="更换皮肤"
            aria-label="更换皮肤"
            onClick={() => {
              if (window.innerWidth < 780) setCompact(true)
              open('skins')
            }}
          >
            <Palette />
            皮肤
            <small>{skins[skin]}</small>
          </button>
          <div className="account-row">
            <button onClick={() => open('settings')} title="设置">
              <Gear />
              设置
              <small title={initial.username}>{initial.username}</small>
            </button>
            <button className="icon" title="锁定拾页" disabled={locking} onClick={lock}>
              <LockKeyhole />
            </button>
          </div>
        </div>
      </aside>
      <main ref={scroller}>
        <div className="workspace">
          <section className="feed">
            <header className="topbar">
              {compact && (
                <button className="icon" title="展开侧边栏" onClick={() => setCompact(false)}>
                  <PanelLeftOpen />
                </button>
              )}
              <h1>{title}</h1>
              {project && (
                <button className="icon" title="编辑项目" onClick={() => open({ project })}>
                  <Pencil />
                </button>
              )}
              <span className="push" />
              <label className="search">
                <Search />
                <input
                  placeholder="搜索笔记"
                  aria-label="搜索笔记"
                  ref={searchBox}
                  value={query}
                  onChange={(e) => {
                    search(e.target.value)
                    top()
                  }}
                />
                {query ? (
                  <button title="清空搜索" onClick={() => search('')}>
                    <X />
                  </button>
                ) : (
                  <kbd>{isMac ? '⌘ K' : 'Ctrl K'}</kbd>
                )}
              </label>
              <button className="sm-calendar icon" title="日历" onClick={() => open('calendar')}>
                <CalendarDays />
              </button>
              {!trash && !history && (
                <button
                  className="ai-btn"
                  title="AI 整理"
                  aria-label="AI 整理"
                  onClick={() => open('organize')}
                >
                  <Sparkles />
                  <span>AI 整理</span>
                </button>
              )}
            </header>
            {edit && !editingVisible && (
              <div className="resume-edit">
                有一条笔记正在编辑
                <button className="link" onClick={resumeEdit}>
                  返回编辑
                </button>
              </div>
            )}
            {project && !query && (
              <ProjectMemory
                key={project.id}
                book={book}
                project={project}
                model={model}
                saved={(next, message) => {
                  setBook(next)
                  notify(message)
                }}
              />
            )}
            {!trash && !history && !query && (
              <Editor
                draft={draft}
                update={updateDraft}
                save={add}
                projects={projects}
                tags={tags.map(([t]) => t)}
                newProject={() => open('assign')}
                draftStatus={draftStatus}
              />
            )}
            {trash && <p className="muted">移入回收站的笔记会一直保留，直到你永久删除。</p>}
            {project &&
              !query &&
              relevant.length > 0 &&
              !book.memories.some((m) => m.projectId === project.id) && (
                <details className="summary-box">
                  <summary>
                    <Sparkles />
                    最新项目摘要
                    <span className="push" />
                    {shortDate(relevant[0].createdAt)}
                    <ChevronDown />
                  </summary>
                  <p>{relevant[0].summary}</p>
                  <button
                    className="link"
                    onClick={() => {
                      go('reports')
                      search(project.name)
                    }}
                  >
                    查看整理记录
                  </button>
                </details>
              )}
            {history ? (
              <>
                {relevant.map((r) => (
                  <article className="card report" key={r.id}>
                    <header>
                      <Sparkles />
                      <b>{projectName(r.projectId)}</b>
                      <span className="push" />
                      <small>
                        {dateOf(r.createdAt)} {atTime(r.createdAt)}
                      </small>
                      <button className="icon" title="删除摘要" onClick={() => open({ remove: r.id })}>
                        <Trash2 />
                      </button>
                    </header>
                    <p>{r.summary}</p>
                    <details>
                      <summary>{r.noteIds.length} 条来源笔记</summary>
                      {r.noteIds.map((id) => {
                        const n = notes.find((n) => n.id === id)
                        return (
                          n && (
                            <button
                              className="source"
                              key={id}
                              onClick={() => open({ viewer: n, random: false })}
                            >
                              <FileText />
                              {shortDate(n.createdAt)}　{n.text}
                            </button>
                          )
                        )
                      })}
                    </details>
                  </article>
                ))}
                {!relevant.length && (
                  <div className="empty">
                    <History />
                    {query ? '未找到相关记录' : '还没有整理记录'}
                    {!query && (
                      <>
                        <small>从笔记列表发起 AI 整理，确认后就能在这里查看摘要和原文。</small>
                        <button className="link" onClick={() => go('all')}>
                          返回全部笔记
                        </button>
                      </>
                    )}
                  </div>
                )}
              </>
            ) : (
              <>
                {quickFilters && (
                  <div className="results">
                    <span>
                      {calendarDate && calendarDate + ' · '}
                      {format === 'image' ? '包含图片 · ' : format ? '包含待办 · ' : ''}
                      {filtered.length} 条笔记
                    </span>
                    <button className="link" onClick={() => go(scope)}>
                      清除筛选
                      <X size={14} />
                    </button>
                  </div>
                )}
                {Array.from(byDay).map(([day, items], i) => {
                  const [label, sub] = dayLabel(day, today)
                  return (
                    <section key={day}>
                      <div className="day-head">
                        <h3>{label}</h3>
                        <time>{sub}</time>
                        <span className="push" />
                        {i === 0 && (
                          <>
                            <div className="anchor">
                              <button
                                className={'icon ' + (format ? 'accent' : '')}
                                title="筛选"
                                onClick={() => toggleMenu('filter')}
                              >
                                <SlidersHorizontal />
                              </button>
                              {menu === 'filter' && (
                                <Popover close={() => setMenu('')}>
                                  {formats.map(([key, name], idx) => {
                                    const Icon = formatIcons[idx]
                                    return (
                                      <button key={key} onClick={() => setFormat(key)}>
                                        <Icon />
                                        {name}
                                        {format === key && <Check />}
                                      </button>
                                    )
                                  })}
                                </Popover>
                              )}
                            </div>
                            <button
                              title={oldest ? '切换为最新在前' : '切换为最早在前'}
                              className="icon"
                              onClick={() => {
                                setOldest(!oldest)
                                top()
                              }}
                            >
                              {oldest ? <ArrowUpWideNarrow /> : <ArrowDownWideNarrow />}
                            </button>
                          </>
                        )}
                      </div>
                      {items.map((n) => (
                        <Card
                          key={n.id}
                          note={n}
                          projects={projects}
                          tag={selectTag}
                          change={change}
                          sample={book.examples.includes(n.id)}
                          notify={notify}
                          zoom={zoom}
                          edit={(point) => {
                            if (edit && edit.note !== edit.draft) {
                              notify('请先保存或取消正在编辑的笔记')
                              resumeEdit()
                            } else setEdit({ note: n, draft: n, point })
                          }}
                          editor={
                            edit?.note.id === n.id && !trash
                              ? {
                                  point: edit.point,
                                  draft: edit.draft,
                                  update: (draft) => setEdit({ ...edit, draft, point: undefined }),
                                  cancel: () => setEdit(null),
                                  save: async () => {
                                    if (
                                      await change('note.edit', { ...edit.note, ...edit.draft }, '已保存修改')
                                    )
                                      setEdit(null)
                                  },
                                  projects,
                                  tags: tags.map(([t]) => t),
                                }
                              : undefined
                          }
                          purge={() => open({ purge: n })}
                          goProject={(p) => go({ project: p })}
                        />
                      ))}
                    </section>
                  )
                })}
                {limit < filtered.length && (
                  <button className="more" onClick={() => setLimit(limit + 50)}>
                    加载更多笔记
                  </button>
                )}
                {!filtered.length && (
                  <div className="empty">
                    <NotebookText />
                    {quickFilters
                      ? '没有符合条件的笔记'
                      : trash
                        ? '回收站是空的'
                        : scope === 'star'
                          ? '还没有星标笔记'
                          : '这里还没有笔记'}
                    {quickFilters ? (
                      <button className="link" onClick={() => go(scope)}>
                        显示全部
                      </button>
                    ) : (
                      !trash && (
                        <small>
                          {scope === 'star'
                            ? '点击笔记右上角的星星，方便以后回看。'
                            : `在上方随手记一笔，按 ${saveShortcut} 保存。`}
                        </small>
                      )
                    )}
                  </div>
                )}
              </>
            )}
          </section>
          <section className="insights">
            <div className="stats">
              <div className="numbers">
                {[
                  [live.length, '笔记'],
                  [days.size, '记录天数'],
                  [tags.length, '标签'],
                ].map(([n, name]) => (
                  <div key={name}>
                    <b>{n}</b>
                    <small>{name}</small>
                  </div>
                ))}
              </div>
              {cal}
            </div>
            <Wander open={randomNote} />
          </section>
        </div>
      </main>
      {popup === 'skins' && (
        <SkinPicker
          active={skin}
          close={close}
          applied={(choice) => {
            setSkin(choice)
            close()
            notify('已应用「' + skins[choice] + '」')
          }}
        />
      )}
      {popup === 'calendar' && (
        <Modal title="记录日历" close={close}>
          {cal}
          <Wander open={randomNote} />
        </Modal>
      )}
      {isProjectPopup && (
        <ProjectEditor
          close={close}
          change={change}
          project={current && 'project' in current ? current.project : undefined}
          finish={(p) => {
            close()
            if (p && popup === 'assign') updateDraft({ ...draft, projectId: p.id })
            else go(p ? { project: p } : 'all')
            if (
              !p &&
              draft.projectId !== null &&
              current &&
              'project' in current &&
              current.project.id === draft.projectId
            )
              updateDraft({ ...draft, projectId: null })
          }}
        />
      )}
      {popup === 'settings' && (
        <Preferences
          username={initial.username}
          password={() => open('password')}
          close={close}
          change={change}
          model={model}
          saved={(m) => {
            setModel(m)
            close()
            notify('设置已保存')
          }}
          canClear={book.canClear}
          clear={() => open('clear')}
        />
      )}
      {popup === 'password' && (
        <PasswordDialog
          close={close}
          done={() => {
            close()
            notify('密码已更新')
          }}
        />
      )}
      {popup === 'organize' && (
        <Organize
          close={close}
          change={change}
          notes={filtered}
          model={model}
          book={book}
          configure={() => open('settings')}
          applied={() => go('reports')}
        />
      )}
      {view && (
        <Modal title={view.random ? '随机漫步' : '来源笔记'} close={close} wide>
          <p className="muted">
            {dateOf(view.viewer.createdAt)} {atTime(view.viewer.createdAt)}　
            {projectName(view.viewer.projectId)}
          </p>
          <Body
            note={view.viewer}
            tag={selectTag}
            zoom={(img) => {
              close()
              zoom(img)
            }}
          />
          {view.random && (
            <footer>
              <button className="primary" onClick={randomNote}>
                <Shuffle />
                再来一条
              </button>
            </footer>
          )}
        </Modal>
      )}
      {(popup === 'clear' || (current && ('purge' in current || 'remove' in current))) && (
        <Modal
          title={
            popup === 'clear'
              ? '移除示例笔记'
              : current && 'purge' in current
                ? '永久删除笔记'
                : '删除整理摘要'
          }
          close={close}
        >
          <p className="muted">
            {popup === 'clear'
              ? '仅移除未改动的示例和空的示例项目。你新写、修改或已整理的笔记都会保留。'
              : current && 'purge' in current
                ? '笔记和附件将永久删除，无法恢复。已生成的整理摘要会保留。'
                : '原始笔记和项目归属都会保留。'}
          </p>
          <footer>
            <button className="plain" onClick={close}>
              取消
            </button>
            <button
              className="primary red"
              onClick={async () => {
                if (popup === 'clear') {
                  const next = await change('examples.clear', {}, '已移除未改动的示例')
                  if (next) {
                    go('all')
                    if (draft.projectId && !next.projects.some((p) => p.id === draft.projectId))
                      updateDraft({ ...draft, projectId: null })
                  }
                } else if (current && 'purge' in current) {
                  if (await change('note.purge', { id: current.purge.id }, '已永久删除')) close()
                } else if (current && 'remove' in current) {
                  if (await change('report.remove', { id: current.remove }, '已删除摘要')) close()
                }
              }}
            >
              {popup === 'clear' ? '移除示例' : '确认删除'}
            </button>
          </footer>
        </Modal>
      )}
      {large && <Lightbox img={large} close={() => zoom('')} />}
      {toast && (
        <div className="toast" role="status">
          <CircleCheck />
          {toast}
        </div>
      )}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Access>{(initial) => <App initial={initial} />}</Access>)
