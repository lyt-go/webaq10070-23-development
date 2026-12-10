import { listRows, saveRows } from '@/data/local-store'
import { reviewState, saveReviewState } from '@/data/review-store'
import type {
  AuditBasis,
  DeploymentReceipt,
  LicenseReview,
  PublicVerdict,
  ReviewPurpose,
  ReviewRound,
  ScopeLine,
} from '@/data/review-types'
import type { ActionResult } from '@/data/types'
import {
  auditIsEffective,
  buildPublicVerdict,
  evaluateLine,
  hasOpenLine,
  scopeCovers,
} from '@/domain/license-review'
import { fetchAuditDetailResource } from './audit-resource'
import { runAction } from './local-service'

/**
 * 许可复核服务：从依赖条目发起、按需调取审计详情、按实际适用许可与用途确认，
 * 并把生效许可检查作为部署验证（确认部署）的前置依据。
 */

const VALID_SCOPES = ['生产环境', '开发环境', '测试环境', '全环境']
const DEPLOY_ENV_TO_PURPOSE: Record<string, ReviewPurpose> = {
  生产环境: '生产环境',
  预发环境: '生产环境',
  测试环境: '测试环境',
  开发环境: '测试环境',
}

function nowStamp(): string {
  return new Date().toISOString()
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function nextBatchNo(seq: number): string {
  return `LR-2025-${String(seq).padStart(4, '0')}`
}

function nextReceiptNo(seq: number): string {
  return `LR-RCPT-${String(seq).padStart(4, '0')}`
}

function pushEvent(review: LicenseReview, type: string, detail: string): void {
  review.events.push({ at: nowStamp(), type, detail })
}

function maxRoundNo(review: LicenseReview): number {
  return review.rounds.reduce((max, round) => Math.max(max, round.roundNo), 0)
}

function refreshReviewStatus(review: LicenseReview): void {
  review.status = hasOpenLine(review) ? (review.rounds.length ? '核对中' : '已受理') : '已完结'
}

// ===== 查询 =====
export function listReviews(): LicenseReview[] {
  return reviewState().reviews
}

export function getReview(id: number): LicenseReview | undefined {
  return reviewState().reviews.find((review) => review.id === id)
}

export function reviewsForDep(depId: number): LicenseReview[] {
  return reviewState().reviews.filter((review) => review.depId === depId)
}

export function openReviewForDep(depId: number): LicenseReview | undefined {
  return reviewState().reviews.find((review) => review.depId === depId && review.status !== '已完结')
}

export function listReceipts(): DeploymentReceipt[] {
  return reviewState().receipts
}

export function listPublicVerdicts(): PublicVerdict[] {
  const licenseRows = listRows('license')
  return listReviews()
    .flatMap((review) => buildPublicVerdict(review, licenseRows))
    .sort((a, b) => (a.packageName === b.packageName ? a.purpose.localeCompare(b.purpose) : a.packageName.localeCompare(b.packageName)))
}

export function reviewStats() {
  const reviews = listReviews()
  return {
    total: reviews.length,
    accepted: reviews.filter((r) => r.status === '已受理').length,
    checking: reviews.filter((r) => r.status === '核对中').length,
    concluded: reviews.filter((r) => r.status === '已完结').length,
    openLines: reviews.reduce((sum, r) => sum + r.lines.filter((line) => line.status === '核对中').length, 0),
    returnedLines: reviews.reduce((sum, r) => sum + r.lines.filter((line) => line.status === '已退回').length, 0),
    receipts: listReceipts().length,
  }
}

// ===== 1. 从依赖条目发起复核（不调取审计详情资源） =====
export function startReview(depId: number, purposes: ReviewPurpose[]): ActionResult & { reviewId?: number } {
  const dep = listRows('dep').find((row) => Number(row.id) === depId)
  if (!dep) {
    return { ok: false, message: `没有找到编号为 ${depId} 的依赖清单条目` }
  }
  if (openReviewForDep(depId)) {
    return { ok: false, message: '该依赖已有一处于受理/核对中的复核，请先完结当前复核' }
  }
  const wanted = purposes.filter((purpose) => purpose === '生产环境' || purpose === '测试环境')
  if (!wanted.length) {
    return { ok: false, message: '至少选择一个复核用途（生产环境或测试环境）' }
  }
  const state = clone(reviewState())
  state.seq += 1
  const id = state.seq
  const lines: ScopeLine[] = wanted.map((purpose, index) => ({
    id: `${id}-${index + 1}`,
    purpose,
    status: '核对中',
    lastRoundNo: null,
    decision: null,
    basis: null,
    reason: '已受理，等待调取审计详情资源后确认复核',
    alternativeAuditIds: [],
    updatedAt: nowStamp(),
  }))
  const review: LicenseReview = {
    id,
    batchNo: nextBatchNo(state.seq),
    depId,
    packageName: String(dep['包名'] ?? ''),
    packageVersion: String(dep['安装版本'] ?? ''),
    originalLicense: String(dep['许可类型'] ?? ''),
    startedAt: nowStamp(),
    status: '已受理',
    remark: '',
    lines,
    rounds: [],
    events: [],
    auditResource: null,
  }
  pushEvent(
    review,
    '受理登记',
    `从依赖清单 DEP-${String(depId).padStart(4, '0')}（${review.packageName}@${review.packageVersion}）发起复核，原许可「${review.originalLicense}」按依赖条目快照登记；用途：${wanted.join('、')}。此时尚未调取审计详情资源。`,
  )
  state.reviews.push(review)
  saveReviewState(state)
  return { ok: true, message: `复核 ${review.batchNo} 已受理，进入复核步骤后才可调取审计详情资源`, reviewId: id }
}

// ===== 2. 进入复核步骤后，浏览器显式调取审计详情资源 =====
export function loadAuditResource(reviewId: number): ActionResult {
  const state = clone(reviewState())
  const review = state.reviews.find((item) => item.id === reviewId)
  if (!review) return { ok: false, message: '没有找到该复核单' }
  const fetched = fetchAuditDetailResource(review.originalLicense)
  if (!fetched.ok || !fetched.resource) {
    pushEvent(review, '调取资源失败', fetched.message)
    saveReviewState(state)
    return { ok: false, message: fetched.message }
  }
  review.auditResource = fetched.resource
  pushEvent(review, '调取审计详情资源', `浏览器已取得资源 ${fetched.resource.resourceId}（来源 ${fetched.resource.source}），审计许可「${fetched.resource.audit.许可名称}」、范围「${fetched.resource.audit.使用范围}」、判定「${fetched.resource.audit.合规判定}」`)
  saveReviewState(state)
  return { ok: true, message: fetched.message }
}

// ===== 3. 最终确认：按该包实际适用的许可与用途逐行判定 =====
export function confirmReview(reviewId: number): ActionResult {
  const state = clone(reviewState())
  const review = state.reviews.find((item) => item.id === reviewId)
  if (!review) return { ok: false, message: '没有找到该复核单' }
  if (!review.auditResource) {
    return { ok: false, message: '尚未取得审计详情资源，不能确认复核；请先在复核页调取资源' }
  }
  const licenseRows = listRows('license')
  const openLines = review.lines.filter((line) => line.status === '核对中')
  if (!openLines.length) {
    return { ok: false, message: '该复核没有仍在核对中的申请行；如需重判请使用再次评估' }
  }
  const summaries: string[] = []
  for (const line of openLines) {
    const evaluation = evaluateLine(review.originalLicense, line.purpose, licenseRows)
    const round: ReviewRound = {
      roundNo: maxRoundNo(review) + 1,
      purpose: line.purpose,
      effectiveLicense: evaluation.effectiveLicense,
      originalLicense: review.originalLicense,
      decision: evaluation.decision,
      basis: evaluation.basis,
      alternativeAuditIds: evaluation.alternativeAuditIds,
      reason: evaluation.reason,
      triggeredBy: '确认复核',
      createdAt: nowStamp(),
    }
    review.rounds.push(round)
    line.lastRoundNo = round.roundNo
    line.decision = evaluation.decision
    line.basis = evaluation.basis
    line.alternativeAuditIds = evaluation.alternativeAuditIds
    line.reason = evaluation.reason
    line.status = evaluation.decision === '继续' ? '已完结' : '已退回'
    line.updatedAt = nowStamp()
    summaries.push(`${line.purpose}：${evaluation.decision}（第${round.roundNo}轮）`)
  }
  refreshReviewStatus(review)
  pushEvent(review, '确认复核', `按该包实际适用的许可与用途完成确认：${summaries.join('；')}`)
  saveReviewState(state)
  return { ok: true, message: `复核 ${review.batchNo} 已确认：${summaries.join('；')}` }
}

// ===== 4. 审计使用范围更正：重判同批仍在核对的申请，并给出替代依据情况 =====
export type ScopeCorrectionResult = ActionResult & {
  affectedReviews?: number
  continued?: string[]
  returned?: string[]
}

export function correctAuditScope(auditId: number, newScope: string): ScopeCorrectionResult {
  if (!VALID_SCOPES.includes(newScope)) {
    return { ok: false, message: `使用范围必须为：${VALID_SCOPES.join('、')}` }
  }
  const licenseRows = listRows('license')
  const index = licenseRows.findIndex((row) => Number(row.id) === auditId)
  if (index < 0) return { ok: false, message: `没有找到编号为 ${auditId} 的许可证审计条目` }
  const audit = licenseRows[index]
  if (String(audit.status) === '已撤回') {
    return { ok: false, message: '已撤回的审计条目不能更正使用范围' }
  }
  const oldScope = String(audit['使用范围'] ?? '')
  if (oldScope === newScope) {
    return { ok: false, message: `使用范围已是「${newScope}」，无需更正` }
  }
  const licenseName = String(audit['许可名称'] ?? '')
  const nextLicenseRows = [...licenseRows]
  nextLicenseRows[index] = { ...audit, 使用范围: newScope }
  saveRows('license', nextLicenseRows)

  // 更正后重判所有在途复核中使用该许可的申请行（同批及其他在途单）。
  const state = clone(reviewState())
  const continued: string[] = []
  const returned: string[] = []
  let affected = 0
  for (const review of state.reviews) {
    if (review.status === '已完结' || review.originalLicense !== licenseName) continue
    const openLines = review.lines.filter((line) => line.status === '核对中')
    if (!openLines.length) continue
    affected += 1
    pushEvent(review, '审计范围更正', `审计 LICE-${String(auditId).padStart(4, '0')}（${licenseName}）使用范围由「${oldScope}」更正为「${newScope}」，本单在途申请重新评估`)
    for (const line of openLines) {
      const evaluation = evaluateLine(licenseName, line.purpose, nextLicenseRows)
      const round: ReviewRound = {
        roundNo: maxRoundNo(review) + 1,
        purpose: line.purpose,
        effectiveLicense: evaluation.effectiveLicense,
        originalLicense: review.originalLicense,
        decision: evaluation.decision,
        basis: evaluation.basis,
        alternativeAuditIds: evaluation.alternativeAuditIds,
        reason: evaluation.reason,
        triggeredBy: '范围更正',
        createdAt: nowStamp(),
      }
      review.rounds.push(round)
      line.lastRoundNo = round.roundNo
      line.decision = evaluation.decision
      line.basis = evaluation.basis
      line.alternativeAuditIds = evaluation.alternativeAuditIds
      line.reason = evaluation.reason
      line.status = evaluation.decision === '继续' ? '已完结' : '已退回'
      line.updatedAt = nowStamp()
      const tag = `${review.batchNo}/${review.packageName} 的${line.purpose}申请`
      if (evaluation.decision === '继续') continued.push(tag)
      else returned.push(tag)
      pushEvent(review, '范围更正重判', `${line.purpose}申请第${round.roundNo}轮判定「${evaluation.decision}」：${evaluation.reason}`)
    }
    refreshReviewStatus(review)
  }
  saveReviewState(state)
  const parts = [`审计 LICE-${String(auditId).padStart(4, '0')} 已更正为「${newScope}」`]
  parts.push(continued.length ? `原复核可继续：${continued.join('；')}` : '没有可继续的在途申请')
  parts.push(returned.length ? `需退回：${returned.join('；')}` : '没有需退回的申请')
  return { ok: true, message: parts.join('。'), affectedReviews: affected, continued, returned }
}

// ===== 5. 退回行再次评估（依据补齐/更正后可重新判定） =====
export function reassessLine(reviewId: number, purpose: ReviewPurpose): ActionResult {
  const state = clone(reviewState())
  const review = state.reviews.find((item) => item.id === reviewId)
  if (!review) return { ok: false, message: '没有找到该复核单' }
  const line = review.lines.find((item) => item.purpose === purpose)
  if (!line) return { ok: false, message: `该复核没有${purpose}申请行` }
  if (line.status !== '已退回') {
    return { ok: false, message: `只有已退回的申请行可以再次评估，当前为「${line.status}」` }
  }
  const evaluation = evaluateLine(review.originalLicense, purpose, listRows('license'))
  const round: ReviewRound = {
    roundNo: maxRoundNo(review) + 1,
    purpose,
    effectiveLicense: evaluation.effectiveLicense,
    originalLicense: review.originalLicense,
    decision: evaluation.decision,
    basis: evaluation.basis,
    alternativeAuditIds: evaluation.alternativeAuditIds,
    reason: evaluation.reason,
    triggeredBy: '再次评估',
    createdAt: nowStamp(),
  }
  review.rounds.push(round)
  line.lastRoundNo = round.roundNo
  line.decision = evaluation.decision
  line.basis = evaluation.basis
  line.alternativeAuditIds = evaluation.alternativeAuditIds
  line.reason = evaluation.reason
  line.status = evaluation.decision === '继续' ? '已完结' : '已退回'
  line.updatedAt = nowStamp()
  refreshReviewStatus(review)
  pushEvent(review, '再次评估', `${purpose}申请第${round.roundNo}轮判定「${evaluation.decision}」：${evaluation.reason}`)
  saveReviewState(state)
  return { ok: true, message: `${purpose}申请再次评估完成：${evaluation.decision}` }
}

// ===== 6. 部署前核验：公开结果里必须能核实到已完结且依据仍有效的轮次 =====
export function verifyForDeployment(packageName: string, purpose: ReviewPurpose): ActionResult & { receipt?: DeploymentReceipt; verdict?: PublicVerdict } {
  const state = clone(reviewState())
  const candidates = state.reviews
    .filter((review) => review.packageName === packageName)
    .flatMap((review) => buildPublicVerdict(review, listRows('license')))
    .filter((verdict) => verdict.purpose === purpose)
  if (!candidates.length) {
    return { ok: false, message: `包「${packageName}」没有${purpose}用途的许可复核记录，不能作为部署依据` }
  }
  const latest = candidates[candidates.length - 1]
  if (latest.lineStatus !== '已完结' || latest.latestDecision !== '继续' || !latest.basis) {
    return { ok: false, message: `包「${packageName}」${purpose}用途最新一轮（第${latest.latestRoundNo ?? '-'}轮）未完结通过，部署核验不通过：${latest.reason}`, verdict: latest }
  }
  if (!latest.basisStillEffective) {
    return { ok: false, message: `包「${packageName}」第${latest.latestRoundNo}轮依据的审计已失效或范围不再覆盖${purpose}，请重新发起复核`, verdict: latest }
  }
  state.receiptSeq += 1
  const receipt: DeploymentReceipt = {
    receiptNo: nextReceiptNo(state.receiptSeq),
    createdAt: nowStamp(),
    packageName,
    purpose,
    reviewId: latest.reviewId,
    batchNo: latest.batchNo,
    roundNo: latest.latestRoundNo ?? 0,
    basisLicense: latest.basisLicense,
    basis: latest.basis,
    deployId: null,
    deployEnv: '',
    result: '通过',
    detail: `公开结果核实：${latest.batchNo} 第${latest.latestRoundNo}轮${purpose}范围已完结，依据 ${latest.basis.manuscript}（${latest.basis.licenseName}/${latest.basis.auditScope}）`,
  }
  state.receipts.push(receipt)
  saveReviewState(state)
  return { ok: true, message: `部署核验通过，回执 ${receipt.receiptNo}：${receipt.detail}`, receipt, verdict: latest }
}

// ===== 7. 确认部署：生效许可检查作为部署验证依据，通过后才允许确认部署 =====
export function performDeployConfirm(deployId: number, packageName: string): ActionResult & { receipt?: DeploymentReceipt } {
  const deploy = listRows('deploy').find((row) => Number(row.id) === deployId)
  if (!deploy) return { ok: false, message: `没有找到编号为 ${deployId} 的部署验证记录` }
  const env = String(deploy['部署环境'] ?? '')
  const purpose = DEPLOY_ENV_TO_PURPOSE[env]
  if (!purpose) {
    return { ok: false, message: `部署环境「${env}」需拆分为生产/测试用途分别核验，暂不能直接确认` }
  }
  const gate = verifyForDeployment(packageName, purpose)
  if (!gate.ok || !gate.receipt) return gate
  const action = runAction('deploy', deployId, '确认部署')
  if (!action.ok) return { ok: false, message: `许可核验已通过但部署确认失败：${action.message}`, receipt: gate.receipt }
  const state = clone(reviewState())
  const receipt = state.receipts.find((item) => item.receiptNo === gate.receipt!.receiptNo)
  if (receipt) {
    receipt.deployId = deployId
    receipt.deployEnv = env
  }
  // 在部署验证记录上留痕，指出本次确认依据的回执与复核轮次。
  const deployRows = listRows('deploy')
  const deployIndex = deployRows.findIndex((row) => Number(row.id) === deployId)
  if (deployIndex >= 0) {
    const current = deployRows[deployIndex]
    const stamp = `许可复核依据：${gate.receipt.receiptNo}（${gate.receipt.batchNo} 第${gate.receipt.roundNo}轮${purpose}范围，${gate.receipt.basis.manuscript}）`
    deployRows[deployIndex] = { ...current, 备注: current['备注'] ? `${String(current['备注'])}；${stamp}` : stamp }
    saveRows('deploy', deployRows)
  }
  saveReviewState(state)
  return { ok: true, message: `${action.message}。${gate.message}`, receipt: gate.receipt }
}

export function resetAllReviews(): ActionResult {
  saveReviewState({ seq: 0, receiptSeq: 0, reviews: [], receipts: [] })
  return { ok: true, message: '许可复核数据已清空' }
}

// 供视图复用：审计依据在当前时刻是否仍覆盖指定用途。
export function basisStillCovers(basis: AuditBasis, purpose: ReviewPurpose): boolean {
  const current = listRows('license').find((row) => Number(row.id) === basis.auditId)
  return !!current && auditIsEffective(current) && scopeCovers(String(current['使用范围'] ?? ''), purpose)
}
