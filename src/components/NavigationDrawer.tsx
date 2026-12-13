import { useState } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import {
  ShoppingBag,
  ReceiptText,
  History,
  Package,
  BarChart3,
  Users,
  UserCheck,
  Percent,
  Settings,
  Printer,
  Receipt,
  CalendarClock,
  CalendarCheck,
  ChevronDown,
  LogOut,
  X,
  Store,
} from 'lucide-react'
import { useAuthStore } from '../store/authStore'
import { useBusinessName } from '../hooks/useBusinessName'
import { useBookingFeature } from '../hooks/useBookingFeature'
import Badge from './ui/Badge'

interface NavSubItem {
  label: string
  icon: React.ComponentType<{ size?: number; className?: string }>
  path: string
  ownerOnly?: boolean
  requiresBookingFeature?: boolean
}

interface NavItem {
  label: string
  icon: React.ComponentType<{ size?: number; className?: string }>
  path: string
  ownerOnly?: boolean
  requiresBookingFeature?: boolean
  children?: NavSubItem[]
}

const NAV_ITEMS: NavItem[] = [
  {
    label: 'Transaksi',
    icon: ReceiptText,
    path: '/pos',
  },
  {
    label: 'Jadwal Treatment',
    icon: CalendarCheck,
    path: '/pos/bookings',
    requiresBookingFeature: true,
  },
  {
    label: 'Riwayat Transaksi',
    icon: History,
    path: '/pos/transactions',
  },
  {
    label: 'Barang dan Jasa',
    icon: Package,
    path: '/pos/products',
  },
  {
    label: 'Laporan',
    icon: BarChart3,
    path: '/pos/reports',
  },
  {
    label: 'Pelanggan',
    icon: Users,
    path: '/pos/customers',
  },
  {
    label: 'Staff',
    icon: UserCheck,
    path: '/pos/staff',
    ownerOnly: true,
  },
  {
    label: 'Komisi',
    icon: Percent,
    path: '/pos/commissions',
    ownerOnly: true,
  },
  {
    label: 'Pengaturan',
    icon: Settings,
    path: '/pos/settings',
    children: [
      {
        label: 'Profil Bisnis',
        icon: Store,
        path: '/pos/settings/profile',
      },
      {
        label: 'Struk Printer & Kasir',
        icon: Printer,
        path: '/pos/settings/receipt',
      },
      {
        label: 'Pajak (PB1 / PPN)',
        icon: Receipt,
        path: '/pos/settings/tax',
      },
      {
        label: 'Booking Online',
        icon: CalendarClock,
        path: '/pos/settings/booking',
        ownerOnly: true,
        requiresBookingFeature: true,
      },
    ],
  },
]

interface NavigationDrawerProps {
  isOpen: boolean
  onClose: () => void
}

export default function NavigationDrawer({ isOpen, onClose }: NavigationDrawerProps) {
  const navigate = useNavigate()
  const location = useLocation()
  const { user, logout } = useAuthStore()
  const businessName = useBusinessName()
  const { bookingFeatureEnabled } = useBookingFeature()

  const isOnSettingsRoute =
    location.pathname === '/pos/settings' || location.pathname.startsWith('/pos/settings/')
  const [settingsOpenOverride, setSettingsOpenOverride] = useState<boolean | null>(null)
  const isSettingsExpanded = settingsOpenOverride ?? isOnSettingsRoute

  const isOwnerOrSuperadmin = user?.role === 'owner' || user?.role === 'superadmin'

  const handleLogout = () => {
    onClose()
    logout()
    navigate('/login', { replace: true })
  }

  // Konten navigasi dipakai bersama oleh sidebar desktop (fixed) dan drawer mobile
  const renderNavContent = (isDesktop: boolean) => (
    <>
        {/* Drawer Header */}
        <div className="h-14 shrink-0 px-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 bg-indigo-600 rounded-lg flex items-center justify-center">
              <ShoppingBag size={16} className="text-white" />
            </div>
            <span className="font-bold text-slate-900 text-sm">Union POS</span>
          </div>
          {!isDesktop && (
            <button
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition-colors"
              aria-label="Tutup menu"
            >
              <X size={18} />
            </button>
          )}
        </div>

        {/* User Profile summary */}
        <div className="p-4 border-b border-slate-100 bg-slate-50/50">
          <p className="text-xs text-slate-400 font-medium">Masuk sebagai</p>
          <p className="text-sm font-semibold text-slate-900 truncate mt-0.5">
            {user?.full_name}
          </p>
          {businessName && (
            <p className="text-xs font-medium text-slate-600 truncate mt-1 flex items-center gap-1.5">
              <Store size={13} className="text-slate-400 shrink-0" />
              <span>{businessName}</span>
            </p>
          )}
          <div className="mt-1.5">
            <Badge variant={user?.role ?? 'staff'} />
          </div>
        </div>

        {/* Navigation Links */}
        <div className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {NAV_ITEMS.filter((item) => {
            if (item.ownerOnly && !isOwnerOrSuperadmin) return false
            if (item.requiresBookingFeature && !bookingFeatureEnabled) return false
            return true
          }).map((item) => {
            const Icon = item.icon

            if (item.children && item.children.length > 0) {
              const visibleChildren = item.children.filter((sub) => {
                if (sub.ownerOnly && !isOwnerOrSuperadmin) return false
                if (sub.requiresBookingFeature && !bookingFeatureEnabled) return false
                return true
              })

              const isParentActive =
                location.pathname === item.path ||
                visibleChildren.some((sub) => location.pathname === sub.path)

              return (
                <div key={item.path} className="space-y-1">
                  <button
                    type="button"
                    aria-expanded={isSettingsExpanded}
                    onClick={() => setSettingsOpenOverride(!isSettingsExpanded)}
                    className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                      isParentActive
                        ? 'bg-indigo-50/70 text-indigo-700 font-semibold'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon
                        size={18}
                        className={isParentActive ? 'text-indigo-600' : 'text-slate-500'}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    <ChevronDown
                      size={16}
                      className={`shrink-0 transition-transform duration-200 ${
                        isSettingsExpanded ? 'rotate-180 text-indigo-600' : 'text-slate-400'
                      }`}
                    />
                  </button>

                  {isSettingsExpanded && (
                    <div className="ml-4 pl-3 border-l-2 border-slate-100 space-y-0.5 py-0.5">
                      {visibleChildren.map((sub) => {
                        const SubIcon = sub.icon
                        const isSubActive = location.pathname === sub.path
                        return (
                          <button
                            key={sub.path}
                            type="button"
                            onClick={() => {
                              onClose()
                              navigate(sub.path)
                            }}
                            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                              isSubActive
                                ? 'bg-indigo-50 text-indigo-700 font-semibold'
                                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                            }`}
                          >
                            <SubIcon
                              size={15}
                              className={isSubActive ? 'text-indigo-600' : 'text-slate-400'}
                            />
                            <span className="truncate">{sub.label}</span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            }

            const isActive =
              location.pathname === item.path ||
              (item.path === '/pos/reports' && location.pathname.startsWith('/pos/reports/'))

            return (
              <button
                key={item.path}
                type="button"
                onClick={() => {
                  onClose()
                  navigate(item.path)
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-indigo-50 text-indigo-700 font-semibold'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Icon
                  size={18}
                  className={isActive ? 'text-indigo-600' : 'text-slate-500'}
                />
                <span>{item.label}</span>
              </button>
            )
          })}
        </div>

        {/* Bottom Section: Log Out */}
        <div className="p-3 border-t border-slate-200">
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
          >
            <LogOut size={18} />
            <span>Keluar</span>
          </button>
        </div>
    </>
  )

  return (
    <>
      {/* Sidebar Desktop (selalu tampil, fixed) — layar ≥ lg */}
      <aside
        data-pos-sidebar
        aria-label="Navigasi utama"
        className="hidden lg:flex fixed inset-y-0 left-0 z-40 w-64 bg-white border-r border-slate-200 flex-col"
      >
        {renderNavContent(true)}
      </aside>

      {/* Drawer Mobile/Tablet (hamburger) — layar < lg */}
      {isOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="fixed inset-0 bg-black/40 backdrop-blur-sm transition-opacity"
            onClick={onClose}
          />
          <div className="fixed inset-y-0 left-0 w-72 max-w-[80vw] bg-white shadow-xl flex flex-col z-10 animate-in slide-in-from-left duration-200">
            {renderNavContent(false)}
          </div>
        </div>
      )}
    </>
  )
}
