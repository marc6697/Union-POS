import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Globe,
  Copy,
  ExternalLink,
  RefreshCw,
  MessageSquare,
  Clock,
  CalendarOff,
  Plus,
  Trash2,
  AlertCircle,
  Power,
} from 'lucide-react'
import { toast } from 'sonner'
import POSHeader from '../../../components/POSHeader'
import NavigationDrawer from '../../../components/NavigationDrawer'
import Button from '../../../components/ui/Button'
import Input from '../../../components/ui/Input'
import Modal from '../../../components/ui/Modal'
import SettingsSubNav from './SettingsSubNav'
import { useAuthStore } from '../../../store/authStore'
import { useBusinessName } from '../../../hooks/useBusinessName'
import { useBookingFeature } from '../../../hooks/useBookingFeature'
import {
  getBusinessSettings,
  upsertBusinessSettings,
  regeneratePublicBookingSlug,
} from '../../../lib/services/settingsService'
import {
  fetchUpcomingClosedDates,
  addBookingClosedDate,
  deleteBookingClosedDate,
  getBookingSlots,
} from '../../../lib/services/bookingService'
import {
  DAY_OF_WEEK_KEYS,
  DAY_LABELS_ID,
  DEFAULT_BOOKING_MESSAGE_TEMPLATE,
  DEFAULT_OPERATING_HOURS,
  HOUR_OPTIONS,
  buildWhatsAppMessage,
  formatBookingDateID,
  getWIBNow,
  isValidNormalizedPhone,
  normalizePhone,
} from '../../../lib/booking'
import type { BookingClosedDate, BookingOperatingHours, DayOfWeekKey } from '../../../types'

const TEMPLATE_VARIABLES = [
  '{business_name}',
  '{customer_name}',
  '{booking_date}',
  '{booking_time}',
  '{treatments}',
  '{total_estimate}',
] as const

export default function BookingSettingsPage() {
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const navigate = useNavigate()
  const businessName = useBusinessName()
  const { user } = useAuthStore()
  const { bookingFeatureEnabled, isLoadingBookingFeature } = useBookingFeature()

  const isOwner = user?.role === 'owner'
  const businessId = user?.business_id

  const [isLoading, setIsLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)

  // 1. Halaman Publik
  const [publicEnabled, setPublicEnabled] = useState(false)
  const [publicSlug, setPublicSlug] = useState<string | null>(null)
  const [isRegenModalOpen, setIsRegenModalOpen] = useState(false)
  const [isRegenerating, setIsRegenerating] = useState(false)

  // 2. Status Booking (Buka / Tutup Sementara)
  const [bookingAccepting, setBookingAccepting] = useState(true)
  const [closedMessage, setClosedMessage] = useState('')

  // 3. WhatsApp Tujuan & Format Pesan
  const [whatsappNumber, setWhatsappNumber] = useState('')
  const [waError, setWaError] = useState<string | null>(null)
  const [messageTemplate, setMessageTemplate] = useState('')

  // 4. Kuota & Jadwal
  const [slotQuota, setSlotQuota] = useState<number | string>(1)
  const [maxDaysAhead, setMaxDaysAhead] = useState<number | string>(30)
  const [operatingHours, setOperatingHours] = useState<BookingOperatingHours>(() =>
    structuredClone(DEFAULT_OPERATING_HOURS),
  )

  // 5. Tanggal Libur Khusus
  const [serverToday, setServerToday] = useState<string>(() => getWIBNow().today)
  const [closedDates, setClosedDates] = useState<BookingClosedDate[]>([])
  const [newClosedDate, setNewClosedDate] = useState('')
  const [newClosedNote, setNewClosedNote] = useState('')
  const [isAddingDate, setIsAddingDate] = useState(false)
  const [deletingDateId, setDeletingDateId] = useState<string | null>(null)

  useEffect(() => {
    if (!businessId || isLoadingBookingFeature || !bookingFeatureEnabled) return

    let isMounted = true

    async function loadAll() {
      try {
        // Ambil tanggal hari ini langsung dari jam server Supabase (WIB) agar konsisten dengan RPC publik
        let authoritativeToday = getWIBNow().today
        try {
          const slotSnap = await getBookingSlots(authoritativeToday)
          if (slotSnap.server_today) {
            authoritativeToday = slotSnap.server_today
          }
        } catch {
          // Gunakan fallback WIB lokal bila gagal
        }

        const [settings, upcomingDates] = await Promise.all([
          getBusinessSettings(businessId!),
          fetchUpcomingClosedDates(businessId!, authoritativeToday),
        ])

        if (!isMounted) return
        setServerToday(authoritativeToday)
        setPublicEnabled(settings.public_booking_enabled)
        setPublicSlug(settings.public_booking_slug)
        setBookingAccepting(settings.booking_accepting)
        setClosedMessage(settings.booking_closed_message ?? '')
        setWhatsappNumber(settings.booking_whatsapp_number ?? '')
        setMessageTemplate(settings.booking_message_template ?? '')
        setSlotQuota(settings.booking_slot_quota)
        setMaxDaysAhead(settings.booking_max_days_ahead)
        setOperatingHours(settings.booking_operating_hours)
        setClosedDates(upcomingDates)
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal memuat pengaturan booking'
        toast.error(msg)
      } finally {
        if (isMounted) setIsLoading(false)
      }
    }

    loadAll()

    return () => {
      isMounted = false
    }
  }, [businessId, bookingFeatureEnabled, isLoadingBookingFeature])

  const publicUrl =
    publicSlug && typeof window !== 'undefined'
      ? `${window.location.origin}/b/${publicSlug}`
      : null

  const updateDayHours = (
    day: DayOfWeekKey,
    patch: Partial<{ is_open: boolean; open_time: string; close_time: string }>,
  ) => {
    setOperatingHours((prev) => ({
      ...prev,
      [day]: {
        ...prev[day],
        ...patch,
      },
    }))
  }

  const handleCopyUrl = async () => {
    if (!publicUrl) return
    try {
      await navigator.clipboard.writeText(publicUrl)
      toast.success('Link halaman publik berhasil disalin')
    } catch {
      toast.error('Gagal menyalin link secara otomatis')
    }
  }

  const handleConfirmRegenerateSlug = async () => {
    setIsRegenerating(true)
    try {
      const nextSlug = await regeneratePublicBookingSlug()
      setPublicSlug(nextSlug)
      setIsRegenModalOpen(false)
      toast.success('Link publik baru berhasil dibuat. Link lama sudah tidak berlaku.')
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengacak ulang link'
      toast.error(msg)
    } finally {
      setIsRegenerating(false)
    }
  }

  const validateBeforeSave = (): boolean => {
    setWaError(null)

    const trimmedWa = whatsappNumber.trim()
    if (publicEnabled && !trimmedWa) {
      setWaError('Nomor WhatsApp Admin wajib diisi sebelum mengaktifkan halaman publik.')
      toast.error('Nomor WhatsApp Admin wajib diisi untuk mengaktifkan halaman publik.')
      return false
    }

    if (trimmedWa && !isValidNormalizedPhone(trimmedWa)) {
      setWaError('Nomor WhatsApp harus berupa angka valid (9–15 digit, contoh 08123456789).')
      toast.error('Format nomor WhatsApp Admin tidak valid.')
      return false
    }

    const parsedQuota = Number(slotQuota)
    if (!Number.isInteger(parsedQuota) || parsedQuota < 1 || parsedQuota > 100) {
      toast.error('Kuota booking per jam harus berupa bilangan bulat antara 1 dan 100.')
      return false
    }

    const parsedMaxDays = Number(maxDaysAhead)
    if (!Number.isInteger(parsedMaxDays) || parsedMaxDays < 1 || parsedMaxDays > 180) {
      toast.error('Batas hari booking harus berupa bilangan bulat antara 1 dan 180 hari.')
      return false
    }

    if (closedMessage.trim().length > 200) {
      toast.error('Pesan saat ditutup maksimal 200 karakter.')
      return false
    }

    if (messageTemplate.trim().length > 1000) {
      toast.error('Format pesan WhatsApp maksimal 1000 karakter.')
      return false
    }

    for (const dayKey of DAY_OF_WEEK_KEYS) {
      const cfg = operatingHours[dayKey]
      const openHour = Number(cfg.open_time.slice(0, 2))
      const closeHour = Number(cfg.close_time.slice(0, 2))
      if (closeHour <= openHour) {
        toast.error(
          `Jam tutup pada hari ${DAY_LABELS_ID[dayKey]} harus lebih besar dari jam buka.`,
        )
        return false
      }
    }

    if (newClosedDate) {
      if (newClosedDate < serverToday) {
        toast.error('Tanggal libur khusus tidak boleh sebelum hari ini.')
        return false
      }
      if (newClosedNote.trim().length > 200) {
        toast.error('Keterangan libur maksimal 200 karakter.')
        return false
      }
    }

    return true
  }

  const handleSaveSettings = async () => {
    if (!businessId) return
    if (!isOwner) {
      toast.error('Hanya pemilik usaha (Owner) yang dapat menyimpan pengaturan booking.')
      return
    }
    if (!validateBeforeSave()) return

    setIsSaving(true)
    try {
      const normalizedWa = whatsappNumber.trim() ? normalizePhone(whatsappNumber) : null
      const saved = await upsertBusinessSettings(businessId, {
        public_booking_enabled: publicEnabled,
        booking_accepting: bookingAccepting,
        booking_closed_message: closedMessage.trim() || null,
        booking_whatsapp_number: normalizedWa,
        booking_message_template: messageTemplate.trim() || null,
        booking_slot_quota: Number(slotQuota),
        booking_max_days_ahead: Number(maxDaysAhead),
        booking_operating_hours: operatingHours,
      })

      // Jika kolom Tanggal Tutup sedang terisi namun belum sempat diklik "+ Tambah Tanggal",
      // otomatis simpan juga tanggal libur tersebut agar tidak terlewat.
      if (newClosedDate && !closedDates.some((d) => d.closed_date === newClosedDate)) {
        const added = await addBookingClosedDate({
          businessId,
          closedDate: newClosedDate,
          note: newClosedNote,
          createdBy: user?.id,
        })
        setClosedDates((prev) =>
          [...prev, added].sort((a, b) => a.closed_date.localeCompare(b.closed_date)),
        )
        setNewClosedDate('')
        setNewClosedNote('')
      } else if (newClosedDate && closedDates.some((d) => d.closed_date === newClosedDate)) {
        setNewClosedDate('')
        setNewClosedNote('')
      }

      setPublicEnabled(saved.public_booking_enabled)
      setPublicSlug(saved.public_booking_slug)
      setWhatsappNumber(saved.booking_whatsapp_number ?? '')
      toast.success('Pengaturan Booking Online berhasil disimpan')
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan pengaturan booking'
      toast.error(msg)
    } finally {
      setIsSaving(false)
    }
  }

  const handleAddClosedDate = async () => {
    if (!businessId || !isOwner) return
    if (!newClosedDate) {
      toast.error('Pilih tanggal tutup terlebih dahulu.')
      return
    }
    if (newClosedDate < serverToday) {
      toast.error('Tanggal libur khusus tidak boleh sebelum hari ini.')
      return
    }
    if (newClosedNote.trim().length > 200) {
      toast.error('Keterangan libur maksimal 200 karakter.')
      return
    }

    setIsAddingDate(true)
    try {
      const added = await addBookingClosedDate({
        businessId,
        closedDate: newClosedDate,
        note: newClosedNote,
        createdBy: user?.id,
      })
      setClosedDates((prev) =>
        [...prev, added].sort((a, b) => a.closed_date.localeCompare(b.closed_date)),
      )
      setNewClosedDate('')
      setNewClosedNote('')
      toast.success('Tanggal libur khusus berhasil ditambahkan')
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menambah tanggal libur'
      toast.error(msg)
    } finally {
      setIsAddingDate(false)
    }
  }

  const handleDeleteClosedDate = async (id: string) => {
    if (!isOwner) return
    setDeletingDateId(id)
    try {
      await deleteBookingClosedDate(id)
      setClosedDates((prev) => prev.filter((d) => d.id !== id))
      toast.success('Tanggal libur dihapus')
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menghapus tanggal libur'
      toast.error(msg)
    } finally {
      setDeletingDateId(null)
    }
  }

  const insertPlaceholder = (placeholder: string) => {
    setMessageTemplate((prev) => {
      const base = prev.trim() ? prev : DEFAULT_BOOKING_MESSAGE_TEMPLATE
      return `${base}${base.endsWith(' ') || base.endsWith('\n') ? '' : ' '}${placeholder}`
    })
  }

  const livePreviewText = buildWhatsAppMessage({
    template: messageTemplate,
    businessName: businessName || 'Nama Salon Anda',
    customerName: 'Kak Rina',
    bookingDate: serverToday,
    bookingTime: '13:00',
    treatments: [
      { name: 'Haircut & Styling', price: 150000, quantity: 1 },
      { name: 'Creambath Spa', price: 120000, quantity: 1 },
    ],
  })

  if (!isLoadingBookingFeature && !bookingFeatureEnabled) {
    return (
      <div className="min-h-svh bg-slate-100 flex flex-col">
        <POSHeader
          subtitle="Pengaturan > Booking Online"
          businessName={businessName}
          onMenuClick={() => setIsMenuOpen(true)}
        />
        <NavigationDrawer isOpen={isMenuOpen} onClose={() => setIsMenuOpen(false)} />
        <main className="flex-1 max-w-2xl mx-auto w-full p-4 sm:p-6 flex items-center justify-center">
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs text-center space-y-3">
            <AlertCircle size={36} className="mx-auto text-slate-400" />
            <h1 className="text-base font-bold text-slate-900">
              Fitur Booking Online Belum Diaktifkan
            </h1>
            <p className="text-xs sm:text-sm text-slate-500">
              Hubungi administrator platform untuk mengizinkan modul Katalog Menu & Booking Publik
              pada akun bisnis Anda.
            </p>
            <Button variant="secondary" size="sm" onClick={() => navigate('/pos/settings')}>
              Kembali ke Pengaturan
            </Button>
          </div>
        </main>
      </div>
    )
  }

  return (
    <div className="min-h-svh bg-slate-100 flex flex-col">
      <POSHeader
        subtitle="Pengaturan > Booking Online"
        businessName={businessName}
        onMenuClick={() => setIsMenuOpen(true)}
      />

      <NavigationDrawer isOpen={isMenuOpen} onClose={() => setIsMenuOpen(false)} />

      <main className="flex-1 max-w-4xl mx-auto w-full p-4 sm:p-6 space-y-6">
        <SettingsSubNav activeTab="booking" />

        <div>
          <h1 className="text-xl font-bold text-slate-900">Booking Online & Menu Publik</h1>
          <p className="text-sm text-slate-500">
            Atur halaman katalog publik, tujuan WhatsApp booking, kuota per jam, jam buka, dan hari
            libur
          </p>
        </div>

        {isLoading ? (
          <div className="bg-white p-12 rounded-2xl border border-slate-200 text-center text-sm text-slate-400">
            Memuat pengaturan booking...
          </div>
        ) : (
          <div className="space-y-5">
            {/* 1. Halaman Publik & Link */}
            <section className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
              <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                  <Globe size={20} />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-900">1. Halaman Publik</h2>
                  <p className="text-xs text-slate-500">
                    Link unik berkode acak untuk menampilkan menu & slot kosong kepada pelanggan
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between p-4 bg-slate-50 rounded-xl border border-slate-100 gap-4">
                <div>
                  <p className="text-sm font-semibold text-slate-800">Aktifkan Halaman Publik</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Jika dimatikan, link publik tidak dapat diakses sama sekali (tampil tidak
                    ditemukan).
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={publicEnabled}
                  onChange={(e) => setPublicEnabled(e.target.checked)}
                  disabled={!isOwner || isSaving}
                  className="w-5 h-5 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer shrink-0"
                />
              </div>

              {publicUrl ? (
                <div className="p-4 bg-indigo-50/50 border border-indigo-100 rounded-xl space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs font-semibold text-indigo-900">
                      Link Halaman Menu & Booking Anda
                    </span>
                    <span
                      className={`text-[11px] px-2 py-0.5 rounded-full font-semibold border ${
                        publicEnabled
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                    >
                      {publicEnabled ? 'Dapat Diakses Publik' : 'Masih Nonaktif (Simpan untuk Aktifkan)'}
                    </span>
                  </div>
                  <div className="bg-white border border-indigo-200/80 rounded-lg px-3 py-2 text-xs sm:text-sm font-mono text-slate-800 break-all">
                    {publicUrl}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      leftIcon={<Copy size={14} />}
                      onClick={handleCopyUrl}
                    >
                      Salin Link
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      leftIcon={<ExternalLink size={14} />}
                      onClick={() => window.open(publicUrl, '_blank', 'noopener,noreferrer')}
                    >
                      Buka Halaman
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      leftIcon={<RefreshCw size={14} />}
                      onClick={() => setIsRegenModalOpen(true)}
                      disabled={!isOwner}
                      className="text-amber-700 hover:bg-amber-50"
                    >
                      Acak Ulang Link
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-600">
                  <span>
                    Link publik unik akan dibuat otomatis saat Anda mengaktifkan halaman publik dan
                    menyimpan pengaturan.
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    leftIcon={<RefreshCw size={13} />}
                    isLoading={isRegenerating}
                    onClick={handleConfirmRegenerateSlug}
                    className="shrink-0"
                  >
                    Buat Link Sekarang
                  </Button>
                </div>
              )}
            </section>

            {/* 2. Status Booking (Buka / Tutup Sementara) */}
            <section className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
              <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                  <Power size={20} />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    2. Status Penerimaan Booking Online
                  </h2>
                  <p className="text-xs text-slate-500">
                    Tutup booking online sewaktu-waktu tanpa menyembunyikan daftar menu & harga
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between p-4 bg-slate-50 rounded-xl border border-slate-100 gap-4">
                <div>
                  <p className="text-sm font-semibold text-slate-800">Terima Booking Online</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Jika dimatikan, pelanggan tetap bisa melihat daftar harga menu, tetapi form
                    pemilihan jadwal & tombol WhatsApp ditutup sementara.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={bookingAccepting}
                  onChange={(e) => setBookingAccepting(e.target.checked)}
                  disabled={!isOwner || isSaving}
                  className="w-5 h-5 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer shrink-0"
                />
              </div>

              <Input
                label="Pesan Saat Booking Ditutup (Opsional)"
                placeholder="Contoh: Mohon maaf, salon sedang tutup renovasi s/d 20 Desember."
                value={closedMessage}
                maxLength={200}
                onChange={(e) => setClosedMessage(e.target.value)}
                disabled={!isOwner || isSaving}
              />
            </section>

            {/* 3. WhatsApp Tujuan & Format Pesan */}
            <section className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
              <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
                <div className="w-10 h-10 rounded-xl bg-green-50 text-green-600 flex items-center justify-center shrink-0">
                  <MessageSquare size={20} />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    3. WhatsApp Tujuan & Format Pesan
                  </h2>
                  <p className="text-xs text-slate-500">
                    Nomor admin penerima chat booking beserta template pesan otomatis
                  </p>
                </div>
              </div>

              <div>
                <Input
                  label="Nomor WhatsApp Admin Penerima Booking *"
                  placeholder="Contoh: 081234567890"
                  value={whatsappNumber}
                  onChange={(e) => {
                    setWhatsappNumber(e.target.value)
                    setWaError(null)
                  }}
                  error={waError || undefined}
                  disabled={!isOwner || isSaving}
                />
                {whatsappNumber.trim() && isValidNormalizedPhone(whatsappNumber) && (
                  <p className="text-[11px] text-emerald-700 mt-1">
                    Format tujuan wa.me: <strong>+{normalizePhone(whatsappNumber)}</strong>
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-slate-700">
                      Format Pesan WhatsApp
                    </label>
                    <button
                      type="button"
                      onClick={() => setMessageTemplate(DEFAULT_BOOKING_MESSAGE_TEMPLATE)}
                      className="text-xs text-indigo-600 hover:text-indigo-700 font-medium cursor-pointer"
                    >
                      Reset ke Default
                    </button>
                  </div>
                  <textarea
                    rows={8}
                    maxLength={1000}
                    placeholder={DEFAULT_BOOKING_MESSAGE_TEMPLATE}
                    value={messageTemplate}
                    onChange={(e) => setMessageTemplate(e.target.value)}
                    disabled={!isOwner || isSaving}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs sm:text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                  />
                  <div className="space-y-1">
                    <p className="text-[11px] text-slate-500">
                      Klik variabel di bawah untuk menyisipkan ke format pesan:
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {TEMPLATE_VARIABLES.map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => insertPlaceholder(v)}
                          className="px-2 py-1 rounded-md bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-[11px] font-mono text-slate-700 border border-slate-200 transition-colors cursor-pointer"
                        >
                          {v}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <span className="text-xs font-semibold text-slate-700 block">
                    Pratinjau Pesan WhatsApp
                  </span>
                  <div className="rounded-xl bg-emerald-50/60 border border-emerald-200/80 p-3.5 text-xs text-slate-800 whitespace-pre-wrap font-sans leading-relaxed min-h-[190px]">
                    {livePreviewText}
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Jika kolom format dikosongkan, sistem otomatis memakai format standar di atas.
                  </p>
                </div>
              </div>
            </section>

            {/* 4. Kuota & Jadwal Operasional */}
            <section className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
              <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
                <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                  <Clock size={20} />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    4. Kuota per Jam & Jam Operasional
                  </h2>
                  <p className="text-xs text-slate-500">
                    Kapasitas jumlah kapster/pelanggan per jam dan jadwal buka mingguan (WIB)
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Input
                    label="Kuota Maksimal Booking per Jam *"
                    type="number"
                    min={1}
                    max={100}
                    value={slotQuota}
                    onChange={(e) => setSlotQuota(e.target.value)}
                    disabled={!isOwner || isSaving}
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Contoh: isi <strong>3</strong> jika ada 3 kapster yang bisa melayani di jam yang
                    sama.
                  </p>
                </div>

                <div>
                  <Input
                    label="Batas Hari Booking ke Depan *"
                    type="number"
                    min={1}
                    max={180}
                    value={maxDaysAhead}
                    onChange={(e) => setMaxDaysAhead(e.target.value)}
                    disabled={!isOwner || isSaving}
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Pelanggan dapat memilih tanggal mulai hari ini hingga sekian hari ke depan
                    (default 30 hari).
                  </p>
                </div>
              </div>

              <div className="space-y-2 pt-2">
                <p className="text-xs font-semibold text-slate-700">
                  Jam Operasional Mingguan (Interval Slot 1 Jam)
                </p>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                  {DAY_OF_WEEK_KEYS.map((dayKey) => {
                    const cfg = operatingHours[dayKey]
                    return (
                      <div
                        key={dayKey}
                        className="p-3 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                      >
                        <div className="flex items-center justify-between sm:justify-start gap-3 min-w-[160px]">
                          <span className="text-sm font-medium text-slate-800 w-20">
                            {DAY_LABELS_ID[dayKey]}
                          </span>
                          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={cfg.is_open}
                              onChange={(e) =>
                                updateDayHours(dayKey, { is_open: e.target.checked })
                              }
                              disabled={!isOwner || isSaving}
                              className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500"
                            />
                            <span
                              className={`text-xs font-semibold ${
                                cfg.is_open ? 'text-emerald-700' : 'text-slate-400'
                              }`}
                            >
                              {cfg.is_open ? 'Buka' : 'Libur'}
                            </span>
                          </label>
                        </div>

                        {cfg.is_open ? (
                          <div className="flex items-center gap-2 text-xs">
                            <select
                              value={cfg.open_time}
                              onChange={(e) =>
                                updateDayHours(dayKey, { open_time: e.target.value })
                              }
                              disabled={!isOwner || isSaving}
                              className="border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-800 font-medium focus:outline-none focus:border-indigo-500"
                            >
                              {HOUR_OPTIONS.slice(0, 23).map((h) => (
                                <option key={h} value={h}>
                                  {h}
                                </option>
                              ))}
                            </select>
                            <span className="text-slate-400">s/d</span>
                            <select
                              value={cfg.close_time}
                              onChange={(e) =>
                                updateDayHours(dayKey, { close_time: e.target.value })
                              }
                              disabled={!isOwner || isSaving}
                              className="border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-800 font-medium focus:outline-none focus:border-indigo-500"
                            >
                              {HOUR_OPTIONS.slice(1).map((h) => (
                                <option key={h} value={h}>
                                  {h}
                                </option>
                              ))}
                            </select>
                            <span className="text-slate-400">WIB</span>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400 italic">Tutup sepanjang hari</span>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            </section>

            {/* 5. Tanggal Libur Khusus */}
            <section className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
              <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
                <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                  <CalendarOff size={20} />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    5. Tanggal Libur Khusus
                  </h2>
                  <p className="text-xs text-slate-500">
                    Tutup pilihan tanggal tertentu di halaman publik (misal cuti bersama atau libur
                    hari raya)
                  </p>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-end">
                <div className="sm:w-52">
                  <Input
                    label="Tanggal Tutup"
                    type="date"
                    min={serverToday}
                    value={newClosedDate}
                    onChange={(e) => setNewClosedDate(e.target.value)}
                    disabled={!isOwner || isAddingDate || isSaving}
                  />
                </div>
                <div className="flex-1">
                  <Input
                    label="Keterangan (Opsional)"
                    placeholder="Contoh: Libur Hari Raya / Acara Internal"
                    maxLength={200}
                    value={newClosedNote}
                    onChange={(e) => setNewClosedNote(e.target.value)}
                    disabled={!isOwner || isAddingDate || isSaving}
                  />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  leftIcon={<Plus size={15} />}
                  isLoading={isAddingDate}
                  disabled={!isOwner || isSaving}
                  onClick={handleAddClosedDate}
                  className="shrink-0 min-h-[46px]"
                >
                  Tambah Tanggal
                </Button>
              </div>

              {closedDates.length === 0 ? (
                <div className="p-4 bg-slate-50 border border-slate-100 rounded-xl text-xs text-slate-500 text-center">
                  Belum ada jadwal tanggal libur khusus mendatang.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                  {closedDates.map((cd) => (
                    <div
                      key={cd.id}
                      className="px-4 py-3 bg-white flex items-center justify-between gap-3"
                    >
                      <div>
                        <p className="text-sm font-semibold text-slate-800">
                          {formatBookingDateID(cd.closed_date)}
                        </p>
                        {cd.note && <p className="text-xs text-slate-500 mt-0.5">{cd.note}</p>}
                      </div>
                      <button
                        type="button"
                        disabled={deletingDateId === cd.id}
                        onClick={() => handleDeleteClosedDate(cd.id)}
                        className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                        title="Hapus tanggal libur"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Tombol Simpan Utama Pengaturan Booking */}
            <div className="flex justify-end pt-1">
              <Button
                type="button"
                variant="primary"
                size="lg"
                isLoading={isSaving}
                disabled={!isOwner}
                onClick={handleSaveSettings}
                className="w-full sm:w-auto"
              >
                Simpan Pengaturan Booking
              </Button>
            </div>
          </div>
        )}
      </main>

      {/* Modal Konfirmasi Acak Ulang Link */}
      <Modal
        isOpen={isRegenModalOpen}
        onClose={() => !isRegenerating && setIsRegenModalOpen(false)}
        title="Acak Ulang Link Halaman Publik?"
        size="sm"
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={isRegenerating}
              onClick={() => setIsRegenModalOpen(false)}
            >
              Batal
            </Button>
            <Button
              variant="danger"
              size="sm"
              isLoading={isRegenerating}
              onClick={handleConfirmRegenerateSlug}
            >
              Ya, Acak Ulang Link
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-600">
          Link publik yang lama akan <strong>langsung tidak berlaku</strong> dan tidak dapat dibuka
          lagi oleh pelanggan. Pastikan Anda memperbarui link di bio Instagram atau WhatsApp toko
          setelahnya.
        </p>
      </Modal>
    </div>
  )
}
