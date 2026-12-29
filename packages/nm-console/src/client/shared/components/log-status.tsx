import React from 'react'

const STATUS_CONFIG: Record<string, { label: string; className: string }> = {
  success: { label: '成功', className: 'text-emerald-600 [data-pactor-theme=dark]:text-emerald-400' },
  error: { label: '错误', className: 'text-red-600 [data-pactor-theme=dark]:text-red-400' },
  unfinished: { label: '未完成', className: 'text-amber-600 [data-pactor-theme=dark]:text-amber-400' },
  cancelled: { label: '已取消', className: 'text-violet-600 [data-pactor-theme=dark]:text-violet-400' },
  other: { label: '其他', className: 'text-muted-foreground' },
  成功: { label: '成功', className: 'text-emerald-600 [data-pactor-theme=dark]:text-emerald-400' },
  错误: { label: '错误', className: 'text-red-600 [data-pactor-theme=dark]:text-red-400' },
  未完成: { label: '未完成', className: 'text-amber-600 [data-pactor-theme=dark]:text-amber-400' },
  已取消: { label: '已取消', className: 'text-violet-600 [data-pactor-theme=dark]:text-violet-400' },
  其他: { label: '其他', className: 'text-muted-foreground' },
}

export function LogStatus({ status }: { status?: string }) {
  const cfg = STATUS_CONFIG[status ?? ''] ?? {
    label: status ?? '—',
    className: 'text-muted-foreground',
  }
  return (
    <span
      className={`inline-flex w-fit shrink-0 items-center gap-1.5 whitespace-nowrap text-xs font-medium ${cfg.className}`}
    >
      <span className="size-2 rounded-full bg-current" />
      {cfg.label}
    </span>
  )
}
