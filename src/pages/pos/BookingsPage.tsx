import { useState, useEffect, useCallback, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  CalendarCheck,
  Plus,
  ChevronLeft,
  ChevronRight,
  Search,
  Clock,
  Phone,
  ReceiptText,
  Pencil,
  UserX,
  XCircle,
  AlertTriangle,
  AlertCircle,
  MessageCircle,
  ExternalLink,
  SlidersHorizontal,
} from 'lucide-react'
import { toast } from 'sonner'
import POSHeader from '../../components/POSHeader'
import NavigationDrawer from '../../components/NavigationDrawer'
import Button from '../../components/ui/Button'
import Input from '../../components/ui/Input'
import Modal from '../../components/ui/Modal'
import BookingFormModal from './components/BookingFormModal'
import { useAuthStore } from '../../store/authStore'
import { useBusinessName } from '../../hooks/useBusinessName'
import { useBookingFeature } from '../../hooks/useBookingFeature'
import {
  fetchBookingsByDate,
  getBookingSlots,
  setBookingStatus,
} from '../../lib/services/bookingService'
import { fetchActiveProductsByBusiness } from '../../lib/services/productService'
import {
  HOUR_OPTIONS,
  addDaysToDateStr,
  formatBookingDateID,
  generateSlots,
  getWIBNow,
  normalizePhone,
  normalizeSlotTime,
} from '../../lib/booking'
import { formatIDR } from '../../lib/utils'
import { isProductBlockedByUnconfiguredCommission } from '../../lib/commissionCalculation'
import type {
  Booking,
  BookingSlotsSnapshot,
  BookingStatus,
  ProductItem,
} from '../../types'

type StatusFilter = 'all' | BookingStatus

const STATUS_BADGE_MAP: Record<
  BookingStatus,
  { label: string; className: string }
> = {
  confirmed: {
    label: 'Terjadwal',
    className: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  },
  completed: {
    label: 'Selesai',
    className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  no_show: {
    label: 'Tidak Datang',
    className: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  cancelled: {
    label: 'Dibatalkan',
    className: 'bg-slate-100 text-slate-600 border-slate-200',
  },
}

export default function BookingsPage() {
  const navigate = useNavigate()
  const { user } = useAuthStore()
  const businessName = useBusinessName()
  const { bookingFeatureEnabled, isLoadingBookingFeature } = useBookingFeature()

  const businessId = user?.business_id
  const isOwner = user?.role === 'owner'
  const [isMenuOpen, setIsMenuOpen] = useState(false)

  // Authoritative server date & current selected date
  const [serverToday, setServerToday] = useState<string>(() => getWIBNow().today)
  const [selectedDate, setSelectedDate] = useState<string>(() => getWIBNow().today)
  const [hasInitializedServerDate, setHasInitializedServerDate] = useState(false)

  // Schedule data
  const [bookings, setBookings] = useState<Booking[]>([])
  const [daySlotInfo, setDaySlotInfo] = useState<BookingSlotsSnapshot | null>(null)
  const [services, setServices] = useState<ProductItem[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  // View controls: 24-hour toggle, status filter & search
  const [showAll24Hours, setShowAll24Hours] = useState(false)
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [search, setSearch] = useState('')

  // Modals
  const [formModal, setFormModal] = useState<{
    open: boolean
    editing: Booking | null
    defaultSlot: string
  }>({ open: false, editing: null, defaultSlot: '' })

  const [statusConfirmModal, setStatusConfirmModal] = useState<{
    open: boolean
    booking: Booking | null
    targetStatus: 'cancelled' | 'no_show'
  }>({ open: false, booking: null, targetStatus: 'cancelled' })
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false)

  const [blockedCommissionModal, setBlockedCommissionModal] = useState<{
    customerName: string
    blockedNames: string[]
  } | null>(null)

  const servicesMap = useMemo(
    () => new Map<string, ProductItem>(services.map((s) => [s.id, s])),
    [services],
  )

  // Load active services once for Lock/Edit modal
  useEffect(() => {
    if (!businessId || isLoadingBookingFeature || !bookingFeatureEnabled) return
    let isMounted = true

    fetchActiveProductsByBusiness(businessId)
      .then((allProducts) => {
        if (!isMounted) return
        setServices(allProducts.filter((p) => p.type === 'service'))
      })
      .catch((err) => {
        console.error('Gagal memuat daftar layanan:', err)
      })

    return () => {
      isMounted = false
    }
  }, [businessId, bookingFeatureEnabled, isLoadingBookingFeature])

  const loadScheduleForDate = useCallback(
    async (targetDate: string, syncInitialToday = false) => {
      if (!businessId) return
      setIsLoading(true)
      setLoadError(null)
      try {
        const slotSnap = await getBookingSlots(targetDate)
        const effectiveDate =
          syncInitialToday && slotSnap.server_today ? slotSnap.server_today : targetDate

        const [finalSnap, list] =
          effectiveDate !== targetDate
            ? await Promise.all([
                getBookingSlots(effectiveDate),
                fetchBookingsByDate(businessId, effectiveDate),
              ])
            : [slotSnap, await fetchBookingsByDate(businessId, effectiveDate)]

        if (finalSnap.server_today) {
          setServerToday(finalSnap.server_today)
        }
        if (effectiveDate !== targetDate) {
          setSelectedDate(effectiveDate)
        }
        setDaySlotInfo(finalSnap)
        setBookings(list)
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal memuat jadwal treatment'
        setLoadError(msg)
        toast.error(msg)
      } finally {
        setIsLoading(false)
      }
    },
    [businessId],
  )

  useEffect(() => {
    if (!businessId || isLoadingBookingFeature || !bookingFeatureEnabled) return

    if (!hasInitializedServerDate) {
      setHasInitializedServerDate(true)
      loadScheduleForDate(selectedDate, true)
      return
    }

    loadScheduleForDate(selectedDate, false)
  }, [
    businessId,
    bookingFeatureEnabled,
    isLoadingBookingFeature,
    selectedDate,
    hasInitializedServerDate,
    loadScheduleForDate,
  ])

  const tomorrowDate = useMemo(() => addDaysToDateStr(serverToday, 1), [serverToday])
  const quotaPerHour = daySlotInfo?.quota ?? 1

  const counts = useMemo(() => {
    let confirmed = 0
    let completed = 0
    let no_show = 0
    let cancelled = 0
    for (const b of bookings) {
      if (b.status === 'confirmed') confirmed += 1
      else if (b.status === 'completed') completed += 1
      else if (b.status === 'no_show') no_show += 1
      else if (b.status === 'cancelled') cancelled += 1
    }
    return {
      total: bookings.length,
      confirmed,
      completed,
      no_show,
      cancelled,
    }
  }, [bookings])

  const regularHoursSet = useMemo(() => {
    if (!daySlotInfo || !daySlotInfo.is_day_open) return new Set<string>()
    return new Set(generateSlots(daySlotInfo.open_time, daySlotInfo.close_time))
  }, [daySlotInfo])

  // Total active (confirmed + completed) bookings per hour (dipakai untuk hitung sisa kuota riil)
  const activeCountPerSlot = useMemo(() => {
    const map = new Map<string, number>()
    for (const b of bookings) {
      if (b.status === 'confirmed' || b.status === 'completed') {
        const key = normalizeSlotTime(b.slot_time)
        map.set(key, (map.get(key) ?? 0) + 1)
      }
    }
    return map
  }, [bookings])

  const isFiltering = Boolean(search.trim()) || statusFilter !== 'all'

  const filteredBookings = useMemo(() => {
    const q = search.trim().toLowerCase()
    const qNormPhone = normalizePhone(q)
    return bookings.filter((b) => {
      if (statusFilter !== 'all' && b.status !== statusFilter) return false
      if (!q) return true
      const nameMatch = b.customer_name_snapshot.toLowerCase().includes(q)
      const phoneMatch =
        b.customer_phone_snapshot.toLowerCase().includes(q) ||
        (qNormPhone.length >= 4 &&
          normalizePhone(b.customer_phone_snapshot).includes(qNormPhone))
      const itemMatch = b.items.some((i) =>
        i.product_name_snapshot.toLowerCase().includes(q),
      )
      return nameMatch || phoneMatch || itemMatch
    })
  }, [bookings, statusFilter, search])

  const bookingsByHour = useMemo(() => {
    const map = new Map<string, Booking[]>()
    for (const b of filteredBookings) {
      const hour = normalizeSlotTime(b.slot_time)
      const existing = map.get(hour)
      if (existing) {
        existing.push(b)
      } else {
        map.set(hour, [b])
      }
    }
    return map
  }, [filteredBookings])

  // Daftar jam vertikal yang ditampilkan berurutan dari pagi ke malam
  const timelineHours = useMemo(() => {
    const hourSet = new Set<string>()

    if (showAll24Hours) {
      for (const h of HOUR_OPTIONS) hourSet.add(h)
    } else if (daySlotInfo?.is_day_open) {
      for (const h of generateSlots(daySlotInfo.open_time, daySlotInfo.close_time)) {
        hourSet.add(h)
      }
    } else {
      // Pada hari libur/tutup, tetap tampilkan jam standar 09:00 - 17:00 agar admin bisa langsung klik jam
      for (const h of generateSlots('09:00', '18:00')) {
        hourSet.add(h)
      }
    }

    // Selalu sertakan jam mana pun yang sudah memiliki data booking agar tidak pernah tersembunyi
    for (const b of bookings) {
      hourSet.add(normalizeSlotTime(b.slot_time))
    }

    const sorted = Array.from(hourSet).sort((a, b) => a.localeCompare(b))

    if (isFiltering) {
      return sorted.filter((h) => (bookingsByHour.get(h)?.length ?? 0) > 0)
    }

    return sorted
  }, [showAll24Hours, daySlotInfo, bookings, isFiltering, bookingsByHour])

  const openNewBookingAtSlot = (slotTime = '') => {
    setFormModal({
      open: true,
      editing: null,
      defaultSlot: slotTime,
    })
  }

  const handleProceedToCashier = (b: Booking) => {
    const blockedNames: string[] = []
    for (const item of b.items) {
      const svc = item.product_id ? servicesMap.get(item.product_id) : undefined
      if (svc && isProductBlockedByUnconfiguredCommission(svc)) {
        blockedNames.push(svc.name)
      }
    }

    if (blockedNames.length > 0) {
      setBlockedCommissionModal({
        customerName: b.customer_name_snapshot,
        blockedNames: Array.from(new Set(blockedNames)),
      })
      return
    }

    navigate(`/pos?booking=${b.id}`)
  }

  const handleConfirmStatusChange = async () => {
    const target = statusConfirmModal.booking
    if (!target) return

    setIsUpdatingStatus(true)
    try {
      await setBookingStatus(target.id, statusConfirmModal.targetStatus)
      toast.success(
        statusConfirmModal.targetStatus === 'cancelled'
          ? 'Jadwal dibatalkan dan kuota jam telah dibuka kembali'
          : 'Jadwal ditandai Tidak Datang dan kuota jam telah dibuka kembali',
      )
      setStatusConfirmModal({ open: false, booking: null, targetStatus: 'cancelled' })
      await loadScheduleForDate(selectedDate, false)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memperbarui status jadwal'
      toast.error(msg)
    } finally {
      setIsUpdatingStatus(false)
    }
  }

  if (!isLoadingBookingFeature && !bookingFeatureEnabled) {
    return (
      <div className="min-h-svh bg-slate-100 flex flex-col">
        <POSHeader
          subtitle="Jadwal Treatment"
          businessName={businessName}
          onMenuClick={() => setIsMenuOpen(true)}
        />
        <NavigationDrawer isOpen={isMenuOpen} onClose={() => setIsMenuOpen(false)} />
        <main className="flex-1 max-w-xl mx-auto w-full p-6 flex items-center justify-center">
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs text-center space-y-3">
            <AlertCircle size={36} className="mx-auto text-slate-400" />
            <h1 className="text-base font-bold text-slate-900">
              Fitur Jadwal Treatment Tidak Aktif
            </h1>
            <p className="text-xs sm:text-sm text-slate-500">
              Modul Online Booking & Jadwal Treatment belum diaktifkan untuk akun bisnis ini.
            </p>
            <Button variant="secondary" size="sm" onClick={() => navigate('/pos')}>
              Kembali ke Transaksi
            </Button>
          </div>
        </main>
      </div>
    )
  }

  return (
    <div className="min-h-svh bg-slate-100 flex flex-col">
      <POSHeader
        subtitle="Jadwal Treatment"
        businessName={businessName}
        onMenuClick={() => setIsMenuOpen(true)}
      />

      <NavigationDrawer isOpen={isMenuOpen} onClose={() => setIsMenuOpen(false)} />

      <main className="flex-1 max-w-5xl mx-auto w-full p-4 sm:p-6 space-y-4">
        {/* Header & Secondary Free-Hour Button */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900">Jadwal Treatment</h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Klik langsung pada baris jam yang kosong di bawah untuk menambahkan jadwal booking
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAll24Hours((prev) => !prev)}
              className={`px-3 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                showAll24Hours
                  ? 'bg-indigo-50 border-indigo-200 text-indigo-700'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {showAll24Hours ? 'Jam Operasional Saja' : 'Tampilkan 24 Jam'}
            </button>
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Plus size={15} />}
              onClick={() => openNewBookingAtSlot('')}
              className="shrink-0"
            >
              Tambah Booking
            </Button>
          </div>
        </div>

        {/* Date Navigation Bar */}
        <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setSelectedDate((d) => addDaysToDateStr(d, -1))}
              className="p-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
              aria-label="Hari sebelumnya"
            >
              <ChevronLeft size={18} />
            </button>

            <input
              type="date"
              value={selectedDate}
              onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-semibold text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-500"
            />

            <button
              type="button"
              onClick={() => setSelectedDate((d) => addDaysToDateStr(d, 1))}
              className="p-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
              aria-label="Hari berikutnya"
            >
              <ChevronRight size={18} />
            </button>

            <div className="flex items-center gap-1.5 ml-1">
              <button
                type="button"
                onClick={() => setSelectedDate(serverToday)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                  selectedDate === serverToday
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                Hari Ini
              </button>
              <button
                type="button"
                onClick={() => setSelectedDate(tomorrowDate)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                  selectedDate === tomorrowDate
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                Besok
              </button>
            </div>
          </div>

          <div className="text-xs sm:text-sm font-semibold text-slate-700">
            {formatBookingDateID(selectedDate)}
            {daySlotInfo ? (
              <span className="text-xs font-normal text-slate-500 ml-2">
                • Kuota {quotaPerHour}/jam
              </span>
            ) : null}
          </div>
        </div>

        {/* Holiday / Closed Day Info Banner */}
        {daySlotInfo && (daySlotInfo.is_closed_date || !daySlotInfo.is_day_open) && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
            <AlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold">
                {daySlotInfo.is_closed_date
                  ? `Tanggal Libur Khusus${daySlotInfo.closed_note ? `: ${daySlotInfo.closed_note}` : ''}`
                  : 'Hari Libur Operasional Rutin'}
              </span>
              <span className="block sm:inline sm:ml-1.5 text-amber-800">
                Halaman publik tertutup untuk tanggal ini, namun Admin tetap dapat mengklik slot jam
                di bawah untuk jadwal khusus.
              </span>
            </div>
          </div>
        )}

        {/* Daily Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {[
            {
              key: 'confirmed',
              label: 'Terjadwal',
              val: counts.confirmed,
              tone: 'text-indigo-700 bg-indigo-50 border-indigo-100',
            },
            {
              key: 'completed',
              label: 'Selesai',
              val: counts.completed,
              tone: 'text-emerald-700 bg-emerald-50 border-emerald-100',
            },
            {
              key: 'no_show',
              label: 'Tidak Datang',
              val: counts.no_show,
              tone: 'text-amber-800 bg-amber-50 border-amber-100',
            },
            {
              key: 'cancelled',
              label: 'Dibatalkan',
              val: counts.cancelled,
              tone: 'text-slate-600 bg-slate-100 border-slate-200',
            },
          ].map((m) => (
            <div
              key={m.key}
              className={`rounded-xl border p-3 flex items-center justify-between ${m.tone}`}
            >
              <span className="text-xs font-medium">{m.label}</span>
              <span className="text-lg font-bold">{m.val}</span>
            </div>
          ))}
        </div>

        {/* Search & Status Filter */}
        <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
          <div className="flex-1">
            <Input
              placeholder="Cari nama pelanggan, nomor HP, atau nama treatment..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              leftIcon={<Search size={16} />}
            />
          </div>

          <div className="flex gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto">
            {(
              [
                { id: 'all', label: `Semua Jam` },
                { id: 'confirmed', label: `Terjadwal (${counts.confirmed})` },
                { id: 'completed', label: `Selesai (${counts.completed})` },
                { id: 'no_show', label: 'Tidak Datang' },
                { id: 'cancelled', label: 'Dibatalkan' },
              ] as { id: StatusFilter; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-all cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-white text-indigo-700 font-semibold shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Error Banner */}
        {loadError && (
          <div className="p-4 bg-red-50 border border-red-200 rounded-xl flex items-center justify-between text-red-700 text-sm">
            <span>{loadError}</span>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => loadScheduleForDate(selectedDate, false)}
            >
              Coba Lagi
            </Button>
          </div>
        )}

        {/* Vertical Hourly Schedule Timeline */}
        {isLoading ? (
          <div className="bg-white rounded-2xl border border-slate-200 py-16 flex flex-col items-center justify-center gap-3 text-slate-400">
            <div className="w-8 h-8 border-3 border-indigo-600 border-t-transparent rounded-full animate-spin" />
            <p className="text-sm font-medium">Memuat jadwal harian...</p>
          </div>
        ) : timelineHours.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 py-14 px-4 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
              <CalendarCheck size={24} />
            </div>
            <h2 className="text-base font-bold text-slate-900">
              Tidak Ada Jadwal yang Cocok dengan Filter
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 max-w-sm mx-auto">
              Ubah kata kunci pencarian atau tampilkan kembali seluruh list jam harian.
            </p>
            {isFiltering && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setSearch('')
                  setStatusFilter('all')
                }}
              >
                Tampilkan Semua Jam
              </Button>
            )}
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs divide-y divide-slate-200 overflow-hidden">
            {timelineHours.map((hour) => {
              const hourBookings = bookingsByHour.get(hour) ?? []
              const activeBookedCount = activeCountPerSlot.get(hour) ?? 0
              const remainingQuota = Math.max(0, quotaPerHour - activeBookedCount)
              const isSlotFull = activeBookedCount >= quotaPerHour
              const isOverQuota = activeBookedCount > quotaPerHour
              const isOutsideRegular =
                Boolean(daySlotInfo) &&
                (!daySlotInfo!.is_day_open || !regularHoursSet.has(hour))

              return (
                <div
                  key={hour}
                  className={`flex flex-col sm:flex-row transition-colors ${
                    hourBookings.length === 0 ? 'hover:bg-indigo-50/30' : ''
                  }`}
                >
                  {/* Kolom Kiri: Label Jam Vertikal & Indikator Kuota */}
                  <div className="sm:w-40 shrink-0 px-4 py-3.5 sm:py-4 bg-slate-50/70 sm:border-r border-b sm:border-b-0 border-slate-200/80 flex sm:flex-col sm:items-start items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      <Clock
                        size={15}
                        className={
                          activeBookedCount > 0 ? 'text-indigo-600' : 'text-slate-400'
                        }
                      />
                      <span className="text-sm sm:text-base font-bold text-slate-900 font-mono">
                        {hour}
                      </span>
                      <span className="text-[11px] text-slate-400 font-medium">WIB</span>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`text-[11px] px-2 py-0.5 rounded-full font-semibold border ${
                          isSlotFull
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : activeBookedCount > 0
                              ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        }`}
                      >
                        {isSlotFull
                          ? `Penuh (${activeBookedCount}/${quotaPerHour})`
                          : `${activeBookedCount}/${quotaPerHour} Terisi`}
                      </span>

                      {isOutsideRegular && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 font-medium">
                          Luar Jam Buka
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Kolom Kanan: Slot Kosong yang Bisa Diklik Langsung ATAU Daftar Booking di Jam Ini */}
                  <div className="flex-1 p-3 sm:p-4 space-y-2.5 min-w-0">
                    {hourBookings.length === 0 ? (
                      isSlotFull ? (
                        <div className="w-full min-h-14 px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-400 flex items-center justify-center">
                          Kuota jam {hour} sudah penuh
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openNewBookingAtSlot(hour)}
                          className="w-full min-h-14 px-4 py-3 rounded-xl border-2 border-dashed border-slate-200 hover:border-indigo-400 hover:bg-indigo-50/50 text-left flex items-center justify-between gap-3 group transition-all cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-lg bg-slate-100 group-hover:bg-indigo-600 text-slate-500 group-hover:text-white flex items-center justify-center transition-colors shrink-0">
                              <Plus size={16} />
                            </div>
                            <div>
                              <p className="text-xs sm:text-sm font-semibold text-slate-700 group-hover:text-indigo-700">
                                Tambah Booking Jam {hour}
                              </p>
                              <p className="text-[11px] text-slate-400">
                                Slot kosong • Tersedia {remainingQuota} kuota
                              </p>
                            </div>
                          </div>
                          <span className="text-xs font-semibold text-indigo-600 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                            + Lock Jadwal
                          </span>
                        </button>
                      )
                    ) : (
                      <>
                        {hourBookings.map((b) => {
                          const badge = STATUS_BADGE_MAP[b.status]
                          const isActiveBooking =
                            b.status === 'confirmed' || b.status === 'completed'
                          const estTotal = b.items.reduce(
                            (sum, item) => sum + item.unit_price_snapshot * item.quantity,
                            0,
                          )
                          const waChatUrl = `https://wa.me/${normalizePhone(b.customer_phone_snapshot)}`

                          return (
                            <div
                              key={b.id}
                              className={`rounded-xl border p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
                                b.status === 'confirmed'
                                  ? 'bg-white border-indigo-200/90 shadow-2xs'
                                  : b.status === 'completed'
                                    ? 'bg-emerald-50/30 border-emerald-200/80'
                                    : 'bg-slate-50/70 border-slate-200 opacity-85'
                              }`}
                            >
                              <div className="space-y-2 flex-1 min-w-0">
                                {/* Status + Customer Info */}
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span
                                    className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${badge.className}`}
                                  >
                                    {badge.label}
                                  </span>

                                  <h3 className="text-sm sm:text-base font-bold text-slate-900">
                                    {b.customer_name_snapshot}
                                  </h3>

                                  <a
                                    href={waChatUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:text-emerald-800 bg-emerald-50 hover:bg-emerald-100 px-2 py-0.5 rounded-lg transition-colors"
                                  >
                                    <Phone size={11} />
                                    <span>{b.customer_phone_snapshot}</span>
                                    <MessageCircle size={11} />
                                  </a>

                                  {isActiveBooking && isOverQuota && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-rose-50 text-rose-700 border border-rose-200">
                                      <AlertTriangle size={10} /> Melebihi kuota baru
                                    </span>
                                  )}
                                </div>

                                {/* Treatments */}
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {b.items.map((item) => {
                                    const svc = item.product_id
                                      ? servicesMap.get(item.product_id)
                                      : undefined
                                    const isUnconfComm =
                                      b.status === 'confirmed' &&
                                      Boolean(
                                        svc && isProductBlockedByUnconfiguredCommission(svc),
                                      )

                                    return (
                                      <span
                                        key={item.id}
                                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg border text-xs font-medium ${
                                          isUnconfComm
                                            ? 'bg-amber-50 border-amber-300 text-amber-900'
                                            : 'bg-slate-100/80 border-slate-200 text-slate-700'
                                        }`}
                                      >
                                        <span>{item.product_name_snapshot}</span>
                                        {item.quantity > 1 && (
                                          <strong className="text-indigo-600">
                                            ×{item.quantity}
                                          </strong>
                                        )}
                                        {isUnconfComm && (
                                          <span className="ml-0.5 text-[10px] font-bold text-amber-800 bg-amber-200/70 px-1.5 py-0.2 rounded-full">
                                            Bobot Belum Diatur
                                          </span>
                                        )}
                                      </span>
                                    )
                                  })}
                                  <span className="text-xs font-bold text-indigo-700 ml-1">
                                    • Est. {formatIDR(estTotal)}
                                  </span>
                                </div>

                                {b.notes && (
                                  <p className="text-xs text-slate-500 bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-1">
                                    Catatan: {b.notes}
                                  </p>
                                )}

                                {/* Linked Transaction */}
                                {b.transaction && (
                                  <div>
                                    {b.status === 'completed' ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          navigate(`/pos/transactions/${b.transaction!.id}`)
                                        }
                                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700 hover:text-indigo-800 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1 rounded-lg border border-indigo-200 transition-colors cursor-pointer"
                                      >
                                        <ReceiptText size={12} />
                                        <span>Nota: {b.transaction.invoice_no}</span>
                                        <ExternalLink size={11} />
                                      </button>
                                    ) : b.transaction.status === 'voided' ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          navigate(`/pos/transactions/${b.transaction!.id}`)
                                        }
                                        className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 px-2.5 py-1 rounded-lg border border-amber-200 transition-colors cursor-pointer"
                                      >
                                        <AlertTriangle size={12} />
                                        <span>
                                          Nota {b.transaction.invoice_no} di-void (siap diproses
                                          ulang)
                                        </span>
                                      </button>
                                    ) : null}
                                  </div>
                                )}
                              </div>

                              {/* Actions for Confirmed Bookings */}
                              {b.status === 'confirmed' && (
                                <div className="flex flex-wrap sm:flex-nowrap lg:flex-col items-stretch lg:items-end gap-1.5 shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-slate-100">
                                  <Button
                                    variant="primary"
                                    size="sm"
                                    leftIcon={<ReceiptText size={14} />}
                                    onClick={() => handleProceedToCashier(b)}
                                    className="flex-1 sm:flex-initial"
                                  >
                                    Proses ke Kasir
                                  </Button>

                                  <div className="flex items-center gap-1 justify-end">
                                    <Button
                                      variant="secondary"
                                      size="sm"
                                      leftIcon={<Pencil size={12} />}
                                      onClick={() =>
                                        setFormModal({
                                          open: true,
                                          editing: b,
                                          defaultSlot: hour,
                                        })
                                      }
                                    >
                                      Ubah
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      leftIcon={<UserX size={12} />}
                                      onClick={() =>
                                        setStatusConfirmModal({
                                          open: true,
                                          booking: b,
                                          targetStatus: 'no_show',
                                        })
                                      }
                                      className="text-amber-700 hover:bg-amber-50"
                                    >
                                      Tidak Datang
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      leftIcon={<XCircle size={12} />}
                                      onClick={() =>
                                        setStatusConfirmModal({
                                          open: true,
                                          booking: b,
                                          targetStatus: 'cancelled',
                                        })
                                      }
                                      className="text-red-600 hover:bg-red-50"
                                    >
                                      Batalkan
                                    </Button>
                                  </div>
                                </div>
                              )}
                            </div>
                          )
                        })}

                        {/* Tombol Tambah Booking lagi di jam yang sama bila sisa kuota > 0 */}
                        {!isFiltering && remainingQuota > 0 && (
                          <button
                            type="button"
                            onClick={() => openNewBookingAtSlot(hour)}
                            className="w-full px-3.5 py-2 rounded-xl border border-dashed border-indigo-200 hover:border-indigo-400 hover:bg-indigo-50/50 text-xs font-semibold text-indigo-600 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <Plus size={14} />
                            <span>
                              Tambah Booking Jam {hour} (Sisa {remainingQuota} kuota)
                            </span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </main>

      {/* Modal Lock / Ubah Jadwal */}
      {formModal.open && businessId && (
        <BookingFormModal
          key={
            formModal.editing?.id ??
            `new-${selectedDate}-${formModal.defaultSlot || 'any'}`
          }
          isOpen={formModal.open}
          onClose={() => setFormModal({ open: false, editing: null, defaultSlot: '' })}
          businessId={businessId}
          defaultDate={selectedDate}
          defaultSlot={formModal.defaultSlot}
          services={services}
          editingBooking={formModal.editing}
          onSaved={(saved) => {
            setFormModal({ open: false, editing: null, defaultSlot: '' })
            if (saved.booking_date !== selectedDate) {
              setSelectedDate(saved.booking_date)
            } else {
              loadScheduleForDate(selectedDate, false)
            }
          }}
        />
      )}

      {/* Modal Konfirmasi Batalkan / Tidak Datang */}
      <Modal
        isOpen={statusConfirmModal.open}
        onClose={() =>
          !isUpdatingStatus &&
          setStatusConfirmModal((prev) => ({ ...prev, open: false }))
        }
        title={
          statusConfirmModal.targetStatus === 'cancelled'
            ? 'Batalkan Jadwal Treatment?'
            : 'Tandai Pelanggan Tidak Datang?'
        }
        size="sm"
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={isUpdatingStatus}
              onClick={() =>
                setStatusConfirmModal((prev) => ({ ...prev, open: false }))
              }
            >
              Kembali
            </Button>
            <Button
              variant="danger"
              size="sm"
              isLoading={isUpdatingStatus}
              onClick={handleConfirmStatusChange}
            >
              {statusConfirmModal.targetStatus === 'cancelled'
                ? 'Ya, Batalkan Jadwal'
                : 'Ya, Tandai Tidak Datang'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-600 leading-relaxed">
          Jadwal atas nama{' '}
          <strong className="text-slate-900">
            {statusConfirmModal.booking?.customer_name_snapshot}
          </strong>{' '}
          pada jam{' '}
          <strong className="text-slate-900">
            {statusConfirmModal.booking
              ? normalizeSlotTime(statusConfirmModal.booking.slot_time)
              : ''}{' '}
            WIB
          </strong>{' '}
          akan ditandai sebagai{' '}
          <strong>
            {statusConfirmModal.targetStatus === 'cancelled' ? 'Dibatalkan' : 'Tidak Datang'}
          </strong>
          . Kuota slot pada jam tersebut akan langsung dibuka kembali untuk pelanggan lain.
        </p>
      </Modal>

      {/* Modal Blokir Proses ke Kasir jika Ada Layanan Berkomisi Belum Diatur */}
      <Modal
        isOpen={Boolean(blockedCommissionModal)}
        onClose={() => setBlockedCommissionModal(null)}
        title="Komisi Layanan Belum Diatur"
        size="sm"
        footer={
          <div className="flex items-center justify-between w-full gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setBlockedCommissionModal(null)}
            >
              {isOwner ? 'Tutup' : 'Mengerti'}
            </Button>
            {isOwner && (
              <Button
                variant="primary"
                size="sm"
                leftIcon={<SlidersHorizontal size={14} />}
                onClick={() => {
                  setBlockedCommissionModal(null)
                  navigate('/pos/commissions')
                }}
              >
                Buka Pengaturan Komisi
              </Button>
            )}
          </div>
        }
      >
        <div className="space-y-3">
          <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-xl space-y-2">
            <div className="flex items-start gap-2.5">
              <AlertTriangle size={18} className="text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-amber-950 leading-snug">
                  Jadwal belum dapat diproses ke kasir
                </p>
                <p className="text-xs text-amber-900 leading-relaxed">
                  Jadwal atas nama{' '}
                  <strong>{blockedCommissionModal?.customerName}</strong> memuat layanan
                  berkomisi yang nominal & bobot pembagiannya belum diatur:
                </p>
              </div>
            </div>

            <ul className="pl-6 list-disc text-xs font-semibold text-amber-950 space-y-0.5">
              {blockedCommissionModal?.blockedNames.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            {isOwner
              ? 'Lengkapi pengaturan komisi layanan di atas terlebih dahulu agar seluruh item jadwal masuk ke keranjang kasir secara utuh.'
              : 'Hubungi Owner untuk melengkapi pengaturan komisi layanan di atas pada menu Komisi sebelum memproses jadwal ini ke kasir.'}
          </p>
        </div>
      </Modal>
    </div>
  )
}
