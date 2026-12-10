/** 许可复核（部署复核）领域的记录类型。数据独立于通用模块，持久化在专用 localStorage 键里。 */

// 复核只回答两类部署用途：生产范围与测试范围。
export type ReviewPurpose = '生产环境' | '测试环境'

export type LineStatus = '核对中' | '已完结' | '已退回'
export type LineDecision = '继续' | '退回'
export type ReviewStatus = '已受理' | '核对中' | '已完结'
export type RoundTrigger = '受理登记' | '确认复核' | '范围更正' | '再次评估'

// 一条有效审计依据的快照，取自许可证审计模块的真实条目。
export type AuditBasis = {
  auditId: number
  manuscript: string
  licenseName: string
  auditScope: string
  compliance: string
}

// 同一批复核里按用途拆开的申请行（生产申请 / 测试申请）。
export type ScopeLine = {
  id: string
  purpose: ReviewPurpose
  status: LineStatus
  lastRoundNo: number | null
  decision: LineDecision | null
  basis: AuditBasis | null
  reason: string
  alternativeAuditIds: number[]
  updatedAt: string
}

// 每一轮评估都留痕：更正后能看出是哪一轮、对哪个用途、依据什么审计做的判定。
export type ReviewRound = {
  roundNo: number
  purpose: ReviewPurpose
  effectiveLicense: string
  originalLicense: string
  decision: LineDecision
  basis: AuditBasis | null
  alternativeAuditIds: number[]
  reason: string
  triggeredBy: RoundTrigger
  createdAt: string
}

export type ReviewEvent = {
  at: string
  type: string
  detail: string
}

// 进入复核步骤后才由浏览器调取的审计详情资源。
export type AuditDetailResource = {
  resourceId: string
  source: string
  fetchedAt: string
  audit: {
    id: number
    许可名称: string
    使用范围: string
    合规判定: string
    status: string
    稿件标识: string
    经手编辑: string
    登记日期: string
    备注: string
  }
  matchedDependencies: {
    id: number
    包名: string
    安装版本: string
    许可类型: string
    status: string
  }[]
}

export type LicenseReview = {
  id: number
  batchNo: string
  depId: number
  packageName: string
  packageVersion: string
  // 发起时从依赖条目快照的原许可，依赖列表页上的真实对象不会被复核流程改写。
  originalLicense: string
  startedAt: string
  status: ReviewStatus
  remark: string
  lines: ScopeLine[]
  rounds: ReviewRound[]
  events: ReviewEvent[]
  auditResource: AuditDetailResource | null
}

export type DeploymentReceipt = {
  receiptNo: string
  createdAt: string
  packageName: string
  purpose: ReviewPurpose
  reviewId: number
  batchNo: string
  roundNo: number
  basisLicense: string
  basis: AuditBasis
  deployId: number | null
  deployEnv: string
  result: '通过'
  detail: string
}

export type ReviewStoreState = {
  seq: number
  receiptSeq: number
  reviews: LicenseReview[]
  receipts: DeploymentReceipt[]
}

// 公开结果里每个「包 + 用途」对外可核实的结论。
export type PublicVerdict = {
  packageName: string
  purpose: ReviewPurpose
  reviewId: number
  batchNo: string
  lineStatus: LineStatus
  latestRoundNo: number | null
  latestDecision: LineDecision | null
  basisLicense: string
  basis: AuditBasis | null
  reason: string
  concludedAt: string | null
  // 历史上曾完结的轮次即使依据后被更正，仍保留在公开结果里可追溯。
  basisStillEffective: boolean
}
