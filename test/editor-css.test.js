import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

// 源码编辑器是「高亮层 + 透明 textarea」双层叠放：文本由高亮层绘制，选区/光标由 textarea 绘制。
// 两层的 tab 宽度必须一致，否则 Tab 缩进的文件框选时，选区会只盖住缩进、与文字错位。
test('source editor keeps the same tab size on the highlight layer and the textarea', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  const rule = selector => {
    const match = new RegExp(`'${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\{([^']*)\\}'`).exec(source)
    assert.ok(match, `缺少样式规则 ${selector}`)
    return match[1]
  }
  const tabSize = selector => {
    const body = rule(selector)
    const hit = /tab-size:(\d+)/.exec(body)
    return hit ? Number(hit[1]) : 8
  }

  assert.equal(tabSize('.f10-dbg-edit'), 4)
  assert.equal(tabSize('.f10-dbg-code'), tabSize('.f10-dbg-edit'))
  assert.equal(tabSize('.f10-dbg-src'), tabSize('.f10-dbg-edit'))
})
