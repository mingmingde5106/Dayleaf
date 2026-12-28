export interface Project {
  id: number
  name: string
  color: string
}
export interface Draft {
  text: string
  projectId: number | null
  images: string[]
  /** Number of text lines before each image, in display order. Older notes have a trailing gallery. */
  imageLines?: number[]
  /** Width as a percentage of the note column, or zero for the original automatic layout. */
  imageWidths?: number[]
}
export function noteSections({ text, images, imageLines, imageWidths }: Draft) {
  const rows = text ? text.split('\n') : []
  const sections: { start: number; rows: string[]; images: { src: string; width: number }[] }[] = []
  let start = 0
  for (const [i, src] of images.entries()) {
    const line = imageLines?.[i] ?? rows.length
    const end = Number.isInteger(line) ? Math.min(rows.length, Math.max(start, line)) : rows.length
    if (start !== end || !sections.length) sections.push({ start, rows: rows.slice(start, end), images: [] })
    sections[sections.length - 1].images.push({ src, width: imageWidths?.[i] ?? 0 })
    start = end
  }
  if (start < rows.length) sections.push({ start, rows: rows.slice(start), images: [] })
  return sections
}
export interface Note extends Draft {
  id: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
  starred: boolean
}
export interface Group {
  project: string
  summary: string
  noteIds: number[]
}
export interface Report extends Omit<Group, 'project'> {
  id: number
  createdAt: string
  projectId: number | null
}
export type MemoryKey = 'goal' | 'progress' | 'next'
export type MemoryFields = Record<MemoryKey, { text: string; noteIds: number[] }>
export interface Memory {
  id: number
  projectId: number
  fields: MemoryFields
  createdAt: string
  mode: 'manual' | 'ai' | 'restore'
}
export interface Notebook {
  notes: Note[]
  projects: Project[]
  reports: Report[]
  memories: Memory[]
  revision: number
  examples: number[]
  canClear: boolean
}
export interface Settings {
  provider: 'codex' | 'api'
  baseUrl: string
  model: string
  hasKey: boolean
  codexAvailable: boolean
  home: string
  error?: string
}
export type Change = (action: string, data: unknown, message?: string) => Promise<Notebook | null>
export const colors = {
  blue: '蓝色',
  orange: '橙色',
  green: '绿色',
  purple: '紫色',
  pink: '粉色',
  teal: '青色',
}
export const emptyDraft: Draft = { text: '', projectId: null, images: [] }
export const dateOf = (v: Date | string) => {
  const d = new Date(v)
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-')
}
export const atTime = (v: string) =>
  new Date(v).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
export const shortDate = (v: string) =>
  new Date(v).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })
export const weekdays = [...'一二三四五六日']
export function dayLabel(date: string, today: string) {
  const day = new Date(date + 'T12:00:00')
  const y = new Date(today + 'T12:00:00')
  y.setDate(y.getDate() - 1)
  const prefix = date === today ? '今天' : date === dateOf(y) ? '昨天' : ''
  const label = (today.slice(0, 4) === date.slice(0, 4) ? '' : day.getFullYear() + '年') + shortDate(date)
  return [prefix || label, (prefix ? label + '  ' : '') + '星期' + weekdays[(day.getDay() + 6) % 7]]
}
export const tagPattern = /(?:^|[\s，。；、！：,;！!?？(（])([#＃][\p{L}\p{N}_/-]+)/gu
// The key only lives in the current window. A restart or lock requires a new login.
let session = ''
export const setSession = (token: string) => {
  session = token
}
export async function request(path: string, data?: unknown): Promise<Response> {
  if (!path.startsWith('/api/') && !/^\/image\/\d+$/.test(path)) throw Error('无效的本机资源地址。')
  let response: Response
  const sent = session
  try {
    response = await fetch(path, {
      method: data === undefined ? 'GET' : 'POST',
      headers: {
        ...(sent ? { Authorization: 'Bearer ' + sent } : {}),
        ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: JSON.stringify(data),
      redirect: 'error',
      credentials: 'omit',
    })
  } catch {
    throw Error('与本机服务的连接中断，请重新打开拾页。')
  }
  if (sent && session !== sent) throw Error('会话已更新。')
  if (response.status === 401 && sent) {
    setSession('')
    window.dispatchEvent(new Event('shiye-lock'))
  }
  if (!response.ok) throw Error((await response.json()).error || '操作失败，请重试。')
  return response
}
export async function api<T>(action: string, data?: unknown): Promise<T> {
  return (await request('/api/' + action, data)).json()
}
export const err = (e: unknown) => (e instanceof Error ? e.message : '发生未知错误')
