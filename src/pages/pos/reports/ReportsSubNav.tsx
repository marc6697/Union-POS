import { useNavigate } from 'react-router-dom'
import { ArrowLeft, BarChart3, Award } from 'lucide-react'
import { useAuthStore } from '../../../store/authStore'

export type ReportsTab = 'sales' | 'commissions'

interface ReportsSubNavProps {
  activeTab: ReportsTab
}

export default function ReportsSubNav({ activeTab }: ReportsSubNavProps) {
  const navigate = useNavigate()
  const { user } = useAuthStore()
  const isOwner = user?.role === 'owner' || user?.role === 'superadmin'

  const tabs = [
    {
      id: 'sales' as const,
      label: 'Laporan Penjualan',
      icon: BarChart3,
      path: '/pos/reports/sales',
      ownerOnly: false,
    },
    {
      id: 'commissions' as const,
      label: 'Laporan Komisi Staff',
      icon: Award,
      path: '/pos/reports/commissions',
      ownerOnly: true,
    },
  ].filter((t) => !t.ownerOnly || isOwner)

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => navigate('/pos/reports')}
          className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-slate-500 hover:text-slate-900 transition-colors py-1 cursor-pointer"
        >
          <ArrowLeft size={16} />
          <span>Kembali ke Menu Laporan</span>
        </button>
      </div>

      <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl overflow-x-auto">
        {tabs.map((tab) => {
          const Icon = tab.icon
          const isActive = activeTab === tab.id

          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => navigate(tab.path)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium transition-all whitespace-nowrap cursor-pointer ${
                isActive
                  ? 'bg-white text-indigo-600 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
              }`}
            >
              <Icon size={16} className={isActive ? 'text-indigo-600' : 'text-slate-500'} />
              <span>{tab.label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
