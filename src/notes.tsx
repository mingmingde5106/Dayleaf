import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  Ellipsis,
  Folder,
  FolderInput,
  Hash,
  ImagePlus,
  ListChecks,
  Pencil,
  Plus,
  RotateCcw,
  SquareCheck,
  Star,
  Trash2,
  X,
} from 'lucide-react'
import { atTime, dateOf, tagPattern, err, type Change, type Draft, type Note, type Project } from './data'
import { Picture, Popover, ProjectList, ProjectName } from './ui'

async function imageFile(file: File): Promise<string> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
    throw Error('请选择 PNG、JPEG 或 WebP 图片。')
  if (file.size > 5 * 1024 * 1024) throw Error('每张图片请控制在 5 MB 以内。')
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(Error('图片读取失败。'))
    reader.readAsDataURL(file)
  })
}

interface EditorProps {
  draft: Draft
  update: (draft: Draft) => void
  save: () => Promise<void>
  cancel?: () => void
  projects: Project[]
  tags: string[]
  newProject?: () => void
  draftStatus?: string
}

export function Editor({
  draft,
  update,
  save,
  cancel,
  projects,
  tags,
  newProject,
  draftStatus,
}: EditorProps) {
  const input = useRef<HTMLTextAreaElement>(null)
  const files = useRef<HTMLInputElement>(null)
  const [menu, setMenu] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(false)
  const { text, projectId, images } = draft
  const project = projects.find((p) => p.id === projectId)
  const latest = useRef(draft)
  latest.current = draft
  const enabled = !!(text.trim() || images.length) && !busy && !loading

  useLayoutEffect(() => {
    const el = input.current!
    el.style.height = 'auto'
    el.style.height = el.scrollHeight + 'px'
  }, [text])
  function insert(value: string, line = false) {
    const el = input.current!
    const before = text.slice(0, el.selectionStart)
    const prefix = before && !before.endsWith('\n') ? (line ? '\n' : !before.endsWith(' ') ? ' ' : '') : ''
    const next = before + prefix + value
    update({ ...draft, text: next + text.slice(el.selectionEnd) })
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(next.length, next.length)
    })
  }
  async function attach(list: File[]) {
    if (!list.length || loading) return
    setError('')
    if (images.length + list.length > 9) {
      setError('每条笔记最多添加 9 张图片。')
      return
    }
    setLoading(true)
    try {
      const additions = await Promise.all(list.map(imageFile))
      update({ ...latest.current, images: [...latest.current.images, ...additions] })
    } catch (e) {
      setError(err(e))
    } finally {
      setLoading(false)
    }
  }
  async function submit() {
    if (!enabled) return
    setError('')
    setBusy(true)
    setMenu('')
    try {
      await save()
    } catch (e) {
      setError(err(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div
      className={'editor' + (cancel ? ' editing' : '')}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        void attach([...e.dataTransfer.files])
      }}
    >
      <textarea
        ref={input}
        rows={1}
        data-focus=""
        id={cancel ? 'edit-text' : 'compose'}
        aria-label={cancel ? '编辑内容' : '新笔记'}
        placeholder="此刻有什么想法？"
        value={text}
        disabled={busy}
        onChange={(e) => update({ ...draft, text: e.target.value })}
        onPaste={(e) => {
          if (e.clipboardData.files.length) {
            e.preventDefault()
            void attach([...e.clipboardData.files])
          }
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || e.shiftKey)) {
            e.preventDefault()
            void submit()
          } else if (
            e.key === 'Enter' &&
            /^- \[[ xX]\] .+/.test(text.slice(0, e.currentTarget.selectionStart).split('\n').at(-1) ?? '')
          ) {
            e.preventDefault()
            insert('- [ ] ', true)
          }
        }}
      />
      {!!images.length && (
        <div className="previews">
          {images.map((src, i) => (
            <div key={i}>
              <Picture key={src.slice(0, 40)} src={src} alt={'附件 ' + (i + 1)} />
              <button
                title="移除图片"
                onClick={() => update({ ...draft, images: images.filter((_, j) => j !== i) })}
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
      {error && <p className="error">{error}</p>}
      <div className="tools">
        <div className="anchor">
          <button
            className="icon"
            title="添加标签"
            onClick={() => (tags.length ? setMenu(menu === 'tag' ? '' : 'tag') : insert('#'))}
          >
            <Hash />
          </button>
          {menu === 'tag' && (
            <Popover close={() => setMenu('')} align="left">
              <button onClick={() => insert('#')}>
                <Plus />
                输入新标签
              </button>
              {tags.map((t) => (
                <button key={t} onClick={() => insert('#' + t + ' ')}>
                  <Hash />
                  {t}
                </button>
              ))}
            </Popover>
          )}
        </div>
        <input
          hidden
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp"
          ref={files}
          onChange={(e) => {
            void attach([...(e.target.files ?? [])])
            e.target.value = ''
          }}
        />
        <button className="icon" title="添加图片" onClick={() => files.current?.click()}>
          <ImagePlus />
        </button>
        <button className="icon" title="添加待办" onClick={() => insert('- [ ] ', true)}>
          <SquareCheck />
        </button>
        <span className="divider" />
        <div className="anchor">
          <button className="project-pick" onClick={() => setMenu(menu === 'project' ? '' : 'project')}>
            {project ? (
              <ProjectName project={project} />
            ) : (
              <>
                <Folder size={17} />
                选择项目
              </>
            )}
            <ChevronDown size={14} />
          </button>
          {menu === 'project' && (
            <Popover close={() => setMenu('')} align="left">
              <ProjectList
                projects={projects}
                id={projectId}
                select={(id) => {
                  update({ ...draft, projectId: id })
                  input.current?.focus()
                }}
              />
              {newProject && (
                <button className="separate" onClick={newProject}>
                  <Plus />
                  新建项目
                </button>
              )}
            </Popover>
          )}
        </div>
        <span className="push" />
        {cancel ? (
          <button className="plain" onClick={cancel}>
            取消
          </button>
        ) : (
          <small className="draft-hint">{draftStatus || <span>Ctrl + Enter</span>}</small>
        )}
        <button className="primary save" title="Ctrl + Enter" disabled={!enabled} onClick={submit}>
          {cancel ? '保存' : '记录'}
          {cancel ? <Check /> : <ArrowUp strokeWidth={2.4} />}
        </button>
      </div>
    </div>
  )
}

function inline(text: string, tag: (t: string) => void) {
  const result: ReactNode[] = []
  let last = 0
  for (const match of text.matchAll(tagPattern)) {
    const start = match.index + match[0].length - match[1].length
    result.push(
      text.slice(last, start),
      <button key={start} className="tag-link" onClick={() => tag(match[1].slice(1))}>
        {match[1]}
      </button>,
    )
    last = start + match[1].length
  }
  result.push(text.slice(last))
  return result
}

export function Body({
  note,
  tag,
  change,
  zoom,
}: {
  note: Note
  tag: (tag: string) => void
  change?: Change
  zoom: (img: string) => void
}) {
  const rows = note.text.split('\n')
  const [expanded, setExpanded] = useState(false)
  const long = rows.length > 12 || note.text.length > 580
  return (
    <>
      {!!note.text && (
        <div className={'body' + (long && !expanded ? ' folded' : '')}>
          {rows.map((row, i) => {
            const todo = row.match(/^- \[([ xX])\] (.*)$/)
            if (!todo) return <div key={i}>{row ? inline(row, tag) : <br />}</div>
            const checked = todo[1] !== ' '
            return (
              <div className={'todo' + (checked ? ' done' : '')} key={i}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!change}
                  aria-label={todo[2] || '待办'}
                  onChange={() => {
                    const next = [...rows]
                    next[i] = (checked ? '- [ ] ' : '- [x] ') + todo[2]
                    void change?.('note.edit', { ...note, text: next.join('\n') })
                  }}
                />
                <span>{inline(todo[2], tag)}</span>
              </div>
            )
          })}
        </div>
      )}
      {long && (
        <button className="link expand" onClick={() => setExpanded(!expanded)}>
          {expanded ? '收起' : '展开全文'}
        </button>
      )}
      {note.images.length > 0 && (
        <div className="gallery">
          {note.images.map((src) => (
            <button key={src} onClick={() => zoom(src)}>
              <Picture src={src} alt="笔记图片" />
            </button>
          ))}
        </div>
      )}
    </>
  )
}

interface CardProps {
  note: Note
  sample: boolean
  projects: Project[]
  change: Change
  notify: (m: string) => void
  tag: (tag: string) => void
  goProject: (p: Project) => void
  zoom: (img: string) => void
  edit: () => void
  purge: () => void
}
export function Card({
  note,
  sample,
  projects,
  change,
  notify,
  tag,
  goProject,
  zoom,
  edit,
  purge,
}: CardProps) {
  const [menu, setMenu] = useState('')
  const project = projects.find((p) => p.id === note.projectId)
  const id = note.id
  const trash = note.deletedAt !== null
  return (
    <article className="card" id={'note-' + id}>
      <header>
        <time title={dateOf(note.createdAt) + ' ' + atTime(note.createdAt)}>{atTime(note.createdAt)}</time>
        {project && (
          <button className={'badge ' + project.color} disabled={trash} onClick={() => goProject(project)}>
            <ProjectName project={project} />
          </button>
        )}
        {sample && <small className="sample">示例</small>}
        <span className="push" />
        {trash ? (
          <>
            <button
              className="icon"
              title="恢复笔记"
              onClick={() => change('note.restore', { id }, '已恢复笔记')}
            >
              <RotateCcw />
            </button>
            <button className="icon danger" title="永久删除" onClick={purge}>
              <Trash2 />
            </button>
          </>
        ) : (
          <>
            <button
              title={note.starred ? '取消星标' : '加星标'}
              className={'icon star' + (note.starred ? ' on' : '')}
              onClick={() => change('note.star', { id, starred: !note.starred })}
            >
              <Star />
            </button>
            <div className="anchor">
              <button className="icon" title="更多操作" onClick={() => setMenu(menu ? '' : 'more')}>
                <Ellipsis />
              </button>
              {menu === 'more' && (
                <Popover close={() => setMenu('')}>
                  <button onClick={edit}>
                    <Pencil />
                    编辑笔记
                  </button>
                  <button
                    onClick={() => {
                      setTimeout(() => setMenu('move'), 0)
                    }}
                  >
                    <FolderInput />
                    移至项目
                  </button>
                  <button
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(note.text)
                        notify('正文已复制')
                      } catch {
                        notify('无法复制，请选中正文复制')
                      }
                    }}
                  >
                    <Copy />
                    复制正文
                  </button>
                  <button
                    className="danger separate"
                    onClick={() => change('note.trash', { id }, '已移入回收站')}
                  >
                    <Trash2 />
                    移入回收站
                  </button>
                </Popover>
              )}
              {menu === 'move' && (
                <Popover close={() => setMenu('')}>
                  <ProjectList
                    projects={projects}
                    id={note.projectId}
                    select={(projectId) => change('note.edit', { ...note, projectId }, '已更新项目')}
                  />
                </Popover>
              )}
            </div>
          </>
        )}
      </header>
      <Body note={note} tag={tag} change={trash ? undefined : change} zoom={zoom} />
    </article>
  )
}
export const formats = [
  ['', '全部类型'],
  ['image', '包含图片'],
  ['todo', '包含待办'],
] as const
export const formatIcons = [Check, ImagePlus, ListChecks]
