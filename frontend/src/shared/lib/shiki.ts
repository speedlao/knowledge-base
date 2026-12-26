// shiki 懒加载：常用语言子集 + JS 正则引擎（无 wasm，测试环境可用）
// 全部动态 import，避免 shiki 进入主包
import type { HighlighterCore } from 'shiki/core'

const LANG_IMPORTS: Array<() => Promise<unknown>> = [
  () => import('@shikijs/langs/javascript'),
  () => import('@shikijs/langs/typescript'),
  () => import('@shikijs/langs/jsx'),
  () => import('@shikijs/langs/tsx'),
  () => import('@shikijs/langs/json'),
  () => import('@shikijs/langs/bash'),
  () => import('@shikijs/langs/python'),
  () => import('@shikijs/langs/yaml'),
  () => import('@shikijs/langs/html'),
  () => import('@shikijs/langs/css'),
  () => import('@shikijs/langs/sql'),
  () => import('@shikijs/langs/go'),
  () => import('@shikijs/langs/rust'),
  () => import('@shikijs/langs/java'),
  () => import('@shikijs/langs/c'),
  () => import('@shikijs/langs/cpp'),
  () => import('@shikijs/langs/diff'),
  () => import('@shikijs/langs/toml'),
  () => import('@shikijs/langs/xml'),
  () => import('@shikijs/langs/markdown'),
  () => import('@shikijs/langs/shell'),
  () => import('@shikijs/langs/dockerfile'),
]

let instance: Promise<HighlighterCore> | null = null

export function getShiki(): Promise<HighlighterCore> {
  if (!instance) {
    instance = (async () => {
      const [{ createHighlighterCore }, { createJavaScriptRegexEngine }, langMods, themeLight, themeDark] =
        await Promise.all([
          import('shiki/core'),
          import('shiki/engine/javascript'),
          Promise.all(LANG_IMPORTS.map((f) => f())),
          import('@shikijs/themes/github-light'),
          import('@shikijs/themes/github-dark'),
        ])
      return createHighlighterCore({
        langs: langMods.map((m) => (m as { default: unknown }).default) as never,
        themes: [(themeLight as { default: unknown }).default, (themeDark as { default: unknown }).default] as never,
        engine: createJavaScriptRegexEngine(),
      })
    })()
  }
  return instance
}

const ALIAS: Record<string, string> = {
  js: 'javascript',
  ts: 'typescript',
  py: 'python',
  sh: 'bash',
  zsh: 'bash',
  yml: 'yaml',
  md: 'markdown',
  rs: 'rust',
  golang: 'go',
  'c++': 'cpp',
  h: 'c',
  hpp: 'cpp',
  toml: 'toml',
  htm: 'html',
  text: '',
  txt: '',
  plaintext: '',
  plain: '',
}

export function normalizeLang(lang: string | undefined): string {
  if (!lang) return ''
  const l = lang.toLowerCase()
  return l in ALIAS ? ALIAS[l] : l
}

export interface HighlightedResult {
  html: string | null
  supported: boolean
}

/** 异步高亮；语言不支持或失败时返回 {html:null,supported:false/true} 由调用方回退纯文本 */
export async function highlightCode(code: string, lang: string, dark: boolean): Promise<HighlightedResult> {
  const norm = normalizeLang(lang)
  if (!norm) return { html: null, supported: false }
  try {
    const hl = await getShiki()
    if (!hl.getLoadedLanguages().includes(norm)) return { html: null, supported: false }
    const html = await hl.codeToHtml(code, {
      lang: norm,
      theme: dark ? 'github-dark' : 'github-light',
    })
    return { html, supported: true }
  } catch {
    return { html: null, supported: false }
  }
}
