import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { chromium } from 'playwright-core'

const home = await fs.mkdtemp(path.join(os.tmpdir(), 'shiye-ui-'))
const bundle = process.env.DAYLEAF_BUNDLE && path.resolve(process.env.DAYLEAF_BUNDLE)
const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 1346, height: 903 } })
page.setDefaultTimeout(4600)
const problems = []
page.on('pageerror', (e) => problems.push(e.message))
let processHandle, base, session
const username = '隔离测试账号'
let password = 'temporary-ui-test'
async function start(firstRun = false) {
  const python = bundle ? path.join(bundle, 'runtime', 'python.exe') : 'python3'
  const env = { ...process.env, SHIYE_HOME: home, PYTHONUTF8: '1' }
  if (bundle) {
    for (const key of Object.keys(env)) if (key.toUpperCase() === 'PATH') delete env[key]
    env.PATH = path.join(process.env.SystemRoot, 'System32')
  }
  const args = [...(bundle ? ['-I'] : []), '-B', '-u', '-X', 'utf8', 'server.py', '--desktop']
  processHandle = spawn(python, args, {
    cwd: bundle || process.cwd(),
    env,
    windowsHide: true,
  })
  processHandle.stderr.pipe(process.stderr)
  base = (await once(processHandle.stdout, 'data'))[0].toString().trim()
  await page.goto(base)
  await enterNotebook(firstRun)
}
async function stop() {
  if (!processHandle || processHandle.exitCode !== null) return
  const exit = once(processHandle, 'exit')
  processHandle.stdin.end()
  await exit
}
const read = (token) => fetch(base + 'api/state', { headers: { Authorization: 'Bearer ' + token } })
async function state() {
  const response = await read(session)
  assert.equal(response.status, 200)
  return response.json()
}
let received,
  fail = false
const mock = createServer(async (req, res) => {
  let body = ''
  for await (const part of req) body += part
  const json = JSON.parse(body)
  received = { url: req.url, model: json.model, data: JSON.parse(json.messages[1].content) }
  const groups = [
    { project: '七号计划', summary: '已完成线框图。', noteIds: received.data.notes.map((n) => n.id) },
  ]
  let answer = { groups }
  if (received.data.project) {
    const id = received.data.notes[0].id
    answer = received.data.current
      ? {
          ...received.data.current,
          progress: { text: '试用已完成。', noteIds: [id] },
          next: { text: '', noteIds: [] },
        }
      : {
          goal: { text: '', noteIds: [] },
          progress: { text: '线框图已完成。', noteIds: [id] },
          next: { text: '安排试用。', noteIds: [id] },
        }
  }
  res.writeHead(fail ? 503 : 200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }))
})
mock.listen(0, '127.0.0.1')
await once(mock, 'listening')
const click = async (text) => page.getByText(text, { exact: true }).first().click()
const btn = async (text) => page.getByRole('button', { name: text, exact: true }).first().click()
const title = async (text) => page.getByTitle(text, { exact: true }).first().click()
const see = async (text) => page.getByText(text).first().waitFor({ state: 'visible' })
const key = async (chord) => page.keyboard.press(chord)
const input = page.locator('#compose')
const dialog = page.locator('dialog')
async function authenticate(action, button) {
  const [response] = await Promise.all([
    page.waitForResponse(base + 'api/auth.' + action, { timeout: 15000 }),
    btn(button),
  ])
  assert.equal(response.status(), 200, action)
  const result = await response.json()
  assert.equal(result.username, username)
  assert.ok(result.token)
  session = result.token
}
async function enterNotebook(firstRun = false) {
  await see(firstRun ? '创建本地账号' : '欢迎回来')
  assert.equal(await input.count(), 0)
  await page.locator('#username').fill(username)
  await page.locator('#password').fill(password)
  if (firstRun) await page.locator('#confirm').fill(password)
  await authenticate(firstRun ? 'register' : 'login', firstRun ? '创建并进入' : '登录')
  await input.waitFor()
}
async function checkAccount() {
  const initial = session
  const replacement = 'revised-ui-test'
  await title('设置')
  await btn('修改密码')
  await dialog.locator('#currentPassword').fill(password)
  await dialog.locator('#password').fill(replacement)
  await dialog.locator('#confirm').fill(replacement)
  await authenticate('password', '保存新密码')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal((await read(initial)).status, 401)
  await title('锁定拾页')
  await see('欢迎回来')
  assert.equal((await read(session)).status, 401)
  await page.locator('#username').fill(username)
  await page.locator('#password').fill(password)
  await btn('登录')
  await page.getByRole('alert').waitFor({ timeout: 15000 })
  assert.equal(await input.count(), 0)
  password = replacement
  await enterNotebook()
  console.log('PASS · local registration, changed password, revoked sessions, lock & login')
}
async function shot(name) {
  if (process.env.SHIYE_SCREEN_DIR)
    await page.screenshot({ path: path.resolve(process.env.SHIYE_SCREEN_DIR, name + '.png') })
}
async function checkSkins() {
  const original = await state()
  const picker = page.getByRole('dialog', { name: '更换皮肤' })
  const current = () => page.locator('html').getAttribute('data-skin')
  const backdrop = () =>
    page
      .locator('main')
      .evaluate((el) => getComputedStyle(el, '::before').backgroundImage.replaceAll(location.origin, ''))
  const lake = await backdrop()
  const edit = page.locator('#edit-text')
  async function preview(name, id) {
    const choice = picker.getByRole('button', { name, exact: true })
    await choice.click()
    assert.equal(await choice.getAttribute('aria-pressed'), 'true')
    assert.equal(await current(), id)
  }
  async function apply(name, id) {
    await title('更换皮肤')
    await preview(name, id)
    const [response] = await Promise.all([page.waitForResponse(base + 'api/appearance'), btn('应用皮肤')])
    assert.equal(response.status(), 200)
    await picker.waitFor({ state: 'hidden' })
    await page.locator('.skin-open').getByText(name, { exact: true }).waitFor()
  }
  assert.equal(await current(), 'lake')
  await input.fill('正在写的新笔记')
  await see('草稿已保存')
  await title('编辑笔记')
  await edit.fill('尚未保存的卡片修改')
  await title('更换皮肤')
  await preview('落日海岸', 'coast')
  const coast = await backdrop()
  assert.notEqual(coast, lake)
  await preview('花间春信', 'spring')
  assert.notEqual(await backdrop(), coast)
  await shot('skin-preview')
  await preview('原版留白', 'classic')
  await key('Escape')
  await picker.waitFor({ state: 'hidden' })
  assert.equal(await current(), 'lake')
  assert.equal(await backdrop(), lake)
  assert.equal(await edit.textContent(), '尚未保存的卡片修改')
  await apply('极光雪夜', 'aurora')
  assert.equal(await edit.textContent(), '尚未保存的卡片修改')
  await page.locator('.card.editing .tools').getByText('取消', { exact: true }).click()
  assert.equal(await input.textContent(), '正在写的新笔记')
  assert.deepEqual(await state(), original)
  const previous = base
  await stop()
  await start()
  assert.notEqual(base, previous)
  assert.equal(await current(), 'aurora')
  assert.equal(await input.textContent(), '正在写的新笔记')
  await shot('skin-restored')
  await apply('湖山晨雾', 'lake')
  assert.equal(await backdrop(), lake)
  assert.deepEqual(await state(), original)
  await input.fill('')
  console.log('PASS · skin preview, Escape, draft and inline edit preservation, new-port restart and reset')
}
async function checkMemory() {
  const original = await state()
  const panel = page.locator('.memory-panel')
  await btn('更新记忆')
  await shot('scope-memory')
  fail = true
  await btn('生成建议')
  await dialog.getByRole('alert').waitFor()
  assert.deepEqual(await state(), original)
  fail = false
  await btn('生成建议')
  await see('核对记忆变更')
  assert.equal(received.data.project, '七号计划')
  assert.equal(received.data.notes.length, 1)
  assert.equal(received.data.notes[0].text, '完成线框图，下一步试用。\n#产品')
  await btn('取消')
  assert.deepEqual(await state(), original)
  await btn('更新记忆')
  await btn('生成建议')
  await dialog.locator('#mem-next').fill('字'.repeat(61))
  assert.ok(await dialog.getByText('确认更新').isDisabled())
  await dialog.locator('#mem-next').fill('周五安排试用。')
  await btn('确认更新')
  await panel.getByText('周五安排试用。').waitFor()
  const first = await state()
  assert.equal(first.memories.length, 1)
  assert.deepEqual(first.memories[0].fields.next.noteIds, [])
  assert.equal(first.memories[0].fields.progress.noteIds.length, 1)
  assert.deepEqual(first.notes, original.notes)
  await panel.locator('summary').first().click()
  await panel.locator('details[open]').getByText('完成线框图，下一步试用。').waitFor()
  await panel.locator('summary').first().click()
  await btn('更新记忆')
  await see('没有新的文字变动')
  assert.ok(await dialog.getByText('生成建议').isDisabled())
  await btn('取消')
  await input.fill('试用完成，收到两条反馈。')
  await key('Control+Enter')
  await page.locator('article').getByText('试用完成，收到两条反馈。').waitFor()
  await btn('更新记忆')
  await btn('生成建议')
  await see('核对记忆变更')
  assert.deepEqual(received.data.current, first.memories[0].fields)
  assert.deepEqual(
    received.data.notes.map((n) => n.text),
    ['试用完成，收到两条反馈。'],
  )
  await shot('review-memory')
  await dialog.getByText('沿用原文').last().click()
  await btn('确认更新')
  await panel.getByText('试用已完成。').waitFor()
  assert.equal((await state()).memories[0].fields.next.text, '周五安排试用。')
  await title('编辑项目记忆')
  await dialog.locator('#mem-goal').fill('完成设计验证。')
  await dialog.locator('#mem-next').fill('整理反馈。')
  await btn('保存记忆')
  await panel.getByText('完成设计验证。').waitFor()
  await shot('saved-memory')
  await title('记忆历史')
  await dialog.getByText('恢复此版').last().click()
  await btn('确认恢复')
  await panel.getByText('线框图已完成。').waitFor()
  assert.deepEqual((await state()).memories[0].fields, first.memories[0].fields)
  await stop()
  await start()
  await page.locator('nav').getByText('七号计划').click()
  await panel.getByText('线框图已完成。').waitFor()
  console.log(
    'PASS · project-only memory, input scope, cancel/failure, 60-char limit, changes, manual edit, history, restore and reopen',
  )
}
try {
  await start(true)
  await checkAccount()
  await checkSkins()
  assert.equal((await state()).examples.length, 6)
  const bad = await fetch(base + 'api/note.add', {
    method: 'POST',
    headers: { Origin: 'https://example.invalid', 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'wrong' }),
  })
  assert.equal(bad.status, 403)
  await btn('移除示例')
  await dialog.getByRole('button', { name: '移除示例' }).click()
  await see('这里还没有笔记')
  await key('Control+/')
  await page.keyboard.insertText('纸上计划草稿')
  await see('草稿已保存')
  await stop()
  await start()
  assert.equal(await input.innerText().then((text) => text.trim()), '纸上计划草稿')
  await input.fill('第七版：已画完线框图\n#产品')
  await key('Control+Enter')
  await see('第七版：已画完线框图')
  await title('加星标')
  await page.locator('article [title=取消星标]').waitFor()
  await title('更多操作')
  await btn('编辑笔记')
  await page.locator('#edit-text').fill('完成线框图，下一步试用。\n#产品')
  await btn('保存')
  await see('完成线框图，下一步试用。')
  await title('新建项目')
  await dialog.locator('input').fill('手账')
  await btn('创建项目')
  await see('这里还没有笔记')
  await input.fill('手动归类的笔记\n- [ ] 做记录')
  await input.press('Control+End')
  await page.locator('input[type=file]').setInputFiles({
    name: 'sample.png',
    mimeType: 'image/png',
    buffer: await page.locator('.brand img').screenshot(),
  })
  await page.locator('.previews img').waitFor()
  await btn('记录')
  await page.locator('article img').waitFor()
  await page.getByRole('checkbox', { name: '做记录' }).click()
  await page.locator('.todo.done').waitFor()
  await click('全部笔记')
  await key('Control+k')
  await page.keyboard.insertText('线框图')
  assert.equal(await page.locator('article').count(), 1)
  await title('更多操作')
  await btn('移入回收站')
  await see('没有符合条件的笔记')
  await btn('回收站')
  await title('恢复笔记')
  await see('回收站是空的')
  await click('星标笔记')
  await see('完成线框图，下一步试用。')
  await click('#产品')
  await page.locator('h1').getByText('#产品').waitFor()
  await stop()
  await start()
  assert.equal((await state()).notes.length, 2)
  assert.equal(await input.innerText().then((text) => text.trim()), '')
  await page.waitForFunction(() => document.querySelector('.gallery img')?.naturalWidth > 0)
  console.log(
    'PASS · sample cleanup, draft & database reopen, quick entry, edit, images, checklist, search, trash, tags, project, star',
  )
  await page.locator('.bottom-nav').getByText('设置').click()
  await btn('兼容 API')
  await dialog
    .locator('input')
    .nth(0)
    .fill('http://127.0.0.1:' + mock.address().port + '/v1')
  await dialog.locator('input').nth(1).fill('demo-local')
  await shot('settings')
  await btn('保存设置')
  await dialog.waitFor({ state: 'hidden' })
  await click('未归类')
  await btn('AI 整理')
  await shot('select')
  const before = await state()
  fail = true
  await btn('开始整理')
  await dialog.locator('.error').waitFor()
  assert.deepEqual(await state(), before)
  fail = false
  await btn('开始整理')
  await see('核对整理结果')
  assert.equal(received.data.notes.length, 1)
  assert.equal(received.url, '/v1/chat/completions')
  assert.equal(received.model, 'demo-local')
  assert.equal(received.data.notes[0].text, '完成线框图，下一步试用。\n#产品')
  assert.deepEqual(await state(), before)
  await dialog.locator('textarea').fill('已完成线框，待试用。')
  await shot('proposal')
  await btn('确认应用')
  await see('已完成线框，待试用。')
  await click('1 条来源笔记')
  await page.locator('.source').click()
  await see('完成线框图，下一步试用。')
  await key('Escape')
  await page.locator('nav').getByText('七号计划').click()
  await see('完成线框图，下一步试用。')
  await page.locator('.summary-box summary').click()
  await see('已完成线框，待试用。')
  assert.equal((await state()).reports.length, 1)
  await checkMemory()
  await page.locator('.bottom-nav').getByText('设置').click()
  const dl = page.waitForEvent('download')
  await dialog.getByRole('button', { name: /导出全部笔记/ }).click()
  const zip = await fs.readFile(await (await dl).path())
  assert.equal(zip[0], 80)
  assert.equal(zip[1], 75)
  await key('Escape')
  assert.deepEqual(problems, [])
  console.log(
    'PASS · model error recovery, review-before-apply, editable summary, unchanged original, source & ZIP download',
  )
  for (const [width, height] of [
    [1370, 900],
    [1024, 670],
    [834, 510],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    await page.reload()
    await enterNotebook()
    assert.ok(
      await page.evaluate(() =>
        ['main', '.workspace', '.feed', '.tools'].every((sel) => {
          const e = document.querySelector(sel)
          return e.scrollWidth <= e.clientWidth + 1
        }),
      ),
      width + 'px overflow',
    )
  }
  assert.deepEqual(problems, [])
  console.log('PASS · responsive widths and login after refresh')
} catch (e) {
  console.log((await page.locator('body').innerText()).slice(-900))
  await shot('failure')
  throw e
} finally {
  mock.close()
  await browser.close()
  await stop()
  await fs.rm(home, { recursive: true, force: true })
}
