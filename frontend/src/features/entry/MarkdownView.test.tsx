// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { MarkdownView } from './MarkdownView'

describe('MarkdownView sanitize', () => {
  it('raw HTML 白名单渲染：br/文本段落放行，script/事件属性剔除', () => {
    const source = [
      '<script>window.hacked=true</script>',
      '',
      '<img src=x onerror="window.hacked=true">',
      '',
      '<p onclick="steal()">危险段落</p>',
      '',
      '第一行<br>第二行',
    ].join('\n')

    const { container } = render(<MarkdownView content={source} />)
    const html = container.innerHTML
    // XSS 核心防线：脚本、事件属性、危险协议必须剔除
    expect(html).not.toContain('<script')
    expect(html).not.toContain('onerror')
    expect(html).not.toContain('onclick')
    expect(html).not.toContain('javascript:')
    // 白名单内容放行（与 md 原生语法等价的呈现，无新增攻击面）
    expect(container.querySelector('br')).toBeTruthy()
    expect(html).toContain('危险段落')
    expect(html).toContain('第一行')
  })

  it('javascript: URI 被过滤，普通链接保留并加 noopener', () => {
    const source = ['[恶意](javascript:alert(1))', '', '[正常](https://example.com)'].join('\n')
    const { container } = render(<MarkdownView content={source} />)
    const links = Array.from(container.querySelectorAll('a'))
    const evil = links.find((a) => a.textContent === '恶意')
    const good = links.find((a) => a.textContent === '正常')
    expect(container.innerHTML).not.toContain('javascript:')
    expect(evil && !evil.getAttribute('href')).toBe(true)
    expect(good?.getAttribute('href')).toBe('https://example.com')
    expect(good?.getAttribute('rel')).toContain('noopener')
  })

  it('GFM：表格 / 任务列表 / 删除线渲染', () => {
    const source = [
      '| a | b |',
      '|---|---|',
      '| 1 | 2 |',
      '',
      '- [x] done',
      '- [ ] todo',
      '',
      '~~删除线~~',
    ].join('\n')
    const { container } = render(<MarkdownView content={source} />)
    expect(container.querySelector('table')).toBeTruthy()
    expect(container.querySelectorAll('input[type="checkbox"]')).toHaveLength(2)
    expect(container.querySelector('del')?.textContent).toBe('删除线')
  })

  it('标题经 rehype-slug 注入 id（TOC 锚点可用）', () => {
    const { container } = render(<MarkdownView content={'## 你好世界\n\n### Setup Guide'} />)
    const h2 = container.querySelector('h2')
    const h3 = container.querySelector('h3')
    expect(h2?.id).toBe('你好世界')
    expect(h3?.id).toBe('setup-guide')
  })

  it('普通代码围栏降级为纯文本渲染（不注入 HTML）', () => {
    const source = '```html\n<b>x</b>\n```'
    const { container } = render(<MarkdownView content={source} />)
    // 围栏内的 <b> 是代码文本而非真节点
    expect(container.querySelector('b')).toBeNull()
    expect(container.textContent).toContain('<b>x</b>')
  })
})
