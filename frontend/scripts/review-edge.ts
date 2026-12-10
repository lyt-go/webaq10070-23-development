/* 边界场景：资源调取失败、无覆盖依据、多审计择新、重复发起拦截。 */
const mem = new Map<string, string>()
const ls = {
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k: string, v: string) => mem.set(k, String(v)),
  removeItem: (k: string) => mem.delete(k),
  clear: () => mem.clear(),
}
;(globalThis as unknown as { window: unknown }).window = { localStorage: ls }
;(globalThis as unknown as { localStorage: unknown }).localStorage = ls

import { listRows, saveRows } from '@/data/local-store'
import { resetReviewState } from '@/data/review-store'
import { fetchAuditDetailResource } from '@/api/audit-resource'
import { startReview, loadAuditResource, confirmReview, getReview } from '@/api/license-review-service'

let failures = 0
const check = (name: string, cond: boolean, extra = '') => { cond ? console.log(`  ✓ ${name}`) : (failures++, console.error(`  ✗ ${name} ${extra}`)) }

// 1. 无审计的许可：资源调取失败，复核无法确认
resetReviewState()
const depRows = listRows('dep')
saveRows('dep', [...depRows, {
  id: 99, status: '草稿', pending: true, abnormal: false,
  包名: 'weird-lib', 安装版本: '1.0.0', 许可类型: 'UNLICENSED',
  稿件标识: 'DEP-0099', 经手编辑: '李明', 登记日期: '2025-12-10', 备注: '无审计依据的包',
}])
const started = startReview(99, ['生产环境'])
check('无审计许可也可受理（资源延迟到复核步骤）', started.ok)
const id = started.reviewId!
const fetched = loadAuditResource(id)
check('调取资源失败并给出原因', !fetched.ok && fetched.message.includes('没有取得'))
const confirmed = confirmReview(id)
check('无资源时确认被拒绝', !confirmed.ok && confirmed.message.includes('审计详情资源'))

// 2. 重复发起拦截
const dup = startReview(99, ['生产环境'])
check('在途复核未完结时禁止重复发起', !dup.ok && dup.message.includes('已'))

// 3. 多审计择新：同许可两条有效审计，资源取 id 最大者
const licenseRows = listRows('license')
const baseId = Math.max(...licenseRows.map((r) => Number(r.id)))
saveRows('license', [...licenseRows, {
  id: baseId + 1, status: '已确认', pending: false, abnormal: false,
  许可名称: 'MIT', 使用范围: '全环境', 合规判定: '合规',
  稿件标识: 'LICE-0100', 经手编辑: '王芳', 登记日期: '2025-12-09', 备注: '更新的MIT审计',
}])
const res = fetchAuditDetailResource('MIT')
check('多审计时资源取最新条目', res.ok && res.resource!.audit.稿件标识 === 'LICE-0100')
check('资源包含同许可全部依赖', res.ok && res.resource!.matchedDependencies.some((d) => d.包名 === 'vue'))

// 4. 全环境审计覆盖两类用途（清空在途单后再发起，避免与第 1 步的在途复核冲突）
resetReviewState()
const r2 = startReview(3, ['生产环境', '测试环境'])
check('清空在途单后可对 vue 发起复核', r2.ok)
loadAuditResource(r2.reviewId!)
confirmReview(r2.reviewId!)
const review = getReview(r2.reviewId!)
check('全环境依据下生产/测试均继续', review!.lines.every((l) => l.decision === '继续'))
check('依据指向最新全环境审计 LICE-0100', review!.lines.every((l) => l.basis?.manuscript === 'LICE-0100'))

console.log(failures === 0 ? '\n边界场景全部通过 ✅' : `\n${failures} 项失败 ❌`)
process.exit(failures === 0 ? 0 : 1)
