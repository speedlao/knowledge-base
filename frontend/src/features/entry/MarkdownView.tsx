import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react'
import ReactMarkdown from 'react-markdown'
import type { Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize from 'rehype-sanitize'
import rehypeSlug from 'rehype-slug'
import { kbSchema } from './sanitize'
import { highlightCode } from '../../shared/lib/shiki'
import { useTheme } from '../../app/theme'

export interface TocItem {
  level: number
  id: string
  text: string
}

function textFromReact(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textFromReact).join('')
  return ''
}

/** 代码块：异步 shiki 高亮；不支持的语言/失败时回退纯文本。
 *  shiki 输出由代码文本转义生成，不引入 raw HTML；用户 raw HTML 已被 skipHtml+sanitize 拦截 */
function CodeBlock({ className, children }: { className?: string; children?: ReactNode }) {
  const raw = useMemo(() => textFromReact(children).replace(/\n$/, ''), [children])
  const match = /language-([\w+.#-]+)/.exec(className ?? '')
  const lang = match?.[1] ?? ''
  const { isDark } = useTheme()
  const [html, setHtml] = useState<string | null>(null)

  useEffect(() => {
    let open = true
    setHtml(null)
    highlightCode(raw, lang, isDark).then((r) => {
      if (open && r.supported) setHtml(r.html)
    })
    return () => {
      open = false
    }
  }, [raw, lang, isDark])

  return (
    <div className="kb-code my-4 overflow-x-auto rounded-lg border border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900" style={{ fontSize: '0.867em', lineHeight: 1.85 }}>
      {html ? (
        <div dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <pre className="m-0 overflow-x-auto p-4 font-mono">
          <code>{raw}</code>
        </pre>
      )}
    </div>
  )
}

const components: Components = {
  a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" />,
  input: ({ node: _node, ...props }) => <input {...props} readOnly disabled />,
  img: ({ node: _node, ...props }) => <img {...props} loading="lazy" />,
  pre: ({ node: _node, children }) => {
    const arr = Array.isArray(children) ? children : [children]
    const codeEl = arr.find(
      (c): c is ReactElement<{ className?: string; children?: ReactNode }> =>
        typeof c === 'object' && c !== null && 'type' in c && (c as { type: unknown }).type === 'code',
    )
    if (codeEl) {
      return <CodeBlock className={codeEl.props.className}>{codeEl.props.children}</CodeBlock>
    }
    return <pre className="kb-code my-4 overflow-x-auto rounded-lg bg-zinc-50 p-4 dark:bg-zinc-900">{children}</pre>
  },
}

interface MarkdownViewProps {
  content: string
  /** 渲染完成后回报标题（TOC 数据源） */
  onHeadings?: (items: TocItem[]) => void
}

export function MarkdownView({ content, onHeadings }: MarkdownViewProps) {
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!onHeadings) return
    const el = containerRef.current
    if (!el) return
    const nodes = el.querySelectorAll<HTMLElement>('h1[id],h2[id],h3[id],h4[id],h5[id],h6[id]')
    onHeadings(
      Array.from(nodes).map((n) => ({
        level: Number(n.tagName.slice(1)),
        id: n.id,
        text: n.textContent ?? '',
      })),
    )
  }, [content, onHeadings])

  return (
    <div ref={containerRef} className="kb-md min-w-0 px-4 py-5 md:px-8">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeRaw, [rehypeSanitize, kbSchema], rehypeSlug]}
        components={components}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
}

/** 文首 TOC：点击锚点在滚动容器内滚动；窄屏隐藏由父级 class 控制 */
export function Toc({
  items,
  containerRef,
  className = '',
}: {
  items: TocItem[]
  containerRef: RefObject<HTMLElement | null>
  className?: string
}) {
  const [active, setActive] = useState('')

  useEffect(() => {
    const root = containerRef.current
    if (!root || items.length === 0) return
    const targets = items
      .map((h) => root.querySelector(`#${CSS.escape(h.id)}`))
      .filter((n): n is Element => n !== null)
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting)
        if (visible.length > 0) setActive((visible[0].target as HTMLElement).id)
      },
      { root, rootMargin: '0px 0px -70% 0px', threshold: 0 },
    )
    targets.forEach((t) => observer.observe(t))
    return () => observer.disconnect()
  }, [items, containerRef])

  if (items.length === 0) return null

  return (
    <nav aria-label="目录" className={`overflow-y-auto border-r border-zinc-200 dark:border-zinc-800 ${className}`}>
      <div className="px-3 pt-4 pb-1 text-xs font-semibold tracking-wide text-zinc-400">目录</div>
      <ul className="pb-4">
        {items.map((h) => (
          <li key={h.id}>
            <button
              onClick={() => {
                const el = containerRef.current?.querySelector(`#${CSS.escape(h.id)}`)
                el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                setActive(h.id)
              }}
              className={`block w-full truncate py-1 pr-2 text-left text-[13px] hover:text-indigo-600 dark:hover:text-indigo-400 ${
                active === h.id ? 'font-medium text-indigo-600 dark:text-indigo-400' : 'text-zinc-500 dark:text-zinc-400'
              }`}
              style={{ paddingLeft: `${12 + (h.level - 1) * 12}px` }}
              title={h.text}
            >
              {h.text}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
}
