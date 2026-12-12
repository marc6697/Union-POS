import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { BarChart3, Award, ChevronRight } from 'lucide-react'
import POSHeader from '../../components/POSHeader'
import NavigationDrawer from '../../components/NavigationDrawer'
import { useBusinessName } from '../../hooks/useBusinessName'
import { useAuthStore } from '../../store/authStore'

export default function ReportsPage() {
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const businessName = useBusinessName()
  const { user } = useAuthStore()
  const navigate = useNavigate()

  const isOwner = user?.role === 'owner' || user?.role === 'superadmin'

  const subMenus = [
    {
      id: 'sales',
      title: 'Laporan Penjualan',
      description: 'Ringkasan omzet, performa transaksi selesai, dan estimasi laba usaha',
      icon: BarChart3,
      iconColor: 'bg-indigo-50 text-indigo-600',
      path: '/pos/reports/sales',
      badge: 'Penjualan & Analitik',
      badgeColor: 'bg-slate-50 text-slate-600 border-slate-200',
      ownerOnly: false,
    },
    {
      id: 'commissions',
      title: 'Laporan Komisi Staff',
      description: 'Rekapitulasi total komisi per karyawan dan rincian nota untuk penggajian',
      icon: Award,
      iconColor: 'bg-emerald-50 text-emerald-600',
      path: '/pos/reports/commissions',
      badge: 'Penggajian Staff',
      badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      ownerOnly: true,
    },
  ].filter((m) => !m.ownerOnly || isOwner)

  return (
    <div className="min-h-svh bg-slate-100 flex flex-col">
      <POSHeader
        subtitle="Laporan"
        businessName={businessName}
        onMenuClick={() => setIsMenuOpen(true)}
      />

      <NavigationDrawer isOpen={isMenuOpen} onClose={() => setIsMenuOpen(false)} />

      <main className="flex-1 max-w-4xl mx-auto w-full p-4 sm:p-6 space-y-6">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Pusat Laporan Bisnis</h1>
          <p className="text-sm text-slate-500">
            Pilih jenis laporan di bawah untuk memantau performa penjualan dan rekapan komisi staff
          </p>
        </div>

        <div className="space-y-3">
          {subMenus.map((menu) => {
            const Icon = menu.icon

            return (
              <div
                key={menu.id}
                onClick={() => navigate(menu.path)}
                className="group bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs hover:border-indigo-200 hover:shadow-md transition-all cursor-pointer flex items-center justify-between gap-4"
              >
                <div className="flex items-center gap-4 min-w-0">
                  <div
                    className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 ${menu.iconColor}`}
                  >
                    <Icon size={24} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <h2 className="text-base font-semibold text-slate-900 group-hover:text-indigo-600 transition-colors">
                        {menu.title}
                      </h2>
                      {menu.badge && (
                        <span
                          className={`text-xs px-2.5 py-0.5 rounded-full font-medium border max-w-[180px] truncate ${menu.badgeColor}`}
                        >
                          {menu.badge}
                        </span>
                      )}
                    </div>
                    <p className="text-xs sm:text-sm text-slate-500 mt-1 line-clamp-1">
                      {menu.description}
                    </p>
                  </div>
                </div>

                <div className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 group-hover:text-indigo-600 group-hover:bg-indigo-50 transition-colors shrink-0">
                  <ChevronRight size={20} />
                </div>
              </div>
            )
          })}
        </div>
      </main>
    </div>
  )
}
