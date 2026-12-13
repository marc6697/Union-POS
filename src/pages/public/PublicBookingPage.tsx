import { useState, useEffect, useMemo, useId } from 'react'
import { useParams } from 'react-router-dom'
import {
  Scissors,
  Package,
  Clock,
  Calendar,
  Check,
  Plus,
  Search,
  MessageCircle,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Sparkles,
  CalendarOff,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  getPublicBookingPage,
  getPublicBookedSlots,
} from '../../lib/services/bookingService'
import {
  DAY_LABELS_ID,
  DAY_OF_WEEK_KEYS,
  addDaysToDateStr,
  buildWhatsAppMessage,
  buildWhatsAppUrl,
  checkPublicDateAvailability,
  formatBookingDateID,
  getAvailableDateRange,
  getDayOfWeekKey,
  getSlotAvailability,
} from '../../lib/booking'
import { formatIDR } from '../../lib/utils'
import type { BookedSlotCount, PublicBookingPageData, PublicCatalogItem } from '../../types'

function findInitialSelectableDate(data: PublicBookingPageData): string {
  for (let offset = 0; offset <= data.booking_max_days_ahead; offset += 1) {
    const candidate = addDaysToDateStr(data.server_today, offset)
    const check = checkPublicDateAvailability({
      dateStr: candidate,
      serverToday: data.server_today,
      maxDaysAhead: data.booking_max_days_ahead,
      operatingHours: data.booking_operating_hours,
      closedDates: data.closed_dates,
    })
    if (!check.available) continue

    const dayCfg = data.booking_operating_hours[check.dayKey]
    const slots = getSlotAvailability({
      dateStr: candidate,
      openTime: dayCfg.open_time,
      closeTime: dayCfg.close_time,
      isDayOpen: dayCfg.is_open,
      quota: data.booking_slot_quota,
      bookedSlots: [],
      serverToday: data.server_today,
      serverNow: data.server_now,
    })

    if (slots.some((s) => s.available)) {
      return candidate
    }
  }

  return data.server_today
}

export default function PublicBookingPage() {
  const { slug } = useParams<{ slug: string }>()
  const nameInputId = useId()
  const dateInputId = useId()
  const searchInputId = useId()
  const statusAlertId = useId()

  const [pageData, setPageData] = useState<PublicBookingPageData | null>(null)
  const [isLoadingPage, setIsLoadingPage] = useState(true)
  const [notFound, setNotFound] = useState(false)

  // UI & Catalog state
  const [activeTab, setActiveTab] = useState<'service' | 'product'>('service')
  const [searchQuery, setSearchQuery] = useState('')
  const [showHoursDetail, setShowHoursDetail] = useState(false)
  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>([])

  // Booking form state
  const [selectedDate, setSelectedDate] = useState('')
  const [selectedSlot, setSelectedSlot] = useState<string | null>(null)
  const [bookedSlots, setBookedSlots] = useState<BookedSlotCount[]>([])
  const [isLoadingSlots, setIsLoadingSlots] = useState(false)
  const [customerName, setCustomerName] = useState('')
  const [nameTouched, setNameTouched] = useState(false)
  const [formNotice, setFormNotice] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  // Load initial public page data
  useEffect(() => {
    let isMounted = true

    async function loadPage() {
      if (!slug) {
        if (isMounted) {
          setNotFound(true)
          setIsLoadingPage(false)
        }
        return
      }

      try {
        const data = await getPublicBookingPage(slug)
        if (!isMounted) return

        if (!data) {
          setNotFound(true)
          document.title = 'Halaman Tidak Ditemukan'
          return
        }

        setPageData(data)
        document.title = `${data.business_name} — Menu & Booking Online`

        const hasServices = data.items.some((i) => i.type === 'service')
        const hasProducts = data.items.some((i) => i.type === 'product')
        if (!hasServices && hasProducts) {
          setActiveTab('product')
        }

        if (data.booking_accepting) {
          setSelectedDate(findInitialSelectableDate(data))
        }
      } catch {
        if (isMounted) {
          setNotFound(true)
          document.title = 'Halaman Tidak Ditemukan'
        }
      } finally {
        if (isMounted) {
          setIsLoadingPage(false)
        }
      }
    }

    loadPage()

    return () => {
      isMounted = false
    }
  }, [slug])

  // Load booked slots whenever selectedDate changes on an open date
  const pageAccepting = pageData?.booking_accepting ?? false
  const pageServerToday = pageData?.server_today ?? ''
  const pageMaxDaysAhead = pageData?.booking_max_days_ahead ?? 30
  const pageOperatingHours = pageData?.booking_operating_hours
  const pageClosedDates = pageData?.closed_dates

  useEffect(() => {
    if (
      !slug ||
      !pageAccepting ||
      !selectedDate ||
      !pageServerToday ||
      !pageOperatingHours ||
      !pageClosedDates
    ) {
      return
    }

    const dateCheck = checkPublicDateAvailability({
      dateStr: selectedDate,
      serverToday: pageServerToday,
      maxDaysAhead: pageMaxDaysAhead,
      operatingHours: pageOperatingHours,
      closedDates: pageClosedDates,
    })

    if (!dateCheck.available) {
      return
    }

    let isMounted = true

    async function fetchSlots() {
      setIsLoadingSlots(true)
      try {
        const fresh = await getPublicBookedSlots(slug!, selectedDate)
        if (!isMounted) return

        if (!fresh) {
          setNotFound(true)
          return
        }

        setBookedSlots(fresh.slots)
        setPageData((prev) =>
          prev
            ? {
                ...prev,
                booking_accepting: fresh.booking_accepting,
                booking_slot_quota: fresh.quota,
                server_today: fresh.server_today,
                server_now: fresh.server_now,
                closed_dates:
                  fresh.is_closed_date && !prev.closed_dates.includes(selectedDate)
                    ? [...prev.closed_dates, selectedDate]
                    : prev.closed_dates,
              }
            : prev,
        )
      } catch (err) {
        console.error('Gagal memuat ketersediaan slot:', err)
      } finally {
        if (isMounted) {
          setIsLoadingSlots(false)
        }
      }
    }

    fetchSlots()

    return () => {
      isMounted = false
    }
  }, [
    slug,
    selectedDate,
    pageAccepting,
    pageServerToday,
    pageMaxDaysAhead,
    pageOperatingHours,
    pageClosedDates,
  ])

  const services = useMemo(
    () => (pageData ? pageData.items.filter((i) => i.type === 'service') : []),
    [pageData],
  )
  const products = useMemo(
    () => (pageData ? pageData.items.filter((i) => i.type === 'product') : []),
    [pageData],
  )

  const filteredItems = useMemo(() => {
    const source = activeTab === 'service' ? services : products
    const q = searchQuery.trim().toLowerCase()
    if (!q) return source
    return source.filter((item) => item.name.toLowerCase().includes(q))
  }, [activeTab, services, products, searchQuery])

  const selectedTreatments = useMemo(() => {
    const map = new Map<string, PublicCatalogItem>(services.map((s) => [s.id, s]))
    return selectedServiceIds
      .map((id) => map.get(id))
      .filter((item): item is PublicCatalogItem => Boolean(item))
  }, [services, selectedServiceIds])

  const estimatedTotal = useMemo(
    () => selectedTreatments.reduce((sum, item) => sum + item.selling_price, 0),
    [selectedTreatments],
  )

  const dateRange = useMemo(() => {
    if (!pageData) return { minDate: '', maxDate: '' }
    return getAvailableDateRange(pageData.server_today, pageData.booking_max_days_ahead)
  }, [pageData])

  const quickDatePills = useMemo(() => {
    if (!pageData) return []
    const count = Math.min(14, pageData.booking_max_days_ahead + 1)
    return Array.from({ length: count }, (_, idx) => {
      const dateStr = addDaysToDateStr(pageData.server_today, idx)
      const check = checkPublicDateAvailability({
        dateStr,
        serverToday: pageData.server_today,
        maxDaysAhead: pageData.booking_max_days_ahead,
        operatingHours: pageData.booking_operating_hours,
        closedDates: pageData.closed_dates,
      })
      const [, monthStr, dayStr] = dateStr.split('-')
      const monthNames = [
        'Jan',
        'Feb',
        'Mar',
        'Apr',
        'Mei',
        'Jun',
        'Jul',
        'Agu',
        'Sep',
        'Okt',
        'Nov',
        'Des',
      ]
      return {
        dateStr,
        dayLabel: idx === 0 ? 'Hari Ini' : idx === 1 ? 'Besok' : DAY_LABELS_ID[check.dayKey],
        dateNumber: `${Number(dayStr)} ${monthNames[Number(monthStr) - 1] ?? ''}`,
        available: check.available,
      }
    })
  }, [pageData])

  const selectedDateStatus = useMemo(() => {
    if (!pageData || !selectedDate) return null
    return checkPublicDateAvailability({
      dateStr: selectedDate,
      serverToday: pageData.server_today,
      maxDaysAhead: pageData.booking_max_days_ahead,
      operatingHours: pageData.booking_operating_hours,
      closedDates: pageData.closed_dates,
    })
  }, [pageData, selectedDate])

  const slotsForSelectedDate = useMemo(() => {
    if (!pageData || !selectedDate || !selectedDateStatus?.available) return []
    const dayCfg = pageData.booking_operating_hours[selectedDateStatus.dayKey]
    return getSlotAvailability({
      dateStr: selectedDate,
      openTime: dayCfg.open_time,
      closeTime: dayCfg.close_time,
      isDayOpen: dayCfg.is_open,
      isClosedDate: pageData.closed_dates.includes(selectedDate),
      quota: pageData.booking_slot_quota,
      bookedSlots,
      serverToday: pageData.server_today,
      serverNow: pageData.server_now,
    })
  }, [pageData, selectedDate, selectedDateStatus, bookedSlots])

  const activeSelectedSlot = useMemo(() => {
    if (!selectedSlot) return null
    const found = slotsForSelectedDate.find((s) => s.slotTime === selectedSlot)
    return found && found.available ? found.slotTime : null
  }, [selectedSlot, slotsForSelectedDate])

  const todayStatus = useMemo(() => {
    if (!pageData) return { isOpen: false, label: '' }
    if (pageData.closed_dates.includes(pageData.server_today)) {
      return { isOpen: false, label: 'Hari Ini Tutup (Libur Khusus)' }
    }
    const todayKey = getDayOfWeekKey(pageData.server_today)
    const cfg = pageData.booking_operating_hours[todayKey]
    if (!cfg?.is_open) {
      return { isOpen: false, label: `Hari Ini Libur (${DAY_LABELS_ID[todayKey]})` }
    }
    return {
      isOpen: true,
      label: `Buka Hari Ini • ${cfg.open_time} – ${cfg.close_time} WIB`,
    }
  }, [pageData])

  const toggleServiceSelection = (serviceId: string) => {
    setFormNotice(null)
    setSelectedServiceIds((prev) =>
      prev.includes(serviceId) ? prev.filter((id) => id !== serviceId) : [...prev, serviceId],
    )
  }

  const handleDateChange = (nextDate: string) => {
    setSelectedDate(nextDate)
    setSelectedSlot(null)
    setBookedSlots([])
    setFormNotice(null)
  }

  const trimmedName = customerName.trim()
  const isNameInvalid = nameTouched && trimmedName.length === 0

  const canSubmit =
    Boolean(pageData?.booking_accepting) &&
    selectedTreatments.length > 0 &&
    Boolean(selectedDateStatus?.available) &&
    Boolean(activeSelectedSlot) &&
    trimmedName.length > 0 &&
    !isLoadingSlots

  const handleBookingSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!slug || !pageData || !canSubmit || !activeSelectedSlot) return

    setIsSubmitting(true)
    setFormNotice(null)

    try {
      // Cek ulang ketersediaan slot & status penerimaan booking ke server tepat sebelum membuka WA (AC-14)
      const fresh = await getPublicBookedSlots(slug, selectedDate)
      if (!fresh) {
        setNotFound(true)
        return
      }

      if (!fresh.booking_accepting) {
        setPageData((prev) => (prev ? { ...prev, booking_accepting: false } : prev))
        toast.error('Mohon maaf, penerimaan booking online baru saja ditutup.')
        return
      }

      if (!fresh.is_day_open || fresh.is_closed_date) {
        setPageData((prev) =>
          prev
            ? {
                ...prev,
                closed_dates:
                  fresh.is_closed_date && !prev.closed_dates.includes(selectedDate)
                    ? [...prev.closed_dates, selectedDate]
                    : prev.closed_dates,
              }
            : prev,
        )
        setSelectedSlot(null)
        setFormNotice('Tanggal yang dipilih sedang tutup/libur. Silakan pilih tanggal lain.')
        toast.error('Tanggal yang dipilih tidak lagi tersedia.')
        return
      }

      const freshSlots = getSlotAvailability({
        dateStr: selectedDate,
        openTime: fresh.open_time,
        closeTime: fresh.close_time,
        isDayOpen: fresh.is_day_open,
        isClosedDate: fresh.is_closed_date,
        quota: fresh.quota,
        bookedSlots: fresh.slots,
        serverToday: fresh.server_today,
        serverNow: fresh.server_now,
      })

      const targetSlot = freshSlots.find((s) => s.slotTime === activeSelectedSlot)
      setBookedSlots(fresh.slots)
      setPageData((prev) =>
        prev
          ? {
              ...prev,
              booking_slot_quota: fresh.quota,
              server_today: fresh.server_today,
              server_now: fresh.server_now,
            }
          : prev,
      )

      if (!targetSlot || !targetSlot.available) {
        setSelectedSlot(null)
        const reasonText = targetSlot?.isFull
          ? `Maaf, slot jam ${activeSelectedSlot} WIB baru saja penuh. Silakan pilih jam lain.`
          : `Maaf, slot jam ${activeSelectedSlot} WIB sudah tidak tersedia. Silakan pilih jam lain.`
        setFormNotice(reasonText)
        toast.error(reasonText)
        return
      }

      const message = buildWhatsAppMessage({
        template: pageData.booking_message_template,
        businessName: pageData.business_name,
        customerName: trimmedName,
        bookingDate: selectedDate,
        bookingTime: activeSelectedSlot,
        treatments: selectedTreatments.map((t) => ({
          name: t.name,
          price: t.selling_price,
          quantity: 1,
        })),
        totalEstimate: estimatedTotal,
      })

      const waUrl = buildWhatsAppUrl(pageData.booking_whatsapp_number, message)
      window.location.href = waUrl
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Gagal memverifikasi ketersediaan jadwal. Silakan coba lagi.'
      setFormNotice(msg)
      toast.error(msg)
    } finally {
      setIsSubmitting(false)
    }
  }

  // Loading state
  if (isLoadingPage) {
    return (
      <div className="min-h-svh bg-slate-50 flex flex-col items-center justify-center p-6 text-slate-500">
        <div className="w-9 h-9 border-3 border-indigo-600 border-t-transparent rounded-full animate-spin mb-3" />
        <p className="text-sm font-medium">Memuat katalog & jadwal...</p>
      </div>
    )
  }

  // Identical Generic Not-Found / Disabled State (AC-02)
  if (notFound || !pageData) {
    return (
      <div className="min-h-svh bg-slate-50 flex flex-col">
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 shadow-xs p-8 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
              <AlertCircle size={24} aria-hidden="true" />
            </div>
            <h1 className="text-lg font-bold text-slate-900">Halaman Tidak Ditemukan</h1>
            <p className="text-sm text-slate-500 leading-relaxed">
              Halaman menu atau reservasi yang Anda tuju tidak ditemukan atau sedang tidak aktif.
            </p>
          </div>
        </main>
      </div>
    )
  }

  const showCategoryTabs = services.length > 0 && products.length > 0

  return (
    <div className="min-h-svh bg-slate-50 flex flex-col text-slate-900">
      {/* Header Profil Salon */}
      <header className="bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white">
        <div className="max-w-3xl mx-auto px-4 pt-8 pb-7 space-y-4">
          <div className="flex items-start gap-3.5">
            <div
              aria-hidden="true"
              className="w-13 h-13 rounded-2xl bg-white/15 backdrop-blur border border-white/20 flex items-center justify-center shrink-0 text-xl font-bold text-white shadow-md"
            >
              {pageData.business_name.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs uppercase tracking-wider text-indigo-300 font-semibold flex items-center gap-1.5">
                <Sparkles size={13} aria-hidden="true" />
                <span>Menu Resmi & Reservasi Online</span>
              </p>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight mt-0.5 break-words">
                {pageData.business_name}
              </h1>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold ${
                    todayStatus.isOpen
                      ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/30'
                      : 'bg-amber-500/20 text-amber-200 border border-amber-400/30'
                  }`}
                >
                  <Clock size={13} aria-hidden="true" />
                  <span>{todayStatus.label}</span>
                </span>

                <button
                  type="button"
                  aria-expanded={showHoursDetail}
                  onClick={() => setShowHoursDetail((prev) => !prev)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium text-slate-200 hover:text-white bg-white/10 hover:bg-white/15 transition-colors cursor-pointer"
                >
                  <span>Lihat Jam Buka</span>
                  {showHoursDetail ? (
                    <ChevronUp size={13} aria-hidden="true" />
                  ) : (
                    <ChevronDown size={13} aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>
          </div>

          {showHoursDetail && (
            <div className="bg-white/10 backdrop-blur rounded-xl border border-white/15 p-3.5 text-xs space-y-1.5">
              <p className="font-semibold text-indigo-200 mb-2">Jadwal Operasional Mingguan</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5">
                {DAY_OF_WEEK_KEYS.map((dayKey) => {
                  const cfg = pageData.booking_operating_hours[dayKey]
                  return (
                    <div key={dayKey} className="flex items-center justify-between">
                      <span className="text-slate-300">{DAY_LABELS_ID[dayKey]}</span>
                      <span
                        className={
                          cfg.is_open ? 'font-medium text-white' : 'text-amber-300 font-medium'
                        }
                      >
                        {cfg.is_open ? `${cfg.open_time} – ${cfg.close_time} WIB` : 'Libur'}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-3xl mx-auto w-full px-4 py-6 space-y-6">
        {/* Bagian 1: Katalog Menu & Pricelist */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-100 space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Daftar Menu & Harga</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {pageData.booking_accepting && services.length > 0
                    ? 'Pilih satu atau beberapa treatment di bawah untuk melanjutkan booking.'
                    : 'Daftar harga layanan dan produk resmi.'}
                </p>
              </div>
              <span className="text-[11px] text-slate-400">
                Harga estimasi{pageData.tax_enabled ? ' • belum termasuk pajak' : ''}
              </span>
            </div>

            {showCategoryTabs && (
              <div
                role="tablist"
                aria-label="Kategori katalog"
                className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'service'}
                  onClick={() => setActiveTab('service')}
                  className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
                    activeTab === 'service'
                      ? 'bg-white text-indigo-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Scissors size={15} aria-hidden="true" />
                  <span>Treatment ({services.length})</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'product'}
                  onClick={() => setActiveTab('product')}
                  className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
                    activeTab === 'product'
                      ? 'bg-white text-indigo-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Package size={15} aria-hidden="true" />
                  <span>Produk ({products.length})</span>
                </button>
              </div>
            )}

            {pageData.items.length > 5 && (
              <search>
                <label htmlFor={searchInputId} className="sr-only">
                  Cari treatment atau produk
                </label>
                <div className="relative">
                  <Search
                    size={16}
                    aria-hidden="true"
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                  />
                  <input
                    id={searchInputId}
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      activeTab === 'service' ? 'Cari nama treatment...' : 'Cari nama produk...'
                    }
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    className="w-full min-h-11 pl-10 pr-3.5 py-2 text-base sm:text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>
              </search>
            )}
          </div>

          {filteredItems.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-400">
              {searchQuery
                ? `Tidak ada menu yang cocok dengan "${searchQuery}".`
                : 'Belum ada item menu yang ditampilkan.'}
            </div>
          ) : (
            <ul role="list" className="divide-y divide-slate-100">
              {filteredItems.map((item) => {
                const isService = item.type === 'service'
                const isSelected = isService && selectedServiceIds.includes(item.id)
                const canSelect = isService && pageData.booking_accepting

                return (
                  <li
                    key={item.id}
                    className={`p-4 sm:px-5 flex items-center justify-between gap-3 transition-colors ${
                      isSelected ? 'bg-indigo-50/60' : 'hover:bg-slate-50/70'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm sm:text-base font-semibold text-slate-900">
                          {item.name}
                        </h3>
                        {!showCategoryTabs && (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-medium">
                            {isService ? 'Treatment' : 'Produk'}
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-bold text-indigo-700 mt-1">
                        {formatIDR(item.selling_price)}
                        {!isService && item.unit ? (
                          <span className="text-xs font-normal text-slate-400">
                            {' '}
                            / {item.unit}
                          </span>
                        ) : null}
                      </p>
                    </div>

                    {canSelect ? (
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        aria-label={`${isSelected ? 'Batalkan pilihan' : 'Pilih'} ${item.name}`}
                        onClick={() => toggleServiceSelection(item.id)}
                        className={`min-h-11 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 shrink-0 transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-indigo-600 text-white shadow-xs hover:bg-indigo-700'
                            : 'bg-white text-indigo-700 border border-indigo-200 hover:bg-indigo-50'
                        }`}
                      >
                        {isSelected ? (
                          <>
                            <Check size={15} aria-hidden="true" />
                            <span>Terpilih</span>
                          </>
                        ) : (
                          <>
                            <Plus size={15} aria-hidden="true" />
                            <span>Pilih</span>
                          </>
                        )}
                      </button>
                    ) : !isService ? (
                      <span className="text-xs text-slate-400 font-medium shrink-0">
                        Tersedia di Salon
                      </span>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        {/* Bagian 2: Form Jadwal Booking atau Banner Booking Ditutup */}
        {!pageData.booking_accepting ? (
          <div
            role="status"
            className="bg-amber-50 border border-amber-200 rounded-2xl p-5 sm:p-6 flex items-start gap-3.5"
          >
            <AlertCircle size={22} aria-hidden="true" className="text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h2 className="text-base font-bold text-amber-950">
                Booking Online Sedang Ditutup Sementara
              </h2>
              <p className="text-sm text-amber-900/90 leading-relaxed">
                {pageData.booking_closed_message ||
                  'Saat ini kami sedang tidak menerima reservasi jadwal baru secara online. Silakan cek kembali nanti.'}
              </p>
            </div>
          </div>
        ) : services.length > 0 ? (
          <form
            onSubmit={handleBookingSubmit}
            noValidate
            className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 sm:p-6 space-y-6"
          >
            <div>
              <h2 className="text-lg font-bold text-slate-900">Pilih Jadwal Kedatangan</h2>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Semua waktu menggunakan zona waktu <strong>WIB (Asia/Jakarta)</strong>. Jadwal baru
                terkunci setelah dikonfirmasi oleh Admin via WhatsApp.
              </p>
            </div>

            {/* Pilih Tanggal */}
            <div className="space-y-3">
              {pageData.closed_dates.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
                  <CalendarOff
                    size={15}
                    aria-hidden="true"
                    className="text-amber-600 shrink-0 mt-0.5"
                  />
                  <div>
                    <span className="font-semibold">Informasi Libur Khusus: </span>
                    <span>
                      Salon tutup pada{' '}
                      {pageData.closed_dates
                        .map((d) => formatBookingDateID(d))
                        .join('; ')}
                      .
                    </span>
                  </div>
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <label
                  htmlFor={dateInputId}
                  className="text-sm font-semibold text-slate-800 flex items-center gap-1.5"
                >
                  <Calendar size={16} aria-hidden="true" className="text-indigo-600" />
                  <span>1. Tanggal Kunjungan *</span>
                </label>

                <input
                  id={dateInputId}
                  name="booking_date"
                  type="date"
                  required
                  min={dateRange.minDate}
                  max={dateRange.maxDate}
                  value={selectedDate}
                  onChange={(e) => handleDateChange(e.target.value)}
                  className="min-h-11 px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-base sm:text-sm font-medium text-slate-800 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              {/* Quick Date Pills */}
              <div className="flex gap-2 overflow-x-auto pb-1">
                {quickDatePills.map((pill) => {
                  const isSelected = selectedDate === pill.dateStr
                  return (
                    <button
                      key={pill.dateStr}
                      type="button"
                      onClick={() => handleDateChange(pill.dateStr)}
                      className={`min-h-14 min-w-[82px] px-3 py-2 rounded-xl border text-center shrink-0 transition-all cursor-pointer ${
                        !pill.available
                          ? isSelected
                            ? 'bg-rose-50 border-rose-400 text-rose-700'
                            : 'bg-slate-100 border-slate-200 text-slate-400 hover:border-rose-200'
                          : isSelected
                            ? 'bg-indigo-600 border-indigo-600 text-white shadow-xs'
                            : 'bg-white border-slate-200 text-slate-700 hover:border-indigo-300'
                      }`}
                    >
                      <span className="block text-[11px] font-medium opacity-85">
                        {pill.dayLabel}
                      </span>
                      <span className="block text-xs font-bold mt-0.5">{pill.dateNumber}</span>
                      {!pill.available && (
                        <span className="block text-[10px] font-semibold text-rose-500 mt-0.5">
                          Libur
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>

              {selectedDate && (
                <p className="text-xs font-medium text-slate-600">
                  Tanggal dipilih: <strong>{formatBookingDateID(selectedDate)}</strong>
                </p>
              )}
            </div>

            {/* Pilih Slot Jam */}
            <fieldset className="space-y-2.5">
              <legend className="text-sm font-semibold text-slate-800 flex items-center gap-1.5">
                <Clock size={16} aria-hidden="true" className="text-indigo-600" />
                <span>2. Pilih Jam Kedatangan (WIB) *</span>
              </legend>

              {!selectedDateStatus?.available ? (
                <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs sm:text-sm text-rose-800">
                  {selectedDateStatus?.reason === 'past'
                    ? 'Tanggal yang dipilih sudah lewat. Silakan pilih hari ini atau tanggal mendatang.'
                    : selectedDateStatus?.reason === 'out_of_range'
                      ? `Pemesanan online dibatasi maksimal ${pageData.booking_max_days_ahead} hari ke depan.`
                      : selectedDateStatus?.reason === 'closed_date'
                        ? `Salon tutup (Libur Khusus) pada ${formatBookingDateID(selectedDate)}. Silakan pilih tanggal lain.`
                        : 'Salon sedang libur rutin pada hari ini. Silakan pilih tanggal lain.'}
                </div>
              ) : isLoadingSlots ? (
                <div className="p-6 rounded-xl bg-slate-50 border border-slate-200 text-center text-xs text-slate-500">
                  Memeriksa ketersediaan jam...
                </div>
              ) : slotsForSelectedDate.length === 0 ? (
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500">
                  Tidak ada slot jam operasional pada tanggal ini.
                </div>
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
                  {slotsForSelectedDate.map((slot) => {
                    const isPicked = activeSelectedSlot === slot.slotTime
                    return (
                      <button
                        key={slot.slotTime}
                        type="button"
                        disabled={!slot.available}
                        aria-pressed={isPicked}
                        onClick={() => {
                          setSelectedSlot(slot.slotTime)
                          setFormNotice(null)
                        }}
                        className={`min-h-12 px-2.5 py-2 rounded-xl border text-center transition-all flex flex-col items-center justify-center ${
                          !slot.available
                            ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                            : isPicked
                              ? 'bg-indigo-600 border-indigo-600 text-white shadow-xs cursor-pointer'
                              : 'bg-white border-slate-200 text-slate-800 hover:border-indigo-400 hover:bg-indigo-50/40 cursor-pointer'
                        }`}
                      >
                        <span className="text-sm font-bold">{slot.slotTime}</span>
                        <span
                          className={`text-[10px] font-semibold mt-0.5 ${
                            slot.isFull
                              ? 'text-rose-500'
                              : slot.isPast
                                ? 'text-slate-400'
                                : isPicked
                                  ? 'text-indigo-100'
                                  : 'text-emerald-600'
                          }`}
                        >
                          {slot.isFull ? 'Penuh' : slot.isPast ? 'Lewat' : 'Tersedia'}
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
            </fieldset>

            {/* Input Nama Pelanggan */}
            <div className="space-y-1.5">
              <label htmlFor={nameInputId} className="block text-sm font-semibold text-slate-800">
                3. Nama Lengkap Anda *
              </label>
              <input
                id={nameInputId}
                name="customer_name"
                type="text"
                required
                maxLength={80}
                autoComplete="name"
                enterKeyHint="done"
                value={customerName}
                aria-invalid={isNameInvalid ? 'true' : undefined}
                aria-describedby={isNameInvalid ? `${nameInputId}-err` : undefined}
                onBlur={() => setNameTouched(true)}
                onChange={(e) => {
                  setCustomerName(e.target.value)
                  if (formNotice) setFormNotice(null)
                }}
                placeholder="Contoh: Rina Putri"
                className={`w-full min-h-12 px-3.5 py-2.5 rounded-xl border text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                  isNameInvalid
                    ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20'
                    : 'border-slate-300 focus:border-indigo-500 focus:ring-indigo-500/20'
                }`}
              />
              {isNameInvalid && (
                <p id={`${nameInputId}-err`} className="text-xs text-red-600 font-medium">
                  Nama lengkap wajib diisi.
                </p>
              )}
            </div>

            {/* Ringkasan Pilihan */}
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2.5 text-sm">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Ringkasan Booking
              </p>

              {selectedTreatments.length === 0 ? (
                <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  Belum ada treatment dipilih. Silakan klik tombol <strong>+ Pilih</strong> pada
                  daftar menu di atas.
                </p>
              ) : (
                <ul className="space-y-1">
                  {selectedTreatments.map((t) => (
                    <li key={t.id} className="flex items-center justify-between text-xs sm:text-sm">
                      <span className="text-slate-700 font-medium">{t.name}</span>
                      <span className="text-slate-900 font-semibold">
                        {formatIDR(t.selling_price)}
                      </span>
                    </li>
                  ))}
                  <li className="pt-2 border-t border-slate-200 flex items-center justify-between font-bold text-slate-900">
                    <span>Estimasi Total</span>
                    <span className="text-indigo-700">{formatIDR(estimatedTotal)}</span>
                  </li>
                </ul>
              )}

              <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <span>
                  Jadwal:{' '}
                  <strong>
                    {selectedDate ? formatBookingDateID(selectedDate) : '-'}
                    {activeSelectedSlot ? ` • ${activeSelectedSlot} WIB` : ' • (Pilih jam)'}
                  </strong>
                </span>
                {pageData.tax_enabled && (
                  <span className="text-[11px] text-slate-400">*Belum termasuk pajak</span>
                )}
              </div>
            </div>

            {formNotice && (
              <div
                id={statusAlertId}
                role="alert"
                className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs sm:text-sm text-red-700 font-medium"
              >
                {formNotice}
              </div>
            )}

            <div className="space-y-2">
              <button
                type="submit"
                disabled={!canSubmit || isSubmitting}
                className="w-full min-h-12 px-5 py-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold text-sm sm:text-base shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
              >
                <MessageCircle size={19} aria-hidden="true" />
                <span>
                  {isSubmitting ? 'Memeriksa Ketersediaan Slot...' : 'Booking via WhatsApp'}
                </span>
              </button>

              {!canSubmit && (
                <p className="text-xs text-center text-slate-500">
                  Lengkapi pilihan minimal 1 treatment, tanggal buka, slot jam tersedia, dan nama
                  Anda untuk mengaktifkan tombol WhatsApp.
                </p>
              )}
            </div>
          </form>
        ) : null}
      </main>

      <footer className="py-6 text-center text-xs text-slate-400">
        Powered by Union POS
      </footer>
    </div>
  )
}
