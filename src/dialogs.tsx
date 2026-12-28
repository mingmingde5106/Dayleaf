import { useEffect, useState } from 'react'
import { version } from '../package.json'
import {
  Check,
  ChevronRight,
  Download,
  Eraser,
  Info,
  LoaderCircle,
  KeyRound,
  Settings2,
  Sparkles,
  Trash2,
} from 'lucide-react'
import {
  api,
  request,
  atTime,
  colors,
  err,
  shortDate,
  type Change,
  type Group,
  type Note,
  type Notebook,
  type Project,
  type Settings,
} from './data'
import { Modal, Picture, isMac } from './ui'

interface DialogProps {
  close: () => void
  change: Change
}
type ProjectProps = DialogProps & { project?: Project; finish: (p?: Project) => void }
export function ProjectEditor({ project, close, change, finish }: ProjectProps) {
  const [name, setName] = useState(project?.name || '')
  const [color, setColor] = useState(project?.color ?? 'green')
  const [remove, setRemove] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save() {
    if (busy) return
    setBusy(true)
    const result = await change(remove ? 'project.remove' : project ? 'project.edit' : 'project.add', {
      id: project?.id,
      name: name.trim(),
      color,
    })
    setBusy(false)
    if (result) finish(result.projects.find((p) => p.name === name.trim()))
    else setError('未能保存，请检查项目名称是否重复。')
  }
  return (
    <Modal title={remove ? '删除项目' : project ? '编辑项目' : '新建项目'} close={close}>
      {remove ? (
        <p className="muted">
          确定要删除「{project?.name}」吗？项目记忆和历史版本会一并删除，笔记和整理摘要移到未归类。
        </p>
      ) : (
        <>
          <label className="field">
            项目名称
            <input
              data-focus=""
              placeholder="例如，个人网站"
              maxLength={40}
              value={name}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && name.trim()) void save()
              }}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <div className="field">
            项目颜色
            <div className="swatches">
              {Object.entries(colors).map(([id, label]) => (
                <button
                  className={id}
                  key={id}
                  title={label}
                  onClick={() => setColor(id)}
                  aria-pressed={id === color}
                >
                  {id === color && <Check />}
                </button>
              ))}
            </div>
          </div>
        </>
      )}
      {error && <p className="error">{error}</p>}
      <footer>
        {project && !remove && (
          <button className="plain danger" onClick={() => setRemove(true)}>
            <Trash2 />
            删除项目
          </button>
        )}
        <span className="push" />
        <button className="plain" onClick={close}>
          取消
        </button>
        <button
          className={remove ? 'primary red' : 'primary'}
          disabled={busy || (!remove && !name.trim())}
          onClick={save}
        >
          {remove ? '确认删除' : project ? '保存' : '创建项目'}
        </button>
      </footer>
    </Modal>
  )
}

interface SettingsProps extends DialogProps {
  username: string
  password: () => void
  model: Settings
  saved: (s: Settings) => void
  canClear: boolean
  clear: () => void
}
export function Preferences({ model, close, saved, canClear, clear, username, password }: SettingsProps) {
  const [provider, setProvider] = useState(model.provider)
  const [url, setUrl] = useState(model.baseUrl)
  const [modelName, setName] = useState(model.model)
  const [key, setKey] = useState<string>()
  const [error, setError] = useState(model.error || '')
  const [busy, setBusy] = useState(false)
  const hasKey = model.hasKey && url.trim() === model.baseUrl
  async function download() {
    setBusy(true)
    try {
      const blob = await (await request('/api/export')).blob()
      const a = document.createElement('a')
      const url = URL.createObjectURL(blob)
      a.href = url
      a.download = '拾页笔记-' + new Date().toISOString().slice(0, 10) + '.zip'
      a.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
    } catch (e) {
      setError(err(e))
    } finally {
      setBusy(false)
    }
  }
  async function save() {
    setBusy(true)
    try {
      const data =
        provider === 'api' ? { provider, baseUrl: url, model: modelName, apiKey: key } : { provider }
      const updated = await api<Settings>('settings', data)
      saved({ ...updated, home: model.home })
    } catch (e) {
      setError(err(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title="设置" close={close}>
      <h3>AI 整理模型</h3>
      <div className="tabs">
        <button className={provider === 'codex' ? 'active' : ''} onClick={() => setProvider('codex')}>
          Codex CLI
        </button>
        <button className={provider === 'api' ? 'active' : ''} onClick={() => setProvider('api')}>
          兼容 API
        </button>
      </div>
      {provider === 'codex' ? (
        <div className="model-info">
          <strong>
            <i className={model.codexAvailable ? 'online' : 'offline'} />
            {model.codexAvailable ? '已检测到本机 Codex' : '未检测到 Codex CLI'}
          </strong>
          <p>使用本机的 Codex 登录。仅在你发起整理时调用，可能消耗账户额度。</p>
        </div>
      ) : (
        <>
          <label className="field">
            接口地址
            <input
              spellCheck={false}
              value={url}
              placeholder="https://api.openai.com/v1"
              onChange={(e) => {
                setUrl(e.target.value)
                setKey(undefined)
              }}
            />
          </label>
          <label className="field">
            模型名称
            <input
              value={modelName}
              placeholder="服务商提供的模型 ID"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="field">
            API 密钥
            <input
              type="password"
              autoComplete="off"
              value={key ?? ''}
              placeholder={hasKey && key === undefined ? '已保存，留空沿用' : '本地免密服务可留空'}
              onChange={(e) => setKey(e.target.value || undefined)}
            />
          </label>
          {hasKey && (
            <button className="link" onClick={() => setKey(key === '' ? undefined : '')}>
              {key === '' ? '保存时清除密钥 · 撤销' : '清除已保存的密钥'}
            </button>
          )}
          <p className="muted">
            支持 OpenAI Chat Completions 格式。本机可用 HTTP，远程需 HTTPS。
            {isMac ? '密钥保存在 macOS 钥匙串中' : '密钥通过 Windows 加密保存'}，更换地址后请重新填写。
          </p>
        </>
      )}
      {error && <p className="error">{error}</p>}
      <div className="section">
        <h3>本地数据</h3>
        <p className="muted path">{model.home}</p>
        <button onClick={download} disabled={busy} className="row">
          <Download />
          导出全部笔记（Markdown 和图片）
          <ChevronRight />
        </button>
        {canClear && (
          <button className="row" onClick={clear}>
            <Eraser />
            移除示例笔记
            <ChevronRight />
          </button>
        )}
      </div>
      <div className="section">
        <h3 className="account-name">本地账号 · {username}</h3>
        <button className="row" onClick={password}>
          <KeyRound />
          修改密码
          <ChevronRight />
        </button>
      </div>
      <footer>
        <small className="app-version" lang="en">
          Dayleaf v{version}
        </small>
        <button className="plain" onClick={close}>
          取消
        </button>
        <button className="primary" disabled={busy} onClick={save}>
          保存设置
        </button>
      </footer>
    </Modal>
  )
}

interface OrganizeProps extends DialogProps {
  model: Settings
  book: Notebook
  notes: Note[]
  configure: () => void
  applied: () => void
}
export function Organize({ model, book, notes, close, change, configure, applied }: OrganizeProps) {
  const eligible = notes.filter((n) => !!n.text.trim())
  const defaultIds = eligible.filter((n) => !book.examples.includes(n.id))
  const [ids, select] = useState(
    () => new Set((defaultIds.length ? defaultIds : eligible).slice(0, 30).map((n) => n.id)),
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(model.error ?? '')
  const [groups, setGroups] = useState<Group[] | null>(null)
  const [excluded, exclude] = useState<number[]>([])
  const [range, setRange] = useState('current')
  const [revision] = useState(book.revision)
  const source = (id: number) => book.notes.find((n) => n.id === id)
  const visible = eligible.filter((n) => {
    if (range === 'free') return !n.projectId
    if (range === 'week') {
      const week = new Date()
      week.setDate(week.getDate() - 6)
      week.setHours(0, 0, 0, 0)
      return new Date(n.createdAt) >= week
    }
    return true
  })
  function setScope(value: string) {
    setRange(value)
    const week = new Date()
    week.setDate(week.getDate() - 6)
    week.setHours(0, 0, 0, 0)
    const list = eligible.filter((n) =>
      value === 'free' ? !n.projectId : value === 'week' ? new Date(n.createdAt) >= week : true,
    )
    const real = list.filter((n) => !book.examples.includes(n.id))
    select(new Set((real.length ? real : list).slice(0, 30).map((n) => n.id)))
  }
  async function run() {
    setBusy(true)
    setError('')
    try {
      const result = await api<{ groups: Group[] }>('organize', { noteIds: [...ids], revision })
      setGroups(result.groups)
      exclude([])
    } catch (e) {
      setError(err(e))
    } finally {
      setBusy(false)
    }
  }
  async function apply() {
    setBusy(true)
    const valid = groups!.filter((_, i) => !excluded.includes(i))
    if (await change('organize.apply', { groups: valid, revision }, '已保存项目和整理摘要')) applied()
    else setError('未能应用。检查摘要和项目名称，笔记有变动时请重新整理。')
    setBusy(false)
  }
  function editGroup(index: number, value: Partial<Group>) {
    setGroups((old) => old!.map((g, i) => (i === index ? { ...g, ...value } : g)))
  }
  const activeModel = model.provider === 'codex' ? 'Codex' : model.model
  return (
    <Modal title={groups ? '核对整理结果' : 'AI 整理'} close={close} wide>
      {!groups ? (
        <>
          <div className="headline">
            <span>按项目归类并生成进展摘要</span>
            <button className="model-button" disabled={busy} onClick={configure} title="设置模型">
              <Settings2 />
              {activeModel}
            </button>
          </div>
          <div className="scope">
            <select
              aria-label="整理范围"
              value={range}
              onChange={(e) => setScope(e.target.value)}
              disabled={busy}
            >
              <option value="current">当前列表</option>
              <option value="week">列表中近 7 天</option>
              <option value="free">列表中未归类</option>
            </select>
            <span className="push" />
            <button
              className="link"
              disabled={busy}
              onClick={() =>
                select(
                  ids.size === Math.min(visible.length, 100)
                    ? new Set()
                    : new Set(visible.slice(0, 100).map((n) => n.id)),
                )
              }
            >
              {ids.size === Math.min(visible.length, 100)
                ? '取消全选'
                : visible.length > 100
                  ? '选中前 100 条'
                  : '全选'}
            </button>
          </div>
          <div className="choice-list">
            {visible.map((n) => (
              <label className="choice" key={n.id}>
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={ids.has(n.id)}
                  onChange={() => {
                    const next = new Set(ids)
                    if (!next.delete(n.id)) next.add(n.id)
                    select(next)
                  }}
                />
                <div>
                  <small>
                    {shortDate(n.createdAt)} {atTime(n.createdAt)} ·{' '}
                    {book.projects.find((p) => p.id === n.projectId)?.name || '未归类'}
                    {book.examples.includes(n.id) ? ' · 示例' : ''}
                  </small>
                  <div>{n.text}</div>
                </div>
              </label>
            ))}
            {!visible.length && <p className="muted">这里还没有可整理的文字笔记。</p>}
          </div>
          <p className="notice">
            <Info />
            所选正文、时间、编号和项目列表将发给 {activeModel}。不发送图片。结果经你确认后才会保存。
          </p>
        </>
      ) : (
        <>
          <p className="muted">
            可修改每组的项目和摘要，留空项目名表示未归类。取消勾选可跳过该组。原文保持不变。
          </p>
          <datalist id="project-names">
            {book.projects.map((p) => (
              <option key={p.id} value={p.name} />
            ))}
          </datalist>
          {groups.map((group, i) => (
            <section key={i} className="proposal">
              <div className="headline">
                <input
                  type="checkbox"
                  aria-label="应用此组"
                  checked={!excluded.includes(i)}
                  onChange={() =>
                    exclude(excluded.includes(i) ? excluded.filter((x) => x !== i) : [...excluded, i])
                  }
                />
                <input
                  aria-label="项目名称"
                  type="text"
                  list="project-names"
                  maxLength={40}
                  value={group.project}
                  placeholder="未归类"
                  onChange={(e) => editGroup(i, { project: e.target.value })}
                />
                <small>
                  {!group.project.trim()
                    ? '未归类'
                    : book.projects.some((p) => p.name === group.project.trim())
                      ? '已有项目'
                      : '新建项目'}
                </small>
              </div>
              <textarea
                aria-label="进展摘要"
                rows={4}
                value={group.summary}
                onChange={(e) => editGroup(i, { summary: e.target.value })}
              />
              <details>
                <summary>查看 {group.noteIds.length} 条原文</summary>
                {group.noteIds.map((id) => (
                  <p key={id}>{source(id)?.text}</p>
                ))}
              </details>
            </section>
          ))}
        </>
      )}
      {error && <p className="error">{error}</p>}
      <footer>
        <small>
          {groups ? '已选 ' + (groups.length - excluded.length) + ' 组' : '已选 ' + ids.size + ' 条'}
        </small>
        <span className="push" />
        <button
          className="plain"
          onClick={() => {
            if (groups) {
              setGroups(null)
              setError('')
            } else close()
          }}
        >
          {groups ? '重新选择' : busy ? '关闭' : '取消'}
        </button>
        <button
          className="primary"
          disabled={busy || (groups ? groups.length === excluded.length : !ids.size || ids.size > 100)}
          onClick={groups ? apply : run}
        >
          {busy ? <LoaderCircle className="spin" /> : <Sparkles />}
          {groups ? '确认应用' : busy ? '整理中…' : '开始整理'}
        </button>
      </footer>
    </Modal>
  )
}

export function Lightbox({ img, close }: { img: string; close: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [close])
  return (
    <button aria-label="关闭预览" className="lightbox" onClick={close}>
      <Picture src={img} alt="图片预览" />
    </button>
  )
}
