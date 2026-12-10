<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export-csv" type="button" @click="exportRows">
          导出CSV清单
        </button>
        <button class="btn" data-testid="export-json" type="button" @click="exportJSON">
          导出JSON
        </button>
        <button class="btn" data-testid="batch-confirm" type="button" @click="batchConfirmAll" :disabled="batchPending === 0">
          批量确认({{ batchPending }})
        </button>
        <button class="btn ghost" data-testid="batch-rollback" type="button" @click="batchRollbackAll" :disabled="confirmedCount === 0">
          批量撤回({{ confirmedCount }})
        </button>
      </div>
    </header>

    <details class="cross-module-panel" v-if="crossModuleData.length">
      <summary>跨模块关联数据</summary>
      <ul class="cross-list">
        <li v-for="item in crossModuleData" :key="item.label">
          <strong>{{ item.label }}</strong>：{{ item.value }}
        </li>
      </ul>
    </details>

    <!-- 依赖清单：许可复核入口与复核状态，依赖条目本身保持为可核对的真实对象 -->
    <section v-if="meta.key === 'dep'" class="cross-module-panel" data-testid="dep-review-panel">
      <summary class="panel-summary">许可复核（部署验证依据）</summary>
      <p class="page-desc">
        从具体依赖条目发起复核；发起时只快照包名、版本与原许可，进入复核步骤后才在浏览器调取审计详情资源。
        依赖列表保留原许可字段，返回后可逐条核对。
      </p>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr><th>依赖条目</th><th>包名/版本</th><th>原许可（依赖清单真实值）</th><th>复核状态</th><th>操作</th></tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="`review-${String(row.id)}`" :data-testid="`dep-review-${row.id}`">
              <td>DEP-{{ String(row.id).padStart(4, '0') }}</td>
              <td>{{ row['包名'] }}@{{ row['安装版本'] }}</td>
              <td><strong>{{ row['许可类型'] }}</strong></td>
              <td>
                <span v-if="reviewStatusOf(Number(row.id))" class="badge" :class="reviewBadgeClass(reviewStatusOf(Number(row.id))!)" data-testid="dep-review-badge">
                  {{ reviewStatusOf(Number(row.id)) }}
                </span>
                <span v-else class="badge badge-gray">未发起</span>
              </td>
              <td class="row-actions">
                <button class="link" type="button" :data-testid="`start-review-${row.id}`" @click="openReviewModal(row)">发起许可复核</button>
                <RouterLink v-if="reviewIdOf(Number(row.id))" class="link" :to="`/license-review/${reviewIdOf(Number(row.id))}`" :data-testid="`goto-review-${row.id}`">
                  查看复核
                </RouterLink>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- 部署验证：确认部署前必须通过生效许可检查 -->
    <section v-if="meta.key === 'deploy'" class="cross-module-panel" data-testid="deploy-license-gate">
      <summary class="panel-summary">许可复核核验（确认部署的前置依据）</summary>
      <p class="page-desc">
        确认部署时按部署环境映射用途（生产/预发→生产范围，测试/开发→测试范围），
        到公开结果核实该包已完结且依据仍有效的复核轮次；核验通过才执行确认部署并出具回执。
      </p>
      <form class="filter-bar" @submit.prevent="runDeployGate">
        <label class="filter-item">
          <span>部署验证记录</span>
          <select v-model="gateDeployId" data-testid="gate-deploy-select">
            <option value="" disabled>选择待确认的部署记录</option>
            <option v-for="row in rows" :key="String(row.id)" :value="Number(row.id)">
              DEPL-{{ String(row.id).padStart(4, '0') }}｜{{ row['部署环境'] }}｜{{ row.status }}
            </option>
          </select>
        </label>
        <label class="filter-item">
          <span>核验包名</span>
          <input v-model="gatePackageName" list="dep-package-options" placeholder="输入依赖包名" data-testid="gate-package-input" />
          <datalist id="dep-package-options">
            <option v-for="name in depPackageNames" :key="name" :value="name"></option>
          </datalist>
        </label>
        <button class="btn primary" type="submit" data-testid="gate-submit" :disabled="!gateDeployId || !gatePackageName.trim()">
          核验通过并确认部署
        </button>
      </form>
    </section>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
          <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
          <td>{{ row.status }}</td>
          <td class="row-actions">
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="runAction(action, row)"
            >
              {{ action }}
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="meta.fields.length + 2" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <div v-if="reviewTarget" class="modal-backdrop" data-testid="review-modal">
      <form class="modal" @submit.prevent="submitReview">
        <h3>发起许可复核</h3>
        <dl class="kv-list">
          <div><dt>依赖条目</dt><dd>DEP-{{ String(reviewTarget.id).padStart(4, '0') }}</dd></div>
          <div><dt>包名/版本</dt><dd>{{ reviewTarget['包名'] }}@{{ reviewTarget['安装版本'] }}</dd></div>
          <div><dt>原许可（只读快照）</dt><dd>{{ reviewTarget['许可类型'] }}</dd></div>
        </dl>
        <p class="page-desc">受理时不会调取审计详情资源；进入复核步骤后由浏览器按需取得。</p>
        <label class="create-field" v-for="purpose in reviewPurposeOptions" :key="purpose">
          <span>
            <input type="checkbox" :value="purpose" v-model="reviewPurposes" :data-testid="`review-purpose-${purpose}`" />
            {{ purpose }}用途
          </span>
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="reviewTarget = null">取消</button>
          <button class="btn primary" type="submit" data-testid="submit-review" :disabled="!reviewPurposes.length">
            受理复核
          </button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'

import {
  createEntry,
  downloadEntries,
  downloadAllJSON,
  listEntries,
  moduleMeta,
  runAction as applyAction,
  batchConfirm,
  batchRollback,
} from '@/api/local-service'
import {
  listReviews,
  openReviewForDep,
  performDeployConfirm,
  startReview,
} from '@/api/license-review-service'
import { listRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import type { ReviewPurpose } from '@/data/review-types'

const router = useRouter()
const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)
const confirmedCount = computed(() => rows.value.filter(r => r.status === '已确认').length)
const batchPending = computed(() => rows.value.filter(r => r.status === '待确认').length)

// 跨模块关联数据展示
const crossModuleData = computed(() => {
  const items: { label: string; value: string }[] = []
  try {
    if (meta.key === 'dep') {
      const vulnRows = listRows('vuln')
      const relatedCount = rows.value.filter(r => vulnRows.some(v => String(v['受影响包'] ?? '') === String(r['包名'] ?? ''))).length
      items.push({ label: '关联漏洞包数', value: String(relatedCount) })
      items.push({ label: '漏洞记录总数', value: String(vulnRows.length) })
    }
    if (meta.key === 'vuln') {
      const depRows = listRows('dep')
      items.push({ label: '依赖清单数', value: String(depRows.length) })
    }
    if (meta.key === 'artifact') {
      const signRows = listRows('sign')
      const relatedSigns = rows.value.filter(r => signRows.some(s => String(s['签名对象'] ?? '') === String(r['产物路径'] ?? ''))).length
      items.push({ label: '关联签名验证数', value: String(relatedSigns) })
    }
    if (meta.key === 'sign') {
      const artifactRows = listRows('artifact')
      items.push({ label: '构建产物数', value: String(artifactRows.length) })
    }
    if (meta.key === 'config') {
      const envRows = listRows('env_var')
      items.push({ label: '环境变量数', value: String(envRows.length) })
    }
    if (meta.key === 'license') {
      const depRows = listRows('dep')
      items.push({ label: '依赖清单数', value: String(depRows.length) })
    }
    if (meta.key === 'monitor') {
      const alertCount = rows.value.filter(r => (Number(r['当前值']) || 0) > (Number(r['阈值']) || Infinity)).length
      items.push({ label: '告警项数', value: String(alertCount) })
    }
  } catch { /* ignore */ }
  return items
})

function resetFilters() {
  filters.value = {}
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function exportJSON() {
  errorMessage.value = ''
  try { downloadAllJSON() } catch (error) { errorMessage.value = error instanceof Error ? error.message : 'JSON导出失败' }
}

async function batchConfirmAll() {
  errorMessage.value = ''
  try {
    const result = batchConfirm(meta.key)
    errorMessage.value = result.errors.length ? `批量确认：成功${result.processed}条，失败${result.failed}条` : `批量确认完成：处理${result.processed}条`
    await reload()
  } catch (error) { errorMessage.value = error instanceof Error ? error.message : '批量确认失败' }
}

async function batchRollbackAll() {
  errorMessage.value = ''
  try {
    const result = batchRollback(meta.key)
    errorMessage.value = result.errors.length ? `批量撤回：成功${result.processed}条，失败${result.failed}条` : `批量撤回完成：处理${result.processed}条`
    await reload()
  } catch (error) { errorMessage.value = error instanceof Error ? error.message : '批量撤回失败' }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

// ===== 许可复核：从依赖条目发起 =====
const reviewPurposeOptions: ReviewPurpose[] = ['生产环境', '测试环境']
const reviewTarget = ref<EntryRow | null>(null)
const reviewPurposes = ref<ReviewPurpose[]>([])
const gateDeployId = ref<number | ''>('')
const gatePackageName = ref('')

const depPackageNames = computed(() => [...new Set(listRows('dep').map((row) => String(row['包名'] ?? '')))])

function reviewStatusOf(depId: number): string | undefined {
  return openReviewForDep(depId)?.status ?? listReviews().find((review) => review.depId === depId)?.status
}

function reviewIdOf(depId: number): number | undefined {
  return listReviews().find((review) => review.depId === depId)?.id
}

function reviewBadgeClass(status: string): string {
  if (status === '已完结') return 'badge-green'
  if (status === '核对中') return 'badge-blue'
  return 'badge-yellow'
}

function openReviewModal(row: EntryRow) {
  reviewTarget.value = row
  reviewPurposes.value = [...reviewPurposeOptions]
  errorMessage.value = ''
}

async function submitReview() {
  if (!reviewTarget.value) return
  const result = startReview(Number(reviewTarget.value.id), reviewPurposes.value)
  if (!result.ok || result.reviewId === undefined) {
    errorMessage.value = result.message
    return
  }
  reviewTarget.value = null
  await reload()
  // 受理后直接进入复核页，审计详情资源要到那一步才会被调取。
  await router.push(`/license-review/${result.reviewId}`)
}

async function runDeployGate() {
  errorMessage.value = ''
  if (gateDeployId.value === '' || !gatePackageName.value.trim()) return
  const result = performDeployConfirm(Number(gateDeployId.value), gatePackageName.value.trim())
  if (!result.ok) {
    errorMessage.value = result.message
    return
  }
  errorMessage.value = result.message
  gateDeployId.value = ''
  gatePackageName.value = ''
  await reload()
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

onMounted(reload)
</script>

<style scoped>
.panel-summary { cursor: pointer; font-size: 14px; font-weight: 600; color: var(--muted); display: block; margin-bottom: 8px; }
.kv-list { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 14px; margin: 0 0 12px; }
.kv-list dt { font-size: 12px; color: var(--muted); }
.kv-list dd { margin: 2px 0 0; font-size: 14px; }
</style>
