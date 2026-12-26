import { defaultSchema } from 'rehype-sanitize'
import type { Schema } from 'hast-util-sanitize'

/**
 * 安全渲染白名单：raw HTML 由 react-markdown 默认 skipHtml 丢弃，
 * 事件属性 / 危险协议由 sanitize 默认 clobber 规则过滤；
 * 在默认 schema 基础上放行 GFM 任务列表 checkbox 与代码块语言 class。
 */
export const kbSchema: Schema = {
  ...defaultSchema,
  tagNames: [
    ...(defaultSchema.tagNames ?? []),
    'input', // 任务列表
    'del',
    'ins',
    'details',
    'summary',
  ],
  attributes: {
    ...defaultSchema.attributes,
    '*': [...(defaultSchema.attributes?.['*'] ?? []), 'className', 'align', 'id'],
    input: ['type', 'checked', 'disabled'],
    code: [...(defaultSchema.attributes?.['code'] ?? []), 'className'],
    pre: [...(defaultSchema.attributes?.['pre'] ?? []), 'className'],
    th: [...(defaultSchema.attributes?.['th'] ?? []), 'align'],
    td: [...(defaultSchema.attributes?.['td'] ?? []), 'align'],
  },
}
