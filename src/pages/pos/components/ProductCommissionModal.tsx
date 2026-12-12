import { useState, useEffect } from 'react'
import { Percent, DollarSign, Users, Info } from 'lucide-react'
import { toast } from 'sonner'
import Modal from '../../../components/ui/Modal'
import Button from '../../../components/ui/Button'
import type { CommissionType, ProductItem } from '../../../types'
import { formatIDR } from '../../../lib/utils'
import { updateProductCommissionConfig } from '../../../lib/services/productService'

interface ProductCommissionModalProps {
  isOpen: boolean
  onClose: () => void
  product: ProductItem | null
  onSaved: (updated: ProductItem) => void
}

function roundTwo(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100
}

function toInputStr(val: number | null | undefined): string {
  return val !== null && val !== undefined ? String(val) : ''
}

export default function ProductCommissionModal({
  isOpen,
  onClose,
  product,
  onSaved,
}: ProductCommissionModalProps) {
  const [commissionType, setCommissionType] = useState<CommissionType>('percent')
  const [commissionValue, setCommissionValue] = useState<string>('')

  const [split2Primary, setSplit2Primary] = useState<string>('')
  const [split2Assistant, setSplit2Assistant] = useState<string>('')

  const [split3Primary, setSplit3Primary] = useState<string>('')
  const [split3Assistant1, setSplit3Assistant1] = useState<string>('')
  const [split3Assistant2, setSplit3Assistant2] = useState<string>('')

  const [isSaving, setIsSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  useEffect(() => {
    if (isOpen && product) {
      setCommissionType(product.commission_type || 'percent')
      setCommissionValue(
        product.commission_value && Number(product.commission_value) > 0
          ? String(product.commission_value)
          : '',
      )
      setSplit2Primary(toInputStr(product.commission_split_2_primary))
      setSplit2Assistant(toInputStr(product.commission_split_2_assistant))
      setSplit3Primary(toInputStr(product.commission_split_3_primary))
      setSplit3Assistant1(toInputStr(product.commission_split_3_assistant_1))
      setSplit3Assistant2(toInputStr(product.commission_split_3_assistant_2))
      setFormError(null)
    }
  }, [isOpen, product])

  if (!product) return null

  const parsedPool = Number(commissionValue)
  const hasPoolFilled = commissionValue.trim() !== '' && !isNaN(parsedPool) && parsedPool > 0
  const isPoolValid =
    hasPoolFilled && (commissionType !== 'percent' || parsedPool <= 100)

  const hasSplit2Filled = split2Primary.trim() !== '' && split2Assistant.trim() !== ''
  const s2p = Number(split2Primary) || 0
  const s2a = Number(split2Assistant) || 0
  const total2 = roundTwo(s2p + s2a)
  const isSplit2Valid =
    hasSplit2Filled && s2p >= 0 && s2p <= 100 && s2a >= 0 && s2a <= 100 && total2 === 100

  const hasSplit3Filled =
    split3Primary.trim() !== '' &&
    split3Assistant1.trim() !== '' &&
    split3Assistant2.trim() !== ''
  const s3p = Number(split3Primary) || 0
  const s3a1 = Number(split3Assistant1) || 0
  const s3a2 = Number(split3Assistant2) || 0
  const total3 = roundTwo(s3p + s3a1 + s3a2)
  const isSplit3Valid =
    hasSplit3Filled &&
    s3p >= 0 &&
    s3p <= 100 &&
    s3a1 >= 0 &&
    s3a1 <= 100 &&
    s3a2 >= 0 &&
    s3a2 <= 100 &&
    total3 === 100

  const handleSave = async () => {
    if (!isPoolValid) {
      setFormError(
        commissionType === 'percent'
          ? 'Besaran komisi persen wajib diisi (> 0 s/d 100%).'
          : 'Besaran komisi nominal wajib diisi (> Rp 0).',
      )
      return
    }
    if (!isSplit2Valid) {
      setFormError('Bobot pembagian 2 orang wajib diisi lengkap dan berjumlah tepat 100%.')
      return
    }
    if (!isSplit3Valid) {
      setFormError('Bobot pembagian 3 orang wajib diisi lengkap dan berjumlah tepat 100%.')
      return
    }

    setFormError(null)
    setIsSaving(true)
    try {
      const updated = await updateProductCommissionConfig(product.id, {
        commission_type: commissionType,
        commission_value: parsedPool,
        commission_split_2_primary: s2p,
        commission_split_2_assistant: s2a,
        commission_split_3_primary: s3p,
        commission_split_3_assistant_1: s3a1,
        commission_split_3_assistant_2: s3a2,
      })

      onSaved(updated)
      toast.success(`Komisi "${updated.name}" berhasil disimpan`)
      onClose()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan komisi menu'
      setFormError(msg)
      toast.error(msg)
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => !isSaving && onClose()}
      title="Atur Komisi & Bobot Menu"
      size="md"
      footer={
        <div className="flex items-center justify-between w-full">
          <Button variant="secondary" size="sm" onClick={onClose} disabled={isSaving}>
            Batal
          </Button>
          <Button variant="primary" size="sm" onClick={handleSave} isLoading={isSaving}>
            Simpan Pengaturan
          </Button>
        </div>
      }
    >
      <div className="space-y-4 max-h-[72vh] overflow-y-auto px-0.5">
        {/* Header Menu */}
        <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between">
          <div className="min-w-0 pr-2">
            <p className="text-sm font-bold text-slate-900 truncate">{product.name}</p>
            <p className="text-xs text-slate-500 mt-0.5">
              {product.type === 'service' ? 'Layanan Jasa' : 'Barang Fisik'}
              {product.sku ? ` · SKU: ${product.sku}` : ''}
            </p>
          </div>
          <div className="text-right shrink-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
              Harga Jual
            </span>
            <span className="text-sm font-bold text-indigo-700">
              {formatIDR(Number(product.selling_price))}
            </span>
          </div>
        </div>

        {formError && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs font-medium text-red-700">
            {formError}
          </div>
        )}

        {/* 1. Besaran Pool Komisi Menu */}
        <div className="space-y-2">
          <label className="text-xs font-bold text-slate-700 block">
            1. Besaran Pool Komisi Menu Ini
          </label>
          <div className="flex items-center gap-2">
            <div className="flex bg-slate-100 p-1 rounded-xl border border-slate-200 shrink-0">
              <button
                type="button"
                onClick={() => setCommissionType('percent')}
                className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  commissionType === 'percent'
                    ? 'bg-indigo-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Percent size={12} />
                <span>%</span>
              </button>
              <button
                type="button"
                onClick={() => setCommissionType('amount')}
                className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  commissionType === 'amount'
                    ? 'bg-indigo-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <DollarSign size={12} />
                <span>Rp</span>
              </button>
            </div>

            <div className="relative flex-1">
              <input
                type="number"
                min={0}
                max={commissionType === 'percent' ? 100 : undefined}
                step={commissionType === 'percent' ? '0.5' : '100'}
                placeholder={commissionType === 'percent' ? 'Isi persen, misal: 10' : 'Isi nominal, misal: 25000'}
                value={commissionValue}
                onChange={(e) => setCommissionValue(e.target.value)}
                className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:border-indigo-500"
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-slate-400">
                {commissionType === 'percent' ? '%' : 'Rp'}
              </span>
            </div>
          </div>
        </div>

        {/* 2. Pembagian Tim 1-3 Orang */}
        <div className="space-y-3">
          <label className="text-xs font-bold text-slate-700 block">
            2. Bobot Pembagian Tim (1–3 Orang)
          </label>

          {/* 1 Orang */}
          <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-700">1 Orang (Handle Sendiri)</span>
            <span className="font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
              100% Handler Utama
            </span>
          </div>

          {/* 2 Orang */}
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <Users size={13} className="text-indigo-600" />
                2 Orang (1 Utama + 1 Asisten)
              </span>
              <span
                className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                  hasSplit2Filled && total2 === 100
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {hasSplit2Filled ? `Total: ${total2}%` : 'Belum Diisi'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                  Handler Utama (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  placeholder="Misal: 60"
                  value={split2Primary}
                  onChange={(e) => setSplit2Primary(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                  Asisten 1 (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  placeholder="Misal: 40"
                  value={split2Assistant}
                  onChange={(e) => setSplit2Assistant(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>
          </div>

          {/* 3 Orang */}
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <Users size={13} className="text-indigo-600" />
                3 Orang (1 Utama + 2 Asisten)
              </span>
              <span
                className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                  hasSplit3Filled && total3 === 100
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {hasSplit3Filled ? `Total: ${total3}%` : 'Belum Diisi'}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                  Utama (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  placeholder="Misal: 50"
                  value={split3Primary}
                  onChange={(e) => setSplit3Primary(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                  Asisten 1 (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  placeholder="Misal: 25"
                  value={split3Assistant1}
                  onChange={(e) => setSplit3Assistant1(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                  Asisten 2 (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  placeholder="Misal: 25"
                  value={split3Assistant2}
                  onChange={(e) => setSplit3Assistant2(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>
          </div>
        </div>

        <div className="p-3 bg-indigo-50/60 border border-indigo-100 rounded-xl flex items-start gap-2 text-[11px] text-slate-600">
          <Info size={15} className="text-indigo-600 shrink-0 mt-0.5" />
          <span>
            Perubahan nilai komisi dan bobot hanya berlaku untuk transaksi berikutnya dan tidak
            mengubah komisi transaksi yang sudah selesai.
          </span>
        </div>
      </div>
    </Modal>
  )
}
