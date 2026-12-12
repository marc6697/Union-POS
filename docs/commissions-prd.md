# PRD: Fitur Pembagian Komisi Staf & Rekap Penggajian

> **Panduan Eksekusi (untuk AI Agent / Engineer)**
> 1. Wajib mengikuti seluruh aturan di `/claude.md` (minimal change, tanpa *slop*, tanpa *refactor* di luar cakupan, gunakan komponen/utilitas yang sudah ada, verifikasi *lint* + *typecheck* + *test* sebelum klaim selesai, format respons maksimal 5 poin).
> 2. Jangan menginstal *dependency* baru tanpa persetujuan.
> 3. Seluruh item pada **Bagian 6 (Out of Scope)** tidak boleh dibangun.

---

## 1. Latar Belakang & Tujuan

### Masalah Utama (*Pain Point*)
Pada operasional salon, setiap layanan (*treatment*) memiliki besaran komisi dan skema pembagian tim (1–3 orang: Handler Utama + maks. 2 Asisten) yang berbeda-beda (misal `60:40`, bukan `50:50`). Saat periode penggajian tiba, Owner harus menjumlahkan komisi tiap karyawan satu per satu secara manual dan mengecek ulang masing-masing nota transaksi. Proses ini memakan waktu lama dan rawan salah hitung.

### Tujuan Fitur
1. **Pemisahan Katalog vs Konfigurasi Komisi:** Halaman **Barang & Jasa** cukup menandai *checklist* `has_commission`, sedangkan halaman **Komisi** (khusus Owner) menjadi satu pintu untuk mengatur besaran komisi dan bobot pembagian 1–3 orang tiap menu (tanpa angka *default* otomatis, dilengkapi *flag* `Belum Diatur`).
2. **Proteksi & Otomatisasi di Kasir POS:** Menolak produk berkomisi masuk ke keranjang apabila komisi & bobotnya belum diatur Owner, mendukung pemilihan tim berjenjang (1 Utama + maks. 2 Asisten) dan fitur `Pisah Baris` di keranjang, serta mengunci (*snapshot*) komisi presisi di server saat pembayaran.
3. **Rekap Penggajian Terpusat di Menu Laporan:** Menyediakan sub-menu **Laporan Penjualan** dan **Laporan Komisi Staff** (khusus Owner) di dalam menu **Laporan** untuk rekap komisi berdasarkan rentang tanggal beserta rincian notanya.

---

## 2. Alur Besar Sistem

```mermaid
flowchart LR
  A["1. Barang & Jasa (Checklist Termasuk Komisi)"] --> B["2. Menu Komisi Owner (Atur Komisi & Bobot 1-3 Org per Menu)"]
  B --> C["3. Kasir POS (Blokir Jika Belum Diatur / Pilih Tim & Pisah Baris)"]
  C --> D["4. Server Snapshot (Simpan Komisi Presisi di Transaksi)"]
  D --> E["5. Laporan > Laporan Komisi Staff (Filter Tanggal & Rincian Nota)"]
```

---

## 3. Aturan Bisnis & Perhitungan (*Business Rules*)

| Topik | Aturan yang Dikunci |
| :--- | :--- |
| **Checklist Awal Item** | Di halaman **Barang & Jasa**, item hanya ditandai `Termasuk Komisi Penjualan` (`has_commission = true`). Saat baru dicentang, besaran komisi & bobot pembagian **tidak diberi angka default** (berstatus `Belum Diatur`). |
| **Konfigurasi per Menu** | Diatur penuh per menu di halaman **Komisi** (khusus Owner):<br>• **Besaran Pool Komisi:** tipe **Persentase (`%`)** atau **Nominal Tetap (`Rp`)** per kuantitas.<br>• **Bobot Pembagian Tim (1–3 Orang):** `1 Orang = 100%`, `2 Orang = Utama % + Asisten 1 % (total 100%)`, `3 Orang = Utama % + Asisten 1 % + Asisten 2 % (total 100%)`. |
| **Guardrail Kasir POS** | Produk/jasa dengan `has_commission = true` namun komisi/bobotnya **belum diisi** tidak dapat dimasukkan ke keranjang transaksi (muncul peringatan di kasir & divalidasi ulang di server). |
| **Dasar Harga & Diskon** | Dihitung dari **Harga Normal Sebelum Diskon (`unit_price × quantity`)**. Diskon item maupun diskon nota (termasuk *complimentary* diskon 100%) **tidak mengurangi komisi staf**. |
| **Presisi Angka** | **Tanpa pembulatan paksa ke bilangan bulat** — hasil komisi disimpan presisi hingga 2 desimal (`numeric(15, 2)`) sesuai kebutuhan penggajian via transfer bank. |
| **Snapshot Historis** | Nilai komisi, peran, dan bobot dikunci langsung pada saat transaksi dibuat. Perubahan konfigurasi menu di kemudian hari hanya berlaku untuk transaksi berikutnya. |
| **Pembatalan / Koreksi** | Koreksi kesalahan transaksi menggunakan fitur **Void Transaksi** yang sudah ada. Transaksi berstatus `voided` otomatis gugur dari laporan komisi. |
| **Hak Akses** | Halaman **Komisi** (`/pos/commissions`) dan sub-menu **Laporan Komisi Staff** (`/pos/reports/commissions`) khusus **Owner** saja (dikunci di UI, *route*, dan database). |

---

## 4. Spesifikasi Fitur & Antarmuka (UI/UX)

### 4.1 Halaman Barang & Jasa (`src/pages/pos/ProductsPage.tsx`)
* Hanya menampilkan *checkbox* **"Termasuk Komisi Penjualan"** (`has_commission`) beserta keterangan bahwa besaran & bobot komisi diatur di menu **Komisi**. Tidak ada input angka komisi di form ini.

### 4.2 Halaman Komisi — Konfigurasi per Menu (`src/pages/pos/CommissionsPage.tsx`)
* **Khusus Owner** (`ownerOnly: true` pada `NavigationDrawer` & `ProtectedRoute`).
* Menampilkan seluruh daftar produk/layanan yang memiliki `has_commission = true` (dilengkapi pencarian & filter status `Semua` / `Belum Diatur` / `Sudah Diatur`).
* **Flag Khusus `Belum Diatur`:**
  * Banner peringatan di bagian atas jika terdapat menu berkomisi yang belum lengkap pengaturan nilai komisi atau bobot pembagiannya.
  * Baris item yang belum diatur menampilkan *badge* kuning/merah **`Belum Diatur`** dan otomatis diurutkan paling atas.
* **Modal Konfigurasi Komisi Menu:**
  * Mengatur tipe (`%` / `Rp`) dan nilai pool komisi menu tersebut.
  * Mengatur bobot pembagian **2 Orang** (`Handler Utama %` + `Asisten 1 %` = `100%`) dan **3 Orang** (`Handler Utama %` + `Asisten 1 %` + `Asisten 2 %` = `100%`) khusus untuk menu tersebut.

### 4.3 Halaman Kasir POS, Struk, & Detail Transaksi
* **Blokir Masuk Keranjang (`POSPage.tsx`):** Jika kasir menekan item `has_commission = true` yang berstatus `Belum Diatur`, tampil peringatan *toast* bahwa komisi & bobot menu tersebut belum diatur di menu Komisi, dan item **tidak masuk ke keranjang** (kartu produk juga menampilkan label peringatan).
* **Pemilihan Tim Berjenjang (`EditCartItemModal.tsx`):** Pilih **Handler Utama** + opsional **Asisten 1** & **Asisten 2** (anti-duplikat).
* **Pisah Baris (`CartItemRow.tsx` & `POSPage.tsx`):** Tombol `Pisah Baris` untuk item `Qty > 1` agar dapat di-assign ke staf berbeda dalam 1 nota.
* **Warning Konfirmasi Bayar (`POSPage.tsx`):** Jika ada item berkomisi di keranjang yang belum dipilih stafnya saat klik Bayar, Modal Konfirmasi Pembayaran menampilkan *banner* peringatan kuning (`Kembali Pilih Staf` / `Tetap Lanjut Bayar`).
* **Struk 80mm & Detail Transaksi (`ReceiptModal.tsx` & `TransactionDetailPage.tsx`):** Menampilkan seluruh nama staf pada item (serta label peran & nominal komisi khusus tampilan Owner di Detail Transaksi).

### 4.4 Halaman Laporan dengan Sub-Menu (`src/pages/pos/ReportsPage.tsx` & `src/pages/pos/reports/*`)
Mengikuti pola sub-menu pada halaman Pengaturan (`SettingsPage` + `SettingsSubNav`):
* Klik menu **Laporan** (`/pos/reports`) menampilkan daftar kartu sub-menu:
  1. **Laporan Penjualan** (`/pos/reports/sales`) — laporan penjualan & analitik bisnis (dapat diakses `owner` dan `staff`).
  2. **Laporan Komisi Staff** (`/pos/reports/commissions`) — **khusus Owner**, menampilkan filter periode tanggal WIB (`Hari Ini`, `Bulan Ini`, `Tahun Ini`, `Rentang Kustom`), kartu metrik total komisi, tabel rekap komisi per karyawan, dan modal *drill-down* rincian nota saat baris karyawan diklik.
* Dilengkapi komponen navigasi sub-tab `ReportsSubNav.tsx` untuk berpindah antar sub-laporan dengan cepat.

---

## 5. Desain Skema Database & Backend (Non-Destruktif)

1. **Tabel `public.products`**
   * Kolom konfigurasi komisi per produk (nullable, **tanpa nilai default otomatis** agar status `Belum Diatur` terdeteksi akurat):
     * `commission_type text check (commission_type is null or commission_type in ('percent', 'amount'))`
     * `commission_value numeric(15, 2) check (commission_value is null or (commission_value > 0 and (commission_type <> 'percent' or commission_value <= 100)))`
     * `commission_split_2_primary numeric(5, 2)`, `commission_split_2_assistant numeric(5, 2)` (keduanya `null` atau berjumlah tepat `100`)
     * `commission_split_3_primary numeric(5, 2)`, `commission_split_3_assistant_1 numeric(5, 2)`, `commission_split_3_assistant_2 numeric(5, 2)` (ketiganya `null` atau berjumlah tepat `100`)
   * Trigger proteksi database: hanya `owner` (atau `superadmin`) yang berhak mengubah kolom nilai & bobot komisi produk.
2. **Tabel `public.business_settings`**
   * `commission_base text not null default 'gross' check (commission_base in ('gross', 'net'))`
3. **Tabel `public.transaction_item_staff`**
   * Menyimpan snapshot `staff_role` (`'primary' | 'assistant'`), `share_percent`, `commission_type`, `commission_rate`, dan `commission_amount` (`numeric(15, 2)`).
4. **RPC `public.create_transaction(payload jsonb)`**
   * Menolak transaksi apabila ada item `has_commission = true` yang nilai komisi atau bobot pembagiannya masih `null` / belum diatur.
   * Menghitung pool komisi dan membagi ke 1–3 staf menggunakan bobot spesifik dari produk tersebut secara presisi 2 desimal.
5. **RPC `public.get_commission_entries(p_start_date, p_end_date)`**
   * Memverifikasi role `owner` / `superadmin` di level database dan mengembalikan entri komisi dari transaksi berstatus `completed`.

---

## 6. Batasan Ruang Lingkup (*Out of Scope*)

* Edit/koreksi staf pelaksana setelah transaksi selesai dibayar (menggunakan alur Void Transaksi).
* Akses pengaturan komisi atau laporan komisi untuk akun ber-role `staff`.
* Pencatatan status pembayaran gaji / pencairan slip gaji (*payroll status paid/unpaid*).
