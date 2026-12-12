import { useState, useEffect, useCallback, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Percent,
  Settings2,
  Award,
  DollarSign,
  Calendar,
  RotateCcw,
  AlertCircle,
  ChevronRight,
  ExternalLink,
  User,
  Briefcase,
} from 'lucide-react'
import POSHeader from '../../../components/POSHeader'
import NavigationDrawer from '../../../components/NavigationDrawer'
import Button from '../../../components/ui/Button'
import Modal from '../../../components/ui/Modal'
import ReportsSubNav from './ReportsSubNav'
import { useAuthStore } from '../../../store/authStore'
import { useBusinessName } from '../../../hooks/useBusinessName'
import { formatCommissionIDR } from '../../../lib/utils'
import {
  getDateRangeFromPreset,
  formatDateTimeWIB,
  getWIBDateParts,
  type DatePreset,
} from '../../../lib/datePresets'
import { aggregateStaffCommissions } from '../../../lib/commissionCalculation'
import { fetchCommissionEntries } from '../../../lib/services/commissionService'
import type { CommissionEntry, StaffCommissionSummary } from '../../../types'

export default function CommissionReportPage() {
  const navigate = useNavigate()
  const { user } = useAuthStore()
  const businessId = user?.business_id
  const businessName = useBusinessName()

  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const [selectedStaff, setSelectedStaff] = useState<StaffCommissionSummary | null>(null)

  const [entries, setEntries] = useState<CommissionEntry[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const todayWIB = useMemo(() => {
    const { year, month, day } = getWIBDateParts()
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${year}-${pad(month)}-${pad(day)}`
  }, [])

  const [datePreset, setDatePreset] = useState<DatePreset>('month')
  const [customStart, setCustomStart] = useState<string>(todayWIB)
  const [customEnd, setCustomEnd] = useState<string>(todayWIB)

  const loadReport = useCallback(async () => {
    if (!businessId) {
      setIsLoading(false)
      return
    }

    setIsLoading(true)
    setError(null)
    try {
      const { startDate, endDate } = getDateRangeFromPreset(
        datePreset,
        customStart,
        customEnd,
      )
      const data = await fetchCommissionEntries(startDate, endDate)
      setEntries(data)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memuat laporan komisi staff'
      setError(msg)
    } finally {
      setIsLoading(false)
    }
  }, [businessId, datePreset, customStart, customEnd])

  useEffect(() => {
    loadReport()
  }, [loadReport])

  const staffSummaries = useMemo(() => aggregateStaffCommissions(entries), [entries])
  const totalCommission = useMemo(
    () =>
      Math.round(
        (staffSummaries.reduce((sum, s) => sum + s.total_commission, 0) + Number.EPSILON) * 100,
      ) / 100,
    [staffSummaries],
  )

  return (
    <div className="min-h-svh bg-slate-100 flex flex-col">
      <POSHeader
        subtitle="Laporan > Laporan Komisi Staff"
        businessName={businessName}
        onMenuClick={() => setIsMenuOpen(true)}
      />

      <NavigationDrawer isOpen={isMenuOpen} onClose={() => setIsMenuOpen(false)} />

      <main className="flex-1 max-w-6xl mx-auto w-full p-4 sm:p-6 space-y-5">
        <ReportsSubNav activeTab="commissions" />

        {/* Header & Actions */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900">Laporan Komisi Staff</h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Rekapitulasi total komisi karyawan berdasarkan periode tanggal untuk penggajian
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={loadReport}
              isLoading={isLoading}
              leftIcon={<RotateCcw size={14} />}
            >
              Muat Ulang
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => navigate('/pos/commissions')}
              leftIcon={<Settings2 size={15} />}
            >
              Atur Komisi Menu
            </Button>
          </div>
        </div>

        {/* Filter Periode Tanggal (WIB) */}
        <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-2xs space-y-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-bold text-slate-500 flex items-center gap-1.5 mr-1">
              <Calendar size={14} className="text-indigo-600" />
              Periode (WIB):
            </span>
            {(
              [
                { id: 'today', label: 'Hari Ini' },
                { id: 'month', label: 'Bulan Ini' },
                { id: 'year', label: 'Tahun Ini' },
                { id: 'custom', label: 'Rentang Kustom' },
              ] as const
            ).map(({ id, label }) => (
              <button
                key={id}
                type="button"
                onClick={() => setDatePreset(id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                  datePreset === id
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                    : 'bg-white text-slate-600 border-slate-200 hover:border-indigo-300'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {datePreset === 'custom' && (
            <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100 text-xs">
              <div className="flex items-center gap-2">
                <label className="font-semibold text-slate-600">Dari:</label>
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="border border-slate-200 rounded-xl px-3 py-1.5 text-xs font-medium text-slate-800 focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div className="flex items-center gap-2">
                <label className="font-semibold text-slate-600">Sampai:</label>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="border border-slate-200 rounded-xl px-3 py-1.5 text-xs font-medium text-slate-800 focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>
          )}
        </div>

        {/* Error Banner */}
        {error && (
          <div className="p-4 bg-red-50 border border-red-200 rounded-xl flex items-center justify-between text-red-700 text-sm">
            <div className="flex items-center gap-2">
              <AlertCircle size={18} className="shrink-0" />
              <span>{error}</span>
            </div>
            <Button variant="secondary" size="sm" onClick={loadReport}>
              Coba Lagi
            </Button>
          </div>
        )}

        {/* Metric summary */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-slate-500">Total Komisi Periode Ini</span>
              <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                <DollarSign size={18} />
              </div>
            </div>
            <p className="text-2xl font-bold text-slate-900 mt-3">
              {formatCommissionIDR(totalCommission)}
            </p>
            <p className="text-xs text-slate-400 mt-1">
              Hanya menghitung transaksi selesai (non-void)
            </p>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-slate-500">Staff Penerima Komisi</span>
              <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                <Award size={18} />
              </div>
            </div>
            <p className="text-2xl font-bold text-slate-900 mt-3">
              {staffSummaries.length} Orang
            </p>
            <p className="text-xs text-slate-400 mt-1">Karyawan yang memperoleh komisi</p>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-slate-500">Total Pengerjaan Staff</span>
              <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <Briefcase size={18} />
              </div>
            </div>
            <p className="text-2xl font-bold text-slate-900 mt-3">{entries.length} Alokasi</p>
            <p className="text-xs text-slate-400 mt-1">Gabungan peran Utama & Asisten</p>
          </div>
        </div>

        {/* Tabel Rekap Komisi per Staf */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-800">Rekap Komisi per Karyawan</h2>
            <span className="text-xs text-slate-400">Klik baris untuk lihat rincian nota</span>
          </div>

          {isLoading ? (
            <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-400">
              <div className="w-8 h-8 border-3 border-indigo-600 border-t-transparent rounded-full animate-spin" />
              <p className="text-sm font-medium">Memuat laporan komisi...</p>
            </div>
          ) : staffSummaries.length === 0 ? (
            <div className="p-12 text-center">
              <div className="w-14 h-14 bg-indigo-50 text-indigo-600 rounded-2xl mx-auto flex items-center justify-center mb-3">
                <Percent size={28} />
              </div>
              <h3 className="text-base font-semibold text-slate-900">Belum Ada Data Komisi</h3>
              <p className="text-sm text-slate-500 max-w-md mx-auto mt-1 mb-5">
                Belum ada transaksi berkomisi pada rentang tanggal ini.
              </p>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => navigate('/pos/commissions')}
                leftIcon={<Settings2 size={15} />}
              >
                Cek Pengaturan Komisi Menu
              </Button>
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-500 text-xs font-semibold">
                      <th className="py-3 px-5">Nama Staf</th>
                      <th className="py-3 px-4 text-center">Handler Utama</th>
                      <th className="py-3 px-4 text-center">Asisten</th>
                      <th className="py-3 px-4 text-center">Total Pengerjaan</th>
                      <th className="py-3 px-5 text-right">Total Komisi</th>
                      <th className="py-3 px-4 text-right">Rincian</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {staffSummaries.map((staff) => (
                      <tr
                        key={staff.staff_key}
                        onClick={() => setSelectedStaff(staff)}
                        className="hover:bg-indigo-50/40 transition-colors cursor-pointer"
                      >
                        <td className="py-3.5 px-5 font-semibold text-slate-900">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-full bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                              <User size={15} />
                            </div>
                            <span>{staff.staff_name}</span>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-center text-slate-700 font-medium">
                          {staff.primary_count}x
                        </td>
                        <td className="py-3.5 px-4 text-center text-slate-700 font-medium">
                          {staff.assistant_count}x
                        </td>
                        <td className="py-3.5 px-4 text-center font-semibold text-slate-800">
                          {staff.total_jobs} item
                        </td>
                        <td className="py-3.5 px-5 text-right font-bold text-indigo-700">
                          {formatCommissionIDR(staff.total_commission)}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600">
                            Lihat <ChevronRight size={14} />
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className="sm:hidden divide-y divide-slate-100">
                {staffSummaries.map((staff) => (
                  <button
                    key={staff.staff_key}
                    type="button"
                    onClick={() => setSelectedStaff(staff)}
                    className="w-full p-4 text-left hover:bg-slate-50 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 text-sm truncate">
                        {staff.staff_name}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Utama: {staff.primary_count}x · Asisten: {staff.assistant_count}x
                      </p>
                    </div>
                    <div className="text-right shrink-0 flex items-center gap-1.5">
                      <div>
                        <p className="font-bold text-indigo-700 text-sm">
                          {formatCommissionIDR(staff.total_commission)}
                        </p>
                        <p className="text-[11px] text-slate-400">{staff.total_jobs} item</p>
                      </div>
                      <ChevronRight size={16} className="text-slate-400" />
                    </div>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </main>

      {/* Modal Drill-down Rincian Transaksi per Staf */}
      <Modal
        isOpen={Boolean(selectedStaff)}
        onClose={() => setSelectedStaff(null)}
        title={selectedStaff ? `Rincian Komisi · ${selectedStaff.staff_name}` : 'Rincian Komisi'}
        size="lg"
        footer={
          <div className="flex items-center justify-between w-full">
            <div className="text-xs text-slate-500">
              Total:{' '}
              <strong className="text-indigo-700 text-sm">
                {selectedStaff ? formatCommissionIDR(selectedStaff.total_commission) : 'Rp 0'}
              </strong>
            </div>
            <Button variant="secondary" size="sm" onClick={() => setSelectedStaff(null)}>
              Tutup
            </Button>
          </div>
        }
      >
        {selectedStaff && (
          <div className="space-y-3 max-h-[65vh] overflow-y-auto pr-1">
            <div className="grid grid-cols-3 gap-2 text-center text-xs bg-slate-50 p-3 rounded-xl border border-slate-200/80">
              <div>
                <p className="text-slate-400 text-[11px]">Handler Utama</p>
                <p className="font-bold text-slate-800">{selectedStaff.primary_count}x</p>
              </div>
              <div>
                <p className="text-slate-400 text-[11px]">Asisten</p>
                <p className="font-bold text-slate-800">{selectedStaff.assistant_count}x</p>
              </div>
              <div>
                <p className="text-slate-400 text-[11px]">Total Komisi</p>
                <p className="font-bold text-indigo-700">
                  {formatCommissionIDR(selectedStaff.total_commission)}
                </p>
              </div>
            </div>

            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
              {selectedStaff.entries.map((entry) => (
                <div
                  key={entry.id}
                  className="p-3 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-bold text-slate-900">{entry.product_name}</p>
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                        Qty {entry.quantity}
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                          entry.staff_role === 'primary'
                            ? 'bg-indigo-50 text-indigo-700'
                            : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {entry.staff_role === 'primary' ? 'Utama' : 'Asisten'} ·{' '}
                        {entry.share_percent}%
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-slate-500 flex-wrap">
                      <span>{formatDateTimeWIB(entry.transaction_date)}</span>
                      <span>•</span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedStaff(null)
                          navigate(`/pos/transactions/${entry.transaction_id}`)
                        }}
                        className="inline-flex items-center gap-1 font-semibold text-indigo-600 hover:underline cursor-pointer"
                      >
                        <span>{entry.invoice_no}</span>
                        <ExternalLink size={10} />
                      </button>
                    </div>
                  </div>

                  <div className="text-left sm:text-right shrink-0">
                    <p className="font-bold text-emerald-700 text-sm">
                      +{formatCommissionIDR(entry.commission_amount)}
                    </p>
                    {entry.commission_rate !== null && (
                      <p className="text-[10px] text-slate-400">
                        Pool:{' '}
                        {entry.commission_type === 'amount'
                          ? `${formatCommissionIDR(entry.commission_rate)}/qty`
                          : `${entry.commission_rate}%`}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
