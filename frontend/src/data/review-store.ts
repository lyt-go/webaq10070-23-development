import type { ReviewStoreState } from './review-types'

// 许可复核数据独立于通用模块条目，单独落盘，避免污染 build-trace-desk:entries。
const REVIEW_STORAGE_KEY = 'build-trace-desk:license-reviews'

function emptyState(): ReviewStoreState {
  return { seq: 0, receiptSeq: 0, reviews: [], receipts: [] }
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function readStorage(): ReviewStoreState {
  const fallback = emptyState()
  if (typeof window === 'undefined' || !window.localStorage) {
    return fallback
  }
  const raw = window.localStorage.getItem(REVIEW_STORAGE_KEY)
  if (!raw) {
    window.localStorage.setItem(REVIEW_STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
  try {
    const parsed = JSON.parse(raw) as Partial<ReviewStoreState>
    return {
      seq: Number(parsed.seq) || 0,
      receiptSeq: Number(parsed.receiptSeq) || 0,
      reviews: Array.isArray(parsed.reviews) ? parsed.reviews : [],
      receipts: Array.isArray(parsed.receipts) ? parsed.receipts : [],
    }
  } catch {
    window.localStorage.setItem(REVIEW_STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
}

let cache: ReviewStoreState | null = null

export function reviewState(): ReviewStoreState {
  if (cache === null) {
    cache = readStorage()
  }
  return cache
}

export function saveReviewState(state: ReviewStoreState): void {
  cache = clone(state)
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(REVIEW_STORAGE_KEY, JSON.stringify(cache))
  }
}

export function resetReviewState(): ReviewStoreState {
  const fresh = emptyState()
  saveReviewState(fresh)
  return fresh
}

export function reviewStorageKey(): string {
  return REVIEW_STORAGE_KEY
}
