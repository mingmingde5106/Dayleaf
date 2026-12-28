// Exercise the packaged server with WebKit and an isolated notebook, including a cold restart.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { webkit } from 'playwright-core'

const app = path.resolve(process.argv[2])
const backend = path.join(app, 'Contents/Resources/backend')
const home = await mkdtemp(path.join(tmpdir(), 'Dayleaf 笔记-'))
const browser = await webkit.launch()
const page = await browser.newPage({ viewport: { width: 1280, height: 850 } })
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.setDefaultTimeout(15000)
let child
const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
const editor = page.locator('#compose')

async function enter(first) {
  child = spawn(path.join(backend, 'dayleaf-server'), ['--desktop', '--empty'], {
    cwd: backend,
    env: { ...process.env, SHIYE_HOME: home, PATH: '/usr/bin:/bin' },
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const [line] = await once(child.stdout, 'data')
  const base = line.toString().trim()
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+\/$/)
  await page.goto(base)
  if (!first) assert.equal(await page.locator('html').getAttribute('data-skin'), 'aurora')
  await page.locator('#username').fill('拾页测试')
  await page.locator('#password').fill('dayleaf-test-only')
  if (first) await page.locator('#confirm').fill('dayleaf-test-only')
  await click(first ? '创建并进入' : '登录')
  await editor.waitFor()
}
async function stop() {
  if (!child || child.exitCode !== null) return
  const exited = once(child, 'exit')
  child.stdin.end()
  const [code] = await exited
  assert.equal(code, 0)
}

try {
  await enter(true)
  await editor.fill('雪夜笔记 #旅行')
  await editor.press('End')
  await page.locator('input[type=file]').setInputFiles({
    name: 'lake.png',
    mimeType: 'image/png',
    buffer: await page.locator('.brand img').screenshot(),
  })
  await page.locator('.previews img').waitFor()
  await click('记录')
  const note = page.locator('article.card')
  await note.locator('img').waitFor()
  await note.locator('.image-size-toggle').click()
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/note.edit')),
    click('半宽'),
  ])
  assert.equal(response.status(), 200)
  await page.keyboard.press('Escape')
  await note.getByTitle('编辑笔记').click()
  await page.locator('#edit-text').waitFor()
  await click('取消')
  await click('更换皮肤')
  await click('极光雪夜')
  await click('应用皮肤')
  await page.locator('dialog').waitFor({ state: 'hidden' })
  await stop()
  await enter(false)
  await page.getByText('雪夜笔记', { exact: false }).first().waitFor()
  assert.match(await note.locator('.image-size-toggle').innerText(), /50%/)
  await page.getByTitle('设置', { exact: true }).click()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /导出全部笔记/ }).click(),
  ])
  assert.equal(await download.failure(), null)
  assert.match(download.suggestedFilename(), /\.zip$/)
  assert.deepEqual(errors, [])
  console.log(
    'PASS: macOS bundle, WebKit registration, image sizing, edit, skin, cold restart, login and export',
  )
} finally {
  await browser.close()
  await stop()
  await rm(home, { recursive: true, force: true })
}
