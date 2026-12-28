// Render the same vector mark as the login screen at Retina resolution.
import { readFile } from 'node:fs/promises'
import { webkit } from 'playwright-core'

const browser = await webkit.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } })
  const svg = await readFile('public/leaf.svg', 'utf8')
  await page.setContent(
    '<style>body{margin:0;display:grid;place-items:center;height:100vh}svg{width:824px;height:824px}</style>' +
      svg,
  )
  await page.screenshot({ path: process.argv[2], omitBackground: true })
} finally {
  await browser.close()
}
