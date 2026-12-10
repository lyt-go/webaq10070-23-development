import { listRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import type { AuditDetailResource } from '@/data/review-types'

/**
 * 审计详情资源：模拟浏览器在「进入复核步骤」时才发起的资源请求。
 * 发起复核登记时不会调用这里；只有用户在复核页显式调取时，才读取许可证审计条目。
 */

function nowStamp(): string {
  return new Date().toISOString()
}

// 复核入口只带依赖当时声明的许可名，资源按该许可名取对应审计详情。
export function fetchAuditDetailResource(licenseName: string): { ok: boolean; message: string; resource?: AuditDetailResource } {
  const auditRows = listRows('license')
  const matched = auditRows.filter((row) => String(row['许可名称'] ?? '') === licenseName && row.status !== '已撤回')
  if (!matched.length) {
    return { ok: false, message: `没有取得许可「${licenseName}」的有效审计详情资源，无法进入复核` }
  }
  // 同一许可存在多条审计时，取最新确认的一条作为详情资源（其余条目仍可在复核时作为替代依据候选）。
  const confirmed = [...matched].sort((a, b) => Number(b.id) - Number(a.id))
  const audit = confirmed[0]
  const depRows = listRows('dep')
  const matchedDependencies = depRows
    .filter((row) => String(row['许可类型'] ?? '') === licenseName)
    .map((row) => ({
      id: Number(row.id),
      包名: String(row['包名'] ?? ''),
      安装版本: String(row['安装版本'] ?? ''),
      许可类型: String(row['许可类型'] ?? ''),
      status: String(row.status ?? ''),
    }))
  const resource: AuditDetailResource = {
    resourceId: `AUDIT-RES-LICE-${String(audit.id).padStart(4, '0')}`,
    source: `license/LICE-${String(audit.id).padStart(4, '0')}`,
    fetchedAt: nowStamp(),
    audit: {
      id: Number(audit.id),
      许可名称: String(audit['许可名称'] ?? ''),
      使用范围: String(audit['使用范围'] ?? ''),
      合规判定: String(audit['合规判定'] ?? ''),
      status: String(audit.status ?? ''),
      稿件标识: String(audit['稿件标识'] ?? ''),
      经手编辑: String(audit['经手编辑'] ?? ''),
      登记日期: String(audit['登记日期'] ?? ''),
      备注: String(audit['备注'] ?? ''),
    },
    matchedDependencies,
  }
  return { ok: true, message: `已取得审计详情资源 ${resource.resourceId}`, resource }
}

export function auditRowById(auditId: number): EntryRow | undefined {
  return listRows('license').find((row) => Number(row.id) === auditId)
}
