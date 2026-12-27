import { useState, useEffect, type FormEvent, type ReactNode } from 'react'
import {
  ArrowRight,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  UserRound,
  HardDrive,
} from 'lucide-react'
import { api, emptyDraft, err, setSession, type Draft, type Settings, type Notebook } from './data'
import { Modal, Wordmark } from './ui'
import './account.css'

export interface Boot {
  book: Notebook
  draft: Draft
  settings: Settings
  username: string
}
interface Session {
  username: string
  token: string
}

function Password({
  name,
  label,
  placeholder,
  current = false,
  focus = false,
}: {
  name: string
  label: string
  placeholder: string
  current?: boolean
  focus?: boolean
}) {
  const [visible, show] = useState(false)
  return (
    <div className="credential">
      <label htmlFor={name}>{label}</label>
      <div>
        <LockKeyhole />
        <input
          name={name}
          id={name}
          placeholder={placeholder}
          type={visible ? 'text' : 'password'}
          data-focus={focus ? '' : undefined}
          autoComplete={current ? 'current-password' : 'new-password'}
          required
        />
        <button
          className="icon"
          type="button"
          aria-label={visible ? '隐藏' + label : '显示' + label}
          onClick={() => show(!visible)}
        >
          {visible ? <EyeOff /> : <Eye />}
        </button>
      </div>
    </div>
  )
}

function checked(data: FormData) {
  const value = String(data.get('password') ?? '')
  if (!value.trim() || [...value].length < 8 || [...value].length > 128)
    throw Error('密码需为 8 到 128 个字符。')
  if (value !== data.get('confirm')) throw Error('两次输入的密码不一致。')
  return value
}

export function PasswordDialog({ close, done }: { close: () => void; done: () => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const data = new FormData(e.currentTarget)
      const newPassword = checked(data)
      if (newPassword === data.get('currentPassword')) throw Error('新密码和当前密码相同。')
      const result = await api<Session>('auth.password', {
        currentPassword: data.get('currentPassword'),
        newPassword,
      })
      setSession(result.token)
      done()
    } catch (e) {
      setError(err(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      title="修改密码"
      close={() => {
        if (!busy) close()
      }}
    >
      <form onSubmit={submit}>
        <Password name="currentPassword" label="当前密码" placeholder="输入当前密码" current focus />
        <Password name="password" label="新密码" placeholder="8 到 128 个字符" />
        <Password name="confirm" label="确认新密码" placeholder="再次输入新密码" />
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <footer>
          <button className="plain" type="button" disabled={busy} onClick={close}>
            取消
          </button>
          <button disabled={busy} className="primary">
            {busy ? <LoaderCircle className="spin" /> : <KeyRound />}保存新密码
          </button>
        </footer>
      </form>
    </Modal>
  )
}

export function Access({ children }: { children: (boot: Boot) => ReactNode }) {
  const [boot, open] = useState<Boot | null>(null)
  const [registered, setRegistered] = useState<boolean>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    function locked() {
      setSession('')
      open(null)
      setRegistered(true)
      setError('')
    }
    window.addEventListener('shiye-lock', locked)
    api<{ registered: boolean }>('auth.status')
      .then((value) => setRegistered(value.registered))
      .catch((e) => setError(err(e)))
    return () => window.removeEventListener('shiye-lock', locked)
  }, [])
  if (boot) return children(boot)

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy || registered === undefined) return
    setBusy(true)
    setError('')
    try {
      const form = new FormData(e.currentTarget)
      const username = String(form.get('username')).trim()
      if (!username || [...username].length > 32) throw Error('请输入 1 到 32 个字符的账号。')
      const password = registered ? form.get('password') : checked(form)
      const result = await api<Session>(registered ? 'auth.login' : 'auth.register', { username, password })
      setSession(result.token)
      setRegistered(true)
      const [book, draft, settings] = await Promise.all([
        api<Notebook>('state'),
        api<Draft>('draft'),
        api<Settings>('settings'),
      ])
      if (draft.projectId && !book.projects.some((p) => p.id === draft.projectId)) draft.projectId = null
      open({ book, draft: { ...emptyDraft, ...draft }, settings, username: result.username })
    } catch (e) {
      setError(err(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="access">
      <section className="login-sheet" aria-label="本地账号">
        <div className="login-brand">
          <Wordmark />
        </div>
        {registered === undefined ? (
          <div className="login-wait">
            {error ? (
              <>
                <p className="error">{error}</p>
                <button className="link" onClick={() => location.reload()}>
                  重试
                </button>
              </>
            ) : (
              <LoaderCircle className="spin" />
            )}
          </div>
        ) : (
          <>
            <h1>{registered ? '欢迎回来' : '创建本地账号'}</h1>
            <p>{registered ? '登录后继续记录你的想法。' : '首次设置后，原有笔记会完整保留。'}</p>
            <form onSubmit={submit}>
              <div className="credential">
                <label htmlFor="username">账号</label>
                <div>
                  <UserRound />
                  <input
                    id="username"
                    name="username"
                    placeholder={registered ? '输入账号' : '给自己取一个账号名'}
                    required
                    spellCheck={false}
                    autoFocus
                    autoComplete="username"
                  />
                </div>
              </div>
              <Password
                name="password"
                label="密码"
                placeholder={registered ? '输入密码' : '设置密码，至少 8 个字符'}
                current={registered}
              />
              {!registered && <Password name="confirm" label="确认密码" placeholder="再次输入密码" />}
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
              <button className="primary enter" disabled={busy} type="submit">
                {busy ? <LoaderCircle className="spin" /> : null}
                {busy ? '正在打开…' : registered ? '登录' : '创建并进入'}
                {!busy && <ArrowRight />}
              </button>
            </form>
            <div className="local-caption">
              <HardDrive />
              {registered ? '仅在本机验证账号和密码' : '账号仅存本机，请妥善保管密码'}
            </div>
          </>
        )}
      </section>
    </div>
  )
}
