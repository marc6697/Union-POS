import { useId, useState } from 'react'
import { User, Users, Tag, Percent, DollarSign, Trash2, Plus, X } from 'lucide-react'
import Modal from '../../../components/ui/Modal'
import Button from '../../../components/ui/Button'
import type { CartItem, UserProfile, DiscountType } from '../../../types'
import { formatIDR } from '../../../lib/utils'

interface EditCartItemModalProps {
  isOpen: boolean
  onClose: () => void
  item: CartItem
  staffList: UserProfile[]
  onSave: (
    staffIds: string[],
    discountType: DiscountType | null,
    discountValue: number,
  ) => void
}

export default function EditCartItemModal({
  isOpen,
  onClose,
  item,
  staffList,
  onSave,
}: EditCartItemModalProps) {
  const initialIds = item.staff_ids ?? []
  const initialPrimary = initialIds[0] || ''
  const initialA1 = initialIds[1] || ''
  const initialA2 = initialIds[2] || ''

  const [primaryStaffId, setPrimaryStaffId] = useState<string>(initialPrimary)
  const [assistant1Id, setAssistant1Id] = useState<string>(initialA1)
  const [assistant2Id, setAssistant2Id] = useState<string>(initialA2)
  const [showAssistant1, setShowAssistant1] = useState<boolean>(
    Boolean(initialA1 || initialA2),
  )
  const [showAssistant2, setShowAssistant2] = useState<boolean>(Boolean(initialA2))

  const [discountType, setDiscountType] = useState<DiscountType>(
    item.discount_type || 'percent',
  )
  const [discountValue, setDiscountValue] = useState<number>(item.discount_value ?? 0)

  const primarySelectId = useId()

  const hasCommission = Boolean(item.product.has_commission)
  const unitPrice = Number(item.product.selling_price)
  const lineSubtotal = unitPrice * item.quantity

  // Hitung preview potongan diskon berdasarkan draft value
  let previewDiscountAmount = 0
  if (discountValue > 0) {
    if (discountType === 'percent') {
      const pct = Math.min(100, Math.max(0, discountValue))
      previewDiscountAmount = Math.round((lineSubtotal * pct) / 100)
    } else {
      previewDiscountAmount = Math.min(lineSubtotal, Math.max(0, discountValue))
    }
  }
  const previewLineTotal = Math.max(0, lineSubtotal - previewDiscountAmount)

  const handlePrimaryChange = (newPrimaryId: string) => {
    setPrimaryStaffId(newPrimaryId)
    if (!newPrimaryId) {
      setAssistant1Id('')
      setAssistant2Id('')
      setShowAssistant1(false)
      setShowAssistant2(false)
      return
    }
    if (assistant1Id === newPrimaryId) setAssistant1Id('')
    if (assistant2Id === newPrimaryId) setAssistant2Id('')
  }

  const handleAssistant1Change = (newA1Id: string) => {
    setAssistant1Id(newA1Id)
    if (newA1Id && assistant2Id === newA1Id) {
      setAssistant2Id('')
    }
  }

  const handleAddAssistantSlot = () => {
    if (!showAssistant1) {
      setShowAssistant1(true)
    } else if (!showAssistant2) {
      setShowAssistant2(true)
    }
  }

  const handleRemoveAssistant1 = () => {
    // Geser asisten 2 ke slot 1 jika ada
    if (showAssistant2) {
      setAssistant1Id(assistant2Id)
      setAssistant2Id('')
      setShowAssistant2(false)
    } else {
      setAssistant1Id('')
      setShowAssistant1(false)
    }
  }

  const handleRemoveAssistant2 = () => {
    setAssistant2Id('')
    setShowAssistant2(false)
  }

  const handleApply = () => {
    const orderedStaffIds = [
      primaryStaffId.trim(),
      showAssistant1 ? assistant1Id.trim() : '',
      showAssistant2 ? assistant2Id.trim() : '',
    ].filter(Boolean)

    // Pastikan tidak ada duplikat
    const uniqueStaffIds = Array.from(new Set(orderedStaffIds)).slice(0, 3)

    const finalDiscountType = discountValue > 0 ? discountType : null
    const finalDiscountValue = discountValue > 0 ? discountValue : 0

    onSave(uniqueStaffIds, finalDiscountType, finalDiscountValue)
  }

  const handleResetDiscount = () => {
    setDiscountValue(0)
  }

  const assistant1Options = staffList.filter(
    (s) => s.id !== primaryStaffId && s.id !== assistant2Id,
  )
  const assistant2Options = staffList.filter(
    (s) => s.id !== primaryStaffId && s.id !== assistant1Id,
  )

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Atur Staf & Diskon Item"
      size="md"
      footer={
        <div className="flex items-center justify-between w-full gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Batal
          </Button>
          <Button type="button" variant="primary" size="sm" onClick={handleApply}>
            Terapkan Perubahan
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Info Ringkas Produk */}
        <div className="p-3 bg-slate-50 rounded-xl border border-slate-200/80 flex items-center justify-between">
          <div className="min-w-0 pr-2">
            <h4 className="text-sm font-bold text-slate-900 truncate">{item.product.name}</h4>
            <p className="text-xs text-slate-500 mt-0.5">
              {formatIDR(unitPrice)} × {item.quantity}{' '}
              {item.product.type === 'service' ? 'layanan' : item.product.unit || 'pcs'}
            </p>
          </div>
          <div className="text-right shrink-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
              Subtotal
            </span>
            <span className="text-sm font-bold text-slate-800">{formatIDR(lineSubtotal)}</span>
          </div>
        </div>

        {/* ── BAGIAN 1: STAF PELAKSANA (UTAMA + MAKS 2 ASISTEN) ───────────── */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <label
              htmlFor={primarySelectId}
              className="text-xs font-bold text-slate-700 flex items-center gap-1.5"
            >
              <User size={14} className="text-indigo-600" />
              <span>Handler Utama</span>
            </label>
            {hasCommission && (
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                Item Berkomisi
              </span>
            )}
          </div>

          <select
            id={primarySelectId}
            value={primaryStaffId}
            onChange={(e) => handlePrimaryChange(e.target.value)}
            className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-indigo-500 shadow-2xs"
          >
            <option value="">-- Tanpa Staf Pelaksana --</option>
            {staffList.map((s) => (
              <option key={s.id} value={s.id}>
                {s.full_name} {s.position ? `(${s.position})` : ''}
              </option>
            ))}
          </select>

          {hasCommission && staffList.length === 0 && (
            <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
              Belum ada akun karyawan aktif di menu Karyawan. Anda tetap dapat melanjutkan
              transaksi tanpa handler staff.
            </p>
          )}

          {/* Slot Asisten 1 */}
          {primaryStaffId && showAssistant1 && (
            <div className="space-y-1 pl-3 border-l-2 border-indigo-200">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-semibold text-slate-600 flex items-center gap-1">
                  <Users size={12} className="text-indigo-500" />
                  <span>Asisten 1</span>
                </label>
                <button
                  type="button"
                  onClick={handleRemoveAssistant1}
                  className="text-[11px] text-slate-400 hover:text-red-600 inline-flex items-center gap-0.5 cursor-pointer"
                >
                  <X size={12} /> Hapus
                </button>
              </div>
              <select
                value={assistant1Id}
                onChange={(e) => handleAssistant1Change(e.target.value)}
                className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-indigo-500 shadow-2xs"
              >
                <option value="">-- Pilih Asisten 1 --</option>
                {assistant1Options.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.full_name} {s.position ? `(${s.position})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Slot Asisten 2 */}
          {primaryStaffId && showAssistant2 && (
            <div className="space-y-1 pl-3 border-l-2 border-indigo-200">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-semibold text-slate-600 flex items-center gap-1">
                  <Users size={12} className="text-indigo-500" />
                  <span>Asisten 2</span>
                </label>
                <button
                  type="button"
                  onClick={handleRemoveAssistant2}
                  className="text-[11px] text-slate-400 hover:text-red-600 inline-flex items-center gap-0.5 cursor-pointer"
                >
                  <X size={12} /> Hapus
                </button>
              </div>
              <select
                value={assistant2Id}
                onChange={(e) => setAssistant2Id(e.target.value)}
                className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-indigo-500 shadow-2xs"
              >
                <option value="">-- Pilih Asisten 2 --</option>
                {assistant2Options.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.full_name} {s.position ? `(${s.position})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Tombol Tambah Asisten (maks 2 asisten) */}
          {primaryStaffId && (!showAssistant1 || !showAssistant2) && staffList.length > 1 && (
            <button
              type="button"
              onClick={handleAddAssistantSlot}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-700 hover:bg-indigo-50 px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer"
            >
              <Plus size={13} />
              <span>Tambah Asisten {showAssistant1 ? '2' : '(Opsional)'}</span>
            </button>
          )}
        </div>

        {/* ── BAGIAN 2: DISKON ITEM ───────────────────────────────────────── */}
        <div className="space-y-2 pt-2 border-t border-slate-100">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
              <Tag size={14} className="text-amber-600" />
              <span>Diskon Item Ini</span>
            </label>
            {discountValue > 0 && (
              <button
                type="button"
                onClick={handleResetDiscount}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-500 hover:text-red-700 cursor-pointer"
              >
                <Trash2 size={11} />
                <span>Hapus Diskon</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* Toggle Tipe: % atau Rp */}
            <div className="flex bg-slate-100 p-1 rounded-xl border border-slate-200/80 shrink-0">
              <button
                type="button"
                onClick={() => setDiscountType('percent')}
                className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  discountType === 'percent'
                    ? 'bg-indigo-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Percent size={12} />
                <span>%</span>
              </button>
              <button
                type="button"
                onClick={() => setDiscountType('amount')}
                className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  discountType === 'amount'
                    ? 'bg-indigo-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <DollarSign size={12} />
                <span>Rp</span>
              </button>
            </div>

            {/* Input Nilai Diskon */}
            <div className="relative flex-1">
              <input
                type="number"
                min={0}
                max={discountType === 'percent' ? 100 : lineSubtotal}
                placeholder={discountType === 'percent' ? 'Contoh: 10' : 'Contoh: 5000'}
                value={discountValue === 0 ? '' : discountValue}
                onChange={(e) => {
                  const val = parseFloat(e.target.value) || 0
                  setDiscountValue(val)
                }}
                className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:border-indigo-500 shadow-2xs"
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-slate-400">
                {discountType === 'percent' ? '%' : 'Rp'}
              </span>
            </div>
          </div>

          {/* Kalkulasi & Preview Diskon */}
          <div className="p-2.5 bg-amber-50/70 rounded-xl border border-amber-200/60 text-xs space-y-1">
            <div className="flex justify-between text-slate-600">
              <span>Potongan Diskon:</span>
              <span className="font-semibold text-amber-700">
                {previewDiscountAmount > 0 ? `-${formatIDR(previewDiscountAmount)}` : 'Rp 0'}
              </span>
            </div>
            <div className="flex justify-between font-bold text-slate-900 pt-1 border-t border-amber-200/50">
              <span>Total Item Setelah Diskon:</span>
              <span className="text-indigo-700">{formatIDR(previewLineTotal)}</span>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  )
}
