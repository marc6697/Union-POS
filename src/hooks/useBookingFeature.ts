import { useState, useEffect, useCallback } from 'react'
import { useAuthStore } from '../store/authStore'
import { fetchBusinessById } from '../lib/services/businessService'

const featureCache = new Map<string, boolean>()

export function setCachedBookingFeature(businessId: string, enabled: boolean): void {
  featureCache.set(businessId, enabled)
}

/**
 * Membaca status terbaru businesses.booking_feature_enabled untuk tenant yang sedang login.
 * Menggunakan cache sesi agar transisi halaman instan, sekaligus melakukan revalidasi ke database
 * saat komponen dimuat agar perubahan izin dari Superadmin langsung tercermin tanpa perlu login ulang.
 */
export function useBookingFeature(): {
  bookingFeatureEnabled: boolean
  isLoadingBookingFeature: boolean
  refreshBookingFeature: () => Promise<boolean>
} {
  const businessId = useAuthStore((s) => s.user?.business_id)

  const [state, setState] = useState<{
    resolvedForId: string | null
    enabled: boolean
  }>(() => ({
    resolvedForId: businessId && featureCache.has(businessId) ? businessId : null,
    enabled: businessId ? (featureCache.get(businessId) ?? false) : false,
  }))

  const refreshBookingFeature = useCallback(async (): Promise<boolean> => {
    if (!businessId) return false
    const biz = await fetchBusinessById(businessId)
    const nextEnabled = Boolean(biz?.booking_feature_enabled && biz.status === 'active' && !biz.deleted_at)
    featureCache.set(businessId, nextEnabled)
    setState({
      resolvedForId: businessId,
      enabled: nextEnabled,
    })
    return nextEnabled
  }, [businessId])

  useEffect(() => {
    if (!businessId) return
    let isMounted = true

    fetchBusinessById(businessId)
      .then((biz) => {
        if (!isMounted) return
        const nextEnabled = Boolean(
          biz?.booking_feature_enabled && biz.status === 'active' && !biz.deleted_at,
        )
        featureCache.set(businessId, nextEnabled)
        setState({
          resolvedForId: businessId,
          enabled: nextEnabled,
        })
      })
      .catch((err) => {
        console.error('Gagal memeriksa status fitur booking:', err)
        if (!isMounted) return
        setState((prev) => ({
          resolvedForId: businessId,
          enabled: prev.resolvedForId === businessId ? prev.enabled : false,
        }))
      })

    return () => {
      isMounted = false
    }
  }, [businessId])

  if (!businessId) {
    return {
      bookingFeatureEnabled: false,
      isLoadingBookingFeature: false,
      refreshBookingFeature,
    }
  }

  const hasCachedOrResolved = state.resolvedForId === businessId || featureCache.has(businessId)
  const enabled =
    state.resolvedForId === businessId
      ? state.enabled
      : (featureCache.get(businessId) ?? false)

  return {
    bookingFeatureEnabled: enabled,
    isLoadingBookingFeature: !hasCachedOrResolved,
    refreshBookingFeature,
  }
}
