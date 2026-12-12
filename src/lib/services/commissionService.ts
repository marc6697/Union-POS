import { supabase } from '../supabase'
import type { CommissionEntry } from '../../types'

/**
 * Mengambil seluruh entri komisi transaksi selesai (completed) dalam rentang tanggal (khusus Owner).
 * Otorisasi Owner divalidasi langsung di sisi database oleh RPC get_commission_entries.
 */
export async function fetchCommissionEntries(
  startDate: string,
  endDate: string,
): Promise<CommissionEntry[]> {
  const { data, error } = await supabase.rpc('get_commission_entries', {
    p_start_date: startDate,
    p_end_date: endDate,
  })

  if (error) {
    throw new Error(`Gagal memuat data komisi: ${error.message}`)
  }

  return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
    id: String(row.id),
    transaction_id: String(row.transaction_id),
    invoice_no: String(row.invoice_no),
    transaction_date: String(row.transaction_date),
    transaction_item_id: String(row.transaction_item_id),
    product_name: String(row.product_name),
    product_type: row.product_type === 'service' ? 'service' : 'product',
    quantity: Number(row.quantity) || 0,
    unit_price: Number(row.unit_price) || 0,
    line_total: Number(row.line_total) || 0,
    staff_id: row.staff_id ? String(row.staff_id) : null,
    staff_name_snapshot: String(row.staff_name_snapshot),
    staff_role: row.staff_role === 'assistant' ? 'assistant' : 'primary',
    share_percent: Number(row.share_percent) || 0,
    commission_type:
      row.commission_type === 'amount'
        ? 'amount'
        : row.commission_type === 'percent'
        ? 'percent'
        : null,
    commission_rate: row.commission_rate !== null && row.commission_rate !== undefined
      ? Number(row.commission_rate)
      : null,
    commission_amount: Number(row.commission_amount) || 0,
  }))
}
