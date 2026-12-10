/* 许可复核端到端场景验证（node 环境，localStorage/window 垫片）。
 * 运行：npx esbuild scripts/review-e2e.ts --bundle --platform=node --format=esm --tsconfig=tsconfig.json --outfile=/tmp/review-e2e.mjs && node /tmp/review-e2e.mjs
 */

// 浏览器垫片：模块在函数调用时才访问 window/localStorage，先装好再调服务。
const mem = new Map<string, string>()
const localStorageShim = {
  getItem: (key: string) => (mem.has(key) ? mem.get(key)! : null),
  setItem: (key: string, value: string) => { mem.set(key, String(value)) },
  removeItem: (key: string) => { mem.delete(key) },
  clear: () => mem.clear(),
}
;(globalThis as unknown as { window: unknown }).window = { localStorage: localStorageShim }
;(globalThis as unknown as { localStorage: unknown }).localStorage = localStorageShim

import { listRows, saveRows } from '@/data/local-store'
import { resetReviewState } from '@/data/review-store'
import {
  confirmReview,
  correctAuditScope,
  getReview,
  listPublicVerdicts,
  listReceipts,
  loadAuditResource,
  performDeployConfirm,
  reassessLine,
  startReview,
  verifyForDeployment,
} from '@/api/license-review-service'

let failures = 0
function check(name: string, cond: boolean, extra = '') {
  if (cond) {
    console.log(`  ✓ ${name}`)
  } else {
    failures += 1
    console.error(`  ✗ ${name} ${extra}`)
  }
}

// 场景 A：受理后、最终确认前，审计范围由生产更正为仅测试；同批在途申请立即重判。
function scenarioA() {
  console.log('\n[场景A] 受理在先，审计范围更正（生产→测试），同批在途申请重判')
  resetReviewState()
  const dep = listRows('dep').find((r) => Number(r.id) === 3)! // vue / MIT
  check('发起对象是 vue@3.5.13 原许可 MIT', String(dep['包名']) === 'vue' && String(dep['许可类型']) === 'MIT')

  const started = startReview(3, ['生产环境', '测试环境'])
  check('复核受理成功', started.ok, started.message)
  const reviewId = started.reviewId!
  const created = getReview(reviewId)!
  check('受理时未调取审计详情资源（懒加载）', created.auditResource === null)
  check('两条申请行均处于核对中', created.lines.every((l) => l.status === '核对中'))

  // 进入复核步骤才调取资源
  const fetched = loadAuditResource(reviewId)
  check('调取审计详情资源成功', fetched.ok, fetched.message)
  check('资源来源指向 LICE-0001', getReview(reviewId)!.auditResource!.source === 'license/LICE-0001')
  check('资源含匹配依赖列表', getReview(reviewId)!.auditResource!.matchedDependencies.some((d) => d.包名 === 'vue'))

  // 未确认前先更正：MIT 审计（id=1）生产环境 -> 测试环境
  const correction = correctAuditScope(1, '测试环境')
  check('范围更正成功', correction.ok, correction.message)
  const after = getReview(reviewId)!
  const prodLine = after.lines.find((l) => l.purpose === '生产环境')!
  const testLine = after.lines.find((l) => l.purpose === '测试环境')!
  check('生产申请被退回', prodLine.status === '已退回' && prodLine.decision === '退回')
  check('退回说明指出无覆盖生产的有效依据', prodLine.reason.includes('退回'))
  check('记录了其他有效依据（LICE-0001 仍有效但仅覆盖测试）', prodLine.alternativeAuditIds.includes(1))
  check('测试申请按实际适用范围继续并完结', testLine.status === '已完结' && testLine.decision === '继续')
  check('重判轮次标记为范围更正触发', after.rounds.every((r) => r.triggeredBy === '范围更正'))
  check('整单因无在途行而完结', after.status === '已完结')

  // 公开结果
  const verdicts = listPublicVerdicts().filter((v) => v.reviewId === reviewId)
  const prodVerdict = verdicts.find((v) => v.purpose === '生产环境')!
  const testVerdict = verdicts.find((v) => v.purpose === '测试环境')!
  check('公开结果：生产范围显示退回轮次', prodVerdict.latestDecision === '退回' && prodVerdict.lineStatus === '已退回')
  check('公开结果：测试范围完结轮次依据仍有效', testVerdict.basisStillEffective === true && testVerdict.latestDecision === '继续')

  // 部署核验
  const gateProd = verifyForDeployment('vue', '生产环境')
  check('生产部署核验被拦截', !gateProd.ok && gateProd.message.includes('未完结通过'))
  const gateTest = verifyForDeployment('vue', '测试环境')
  check('测试部署核验通过并出具回执', gateTest.ok && !!gateTest.receipt)
  check('回执指明完结轮次与依据', gateTest.ok && gateTest.receipt!.roundNo === testVerdict.latestRoundNo)

  // 依赖条目原许可未被复核流程改写
  const depAgain = listRows('dep').find((r) => Number(r.id) === 3)!
  check('依赖清单真实对象原许可保持 MIT', String(depAgain['许可类型']) === 'MIT')
}

// 场景 B：先确认完结一轮生产范围，之后审计才被更正；公开结果须能区分轮次有效性。
function scenarioB() {
  console.log('\n[场景B] 已完结一轮生产范围后审计被更正；接收人核实轮次，再发新复核')
  resetReviewState()
  // 还原审计 1 为生产环境
  const licenseRows = listRows('license')
  const idx = licenseRows.findIndex((r) => Number(r.id) === 1)
  saveRows('license', licenseRows.map((r, i) => (i === idx ? { ...r, 使用范围: '生产环境' } : r)))

  const started = startReview(3, ['生产环境', '测试环境'])
  const reviewId = started.reviewId!
  loadAuditResource(reviewId)
  const confirmed = confirmReview(reviewId)
  // 种子里 LICE-0001 范围为生产环境：覆盖生产、不覆盖测试，这正是按「实际适用范围」逐行判定。
  check('首次确认：生产继续、测试因无覆盖依据退回', confirmed.ok
    && getReview(reviewId)!.lines.find((l) => l.purpose === '生产环境')!.decision === '继续'
    && getReview(reviewId)!.lines.find((l) => l.purpose === '测试环境')!.decision === '退回', confirmed.message)
  const firstRoundNo = getReview(reviewId)!.rounds.find((r) => r.purpose === '生产环境')!.roundNo

  // 之后审计更正为仅测试
  correctAuditScope(1, '测试环境')
  const old = getReview(reviewId)!
  check('已完结单不被更正动作改写（历史轮次保留）', old.rounds.some((r) => r.roundNo === firstRoundNo && r.decision === '继续'))
  const verdict = listPublicVerdicts().find((v) => v.reviewId === reviewId && v.purpose === '生产环境')!
  check('公开结果可核实完结的是第几轮生产范围', verdict.latestRoundNo === firstRoundNo)
  check('该轮依据被标记为已失效/范围不再覆盖', verdict.basisStillEffective === false)
  const blocked = verifyForDeployment('vue', '生产环境')
  check('下一次生产部署确认被拦截并要求重新复核', !blocked.ok && blocked.message.includes('已失效'))

  // 接收人发起新复核
  const second = startReview(3, ['生产环境', '测试环境'])
  check('旧单完结后允许发起新一轮复核', second.ok)
  const secondId = second.reviewId!
  loadAuditResource(secondId)
  confirmReview(secondId)
  const fresh = getReview(secondId)!
  check('新复核：生产申请退回', fresh.lines.find((l) => l.purpose === '生产环境')!.status === '已退回')
  check('新复核：测试申请继续完结', fresh.lines.find((l) => l.purpose === '测试环境')!.decision === '继续')

  // 补齐另一有效生产依据后，退回行经再次评估恢复
  const rows = listRows('license')
  const newAudit = {
    id: Math.max(...rows.map((r) => Number(r.id))) + 1, status: '已确认', pending: false, abnormal: false,
    许可名称: 'MIT', 使用范围: '全环境', 合规判定: '合规', 稿件标识: 'LICE-0099', 经手编辑: '赵强',
    登记日期: '2025-12-10', 备注: '补充的全环境有效依据',
  }
  saveRows('license', [...rows, newAudit])
  const reassessed = reassessLine(secondId, '生产环境')
  check('补齐有效依据后再次评估通过', reassessed.ok && getReview(secondId)!.lines.find((l) => l.purpose === '生产环境')!.decision === '继续', reassessed.message)
  const reGate = verifyForDeployment('vue', '生产环境')
  check('生产核验恢复通过且指向最新轮次', reGate.ok && reGate.receipt!.roundNo === getReview(secondId)!.lines.find((l) => l.purpose === '生产环境')!.lastRoundNo)
}

// 场景 C：确认部署把生效许可检查作为前置依据，测试记录按测试范围办理。
function scenarioC() {
  console.log('\n[场景C] 部署验证：许可核验通过后才确认部署并留痕')
  resetReviewState()
  const rows = listRows('license').filter((r) => String(r['稿件标识']) !== 'LICE-0099')
  saveRows('license', rows.map((r) => (Number(r.id) === 1 ? { ...r, 使用范围: '测试环境' } : r)))

  // 无复核直接确认部署 -> 拦截
  const noReview = performDeployConfirm(3, 'vue') // DEPL-0003 测试环境
  check('无复核记录时确认部署被拦截', !noReview.ok && noReview.message.includes('没有'))

  const started = startReview(3, ['生产环境', '测试环境'])
  const reviewId = started.reviewId!
  const noResource = confirmReview(reviewId)
  check('未调取审计资源不能最终确认', !noResource.ok && noResource.message.includes('审计详情资源'))
  loadAuditResource(reviewId)
  confirmReview(reviewId)

  // 测试环境部署（DEPL-0003）依据测试范围完结轮次确认
  const testDeploy = performDeployConfirm(3, 'vue')
  check('测试环境确认部署成功', testDeploy.ok, testDeploy.message)
  const deployRow = listRows('deploy').find((r) => Number(r.id) === 3)!
  check('部署记录状态已确认', String(deployRow.status) === '已确认')
  check('部署备注留痕复核回执与轮次', String(deployRow['备注']).includes('许可复核依据') && String(deployRow['备注']).includes('LR-RCPT'))
  const receipt = listReceipts().find((r) => r.deployId === 3)!
  check('回执绑定部署记录与测试用途', receipt && receipt.purpose === '测试环境' && receipt.deployEnv === '测试环境')

  // 生产环境部署（DEPL-0001）因生产范围退回而无法确认
  const prodDeploy = performDeployConfirm(1, 'vue')
  check('生产环境确认部署被许可核验拦截', !prodDeploy.ok)
  const prodRow = listRows('deploy').find((r) => Number(r.id) === 1)!
  check('生产部署记录未被改写', String(prodRow.status) === '已确认' && !String(prodRow['备注'] ?? '').includes('LR-RCPT'))
}

scenarioA()
scenarioB()
scenarioC()

console.log(failures === 0 ? '\n全部场景通过 ✅' : `\n${failures} 项断言失败 ❌`)
process.exit(failures === 0 ? 0 : 1)
