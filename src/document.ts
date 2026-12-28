import { baseKeymap } from 'prosemirror-commands'
import { dropCursor } from 'prosemirror-dropcursor'
import { closeHistory, history, redo, undo } from 'prosemirror-history'
import { keymap } from 'prosemirror-keymap'
import { Fragment, Schema, Slice, type Node as DocNode } from 'prosemirror-model'
import { EditorState, NodeSelection, Selection, TextSelection, type Transaction } from 'prosemirror-state'
import { Decoration, DecorationSet, EditorView, type NodeViewConstructor } from 'prosemirror-view'
import 'prosemirror-view/style/prosemirror.css'
import { noteSections, request, type Draft } from './data'
import { codeRanges, inlineTokens } from './format'
import { imageResize } from './imageResize'

// Plain text stays searchable and exportable. Pictures are separate movable blocks,
// never HTML or magic strings embedded in a user's note.
const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: {
      group: 'block',
      content: 'text*',
      whitespace: 'pre',
      parseDOM: [{ tag: 'p' }, { tag: 'div' }],
      toDOM: () => ['p', 0],
    },
    text: {},
    picture: {
      group: 'block',
      attrs: { src: {}, width: { default: 0 } },
      atom: true,
      draggable: true,
      toDOM: () => ['figure', '图片'],
    },
  },
})
const paragraph = (s = '') => schema.nodes.paragraph.create(null, s ? schema.text(s) : null)
const isPicture = (node?: DocNode | null) => node?.type === schema.nodes.picture
const fence = '```'

function documentOf(draft: Draft) {
  const blocks = noteSections(draft).flatMap(({ rows, images }) => [
    ...rows.map(paragraph),
    ...images.map((image) => schema.nodes.picture.create(image)),
  ])
  if (!blocks.length || isPicture(blocks.at(-1))) blocks.push(paragraph())
  return schema.nodes.doc.create(null, blocks)
}

function readDocument(doc: DocNode) {
  const lines: string[] = []
  const images: string[] = []
  const imageLines: number[] = []
  const imageWidths: number[] = []
  doc.forEach((node, _, index) => {
    if (isPicture(node)) {
      images.push(node.attrs.src)
      imageLines.push(lines.length)
      imageWidths.push(node.attrs.width)
    } else if (index !== doc.childCount - 1 || !hasTrailingSlot(doc)) {
      lines.push(node.textContent)
    }
  })
  return { text: lines.join('\n'), images, imageLines, imageWidths }
}

function blocksOf(doc: DocNode) {
  const blocks: { node: DocNode; pos: number }[] = []
  doc.forEach((node, pos) => blocks.push({ node, pos }))
  return blocks
}

type CodeBlock = { from: number; bodyFrom: number; bodyTo: number; to: number; empty: boolean }

function removeCode(view: EditorView, block: CodeBlock, keepText = false) {
  const { from, bodyFrom, bodyTo, to } = block
  const { tr } = view.state
  if (keepText) tr.delete(bodyTo, to).delete(from, bodyFrom)
  else tr.delete(from, to)
  if (isPicture(tr.doc.lastChild)) tr.insert(tr.doc.content.size, paragraph())
  const at = tr.doc.resolve(from)
  const caret = Selection.findFrom(at, 1, true) ?? Selection.findFrom(at, -1, true)
  if (caret) tr.setSelection(caret)
  view.dispatch(closeHistory(tr).scrollIntoView())
  view.dispatch(closeHistory(view.state.tr))
  view.focus()
}

function codeActions(view: EditorView, getPos: () => number | undefined) {
  const controls = document.createElement('span')
  controls.className = 'code-actions'
  controls.onmousedown = (e) => e.preventDefault()
  function action(label: string, keepText: boolean) {
    const button = document.createElement('button')
    button.type = 'button'
    button.title = label
    button.setAttribute('aria-label', label)
    button.onclick = () => {
      const pos = getPos()
      if (pos === undefined || !view.editable || view.composing) return
      // A widget can survive changes to the block or earlier paragraphs.
      const block = analyze(view.state.doc).ranges.find(({ from }) => from + 1 === pos)
      if (block) removeCode(view, block, keepText)
    }
    controls.append(button)
  }
  action('转为正文', true)
  action('删除代码块', false)
  return controls
}

// Use the same Markdown boundaries for syntax hints and for moving a picture past a code block.
function analyze(doc: DocNode) {
  const blocks = blocksOf(doc)
  const decorations: Decoration[] = []
  const ranges: CodeBlock[] = []
  for (let i = 0; i < blocks.length;) {
    if (isPicture(blocks[i].node)) {
      i++
      continue
    }
    const first = i
    const rows: string[] = []
    while (i < blocks.length && !isPicture(blocks[i].node)) rows.push(blocks[i++].node.textContent)
    const code = new Set<number>()
    for (const { start, end } of codeRanges(rows)) {
      const opening = blocks[first + start]
      const last = blocks[first + end]
      ranges.push({
        from: opening.pos,
        bodyFrom: opening.pos + opening.node.nodeSize,
        bodyTo: last.pos,
        to: last.pos + last.node.nodeSize,
        empty: rows.slice(start + 1, end).every((line) => !line.trim()),
      })
      decorations.push(
        Decoration.widget(opening.pos + 1, codeActions, {
          key: 'code-actions',
          side: -1,
          stopEvent: () => true,
          ignoreSelection: true,
        }),
      )
      for (let j = start; j <= end; j++) {
        code.add(j)
        const { pos, node } = blocks[first + j]
        decorations.push(
          Decoration.node(pos, pos + node.nodeSize, {
            class: 'code-line' + (j === start ? ' fence code-start' : j === end ? ' fence' : ''),
          }),
        )
      }
    }
    rows.forEach((row, j) => {
      if (code.has(j)) return
      const offset = blocks[first + j].pos + 1
      for (const token of inlineTokens(row)) {
        decorations.push(
          Decoration.inline(offset + token.from, offset + token.to, { class: 'syntax-' + token.kind }),
        )
      }
    })
  }
  return { ranges, decorations: DecorationSet.create(doc, decorations) }
}
function outsideCode(doc: DocNode, pos: number, dir = 1) {
  const block = analyze(doc).ranges.find(({ from, to }) => from < pos && pos < to)
  return block ? (dir < 0 ? block.from : block.to) : pos
}

function hasTrailingSlot(doc: DocNode) {
  return (
    doc.lastChild?.isTextblock && !doc.lastChild.content.size && isPicture(doc.maybeChild(doc.childCount - 2))
  )
}

function removeImage(tr: Transaction, pos: number) {
  const last = hasTrailingSlot(tr.doc) && pos === tr.doc.content.size - 3
  const removeSlot = last && !isPicture(tr.doc.resolve(pos).nodeBefore)
  return tr.delete(pos, pos + (removeSlot ? 3 : 1))
}

function moveImage(view: EditorView, pos: number, target: number) {
  const { doc, tr } = view.state
  const image = doc.nodeAt(pos)
  if (!image || !isPicture(image)) return
  target = outsideCode(doc, target, target < pos ? -1 : 1)
  if (target === pos || target === pos + 1) return
  if (hasTrailingSlot(doc)) target = Math.min(target, doc.content.size - 2)
  if (target === pos + 1) return
  removeImage(tr, pos)
  const next = tr.mapping.map(target)
  tr.insert(next, image)
  if (isPicture(tr.doc.lastChild)) tr.insert(tr.doc.content.size, paragraph())
  tr.setSelection(NodeSelection.create(tr.doc, next))
  view.dispatch(closeHistory(tr).scrollIntoView())
  view.focus()
}

const pictureView: NodeViewConstructor = (node, view, getPos) => {
  const dom = document.createElement('figure')
  dom.className = 'previews'
  const img = document.createElement('img')
  img.draggable = false
  img.alt = '笔记图片'
  img.title = '拖动图片调整位置'
  const controls = document.createElement('div')
  controls.className = 'image-actions'
  dom.append(img, controls)
  const resize = imageResize(dom, node.attrs.width, {
    column: view.dom,
    editable: () => view.editable,
    focus: () => view.focus(),
    history: (forward) => (forward ? redo : undo)(view.state, view.dispatch),
    change(width) {
      const pos = getPos()
      if (pos !== undefined) view.dispatch(closeHistory(view.state.tr.setNodeAttribute(pos, 'width', width)))
    },
  })
  let live = true,
    blob = ''
  const src = node.attrs.src
  if (src.startsWith('data:image/')) img.src = src
  else
    request(src)
      .then((r) => r.blob())
      .then((data) => {
        if (live) img.src = blob = URL.createObjectURL(data)
      })
      .catch(() => {
        img.alt = '图片加载失败'
      })

  function action(label: string, title: string, run: (pos: number) => void) {
    const button = document.createElement('button')
    button.textContent = label
    button.title = title
    button.setAttribute('aria-label', title)
    button.onmousedown = (e) => e.preventDefault()
    button.onclick = () => {
      const pos = getPos()
      if (pos !== undefined && view.editable) run(pos)
    }
    controls.appendChild(button)
  }
  action('上移', '上移图片', (pos) => {
    const before = view.state.doc.resolve(pos).nodeBefore
    if (before) moveImage(view, pos, pos - before.nodeSize)
  })
  action('下移', '下移图片', (pos) => {
    const after = view.state.doc.resolve(pos + 1).nodeAfter
    if (after) moveImage(view, pos, pos + 1 + after.nodeSize)
  })
  action('加一行', '在图片下方插入空行', (pos) => {
    const tr = view.state.tr.insert(pos + 1, paragraph())
    view.dispatch(
      closeHistory(tr)
        .setSelection(TextSelection.create(tr.doc, pos + 2))
        .scrollIntoView(),
    )
    view.focus()
  })
  action('还原', '恢复图片大小', () => resize.reset())
  action('移除', '移除图片', (pos) => {
    view.dispatch(closeHistory(removeImage(view.state.tr, pos)))
    view.focus()
  })
  return {
    dom,
    update(next) {
      if (next.type !== node.type || next.attrs.src !== src) return false
      resize.update(next.attrs.width)
      return true
    },
    stopEvent: (event) =>
      controls.contains(event.target as Node) || resize.root.contains(event.target as Node),
    ignoreMutation: () => true,
    destroy() {
      live = false
      resize.destroy()
      if (blob) URL.revokeObjectURL(blob)
    },
  }
}

// Open a gap at a caret without creating duplicate empty lines on either side.
function openBlock(tr: Transaction, pos: number) {
  const at = tr.doc.resolve(pos)
  if (!at.depth) return pos
  if (!at.parent.content.size) {
    tr.delete(at.before(), at.after())
    return at.before()
  }
  if (!at.parentOffset) return at.before()
  if (at.parentOffset === at.parent.content.size) return at.after()
  tr.split(pos)
  return pos + 1
}

export function insertImages(view: EditorView, sources: string[], drop?: number) {
  const { tr, selection } = view.state
  const nodes = sources.map((src) => schema.nodes.picture.create({ src }))
  const pos = openBlock(tr, outsideCode(tr.doc, drop ?? selection.to))
  tr.insert(pos, nodes)
  const end = pos + nodes.length
  if (end === tr.doc.content.size) tr.insert(end, paragraph())
  tr.setSelection(Selection.near(tr.doc.resolve(end)))
  view.dispatch(closeHistory(tr).scrollIntoView())
  view.focus()
}

export function insertText(view: EditorView, text: string, kind: 'tag' | 'todo' | 'link') {
  const { tr, selection } = view.state
  if (selection instanceof NodeSelection && isPicture(selection.node)) {
    if (!tr.doc.resolve(selection.to).nodeAfter?.isTextblock) tr.insert(selection.to, paragraph())
    tr.setSelection(TextSelection.create(tr.doc, selection.to + 1))
  }
  const { $from } = tr.selection
  const prefix = $from.depth ? $from.parent.textContent.slice(0, $from.parentOffset) : ''
  if (kind === 'todo' && prefix) tr.deleteSelection().split($from.pos)
  else if (kind === 'tag' && prefix && !/\s$/.test(prefix)) text = ' ' + text
  tr.insertText(text)
  view.dispatch(closeHistory(tr).scrollIntoView())
  view.focus()
}

export function selectedText(view: EditorView) {
  const { doc, selection } = view.state
  return doc.textBetween(selection.from, selection.to, '\n')
}

export function insertCode(view: EditorView) {
  const { selection, tr } = view.state
  const rows = selectedText(view).split('\n')
  let includesPicture = false
  tr.doc.nodesBetween(selection.from, selection.to, (node) => {
    if (isPicture(node)) includesPicture = true
  })
  if (includesPicture) return false
  if (!selection.empty) tr.deleteSelection()
  const pos = openBlock(tr, tr.selection.from)
  const code = [fence, ...rows, fence].map(paragraph)
  tr.insert(pos, code)
  if (isPicture(tr.doc.lastChild) || tr.doc.lastChild === code.at(-1))
    tr.insert(tr.doc.content.size, paragraph())
  tr.setSelection(TextSelection.create(tr.doc, pos + code[0].nodeSize + 1))
  view.dispatch(closeHistory(tr).scrollIntoView())
  view.focus()
  return true
}

interface Actions {
  update: (content: ReturnType<typeof readDocument>) => void
  attach: (list: File[], pos?: number) => void
  submit: () => void
}

export function editorState(draft: Draft) {
  return EditorState.create({
    doc: documentOf(draft),
    plugins: [
      history(),
      dropCursor({ color: '#119572', width: 2 }),
      keymap({ 'Mod-z': undo, 'Mod-y': redo, 'Mod-Shift-z': redo }),
      keymap(baseKeymap),
    ],
  })
}

export function createEditor(host: HTMLElement, draft: Draft, editing: boolean, actions: Actions) {
  let cached: DocNode
  let hints: ReturnType<typeof analyze>
  return new EditorView(host, {
    state: editorState(draft),
    attributes: {
      id: editing ? 'edit-text' : 'compose',
      role: 'textbox',
      'aria-label': editing ? '编辑内容' : '新笔记',
      'aria-multiline': 'true',
    },
    scrollMargin: { top: 14, bottom: 80, left: 0, right: 0 },
    nodeViews: { picture: pictureView },
    decorations({ doc }) {
      if (doc !== cached) {
        cached = doc
        hints = analyze(doc)
      }
      return hints.decorations
    },
    dispatchTransaction(this: EditorView, tr) {
      const next = this.state.apply(tr)
      this.updateState(next)
      if (tr.docChanged) actions.update(readDocument(next.doc))
    },
    handleKeyDown(view, e) {
      if (e.key === 'Backspace' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        const { selection } = view.state
        if (!selection.empty) return false
        // Include the start of the closing fence for pasted blocks without a body row.
        const block = hints.ranges.find(
          ({ bodyFrom, bodyTo, empty }) => empty && bodyFrom < selection.from && selection.from <= bodyTo + 1,
        )
        if (!block) return false
        removeCode(view, block)
        return true
      }
      if (e.key !== 'Enter') return false
      if (e.ctrlKey || e.metaKey || e.shiftKey) {
        actions.submit()
        return true
      }
      const {
        selection: { $from, empty },
        tr,
      } = view.state
      if (
        !empty ||
        !$from.depth ||
        !/^\- \[/.test($from.parent.textContent) ||
        outsideCode(tr.doc, $from.pos) !== $from.pos
      )
        return false
      const prefix = $from.parent.textContent.slice(0, $from.parentOffset)
      if (!/^- \[[ xX]\] .+/.test(prefix)) return false
      view.dispatch(tr.split($from.pos).insertText('- [ ] ').scrollIntoView())
      return true
    },
    handleDOMEvents: {
      // Let the IME handle its own Backspace and Enter, including before compositionstart.
      keydown(view, e) {
        return e.isComposing || view.composing || e.keyCode === 229
      },
      paste(view, e) {
        if (!e.clipboardData || !view.editable) return false
        e.preventDefault()
        const files = [...e.clipboardData.files]
        if (files.length) actions.attach(files)
        else {
          const text = e.clipboardData.getData('text/plain')
          if (text) view.pasteText(text, e)
        }
        return true
      },
    },
    clipboardTextParser(text) {
      return new Slice(Fragment.fromArray(text.split(/\r\n?|\n/).map(paragraph)), 1, 1)
    },
    clipboardTextSerializer: (slice) => slice.content.textBetween(0, slice.content.size, '\n'),
    dragCopies: () => false,
    handleDrop(view, event, slice) {
      const drop = view.posAtCoords({ left: event.clientX, top: event.clientY })
      if (!drop) return false
      if (view.dragging && slice.content.childCount === 1 && isPicture(slice.content.firstChild)) {
        const origin = blocksOf(view.state.doc).find((b) => b.node === slice.content.firstChild)
        const at = view.state.doc.resolve(drop.pos)
        const gap = !at.depth
          ? at.pos
          : at.parentOffset * 2 < at.parent.content.size
            ? at.before()
            : at.after()
        if (origin) moveImage(view, origin.pos, gap)
        return true
      }
      const files = [...(event.dataTransfer?.files ?? [])]
      if (!files.length) return false
      actions.attach(files, drop.pos)
      return true
    },
  })
}
