import type { AuditBasis, PublicVerdict, ReviewPurpose, ScopeLine } from '@/data/review-types'
import type { EntryRow } from '@/data/types'

/**
 * 许可复核领域规则：
 * - 复核只认「实际适用」的审计：审计条目的使用范围必须覆盖申请用途，且审计本身已确认、判定合规或已豁免。
 * - 每条申请行（生产/测试）独立评估，审计范围更正后只影响仍在核对中的行，已完结轮次留痕可追溯。
 */

export const REVIEW_PURPOSES: ReviewPurpose[] = ['生产环境', '测试环境']

// 审计「使用范围」到申请用途的覆盖关系：全环境覆盖一切，同环境直接覆盖。
export function scopeCovers(auditScope: string, purpose: ReviewPurpose): boolean {
  if (auditScope === '全环境') return true
  if (purpose === '生产环境') return auditScope === '生产环境'
  return auditScope === '测试环境'
}

// 审计条目在当前时刻是否仍然有效（可作为部署复核依据）。
export function auditIsEffective(audit: EntryRow): boolean {
  if (String(audit.status) === '已撤回') return false
  const compliance = String(audit['合规判定'] ?? '')
  return compliance === '合规' || compliance === '已豁免'
}

export function toBasis(audit: EntryRow): AuditBasis {
  return {
    auditId: Number(audit.id),
    manuscript: String(audit['稿件标识'] ?? ''),
    licenseName: String(audit['许可名称'] ?? ''),
    auditScope: String(audit['使用范围'] ?? ''),
    compliance: String(audit['合规判定'] ?? ''),
  }
}

export type ApplicableAudit = { basis: AuditBasis; scope: string }

// 找出该许可在当前数据下对指定用途仍然有效的全部审计依据（按审计条目编号倒序，最新确认的在前）。
export function applicableAudits(
  licenseName: string,
  purpose: ReviewPurpose,
  licenseRows: EntryRow[],
): ApplicableAudit[] {
  return licenseRows
    .filter((row) => String(row['许可名称'] ?? '') === licenseName)
    .filter((row) => auditIsEffective(row))
    .filter((row) => scopeCovers(String(row['使用范围'] ?? ''), purpose))
    .sort((a, b) => Number(b.id) - Number(a.id))
    .map((row) => ({ basis: toBasis(row), scope: String(row['使用范围'] ?? '') }))
}

// 同许可下有效、但不覆盖该用途的审计（用于回答「是否已有其他有效依据」）。
export function alternativeAuditIds(
  licenseName: string,
  purpose: ReviewPurpose,
  licenseRows: EntryRow[],
): number[] {
  return licenseRows
    .filter((row) => String(row['许可名称'] ?? '') === licenseName)
    .filter((row) => auditIsEffective(row))
    .filter((row) => !scopeCovers(String(row['使用范围'] ?? ''), purpose))
    .map((row) => Number(row.id))
    .sort((a, b) => b - a)
}

export type LineEvaluation = {
  decision: '继续' | '退回'
  basis: AuditBasis | null
  alternativeAuditIds: number[]
  reason: string
  effectiveLicense: string
}

// 对一条申请用途做一次评估：按该包实际适用的许可与用途给出「继续/退回」结论。
export function evaluateLine(
  originalLicense: string,
  purpose: ReviewPurpose,
  licenseRows: EntryRow[],
): LineEvaluation {
  const applicable = applicableAudits(originalLicense, purpose, licenseRows)
  const alternatives = alternativeAuditIds(originalLicense, purpose, licenseRows)
  if (applicable.length > 0) {
    const picked = applicable[0]
    return {
      decision: '继续',
      basis: picked.basis,
      alternativeAuditIds: alternatives,
      effectiveLicense: picked.basis.licenseName,
      reason: `${purpose}用途在 ${picked.basis.manuscript}（${picked.basis.licenseName}，审计范围「${picked.scope}」，判定「${picked.basis.compliance}」）覆盖内，原复核可继续`,
    }
  }
  const altText = alternatives.length
    ? `同许可另有有效审计 ${alternatives.map((id) => `LICE-${String(id).padStart(4, '0')}`).join('、')}，但其使用范围不覆盖${purpose}`
    : '同许可下没有其他有效审计依据'
  return {
    decision: '退回',
    basis: null,
    alternativeAuditIds: alternatives,
    effectiveLicense: originalLicense,
    reason: `许可「${originalLicense}」当前没有覆盖${purpose}的有效审计依据，该部分申请需退回；${altText}`,
  }
}

export function lineOf(review: { lines: ScopeLine[] }, purpose: ReviewPurpose): ScopeLine | undefined {
  return review.lines.find((line) => line.purpose === purpose)
}

// 复核整体是否还有在途申请行。
export function hasOpenLine(review: { lines: ScopeLine[] }): boolean {
  return review.lines.some((line) => line.status === '核对中')
}

// 公开结果：把每条申请行最新一轮的结论与依据是否仍有效对外呈现。
export function buildPublicVerdict(
  review: { id: number; batchNo: string; packageName: string; rounds: import('@/data/review-types').ReviewRound[]; lines: ScopeLine[] },
  licenseRows: EntryRow[],
): PublicVerdict[] {
  return review.lines.map((line) => {
    const latestRound = [...review.rounds].reverse().find((round) => round.purpose === line.purpose) ?? null
    let basisStillEffective = false
    if (latestRound?.basis) {
      const current = licenseRows.find((row) => Number(row.id) === latestRound.basis?.auditId)
      basisStillEffective =
        !!current &&
        auditIsEffective(current) &&
        scopeCovers(String(current['使用范围'] ?? ''), line.purpose)
    }
    return {
      packageName: review.packageName,
      purpose: line.purpose,
      reviewId: review.id,
      batchNo: review.batchNo,
      lineStatus: line.status,
      latestRoundNo: latestRound?.roundNo ?? null,
      latestDecision: latestRound?.decision ?? null,
      basisLicense: latestRound?.effectiveLicense ?? '',
      basis: latestRound?.basis ?? null,
      reason: latestRound?.reason ?? line.reason,
      concludedAt: line.status === '核对中' ? null : line.updatedAt,
      basisStillEffective,
    }
  })
}
