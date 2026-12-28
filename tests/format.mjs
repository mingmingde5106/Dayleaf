import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

// Use the same JSX transform as the app, without starting the desktop or opening a notebook.
const vite = await createServer({
  appType: 'custom',
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
try {
  const { TextRows, codeRanges, inlineTokens, noteTags, hasTodo } =
    await vite.ssrLoadModule('/src/format.tsx')
  const { noteSections } = await vite.ssrLoadModule('/src/data.ts')
  const row = '参考（https://example.test/例子(a)），[文档](https://example.test/a#b)。`#代码` #学习/笔记'
  const tokens = inlineTokens(row)
  assert.deepEqual(
    tokens.map(({ kind, from, to }) => [kind, row.slice(from, to)]),
    [
      ['link', 'https://example.test/例子(a)'],
      ['link', '[文档](https://example.test/a#b)'],
      ['code', '`#代码`'],
      ['tag', '#学习/笔记'],
    ],
  )
  assert.equal(tokens[1].href, 'https://example.test/a#b')
  assert.equal(tokens[1].text, '文档')
  assert.deepEqual(
    inlineTokens('[跳转](javascript:alert(1)) file:///c:/a data:text/html,test https://u:p@test'),
    [],
  )
  const rows = ['```ts', '  <script>', '#注释', '- [x] 测试', '```', row, '＃学习/笔记 #总结']
  const note = { text: rows.join('\n'), images: ['/image/2'], imageLines: [5] }
  assert.deepEqual(codeRanges(rows), [{ start: 0, end: 4, language: 'ts' }])
  assert.deepEqual(noteTags(note), ['学习/笔记', '总结'])
  assert.equal(hasTodo(note), false)
  assert.equal(hasTodo({ ...note, text: note.text + '\n- [ ] 继续' }), true)
  const split = { ...note, imageLines: [2] }
  assert.deepEqual(noteTags(split), ['注释', '学习/笔记', '总结'])
  assert.equal(hasTodo(split), true)
  const render = (section) => renderToStaticMarkup(createElement(TextRows, { ...section, tag: () => {} }))
  const [code, prose] = noteSections(note).map(render)
  assert.match(code, /<pre><code>  &lt;script&gt;\n#注释\n- \[x\] 测试<\/code><\/pre>/)
  assert.doesNotMatch(code, /<input|tag-link|<script>/)
  assert.match(prose, /data-line="5"/)
  assert.match(prose, /rel="noopener noreferrer"/)
  assert.match(prose, /class="note-inline-code">#代码<\/code>/)
  assert.match(render({ start: 1, rows: ['- [x] 完成'] }), /class="todo done"><input[^>]+disabled/)
  console.log('PASS · inline formatting, safe links, code fences, image boundaries, tags and checklists')
} finally {
  await vite.close()
}
