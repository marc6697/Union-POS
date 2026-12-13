// ─── User & Auth Types ───────────────────────────────────────────────────────

export type UserRole = 'superadmin' | 'owner' | 'staff'

export interface UserProfile {
  id: string
  email?: string | null
  full_name: string
  role: UserRole
  business_id?: string // null for superadmin
  business_name?: string
  business_code?: string
  avatar_url?: string | null
  phone?: string | null
  position?: string | null
  can_login?: boolean
  is_active?: boolean
  created_at?: string
  updated_at?: string
  deleted_at?: string | null
}

export interface StaffFormData {
  full_name: string
  phone: string
  position: string
  can_login: boolean
  email: string
  password: string
  is_active: boolean
}

// ─── Business Types (for Superadmin) ─────────────────────────────────────────

export type BusinessStatus = 'active' | 'inactive'

export const BUSINESS_TYPES = [
  'Toko Ritel & Minimarket',
  'Kafe, Restoran, & Coffee Shop',
  'Usaha Laundry',
  'Salon & Barbershop',
  'Kedai Makanan & Minuman (F&B)',

] as const

export type BusinessType = (typeof BUSINESS_TYPES)[number] | (string & {})

export interface Business {
  id: string
  business_name: string
  business_code?: string
  business_type: string
  owner_name: string
  owner_phone: string
  owner_email: string
  status: BusinessStatus
  booking_feature_enabled?: boolean
  created_at: string
  updated_at: string
  /** Set when soft-deleted; null/undefined while active. */
  deleted_at?: string | null
}

export type BusinessFormData = Omit<
  Business,
  'id' | 'created_at' | 'updated_at' | 'deleted_at' | 'business_code'
> & {
  /** Owner login password. Required on create; empty on edit = unchanged. Never stored in Business. */
  password: string
}

// ─── POS / Transaction Types ──────────────────────────────────────────────────

export type ItemType = 'product' | 'service'
export type CommissionType = 'percent' | 'amount'
export type CommissionBase = 'gross' | 'net'
export type StaffRole = 'primary' | 'assistant'

export interface ProductItem {
  id: string
  business_id: string
  category_id?: string | null
  name: string
  type: ItemType
  sku?: string | null
  barcode?: string | null
  brand?: string | null
  unit?: string | null
  cost_price: number
  selling_price: number
  track_stock: boolean
  stock: number
  has_commission: boolean
  commission_type?: CommissionType | null
  commission_value?: number | null
  commission_split_2_primary?: number | null
  commission_split_2_assistant?: number | null
  commission_split_3_primary?: number | null
  commission_split_3_assistant_1?: number | null
  commission_split_3_assistant_2?: number | null
  is_public?: boolean
  is_active: boolean
  deleted_at?: string | null
  created_at: string
  updated_at: string
}

export type ProductFormData = {
  name: string
  type: ItemType
  sku: string
  barcode: string
  brand: string
  unit: string
  cost_price: number
  selling_price: number
  track_stock: boolean
  stock: number
  has_commission: boolean
  is_public?: boolean
  is_active: boolean
}

export interface ProductCommissionConfigPayload {
  commission_type: CommissionType
  commission_value: number
  commission_split_2_primary: number
  commission_split_2_assistant: number
  commission_split_3_primary: number
  commission_split_3_assistant_1: number
  commission_split_3_assistant_2: number
}

export interface Product {
  id: string
  name: string
  price: number
  category: string
  stock: number
  image_url?: string
}

export type DiscountType = 'percent' | 'amount'
export type PaymentMethod = 'cash' | 'qris' | 'card'
export type TransactionStatus = 'completed' | 'voided'

export interface CartItem {
  cartId: string
  product: ProductItem
  quantity: number
  discount_type?: DiscountType | null
  discount_value?: number
  staff_ids?: string[]
}

export interface TransactionItemStaff {
  id: string
  transaction_item_id: string
  business_id: string
  staff_id?: string | null
  staff_name_snapshot: string
  staff_role?: StaffRole | null
  share_percent?: number | null
  commission_type?: string | null
  commission_rate?: number | null
  commission_amount?: number | null
  created_at: string
}

export interface TransactionItem {
  id: string
  transaction_id: string
  business_id: string
  product_id?: string | null
  product_name: string
  product_type: ItemType
  unit?: string | null
  unit_price: number
  cost_price: number
  quantity: number
  discount_type?: DiscountType | null
  discount_value?: number
  discount_amount: number
  order_discount_share: number
  line_total: number
  has_commission: boolean
  created_at: string
  staff?: TransactionItemStaff[]
}

export interface Transaction {
  id: string
  business_id: string
  booking_id?: string | null
  invoice_no: string
  customer_id?: string | null
  customer_name_snapshot?: string | null
  customer_phone_snapshot?: string | null
  transaction_date: string
  subtotal: number
  item_discount_total: number
  discount_type?: DiscountType | null
  discount_value?: number
  discount_amount: number
  tax_rate_snapshot: number
  tax_amount: number
  total: number
  payment_method: PaymentMethod
  amount_paid: number
  change_amount: number
  status: TransactionStatus
  voided_at?: string | null
  voided_by?: string | null
  void_reason?: string | null
  created_by: string
  created_at: string
  updated_at: string

  items?: TransactionItem[]
  creator?: {
    id: string
    full_name: string
    role: string
  } | null
  customer?: Customer | null
}

export type DayOfWeekKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'

export interface DayOperatingHours {
  is_open: boolean
  open_time: string
  close_time: string
}

export type BookingOperatingHours = Record<DayOfWeekKey, DayOperatingHours>

export interface BusinessSettings {
  business_id: string
  tax_enabled: boolean
  tax_rate: number
  receipt_footer?: string | null
  commission_base: CommissionBase
  public_booking_enabled: boolean
  public_booking_slug: string | null
  booking_accepting: boolean
  booking_closed_message: string | null
  booking_whatsapp_number: string | null
  booking_message_template: string | null
  booking_slot_quota: number
  booking_max_days_ahead: number
  booking_operating_hours: BookingOperatingHours
  created_at: string
  updated_at: string
}

export interface CommissionEntry {
  id: string
  transaction_id: string
  invoice_no: string
  transaction_date: string
  transaction_item_id: string
  product_name: string
  product_type: ItemType
  quantity: number
  unit_price: number
  line_total: number
  staff_id: string | null
  staff_name_snapshot: string
  staff_role: StaffRole
  share_percent: number
  commission_type: CommissionType | null
  commission_rate: number | null
  commission_amount: number
}

export interface StaffCommissionSummary {
  staff_key: string
  staff_id: string | null
  staff_name: string
  primary_count: number
  assistant_count: number
  total_jobs: number
  total_commission: number
  entries: CommissionEntry[]
}

export interface CreateTransactionItemPayload {
  product_id: string
  quantity: number
  discount_type?: DiscountType | null
  discount_value?: number
  staff_ids?: string[]
}

export interface CreateTransactionPayload {
  booking_id?: string | null
  customer_id?: string | null
  payment_method: PaymentMethod
  amount_paid?: number
  discount_type?: DiscountType | null
  discount_value?: number
  items: CreateTransactionItemPayload[]
}

// ─── Customer Types ──────────────────────────────────────────────────────────

export interface Customer {
  id: string
  business_id: string
  created_by?: string | null
  creator?: {
    id: string
    full_name: string
    role: string
  } | null
  name: string
  phone_number: string
  email?: string | null
  address?: string | null
  notes?: string | null
  is_active: boolean
  deleted_at?: string | null
  created_at: string
  updated_at: string
}

export type CustomerFormData = {
  name: string
  phone_number: string
  email: string
  address: string
  notes: string
  is_active: boolean
}

// ─── Public Menu & Booking Schedule Types ─────────────────────────────────────

export type BookingStatus = 'confirmed' | 'completed' | 'cancelled' | 'no_show'

export interface BookingItem {
  id: string
  booking_id?: string
  business_id?: string
  product_id: string | null
  product_name_snapshot: string
  unit_price_snapshot: number
  quantity: number
  created_at?: string
}

export interface BookingLinkedTransaction {
  id: string
  invoice_no: string
  status: TransactionStatus
}

export interface Booking {
  id: string
  business_id: string
  customer_id: string
  customer_name_snapshot: string
  customer_phone_snapshot: string
  booking_date: string
  slot_time: string
  notes?: string | null
  status: BookingStatus
  status_changed_at?: string | null
  status_changed_by?: string | null
  created_by?: string | null
  created_at: string
  updated_at: string
  items: BookingItem[]
  transaction?: BookingLinkedTransaction | null
}

export interface BookingClosedDate {
  id: string
  business_id: string
  closed_date: string
  note?: string | null
  created_by?: string | null
  created_at: string
}

export interface BookedSlotCount {
  slot_time: string
  booked_count: number
}

export interface BookingSlotsSnapshot {
  booking_date: string
  server_today: string
  server_now: string
  quota: number
  is_day_open: boolean
  open_time: string
  close_time: string
  is_closed_date: boolean
  closed_note?: string | null
  booked_slots: BookedSlotCount[]
}

export interface SaveBookingItemInput {
  product_id: string
  quantity: number
}

export interface SaveBookingPayload {
  booking_id?: string | null
  booking_date: string
  slot_time: string
  customer_id?: string | null
  customer_name?: string
  customer_phone: string
  notes?: string | null
  items: SaveBookingItemInput[]
}

export interface PublicCatalogItem {
  id: string
  name: string
  type: ItemType
  unit?: string | null
  selling_price: number
}

export interface PublicBookingPageData {
  business_name: string
  booking_accepting: boolean
  booking_closed_message: string | null
  booking_whatsapp_number: string
  booking_message_template: string | null
  booking_slot_quota: number
  booking_max_days_ahead: number
  booking_operating_hours: BookingOperatingHours
  tax_enabled: boolean
  closed_dates: string[]
  items: PublicCatalogItem[]
  server_today: string
  server_now: string
}

export interface PublicBookedSlotsResponse {
  booking_date: string
  booking_accepting: boolean
  quota: number
  is_day_open: boolean
  open_time: string
  close_time: string
  is_closed_date: boolean
  server_today: string
  server_now: string
  slots: BookedSlotCount[]
}

