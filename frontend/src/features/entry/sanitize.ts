import { defaultSchema } from 'rehype-sanitize'
import type { Schema } from 'hast-util-sanitize'

/**
 * 安全渲染白名单：raw HTML 经 rehype-raw 解析后一律过此 schema 过滤
 * （非白名单标签/事件属性/危险协议全部剔除），如支持 <br>、<details> 等；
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
