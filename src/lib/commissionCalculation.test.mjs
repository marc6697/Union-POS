import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isCommissionSetupComplete,
  isProductBlockedByUnconfiguredCommission,
  calculateItemCommissions,
  aggregateStaffCommissions,
} from './commissionCalculation.ts'

const CONFIGURED_SMOOTHING = {
  has_commission: true,
  commission_type: 'percent',
  commission_value: 10,
  commission_split_2_primary: 60,
  commission_split_2_assistant: 40,
  commission_split_3_primary: 50,
  commission_split_3_assistant_1: 25,
  commission_split_3_assistant_2: 25,
}

test('isProductBlockedByUnconfiguredCommission - blocks has_commission item when weights are null', () => {
  const unconfigured = {
    has_commission: true,
    commission_type: null,
    commission_value: null,
    commission_split_2_primary: null,
    commission_split_2_assistant: null,
    commission_split_3_primary: null,
    commission_split_3_assistant_1: null,
    commission_split_3_assistant_2: null,
  }

  assert.equal(isCommissionSetupComplete(unconfigured), false)
  assert.equal(isProductBlockedByUnconfiguredCommission(unconfigured), true)

  // Non-commission product is never blocked
  assert.equal(
    isProductBlockedByUnconfiguredCommission({ ...unconfigured, has_commission: false }),
    false,
  )

  // Fully configured commission product is not blocked
  assert.equal(isCommissionSetupComplete(CONFIGURED_SMOOTHING), true)
  assert.equal(isProductBlockedByUnconfiguredCommission(CONFIGURED_SMOOTHING), false)
})

test('calculateItemCommissions - single staff gets 100% from gross even with 100% discount', () => {
  const res = calculateItemCommissions({
    product: CONFIGURED_SMOOTHING,
    commission_base: 'gross',
    gross_amount: 500000,
    line_total: 0,
    quantity: 1,
    staff_ids: ['staff-1'],
  })

  assert.equal(res.length, 1)
  assert.equal(res[0].staff_role, 'primary')
  assert.equal(res[0].share_percent, 100)
  assert.equal(res[0].commission_amount, 50000)
})

test('calculateItemCommissions - per-menu custom split (e.g. 60:40 vs 70:30)', () => {
  const resSmoothing = calculateItemCommissions({
    product: CONFIGURED_SMOOTHING,
    commission_base: 'gross',
    gross_amount: 500000,
    line_total: 400000,
    quantity: 1,
    staff_ids: ['rina', 'sari'],
  })
  assert.equal(resSmoothing[0].commission_amount, 30000)
  assert.equal(resSmoothing[1].commission_amount, 20000)

  const resColoring = calculateItemCommissions({
    product: {
      ...CONFIGURED_SMOOTHING,
      commission_type: 'amount',
      commission_value: 30000,
      commission_split_2_primary: 70,
      commission_split_2_assistant: 30,
    },
    commission_base: 'gross',
    gross_amount: 300000,
    line_total: 300000,
    quantity: 1,
    staff_ids: ['rina', 'sari'],
  })
  assert.equal(resColoring[0].commission_amount, 21000)
  assert.equal(resColoring[1].commission_amount, 9000)
})

test('calculateItemCommissions - 3 staff preserves decimals without forced integer rounding', () => {
  const fractional = calculateItemCommissions({
    product: {
      has_commission: true,
      commission_type: 'amount',
      commission_value: 1000,
      commission_split_2_primary: 60,
      commission_split_2_assistant: 40,
      commission_split_3_primary: 33.34,
      commission_split_3_assistant_1: 33.33,
      commission_split_3_assistant_2: 33.33,
    },
    commission_base: 'gross',
    gross_amount: 10000,
    line_total: 10000,
    quantity: 1,
    staff_ids: ['s1', 's2', 's3'],
  })

  assert.equal(fractional[0].commission_amount, 333.4)
  assert.equal(fractional[1].commission_amount, 333.3)
  assert.equal(fractional[2].commission_amount, 333.3)
})

test('aggregateStaffCommissions - groups primary & assistant jobs accurately', () => {
  const summary = aggregateStaffCommissions([
    {
      id: 'e1',
      transaction_id: 'tx1',
      invoice_no: 'INV-1',
      transaction_date: '2026-12-13T10:00:00Z',
      transaction_item_id: 'ti1',
      product_name: 'Smoothing',
      product_type: 'service',
      quantity: 1,
      unit_price: 500000,
      line_total: 500000,
      staff_id: 'rina',
      staff_name_snapshot: 'Rina',
      staff_role: 'primary',
      share_percent: 60,
      commission_type: 'percent',
      commission_rate: 10,
      commission_amount: 30000,
    },
    {
      id: 'e2',
      transaction_id: 'tx1',
      invoice_no: 'INV-1',
      transaction_date: '2026-12-13T10:00:00Z',
      transaction_item_id: 'ti1',
      product_name: 'Smoothing',
      product_type: 'service',
      quantity: 1,
      unit_price: 500000,
      line_total: 500000,
      staff_id: 'sari',
      staff_name_snapshot: 'Sari',
      staff_role: 'assistant',
      share_percent: 40,
      commission_type: 'percent',
      commission_rate: 10,
      commission_amount: 20000,
    },
  ])

  assert.equal(summary.length, 2)
  assert.equal(summary[0].staff_name, 'Rina')
  assert.equal(summary[0].total_commission, 30000)
  assert.equal(summary[1].staff_name, 'Sari')
  assert.equal(summary[1].total_commission, 20000)
})
