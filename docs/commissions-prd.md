# PRD: Fitur Pembagian Komisi Staf & Rekap Penggajian

> **Panduan Eksekusi (untuk AI Agent / Engineer)**
> 1. Wajib mengikuti seluruh aturan di `/claude.md` (minimal change, tanpa *slop*, tanpa *refactor* di luar cakupan, gunakan komponen/utilitas yang sudah ada, verifikasi *lint* + *typecheck* + *test* sebelum klaim selesai, format respons maksimal 5 poin).
> 2. Kerjakan bertahap sesuai **Bagian 7 (Rencana Tahapan Eksekusi)**.
> 3. Jangan menginstal *dependency* baru tanpa persetujuan.
> 4. Seluruh item pada **Bagian 6 (Out of Scope)** tidak boleh dibangun.

---

## 1. Latar Belakang & Tujuan

### Masalah Utama (*Pain Point*)
Pada operasional salon, satu layanan (*treatment*) dapat dikerjakan sendiri oleh 1 staf atau secara tim bersama 1–2 asisten dengan pembagian komisi berbasis bobot peran (misalnya `60:40`, bukan bagi rata `50:50`). Saat periode penggajian tiba, Owner harus menjumlahkan komisi tiap karyawan satu per satu secara manual dan mengecek ulang masing-masing nota transaksi. Proses ini memakan waktu lama dan rawan salah hitung.

### Tujuan Fitur
1. **Otomatisasi di Kasir:** Mencatat siapa **Handler Utama** dan **Asisten (maks. 2 orang)** pada setiap item layanan/produk saat transaksi berlangsung di POS, termasuk mendukung pemisahan baris item jika 1 nota memuat layanan yang sama dengan staf berbeda.
2. **Perhitungan Akurat & Aman (*Snapshot*):** Menghitung pembagian *pool* komisi secara otomatis di sisi server berdasarkan bobot toko dan mengunci (*snapshot*) nominalnya di data transaksi agar perubahan harga atau skema di masa depan tidak merusak histori komisi masa lalu.
3. **Rekap Penggajian Instan:** Menyajikan halaman rekapitulasi total komisi per staf berdasarkan rentang tanggal beserta rincian transaksinya khusus untuk Owner.

---

## 2. Alur Besar Sistem

```mermaid
flowchart LR
  A["1. Setup Owner (Komisi Item & Skema Bobot)"] --> B["2. Kasir POS (Pilih Utama + Asisten / Pisah Baris)"]
  B --> C["3. Konfirmasi Bayar (Warning Jika Staf Kosong)"]
  C --> D["4. Server Snapshot (Simpan Komisi Presisi di Transaksi)"]
  D --> E["5. Rekap Gajian Owner (Filter Tanggal & Rincian Nota)"]
```

---

## 3. Aturan Bisnis & Perhitungan (*Business Rules*)

| Topik | Aturan yang Dikunci |
| :--- | :--- |
| **Pool Komisi per Item** | Diatur per barang/jasa yang dicentang `Termasuk Komisi Penjualan` (`has_commission = true`). Mendukung tipe **Persentase (`%`)** dari harga item atau **Nominal Tetap (`Rp`)** per kuantitas. |
| **Dasar Harga & Diskon** | *Default* dihitung dari **Harga Normal Sebelum Diskon (`unit_price × quantity`)**. Diskon item maupun diskon nota (termasuk *complimentary* diskon 100%) **tidak mengurangi komisi staf**. Tetap disediakan opsi pengaturan `Harga Normal` vs `Harga Setelah Diskon` di Skema Komisi untuk fleksibilitas tiap bisnis. |
| **Jumlah & Peran Staf** | Maksimal **3 staf berbeda** per baris item: **1 Handler Utama** + maksimal **2 Asisten**. |
| **Skema Pembagian Bobot** | Menggunakan **1 preset aturan bobot per bisnis** yang angkanya fleksibel diatur Owner dari UI (total bobot wajib `100%`):<br>• **1 Orang (Sendiri):** `100%` untuk Handler Utama<br>• **2 Orang (Utama + 1 Asisten):** fleksibel (default awal `60% : 40%`)<br>• **3 Orang (Utama + 2 Asisten):** fleksibel (default awal `50% : 25% : 25%`) |
| **Presisi Angka** | **Tanpa pembulatan paksa ke bilangan bulat** — hasil komisi disimpan presisi hingga 2 desimal (`numeric(15, 2)`) sesuai kebutuhan penggajian via transfer bank. |
| **Snapshot Historis** | Nilai komisi dikunci langsung pada saat transaksi dibuat. Perubahan harga produk, nilai komisi item, atau bobot tim hanya berlaku untuk transaksi berikutnya. |
| **Pembatalan / Koreksi** | Tidak ada fitur ubah staf setelah transaksi selesai; koreksi kesalahan input menggunakan fitur **Void Transaksi** yang sudah ada. Transaksi berstatus `voided` otomatis gugur dari rekap komisi. |
| **Hak Akses** | Halaman, laporan, dan pengaturan **Komisi** hanya dapat diakses oleh **Owner** (dikunci di navigasi, *route*, dan database). |

**Contoh Perhitungan:**
Treatment A seharga **Rp 500.000** memiliki pool komisi **10%** (diberi diskon promo Rp 100.000 sehingga tamu membayar Rp 400.000). Karena dasar komisi adalah **Harga Normal**, pool komisi tetap `10% × Rp 500.000 = Rp 50.000`.
* Jika dikerjakan **Rina sendiri (1 orang)**: Rina mendapat `100% × Rp 50.000` = **Rp 50.000**.
* Jika dikerjakan **Rina (Utama) + Sari (Asisten)** dengan skema `60:40`: Rina mendapat **Rp 30.000** dan Sari mendapat **Rp 20.000**.

---

## 4. Spesifikasi Fitur & Antarmuka (UI/UX)

### 4.1 Pengaturan Komisi Barang & Jasa
**File terkait:** `src/pages/pos/ProductsPage.tsx`, `src/lib/services/productService.ts`
* Ketika *checkbox* **"Termasuk Komisi Penjualan"** diaktifkan pada form Tambah/Edit Barang & Jasa:
  * Tampil pilihan tipe komisi: **`%` (Persen)** atau **`Rp` (Nominal)**.
  * Tampil input nilai komisi (validasi: untuk `%` bernilai `> 0` s/d `100`; untuk `Rp` bernilai `> 0`).
* Pengaturan nilai komisi produk hanya dapat diubah oleh akun ber-role **Owner** (jika dibuka oleh akun `staff`, bagian komisi bersifat *read-only* atau tersembunyi).
* Pada tabel/daftar Barang & Jasa (khusus tampilan Owner), ditampilkan info ringkas komisi item (contoh: `Komisi 10%` atau `Komisi Rp 25.000`).

### 4.2 Pemilihan Tim & Pisah Baris di Kasir POS
**File terkait:** `src/pages/pos/POSPage.tsx`, `src/pages/pos/components/CartPanel.tsx`, `src/pages/pos/components/CartItemRow.tsx`, `src/pages/pos/components/EditCartItemModal.tsx`
* **Pemilihan Staf Berjenjang (`EditCartItemModal`):**
  * **Handler Utama:** Dropdown pilih staf aktif.
  * **Asisten 1 & Asisten 2 (Opsional):** Tombol `+ Tambah Asisten` (maksimal 2 asisten) yang muncul setelah Handler Utama dipilih. Staf yang sudah terpilih di slot Utama/Asisten lain otomatis disaring agar satu orang tidak terpilih ganda pada baris item yang sama.
* **Pisah Baris Item di Keranjang (*Split Line*):**
  * Setiap baris di *state* keranjang diberi ID baris unik (`cartId`) sehingga 1 nota dapat memiliki beberapa baris untuk treatment yang sama dengan tim staf yang berbeda (kasus 2 tamu bayar gabung 1 nota).
  * Jika suatu baris item memiliki `Qty > 1`, tersedia tombol ringkas **`Pisah Baris`** untuk memecah 1 kuantitas menjadi baris tersendiri di keranjang agar mudah di-assign ke staf lain.
* **Indikator di Baris Keranjang (`CartItemRow`):**
  * Menampilkan *badge* seluruh tim yang ditugaskan (contoh: `Rina` atau `Rina + 1 Asisten`).
* **Peringatan di Modal Konfirmasi Pembayaran (`POSPage`):**
  * Tidak menambah *popup* berlapis: saat kasir menekan tombol **Bayar**, apabila ada item berkomisi (`has_commission = true`) yang belum memiliki staf pelaksana, bagian atas **Modal Konfirmasi Pembayaran** menampilkan *banner* peringatan kuning mencolok:
    * Menyebutkan nama item yang belum dipilih stafnya (komisi tidak akan tercatat).
    * Tombol aksi jelas: **`Kembali Pilih Staf`** atau **`Tetap Lanjut Bayar`**.

### 4.3 Struk Cetak 80mm & Halaman Detail Transaksi
**File terkait:** `src/pages/pos/components/ReceiptModal.tsx`, `src/pages/pos/TransactionDetailPage.tsx`
* **Struk Pelanggan (`ReceiptModal`):** Menampilkan **semua nama staf** yang menghandle item tersebut secara berurutan (contoh: `Staf: Rina, Sari`), bukan hanya staf pertama.
* **Detail Transaksi (`TransactionDetailPage`):** Menampilkan seluruh staf beserta label perannya (`Utama` / `Asisten`). Khusus jika dibuka oleh **Owner**, turut menampilkan nominal komisi (`Rp`) yang tercatat pada masing-masing staf.

### 4.4 Dashboard Komisi & Penggajian (Khusus Owner)
**File terkait:** `src/pages/pos/CommissionsPage.tsx`, `src/components/NavigationDrawer.tsx`, `src/App.tsx`
* **Proteksi Akses:** Menu **Komisi** di *drawer* diberi `ownerOnly: true` dan route `/pos/commissions` dipindahkan ke grup `ProtectedRoute allowedRoles={['owner']}`.
* **Modal "Atur Skema Komisi":**
  * Input fleksibel pembagian bobot **2 Orang** (`Handler Utama %` + `Asisten %` = `100%`).
  * Input fleksibel pembagian bobot **3 Orang** (`Handler Utama %` + `Asisten 1 %` + `Asisten 2 %` = `100%`).
  * Pilihan **Dasar Perhitungan Komisi**: `Harga Normal (Sebelum Diskon)` *(default)* atau `Harga Bersih (Setelah Diskon)`.
* **Filter Periode Penggajian (WIB):**
  * Menggunakan standar filter tanggal aplikasi (`src/lib/datePresets.ts`): `Hari Ini`, `Bulan Ini`, `Tahun Ini`, dan **`Custom Tanggal`** (`Dari` – `Sampai`, mendukung periode gajian seperti tgl 1–30 atau 26–25).
* **Kartu Ringkasan (*Metric Cards*):**
  1. **Total Komisi Periode Ini (`Rp`)** — akumulasi seluruh komisi dari transaksi berstatus `completed` di rentang tanggal terpilih.
  2. **Staf Penerima Komisi** — jumlah staf yang memperoleh komisi pada periode tersebut.
  3. **Skema Tim Aktif** — ringkasan rasio bobot toko saat ini (contoh: `1 Org: 100% • 2 Org: 60/40 • 3 Org: 50/25/25`).
* **Tabel Rekap per Karyawan:**
  * Kolom: **Nama Staf**, **Handle Utama (x kali)**, **Handle Asisten (x kali)**, **Total Pengerjaan**, dan **Total Komisi (`Rp`)**.
* **Rincian Transaksi per Karyawan (*Drill-down Modal*):**
  * Saat Owner mengklik salah satu baris staf, muncul rincian item transaksi penyumbang komisi staf tersebut di periode terpilih: **Tanggal**, **No. Invoice** (klik menuju detail transaksi), **Nama Layanan/Barang**, **Qty**, **Peran & Bobot** (misal `Utama • 60%`), serta **Nominal Komisi (`Rp`)**.

---

## 5. Desain Skema Database & Backend (Non-Destruktif)

Seluruh perubahan database dibuat melalui migrasi baru yang idempoten tanpa merusak data transaksi yang sudah ada:

1. **Tabel `public.products`**
   * Tambah kolom `commission_type text not null default 'percent' check (commission_type in ('percent', 'amount'))`
   * Tambah kolom `commission_value numeric(15, 2) not null default 0 check (commission_value >= 0)`
2. **Tabel `public.business_settings`**
   * Tambah kolom `commission_base text not null default 'gross' check (commission_base in ('gross', 'net'))`
   * Tambah kolom bobot 2 orang: `commission_split_2_primary numeric(5, 2) not null default 60`, `commission_split_2_assistant numeric(5, 2) not null default 40` (dengan constraint jumlah = `100`)
   * Tambah kolom bobot 3 orang: `commission_split_3_primary numeric(5, 2) not null default 50`, `commission_split_3_assistant_1 numeric(5, 2) not null default 25`, `commission_split_3_assistant_2 numeric(5, 2) not null default 25` (dengan constraint jumlah = `100`)
3. **Tabel `public.transaction_item_staff`** (memanfaatkan tabel & kolom skeleton yang sudah ada di `supabase/migrations/20261019_create_transactions.sql`)
   * Kolom yang sudah tersedia & akan mulai diisi: `commission_type`, `commission_rate` (nilai komisi produk saat transaksi), `commission_amount` (`numeric(15, 2)`).
   * Tambah kolom `staff_role text not null default 'primary' check (staff_role in ('primary', 'assistant'))`
   * Tambah kolom `share_percent numeric(5, 2) not null default 100 check (share_percent >= 0 and share_percent <= 100)`
4. **Update RPC `public.create_transaction(payload jsonb)`**
   * Membaca konfigurasi komisi produk dan bobot `business_settings` secara *server-side*.
   * Urutan `staff_ids` pada tiap item merepresentasikan peran: elemen pertama (`index 0`) = `primary` (Handler Utama), elemen kedua & ketiga (`index 1, 2`) = `assistant`. Menolak duplikasi `staff_id` dalam satu item yang sama.
   * Jika `has_commission = true`, `commission_value > 0`, dan terdapat staf (1–3 orang):
     * Hitung *base price*: `v_gross` (`unit_price × qty`) jika `commission_base = 'gross'`, atau `v_line_total` jika `commission_base = 'net'`.
     * Hitung *pool komisi baris*: jika `percent` maka `base_price × (commission_value / 100.0)`; jika `amount` maka `commission_value × qty`.
     * Bagi *pool komisi baris* ke masing-masing staf sesuai `share_percent` tanpa pembulatan ke bilangan bulat (`round(..., 2)`), lalu simpan ke `transaction_item_staff`.
5. **RPC Laporan Komisi Khusus Owner**
   * Fungsi rekap komisi memverifikasi `public.is_business_owner()` (atau `is_superadmin()`) di level database sehingga akun `staff` tidak dapat menarik laporan komisi staf meskipun memanggil API secara langsung.

---

## 6. Batasan Ruang Lingkup (*Out of Scope*)

* Edit/koreksi staf pelaksana setelah transaksi selesai dibayar (menggunakan alur Void Transaksi).
* Bobot rasio yang berbeda-beda untuk tiap jenis layanan/produk (menggunakan 1 preset bobot per bisnis).
* Halaman komisi untuk role `staff` (khusus `owner`).
* Pencatatan status pembayaran gaji / pencairan slip gaji (*payroll status paid/unpaid*).

---

## 7. Rencana Tahapan Eksekusi (*Phases*)

1. **Fase 1 — Database & Keamanan (Supabase Migration):** Penambahan kolom `products`, `business_settings`, `transaction_item_staff`, pembaruan RPC `create_transaction`, serta RPC laporan komisi khusus Owner (+ SQL test script).
2. **Fase 2 — Pengaturan Komisi Produk & Service Layer:** Update TypeScript types, `productService`, `settingsService`, `commissionService`, helper kalkulasi komisi (+ unit test), serta input nilai komisi `%`/`Rp` di `ProductsPage`.
3. **Fase 3 — Alur Kasir POS, Struk, & Detail Nota:** Multi-staf berjenjang di `EditCartItemModal`, fitur `Pisah Baris` di keranjang, *warning* staf kosong di modal konfirmasi pembayaran `POSPage`, serta tampilan multi-staf di `ReceiptModal` dan `TransactionDetailPage`.
4. **Fase 4 — Halaman Komisi & Penggajian Owner:** Proteksi route Owner, modal `Atur Skema Komisi`, filter periode tanggal WIB, tabel rekap komisi per staf, modal rincian transaksi per staf, serta pengujian *typecheck*, *lint*, dan unit test.
