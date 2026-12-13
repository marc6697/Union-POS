import { supabase } from '../supabase'
import type {
  Booking,
  BookingClosedDate,
  BookingItem,
  BookingLinkedTransaction,
  BookingSlotsSnapshot,
  BookingStatus,
  Customer,
  PublicBookedSlotsResponse,
  PublicBookingPageData,
  SaveBookingPayload,
  TransactionStatus,
} from '../../types'
import { normalizeSlotTime, sanitizeOperatingHours } from '../booking'

function mapBookingItem(raw: Record<string, unknown>): BookingItem {
  return {
    id: String(raw.id),
    booking_id: raw.booking_id ? String(raw.booking_id) : undefined,
    business_id: raw.business_id ? String(raw.business_id) : undefined,
    product_id: (raw.product_id as string | null) ?? null,
    product_name_snapshot: String(raw.product_name_snapshot ?? ''),
    unit_price_snapshot: Number(raw.unit_price_snapshot ?? 0),
    quantity: Math.max(1, Number(raw.quantity ?? 1)),
    created_at: raw.created_at ? String(raw.created_at) : undefined,
  }
}

function mapBookingRow(
  raw: Record<string, unknown>,
  txMap?: Map<string, BookingLinkedTransaction>,
): Booking {
  const id = String(raw.id)
  const rawItems = Array.isArray(raw.items) ? (raw.items as Record<string, unknown>[]) : []
  return {
    id,
    business_id: String(raw.business_id),
    customer_id: String(raw.customer_id),
    customer_name_snapshot: String(raw.customer_name_snapshot ?? ''),
    customer_phone_snapshot: String(raw.customer_phone_snapshot ?? ''),
    booking_date: String(raw.booking_date),
    slot_time: normalizeSlotTime(String(raw.slot_time ?? '')),
    notes: (raw.notes as string | null) ?? null,
    status: (raw.status as BookingStatus) ?? 'confirmed',
    status_changed_at: (raw.status_changed_at as string | null) ?? null,
    status_changed_by: (raw.status_changed_by as string | null) ?? null,
    created_by: (raw.created_by as string | null) ?? null,
    created_at: String(raw.created_at ?? ''),
    updated_at: String(raw.updated_at ?? raw.created_at ?? ''),
    items: rawItems.map(mapBookingItem),
    transaction: txMap?.get(id) ?? null,
  }
}

async function fetchLinkedTransactionsMap(
  businessId: string,
  bookingIds: string[],
): Promise<Map<string, BookingLinkedTransaction>> {
  const txMap = new Map<string, BookingLinkedTransaction>()
  if (bookingIds.length === 0) return txMap

  const { data, error } = await supabase
    .from('transactions')
    .select('id, booking_id, invoice_no, status, created_at')
    .eq('business_id', businessId)
    .in('booking_id', bookingIds)
    .order('created_at', { ascending: false })

  if (error || !data) {
    return txMap
  }

  for (const row of data as Record<string, unknown>[]) {
    const bId = row.booking_id ? String(row.booking_id) : null
    if (!bId) continue
    const candidate: BookingLinkedTransaction = {
      id: String(row.id),
      invoice_no: String(row.invoice_no),
      status: (row.status as TransactionStatus) ?? 'completed',
    }
    const existing = txMap.get(bId)
    // Utamakan transaksi berstatus completed; jika belum ada, simpan transaksi terbaru
    if (!existing || (existing.status !== 'completed' && candidate.status === 'completed')) {
      txMap.set(bId, candidate)
    }
  }

  return txMap
}

/**
 * Mengambil seluruh daftar jadwal treatment pada satu tanggal tertentu untuk bisnis terkait.
 */
export async function fetchBookingsByDate(
  businessId: string,
  bookingDate: string,
): Promise<Booking[]> {
  const { data, error } = await supabase
    .from('bookings')
    .select('*, items:booking_items(*)')
    .eq('business_id', businessId)
    .eq('booking_date', bookingDate)
    .order('slot_time', { ascending: true })
    .order('created_at', { ascending: true })

  if (error) {
    throw new Error(`Gagal memuat jadwal treatment: ${error.message}`)
  }

  const rows = (data ?? []) as Record<string, unknown>[]
  const bookingIds = rows.map((r) => String(r.id))
  const txMap = await fetchLinkedTransactionsMap(businessId, bookingIds)

  return rows.map((row) => mapBookingRow(row, txMap))
}

/**
 * Mengambil satu data jadwal treatment beserta daftar item dan transaksi tertautnya (dipakai oleh Kasir POS).
 */
export async function fetchBookingById(
  businessId: string,
  bookingId: string,
): Promise<Booking | null> {
  const { data, error } = await supabase
    .from('bookings')
    .select('*, items:booking_items(*)')
    .eq('business_id', businessId)
    .eq('id', bookingId)
    .maybeSingle()

  if (error) {
    throw new Error(`Gagal memuat detail jadwal booking: ${error.message}`)
  }

  if (!data) return null

  const txMap = await fetchLinkedTransactionsMap(businessId, [bookingId])
  return mapBookingRow(data as Record<string, unknown>, txMap)
}

/**
 * Mengambil status slot & kuota harian untuk modal Lock / Ubah Jadwal di POS.
 */
export async function getBookingSlots(bookingDate: string): Promise<BookingSlotsSnapshot> {
  const { data, error } = await supabase.rpc('get_booking_slots', {
    p_date: bookingDate,
  })

  if (error) {
    throw new Error(error.message)
  }

  const raw = (data ?? {}) as Record<string, unknown>
  return {
    booking_date: String(raw.booking_date ?? bookingDate),
    server_today: String(raw.server_today ?? bookingDate),
    server_now: String(raw.server_now ?? '00:00'),
    quota: Math.max(1, Number(raw.quota ?? 1)),
    is_day_open: Boolean(raw.is_day_open),
    open_time: normalizeSlotTime(String(raw.open_time ?? '09:00')),
    close_time: normalizeSlotTime(String(raw.close_time ?? '17:00')),
    is_closed_date: Boolean(raw.is_closed_date),
    closed_note: (raw.closed_note as string | null) ?? null,
    booked_slots: Array.isArray(raw.booked_slots)
      ? (raw.booked_slots as Record<string, unknown>[]).map((s) => ({
          slot_time: normalizeSlotTime(String(s.slot_time ?? '')),
          booked_count: Number(s.booked_count ?? 0),
        }))
      : [],
  }
}

export type MatchedBookingCustomer = Pick<
  Customer,
  'id' | 'name' | 'phone_number' | 'email' | 'address' | 'notes'
>

/**
 * Mencari pelanggan terdaftar di tenant saat ini berdasarkan nomor HP ternormalisasi.
 */
export async function findCustomersByPhone(phone: string): Promise<MatchedBookingCustomer[]> {
  const { data, error } = await supabase.rpc('find_customer_by_phone', {
    p_phone: phone,
  })

  if (error) {
    throw new Error(error.message)
  }

  return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
    id: String(row.id),
    name: String(row.name ?? ''),
    phone_number: String(row.phone_number ?? ''),
    email: (row.email as string | null) ?? null,
    address: (row.address as string | null) ?? null,
    notes: (row.notes as string | null) ?? null,
  }))
}

/**
 * Membuat atau memperbarui jadwal treatment melalui RPC save_booking (race-safe dengan advisory lock).
 */
export async function saveBooking(payload: SaveBookingPayload): Promise<Booking> {
  const { data, error } = await supabase.rpc('save_booking', {
    payload,
  })

  if (error) {
    throw new Error(error.message)
  }

  return mapBookingRow(data as Record<string, unknown>)
}

/**
 * Mengubah status jadwal Terjadwal menjadi Dibatalkan ('cancelled') atau Tidak Datang ('no_show').
 */
export async function setBookingStatus(
  bookingId: string,
  status: 'cancelled' | 'no_show',
): Promise<void> {
  const { error } = await supabase.rpc('set_booking_status', {
    p_booking_id: bookingId,
    p_status: status,
  })

  if (error) {
    throw new Error(error.message)
  }
}

// ─── Tanggal Libur Khusus (Owner) ─────────────────────────────────────────────

export async function fetchUpcomingClosedDates(
  businessId: string,
  fromDate: string,
): Promise<BookingClosedDate[]> {
  const { data, error } = await supabase
    .from('booking_closed_dates')
    .select('*')
    .eq('business_id', businessId)
    .gte('closed_date', fromDate)
    .order('closed_date', { ascending: true })

  if (error) {
    throw new Error(`Gagal memuat tanggal libur khusus: ${error.message}`)
  }

  return (data ?? []) as BookingClosedDate[]
}

export async function addBookingClosedDate(params: {
  businessId: string
  closedDate: string
  note?: string
  createdBy?: string
}): Promise<BookingClosedDate> {
  const { data, error } = await supabase
    .from('booking_closed_dates')
    .insert({
      business_id: params.businessId,
      closed_date: params.closedDate,
      note: params.note?.trim() || null,
      created_by: params.createdBy || null,
    })
    .select('*')
    .single()

  if (error) {
    if (/duplicate key|unique/i.test(error.message)) {
      throw new Error('Tanggal libur tersebut sudah terdaftar.')
    }
    throw new Error(`Gagal menambah tanggal libur: ${error.message}`)
  }

  return data as BookingClosedDate
}

export async function deleteBookingClosedDate(id: string): Promise<void> {
  const { error } = await supabase.from('booking_closed_dates').delete().eq('id', id)
  if (error) {
    throw new Error(`Gagal menghapus tanggal libur: ${error.message}`)
  }
}

// ─── RPC Publik (Read-Only, Anon) ─────────────────────────────────────────────

export async function getPublicBookingPage(slug: string): Promise<PublicBookingPageData | null> {
  const cleanSlug = slug.trim().toLowerCase()
  if (!cleanSlug) return null

  const { data, error } = await supabase.rpc('get_public_booking_page', {
    p_slug: cleanSlug,
  })

  if (error) {
    throw new Error(error.message)
  }

  if (!data) return null

  const raw = data as Record<string, unknown>
  return {
    business_name: String(raw.business_name ?? ''),
    booking_accepting: Boolean(raw.booking_accepting),
    booking_closed_message: (raw.booking_closed_message as string | null) ?? null,
    booking_whatsapp_number: String(raw.booking_whatsapp_number ?? ''),
    booking_message_template: (raw.booking_message_template as string | null) ?? null,
    booking_slot_quota: Math.max(1, Number(raw.booking_slot_quota ?? 1)),
    booking_max_days_ahead: Math.max(1, Number(raw.booking_max_days_ahead ?? 30)),
    booking_operating_hours: sanitizeOperatingHours(raw.booking_operating_hours),
    tax_enabled: Boolean(raw.tax_enabled),
    closed_dates: Array.isArray(raw.closed_dates) ? (raw.closed_dates as string[]) : [],
    items: Array.isArray(raw.items)
      ? (raw.items as Record<string, unknown>[]).map((item) => ({
          id: String(item.id),
          name: String(item.name ?? ''),
          type: item.type === 'service' ? 'service' : 'product',
          unit: (item.unit as string | null) ?? null,
          selling_price: Number(item.selling_price ?? 0),
        }))
      : [],
    server_today: String(raw.server_today),
    server_now: String(raw.server_now),
  }
}

export async function getPublicBookedSlots(
  slug: string,
  bookingDate: string,
): Promise<PublicBookedSlotsResponse | null> {
  const cleanSlug = slug.trim().toLowerCase()
  if (!cleanSlug) return null

  const { data, error } = await supabase.rpc('get_public_booked_slots', {
    p_slug: cleanSlug,
    p_booking_date: bookingDate,
  })

  if (error) {
    throw new Error(error.message)
  }

  if (!data) return null

  const raw = data as Record<string, unknown>
  return {
    booking_date: String(raw.booking_date ?? bookingDate),
    booking_accepting: Boolean(raw.booking_accepting),
    quota: Math.max(1, Number(raw.quota ?? 1)),
    is_day_open: Boolean(raw.is_day_open),
    open_time: normalizeSlotTime(String(raw.open_time ?? '09:00')),
    close_time: normalizeSlotTime(String(raw.close_time ?? '17:00')),
    is_closed_date: Boolean(raw.is_closed_date),
    server_today: String(raw.server_today ?? bookingDate),
    server_now: String(raw.server_now ?? '00:00'),
    slots: Array.isArray(raw.slots)
      ? (raw.slots as Record<string, unknown>[]).map((s) => ({
          slot_time: normalizeSlotTime(String(s.slot_time ?? '')),
          booked_count: Number(s.booked_count ?? 0),
        }))
      : [],
  }
}
