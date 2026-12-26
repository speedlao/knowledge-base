// shiki 单例：常用语言子集 + JS 正则引擎（无 wasm，测试环境可用）
import { createHighlighterCore, type HighlighterCore } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'

import langJs from '@shikijs/langs/javascript'
import langTs from '@shikijs/langs/typescript'
import langJsx from '@shikijs/langs/jsx'
import langTsx from '@shikijs/langs/tsx'
import langJson from '@shikijs/langs/json'
import langBash from '@shikijs/langs/bash'
import langPython from '@shikijs/langs/python'
import langYaml from '@shikijs/langs/yaml'
import langHtml from '@shikijs/langs/html'
import langCss from '@shikijs/langs/css'
import langSql from '@shikijs/langs/sql'
import langGo from '@shikijs/langs/go'
import langRust from '@shikijs/langs/rust'
import langJava from '@shikijs/langs/java'
import langC from '@shikijs/langs/c'
import langCpp from '@shikijs/langs/cpp'
import langDiff from '@shikijs/langs/diff'
import langToml from '@shikijs/langs/toml'
import langXml from '@shikijs/langs/xml'
import langMarkdown from '@shikijs/langs/markdown'
import langShell from '@shikijs/langs/shell'
import langDockerfile from '@shikijs/langs/dockerfile'

import themeLight from '@shikijs/themes/github-light'
import themeDark from '@shikijs/themes/github-dark'

let instance: Promise<HighlighterCore> | null = null

export function getShiki(): Promise<HighlighterCore> {
  if (!instance) {
    instance = createHighlighterCore({
      langs: [
        langJs, langTs, langJsx, langTsx, langJson, langBash, langPython, langYaml,
        langHtml, langCss, langSql, langGo, langRust, langJava, langC, langCpp,
        langDiff, langToml, langXml, langMarkdown, langShell, langDockerfile,
      ],
      themes: [themeLight, themeDark],
      engine: createJavaScriptRegexEngine(),
    })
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
