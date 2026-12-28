import type { SVGProps } from 'react'

const paths: Record<string, string> = {
  menu: 'M4 6h16M4 12h16M4 18h16',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 1 0 0-14M16.2 16.2 21 21',
  chevron: 'M9 6l6 6-6 6',
  back: 'M15 6l-6 6 6 6',
  plus: 'M12 5v14M5 12h14',
  edit: 'M4 20h4L20 8l-4-4L4 16v4z',
  trash: 'M3 7h18M9.5 7V3.5h5v3.5M5 7l1.2 14h11.6L19 7',
  history: 'M3.5 12a8.5 8.5 0 1 0 2.6-6.1M3 4v5h5M12 8v4l3 2',
  share: 'M12 15V4m0 0L8.5 7.5M12 4l3.5 3.5M5 13v6a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-6',
  sun: 'M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
  file: 'M6 2h9l5 5v15H6zM15 2v5h5',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  user: 'M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM4 21c0-3.5 3.6-6 8-6s8 2.5 8 6',
}

export function Icon({
  name,
  size = 18,
  ...props
}: { name: string; size?: number } & SVGProps<SVGSVGElement>) {
  if (name === 'dots') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden {...props}>
        <circle cx="5" cy="12" r="1.7" />
        <circle cx="12" cy="12" r="1.7" />
        <circle cx="19" cy="12" r="1.7" />
      </svg>
    )
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      {...props}
    >
      <path d={paths[name] ?? ''} />
    </svg>
  )
}

/* ── 命名图标（顶栏等主视觉，统一 lucide 风格线性语言）── */

function Named({ children, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={18}
      height={18}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      overflow="visible"
      aria-hidden
      {...props}
    >
      {children}
    </svg>
  )
}

export const IconListTree = (p: SVGProps<SVGSVGElement>) => (
  <Named {...p}>
    <path d="M21 6H9" />
    <path d="M21 12H9" />
    <path d="M21 18H9" />
    <path d="M3 6h4v4" />
    <path d="M7 12v6" />
    <path d="M3 18h4" />
  </Named>
)

export const IconSearch = (p: SVGProps<SVGSVGElement>) => <Named {...p}><path d={paths.search} /></Named>

export const IconMoon = (p: SVGProps<SVGSVGElement>) => <Named {...p}><path d={paths.moon} /></Named>

export const IconSun = (p: SVGProps<SVGSVGElement>) => <Named {...p}><path d={paths.sun} /></Named>

export const IconUser = (p: SVGProps<SVGSVGElement>) => <Named {...p}><path d={paths.user} /></Named>

export const IconClock = (p: SVGProps<SVGSVGElement>) => <Named {...p}><path d={paths.history} /></Named>

export const IconChevronLeft = (p: SVGProps<SVGSVGElement>) => <Named {...p}><path d={paths.back} /></Named>

export const IconMore = (p: SVGProps<SVGSVGElement>) => (
  <svg width={18} height={18} viewBox="0 0 24 24" fill="currentColor" aria-hidden {...p}>
    <circle cx="5" cy="12" r="1.7" />
    <circle cx="12" cy="12" r="1.7" />
    <circle cx="19" cy="12" r="1.7" />
  </svg>
)

export const IconRefresh = (p: SVGProps<SVGSVGElement>) => (
  <Named {...p}>
    <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
    <path d="M21 3v5h-5" />
  </Named>
)

export const IconTrash = (p: SVGProps<SVGSVGElement>) => (
  <Named {...p}>
    <path d={paths.trash} />
  </Named>
)

export const IconShare = (p: SVGProps<SVGSVGElement>) => (
  <Named {...p}>
    <path d={paths.share} />
  </Named>
)
