// Run after npm run build. DAYLEAF_BUNDLE may point to an extracted portable build.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

const bundle = process.env.DAYLEAF_BUNDLE && path.resolve(process.env.DAYLEAF_BUNDLE)
const browser = await chromium.launch({ channel: 'msedge' })
const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dayleaf-editor-'))
const page = await browser.newPage({ viewport: { width: 1346, height: 903 } })
page.setDefaultTimeout(6000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
// Verify what the copy button writes without overwriting the system clipboard.
await page.addInitScript(() => {
  navigator.clipboard.writeText = async (text) => (window.copiedCode = text)
})
const composer = page.locator('#compose[contenteditable=true]')
const card = page.locator('#note-1')
const edit = card.locator('#edit-text[contenteditable=true]')
const image = edit.locator('figure.previews')
const draftImage = composer.locator('figure.previews').first()
const gallery = card.locator('.gallery')
const photo = gallery.locator('.photo')
const key = (name) => page.keyboard.press(name)
let child, base
async function start(first = false) {
  const python = bundle ? path.join(bundle, 'runtime', 'python.exe') : 'python3'
  const args = [...(bundle ? ['-I'] : []), '-B', '-u', '-X', 'utf8', 'server.py', '--desktop', '--empty']
  const env = { ...process.env, SHIYE_HOME: home }
  if (bundle) {
    for (const key of Object.keys(env)) if (key.toUpperCase() === 'PATH') delete env[key]
    env.PATH = path.join(process.env.SystemRoot, 'System32')
  }
  child = spawn(python, args, { cwd: bundle || process.cwd(), env, windowsHide: true })
  child.stderr.pipe(process.stderr)
  base = (await once(child.stdout, 'data'))[0].toString().trim()
  await page.goto(base)
  await page.locator('#username').fill('图文笔记测试')
  await page.locator('#password').fill('local-editor-test')
  if (first) await page.locator('#confirm').fill('local-editor-test')
  await page.getByRole('button', { name: first ? '创建并进入' : '登录', exact: true }).click()
  await composer.waitFor()
}
async function stop() {
  if (!child || child.exitCode !== null) return
  const exit = once(child, 'exit')
  child.stdin.end()
  const [code] = await exit
  assert.equal(code, 0)
}
async function save(action, trigger) {
  const [result] = await Promise.all([page.waitForResponse(base + 'api/note.' + action), trigger()])
  assert.equal(result.status(), 200)
  return (await result.json()).notes[0]
}
async function paste(editor, text) {
  await editor.evaluate(async (el, value) => {
    const data = new DataTransfer()
    if (value) data.setData('text/plain', value)
    else {
      const canvas = document.createElement('canvas')
      canvas.width = 380
      canvas.height = 100
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#328a74'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      const blob = await new Promise((resolve) => canvas.toBlob(resolve))
      data.items.add(new File([blob], 'example.png', { type: 'image/png' }))
    }
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, text)
}
async function checkOrder(expected) {
  await card.locator('.gallery img').waitFor()
  const order = await card
    .locator('.body > *')
    .evaluateAll((items) => items.map((e) => (e.matches('.gallery') ? 'image' : Number(e.dataset.line))))
  assert.deepEqual(order, expected)
}
async function openEditor() {
  await card
    .locator('.body > [data-line]')
    .first()
    .dblclick({ position: { x: 12, y: 10 } })
  await edit.waitFor()
  assert.equal(await page.locator('article.card.editing').count(), 1)
  assert.equal(await page.locator('dialog[open]').count(), 0)
}
async function imageAction(title, figure = image) {
  await figure.hover()
  await figure.getByTitle(title, { exact: true }).click()
}
async function imageWidth(container) {
  return container.locator('img[src]').evaluate(async (img) => {
    await img.decode()
    const { width, height } = img.getBoundingClientRect()
    if (Math.abs(height - (width * img.naturalHeight) / img.naturalWidth) > 1) throw Error('Distorted image')
    return width
  })
}
async function checkWidth(container, expected, tolerance = 1) {
  const actual = await imageWidth(container)
  assert.ok(Math.abs(actual - expected) <= tolerance, 'Expected width ' + expected + ', saw ' + actual)
}
async function resize(figure, delta) {
  const before = await imageWidth(figure)
  await figure.hover()
  const handle = figure.locator('.image-resize')
  assert.equal(await handle.getAttribute('title'), '调整图片大小')
  await handle.hover()
  if (figure === image) await shot('resize-handle')
  const { x, y, width, height } = await handle.boundingBox()
  const left = x + width / 2
  const top = y + height / 2
  await page.mouse.move(left, top)
  await page.mouse.down()
  try {
    await page.mouse.move(left + delta, top, { steps: 10 })
    if (figure === image) await shot('resizing')
  } finally {
    await page.mouse.up()
  }
  const after = await imageWidth(figure)
  assert.ok((after - before) * Math.sign(delta) > 10, 'Dragging should resize the picture')
  return after
}
async function sizePanel(container) {
  const panel = container.locator('.image-size-panel')
  if (!(await panel.isVisible())) {
    // A first-time user should be able to find the control before hovering the picture.
    await page.mouse.move(4, 4)
    const button = container.locator('button.image-size-toggle')
    await button.waitFor()
    assert.ok(await button.evaluate((el) => el.checkVisibility({ opacityProperty: true })))
    assert.match(await button.innerText(), /大小/)
    await button.click()
    await panel.waitFor()
  }
  return panel
}
async function preset(container, name) {
  const panel = await sizePanel(container)
  await panel.getByRole('button', { name }).click()
}
async function slider(container) {
  const panel = await sizePanel(container)
  return panel.locator('input[type=range][aria-label="图片宽度"]')
}
async function closeSizes(container) {
  const panel = await sizePanel(container)
  await key('Escape')
  await panel.waitFor({ state: 'hidden' })
}
async function changeSavedSize(original, widths, action) {
  const next = await save('edit', action)
  assert.deepEqual(next.imageWidths ?? next.images.map(() => 0), widths)
  // Direct changes from a saved card must leave the original note and all other pictures intact.
  const content = ({ updatedAt, imageWidths, ...rest }) => rest
  assert.deepEqual(content(next), content(original))
  assert.equal(await page.locator('dialog[open], article.card.editing').count(), 0)
  return next
}
async function codeAction(title) {
  await edit.locator('.code-line:not(.fence)').first().click()
  await card.getByTitle(title, { exact: true }).click()
  await edit.locator('.code-line').first().waitFor({ state: 'detached' })
}
async function shot(name) {
  if (process.env.SHIYE_SCREEN_DIR)
    await page.screenshot({ path: path.resolve(process.env.SHIYE_SCREEN_DIR, 'editor-' + name + '.png') })
}

try {
  await start(true)
  // Hold back the plain-text draft so its response arrives after an image has been added.
  const stale = Promise.withResolvers()
  const release = Promise.withResolvers()
  const imageRequest = Promise.withResolvers()
  const allowImage = Promise.withResolvers()
  await page.route('**/api/draft', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    if (route.request().postDataJSON().images.length) {
      imageRequest.resolve()
      await allowImage.promise
    } else {
      stale.resolve()
      await release.promise
    }
    await route.continue()
  })
  await composer.focus()
  await page.keyboard.insertText('第一段')
  await key('Enter')
  await page.keyboard.insertText('第二段')
  await composer.locator('p').first().click()
  await key('End')
  await page.waitForFunction(
    () =>
      window.getSelection().anchorNode?.textContent === '第一段' && window.getSelection().anchorOffset === 3,
  )
  const stored = page.waitForResponse(
    (response) =>
      response.url() === base + 'api/draft' && response.request().postDataJSON().images.length === 1,
  )
  await stale.promise
  await paste(composer)
  await composer.locator('p + figure.previews + p').waitFor()
  release.resolve()
  await imageRequest.promise
  assert.equal(await page.getByText('草稿已保存', { exact: true }).count(), 0)
  allowImage.resolve()
  assert.equal((await stored).status(), 200)
  await page.unroute('**/api/draft')
  await page.getByText('草稿已保存', { exact: true }).waitFor()
  const originalWidth = await imageWidth(draftImage)
  await sizePanel(draftImage)
  await shot('compose-size')
  await closeSizes(draftImage)
  const resizedDraft = page.waitForResponse(
    (r) => r.url() === base + 'api/draft' && r.request().postDataJSON().imageWidths?.[0] > 0,
  )
  const smaller = await resize(draftImage, -84)
  const resized = await resizedDraft
  assert.equal(resized.status(), 200)
  const [percent] = resized.request().postDataJSON().imageWidths
  assert.ok(Number.isInteger(percent) && percent >= 10 && percent < 100)
  await page.getByText('草稿已保存', { exact: true }).waitFor()
  await stop()
  await start()
  await composer.locator('p + figure.previews + p').waitFor()
  await checkWidth(draftImage, smaller)
  assert.deepEqual(await composer.locator('p').allTextContents(), ['第一段', '第二段'])
  const created = await save('add', () => composer.press('Control+Enter'))
  assert.equal(created.text, '第一段\n第二段')
  assert.deepEqual(created.imageLines, [1])
  assert.deepEqual(created.imageWidths, [percent])
  await checkOrder([0, 'image', 1])
  await checkWidth(gallery, smaller, 4)
  const cardWidth = await imageWidth(gallery)
  const column = (await gallery.boundingBox()).width
  console.log('PASS · paste image at caret, drag resize, draft recovery and mixed card layout')

  await openEditor()
  await checkWidth(image, cardWidth)
  await image.hover()
  const handle = image.locator('.image-resize')
  assert.equal(await handle.getAttribute('aria-valuenow'), String(percent))
  await handle.press('ArrowRight')
  assert.ok((await imageWidth(image)) > cardWidth)
  await handle.press('Control+z')
  await checkWidth(image, cardWidth)
  await imageAction('恢复图片大小')
  await checkWidth(image, originalWidth)
  await edit.press('Control+z')
  await checkWidth(image, cardWidth)
  await preset(image, '半宽')
  await checkWidth(image, column / 2)
  const editSlider = await slider(image)
  assert.equal(await editSlider.inputValue(), '50')
  await editSlider.press('ArrowRight')
  const adjusted = Number(await editSlider.inputValue())
  assert.ok(adjusted > 50)
  await shot('edit-size')
  await closeSizes(image)
  await checkWidth(image, (column * adjusted) / 100)
  await edit.focus()
  await key('Control+End')
  await page.keyboard.insertText('待取消')
  await edit.getByText('待取消').waitFor()
  await imageAction('移除图片')
  await image.waitFor({ state: 'detached' })
  await key('Control+z')
  await edit.locator('p + figure.previews + p').waitFor()
  await card.locator('.tools').getByText('取消', { exact: true }).click()
  await checkOrder([0, 'image', 1])
  assert.equal(await card.getByText('待取消').count(), 0)
  await checkWidth(gallery, cardWidth)
  console.log('PASS · double-click, keyboard resize, reset, undo removal and cancel')

  await openEditor()
  const larger = await resize(image, 48)
  await imageAction('上移图片')
  await edit.locator('figure:first-child').waitFor()
  await imageAction('下移图片')
  await edit.locator('p + figure + p').waitFor()
  await edit.scrollIntoViewIfNeeded()
  await image.locator('img').dragTo(edit.locator('p').first(), {
    sourcePosition: { x: 24, y: 60 },
    targetPosition: { x: 2, y: 12 },
  })
  await edit.locator('figure:first-child').waitFor()
  const moved = await save('edit', () => edit.press('Control+Enter'))
  assert.deepEqual(moved.imageLines, [0])
  assert.ok(moved.imageWidths[0] > percent && moved.imageWidths[0] <= 100)
  await checkOrder(['image', 0, 1])
  await checkWidth(gallery, larger)
  await openEditor()
  await edit.locator('figure:first-child').waitFor()
  await checkWidth(image, larger)
  await imageAction('下移图片')
  await edit.locator('p + figure + p').waitFor()
  await edit.locator('p').first().click()
  await key('End')
  await key('Enter')
  await page.keyboard.insertText('图片说明')
  await key('Control+End')
  await key('Enter')
  await card.getByTitle('插入链接').click()
  await card.getByLabel('链接文字').fill('文档')
  await card.getByLabel('链接地址').fill('javascript:void(0)')
  await card.locator('form').getByText('插入链接').click()
  await card.getByRole('alert').waitFor()
  await card.getByLabel('链接地址').fill('https://example.test/docs')
  await card.locator('form').getByText('插入链接').click()
  await page.keyboard.insertText(' 和 `sample`')
  await key('Enter')
  await card.getByTitle('插入代码块').click()
  const code = 'const sample = 1\n- [ ] 这行是代码 #保留原文'
  await paste(edit, code)
  await edit.locator('.code-line').first().waitFor()
  await key('Control+End')
  await card.getByTitle('添加待办').click()
  await page.keyboard.insertText('检查图片')
  const more = ['[文档](https://example.test/docs) 和 `sample`', '```', code, '```', '- [ ] 检查图片']
  await shot('editing')
  const saved = await save('edit', () => card.locator('.tools').getByText('保存', { exact: true }).click())
  assert.equal(saved.text, ['第一段', '图片说明', '第二段', ...more].join('\n'))
  assert.deepEqual(saved.images, created.images)
  assert.deepEqual(saved.imageLines, [2])
  assert.deepEqual(saved.imageWidths, moved.imageWidths)
  const mixed = [0, 1, 'image', 2, 3, 4, 8]
  await checkOrder(mixed)
  await stop()
  await start()
  await checkOrder(mixed)
  await checkWidth(gallery, larger)
  await page.waitForFunction(() => document.querySelector('.gallery img')?.naturalWidth === 380)
  assert.equal(
    await card.getByRole('link', { name: '文档' }).getAttribute('href'),
    'https://example.test/docs',
  )
  assert.equal(await card.locator('.note-inline-code').textContent(), 'sample')
  assert.equal(await card.locator('pre code').textContent(), code)
  await card.getByTitle('复制代码').click()
  await card.getByText('已复制', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.copiedCode), code)
  assert.equal(await card.getByRole('checkbox').count(), 1)
  const checked = await save('edit', () => card.getByRole('checkbox', { name: '检查图片' }).click())
  assert.equal(checked.text, saved.text.replace('- [ ] 检查图片', '- [x] 检查图片'))
  assert.deepEqual(checked.imageLines, [2])
  assert.deepEqual(checked.imageWidths, moved.imageWidths)
  await card.locator('.todo.done').waitFor()
  await checkOrder(mixed)
  await shot('saved')
  console.log('PASS · image moves, mouse drag, restart, links, copied code and checklist')

  await sizePanel(photo)
  await shot('card-size')
  for (const [name, value] of [
    ['小图', 25],
    ['全宽', 100],
    ['自动', 0],
    ['半宽', 50],
  ]) {
    await changeSavedSize(checked, [value], () => preset(photo, name))
    await checkWidth(gallery, value ? (column * value) / 100 : originalWidth)
  }
  const savedSlider = await slider(photo)
  assert.equal(await savedSlider.inputValue(), '50')
  const chosen = 50 + Number((await savedSlider.getAttribute('step')) || 1)
  const direct = await changeSavedSize(checked, [chosen], () => savedSlider.press('ArrowRight'))
  await closeSizes(photo)
  await checkWidth(gallery, (column * chosen) / 100)
  await stop()
  await start()
  await checkOrder(mixed)
  await checkWidth(gallery, (column * chosen) / 100)
  assert.equal(await card.locator('pre code').textContent(), code)
  assert.ok(await card.getByRole('checkbox', { name: '检查图片' }).isChecked())
  console.log('PASS · visible size controls, presets, slider, Escape and direct resizing after restart')

  await openEditor()
  await imageAction('下移图片')
  await imageAction('下移图片')
  await edit.locator('figure + .code-line').waitFor()
  await codeAction('转为正文')
  assert.equal(await edit.locator('figure + p').textContent(), code.split('\n')[0])
  await edit.press('Control+z')
  await edit.locator('figure + .code-line').waitFor()
  await codeAction('删除代码块')
  await edit.press('Control+z')
  await edit.locator('figure + .code-line').waitFor()
  assert.deepEqual(await edit.locator('.code-line:not(.fence)').allTextContents(), code.split('\n'))
  await codeAction('删除代码块')
  await edit.locator('p').first().click()
  await key('End')
  await card.getByTitle('插入代码块').click()
  await edit.locator('.code-line').first().waitFor()
  await edit.dispatchEvent('keydown', { key: 'Backspace', isComposing: true })
  assert.equal(await edit.locator('.code-line').count(), 3)
  await key('Backspace')
  await edit.locator('.code-line').first().waitFor({ state: 'detached' })
  const cleaned = await save('edit', () => edit.press('Control+Enter'))
  assert.equal(cleaned.text, ['第一段', '图片说明', '第二段', more[0], '- [x] 检查图片'].join('\n'))
  assert.deepEqual(cleaned.imageLines, [4])
  assert.deepEqual(cleaned.images, created.images)
  assert.deepEqual(cleaned.imageWidths, direct.imageWidths)
  await checkOrder([0, 1, 2, 3, 'image', 4])
  await checkWidth(gallery, (column * chosen) / 100)
  assert.equal(await card.locator('pre').count(), 0)
  console.log('PASS · delete code, undo, Backspace in an empty block, preserve adjacent photo and text')

  const rows = Array.from({ length: 42 }, (_, i) => '长文第 ' + (i + 1) + ' 行')
  await composer.focus()
  await paste(composer, rows.join('\n'))
  const long = await save('add', () => composer.press('Control+Enter'))
  const article = page.locator('#note-' + long.id)
  await article.getByText('展开全文', { exact: true }).click()
  await article.getByText(rows.at(-1), { exact: true }).dblclick()
  const field = article.locator('#edit-text')
  await field.waitFor()
  assert.equal(await field.locator('p').count(), rows.length)
  assert.ok(
    await field.evaluate((el) => el.clientHeight > innerHeight && el.scrollHeight <= el.clientHeight + 1),
  )
  assert.equal(await page.locator('dialog[open]').count(), 0)
  await shot('long')
  await key('End')
  await page.keyboard.insertText('，就地更新')
  const updated = await save('edit', () => key('Control+Enter'))
  assert.equal(updated.text, rows.join('\n') + '，就地更新')
  await article.getByText('收起', { exact: true }).waitFor()

  await composer.focus()
  await paste(composer, '首段\n末段')
  await key('Control+End')
  await paste(composer)
  await composer.locator('figure + p').waitFor()
  await composer.locator('figure').hover()
  await composer.getByTitle('上移图片').click()
  await composer.locator('p + figure + p').waitFor()
  await composer.locator('p').last().click()
  await key('End')
  await paste(composer)
  await composer.locator('figure').nth(1).waitFor()
  await page.keyboard.insertText('图后续写')
  const pairWidth = await resize(draftImage, -90)
  const pair = await save('add', () => composer.press('Control+Enter'))
  assert.equal(pair.text, '首段\n末段\n图后续写')
  assert.deepEqual(pair.imageLines, [1, 2])
  assert.equal(pair.images.length, 2)
  assert.ok(pair.imageWidths[0] > 0 && pair.imageWidths[1] === 0)
  const pairCard = page.locator('#note-' + pair.id)
  const images = pairCard.locator('figure.previews')
  await pairCard.getByTitle('编辑笔记').click()
  await checkWidth(images.first(), pairWidth, 4)
  await imageAction('下移图片', images.first())
  await imageAction('下移图片', images.first())
  await checkWidth(images.last(), pairWidth, 4)
  const swapped = await save('edit', () => pairCard.locator('#edit-text').press('Control+Enter'))
  assert.deepEqual(swapped.images, pair.images.slice().reverse())
  assert.deepEqual(swapped.imageWidths, [0, pair.imageWidths[0]])
  await pairCard.getByTitle('编辑笔记').click()
  await imageAction('恢复图片大小', images.last())
  await checkWidth(images.last(), originalWidth)
  const reset = await save('edit', () => pairCard.locator('#edit-text').press('Control+Enter'))
  assert.deepEqual(reset.imageWidths ?? [0, 0], [0, 0])
  assert.deepEqual(reset.images, swapped.images)
  const second = pairCard.locator('.gallery .photo').nth(1)
  await changeSavedSize(reset, [0, 50], () => preset(second, '半宽'))
  await checkWidth(second, column / 2)
  console.log('PASS · move trailing attachment, type after paste, reorder two sized pictures and reset')
  assert.deepEqual(errors, [])
  console.log('PASS · expanded long note edits at full height')
} catch (error) {
  await shot('failure')
  throw error
} finally {
  await browser.close()
  await stop()
  await fs.rm(home, { recursive: true, force: true })
}
