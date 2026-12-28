import { useEffect, useState, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'
import { tagPattern, type Draft } from './data'
import './format.css'

type CodeRange = { start: number; end: number; language: string }
type Token = {
  kind: 'code' | 'link' | 'tag'
  from: number
  to: number
  text: string
  href?: string
}

// Both fences count towards the range. A picture starts a new run of text.
export function codeRanges(rows: string[], imageLines: number[] = []) {
  const ranges: CodeRange[] = []
  let opening: { start: number; language: string } | undefined
  for (let i = 0; i < rows.length; i++) {
    if (imageLines.includes(i)) opening = undefined
    const fence = rows[i].trimEnd().match(/^ {0,3}```[ \t]*([^\s`]*)$/)
    if (!fence) continue
    if (!opening) opening = { start: i, language: fence[1] }
    else if (!fence[1]) {
      ranges.push({ ...opening, end: i })
      opening = undefined
    }
  }
  return ranges
}

// Match left-to-right so tags and URLs inside code or a link label stay literal.
const tokenPattern = new RegExp(
  [
    /`([^`]+)`/.source,
    /\[([^\[\]]+)\]\((https?:\/\/(?:[^()\s<>\x00-\x1f]|\([^()\s]*\))+)\)/.source,
    /(?<![a-z\d+.-])https?:\/\/(?:[^()\[\]{}\s<>"'`，。；：？！、（）【】《》“”‘’]|\([^()\s]*\)|\[[a-f\d:.]+\])+/
      .source,
    tagPattern.source,
  ].join('|'),
  'giu',
)

export function inlineTokens(row: string) {
  const tokens: Token[] = []
  for (const match of row.matchAll(tokenPattern)) {
    const [raw, code, label, target, tag] = match
    const from = match.index
    const to = from + raw.length
    if (tag) tokens.push({ kind: 'tag', from: to - tag.length, to, text: tag })
    else if (code) tokens.push({ kind: 'code', from, to, text: code })
    else {
      const href = target || raw.replace(/(?<![.,;:!?])[.,;:!?]+$/, '')
      try {
        const url = new URL(href)
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue
      } catch {
        continue
      }
      tokens.push({ kind: 'link', from, to: target ? to : from + href.length, text: label || href, href })
    }
  }
  return tokens
}

function prose(note: Draft) {
  const rows = note.text.split('\n')
  for (const { start, end } of codeRanges(rows, note.imageLines)) rows.fill('', start, end + 1)
  return rows
}

const todoPattern = /^- \[([ xX])\] (.*)$/
export function hasTodo(note: Draft) {
  return note.text.includes('- [') && prose(note).some((row) => todoPattern.test(row))
}

export function noteTags(note: Draft) {
  const tags = new Set<string>()
  if (!/[#＃]/.test(note.text)) return []
  for (const row of prose(note)) {
    if (!/[#＃]/.test(row)) continue
    for (const token of inlineTokens(row)) {
      if (token.kind === 'tag') tags.add(token.text.slice(1))
    }
  }
  return [...tags]
}

function inline(row: string, tag: (name: string) => void) {
  const result: ReactNode[] = []
  let cursor = 0
  for (const { kind, from, to, text, href } of inlineTokens(row)) {
    result.push(row.slice(cursor, from))
    if (kind === 'code') {
      result.push(
        <code key={from} className="note-inline-code">
          {text}
        </code>,
      )
    } else if (kind === 'link') {
      result.push(
        <a
          key={from}
          className="note-link"
          href={href}
          title={href}
          target="_blank"
          rel="noopener noreferrer"
        >
          {text}
        </a>,
      )
    } else {
      result.push(
        <button key={from} className="tag-link" onClick={() => tag(text.slice(1))}>
          {text}
        </button>,
      )
    }
    cursor = to
  }
  result.push(row.slice(cursor))
  return result
}

function CodeBlock({ text, language, line }: { text: string; language: string; line: number }) {
  const [status, setStatus] = useState('')
  useEffect(() => {
    if (!status) return
    const timer = setTimeout(() => setStatus(''), 2200)
    return () => clearTimeout(timer)
  }, [status])
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setStatus('已复制')
    } catch {
      setStatus('请手动复制')
    }
  }
  return (
    <div className="note-code" data-line={line}>
      <div className="code-head">
        <span>{language || '代码'}</span>
        <button title="复制代码" aria-live="polite" onClick={copy}>
          {status === '已复制' ? <Check /> : <Copy />}
          {status || '复制代码'}
        </button>
      </div>
      <pre>
        <code>{text}</code>
      </pre>
    </div>
  )
}

export function TextRows({
  rows,
  start,
  tag,
  toggle,
}: {
  rows: string[]
  start: number
  tag: (name: string) => void
  toggle?: (index: number) => void
}) {
  const result: ReactNode[] = []
  const fences = new Map(codeRanges(rows).map((fence) => [fence.start, fence]))
  for (let i = 0; i < rows.length; i++) {
    const index = start + i
    const fence = fences.get(i)
    if (fence) {
      const text = rows.slice(i + 1, fence.end).join('\n')
      result.push(<CodeBlock key={index} line={index} language={fence.language} text={text} />)
      i = fence.end
      continue
    }
    const row = rows[i]
    const todo = row.match(todoPattern)
    if (todo) {
      const checked = todo[1] !== ' '
      result.push(
        <div key={index} data-line={index} className={'todo' + (checked ? ' done' : '')}>
          <input
            type="checkbox"
            checked={checked}
            disabled={!toggle}
            aria-label={todo[2] || '待办'}
            onChange={() => toggle?.(index)}
          />
          <span>{inline(todo[2], tag)}</span>
        </div>,
      )
    } else
      result.push(
        <div key={index} data-line={index}>
          {row ? inline(row, tag) : <br />}
        </div>,
      )
  }
  return <>{result}</>
}
