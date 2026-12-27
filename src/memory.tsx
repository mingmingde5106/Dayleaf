import { useState, useEffect, useRef } from 'react'
import {
  BookOpen,
  Check,
  ChevronDown,
  FileText,
  History,
  LoaderCircle,
  Pencil,
  RotateCcw,
  Sparkles,
} from 'lucide-react'
import {
  api,
  atTime,
  dateOf,
  shortDate,
  err,
  type Project,
  type Notebook,
  type Memory,
  type MemoryKey,
  type MemoryFields,
  type Settings,
  type Note,
} from './data'
import { Modal } from './ui'
import './memory.css'

const keys: MemoryKey[] = ['goal', 'progress', 'next']
const names = { goal: '目标', progress: '进展', next: '下一步' }
const origin = { manual: '手动编辑', ai: 'AI 更新', restore: '历史恢复' }
const blank: MemoryFields = {
  goal: { text: '', noteIds: [] },
  progress: { text: '', noteIds: [] },
  next: { text: '', noteIds: [] },
}
type Page = 'prepare' | 'edit' | 'review' | 'history'
type Info = { noteIds: number[]; removedCount: number; pendingCount: number }
type Suggestion = { fields: MemoryFields; previewId: string }
function same(a: MemoryFields[MemoryKey], b: MemoryFields[MemoryKey]) {
  return (
    a.text === b.text &&
    a.noteIds.length === b.noteIds.length &&
    a.noteIds.every((n, i) => n === b.noteIds[i])
  )
}

function Sources({ ids, notes, title }: { ids: number[]; notes: Note[]; title?: string }) {
  if (!ids.length) return null
  return (
    <details className="mem-sources">
      <summary>
        <FileText />
        {title || ids.length + ' 条来源'}
        <ChevronDown />
      </summary>
      <div>
        {ids.map((id) => {
          const note = notes.find((n) => n.id === id)
          return (
            note && (
              <section key={id}>
                <small>
                  {dateOf(note.createdAt)}　{atTime(note.createdAt)}
                </small>
                <p>{note.text}</p>
              </section>
            )
          )
        })}
      </div>
    </details>
  )
}

function Lines({ fields, notes }: { fields: MemoryFields; notes: Note[] }) {
  const shown = keys.filter((k) => fields[k].text)
  if (!shown.length) return <p className="mem-placeholder">记下目标、进展或下一步，每项最多 60 字。</p>
  return (
    <dl className="mem-lines">
      {shown.map((k) => (
        <div key={k}>
          <dt>{names[k]}</dt>
          <dd>
            {fields[k].text}
            <Sources ids={fields[k].noteIds} notes={notes} />
          </dd>
        </div>
      ))}
    </dl>
  )
}

type MemoryProps = {
  book: Notebook
  project: Project
  model: Settings
  saved: (next: Notebook, message: string) => void
}

export function ProjectMemory({ book, project, model, saved }: MemoryProps) {
  const projectId = project.id
  const revision = book.revision
  const current = book.memories.find((m) => m.projectId === projectId)
  const notes = book.notes.filter((n) => !n.deletedAt && n.projectId === projectId && n.text.trim())
  const previous = current?.fields ?? blank
  const [info, setInfo] = useState<Info | null>(null)
  const [infoError, setInfoError] = useState('')
  const [page, setPage] = useState<Page | null>(null)
  const [collapsed, collapse] = useState(false)
  const [draft, setDraft] = useState<MemoryFields>(blank)
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null)
  const [history, setHistory] = useState<Memory[]>([])
  const [restore, setRestore] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [base, setBase] = useState(revision)
  const pending = useRef(0)
  const changed = keys.filter((k) => suggestion && !same(suggestion.fields[k], previous[k]))
  const invalid = keys.some((k) => [...draft[k].text].length > 60)
  const untouched = keys.every((k) => same(draft[k], previous[k]))
  function edit(k: MemoryKey, raw: string) {
    const text = raw.replace(/[\r\n]+/g, ' ')
    const proposed = suggestion?.fields[k]
    const noteIds =
      proposed?.text === text ? proposed.noteIds : previous[k].text === text ? previous[k].noteIds : []
    setDraft({ ...draft, [k]: { text, noteIds } })
  }

  useEffect(() => {
    let live = true
    setInfo(null)
    setInfoError('')
    api<Info>('memory.info', { projectId, revision })
      .then((value) => {
        if (live) setInfo(value)
      })
      .catch((e) => {
        if (live) setInfoError(err(e))
      })
    return () => {
      live = false
    }
  }, [projectId, revision])

  async function open(target: Page) {
    setBase(revision)
    setError('')
    setPage(target)
    setDraft(previous)
    setSuggestion(null)
    setRestore(0)
    if (target === 'history') {
      setHistory([])
      setBusy(true)
      try {
        setHistory(await api<Memory[]>('memory.history', { projectId }))
      } catch (e) {
        setError(err(e))
      } finally {
        setBusy(false)
      }
    }
  }
  const close = () => {
    if (busy && page !== 'prepare') return
    pending.current++
    setBusy(false)
    setPage(null)
  }
  async function generate() {
    const job = ++pending.current
    setBusy(true)
    setError('')
    try {
      const result = await api<Suggestion>('memory.preview', { projectId, revision: base })
      if (job !== pending.current) return
      setDraft(result.fields)
      setSuggestion(result)
      setPage('review')
    } catch (e) {
      if (job === pending.current) setError(err(e))
    } finally {
      if (job === pending.current) setBusy(false)
    }
  }
  async function commit() {
    setError('')
    setBusy(true)
    try {
      const data = { projectId, revision: base }
      const result = restore
        ? await api<Notebook>('memory.restore', { ...data, id: restore })
        : await api<Notebook>('memory.save', {
            ...data,
            fields: draft,
            mode: suggestion ? 'ai' : 'manual',
            previewId: suggestion?.previewId,
          })
      saved(result, restore ? '已恢复项目记忆' : untouched ? '已核对，没有改动' : '已保存项目记忆')
      setPage(null)
      collapse(false)
    } catch (e) {
      setError(err(e))
    } finally {
      setBusy(false)
    }
  }
  const title =
    page === 'edit'
      ? '编辑项目记忆'
      : page === 'history'
        ? '记忆历史'
        : page === 'review'
          ? '核对记忆变更'
          : '更新项目记忆'
  const ready = info && info.pendingCount > 0
  const sourceModel = model.provider === 'codex' ? 'Codex' : model.model
  return (
    <>
      <div className="memory-panel">
        <div className="mem-head">
          <button className="mem-label" onClick={() => collapse(!collapsed)} aria-expanded={!collapsed}>
            <BookOpen />
            项目记忆
            <ChevronDown className={collapsed ? 'fold' : ''} />
          </button>
          <span className="push" />
          {current && (
            <button className="icon" title="记忆历史" onClick={() => open('history')}>
              <History />
            </button>
          )}
          <button className="icon" title="编辑项目记忆" onClick={() => open('edit')}>
            <Pencil />
          </button>
          <button className="mem-update" onClick={() => open('prepare')}>
            <Sparkles />
            更新记忆
          </button>
        </div>
        {!collapsed && (
          <>
            {current ? (
              <Lines fields={previous} notes={notes} />
            ) : (
              <p className="mem-placeholder">只留目标、进展和下一步。可手写，也可以用项目笔记生成。</p>
            )}
            {(current || ready) && (
              <div className="mem-foot">
                {current && (
                  <small>
                    更新于 {shortDate(current.createdAt)} {atTime(current.createdAt)}
                  </small>
                )}
                {ready && <small>{info.pendingCount} 条笔记变化待核对</small>}
              </div>
            )}
          </>
        )}
      </div>
      {page && (
        <Modal close={close} title={title} wide>
          <div className="mem-dialog">
            <div className="mem-context">
              <BookOpen />
              {project.name}
            </div>
            {page === 'prepare' && (
              <>
                {infoError ? (
                  <p className="error">{infoError}</p>
                ) : !info ? (
                  <p className="muted">读取项目笔记…</p>
                ) : !ready ? (
                  <p className="muted">
                    {current
                      ? '没有新的文字变动，无需调用模型。'
                      : '这个项目还没有文字笔记。可以先手写记忆，或在项目下记一笔。'}
                  </p>
                ) : (
                  <>
                    <p className="muted">
                      本次将项目名、{current ? '现有记忆、' : ''}
                      {info.noteIds.length} 条新增或修改的笔记正文与时间、编号
                      {info.removedCount ? '和 ' + info.removedCount + ' 条移除记录的编号' : ''}交给{' '}
                      {sourceModel}。不附加图片。
                    </p>
                    <Sources ids={info.noteIds} notes={notes} title="查看本次笔记" />
                    {info.pendingCount > info.noteIds.length + info.removedCount && (
                      <p className="muted">
                        本次按时间先后处理一批，剩余{' '}
                        {info.pendingCount - info.noteIds.length - info.removedCount} 条可下次继续。
                      </p>
                    )}
                    <p className="mem-hint">
                      {busy
                        ? '关闭后会丢弃建议，已发出的模型请求仍会继续。'
                        : '每项最多 60 字。生成后可以修改，确认才保存。'}
                    </p>
                  </>
                )}
              </>
            )}
            {(page === 'edit' || page === 'review') && (
              <>
                {page === 'review' && !changed.length ? (
                  <p className="muted">没有建议变更，确认后会将这批笔记标记为已核对。</p>
                ) : (
                  <p className="muted">
                    {page === 'review'
                      ? '只列出有变化的项，可直接改写，也可沿用原文。'
                      : '每项最多 60 字，留空即可隐藏。手动编辑不会调用模型。'}
                  </p>
                )}
                {(page === 'review' ? changed : keys).map((k) => {
                  const value = draft[k]
                  const length = [...value.text].length
                  const isOld = same(value, previous[k])
                  return (
                    <div className="mem-field" key={k}>
                      <div className="mem-head">
                        <label htmlFor={'mem-' + k}>{names[k]}</label>
                        <span className="push" />
                        {suggestion && (
                          <button
                            className="link"
                            onClick={() =>
                              setDraft({ ...draft, [k]: isOld ? suggestion.fields[k] : previous[k] })
                            }
                          >
                            {isOld ? '采用建议' : previous[k].text ? '沿用原文' : '跳过此项'}
                          </button>
                        )}
                        <small className={length > 60 ? 'danger' : ''}>{length} / 60</small>
                      </div>
                      {suggestion && previous[k].text && (
                        <p className="mem-before">原文　{previous[k].text}</p>
                      )}
                      <textarea
                        id={'mem-' + k}
                        rows={2}
                        value={value.text}
                        placeholder={suggestion ? '留空将隐藏此项' : '一句话写下' + names[k]}
                        onChange={(e) => edit(k, e.target.value)}
                      />
                      {!!(suggestion?.fields[k] ?? previous[k]).noteIds.length &&
                        !value.noteIds.length &&
                        !!value.text.trim() && <small>手动改写后，此项会解除原来的来源引用。</small>}
                      <Sources ids={value.noteIds} notes={notes} />
                    </div>
                  )
                })}
                {page === 'review' && changed.length > 0 && (
                  <p className="mem-hint">确认后这批笔记会标记为已核对，跳过的建议不会写入。</p>
                )}
              </>
            )}
            {page === 'history' && (
              <>
                <p className="muted">保留最近 10 版。恢复会新增一个版本，下次更新会重新核对全部项目笔记。</p>
                {history.map((m) => (
                  <section key={m.id} className="mem-version">
                    <div className="mem-head">
                      <strong>
                        {dateOf(m.createdAt)}　{atTime(m.createdAt)}
                      </strong>
                      <small>{origin[m.mode]}</small>
                      <span className="push" />
                      {m.id === current?.id ? (
                        <span className="mem-now">当前</span>
                      ) : (
                        <button className="link" onClick={() => setRestore(restore === m.id ? 0 : m.id)}>
                          <RotateCcw />
                          {restore === m.id ? '取消恢复' : '恢复此版'}
                        </button>
                      )}
                    </div>
                    <Lines fields={m.fields} notes={notes} />
                    {restore === m.id && (
                      <footer>
                        <button className="primary" disabled={busy} onClick={commit}>
                          确认恢复
                        </button>
                      </footer>
                    )}
                  </section>
                ))}
              </>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            {page !== 'history' && (
              <footer>
                {page === 'prepare' && (
                  <button className="link" disabled={busy} onClick={() => open('edit')}>
                    手动编辑
                  </button>
                )}
                <span className="push" />
                <button className="plain" disabled={busy && page !== 'prepare'} onClick={close}>
                  {busy && page === 'prepare' ? '关闭' : '取消'}
                </button>
                {page === 'prepare' ? (
                  <button disabled={busy || !ready} className="primary" onClick={generate}>
                    {busy ? <LoaderCircle className="spin" /> : <Sparkles />}
                    {busy ? '正在生成…' : '生成建议'}
                  </button>
                ) : (
                  <button
                    className="primary"
                    disabled={busy || invalid || (page === 'edit' && untouched)}
                    onClick={commit}
                  >
                    <Check />
                    {page === 'review' ? '确认更新' : '保存记忆'}
                  </button>
                )}
              </footer>
            )}
          </div>
        </Modal>
      )}
    </>
  )
}
