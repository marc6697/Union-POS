import { useState, useEffect, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Phone,
  User,
  UserCheck,
  UserPlus,
  Users,
  Clock,
  AlertTriangle,
  Wrench,
  Minus,
  Plus,
  Search,
  Check,
} from 'lucide-react'
import { toast } from 'sonner'
import Modal from '../../../components/ui/Modal'
import Button from '../../../components/ui/Button'
import Input from '../../../components/ui/Input'
import { useAuthStore } from '../../../store/authStore'
import { isProductBlockedByUnconfiguredCommission } from '../../../lib/commissionCalculation'
import {
  findCustomersByPhone,
  getBookingSlots,
  saveBooking,
  type MatchedBookingCustomer,
} from '../../../lib/services/bookingService'
import { fetchCustomersByBusiness } from '../../../lib/services/customerService'
import {
  HOUR_OPTIONS,
  formatBookingDateID,
  generateSlots,
  isValidNormalizedPhone,
  normalizePhone,
  normalizeSlotTime,
} from '../../../lib/booking'
import { formatIDR } from '../../../lib/utils'
import type {
  Booking,
  BookingSlotsSnapshot,
  Customer,
  ProductItem,
  SaveBookingItemInput,
} from '../../../types'

interface BookingFormModalProps {
  isOpen: boolean
  onClose: () => void
  onSaved: (saved: Booking) => void
  businessId: string
  defaultDate: string
  defaultSlot?: string
  services: ProductItem[]
  editingBooking: Booking | null
}

type CustomerMode = 'pick' | 'manual'

export default function BookingFormModal({
  isOpen,
  onClose,
  onSaved,
  businessId,
  defaultDate,
  defaultSlot = '',
  services,
  editingBooking,
}: BookingFormModalProps) {
  const navigate = useNavigate()
  const { user } = useAuthStore()
  const isOwner = user?.role === 'owner'
  const isEdit = Boolean(editingBooking)

  // Mode Pelanggan: 'pick' (Pilih dari database) atau 'manual' (Input Nama + No. HP baru)
  const [customerMode, setCustomerMode] = useState<CustomerMode>(() =>
    editingBooking ? 'pick' : 'manual',
  )

  // State Mode "Pilih Pelanggan"
  const [customerQuery, setCustomerQuery] = useState('')
  const [directoryCustomers, setDirectoryCustomers] = useState<Customer[]>([])
  const [isLoadingDirectory, setIsLoadingDirectory] = useState(false)
  const [pickedCustomer, setPickedCustomer] = useState<{
    id: string
    name: string
    phone_number: string
  } | null>(() =>
    editingBooking
      ? {
          id: editingBooking.customer_id,
          name: editingBooking.customer_name_snapshot,
          phone_number: editingBooking.customer_phone_snapshot,
        }
      : null,
  )

  // State Mode "Input Manual" (Nama + Nomor HP ditampilkan keduanya)
  const [manualName, setManualName] = useState('')
  const [manualPhone, setManualPhone] = useState('')
  const [duplicateMatches, setDuplicateMatches] = useState<MatchedBookingCustomer[]>([])
  const [isCheckingDuplicate, setIsCheckingDuplicate] = useState(false)

  // State Jadwal (Tanggal & Slot Jam)
  const [bookingDate, setBookingDate] = useState(() =>
    editingBooking ? editingBooking.booking_date : defaultDate,
  )
  const [selectedSlot, setSelectedSlot] = useState<string>(() =>
    editingBooking
      ? normalizeSlotTime(editingBooking.slot_time)
      : defaultSlot
        ? normalizeSlotTime(defaultSlot)
        : '',
  )
  const [showAllHours, setShowAllHours] = useState(false)
  const [slotSnapshot, setSlotSnapshot] = useState<BookingSlotsSnapshot | null>(null)
  const [isLoadingSlots, setIsLoadingSlots] = useState(false)

  // State Treatment & Catatan
  const [serviceSearch, setServiceSearch] = useState('')
  const [selectedQtyByProduct, setSelectedQtyByProduct] = useState<Record<string, number>>(() => {
    if (!editingBooking) return {}
    const initialMap: Record<string, number> = {}
    for (const item of editingBooking.items) {
      if (item.product_id) {
        initialMap[item.product_id] = (initialMap[item.product_id] ?? 0) + item.quantity
      }
    }
    return initialMap
  })
  const [notes, setNotes] = useState(() => editingBooking?.notes ?? '')
  const [isSaving, setIsSaving] = useState(false)

  const normalizedManualPhone = useMemo(() => normalizePhone(manualPhone), [manualPhone])

  // Load daftar pelanggan saat berada di tab "Pilih Pelanggan"
  useEffect(() => {
    if (!isOpen || !businessId || customerMode !== 'pick') return

    let isMounted = true
    const timer = setTimeout(async () => {
      setIsLoadingDirectory(true)
      try {
        const res = await fetchCustomersByBusiness(businessId, {
          pageSize: 15,
          search: customerQuery.trim() || undefined,
        })
        if (isMounted) {
          setDirectoryCustomers(res.data)
        }
      } catch (err) {
        console.error('Gagal memuat daftar pelanggan:', err)
      } finally {
        if (isMounted) setIsLoadingDirectory(false)
      }
    }, 250)

    return () => {
      isMounted = false
      clearTimeout(timer)
    }
  }, [isOpen, businessId, customerMode, customerQuery])

  // Deteksi otomatis nomor HP yang sudah terdaftar saat mengetik di tab "Input Manual"
  useEffect(() => {
    if (!isOpen || customerMode !== 'manual') return
    if (normalizedManualPhone.length < 8) {
      return
    }

    let isMounted = true
    const timer = setTimeout(async () => {
      setIsCheckingDuplicate(true)
      try {
        const matches = await findCustomersByPhone(normalizedManualPhone)
        if (isMounted) {
          setDuplicateMatches(matches)
        }
      } catch (err) {
        console.error('Gagal mengecek nomor pelanggan:', err)
      } finally {
        if (isMounted) setIsCheckingDuplicate(false)
      }
    }, 300)

    return () => {
      isMounted = false
      clearTimeout(timer)
    }
  }, [isOpen, customerMode, normalizedManualPhone])

  // Muat ketersediaan slot jam setiap kali tanggal berubah
  useEffect(() => {
    if (!isOpen || !bookingDate) return
    let isMounted = true

    async function loadSlots() {
      setIsLoadingSlots(true)
      try {
        const snap = await getBookingSlots(bookingDate)
        if (!isMounted) return
        setSlotSnapshot(snap)
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal memuat kuota jam'
        toast.error(msg)
      } finally {
        if (isMounted) setIsLoadingSlots(false)
      }
    }

    loadSlots()

    return () => {
      isMounted = false
    }
  }, [isOpen, bookingDate])

  const regularSlots = useMemo(() => {
    if (!slotSnapshot || !slotSnapshot.is_day_open) return []
    return generateSlots(slotSnapshot.open_time, slotSnapshot.close_time)
  }, [slotSnapshot])

  const isSelectedOutOfHours =
    Boolean(selectedSlot) && regularSlots.length > 0 && !regularSlots.includes(selectedSlot)

  const displayedHours = useMemo(() => {
    if (!slotSnapshot) return []
    if (!slotSnapshot.is_day_open || showAllHours || isSelectedOutOfHours) {
      return [...HOUR_OPTIONS]
    }
    return regularSlots
  }, [slotSnapshot, showAllHours, isSelectedOutOfHours, regularSlots])

  const slotOptions = useMemo(() => {
    if (!slotSnapshot) return []
    const quota = slotSnapshot.quota
    const countMap = new Map<string, number>()
    for (const b of slotSnapshot.booked_slots) {
      countMap.set(normalizeSlotTime(b.slot_time), b.booked_count)
    }

    return displayedHours.map((hour) => {
      const rawCount = countMap.get(hour) ?? 0
      const isOwnCurrentSlot =
        Boolean(editingBooking) &&
        editingBooking?.booking_date === bookingDate &&
        normalizeSlotTime(editingBooking.slot_time) === hour
      const effectiveBooked = isOwnCurrentSlot ? Math.max(0, rawCount - 1) : rawCount
      const isFull = effectiveBooked >= quota
      const isOutsideRegular = !slotSnapshot.is_day_open || !regularSlots.includes(hour)

      return {
        hour,
        effectiveBooked,
        quota,
        isFull,
        isOutsideRegular,
      }
    })
  }, [slotSnapshot, displayedHours, editingBooking, bookingDate, regularSlots])

  const serviceMap = useMemo(
    () => new Map<string, ProductItem>(services.map((s) => [s.id, s])),
    [services],
  )

  const unconfiguredServicesCount = useMemo(
    () => services.filter((s) => isProductBlockedByUnconfiguredCommission(s)).length,
    [services],
  )

  const filteredServices = useMemo(() => {
    const q = serviceSearch.trim().toLowerCase()
    if (!q) return services
    return services.filter((s) => s.name.toLowerCase().includes(q))
  }, [services, serviceSearch])

  const selectedItemsList: SaveBookingItemInput[] = useMemo(() => {
    return Object.entries(selectedQtyByProduct)
      .filter(([, qty]) => qty > 0)
      .map(([product_id, quantity]) => ({ product_id, quantity }))
  }, [selectedQtyByProduct])

  const estimatedSubtotal = useMemo(() => {
    const priceMap = new Map<string, number>(
      services.map((s) => [s.id, Number(s.selling_price) || 0]),
    )
    return selectedItemsList.reduce(
      (sum, item) => sum + (priceMap.get(item.product_id) ?? 0) * item.quantity,
      0,
    )
  }, [services, selectedItemsList])

  const toggleService = (productId: string) => {
    const current = selectedQtyByProduct[productId] ?? 0
    if (current === 0) {
      const svc = serviceMap.get(productId)
      if (svc && isProductBlockedByUnconfiguredCommission(svc)) {
        toast.warning(
          `Komisi & bobot "${svc.name}" belum diatur di menu Komisi sehingga belum dapat dipilih untuk booking.`,
        )
        return
      }
    }

    setSelectedQtyByProduct((prev) => {
      const curr = prev[productId] ?? 0
      if (curr > 0) {
        const next = { ...prev }
        delete next[productId]
        return next
      }
      return { ...prev, [productId]: 1 }
    })
  }

  const adjustServiceQty = (productId: string, delta: number) => {
    if (delta > 0) {
      const svc = serviceMap.get(productId)
      if (svc && isProductBlockedByUnconfiguredCommission(svc)) {
        toast.warning(
          `Komisi & bobot "${svc.name}" belum diatur di menu Komisi.`,
        )
        return
      }
    }

    setSelectedQtyByProduct((prev) => {
      const nextQty = Math.min(99, Math.max(0, (prev[productId] ?? 0) + delta))
      if (nextQty <= 0) {
        const next = { ...prev }
        delete next[productId]
        return next
      }
      return { ...prev, [productId]: nextQty }
    })
  }

  const handleUseMatchedCustomer = (c: { id: string; name: string; phone_number: string }) => {
    setPickedCustomer({
      id: c.id,
      name: c.name,
      phone_number: c.phone_number,
    })
    setCustomerMode('pick')
    toast.success(`Menggunakan data pelanggan terdaftar: ${c.name}`)
  }

  const handleManualPhoneChange = (val: string) => {
    setManualPhone(val)
    if (normalizePhone(val).length < 8) {
      setDuplicateMatches([])
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    let finalCustomerId: string | null = null
    let finalCustomerName = ''
    let finalCustomerPhone = ''

    if (customerMode === 'pick') {
      if (!pickedCustomer) {
        toast.error('Pilih pelanggan dari daftar terlebih dahulu, atau gunakan Input Manual.')
        return
      }
      finalCustomerId = pickedCustomer.id
      finalCustomerName = pickedCustomer.name
      finalCustomerPhone = pickedCustomer.phone_number
    } else {
      if (!manualName.trim()) {
        toast.error('Nama pelanggan wajib diisi.')
        return
      }
      if (!isValidNormalizedPhone(manualPhone)) {
        toast.error('Masukkan nomor WhatsApp/HP pelanggan yang valid (9–15 digit).')
        return
      }
      if (duplicateMatches.length > 0) {
        toast.warning(
          'Nomor HP ini sudah terdaftar di database pelanggan. Klik "Gunakan Pelanggan Ini" pada peringatan di bawah nomor HP.',
        )
        return
      }
      finalCustomerId = null
      finalCustomerName = manualName.trim()
      finalCustomerPhone = normalizedManualPhone
    }

    if (!bookingDate) {
      toast.error('Tanggal jadwal wajib dipilih.')
      return
    }

    if (!selectedSlot) {
      toast.error('Pilih slot jam jadwal terlebih dahulu.')
      return
    }

    if (selectedItemsList.length === 0) {
      toast.error('Pilih minimal 1 layanan (treatment).')
      return
    }

    const blockedSelected = selectedItemsList
      .map((i) => serviceMap.get(i.product_id))
      .filter((s): s is ProductItem =>
        Boolean(s && isProductBlockedByUnconfiguredCommission(s)),
      )

    if (blockedSelected.length > 0) {
      toast.error(
        `Komisi & bobot layanan berikut belum diatur: ${blockedSelected.map((s) => s.name).join(', ')}. Hapus dari pilihan atau atur komisinya terlebih dahulu.`,
      )
      return
    }

    setIsSaving(true)
    try {
      const saved = await saveBooking({
        booking_id: editingBooking?.id ?? null,
        booking_date: bookingDate,
        slot_time: selectedSlot,
        customer_id: finalCustomerId,
        customer_name: finalCustomerName,
        customer_phone: finalCustomerPhone,
        notes: notes.trim() || null,
        items: selectedItemsList,
      })

      toast.success(isEdit ? 'Jadwal treatment berhasil diperbarui' : 'Jadwal treatment terkunci')
      onSaved(saved)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan jadwal booking'
      toast.error(msg)
      try {
        const refreshed = await getBookingSlots(bookingDate)
        setSlotSnapshot(refreshed)
      } catch {
        // ignore refresh error
      }
    } finally {
      setIsSaving(false)
    }
  }

  const selectedSlotMeta = slotOptions.find((s) => s.hour === selectedSlot)
  const showHolidayOrOutWarning =
    Boolean(slotSnapshot?.is_closed_date) ||
    (slotSnapshot && !slotSnapshot.is_day_open) ||
    Boolean(selectedSlotMeta?.isOutsideRegular)

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => !isSaving && onClose()}
      title={
        isEdit
          ? 'Ubah Jadwal Treatment'
          : selectedSlot
            ? `Tambah Booking — Jam ${selectedSlot} WIB`
            : 'Lock Jadwal Treatment Baru'
      }
      size="lg"
      footer={
        <>
          <Button variant="secondary" size="sm" disabled={isSaving} onClick={onClose}>
            Batal
          </Button>
          <Button variant="primary" size="sm" isLoading={isSaving} onClick={handleSubmit}>
            {isEdit ? 'Simpan Perubahan' : 'Lock Jadwal'}
          </Button>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-5 max-h-[74vh] overflow-y-auto px-1">
        {/* 1. Data Pelanggan: Tab Pilih Pelanggan vs Input Manual */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700">1. Data Pelanggan *</span>
          </div>

          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl">
            <button
              type="button"
              onClick={() => setCustomerMode('pick')}
              className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                customerMode === 'pick'
                  ? 'bg-white text-indigo-700 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users size={14} />
              <span>Pilih Pelanggan</span>
            </button>
            <button
              type="button"
              onClick={() => setCustomerMode('manual')}
              className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                customerMode === 'manual'
                  ? 'bg-white text-indigo-700 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserPlus size={14} />
              <span>Input Manual</span>
            </button>
          </div>

          {customerMode === 'pick' ? (
            <div className="space-y-2.5">
              {pickedCustomer && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                      <UserCheck size={15} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-bold text-emerald-950 truncate">
                        {pickedCustomer.name}
                      </p>
                      <p className="text-xs text-emerald-700 truncate">
                        {pickedCustomer.phone_number}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPickedCustomer(null)}
                    className="text-xs font-semibold text-emerald-800 hover:text-red-600 bg-white border border-emerald-200 px-2.5 py-1 rounded-lg shrink-0 cursor-pointer"
                  >
                    Ganti
                  </button>
                </div>
              )}

              {!pickedCustomer && (
                <>
                  <Input
                    placeholder="Cari nama atau nomor HP pelanggan terdaftar..."
                    value={customerQuery}
                    onChange={(e) => setCustomerQuery(e.target.value)}
                    leftIcon={<Search size={15} />}
                    disabled={isSaving}
                  />

                  <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl bg-white">
                    {isLoadingDirectory ? (
                      <div className="py-6 text-center text-xs text-slate-400">
                        Mencari pelanggan...
                      </div>
                    ) : directoryCustomers.length === 0 ? (
                      <div className="py-6 px-4 text-center space-y-2">
                        <p className="text-xs text-slate-500">
                          {customerQuery.trim()
                            ? `Tidak ditemukan pelanggan dengan kata kunci "${customerQuery}".`
                            : 'Belum ada data pelanggan terdaftar.'}
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setManualName('')
                            if (/^[0-9+\s-]+$/.test(customerQuery.trim())) {
                              setManualPhone(customerQuery.trim())
                            }
                            setCustomerMode('manual')
                          }}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-700 cursor-pointer"
                        >
                          <UserPlus size={13} />
                          <span>Input Pelanggan Baru Secara Manual</span>
                        </button>
                      </div>
                    ) : (
                      directoryCustomers.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() =>
                            setPickedCustomer({
                              id: c.id,
                              name: c.name,
                              phone_number: c.phone_number,
                            })
                          }
                          className="w-full text-left px-3.5 py-2.5 hover:bg-indigo-50/50 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                              {c.name}
                            </p>
                            <p className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                              <Phone size={11} />
                              <span>{c.phone_number}</span>
                            </p>
                          </div>
                          <span className="text-xs font-semibold text-indigo-600 shrink-0 inline-flex items-center gap-1">
                            <Check size={14} /> Pilih
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="space-y-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="Nama Pelanggan *"
                  placeholder="Contoh: Kak Rina Putri"
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                  leftIcon={<User size={15} />}
                  disabled={isSaving}
                />
                <Input
                  label="Nomor WhatsApp / HP *"
                  type="tel"
                  inputMode="tel"
                  placeholder="Contoh: 081234567890"
                  value={manualPhone}
                  onChange={(e) => handleManualPhoneChange(e.target.value)}
                  leftIcon={<Phone size={15} />}
                  disabled={isSaving}
                />
              </div>

              {isCheckingDuplicate ? (
                <p className="text-[11px] text-slate-400">
                  Mengecek apakah nomor HP sudah terdaftar...
                </p>
              ) : duplicateMatches.length > 0 ? (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 space-y-2.5">
                  <div className="flex items-start gap-2 text-xs text-amber-950">
                    <AlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold">Nomor HP Sudah Terdaftar di Database Pelanggan!</p>
                      <p className="text-amber-800 mt-0.5">
                        Gunakan data pelanggan berikut agar tidak terjadi duplikasi data:
                      </p>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    {duplicateMatches.map((m) => (
                      <div
                        key={m.id}
                        className="p-2.5 rounded-lg bg-white border border-amber-200 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                            {m.name}
                          </p>
                          <p className="text-xs text-slate-500">{m.phone_number}</p>
                        </div>
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          onClick={() => handleUseMatchedCustomer(m)}
                        >
                          Gunakan Pelanggan Ini
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-slate-500">
                  Pelanggan baru akan otomatis tersimpan ke database Pelanggan saat jadwal dikunci.
                </p>
              )}
            </div>
          )}
        </div>

        {/* 2. Tanggal & Slot Jam */}
        <div className="space-y-3 pt-2 border-t border-slate-100">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2.5">
            <div className="sm:w-56">
              <Input
                label="2. Tanggal Jadwal *"
                type="date"
                value={bookingDate}
                onChange={(e) => {
                  setBookingDate(e.target.value)
                  setSelectedSlot('')
                }}
                disabled={isSaving}
              />
            </div>
            {bookingDate && (
              <p className="text-xs text-slate-500 pb-1">
                {formatBookingDateID(bookingDate)}
                {slotSnapshot ? ` • Kuota maks. ${slotSnapshot.quota}/jam` : ''}
              </p>
            )}
          </div>

          {showHolidayOrOutWarning && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
              <AlertTriangle size={15} className="text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Peringatan Hari Libur / Di Luar Jam Operasional</p>
                <p className="mt-0.5 text-amber-800">
                  {slotSnapshot?.is_closed_date
                    ? `Tanggal ini terdaftar sebagai Libur Khusus${slotSnapshot.closed_note ? ` (${slotSnapshot.closed_note})` : ''}. `
                    : !slotSnapshot?.is_day_open
                      ? 'Hari ini berstatus Libur pada jam operasional mingguan. '
                      : 'Slot jam yang dipilih berada di luar jam buka reguler halaman publik. '}
                  Admin tetap dapat menyimpan jadwal khusus ini selama kuota belum penuh.
                </p>
              </div>
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                <Clock size={14} className="text-indigo-600" />
                <span>Slot Jam (WIB) *</span>
              </span>
              {slotSnapshot?.is_day_open && !isSelectedOutOfHours && (
                <button
                  type="button"
                  onClick={() => setShowAllHours((prev) => !prev)}
                  className="text-xs font-medium text-indigo-600 hover:text-indigo-700 cursor-pointer"
                >
                  {showAllHours ? 'Hanya Jam Buka Reguler' : 'Tampilkan Semua Jam (24 Jam)'}
                </button>
              )}
            </div>

            {isLoadingSlots ? (
              <div className="p-5 rounded-xl bg-slate-50 border border-slate-200 text-center text-xs text-slate-400">
                Memuat sisa kuota per jam...
              </div>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                {slotOptions.map((s) => {
                  const isPicked = selectedSlot === s.hour
                  return (
                    <button
                      key={s.hour}
                      type="button"
                      disabled={s.isFull || isSaving}
                      onClick={() => setSelectedSlot(s.hour)}
                      className={`px-2.5 py-2 rounded-xl border text-center transition-all flex flex-col items-center justify-center ${
                        s.isFull
                          ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                          : isPicked
                            ? 'bg-indigo-600 border-indigo-600 text-white shadow-xs cursor-pointer'
                            : s.isOutsideRegular
                              ? 'bg-amber-50/50 border-amber-200 text-slate-700 hover:border-amber-400 cursor-pointer'
                              : 'bg-white border-slate-200 text-slate-800 hover:border-indigo-400 cursor-pointer'
                      }`}
                    >
                      <span className="text-xs sm:text-sm font-bold">{s.hour}</span>
                      <span
                        className={`text-[10px] font-semibold mt-0.5 ${
                          s.isFull
                            ? 'text-rose-500'
                            : isPicked
                              ? 'text-indigo-100'
                              : 'text-slate-500'
                        }`}
                      >
                        {s.isFull
                          ? `Penuh (${s.effectiveBooked}/${s.quota})`
                          : `${s.effectiveBooked}/${s.quota} terisi`}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </div>

        {/* 3. Pilih Layanan (Treatment) */}
        <div className="space-y-2.5 pt-2 border-t border-slate-100">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-700">
              3. Pilih Treatment (Jasa) *
            </span>
            {selectedItemsList.length > 0 && (
              <span className="text-xs font-bold text-indigo-700">
                Estimasi: {formatIDR(estimatedSubtotal)}
              </span>
            )}
          </div>

          {unconfiguredServicesCount > 0 && (
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-2 text-xs text-amber-900">
              <span className="flex items-center gap-1.5 min-w-0">
                <AlertTriangle size={14} className="text-amber-600 shrink-0" />
                <span>
                  {unconfiguredServicesCount} layanan berkomisi terkunci karena bobotnya belum
                  diatur.
                </span>
              </span>
              {isOwner && (
                <button
                  type="button"
                  onClick={() => {
                    onClose()
                    navigate('/pos/commissions')
                  }}
                  className="font-bold text-amber-800 hover:text-amber-950 underline shrink-0 cursor-pointer"
                >
                  Atur Komisi →
                </button>
              )}
            </div>
          )}

          {services.length > 5 && (
            <Input
              placeholder="Cari nama layanan / treatment..."
              value={serviceSearch}
              onChange={(e) => setServiceSearch(e.target.value)}
              leftIcon={<Search size={14} />}
            />
          )}

          {services.length === 0 ? (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
              Belum ada item bertipe <strong>Jasa</strong> yang aktif. Tambahkan layanan di menu
              Barang & Jasa terlebih dahulu.
            </div>
          ) : (
            <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
              {filteredServices.map((svc) => {
                const qty = selectedQtyByProduct[svc.id] ?? 0
                const isSelected = qty > 0
                const isCommissionUnconfigured =
                  isProductBlockedByUnconfiguredCommission(svc)

                return (
                  <div
                    key={svc.id}
                    className={`px-3.5 py-2.5 flex items-center justify-between gap-3 ${
                      isSelected
                        ? isCommissionUnconfigured
                          ? 'bg-red-50/50'
                          : 'bg-indigo-50/50'
                        : isCommissionUnconfigured
                          ? 'bg-amber-50/40'
                          : 'bg-white'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleService(svc.id)}
                      className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div
                        className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                          isSelected
                            ? isCommissionUnconfigured
                              ? 'bg-red-600 text-white'
                              : 'bg-indigo-600 text-white'
                            : 'bg-amber-50 text-amber-700 border border-amber-200'
                        }`}
                      >
                        <Wrench size={14} />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <p
                            className={`text-xs sm:text-sm font-semibold truncate ${
                              isCommissionUnconfigured && !isSelected
                                ? 'text-slate-500'
                                : 'text-slate-900'
                            }`}
                          >
                            {svc.name}
                          </p>
                          {isCommissionUnconfigured && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 shrink-0">
                              Bobot Belum Diatur
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500">
                          {formatIDR(Number(svc.selling_price) || 0)}
                        </p>
                      </div>
                    </button>

                    {isSelected ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => adjustServiceQty(svc.id, -1)}
                          className="w-7 h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-700 cursor-pointer"
                          aria-label={`Kurangi ${svc.name}`}
                        >
                          <Minus size={13} />
                        </button>
                        <span className="w-6 text-center text-xs font-bold text-slate-900">
                          {qty}
                        </span>
                        <button
                          type="button"
                          onClick={() => adjustServiceQty(svc.id, 1)}
                          disabled={isCommissionUnconfigured}
                          className={`w-7 h-7 rounded-lg border flex items-center justify-center ${
                            isCommissionUnconfigured
                              ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                              : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700 cursor-pointer'
                          }`}
                          aria-label={`Tambah ${svc.name}`}
                        >
                          <Plus size={13} />
                        </button>
                      </div>
                    ) : isCommissionUnconfigured ? (
                      <span className="px-2.5 py-1 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 text-[11px] font-semibold shrink-0">
                        Terkunci
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => toggleService(svc.id)}
                        className="px-2.5 py-1 rounded-lg border border-indigo-200 text-indigo-700 hover:bg-indigo-50 text-xs font-semibold shrink-0 cursor-pointer"
                      >
                        + Pilih
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* 4. Catatan Opsional */}
        <div className="space-y-1.5 pt-2 border-t border-slate-100">
          <label className="text-xs font-semibold text-slate-700 block">
            4. Catatan Tambahan (Opsional)
          </label>
          <textarea
            rows={2}
            maxLength={500}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            disabled={isSaving}
            placeholder="Contoh: Request kapster senior / rambut panjang"
            className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs sm:text-sm text-slate-800 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
          />
        </div>
      </form>
    </Modal>
  )
}
