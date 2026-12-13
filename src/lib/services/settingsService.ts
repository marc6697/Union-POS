import { supabase } from '../supabase'
import type { BusinessSettings, CommissionBase } from '../../types'
import { DEFAULT_OPERATING_HOURS, sanitizeOperatingHours } from '../booking'

const TABLE = 'business_settings'

/**
 * Nilai default jika entri pengaturan bisnis belum dibuat di database.
 */
export function getDefaultSettings(businessId: string): BusinessSettings {
  const now = new Date().toISOString()
  return {
    business_id: businessId,
    tax_enabled: false,
    tax_rate: 10,
    receipt_footer: null,
    commission_base: 'gross',
    public_booking_enabled: false,
    public_booking_slug: null,
    booking_accepting: true,
    booking_closed_message: null,
    booking_whatsapp_number: null,
    booking_message_template: null,
    booking_slot_quota: 1,
    booking_max_days_ahead: 30,
    booking_operating_hours: structuredClone(DEFAULT_OPERATING_HOURS),
    created_at: now,
    updated_at: now,
  }
}

function mapRowToSettings(data: Record<string, unknown>): BusinessSettings {
  return {
    business_id: String(data.business_id),
    tax_enabled: Boolean(data.tax_enabled),
    tax_rate: Number(data.tax_rate ?? 10),
    receipt_footer: (data.receipt_footer as string | null) ?? null,
    commission_base:
      data.commission_base === 'net' ? ('net' as CommissionBase) : ('gross' as CommissionBase),
    public_booking_enabled: Boolean(data.public_booking_enabled),
    public_booking_slug: (data.public_booking_slug as string | null) ?? null,
    booking_accepting:
      data.booking_accepting === undefined ? true : Boolean(data.booking_accepting),
    booking_closed_message: (data.booking_closed_message as string | null) ?? null,
    booking_whatsapp_number: (data.booking_whatsapp_number as string | null) ?? null,
    booking_message_template: (data.booking_message_template as string | null) ?? null,
    booking_slot_quota: Math.max(1, Number(data.booking_slot_quota ?? 1)),
    booking_max_days_ahead: Math.max(1, Number(data.booking_max_days_ahead ?? 30)),
    booking_operating_hours: sanitizeOperatingHours(data.booking_operating_hours),
    created_at: String(data.created_at),
    updated_at: String(data.updated_at),
  }
}

/**
 * Mengambil pengaturan bisnis. Jika row belum ada, mengembalikan nilai default.
 */
export async function getBusinessSettings(businessId: string): Promise<BusinessSettings> {
  const { data, error } = await supabase
    .from(TABLE)
    .select('*')
    .eq('business_id', businessId)
    .maybeSingle()

  if (error) {
    throw new Error(`Gagal memuat pengaturan bisnis: ${error.message}`)
  }

  if (!data) {
    return getDefaultSettings(businessId)
  }

  return mapRowToSettings(data as Record<string, unknown>)
}

export type UpsertBusinessSettingsInput = Partial<
  Pick<
    BusinessSettings,
    | 'tax_enabled'
    | 'tax_rate'
    | 'receipt_footer'
    | 'commission_base'
    | 'public_booking_enabled'
    | 'booking_accepting'
    | 'booking_closed_message'
    | 'booking_whatsapp_number'
    | 'booking_message_template'
    | 'booking_slot_quota'
    | 'booking_max_days_ahead'
    | 'booking_operating_hours'
  >
>

/**
 * Menyimpan atau memperbarui pengaturan bisnis (hanya pemilik bisnis atau superadmin yang diizinkan).
 * Catatan: public_booking_slug tidak pernah dikirim langsung dari client (dikelola via trigger/RPC).
 */
export async function upsertBusinessSettings(
  businessId: string,
  settings: UpsertBusinessSettingsInput,
): Promise<BusinessSettings> {
  const payload: Record<string, unknown> = {
    business_id: businessId,
    updated_at: new Date().toISOString(),
  }

  if (settings.tax_enabled !== undefined) payload.tax_enabled = settings.tax_enabled
  if (settings.tax_rate !== undefined) payload.tax_rate = settings.tax_rate
  if (settings.receipt_footer !== undefined) payload.receipt_footer = settings.receipt_footer
  if (settings.commission_base !== undefined) payload.commission_base = settings.commission_base
  if (settings.public_booking_enabled !== undefined) {
    payload.public_booking_enabled = settings.public_booking_enabled
  }
  if (settings.booking_accepting !== undefined) {
    payload.booking_accepting = settings.booking_accepting
  }
  if (settings.booking_closed_message !== undefined) {
    payload.booking_closed_message = settings.booking_closed_message
  }
  if (settings.booking_whatsapp_number !== undefined) {
    payload.booking_whatsapp_number = settings.booking_whatsapp_number
  }
  if (settings.booking_message_template !== undefined) {
    payload.booking_message_template = settings.booking_message_template
  }
  if (settings.booking_slot_quota !== undefined) {
    payload.booking_slot_quota = settings.booking_slot_quota
  }
  if (settings.booking_max_days_ahead !== undefined) {
    payload.booking_max_days_ahead = settings.booking_max_days_ahead
  }
  if (settings.booking_operating_hours !== undefined) {
    payload.booking_operating_hours = settings.booking_operating_hours
  }

  const { data, error } = await supabase
    .from(TABLE)
    .upsert(payload, { onConflict: 'business_id' })
    .select('*')
    .single()

  if (error) {
    throw new Error(`Gagal menyimpan pengaturan bisnis: ${error.message}`)
  }

  return mapRowToSettings(data as Record<string, unknown>)
}

/**
 * Mengacak ulang slug halaman publik bisnis (khusus Owner). Link lama langsung tidak berlaku.
 */
export async function regeneratePublicBookingSlug(): Promise<string> {
  const { data, error } = await supabase.rpc('regenerate_public_booking_slug')
  if (error) {
    throw new Error(error.message)
  }
  return String(data)
}
