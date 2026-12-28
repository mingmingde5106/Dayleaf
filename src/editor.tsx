import { useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  Check,
  ChevronDown,
  CodeXml,
  Link2,
  Folder,
  Hash,
  ImagePlus,
  Plus,
  SquareCheck,
} from 'lucide-react'
import { err, type Draft, type Project } from './data'
import { Selection } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { createEditor, editorState, insertCode, insertImages, insertText, selectedText } from './document'
import { Popover, ProjectList, ProjectName, saveShortcut } from './ui'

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

export interface EditorProps {
  point?: { left: number; top: number; line: number }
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
  point,
}: EditorProps) {
  const host = useRef<HTMLDivElement>(null)
  const input = useRef<EditorView | null>(null)
  const [link, setLink] = useState<{ label: string; url: string } | null>(null)
  const files = useRef<HTMLInputElement>(null)
  const focusAfterUpload = useRef(false)
  const [menu, setMenu] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(false)
  const { text, projectId, images } = draft
  const project = projects.find((p) => p.id === projectId)
  const enabled = !!(text.trim() || images.length) && !busy && !loading && !link
  const latest = useRef({ draft, update, submit, attach })
  latest.current = { draft, update, submit, attach }

  useLayoutEffect(() => {
    const view = createEditor(host.current!, draft, !!cancel, {
      update: (content) => latest.current.update({ ...latest.current.draft, ...content }),
      submit: () => void latest.current.submit(),
      attach: (list, pos) => void latest.current.attach(list, pos),
    })
    input.current = view
    if (cancel) {
      if (point) {
        const { doc, tr } = view.state
        const hit = view.posAtCoords(point)?.pos
        let line = 0
        doc.forEach((node, pos) => {
          if (node.isTextblock && line++ === point.line) {
            const target = hit && pos < hit && hit < pos + node.nodeSize ? hit : pos + 1
            tr.setSelection(Selection.near(doc.resolve(target)))
          }
        })
        view.dispatch(tr)
      }
      view.focus()
    }
    return () => {
      view.destroy()
      input.current = null
    }
  }, [])
  useLayoutEffect(() => {
    const view = input.current!
    view.setProps({ editable: () => !busy && !loading })
    if (focusAfterUpload.current && !loading) {
      focusAfterUpload.current = false
      view.focus()
    }
    // The composer can be reset by a successful save. Clear undo history along with its text.
    if (!text && !images.length && (view.state.doc.textContent || view.state.doc.childCount > 1))
      view.updateState(editorState(draft))
  }, [busy, loading, text, images])

  function insert(value: string, line = false) {
    insertText(input.current!, value, line ? 'todo' : 'tag')
  }
  async function attach(list: File[], pos?: number) {
    if (!list.length || loading || busy) return
    setError('')
    if (images.length + list.length > 9) {
      setError('每条笔记最多添加 9 张图片。')
      return
    }
    const position = pos ?? input.current!.state.selection.to
    setLoading(true)
    try {
      const additions = await Promise.all(list.map(imageFile))
      if (input.current) {
        insertImages(input.current, additions, position)
        focusAfterUpload.current = true
      }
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
      className="editor"
      aria-busy={busy || loading}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        if (e.defaultPrevented) return
        e.preventDefault()
        void attach([...e.dataTransfer.files])
      }}
    >
      <div className="writing" ref={host} />
      <div className="editor-footer">
        {link && (
          <form
            className="link-form"
            onSubmit={(e) => {
              e.preventDefault()
              try {
                const url = new URL(link.url.trim())
                if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw Error()
                const label = link.label.trim().replaceAll('[', '［').replaceAll(']', '］')
                const href = url.href.replaceAll('(', '%28').replaceAll(')', '%29')
                insertText(input.current!, label ? '[' + label + '](' + href + ')' : href, 'link')
                setLink(null)
                setError('')
              } catch {
                setError('请填写以 https:// 或 http:// 开头的网址。')
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                setLink(null)
                setError('')
                input.current?.focus()
              }
            }}
          >
            <input
              aria-label="链接文字"
              placeholder="显示文字（可选）"
              value={link.label}
              onChange={(e) => setLink({ ...link, label: e.target.value })}
            />
            <input
              autoFocus
              aria-label="链接地址"
              placeholder="https://"
              value={link.url}
              onChange={(e) => setLink({ ...link, url: e.target.value })}
            />
            <button
              type="button"
              className="plain"
              onClick={() => {
                setLink(null)
                setError('')
                input.current?.focus()
              }}
            >
              收起
            </button>
            <button className="primary">插入链接</button>
          </form>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="tools" inert={busy || loading}>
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
          <button
            className="icon"
            title="插入代码块"
            onClick={() => {
              if (!insertCode(input.current!)) setError('请选择一段不含图片的文字。')
            }}
          >
            <CodeXml />
          </button>
          <button
            className="icon"
            title="插入链接"
            aria-expanded={!!link}
            onClick={() => {
              const selected = selectedText(input.current!).replaceAll('\n', ' ')
              const address = /^https?:\/\//i.test(selected)
              setLink(link ? null : { label: address ? '' : selected, url: address ? selected : '' })
              setError('')
            }}
          >
            <Link2 />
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
            <button className="plain" disabled={busy} onClick={cancel}>
              取消
            </button>
          ) : (
            <small className="draft-hint">
              {loading ? '正在插入图片…' : draftStatus || <span>{saveShortcut}</span>}
            </small>
          )}
          <button className="primary save" title={saveShortcut} disabled={!enabled} onClick={submit}>
            {cancel ? '保存' : '记录'}
            {cancel ? <Check /> : <ArrowUp strokeWidth={2.4} />}
          </button>
        </div>
      </div>
    </div>
  )
}
