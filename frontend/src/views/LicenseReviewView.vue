<template>
  <section class="page" data-testid="license-review-page">
    <header class="page-head">
      <div>
        <h2>许可复核（部署验证依据）</h2>
        <p class="page-desc">
          从依赖清单条目发起复核；只有进入复核步骤才在浏览器调取审计详情资源，最终确认按该包实际适用的许可与用途逐行判定。
        </p>
      </div>
      <div class="page-actions">
        <button v-if="selectedId === null" class="btn ghost" type="button" data-testid="reset-reviews" @click="resetAll">清空复核数据</button>
        <button v-if="selectedId !== null" class="btn" type="button" data-testid="back-to-list" @click="backToList">返回复核列表</button>
      </div>
    </header>

    <!-- ============ 列表页 ============ -->
    <template v-if="selectedId === null">
      <div class="stat-row">
        <article class="stat-card"><span class="stat-label">复核批次</span><strong class="stat-value">{{ stats.total }}</strong></article>
        <article class="stat-card"><span class="stat-label">已受理</span><strong class="stat-value">{{ stats.accepted }}</strong></article>
        <article class="stat-card"><span class="stat-label">核对中</span><strong class="stat-value">{{ stats.checking }}</strong></article>
        <article class="stat-card"><span class="stat-label">已完结</span><strong class="stat-value">{{ stats.concluded }}</strong></article>
        <article class="stat-card"><span class="stat-label">在途申请行</span><strong class="stat-value">{{ stats.openLines }}</strong></article>
        <article class="stat-card"><span class="stat-label">已退回申请行</span><strong class="stat-value">{{ stats.returnedLines }}</strong></article>
        <article class="stat-card"><span class="stat-label">部署核验回执</span><strong class="stat-value">{{ stats.receipts }}</strong></article>
      </div>

      <div class="table-scroll">
        <table class="data-table" data-testid="review-list-table">
          <thead>
            <tr>
              <th>批次号</th><th>依赖对象</th><th>原许可（快照）</th><th>申请用途</th><th>状态</th><th>最近轮次</th><th>发起时刻</th><th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="review in reviews" :key="review.id" :data-testid="`review-row-${review.id}`" :data-status="review.status">
              <td class="mono">{{ review.batchNo }}</td>
              <td>
                <RouterLink :to="`/dep`" class="link" data-testid="dep-source-link">
                  {{ review.packageName }}@{{ review.packageVersion }}
                </RouterLink>
                <div class="sub-text">依赖条目 DEP-{{ String(review.depId).padStart(4, '0') }}</div>
              </td>
              <td>{{ review.originalLicense }}</td>
              <td>
                <span v-for="line in review.lines" :key="line.id" class="badge" :class="lineBadgeClass(line.status)">
                  {{ line.purpose }}·{{ line.status }}
                </span>
              </td>
              <td><span class="badge" :class="reviewBadgeClass(review.status)">{{ review.status }}</span></td>
              <td>{{ review.rounds.length ? `第 ${review.rounds[review.rounds.length - 1].roundNo} 轮` : '未评估' }}</td>
              <td class="mono sub-text">{{ formatTime(review.startedAt) }}</td>
              <td class="row-actions">
                <button class="link" type="button" :data-testid="`open-review-${review.id}`" @click="openDetail(review.id)">进入复核</button>
              </td>
            </tr>
            <tr v-if="!reviews.length">
              <td colspan="8" class="empty-state">暂无复核批次，请到「依赖清单」从具体依赖条目发起许可复核</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h3 class="section-title" data-testid="public-results-title">公开结果（接收人核实区）</h3>
      <p class="page-desc">下一次确认部署时，接收人在此核实完结的是哪一轮生产范围；测试记录按其实际适用的范围办理。</p>
      <div class="table-scroll">
        <table class="data-table" data-testid="public-verdicts-table">
          <thead>
            <tr>
              <th>包名</th><th>用途范围</th><th>批次</th><th>最新轮次</th><th>结论</th><th>适用许可</th><th>审计依据</th><th>依据当前是否仍有效</th><th>完结时刻</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(verdict, index) in publicVerdicts" :key="`${verdict.reviewId}-${verdict.purpose}`" :data-testid="`public-verdict-${index}`">
              <td>{{ verdict.packageName }}</td>
              <td>{{ verdict.purpose }}</td>
              <td class="mono">{{ verdict.batchNo }}</td>
              <td>{{ verdict.latestRoundNo ? `第 ${verdict.latestRoundNo} 轮` : '—' }}</td>
              <td>
                <span v-if="verdict.latestDecision" class="badge" :class="verdict.latestDecision === '继续' ? 'badge-green' : 'badge-red'">
                  {{ verdict.lineStatus }}·{{ verdict.latestDecision }}
                </span>
                <span v-else class="badge badge-gray">{{ verdict.lineStatus }}</span>
              </td>
              <td>{{ verdict.basisLicense || '—' }}</td>
              <td class="sub-text">{{ verdict.basis ? `${verdict.basis.manuscript}（${verdict.basis.auditScope}/${verdict.basis.compliance}）` : '无有效依据' }}</td>
              <td>
                <span v-if="verdict.lineStatus === '已完结'" class="badge" :class="verdict.basisStillEffective ? 'badge-green' : 'badge-red'" data-testid="basis-effective">
                  {{ verdict.basisStillEffective ? '仍有效' : '已失效/范围不再覆盖' }}
                </span>
                <span v-else class="badge badge-gray">未完结</span>
              </td>
              <td class="mono sub-text">{{ verdict.concludedAt ? formatTime(verdict.concludedAt) : '—' }}</td>
            </tr>
            <tr v-if="!publicVerdicts.length">
              <td colspan="9" class="empty-state">暂无公开结果</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h3 class="section-title">部署核验回执</h3>
      <div class="table-scroll">
        <table class="data-table" data-testid="receipts-table">
          <thead>
            <tr><th>回执号</th><th>包名</th><th>用途</th><th>复核批次/轮次</th><th>依据</th><th>关联部署</th><th>时刻</th></tr>
          </thead>
          <tbody>
            <tr v-for="receipt in receipts" :key="receipt.receiptNo" :data-testid="`receipt-${receipt.receiptNo}`">
              <td class="mono">{{ receipt.receiptNo }}</td>
              <td>{{ receipt.packageName }}</td>
              <td>{{ receipt.purpose }}</td>
              <td class="mono">{{ receipt.batchNo }} / 第{{ receipt.roundNo }}轮</td>
              <td class="sub-text">{{ receipt.basis.manuscript }}（{{ receipt.basisLicense }}/{{ receipt.basis.auditScope }}）</td>
              <td>{{ receipt.deployId ? `DEPL-${String(receipt.deployId).padStart(4, '0')}（${receipt.deployEnv}）` : '部署前核验，未绑定确认' }}</td>
              <td class="mono sub-text">{{ formatTime(receipt.createdAt) }}</td>
            </tr>
            <tr v-if="!receipts.length">
              <td colspan="7" class="empty-state">暂无部署核验回执；在「部署验证」页确认部署时会先做许可核验</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <!-- ============ 详情页 ============ -->
    <template v-else-if="review">
      <div class="detail-grid">
        <article class="panel">
          <h3 class="section-title">复核对象（来自依赖清单真实条目，只读快照）</h3>
          <dl class="kv-list">
            <div><dt>批次号</dt><dd class="mono">{{ review.batchNo }}</dd></div>
            <div><dt>依赖条目</dt><dd>DEP-{{ String(review.depId).padStart(4, '0') }}（{{ review.packageName }}@{{ review.packageVersion }}）</dd></div>
            <div><dt>原许可</dt><dd><strong data-testid="original-license">{{ review.originalLicense }}</strong></dd></div>
            <div><dt>复核状态</dt><dd><span class="badge" :class="reviewBadgeClass(review.status)">{{ review.status }}</span></dd></div>
            <div><dt>发起时刻</dt><dd class="mono sub-text">{{ formatTime(review.startedAt) }}</dd></div>
          </dl>
          <p class="page-desc">返回依赖清单后可核对该包原许可：复核全程不改写依赖条目本身。</p>
          <RouterLink class="btn" :to="`/dep`" data-testid="back-to-dep">返回依赖清单核对原许可</RouterLink>
        </article>

        <article class="panel">
          <h3 class="section-title">审计详情资源（进入本步骤才调取）</h3>
          <template v-if="review.auditResource">
            <dl class="kv-list" data-testid="audit-resource-box">
              <div><dt>资源编号</dt><dd class="mono">{{ review.auditResource.resourceId }}</dd></div>
              <div><dt>来源</dt><dd class="mono">{{ review.auditResource.source }}</dd></div>
              <div><dt>调取时刻</dt><dd class="mono sub-text">{{ formatTime(review.auditResource.fetchedAt) }}</dd></div>
              <div><dt>许可名称</dt><dd>{{ review.auditResource.audit.许可名称 }}</dd></div>
              <div><dt>使用范围</dt><dd>{{ review.auditResource.audit.使用范围 }}</dd></div>
              <div><dt>合规判定</dt><dd>{{ review.auditResource.audit.合规判定 }}（{{ review.auditResource.audit.status }}）</dd></div>
              <div><dt>审计条目</dt><dd>{{ review.auditResource.audit.稿件标识 }}，登记 {{ review.auditResource.audit.登记日期 }}</dd></div>
            </dl>
            <p class="sub-text">资源内匹配到 {{ review.auditResource.matchedDependencies.length }} 条同许可依赖。</p>
          </template>
          <template v-else>
            <p class="page-desc" data-testid="audit-resource-empty">尚未调取资源——发起复核时不会预取，点击下面按钮才在浏览器取得审计详情。</p>
          </template>
          <div class="page-actions">
            <button class="btn primary" type="button" data-testid="fetch-audit-resource" @click="fetchResource">
              {{ review.auditResource ? '重新调取审计详情资源' : '调取审计详情资源' }}
            </button>
            <button
              class="btn primary"
              type="button"
              data-testid="confirm-review"
              :disabled="!hasOpenLines || !review.auditResource"
              @click="confirmReview"
            >
              最终确认复核（按实际适用许可与用途）
            </button>
          </div>
        </article>
      </div>

      <h3 class="section-title">同批申请行（生产/测试分开判定）</h3>
      <div class="table-scroll">
        <table class="data-table" data-testid="scope-lines-table">
          <thead>
            <tr><th>用途</th><th>状态</th><th>最近轮次</th><th>结论</th><th>实际适用许可</th><th>审计依据</th><th>其他有效依据</th><th>判定说明</th><th>操作</th></tr>
          </thead>
          <tbody>
            <tr v-for="line in review.lines" :key="line.id" :data-testid="`scope-line-${line.purpose}`">
              <td>{{ line.purpose }}</td>
              <td><span class="badge" :class="lineBadgeClass(line.status)">{{ line.status }}</span></td>
              <td>{{ line.lastRoundNo ? `第 ${line.lastRoundNo} 轮` : '未评估' }}</td>
              <td>
                <span v-if="line.decision" class="badge" :class="line.decision === '继续' ? 'badge-green' : 'badge-red'">{{ line.decision }}</span>
                <span v-else class="badge badge-gray">待判定</span>
              </td>
              <td>{{ line.basis ? line.basis.licenseName : review.originalLicense }}</td>
              <td class="sub-text">{{ line.basis ? `${line.basis.manuscript}（${line.basis.auditScope}/${line.basis.compliance}）` : '无' }}</td>
              <td class="sub-text">
                <span v-if="line.alternativeAuditIds.length">{{ line.alternativeAuditIds.map(auditCode).join('、') }}（范围不覆盖本用途）</span>
                <span v-else>无</span>
              </td>
              <td class="reason-cell">{{ line.reason }}</td>
              <td class="row-actions">
                <button
                  v-if="line.status === '已退回'"
                  class="link"
                  type="button"
                  :data-testid="`reassess-${line.purpose}`"
                  @click="reassess(line.purpose)"
                >
                  再次评估
                </button>
                <span v-else class="sub-text">—</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="detail-grid">
        <article class="panel">
          <h3 class="section-title">评估轮次留痕</h3>
          <ul class="round-list" data-testid="rounds-list">
            <li v-for="round in review.rounds" :key="`${round.roundNo}-${round.purpose}`" :data-testid="`round-${round.roundNo}-${round.purpose}`">
              <div>
                <strong>第 {{ round.roundNo }} 轮 · {{ round.purpose }} · {{ round.triggeredBy }}</strong>
                <span class="badge" :class="round.decision === '继续' ? 'badge-green' : 'badge-red'">{{ round.decision }}</span>
              </div>
              <p class="sub-text">
                原许可「{{ round.originalLicense }}」→ 实际适用「{{ round.effectiveLicense }}」；
                依据：{{ round.basis ? `${round.basis.manuscript}（${round.basis.auditScope}）` : '无有效依据' }}
              </p>
              <p class="reason-cell">{{ round.reason }}</p>
              <time class="mono sub-text">{{ formatTime(round.createdAt) }}</time>
            </li>
            <li v-if="!review.rounds.length" class="empty-state">尚未产生评估轮次</li>
          </ul>
        </article>

        <article class="panel">
          <h3 class="section-title">审计使用范围更正</h3>
          <p class="page-desc">把该包原许可对应审计的范围更正（如生产环境→测试环境）后，同批仍在核对的生产申请会立即重判，明确能否继续、退回哪部分、有无其他有效依据。</p>
          <form class="inline-form" @submit.prevent="applyCorrection">
            <label class="create-field">
              <span>许可证审计条目</span>
              <select v-model="correctionAuditId" data-testid="correction-audit-select">
                <option value="" disabled>选择审计条目</option>
                <option v-for="audit in licenseRows" :key="Number(audit.id)" :value="Number(audit.id)">
                  {{ audit['稿件标识'] }}｜{{ audit['许可名称'] }}｜当前范围「{{ audit['使用范围'] }}」｜{{ audit.status }}
                </option>
              </select>
            </label>
            <label class="create-field">
              <span>更正后使用范围</span>
              <select v-model="correctionScope" data-testid="correction-scope-select">
                <option v-for="scope in scopeOptions" :key="scope" :value="scope">{{ scope }}</option>
              </select>
            </label>
            <button class="btn primary" type="submit" data-testid="apply-correction" :disabled="!correctionAuditId || !correctionScope">执行范围更正并重判在途申请</button>
          </form>
          <div v-if="lastCorrection" class="correction-result" data-testid="correction-result">
            <p>{{ lastCorrection.message }}</p>
          </div>
        </article>
      </div>

      <article class="panel">
        <h3 class="section-title">复核事件时间线</h3>
        <ul class="event-list" data-testid="event-list">
          <li v-for="(event, index) in review.events" :key="index">
            <time class="mono sub-text">{{ formatTime(event.at) }}</time>
            <strong>{{ event.type }}</strong>
            <span class="reason-cell">{{ event.detail }}</span>
          </li>
        </ul>
      </article>
    </template>

    <footer class="page-foot">
      <span v-if="message" :class="messageOk ? '' : 'error-text'" data-testid="review-message">{{ message }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'

import { listRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import type { LicenseReview, PublicVerdict, DeploymentReceipt, ReviewPurpose } from '@/data/review-types'
import {
  confirmReview as confirmReviewApi,
  correctAuditScope,
  getReview,
  listPublicVerdicts,
  listReceipts,
  listReviews,
  loadAuditResource,
  reassessLine,
  resetAllReviews,
  reviewStats,
} from '@/api/license-review-service'

const props = defineProps<{ id?: string }>()
const router = useRouter()

const selectedId = ref<number | null>(props.id ? Number(props.id) : null)
const reviews = ref<LicenseReview[]>([])
const publicVerdicts = ref<PublicVerdict[]>([])
const receipts = ref<DeploymentReceipt[]>([])
const licenseRows = ref<EntryRow[]>([])
const message = ref('')
const messageOk = ref(true)
const correctionAuditId = ref<number | ''>('')
const correctionScope = ref('')
const lastCorrection = ref<{ message: string } | null>(null)
const scopeOptions = ['生产环境', '开发环境', '测试环境', '全环境']

const stats = computed(() => reviewStats())
const review = computed(() => (selectedId.value === null ? undefined : getReview(selectedId.value)))
const hasOpenLines = computed(() => !!review.value?.lines.some((line) => line.status === '核对中'))

function refresh(): void {
  reviews.value = listReviews()
  publicVerdicts.value = listPublicVerdicts()
  receipts.value = listReceipts()
  licenseRows.value = listRows('license').filter((row) => row.status !== '已撤回')
}

function notify(ok: boolean, text: string): void {
  messageOk.value = ok
  message.value = text
}

function formatTime(iso: string): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('zh-CN', { hour12: false })
}

function auditCode(id: number): string {
  return `LICE-${String(id).padStart(4, '0')}`
}

function reviewBadgeClass(status: string): string {
  if (status === '已完结') return 'badge-green'
  if (status === '核对中') return 'badge-blue'
  return 'badge-yellow'
}

function lineBadgeClass(status: string): string {
  if (status === '已完结') return 'badge-green'
  if (status === '已退回') return 'badge-red'
  return 'badge-blue'
}

function openDetail(id: number): void {
  selectedId.value = id
  router.push(`/license-review/${id}`)
  refresh()
}

function backToList(): void {
  selectedId.value = null
  router.push('/license-review')
  refresh()
}

function fetchResource(): void {
  if (selectedId.value === null) return
  const result = loadAuditResource(selectedId.value)
  notify(result.ok, result.message)
  refresh()
}

function confirmReview(): void {
  if (selectedId.value === null) return
  const result = confirmReviewApi(selectedId.value)
  notify(result.ok, result.message)
  refresh()
}

function reassess(purpose: ReviewPurpose): void {
  if (selectedId.value === null) return
  const result = reassessLine(selectedId.value, purpose)
  notify(result.ok, result.message)
  refresh()
}

function applyCorrection(): void {
  if (!correctionAuditId.value) return
  const result = correctAuditScope(Number(correctionAuditId.value), correctionScope.value)
  notify(result.ok, result.message)
  lastCorrection.value = { message: result.message }
  correctionAuditId.value = ''
  correctionScope.value = ''
  refresh()
}

function resetAll(): void {
  const result = resetAllReviews()
  notify(result.ok, result.message)
  refresh()
}

watch(
  () => props.id,
  (value) => {
    selectedId.value = value ? Number(value) : null
    refresh()
  },
)

refresh()
</script>

<style scoped>
.section-title { font-size: 16px; margin: 22px 0 10px; }
.sub-text { font-size: 12px; color: var(--muted); }
.detail-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 14px; margin: 12px 0; }
.panel { background: #fff; border: 1px solid var(--border); border-radius: 10px; padding: 16px; }
.kv-list { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 14px; margin: 0 0 12px; }
.kv-list dt { font-size: 12px; color: var(--muted); }
.kv-list dd { margin: 2px 0 0; font-size: 14px; }
.badge { margin-right: 4px; }
.inline-form { display: flex; flex-direction: column; gap: 10px; }
.inline-form select { padding: 8px; border: 1px solid #9eafa4; border-radius: 6px; font: inherit; }
.correction-result { margin-top: 12px; padding: 10px; background: #fef3c7; border-radius: 8px; font-size: 13px; color: #92400e; }
.round-list, .event-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.round-list li { border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; }
.round-list li > div { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.event-list li { display: grid; grid-template-columns: 170px 90px 1fr; gap: 10px; border-bottom: 1px solid #f0f2f5; padding-bottom: 8px; font-size: 13px; }
.reason-cell { font-size: 12px; color: #334155; margin: 4px 0 0; }
</style>
