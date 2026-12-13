import type {
  BookedSlotCount,
  BookingOperatingHours,
  DayOfWeekKey,
} from '../types'
import { getWIBDateParts } from './datePresets.ts'

export const DAY_OF_WEEK_KEYS: readonly DayOfWeekKey[] = [
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
  'sat',
  'sun',
] as const

export const DAY_LABELS_ID: Record<DayOfWeekKey, string> = {
  mon: 'Senin',
  tue: 'Selasa',
  wed: 'Rabu',
  thu: 'Kamis',
  fri: 'Jumat',
  sat: 'Sabtu',
  sun: 'Minggu',
}

export const HOUR_OPTIONS: readonly string[] = Array.from({ length: 24 }, (_, h) =>
  `${String(h).padStart(2, '0')}:00`,
)

export const DEFAULT_OPERATING_HOURS: BookingOperatingHours = {
  mon: { is_open: true, open_time: '09:00', close_time: '17:00' },
  tue: { is_open: true, open_time: '09:00', close_time: '17:00' },
  wed: { is_open: true, open_time: '09:00', close_time: '17:00' },
  thu: { is_open: true, open_time: '09:00', close_time: '17:00' },
  fri: { is_open: true, open_time: '09:00', close_time: '17:00' },
  sat: { is_open: true, open_time: '09:00', close_time: '17:00' },
  sun: { is_open: false, open_time: '09:00', close_time: '17:00' },
}

export const DEFAULT_BOOKING_MESSAGE_TEMPLATE = `Halo {business_name}, saya ingin booking jadwal treatment:

Nama: {customer_name}
Tanggal: {booking_date}
Jam: {booking_time}
Treatment:
{treatments}
Estimasi Total: {total_estimate}

Mohon konfirmasi ketersediaannya. Terima kasih!`

const HOUR_RE = /^([01][0-9]|2[0-3]):00(?::00)?$/
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/**
 * Normalisasi nomor telepon ke format internasional Indonesia 62... (selaras dengan public.normalize_phone di SQL).
 * Mengembalikan string kosong apabila tidak ada digit angka.
 */
export function normalizePhone(raw: string | null | undefined): string {
  const digits = (raw ?? '').replace(/[^0-9]/g, '')
  if (!digits) return ''
  if (digits.startsWith('0')) return `62${digits.slice(1)}`
  if (digits.startsWith('620')) return `62${digits.slice(3)}`
  if (digits.startsWith('62')) return digits
  if (digits.startsWith('8')) return `62${digits}`
  return digits
}

/**
 * Validasi nomor telepon setelah dinormalisasi (9 s/d 15 digit angka).
 */
export function isValidNormalizedPhone(raw: string | null | undefined): boolean {
  const norm = normalizePhone(raw)
  return /^[0-9]{9,15}$/.test(norm)
}

/**
 * Normalisasi format jam slot menjadi 'HH:00' (contoh '9:00' atau '09:00:00' -> '09:00').
 */
export function normalizeSlotTime(slot: string | null | undefined): string {
  const trimmed = (slot ?? '').trim()
  const m = /^(\d{1,2}):00(?::00)?$/.exec(trimmed)
  if (!m) return trimmed
  const hour = Number(m[1])
  if (hour < 0 || hour > 23) return trimmed
  return `${String(hour).padStart(2, '0')}:00`
}

/**
 * Mengambil tanggal ('YYYY-MM-DD') dan jam:menit ('HH:MM') saat ini dalam zona waktu Asia/Jakarta (WIB).
 */
export function getWIBNow(d: Date = new Date()): { today: string; nowTime: string } {
  const { year, month, day } = getWIBDateParts(d)
  const pad = (n: number) => String(n).padStart(2, '0')
  const today = `${year}-${pad(month)}-${pad(day)}`

  const timeParts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d)

  const hour = timeParts.find((p) => p.type === 'hour')?.value ?? '00'
  const minute = timeParts.find((p) => p.type === 'minute')?.value ?? '00'

  return {
    today,
    nowTime: `${hour}:${minute}`,
  }
}

/**
 * Menambah/mengurangi hari pada string tanggal 'YYYY-MM-DD' secara murni (bebas zona waktu browser).
 */
export function addDaysToDateStr(dateStr: string, offsetDays: number): string {
  const match = DATE_RE.exec(dateStr)
  if (!match) return dateStr
  const y = Number(match[1])
  const m = Number(match[2])
  const d = Number(match[3])
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays))
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`
}

/**
 * Menentukan kunci hari ('mon'..'sun') dari tanggal 'YYYY-MM-DD' tanpa terpengaruh timezone lokal browser.
 */
export function getDayOfWeekKey(dateStr: string): DayOfWeekKey {
  const match = DATE_RE.exec(dateStr)
  if (!match) return 'mon'
  const y = Number(match[1])
  const m = Number(match[2])
  const d = Number(match[3])
  const utcDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay() // 0 = Sun .. 6 = Sat
  const map: readonly DayOfWeekKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
  return map[utcDay]
}

/**
 * Menghitung batas tanggal minimal & maksimal booking publik berdasarkan tanggal server WIB.
 */
export function getAvailableDateRange(
  serverToday: string,
  maxDaysAhead: number,
): { minDate: string; maxDate: string } {
  const clampedDays = Math.max(1, Math.min(180, Math.trunc(maxDaysAhead || 30)))
  return {
    minDate: serverToday,
    maxDate: addDaysToDateStr(serverToday, clampedDays),
  }
}

export type DateUnavailabilityReason = 'past' | 'out_of_range' | 'closed_date' | 'day_closed'

/**
 * Mengecek apakah tanggal tertentu dapat dipilih oleh pengunjung di halaman publik.
 */
export function checkPublicDateAvailability(params: {
  dateStr: string
  serverToday: string
  maxDaysAhead: number
  operatingHours: BookingOperatingHours
  closedDates: readonly string[]
}): { available: boolean; reason?: DateUnavailabilityReason; dayKey: DayOfWeekKey } {
  const { dateStr, serverToday, maxDaysAhead, operatingHours, closedDates } = params
  const dayKey = getDayOfWeekKey(dateStr)
  const { minDate, maxDate } = getAvailableDateRange(serverToday, maxDaysAhead)

  if (dateStr < minDate) {
    return { available: false, reason: 'past', dayKey }
  }
  if (dateStr > maxDate) {
    return { available: false, reason: 'out_of_range', dayKey }
  }
  if (closedDates.includes(dateStr)) {
    return { available: false, reason: 'closed_date', dayKey }
  }
  const dayConfig = operatingHours[dayKey]
  if (!dayConfig || !dayConfig.is_open) {
    return { available: false, reason: 'day_closed', dayKey }
  }

  return { available: true, dayKey }
}

/**
 * Menghasilkan daftar slot interval 1 jam dari openTime s/d (closeTime - 1 jam).
 * Contoh: generateSlots('09:00', '17:00') -> ['09:00', '10:00', ..., '16:00'].
 */
export function generateSlots(openTime: string, closeTime: string): string[] {
  const openNorm = normalizeSlotTime(openTime)
  const closeNorm = normalizeSlotTime(closeTime)
  const openMatch = HOUR_RE.exec(openNorm)
  const closeMatch = HOUR_RE.exec(closeNorm)
  if (!openMatch || !closeMatch) return []

  const openHour = Number(openMatch[1])
  const closeHour = Number(closeMatch[1])
  if (closeHour <= openHour) return []

  const slots: string[] = []
  for (let h = openHour; h < closeHour; h += 1) {
    slots.push(`${String(h).padStart(2, '0')}:00`)
  }
  return slots
}

export interface SlotAvailabilityItem {
  slotTime: string
  bookedCount: number
  quota: number
  remaining: number
  isFull: boolean
  isPast: boolean
  available: boolean
}

/**
 * Menghitung status ketersediaan tiap slot jam pada suatu tanggal (mendukung halaman publik & POS).
 * Untuk POS (allowPastTime = true), slot yang sudah lewat hari ini tetap bisa diklik selama kuota belum penuh.
 */
export function getSlotAvailability(params: {
  dateStr: string
  openTime: string
  closeTime: string
  isDayOpen: boolean
  isClosedDate?: boolean
  quota: number
  bookedSlots: readonly BookedSlotCount[]
  serverToday: string
  serverNow: string
  allowPastTime?: boolean
  allowClosedDay?: boolean
}): SlotAvailabilityItem[] {
  const {
    dateStr,
    openTime,
    closeTime,
    isDayOpen,
    isClosedDate = false,
    quota,
    bookedSlots,
    serverToday,
    serverNow,
    allowPastTime = false,
    allowClosedDay = false,
  } = params

  if (!allowClosedDay && (!isDayOpen || isClosedDate)) {
    return []
  }

  const baseSlots = generateSlots(openTime, closeTime)
  const safeQuota = Math.max(1, Math.trunc(quota || 1))
  const countMap = new Map<string, number>()

  for (const entry of bookedSlots) {
    const key = normalizeSlotTime(entry.slot_time)
    countMap.set(key, Math.max(0, Math.trunc(entry.booked_count || 0)))
  }

  return baseSlots.map((slotTime) => {
    const bookedCount = countMap.get(slotTime) ?? 0
    const remaining = Math.max(0, safeQuota - bookedCount)
    const isFull = bookedCount >= safeQuota
    const isPast =
      dateStr < serverToday || (dateStr === serverToday && slotTime <= serverNow)

    const available = !isFull && (allowPastTime || !isPast)

    return {
      slotTime,
      bookedCount,
      quota: safeQuota,
      remaining,
      isFull,
      isPast,
      available,
    }
  })
}

/**
 * Format tanggal 'YYYY-MM-DD' ke bahasa Indonesia yang rapi (contoh: 'Minggu, 14 Desember 2026').
 */
export function formatBookingDateID(dateStr: string): string {
  const match = DATE_RE.exec(dateStr)
  if (!match) return dateStr
  const y = Number(match[1])
  const m = Number(match[2])
  const d = Number(match[3])
  const utcDate = new Date(Date.UTC(y, m - 1, d))
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(utcDate)
}

function formatRupiahPlain(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
  }).format(amount)
}

export interface BuildWhatsAppMessageParams {
  template?: string | null
  businessName: string
  customerName: string
  bookingDate: string // YYYY-MM-DD atau teks terformat
  bookingTime: string // HH:00
  treatments: readonly { name: string; price?: number; quantity?: number }[]
  totalEstimate?: number
}

/**
 * Merangkai pesan WhatsApp dari template Owner dengan penggantian placeholder satu lintasan (anti-rekursi).
 */
export function buildWhatsAppMessage(params: BuildWhatsAppMessageParams): string {
  const activeTemplate =
    params.template && params.template.trim().length > 0
      ? params.template.trim().slice(0, 1000)
      : DEFAULT_BOOKING_MESSAGE_TEMPLATE

  const formattedDate = DATE_RE.test(params.bookingDate)
    ? formatBookingDateID(params.bookingDate)
    : params.bookingDate

  const computedTotal =
    params.totalEstimate ??
    params.treatments.reduce(
      (sum, item) => sum + (Number(item.price) || 0) * (Number(item.quantity) || 1),
      0,
    )

  const treatmentsText = params.treatments
    .map((t) => {
      const qty = Number(t.quantity) || 1
      const qtySuffix = qty > 1 ? ` x${qty}` : ''
      return `- ${t.name.trim()}${qtySuffix}`
    })
    .join('\n')

  const replacements: Record<string, string> = {
    business_name: params.businessName.trim(),
    customer_name: params.customerName.trim(),
    booking_date: formattedDate,
    booking_time: `${normalizeSlotTime(params.bookingTime)} WIB`,
    treatments: treatmentsText,
    total_estimate: formatRupiahPlain(computedTotal),
  }

  return activeTemplate.replace(
    /\{(business_name|customer_name|booking_date|booking_time|treatments|total_estimate)\}/g,
    (_full, key: string) => replacements[key] ?? '',
  )
}

/**
 * Menghasilkan URL deep-link wa.me dengan nomor admin ternormalisasi (62...) & pesan ter-encode penuh.
 */
export function buildWhatsAppUrl(whatsappNumber: string, message: string): string {
  const normPhone = normalizePhone(whatsappNumber)
  if (!normPhone) {
    throw new Error('Nomor WhatsApp tujuan tidak valid.')
  }
  return `https://wa.me/${normPhone}?text=${encodeURIComponent(message)}`
}

/**
 * Memastikan objek operating hours dari DB selalu memiliki 7 hari lengkap dan aman dipakai UI.
 */
export function sanitizeOperatingHours(raw: unknown): BookingOperatingHours {
  if (!raw || typeof raw !== 'object') {
    return structuredClone(DEFAULT_OPERATING_HOURS)
  }
  const record = raw as Record<string, unknown>
  const result = {} as BookingOperatingHours

  for (const key of DAY_OF_WEEK_KEYS) {
    const fallback = DEFAULT_OPERATING_HOURS[key]
    const entry = record[key]
    if (entry && typeof entry === 'object') {
      const obj = entry as Record<string, unknown>
      const openTime = normalizeSlotTime(String(obj.open_time ?? fallback.open_time))
      const closeTime = normalizeSlotTime(String(obj.close_time ?? fallback.close_time))
      result[key] = {
        is_open: typeof obj.is_open === 'boolean' ? obj.is_open : fallback.is_open,
        open_time: HOUR_RE.test(openTime) ? openTime : fallback.open_time,
        close_time: HOUR_RE.test(closeTime) ? closeTime : fallback.close_time,
      }
    } else {
      result[key] = { ...fallback }
    }
  }

  return result
}
