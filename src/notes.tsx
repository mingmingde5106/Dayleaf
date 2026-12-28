import { Fragment, useLayoutEffect, useRef, useState } from 'react'
import {
  Check,
  Copy,
  Ellipsis,
  FolderInput,
  ImagePlus,
  ListChecks,
  Pencil,
  RotateCcw,
  Star,
  Trash2,
} from 'lucide-react'
import { atTime, dateOf, noteSections, type Change, type Note, type Project } from './data'
import { Picture, Popover, ProjectList, ProjectName } from './ui'
import { Editor, type EditorProps } from './editor'
import { TextRows } from './format'
import { imageResize } from './imageResize'

function Photo({
  src,
  width,
  zoom,
  resize,
}: {
  src: string
  width: number
  zoom: (src: string) => void
  resize?: (src: string, width: number) => Promise<boolean>
}) {
  const element = useRef<HTMLDivElement>(null)
  const controls = useRef<ReturnType<typeof imageResize> | null>(null)
  const latest = useRef(resize)
  latest.current = resize
  const writable = !!resize
  useLayoutEffect(() => {
    if (!writable) return
    const photo = element.current!
    const sizing = imageResize(photo, width, {
      column: photo.parentElement!,
      change: (next) => latest.current?.(src, next),
    })
    controls.current = sizing
    return () => {
      controls.current = null
      sizing.destroy()
    }
  }, [src, writable])
  useLayoutEffect(() => controls.current?.update(width), [width])
  return (
    <div
      ref={element}
      className={'photo' + (width ? ' sized-image' : '')}
      style={width ? { width: width + '%' } : undefined}
    >
      <button className="photo-zoom" onClick={() => zoom(src)} title="查看大图">
        <Picture src={src} alt="笔记图片" />
      </button>
    </div>
  )
}

export function Body({
  note,
  tag,
  change,
  zoom,
  edit,
  initiallyExpanded,
}: {
  initiallyExpanded?: boolean
  note: Note
  tag: (tag: string) => void
  change?: Change
  edit?: (point: EditorProps['point']) => void
  zoom: (img: string) => void
}) {
  const [expanded, setExpanded] = useState(initiallyExpanded ?? false)
  const long = note.text.split('\n').length > 12 || note.text.length > 580
  const resize =
    change &&
    (async (src: string, width: number) => {
      const imageWidths = note.images.map((image, i) =>
        image === src ? width : (note.imageWidths?.[i] ?? 0),
      )
      return !!(await change('note.edit', { ...note, imageWidths }, '已保存图片大小'))
    })
  const toggle =
    change &&
    ((i: number) => {
      const rows = note.text.split('\n')
      rows[i] = rows[i].replace(/^- \[([ xX])\]/, (_, mark) => (mark === ' ' ? '- [x]' : '- [ ]'))
      void change('note.edit', { ...note, text: rows.join('\n') })
    })
  return (
    <>
      <div
        className={'body' + (long && !expanded ? ' folded' : '')}
        onDoubleClick={
          edit &&
          ((event) => {
            const target = event.target as HTMLElement
            if (target.closest('button, a, input')) return
            const line = target.closest<HTMLElement>('[data-line]')
            if (line) edit({ left: event.clientX, top: event.clientY, line: Number(line.dataset.line) })
          })
        }
      >
        {noteSections(note).map(({ start, rows, images }, i) => (
          <Fragment key={i}>
            <TextRows rows={rows} start={start} tag={tag} toggle={toggle} />
            {!!images.length && (
              <div className="gallery">
                {images.map(({ src, width }) => (
                  <Photo key={src} src={src} width={width} zoom={zoom} resize={resize} />
                ))}
              </div>
            )}
          </Fragment>
        ))}
      </div>
      {long && (
        <button className="link expand" onClick={() => setExpanded(!expanded)}>
          {expanded ? '收起' : '展开全文'}
        </button>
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
  edit: (point?: EditorProps['point']) => void
  editor?: EditorProps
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
  editor,
}: CardProps) {
  const [menu, setMenu] = useState('')
  const [wasEditing, setWasEditing] = useState(false)
  function beginEdit(point?: EditorProps['point']) {
    setWasEditing(true)
    edit(point)
  }
  const project = projects.find((p) => p.id === note.projectId)
  const id = note.id
  const trash = note.deletedAt !== null
  return (
    <article className={editor ? 'card editing' : 'card'} id={'note-' + id}>
      <header>
        <time title={dateOf(note.createdAt) + ' ' + atTime(note.createdAt)}>{atTime(note.createdAt)}</time>
        {project && (
          <button className={'badge ' + project.color} disabled={trash} onClick={() => goProject(project)}>
            <ProjectName project={project} />
          </button>
        )}
        {sample && <small className="sample">示例</small>}
        <span className="push" />
        {editor ? (
          <small className="edit-status">
            <Pencil />
            正在编辑
          </small>
        ) : trash ? (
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
            <button className="icon edit-note" title="编辑笔记" onClick={() => beginEdit()}>
              <Pencil />
            </button>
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
                  <button onClick={() => beginEdit()}>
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
      {editor ? (
        <Editor {...editor} />
      ) : (
        <Body
          note={note}
          tag={tag}
          change={trash ? undefined : change}
          zoom={zoom}
          edit={trash ? undefined : beginEdit}
          initiallyExpanded={wasEditing}
        />
      )}
    </article>
  )
}
export const formats = [
  ['', '全部类型'],
  ['image', '包含图片'],
  ['todo', '包含待办'],
] as const
export const formatIcons = [Check, ImagePlus, ListChecks]
