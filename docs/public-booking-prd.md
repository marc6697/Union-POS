# PRD: Katalog Menu Publik, Booking via WhatsApp, & Jadwal Treatment POS

> **Panduan Eksekusi (untuk AI Agent / Engineer)**
> 1. Wajib mengikuti seluruh aturan di `/claude.md` (minimal change, tanpa *refactor* di luar cakupan, gunakan komponen/utilitas yang sudah ada, jaga isolasi multi-tenant & RLS, verifikasi *lint* + *typecheck* + *test* sebelum klaim selesai).
> 2. Jangan menginstal *dependency* baru tanpa persetujuan.
> 3. Kerjakan **satu phase per waktu secara berurutan** sesuai **Bagian 7 (Tahapan Pengembangan)**. Di akhir setiap phase wajib jalankan `npm run lint`, `npm run build`, dan `npm test`, lalu laporkan hasilnya sesuai format `/claude.md`.
> 4. Seluruh item pada **Bagian 10 (Out of Scope)** tidak boleh dibangun pada tahap ini.
> 5. Perubahan RPC yang sudah ada (`create_transaction`, `void_transaction`) **wajib diturunkan dari definisi terbarunya** (`create_transaction` → `20261213_add_commissions.sql`; `void_transaction` → `20261019_create_transactions.sql`) agar logika komisi tidak hilang.

**Revisi:** v2 (2026-12-13) — menindaklanjuti hasil review teknis (atomisitas pembayaran, race condition kuota, normalisasi nomor HP, zona waktu WIB, status `no_show`, penutupan booking sementara & libur khusus, acceptance criteria).

---

## 1. Latar Belakang & Tujuan

### Masalah Utama (*Pain Point*)
1. Calon pelanggan sulit melihat daftar menu/harga & slot kosong sebelum datang, sehingga admin menjawab pertanyaan berulang di WhatsApp.
2. Tanpa DP, jika publik bisa langsung mengunci slot, pelanggan iseng/*no-show* menghabiskan kuota yang seharusnya untuk pelanggan sungguhan.
3. Di SaaS multi-tenant, menu tenant lain tidak boleh terbuka hanya karena URL ditebak (*URL Enumeration*).
4. Jadwal belum terhubung ke kasir, sehingga pelanggan & treatment diinput ulang saat pembayaran.

### Tujuan Fitur
1. **Default tertutup, berlapis:** Superadmin mengizinkan modul per bisnis → Owner mengaktifkan halaman publik dengan URL berkode acak → item dipilih satu per satu (`is_public`).
2. **Halaman publik 100% *read-only*:** pelanggan melihat menu & slot tersedia, lalu diarahkan ke WhatsApp admin dengan pesan terformat (Nama, Tanggal & Jam, Treatment).
3. **Kunci jadwal hanya oleh admin/kasir** setelah deal di WA; kuota per jam otomatis tercermin di halaman publik.
4. **1-klik *Proses ke Kasir*** dengan penandaan booking selesai secara atomik (anti tagih dua kali).
5. **Pengaturan booking dinamis** di sub-menu Pengaturan (nomor WA, kuota/jam, jam operasional, batas hari booking, buka/tutup sementara, tanggal libur khusus).

---

## 2. Alur Besar Sistem

```mermaid
flowchart LR
  SA["1. Superadmin: izinkan modul Booking"] --> OW["2. Owner: Pengaturan > Booking (WA, kuota, jam, libur, link)"]
  OW --> PUB["3. Publik /b/:slug: lihat menu & slot -> chat WA admin"]
  PUB --> LOCK["4. POS > Jadwal Treatment: cek pelanggan by No. HP -> lock jadwal"]
  LOCK --> POS["5. Proses ke Kasir -> bayar -> booking Selesai (atomik)"]
  POS -. "Void nota" .-> LOCK
```

---

## 3. Status Booking

```mermaid
stateDiagram-v2
  [*] --> confirmed: Admin lock jadwal
  confirmed --> completed: Pembayaran sukses (create_transaction + booking_id)
  confirmed --> cancelled: Batalkan
  confirmed --> no_show: Tandai Tidak Datang
  completed --> confirmed: Nota di-void (void_transaction)
```

| Status | Label UI | Dihitung ke kuota? | Bisa diubah? |
| :--- | :--- | :---: | :--- |
| `confirmed` | Terjadwal | Ya | Ya (ubah, batal, tidak datang, proses ke kasir) |
| `completed` | Selesai | Ya | Tidak (kecuali kembali ke `confirmed` otomatis jika nota di-void) |
| `cancelled` | Dibatalkan | Tidak | Tidak |
| `no_show` | Tidak Datang | Tidak | Tidak |

---

## 4. Aturan Bisnis & Keamanan

| Topik | Aturan yang Dikunci |
| :--- | :--- |
| **Zona Waktu** | Seluruh logika tanggal/jam (hari ini, jam lewat, hari dalam minggu, batas hari booking) memakai **Asia/Jakarta (WIB)** — konsisten dengan `generate_invoice_no` & `getWIBDateParts`. Client **tidak** memakai jam device; RPC publik mengembalikan `server_today` & `server_now` (WIB). |
| **Izin Modul (Superadmin)** | `businesses.booking_feature_enabled` (default `false`), diubah hanya oleh Superadmin via RPC `set_business_booking_feature`. Jika `false`: menu Jadwal, sub-menu Pengaturan Booking, checkbox `is_public`, halaman publik, dan seluruh RPC booking **nonaktif**. Data booking **tidak dihapus**, hanya disembunyikan. |
| **Status Fitur di Client** | Flag dibaca ulang dari `businesses` saat halaman dimuat (hook `useBookingFeature`), **bukan** dari `authStore` yang di-*persist* saat login (agar tidak basi). Server tetap menjadi penjaga utama. |
| **Halaman Publik vs Terima Booking** | Dua saklar berbeda milik Owner:<br>• `public_booking_enabled` — **halaman publik aktif/nonaktif**. Jika nonaktif, `/b/:slug` tampil "tidak ditemukan".<br>• `booking_accepting` — **terima booking online (buka/tutup sementara)**. Jika ditutup, menu & harga tetap tampil, tetapi pemilihan jadwal & tombol WA diganti pesan *"Booking online sedang ditutup"* + catatan opsional `booking_closed_message`. |
| **Syarat Aktivasi** | `public_booking_enabled = true` wajib memiliki `booking_whatsapp_number` (dijaga `CHECK` di database). |
| **Anti URL Enumeration** | URL memakai `public_booking_slug` (format `<nama-bisnis>-<6 karakter acak>`), dibuat di database memakai `gen_random_bytes` melalui RPC owner `regenerate_public_booking_slug()`. Acak ulang membuat URL lama langsung gugur. Slug salah, bisnis nonaktif/terhapus, modul mati, atau halaman nonaktif → respons **identik** (tidak membocorkan keberadaan bisnis). |
| **Akses Data Publik (`anon`)** | `anon` tidak memiliki `SELECT` ke tabel apa pun. Pembacaan publik hanya lewat RPC `SECURITY DEFINER` yang **tidak pernah** mengembalikan `cost_price`, `stock`, kolom komisi, maupun nama/nomor HP pelanggan. Halaman publik tidak melakukan *write* apa pun. |
| **Visibilitas Item** | Tampil jika `is_public = true AND is_active = true AND deleted_at IS NULL`. **Jasa** dapat dipilih untuk booking; **Barang** hanya katalog (*view-only*). `is_public` boleh diubah **Owner maupun Staff**. |
| **Slot & Kuota** | Slot interval tetap **1 jam** dari jam buka s/d (jam tutup − 1 jam), contoh `09:00–17:00` → `09:00 … 16:00`. Jam buka/tutup wajib jam bulat. Tidak ada durasi layanan & tidak ada pilih stylist di publik.<br>Slot **Tersedia** jika jumlah booking `confirmed` + `completed` pada tanggal & jam tersebut `< booking_slot_quota`. Kuota adalah **batas keras** untuk Owner maupun Staff (tanpa *override*). |
| **Ketersediaan Tanggal (Publik)** | Tanggal bisa dipilih jika: `server_today ≤ tanggal ≤ server_today + booking_max_days_ahead`, hari tersebut buka di jam operasional mingguan, dan **bukan** tanggal libur khusus. Slot yang jamnya sudah lewat pada hari ini (WIB) nonaktif. |
| **Tanggal Libur Khusus** | Owner dapat menambah tanggal tutup (tanggal + keterangan opsional, mis. "Cuti Lebaran"). Di publik tanggal tersebut tertutup. Di POS, admin **masih dapat** mengunci jadwal di tanggal libur/di luar jam operasional dengan **peringatan** (kuota tetap berlaku) — untuk janji khusus. |
| **Pencocokan Pelanggan (per Tenant)** | Dilakukan **di POS saat Lock Jadwal**, bukan di halaman publik (mencegah publik mengecek apakah sebuah nomor terdaftar sebagai pelanggan salon).<br>• Admin mengetik No. HP → sistem mencari di `customers` **milik bisnis itu saja** dengan perbandingan nomor ternormalisasi (`0812…`, `62812…`, `+62 812-…` dianggap sama).<br>• **Ditemukan** → nama terisi otomatis & booking ditautkan ke pelanggan tersebut (tanpa input ganda).<br>• **Tidak ditemukan** → admin mengisi nama, pelanggan baru dibuat otomatis saat jadwal disimpan.<br>• `bookings.customer_id` selalu terisi; nama & HP juga disimpan sebagai *snapshot*. |
| **Normalisasi Nomor** | Fungsi `normalize_phone(text)`: buang non-digit, `0…` → `62…`, `+62…`/`62…` → `62…`. Dipakai untuk pencarian pelanggan & nomor WA admin (`wa.me/62…`). Data `customers` yang sudah ada **tidak diubah** (perbandingan dilakukan pada nilai ternormalisasi). |
| **Format Pesan WhatsApp** | Template diatur Owner dengan placeholder `{business_name}`, `{customer_name}`, `{booking_date}`, `{booking_time}`, `{treatments}`, `{total_estimate}`. Maks. 1000 karakter; jika kosong memakai template default. Dibuka sebagai `https://wa.me/<62…>?text=<encodeURIComponent>`. Tidak ada pengiriman WA otomatis dari sistem. |
| **Cek Ulang Sebelum Redirect** | Saat tombol *Booking via WhatsApp* ditekan, slot dicek ulang ke server. Jika sudah penuh/tutup, WA **tidak** dibuka dan pengguna diminta memilih slot lain. ("Real-time" = data diambil ulang saat tanggal diganti & saat tombol ditekan, bukan *push*.) |
| **Proses ke Kasir & Anti Tagih Dua Kali** | • Hanya untuk booking `confirmed`.<br>• Keranjang diisi pelanggan + treatment booking dengan **harga terkini** (harga snapshot booking hanya estimasi). Item yang terhapus/nonaktif/komisi `Belum Diatur` dilewati dengan peringatan. Jika keranjang sudah berisi item, minta konfirmasi ganti keranjang.<br>• `create_transaction` menerima `booking_id`; di **transaksi database yang sama** RPC mengunci baris booking, memvalidasi bisnis & status `confirmed`, menyimpan `transactions.booking_id`, lalu set booking `completed`. Unique index `transactions(booking_id) WHERE status = 'completed'` menjamin satu booking hanya punya satu nota aktif. |
| **Void Nota** | `void_transaction` pada nota yang memiliki `booking_id` mengembalikan booking ke `confirmed` (bisa diproses ulang, ditandai no-show, atau dibatalkan). Riwayat nota lama tetap tertaut via `transactions.booking_id`. |
| **Konkurensi Kuota** | Seluruh penulisan booking lewat RPC `save_booking` yang memanggil `pg_advisory_xact_lock` per (bisnis, tanggal, jam) sebelum menghitung kuota. Tidak ada policy `INSERT/UPDATE/DELETE` langsung pada `bookings`/`booking_items`. |
| **Perubahan Pengaturan Retroaktif** | Mengubah kuota/jam operasional/libur **tidak** mengubah booking yang sudah ada. Booking di luar jam operasional atau melebihi kuota baru tetap tampil di POS dengan penanda peringatan. |
| **Hak Akses** | • **Pengaturan Booking**: Owner saja (konsisten dengan RLS `business_settings`).<br>• **Jadwal Treatment** (lihat, lock, ubah, batal, tidak datang, proses ke kasir): Owner & Staff.<br>• **`is_public` di Barang & Jasa**: Owner & Staff. |

---

## 5. Spesifikasi Fitur & Antarmuka

### 5.1 Dashboard Superadmin (`src/pages/admin/AdminDashboard.tsx`)
* Toggle **"Izinkan Booking & Menu Publik"** per bisnis (memanggil RPC `set_business_booking_feature`) + badge `Booking` pada baris bisnis yang aktif.

### 5.2 Barang & Jasa (`src/pages/pos/ProductsPage.tsx`)
* Jika modul aktif: checkbox **"Tampilkan di Halaman Menu Publik"** (`is_public`) di modal tambah/edit + keterangan *"Jasa dapat dipilih untuk booking; Barang hanya tampil sebagai katalog harga."* + badge `Publik` di daftar.

### 5.3 Pengaturan > Booking Online (`SettingsPage.tsx` + `settings/BookingSettingsPage.tsx`, route `/pos/settings/booking`)
Kartu sub-menu **Booking Online** hanya tampil jika modul aktif; halaman hanya bisa disimpan oleh Owner (Staff tidak melihat kartu ini). Mengikuti pola `TaxSettingsPage` + `SettingsSubNav`.

| Bagian | Isi |
| :--- | :--- |
| **1. Halaman Publik** | Toggle `Aktifkan Halaman Publik`; URL lengkap + **Salin**, **Buka**, **Acak Ulang Link** (konfirmasi: link lama tidak berlaku). Slug dibuat otomatis saat pertama kali diaktifkan. |
| **2. Status Booking (Buka/Tutup Sementara)** | Toggle `Terima Booking Online` + input `Pesan saat ditutup` (opsional, mis. "Sedang renovasi s/d 20 Des"). |
| **3. WhatsApp Tujuan** | `Nomor WhatsApp Admin` (validasi angka, disimpan ternormalisasi `62…`); `Format Pesan` + chip placeholder + *Reset ke Default* + **Pratinjau**. |
| **4. Kuota & Jadwal** | `Kuota Booking per Jam` (1–100, default 1); `Booking Maksimal (hari ke depan)` (1–180, default 30); jam operasional **Senin–Minggu** (toggle Buka/Libur, jam buka & tutup per jam, validasi tutup > buka). |
| **5. Tanggal Libur Khusus** | Daftar tanggal tutup mendatang (tanggal + keterangan) dengan tombol **+ Tambah** & **Hapus**. Tanggal yang sudah lewat tidak ditampilkan. |

### 5.4 Jadwal Treatment (`src/pages/pos/BookingsPage.tsx`, route `/pos/bookings`)
* Menu **Jadwal Treatment** di `NavigationDrawer` untuk Owner & Staff jika modul aktif.
* **Header:** navigasi tanggal (`<`, input, `>`, `Hari Ini`, `Besok`); ringkasan `Terjadwal / Selesai / Dibatalkan / Tidak Datang`; filter status & cari nama/HP. Banner jika tanggal terpilih adalah libur khusus/hari tutup.
* **Modal Lock / Ubah Jadwal:**
  1. **No. HP pelanggan** → pencarian otomatis (debounce) ke pelanggan tenant:
     * Ditemukan → kartu "Pelanggan terdaftar: [Nama]" dan nama terkunci terisi.
     * Tidak ditemukan → field **Nama** muncul, label "Pelanggan baru akan disimpan".
  2. **Tanggal & Slot Jam** → grid slot dengan sisa kuota (`13:00 · 1/3`), slot penuh nonaktif; peringatan jika tanggal libur/di luar jam operasional.
  3. **Treatment** → multi-pilih Jasa aktif (qty ≥ 1) + **Catatan** opsional.
  4. Error server (mis. slot baru saja penuh) ditampilkan jelas & daftar slot di-refresh.
* **Kartu jadwal** (urut jam): jam, status, nama & HP (link chat WA), treatment, catatan, penanda peringatan (di luar jam / melebihi kuota).
  * `confirmed`: **Proses ke Kasir** (utama), **Ubah**, **Tidak Datang**, **Batalkan** (konfirmasi).
  * `completed`: nomor invoice → `TransactionDetailPage`.

### 5.5 Integrasi Kasir (`src/pages/pos/POSPage.tsx`)
* Masuk via `/pos?booking=<id>` (aman saat refresh). POS mengambil booking, memvalidasi `confirmed`, lalu mengisi `selectedCustomer` & `cart` (aturan Bagian 4).
* Banner di keranjang: *"Booking: [Nama] · [Tanggal] [Jam]"* + `× Lepas Booking` (transaksi menjadi transaksi biasa).
* Payload `createTransaction` menyertakan `booking_id`. Setelah sukses, parameter URL dibersihkan.

### 5.6 Halaman Publik (`src/pages/public/PublicBookingPage.tsx`, route `/b/:slug`)
* Route di luar `ProtectedRoute`, dimuat dengan `React.lazy`; `document.title` = nama bisnis; *mobile-first*.
* **Tidak ditemukan/nonaktif:** satu tampilan generik yang sama untuk semua kasus.
* **Header:** nama bisnis + status hari ini (Buka jam X–Y / Libur).
* **Menu:** tab **Treatment** (pilih/batal pilih, multi) & tab **Produk** (muncul jika ada). Harga diberi label estimasi; jika pajak aktif: *"belum termasuk pajak"*.
* **Jika `booking_accepting = false`:** bagian jadwal diganti pesan tutup + `booking_closed_message`.
* **Form booking:** tanggal (sesuai aturan ketersediaan; tanggal libur/tutup nonaktif), grid slot (Penuh / Lewat nonaktif), **Nama**, ringkasan (treatment, estimasi total, tanggal & jam), tombol **Booking via WhatsApp** (aktif bila lengkap; cek ulang slot sebelum membuka WA).

---

## 6. Desain Database & Backend

Migrasi baru: `supabase/migrations/20261214_add_public_booking.sql` (idempotent, non-destruktif).

### 6.1 Perubahan Tabel
```sql
-- businesses
booking_feature_enabled boolean not null default false

-- products
is_public boolean not null default false

-- business_settings
public_booking_enabled  boolean not null default false
public_booking_slug     text            -- unique partial index (lower(slug)) where not null
booking_accepting       boolean not null default true
booking_closed_message  text            -- maks 200 karakter
booking_whatsapp_number text            -- tersimpan ternormalisasi 62…
booking_message_template text           -- maks 1000 karakter
booking_slot_quota      int  not null default 1  check (booking_slot_quota between 1 and 100)
booking_max_days_ahead  int  not null default 30 check (booking_max_days_ahead between 1 and 180)
booking_operating_hours jsonb not null default <7 hari mon..sun {is_open, open_time, close_time}>
  check (public.is_valid_operating_hours(booking_operating_hours))
check (not public_booking_enabled or booking_whatsapp_number is not null)

-- transactions
booking_id uuid references bookings(id) on delete set null
create unique index transactions_booking_completed_unique
  on transactions(booking_id) where booking_id is not null and status = 'completed';
```

### 6.2 Tabel Baru
```sql
bookings (
  id uuid pk default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  customer_id uuid not null references customers(id),
  customer_name_snapshot  text not null,
  customer_phone_snapshot text not null,
  booking_date date not null,
  slot_time time not null check (extract(minute from slot_time) = 0 and extract(second from slot_time) = 0),
  notes text,
  status text not null default 'confirmed'
    check (status in ('confirmed','completed','cancelled','no_show')),
  status_changed_at timestamptz, status_changed_by uuid references profiles(id) on delete set null,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
)
-- index (business_id, booking_date, slot_time) where status in ('confirmed','completed')
-- index (business_id, booking_date, status)

booking_items (
  id uuid pk, booking_id uuid not null references bookings(id) on delete cascade,
  business_id uuid not null references businesses(id) on delete cascade,
  product_id uuid references products(id) on delete set null,
  product_name_snapshot text not null,
  unit_price_snapshot numeric(15,2) not null default 0 check (>= 0),
  quantity int not null default 1 check (quantity between 1 and 99)
)

booking_closed_dates (
  id uuid pk, business_id uuid not null references businesses(id) on delete cascade,
  closed_date date not null, note text,
  unique (business_id, closed_date)
)
```

### 6.3 RLS
* `bookings`, `booking_items`: **SELECT** untuk `authenticated` dengan `business_id = current_business_id()` dan modul aktif (`public.booking_feature_active(business_id)`). Tanpa policy write.
* `booking_closed_dates`: SELECT tenant; INSERT/DELETE hanya Owner tenant (atau via RPC).
* `business_settings`: kolom booking ikut policy yang ada (update Owner). Kolom `public_booking_slug` hanya diubah via RPC.
* `anon`: tidak ada policy di tabel mana pun.

### 6.4 Fungsi & RPC
| Fungsi | Akses | Tugas |
| :--- | :--- | :--- |
| `normalize_phone(text)` | internal (immutable) | Normalisasi ke `62…`. |
| `is_valid_operating_hours(jsonb)` | internal | Validasi 7 hari, jam bulat `HH:00`, tutup > buka. |
| `booking_feature_active(uuid)` | internal | Cek bisnis aktif, belum dihapus, modul aktif. |
| `set_business_booking_feature(p_business_id, p_enabled)` | superadmin | Ubah izin modul. |
| `regenerate_public_booking_slug()` | owner | Buat/acak ulang slug (upsert `business_settings`). |
| `find_customer_by_phone(p_phone)` | owner/staff | Cari pelanggan tenant sendiri via `normalize_phone(phone_number) = normalize_phone(p_phone)`, `deleted_at is null`. |
| `get_booking_slots(p_date)` | owner/staff | Slot hari itu + `booked_count`, kuota, flag libur/di luar jam (untuk modal lock). |
| `save_booking(payload)` | owner/staff | Buat/ubah booking `confirmed`: advisory lock → validasi kuota (kecualikan booking itu sendiri saat ubah) → validasi item = Jasa aktif milik bisnis → cari/buat pelanggan by normalized phone → simpan booking + items. |
| `set_booking_status(p_booking_id, p_status)` | owner/staff | `confirmed` → `cancelled` / `no_show` saja. |
| `create_transaction(payload)` *(diubah)* | owner/staff | Terima `booking_id` opsional; kunci & validasi booking, isi `transactions.booking_id`, set booking `completed` dalam transaksi yang sama. |
| `void_transaction(...)` *(diubah)* | owner/staff | Jika nota punya `booking_id` dan booking `completed`, kembalikan ke `confirmed`. |
| `get_public_booking_page(p_slug)` | anon | Info bisnis publik, settings booking publik, item publik (`id, name, type, unit, selling_price`), tanggal libur dalam jendela booking, `tax_enabled`, `server_today`, `server_now`. `null` jika tidak memenuhi syarat. |
| `get_public_booked_slots(p_slug, p_date)` | anon | `{slot_time, booked_count}` untuk status `confirmed`/`completed`; ditolak jika tanggal di luar jendela booking. |

### 6.5 Utilitas Frontend (`src/lib/booking.ts` + test)
`generateSlots`, `getSlotAvailability`, `getAvailableDateRange`, `normalizePhone`, `buildWhatsAppMessage`, `buildWhatsAppUrl`, `getWIBNow` (memakai `datePresets.ts`).

---

## 7. Tahapan Pengembangan (*Development Phases*)

Setiap phase dirancang agar aplikasi selalu dalam kondisi *buildable* dan dapat diuji secara bertahap tanpa merusak fitur POS yang sudah berjalan.

### Phase 1 — Database Schema, RLS, RPCs & SQL Tests *(STOP untuk review & jalankan migrasi)*
* **Cakupan Pekerjaan:**
  * Buat migrasi idempoten `supabase/migrations/20261214_add_public_booking.sql`: kolom baru (`businesses`, `products`, `business_settings`, `transactions`), tabel baru (`bookings`, `booking_items`, `booking_closed_dates`), constraint, index, trigger `set_updated_at`, dan RLS (`anon` tanpa akses tabel langsung; `bookings` & `booking_items` tanpa direct write dari client).
  * Implementasikan seluruh fungsi helper & RPC pada Bagian 6.4 (`normalize_phone`, `is_valid_operating_hours`, `booking_feature_active`, `set_business_booking_feature`, `regenerate_public_booking_slug`, `find_customer_by_phone`, `get_booking_slots`, `save_booking` dengan `pg_advisory_xact_lock`, `set_booking_status`, update `create_transaction` & `void_transaction`, serta RPC publik `get_public_booking_page` & `get_public_booked_slots`).
  * Buat skrip pengujian `supabase/tests/bookings.sql`.
* **Acceptance Criteria Terkait:** AC-01 s/d AC-08, AC-16 s/d AC-19, AC-22 s/d AC-24 (di level database).
* **Gate Selesai:** Migrasi aman dijalankan ulang (idempoten) dan seluruh pengujian di `supabase/tests/bookings.sql` lulus. **Berhenti untuk review user & eksekusi migrasi di Supabase.**

### Phase 2 — Types, Pure Helpers (Unit Tested), Services & Feature Hook
* **Cakupan Pekerjaan:**
  * Perbarui `src/types/index.ts` untuk seluruh tipe data booking, pengaturan booking, perluasan `Business`, `ProductItem`/`ProductFormData` (`is_public`), dan `CreateTransactionPayload` (`booking_id?`).
  * Buat `src/lib/booking.ts` beserta unit test `src/lib/booking.test.mjs` (normalisasi nomor HP, generator slot 1 jam, hitung status slot & tanggal WIB, builder pesan & URL WhatsApp).
  * Buat hook `src/hooks/useBookingFeature.ts` untuk membaca status `booking_feature_enabled` terbaru dari tabel `businesses`.
  * Perbarui `businessService.ts`, `productService.ts`, `settingsService.ts`, `transactionService.ts`, dan buat `src/lib/services/bookingService.ts`.
* **Acceptance Criteria Terkait:** AC-12, AC-13, AC-15 (level logika & unit test).
* **Gate Selesai:** `npm test`, `npm run lint`, dan `npm run build` lulus bersih tanpa regresi.

### Phase 3 — Kontrol Superadmin, Visibilitas Katalog Produk, & Pengaturan Booking Owner
* **Cakupan Pekerjaan:**
  * `src/pages/admin/AdminDashboard.tsx`: toggle **"Izinkan Booking & Menu Publik"** per bisnis + badge indikator `Booking`.
  * `src/pages/pos/ProductsPage.tsx`: checkbox **"Tampilkan di Halaman Menu Publik"** (`is_public`) + badge `Publik` (hanya muncul bila modul aktif).
  * `src/pages/pos/SettingsPage.tsx`, `src/pages/pos/settings/SettingsSubNav.tsx`, `src/pages/pos/settings/BookingSettingsPage.tsx`, dan route `/pos/settings/booking` (khusus `owner`) di `src/App.tsx`: kelima bagian pengaturan (Halaman Publik & Acak Ulang Link, Buka/Tutup Terima Booking Online + pesan tutup, WhatsApp Tujuan + template & pratinjau, Kuota/Jam + Batas Hari + Jam Operasional Senin–Minggu, serta Tanggal Libur Khusus).
* **Acceptance Criteria Terkait:** AC-01, AC-05, AC-07, AC-08, AC-09.
* **Gate Selesai:** Owner dapat mengatur & menyimpan konfigurasi booking serta mengacak link; Staff tidak dapat mengakses pengaturan booking; `lint` + `build` + `test` lulus.

### Phase 4 — Halaman Web Publik Katalog & Booking WhatsApp (`/b/:slug`) *(STOP untuk review UI publik)*
* **Cakupan Pekerjaan:**
  * Buat `src/pages/public/PublicBookingPage.tsx` dan daftarkan di `src/App.tsx` di luar `ProtectedRoute` menggunakan `React.lazy`.
  * Implementasikan tampilan *mobile-first*: state tidak ditemukan/nonaktif yang seragam, header nama salon & status buka hari ini, tab **Treatment** (multi-pilih) & **Produk** (*view-only*), state `Terima Booking Online = mati`, pemilih tanggal & grid slot WIB, input Nama, ringkasan estimasi harga (+ catatan pajak bila aktif), dan cek ulang slot ke server tepat sebelum membuka `wa.me`.
* **Acceptance Criteria Terkait:** AC-02, AC-04, AC-10 s/d AC-15.
* **Gate Selesai:** Halaman publik termuat di chunk terpisah, seluruh validasi tanggal/slot/pesan WA akurat, `lint` + `build` + `test` lulus. **Berhenti untuk review tampilan publik bersama user.**

### Phase 5 — Halaman POS Jadwal Treatment (`/pos/bookings`)
* **Cakupan Pekerjaan:**
  * Tambahkan menu **`Jadwal Treatment`** di `src/components/NavigationDrawer.tsx` (muncul untuk `owner` & `staff` jika modul aktif) dan route `/pos/bookings` di `src/App.tsx`.
  * Buat `src/pages/pos/BookingsPage.tsx` (+ komponen modal pendukung): navigasi tanggal harian, metrik ringkasan status, filter & pencarian, modal **Lock / Ubah Jadwal** (pencarian pelanggan tenant via `find_customer_by_phone` termasuk pilihan manual bila cocok >1 pelanggan atau buat baru bila belum ada, grid slot dengan sisa kuota & peringatan hari libur/luar jam buka, multi-pilih Jasa + qty + catatan), aksi **Ubah**, **Tidak Datang**, **Batalkan**, serta link nomor invoice pada jadwal `Selesai`.
* **Acceptance Criteria Terkait:** AC-16 s/d AC-20.
* **Gate Selesai:** Lock, ubah, batal, dan no-show berfungsi penuh serta langsung memperbarui ketersediaan slot di halaman publik; `lint` + `build` + `test` lulus.

### Phase 6 — Integrasi Keranjang Kasir (`Proses ke Kasir`) & Verifikasi Akhir End-to-End
* **Cakupan Pekerjaan:**
  * Hubungkan tombol **`Proses ke Kasir`** di `BookingsPage.tsx` ke `/pos?booking=<id>`.
  * Perbarui `src/pages/pos/POSPage.tsx`: ambil data booking `confirmed` dari parameter URL (aman saat refresh, konfirmasi ganti isi keranjang jika keranjang sedang terisi), isi otomatis `selectedCustomer` & `cart` dengan harga terkini (lewati item nonaktif/komisi `Belum Diatur` dengan toast peringatan), tampilkan banner booking aktif + tombol `× Lepas Booking`, kirim `booking_id` pada `createTransaction`, dan bersihkan parameter URL setelah pembayaran selesai.
  * Pastikan alur **Void Transaksi** mengembalikan status booking menjadi `Terjadwal` (`confirmed`) sehingga dapat diproses ulang.
* **Acceptance Criteria Terkait:** AC-21 s/d AC-24 & regresi menyeluruh AC-01 s/d AC-24.
* **Gate Selesai:** Seluruh unit test, lint, typecheck/build, dan uji alur end-to-end (`Publik -> WA -> Lock Jadwal -> Proses ke Kasir -> Bayar -> Void`) lulus tanpa error.

---

## 8. Acceptance Criteria

**Keamanan & Isolasi**
- [ ] AC-01: Modul nonaktif → `/b/<slug>` "tidak ditemukan", menu Jadwal & sub-menu Booking tidak tampil, seluruh RPC booking menolak.
- [ ] AC-02: Slug salah / bisnis nonaktif / dihapus / halaman publik nonaktif → respons identik.
- [ ] AC-03: `anon` gagal `select` langsung ke `businesses`, `business_settings`, `products`, `customers`, `bookings`, `booking_items`, `booking_closed_dates`.
- [ ] AC-04: Respons RPC publik tidak mengandung `cost_price`, `stock`, kolom komisi, nama/HP pelanggan.
- [ ] AC-05: Setelah acak ulang link, URL lama langsung "tidak ditemukan".
- [ ] AC-06: Tenant A tidak dapat membaca/mengubah booking, pelanggan, atau tanggal libur tenant B (termasuk via `find_customer_by_phone`).
- [ ] AC-07: Staff tidak dapat menyimpan Pengaturan Booking; Superadmin satu-satunya yang dapat mengubah izin modul.

**Pengaturan Booking**
- [ ] AC-08: Halaman publik tidak dapat diaktifkan tanpa nomor WA (ditolak UI & database).
- [ ] AC-09: Perubahan kuota, jam operasional, batas hari, buka/tutup, dan tanggal libur langsung berlaku di halaman publik setelah refresh.
- [ ] AC-10: `Terima Booking Online` dimatikan → menu tetap tampil, form jadwal & tombol WA diganti pesan tutup.

**Halaman Publik**
- [ ] AC-11: Hanya item `is_public & is_active & not deleted` yang tampil; hanya Jasa yang dapat dipilih.
- [ ] AC-12: Tanggal sebelum hari ini (WIB), melewati batas hari, hari tutup mingguan, dan tanggal libur khusus tidak dapat dipilih; slot yang sudah lewat hari ini (WIB) nonaktif.
- [ ] AC-13: Slot dengan `booked_count >= kuota` tampil Penuh & tidak dapat dipilih.
- [ ] AC-14: Tombol WA aktif hanya jika ≥1 treatment, tanggal, slot, dan nama terisi; slot dicek ulang sebelum membuka WA.
- [ ] AC-15: URL `wa.me/62…` berisi template dengan semua placeholder terganti & ter-encode benar (baris baru, emoji, `&`).

**Jadwal Treatment**
- [ ] AC-16: Input No. HP yang sudah terdaftar (format apa pun: `08…`, `62…`, `+62 …`) menautkan ke pelanggan yang sama — tidak membuat pelanggan ganda.
- [ ] AC-17: No. HP baru → pelanggan baru tersimpan di tenant tersebut saat jadwal disimpan.
- [ ] AC-18: Dua penyimpanan bersamaan pada slot dengan sisa kuota 1 → hanya satu yang berhasil.
- [ ] AC-19: Batal / Tidak Datang langsung melepas kuota; booking `completed`/`cancelled`/`no_show` tidak dapat diubah.
- [ ] AC-20: Lock di tanggal libur / di luar jam operasional menampilkan peringatan namun tetap dapat disimpan (kuota tetap berlaku).

**Proses ke Kasir**
- [ ] AC-21: Pelanggan & treatment terisi otomatis dengan harga terkini; item tidak valid dilewati dengan peringatan; refresh halaman tidak menghilangkan data booking.
- [ ] AC-22: Pembayaran sukses → booking `completed` & tertaut nota dalam satu transaksi DB; pembayaran gagal → booking tetap `confirmed`.
- [ ] AC-23: Booking yang sama tidak dapat dibayar dua kali (request kedua ditolak server).
- [ ] AC-24: Void nota booking → booking kembali `confirmed` dan dapat diproses ulang.

---

## 9. Rencana Verifikasi
1. **Unit test** `src/lib/booking.test.mjs`: slot generator, ketersediaan (kuota, jam lewat, libur), rentang tanggal WIB (termasuk lintas tengah malam UTC), normalisasi nomor, template & URL WA.
2. **SQL test** `supabase/tests/bookings.sql` (pola sama dengan `transactions.sql`/`commissions.sql`): AC-01–07, 16–19, 22–24.
3. **Static:** `npm run lint`, `npm run build`, `npm test`.
4. **Manual:** alur end-to-end di mobile (publik → WA → lock → kasir → void).

---

## 10. Batasan Ruang Lingkup (*Out of Scope*)
* DP / booking berbayar (payment gateway).
* Notifikasi WhatsApp otomatis dari server (WA Business API / Fonnte / Wablas).
* Durasi layanan & pemblokiran multi-slot.
* Pemilihan stylist/kapster di halaman publik & kuota per stylist.
* Reschedule/pembatalan mandiri oleh pelanggan.
* *Override* kuota oleh Owner.
* Pengecekan nomor HP pelanggan di halaman publik.
* Preview link (Open Graph/SEO) per bisnis & pemisahan manifest PWA halaman publik.
* Zona waktu selain WIB.
* Penyeragaman/merge data pelanggan lama yang nomornya dobel beda format (fitur terpisah). Sementara di v1: jika `find_customer_by_phone` menemukan lebih dari satu pelanggan, POS menampilkan semua yang cocok dan admin memilih salah satu (tanpa auto-pilih).
