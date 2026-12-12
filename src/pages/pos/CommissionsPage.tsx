import { useState, useEffect, useCallback, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Percent,
  Search,
  AlertTriangle,
  CheckCircle2,
  Package,
  Wrench,
  SlidersHorizontal,
  AlertCircle,
  BarChart3,
} from 'lucide-react'
import POSHeader from '../../components/POSHeader'
import NavigationDrawer from '../../components/NavigationDrawer'
import Button from '../../components/ui/Button'
import Input from '../../components/ui/Input'
import ProductCommissionModal from './components/ProductCommissionModal'
import { useAuthStore } from '../../store/authStore'
import { useBusinessName } from '../../hooks/useBusinessName'
import { formatIDR } from '../../lib/utils'
import { isCommissionSetupComplete } from '../../lib/commissionCalculation'
import { fetchProductsByBusiness } from '../../lib/services/productService'
import type { ProductItem } from '../../types'

type ConfigFilter = 'all' | 'unconfigured' | 'configured'

export default function CommissionsPage() {
  const navigate = useNavigate()
  const { user } = useAuthStore()
  const businessId = user?.business_id
  const businessName = useBusinessName()

  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const [products, setProducts] = useState<ProductItem[]>([])

  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<ConfigFilter>('all')
  const [editingProduct, setEditingProduct] = useState<ProductItem | null>(null)

  const loadData = useCallback(async () => {
    if (!businessId) {
      setIsLoading(false)
      return
    }
    setIsLoading(true)
    setError(null)
    try {
      const allProducts = await fetchProductsByBusiness(businessId)
      setProducts(allProducts.filter((p) => p.has_commission))
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memuat daftar komisi menu'
      setError(msg)
    } finally {
      setIsLoading(false)
    }
  }, [businessId])

  useEffect(() => {
    loadData()
  }, [loadData])

  const unconfiguredCount = useMemo(
    () => products.filter((p) => !isCommissionSetupComplete(p)).length,
    [products],
  )
  const configuredCount = products.length - unconfiguredCount

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase()
    return products
      .filter((p) => {
        const complete = isCommissionSetupComplete(p)
        if (statusFilter === 'unconfigured' && complete) return false
        if (statusFilter === 'configured' && !complete) return false
        if (!q) return true
        return (
          p.name.toLowerCase().includes(q) ||
          Boolean(p.sku && p.sku.toLowerCase().includes(q))
        )
      })
      .sort((a, b) => {
        // Prioritaskan menu yang Belum Diatur di urutan paling atas
        const aComplete = isCommissionSetupComplete(a)
        const bComplete = isCommissionSetupComplete(b)
        if (aComplete !== bComplete) return aComplete ? 1 : -1
        return a.name.localeCompare(b.name, 'id')
      })
  }, [products, search, statusFilter])

  return (
    <div className="min-h-svh bg-slate-100 flex flex-col">
      <POSHeader
        subtitle="Komisi"
        businessName={businessName}
        onMenuClick={() => setIsMenuOpen(true)}
      />

      <NavigationDrawer isOpen={isMenuOpen} onClose={() => setIsMenuOpen(false)} />

      <main className="flex-1 max-w-6xl mx-auto w-full p-4 sm:p-6 space-y-5">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900">Pengaturan Komisi per Menu</h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Atur besaran komisi dan bobot pembagian 1–3 orang untuk setiap menu berkomisi
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<BarChart3 size={15} />}
              onClick={() => navigate('/pos/reports/commissions')}
            >
              Lihat Laporan Komisi Staff
            </Button>
          </div>
        </div>

        {/* Warning Banner jika ada menu Belum Diatur */}
        {!isLoading && unconfiguredCount > 0 && (
          <div className="p-4 bg-amber-50 border border-amber-300 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <AlertTriangle size={20} className="text-amber-600 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-900 space-y-0.5">
                <p className="font-bold text-sm">
                  Ada {unconfiguredCount} menu berkomisi yang belum diatur nominal & bobotnya!
                </p>
                <p className="text-amber-800">
                  Menu berlabel <strong>Belum Diatur</strong> tidak dapat dimasukkan ke keranjang
                  kasir sampai Anda melengkapi besaran komisi dan bobot pembagiannya.
                </p>
              </div>
            </div>
            {statusFilter !== 'unconfigured' && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setStatusFilter('unconfigured')}
                className="shrink-0"
              >
                Tampilkan yang Belum Diatur
              </Button>
            )}
          </div>
        )}

        {/* Metric Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs sm:text-sm font-medium text-slate-500">
                Total Menu Berkomisi
              </span>
              <div className="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                <Percent size={16} />
              </div>
            </div>
            <p className="text-2xl font-bold text-slate-900 mt-2">{products.length} Menu</p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Dicentang berkomisi di Barang & Jasa
            </p>
          </div>

          <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs sm:text-sm font-medium text-slate-500">Sudah Diatur</span>
              <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <CheckCircle2 size={16} />
              </div>
            </div>
            <p className="text-2xl font-bold text-emerald-700 mt-2">{configuredCount} Menu</p>
            <p className="text-[11px] text-slate-400 mt-0.5">Siap ditransaksikan di kasir POS</p>
          </div>

          <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs sm:text-sm font-medium text-slate-500">Belum Diatur</span>
              <div
                className={`w-8 h-8 rounded-xl flex items-center justify-center ${
                  unconfiguredCount > 0
                    ? 'bg-amber-100 text-amber-700'
                    : 'bg-slate-100 text-slate-400'
                }`}
              >
                <AlertTriangle size={16} />
              </div>
            </div>
            <p
              className={`text-2xl font-bold mt-2 ${
                unconfiguredCount > 0 ? 'text-amber-600' : 'text-slate-900'
              }`}
            >
              {unconfiguredCount} Menu
            </p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {unconfiguredCount > 0 ? 'Terkunci di kasir sebelum diisi' : 'Semua menu lengkap'}
            </p>
          </div>
        </div>

        {/* Search & Filter */}
        <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
          <div className="flex-1">
            <Input
              placeholder="Cari menu berkomisi berdasarkan nama atau SKU..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              leftIcon={<Search size={16} />}
            />
          </div>

          <div className="flex gap-1.5 p-1 bg-slate-100 rounded-xl self-start sm:self-auto">
            {(
              [
                { id: 'all', label: `Semua (${products.length})` },
                { id: 'unconfigured', label: `Belum Diatur (${unconfiguredCount})` },
                { id: 'configured', label: `Sudah Diatur (${configuredCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-white text-indigo-700 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Error */}
        {error && (
          <div className="p-4 bg-red-50 border border-red-200 rounded-xl flex items-center justify-between text-red-700 text-sm">
            <div className="flex items-center gap-2">
              <AlertCircle size={18} className="shrink-0" />
              <span>{error}</span>
            </div>
            <Button variant="secondary" size="sm" onClick={loadData}>
              Coba Lagi
            </Button>
          </div>
        )}

        {/* Daftar Menu Berkomisi */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          {isLoading ? (
            <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-400">
              <div className="w-8 h-8 border-3 border-indigo-600 border-t-transparent rounded-full animate-spin" />
              <p className="text-sm font-medium">Memuat daftar menu berkomisi...</p>
            </div>
          ) : products.length === 0 ? (
            <div className="p-12 text-center">
              <div className="w-14 h-14 bg-indigo-50 text-indigo-600 rounded-2xl mx-auto flex items-center justify-center mb-3">
                <Percent size={28} />
              </div>
              <h2 className="text-base font-semibold text-slate-900">
                Belum Ada Menu yang Ditandai Berkomisi
              </h2>
              <p className="text-sm text-slate-500 max-w-md mx-auto mt-1 mb-5">
                Centang opsi <strong>Termasuk Komisi Penjualan</strong> pada item di halaman Barang
                & Jasa terlebih dahulu, lalu atur besaran dan pembagian komisinya di sini.
              </p>
              <Button variant="primary" size="sm" onClick={() => navigate('/pos/products')}>
                Buka Barang & Jasa
              </Button>
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="p-12 text-center text-slate-500 text-sm">
              Tidak ada menu berkomisi yang sesuai dengan filter pencarian.
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-500 text-xs font-semibold">
                      <th className="py-3 px-5">Menu / Layanan</th>
                      <th className="py-3 px-4">Harga Jual</th>
                      <th className="py-3 px-4">Status Komisi</th>
                      <th className="py-3 px-4">Pool Komisi</th>
                      <th className="py-3 px-4">Bobot Tim (1 / 2 / 3 Org)</th>
                      <th className="py-3 px-5 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredProducts.map((p) => {
                      const isComplete = isCommissionSetupComplete(p)

                      return (
                        <tr
                          key={p.id}
                          className={`transition-colors ${
                            isComplete
                              ? 'hover:bg-slate-50/60'
                              : 'bg-amber-50/30 hover:bg-amber-50/60'
                          }`}
                        >
                          <td className="py-3.5 px-5">
                            <div className="flex items-center gap-3">
                              <div
                                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                                  p.type === 'service'
                                    ? 'bg-amber-100 text-amber-700'
                                    : 'bg-indigo-100 text-indigo-700'
                                }`}
                              >
                                {p.type === 'service' ? (
                                  <Wrench size={17} />
                                ) : (
                                  <Package size={17} />
                                )}
                              </div>
                              <div>
                                <p className="font-semibold text-slate-900 leading-tight">
                                  {p.name}
                                </p>
                                <span className="text-xs text-slate-400">
                                  {p.type === 'service' ? 'Jasa' : 'Barang'}
                                  {p.sku ? ` · SKU: ${p.sku}` : ''}
                                </span>
                              </div>
                            </div>
                          </td>

                          <td className="py-3.5 px-4 font-semibold text-slate-800">
                            {formatIDR(Number(p.selling_price))}
                          </td>

                          <td className="py-3.5 px-4">
                            {isComplete ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                <CheckCircle2 size={12} /> Sudah Diatur
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-300">
                                <AlertTriangle size={12} /> Belum Diatur
                              </span>
                            )}
                          </td>

                          <td className="py-3.5 px-4 font-bold text-indigo-700">
                            {isComplete ? (
                              p.commission_type === 'amount' ? (
                                `${formatIDR(Number(p.commission_value))} / qty`
                              ) : (
                                `${Number(p.commission_value)}%`
                              )
                            ) : (
                              <span className="text-slate-400 font-normal">-</span>
                            )}
                          </td>

                          <td className="py-3.5 px-4 text-xs text-slate-700">
                            {isComplete ? (
                              <div className="space-y-0.5">
                                <div>
                                  <span className="text-slate-400">1 Org:</span>{' '}
                                  <strong>100%</strong> ·{' '}
                                  <span className="text-slate-400">2 Org:</span>{' '}
                                  <strong>
                                    {p.commission_split_2_primary}/
                                    {p.commission_split_2_assistant}%
                                  </strong>
                                </div>
                                <div>
                                  <span className="text-slate-400">3 Org:</span>{' '}
                                  <strong>
                                    {p.commission_split_3_primary}/
                                    {p.commission_split_3_assistant_1}/
                                    {p.commission_split_3_assistant_2}%
                                  </strong>
                                </div>
                              </div>
                            ) : (
                              <span className="text-amber-700 font-medium">
                                Bobot belum diisi
                              </span>
                            )}
                          </td>

                          <td className="py-3.5 px-5 text-right">
                            <Button
                              variant={isComplete ? 'secondary' : 'primary'}
                              size="sm"
                              leftIcon={<SlidersHorizontal size={13} />}
                              onClick={() => setEditingProduct(p)}
                            >
                              {isComplete ? 'Ubah' : 'Atur Komisi'}
                            </Button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className="sm:hidden divide-y divide-slate-100">
                {filteredProducts.map((p) => {
                  const isComplete = isCommissionSetupComplete(p)

                  return (
                    <div
                      key={p.id}
                      className={`p-4 space-y-3 ${isComplete ? 'bg-white' : 'bg-amber-50/40'}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 text-sm truncate">{p.name}</p>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {formatIDR(Number(p.selling_price))} ·{' '}
                            {p.type === 'service' ? 'Jasa' : 'Barang'}
                          </p>
                        </div>
                        {isComplete ? (
                          <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <CheckCircle2 size={11} /> Sudah Diatur
                          </span>
                        ) : (
                          <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                            <AlertTriangle size={11} /> Belum Diatur
                          </span>
                        )}
                      </div>

                      {isComplete && (
                        <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-200/80 text-xs flex items-center justify-between">
                          <div>
                            <span className="text-slate-400">Pool: </span>
                            <strong className="text-indigo-700">
                              {p.commission_type === 'amount'
                                ? formatIDR(Number(p.commission_value))
                                : `${Number(p.commission_value)}%`}
                            </strong>
                          </div>
                          <div className="text-right text-[11px] text-slate-600">
                            2 Org:{' '}
                            <strong>
                              {p.commission_split_2_primary}/{p.commission_split_2_assistant}%
                            </strong>{' '}
                            · 3 Org:{' '}
                            <strong>
                              {p.commission_split_3_primary}/{p.commission_split_3_assistant_1}/
                              {p.commission_split_3_assistant_2}%
                            </strong>
                          </div>
                        </div>
                      )}

                      <Button
                        variant={isComplete ? 'secondary' : 'primary'}
                        size="sm"
                        className="w-full"
                        leftIcon={<SlidersHorizontal size={13} />}
                        onClick={() => setEditingProduct(p)}
                      >
                        {isComplete ? 'Ubah Pengaturan Komisi' : 'Atur Komisi & Bobot'}
                      </Button>
                    </div>
                  )
                })}
              </div>
            </>
          )}
        </div>
      </main>

      <ProductCommissionModal
        isOpen={Boolean(editingProduct)}
        onClose={() => setEditingProduct(null)}
        product={editingProduct}
        onSaved={(updated) => {
          setProducts((prev) => prev.map((item) => (item.id === updated.id ? updated : item)))
        }}
      />
    </div>
  )
}
