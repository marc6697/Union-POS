import type {
  CommissionBase,
  CommissionEntry,
  CommissionType,
  ProductItem,
  StaffCommissionSummary,
  StaffRole,
} from '../types'

export interface StaffSplitAllocation {
  staff_id: string
  staff_role: StaffRole
  share_percent: number
  commission_amount: number
}

export interface ProductCommissionRule {
  has_commission: boolean
  commission_type?: CommissionType | null
  commission_value?: number | null
  commission_split_2_primary?: number | null
  commission_split_2_assistant?: number | null
  commission_split_3_primary?: number | null
  commission_split_3_assistant_1?: number | null
  commission_split_3_assistant_2?: number | null
}

export interface CalculateItemCommissionInput {
  product: ProductCommissionRule
  commission_base: CommissionBase
  gross_amount: number
  line_total: number
  quantity: number
  staff_ids: string[]
}

function roundTwoDecimals(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

/**
 * Memeriksa apakah menu berkomisi sudah memiliki besaran komisi dan bobot pembagian 2 & 3 orang yang valid.
 */
export function isCommissionSetupComplete(
  product: Pick<
    ProductItem,
    | 'has_commission'
    | 'commission_type'
    | 'commission_value'
    | 'commission_split_2_primary'
    | 'commission_split_2_assistant'
    | 'commission_split_3_primary'
    | 'commission_split_3_assistant_1'
    | 'commission_split_3_assistant_2'
  >,
): boolean {
  if (!product.has_commission) return false

  const hasValidPool =
    (product.commission_type === 'percent' || product.commission_type === 'amount') &&
    product.commission_value !== null &&
    product.commission_value !== undefined &&
    Number(product.commission_value) > 0 &&
    (product.commission_type !== 'percent' || Number(product.commission_value) <= 100)

  if (!hasValidPool) return false

  const s2p = product.commission_split_2_primary
  const s2a = product.commission_split_2_assistant
  if (s2p === null || s2p === undefined || s2a === null || s2a === undefined) return false
  if (roundTwoDecimals(Number(s2p) + Number(s2a)) !== 100) return false

  const s3p = product.commission_split_3_primary
  const s3a1 = product.commission_split_3_assistant_1
  const s3a2 = product.commission_split_3_assistant_2
  if (
    s3p === null ||
    s3p === undefined ||
    s3a1 === null ||
    s3a1 === undefined ||
    s3a2 === null ||
    s3a2 === undefined
  ) {
    return false
  }
  if (roundTwoDecimals(Number(s3p) + Number(s3a1) + Number(s3a2)) !== 100) return false

  return true
}

/**
 * Produk has_commission = true wajib diblokir masuk ke keranjang POS apabila bobot & komisinya belum diatur.
 */
export function isProductBlockedByUnconfiguredCommission(
  product: Pick<
    ProductItem,
    | 'has_commission'
    | 'commission_type'
    | 'commission_value'
    | 'commission_split_2_primary'
    | 'commission_split_2_assistant'
    | 'commission_split_3_primary'
    | 'commission_split_3_assistant_1'
    | 'commission_split_3_assistant_2'
  >,
): boolean {
  return Boolean(product.has_commission) && !isCommissionSetupComplete(product)
}

/**
 * Pure helper untuk menghitung pembagian komisi staf per item menggunakan bobot spesifik produk.
 * Tanpa pembulatan paksa ke bilangan bulat Rupiah: menjaga presisi hingga 2 desimal.
 */
export function calculateItemCommissions(
  input: CalculateItemCommissionInput,
): StaffSplitAllocation[] {
  const uniqueStaff = input.staff_ids.filter(Boolean).slice(0, 3)
  const count = uniqueStaff.length
  if (count === 0) return []

  const { product } = input
  const commValue = Number(product.commission_value ?? 0)

  let pool = 0
  if (product.has_commission && commValue > 0 && product.commission_type) {
    if (product.commission_type === 'percent') {
      const base =
        input.commission_base === 'net'
          ? Math.max(0, input.line_total)
          : Math.max(0, input.gross_amount)
      pool = base * (commValue / 100)
    } else {
      pool = commValue * Math.max(0, input.quantity)
    }
  }

  return uniqueStaff.map((staffId, index) => {
    const staff_role: StaffRole = index === 0 ? 'primary' : 'assistant'
    let share_percent = 100

    if (count === 2) {
      share_percent =
        index === 0
          ? Number(product.commission_split_2_primary ?? 0)
          : Number(product.commission_split_2_assistant ?? 0)
    } else if (count === 3) {
      if (index === 0) share_percent = Number(product.commission_split_3_primary ?? 0)
      else if (index === 1) share_percent = Number(product.commission_split_3_assistant_1 ?? 0)
      else share_percent = Number(product.commission_split_3_assistant_2 ?? 0)
    }

    const commission_amount = pool > 0 ? roundTwoDecimals(pool * (share_percent / 100)) : 0

    return {
      staff_id: staffId,
      staff_role,
      share_percent,
      commission_amount,
    }
  })
}

/**
 * Mengelompokkan entri komisi transaksi menjadi rekapitulasi total per staf.
 */
export function aggregateStaffCommissions(entries: CommissionEntry[]): StaffCommissionSummary[] {
  const map = new Map<string, StaffCommissionSummary>()

  for (const entry of entries) {
    const key = entry.staff_id || `name:${entry.staff_name_snapshot}`
    const existing = map.get(key)
    const amount = Number(entry.commission_amount) || 0
    const isPrimary = entry.staff_role === 'primary'

    if (existing) {
      existing.primary_count += isPrimary ? 1 : 0
      existing.assistant_count += isPrimary ? 0 : 1
      existing.total_jobs += 1
      existing.total_commission = roundTwoDecimals(existing.total_commission + amount)
      existing.entries.push(entry)
    } else {
      map.set(key, {
        staff_key: key,
        staff_id: entry.staff_id,
        staff_name: entry.staff_name_snapshot,
        primary_count: isPrimary ? 1 : 0,
        assistant_count: isPrimary ? 0 : 1,
        total_jobs: 1,
        total_commission: roundTwoDecimals(amount),
        entries: [entry],
      })
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (b.total_commission !== a.total_commission) {
      return b.total_commission - a.total_commission
    }
    return a.staff_name.localeCompare(b.staff_name, 'id')
  })
}
