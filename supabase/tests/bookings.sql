-- ============================================================================
-- SQL Test Suite: Public Menu Catalog, WhatsApp Booking & POS Schedule (Phase 1)
-- File: supabase/tests/bookings.sql
--
-- Cara menjalankan:
-- 1. Jalankan migrasi supabase/migrations/20261214_add_public_booking.sql
--    di Supabase SQL Editor (aman dijalankan 2x untuk uji idempotensi).
-- 2. Jalankan skrip pengujian ini di Supabase SQL Editor.
--    Seluruh data uji dibersihkan otomatis di akhir blok DO $$.
-- ============================================================================

do $$
declare
  -- Superadmin
  v_superadmin uuid := gen_random_uuid();

  -- Tenant A (Salon Utama)
  v_biz_a uuid := gen_random_uuid();
  v_owner_a uuid := gen_random_uuid();
  v_staff_a uuid := gen_random_uuid();
  v_cust_a uuid := gen_random_uuid();
  v_svc_public uuid := gen_random_uuid();
  v_svc_unconf_comm uuid := gen_random_uuid();
  v_svc_private uuid := gen_random_uuid();
  v_prod_public uuid := gen_random_uuid();

  -- Tenant B (Tenant Lain — fitur mati / isolasi lintas tenant)
  v_biz_b uuid := gen_random_uuid();
  v_owner_b uuid := gen_random_uuid();
  v_cust_b uuid := gen_random_uuid();
  v_svc_b uuid := gen_random_uuid();

  -- Variabel bantu uji
  v_today_wib date := (now() at time zone 'Asia/Jakarta')::date;
  v_test_date date := ((now() at time zone 'Asia/Jakarta')::date + 1);
  v_slug_1 text;
  v_slug_2 text;
  v_pub_page jsonb;
  v_pub_slots jsonb;
  v_booking_1 jsonb;
  v_booking_2 jsonb;
  v_booking_3 jsonb;
  v_b1_id uuid;
  v_b2_id uuid;
  v_tx_1 jsonb;
  v_tx_1_id uuid;
  v_tx_2 jsonb;
  v_cust_count integer;
  v_status text;
  v_comm_amt numeric(15, 2);
  v_error_caught boolean;
begin
  raise notice '>>> Memulai Pengujian SQL Phase 1: Public Booking & Jadwal Treatment...';

  -- ==========================================================================
  -- 0. SETUP FIXTURES
  -- ==========================================================================
  insert into public.businesses (
    id, business_name, business_code, owner_name, owner_phone, owner_email, business_type, status
  ) values
    (v_biz_a, 'The Shine Test Salon', 'shinetestsalon', 'Owner A', '081200001111', 'owner_a_booking@test.local', 'Salon & Barbershop', 'active'),
    (v_biz_b, 'Toko Sebelah Ritel', 'tokosebelah', 'Owner B', '081200002222', 'owner_b_booking@test.local', 'Toko Ritel & Minimarket', 'active');

  insert into public.profiles (id, business_id, email, full_name, role, can_login, is_active)
  values
    (v_superadmin, null, 'sa_booking@test.local', 'Super Admin Test', 'superadmin', true, true),
    (v_owner_a, v_biz_a, 'owner_a_booking@test.local', 'Owner A', 'owner', true, true),
    (v_staff_a, v_biz_a, 'staff_a_booking@test.local', 'Stylist Rina', 'staff', true, true),
    (v_owner_b, v_biz_b, 'owner_b_booking@test.local', 'Owner B', 'owner', true, true);

  insert into public.customers (id, business_id, name, phone_number, is_active)
  values
    (v_cust_a, v_biz_a, 'Kak Nadia', '0812-7777-8888', true),
    (v_cust_b, v_biz_b, 'Pelanggan Tenant B', '0812-7777-8888', true);

  -- Layanan publik berkomisi (10%, split 2 org 60:40, 3 org 50:25:25), layanan privat, dan barang publik
  insert into public.products (
    id, business_id, name, type, selling_price, cost_price, track_stock, stock,
    has_commission, commission_type, commission_value,
    commission_split_2_primary, commission_split_2_assistant,
    commission_split_3_primary, commission_split_3_assistant_1, commission_split_3_assistant_2,
    is_public, is_active
  ) values
    (
      v_svc_public, v_biz_a, 'Haircut & Styling', 'service', 150000, 15000, false, 0,
      true, 'percent', 10, 60, 40, 50, 25, 25,
      true, true
    ),
    (
      v_svc_unconf_comm, v_biz_a, 'Creambath Komisi Belum Diatur', 'service', 120000, 12000, false, 0,
      true, null, null, null, null, null, null, null,
      true, true
    ),
    (
      v_svc_private, v_biz_a, 'Treatment Internal VIP', 'service', 500000, 50000, false, 0,
      false, null, null, null, null, null, null, null,
      false, true
    ),
    (
      v_prod_public, v_biz_a, 'Hair Vitamin Serum', 'product', 85000, 40000, true, 25,
      false, null, null, null, null, null, null, null,
      true, true
    ),
    (
      v_svc_b, v_biz_b, 'Jasa Tenant B', 'service', 100000, 10000, false, 0,
      false, null, null, null, null, null, null, null,
      true, true
    );

  -- ==========================================================================
  -- 1. AC-03: Verifikasi pencabutan privilege langsung untuk anon & write bookings
  -- ==========================================================================
  assert not has_table_privilege('anon', 'public.businesses', 'SELECT'), 'AC-03 gagal: anon masih punya SELECT ke businesses';
  assert not has_table_privilege('anon', 'public.business_settings', 'SELECT'), 'AC-03 gagal: anon masih punya SELECT ke business_settings';
  assert not has_table_privilege('anon', 'public.products', 'SELECT'), 'AC-03 gagal: anon masih punya SELECT ke products';
  assert not has_table_privilege('anon', 'public.customers', 'SELECT'), 'AC-03 gagal: anon masih punya SELECT ke customers';
  assert not has_table_privilege('anon', 'public.bookings', 'SELECT'), 'AC-03 gagal: anon masih punya SELECT ke bookings';
  assert not has_table_privilege('anon', 'public.booking_items', 'SELECT'), 'AC-03 gagal: anon masih punya SELECT ke booking_items';
  assert not has_table_privilege('anon', 'public.booking_closed_dates', 'SELECT'), 'AC-03 gagal: anon masih punya SELECT ke booking_closed_dates';

  assert not has_table_privilege('authenticated', 'public.bookings', 'INSERT'), 'authenticated tidak boleh INSERT langsung ke bookings';
  assert not has_table_privilege('authenticated', 'public.bookings', 'UPDATE'), 'authenticated tidak boleh UPDATE langsung ke bookings';
  assert not has_table_privilege('authenticated', 'public.booking_items', 'INSERT'), 'authenticated tidak boleh INSERT langsung ke booking_items';

  -- ==========================================================================
  -- 2. AC-01 & AC-07: Saat modul belum diizinkan Superadmin, semua RPC menolak
  -- ==========================================================================
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner_a::text)::text, true);

  -- Owner tidak boleh mengaktifkan modul sendiri
  v_error_caught := false;
  begin
    perform public.set_business_booking_feature(v_biz_a, true);
  exception when others then
    v_error_caught := true;
  end;
  assert v_error_caught, 'AC-07 gagal: Owner seharusnya ditolak memanggil set_business_booking_feature';

  -- Owner ditolak regenerate slug saat modul masih false
  v_error_caught := false;
  begin
    perform public.regenerate_public_booking_slug();
  exception when others then
    v_error_caught := true;
  end;
  assert v_error_caught, 'AC-01 gagal: regenerate_public_booking_slug harus gagal saat modul nonaktif';

  -- Save booking ditolak saat modul nonaktif
  v_error_caught := false;
  begin
    perform public.save_booking(jsonb_build_object(
      'booking_date', to_char(v_test_date, 'YYYY-MM-DD'),
      'slot_time', '10:00',
      'customer_phone', '081277778888',
      'items', jsonb_build_array(jsonb_build_object('product_id', v_svc_public, 'quantity', 1))
    ));
  exception when others then
    v_error_caught := true;
  end;
  assert v_error_caught, 'AC-01 gagal: save_booking harus gagal saat modul nonaktif';

  -- Superadmin mengaktifkan modul untuk Tenant A saja (Tenant B tetap false)
  perform set_config('request.jwt.claims', json_build_object('sub', v_superadmin::text)::text, true);
  perform public.set_business_booking_feature(v_biz_a, true);

  -- Staff tidak boleh mengacak ulang slug (AC-07)
  perform set_config('request.jwt.claims', json_build_object('sub', v_staff_a::text)::text, true);
  v_error_caught := false;
  begin
    perform public.regenerate_public_booking_slug();
  exception when others then
    v_error_caught := true;
  end;
  assert v_error_caught, 'AC-07 gagal: Staff tidak boleh memanggil regenerate_public_booking_slug';

  -- ==========================================================================
  -- 3. AC-08, AC-05, AC-02, AC-04, AC-11: Pengaturan Owner, Slug Acak & RPC Publik
  -- ==========================================================================
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner_a::text)::text, true);

  -- AC-08: Mengaktifkan halaman publik tanpa nomor WA harus ditolak
  v_error_caught := false;
  begin
    insert into public.business_settings (business_id, public_booking_enabled, booking_whatsapp_number)
    values (v_biz_a, true, null);
  exception when others then
    v_error_caught := true;
  end;
  assert v_error_caught, 'AC-08 gagal: public_booking_enabled = true tanpa nomor WA harus ditolak';

  -- Owner mencoba set slug manual tanpa RPC harus ditolak trigger
  v_error_caught := false;
  begin
    insert into public.business_settings (business_id, public_booking_slug, booking_whatsapp_number)
    values (v_biz_a, 'slug-tebakan-manual', '081299990000');
  exception when others then
    v_error_caught := true;
  end;
  assert v_error_caught, 'Set public_booking_slug manual dari client harus ditolak';

  -- Simpan pengaturan valid (kuota = 2, WA format 08... otomatis dinormalisasi ke 628..., slug dibuat otomatis)
  insert into public.business_settings (
    business_id,
    public_booking_enabled,
    booking_accepting,
    booking_whatsapp_number,
    booking_slot_quota,
    booking_max_days_ahead
  ) values (
    v_biz_a,
    true,
    true,
    '0855-7565-674',
    2,
    30
  );

  select public_booking_slug into v_slug_1
  from public.business_settings
  where business_id = v_biz_a;

  assert v_slug_1 is not null and v_slug_1 ~ '^the-shine-test-salon-[a-z0-9]{6}$',
    format('Slug otomatis tidak sesuai pola: %s', v_slug_1);

  -- AC-02: Slug salah mengembalikan NULL
  assert public.get_public_booking_page('slug-tidak-ada-999999') is null,
    'AC-02 gagal: slug tidak valid harus mengembalikan null';

  -- AC-04 & AC-11: Halaman publik mengembalikan item publik saja tanpa data sensitif
  v_pub_page := public.get_public_booking_page(v_slug_1);
  assert v_pub_page is not null, 'Halaman publik seharusnya ditemukan untuk slug aktif';
  assert (v_pub_page ->> 'booking_whatsapp_number') = '628557565674',
    format('Nomor WA seharusnya ternormalisasi ke 628557565674, dapat: %s', v_pub_page ->> 'booking_whatsapp_number');
  assert jsonb_array_length(v_pub_page -> 'items') = 2,
    format('AC-11 gagal: seharusnya hanya 2 item publik yang tampil, dapat %s', jsonb_array_length(v_pub_page -> 'items'));
  assert not ((v_pub_page -> 'items' -> 0) ? 'cost_price'), 'AC-04 gagal: cost_price bocor di RPC publik';
  assert not ((v_pub_page -> 'items' -> 0) ? 'stock'), 'AC-04 gagal: stock bocor di RPC publik';
  assert not ((v_pub_page -> 'items' -> 0) ? 'commission_value'), 'AC-04 gagal: commission_value bocor di RPC publik';

  -- AC-05: Regenerate slug membuat URL lama langsung tidak berlaku
  v_slug_2 := public.regenerate_public_booking_slug();
  assert v_slug_2 is not null and v_slug_2 <> v_slug_1, 'AC-05 gagal: slug baru harus berbeda dari slug lama';
  assert public.get_public_booking_page(v_slug_1) is null, 'AC-05 gagal: slug lama harus langsung mengembalikan null';
  assert public.get_public_booking_page(v_slug_2) is not null, 'AC-05 gagal: slug baru harus aktif';

  -- ==========================================================================
  -- 4. AC-06, AC-16, AC-17, AC-18, AC-19: Lock Jadwal, Dedup HP, Kuota & Isolasi
  -- ==========================================================================
  perform set_config('request.jwt.claims', json_build_object('sub', v_staff_a::text)::text, true);

  -- AC-06: Pencarian nomor HP '081277778888' hanya mengembalikan pelanggan Tenant A (bukan Tenant B)
  select count(*) into v_cust_count
  from public.find_customer_by_phone('+62 812-7777-8888');
  assert v_cust_count = 1, format('AC-06/16 gagal: seharusnya cocok tepat 1 pelanggan Tenant A, dapat %s', v_cust_count);

  -- AC-06: Menautkan produk milik Tenant B harus ditolak
  v_error_caught := false;
  begin
    perform public.save_booking(jsonb_build_object(
      'booking_date', to_char(v_test_date, 'YYYY-MM-DD'),
      'slot_time', '13:00',
      'customer_phone', '081277778888',
      'items', jsonb_build_array(jsonb_build_object('product_id', v_svc_b, 'quantity', 1))
    ));
  exception when others then
    v_error_caught := true;
  end;
  assert v_error_caught, 'AC-06 gagal: produk lintas tenant harus ditolak';

  -- Barang (product) tidak boleh dimasukkan sebagai treatment booking
  v_error_caught := false;
  begin
    perform public.save_booking(jsonb_build_object(
      'booking_date', to_char(v_test_date, 'YYYY-MM-DD'),
      'slot_time', '13:00',
      'customer_phone', '081277778888',
      'items', jsonb_build_array(jsonb_build_object('product_id', v_prod_public, 'quantity', 1))
    ));
  exception when others then
    v_error_caught := true;
  end;
  assert v_error_caught, 'Item bertipe product harus ditolak saat save_booking';

  -- Layanan berkomisi yang bobot komisinya belum diatur harus ditolak saat save_booking
  v_error_caught := false;
  begin
    perform public.save_booking(jsonb_build_object(
      'booking_date', to_char(v_test_date, 'YYYY-MM-DD'),
      'slot_time', '13:00',
      'customer_phone', '081277778888',
      'items', jsonb_build_array(jsonb_build_object('product_id', v_svc_unconf_comm, 'quantity', 1))
    ));
  exception when others then
    v_error_caught := true;
  end;
  assert v_error_caught, 'Layanan berkomisi yang belum diatur bobotnya harus ditolak saat save_booking';

  -- AC-16: Booking #1 memakai format nomor '+62 812 7777 8888' -> wajib menautkan ke v_cust_a (tanpa duplikat)
  v_booking_1 := public.save_booking(jsonb_build_object(
    'booking_date', to_char(v_test_date, 'YYYY-MM-DD'),
    'slot_time', '13:00',
    'customer_phone', '+62 812 7777 8888',
    'customer_name', 'Nama Berbeda Diabaikan',
    'notes', 'Request potong layer',
    'items', jsonb_build_array(jsonb_build_object('product_id', v_svc_public, 'quantity', 1))
  ));
  v_b1_id := (v_booking_1 ->> 'id')::uuid;
  assert (v_booking_1 ->> 'customer_id')::uuid = v_cust_a,
    'AC-16 gagal: nomor HP sama beda format harus menautkan ke pelanggan yang sudah ada';

  select count(*) into v_cust_count from public.customers where business_id = v_biz_a;
  assert v_cust_count = 1, 'AC-16 gagal: tidak boleh membuat baris pelanggan duplikat';

  -- AC-17: Booking #2 di jam yang sama (13:00, kuota 2/2) dengan nomor HP baru -> otomatis buat pelanggan baru
  v_booking_2 := public.save_booking(jsonb_build_object(
    'booking_date', to_char(v_test_date, 'YYYY-MM-DD'),
    'slot_time', '13:00',
    'customer_phone', '0813-5555-9999',
    'customer_name', 'Pelanggan Baru WA',
    'items', jsonb_build_array(jsonb_build_object('product_id', v_svc_public, 'quantity', 2))
  ));
  v_b2_id := (v_booking_2 ->> 'id')::uuid;

  select count(*) into v_cust_count from public.customers where business_id = v_biz_a;
  assert v_cust_count = 2, 'AC-17 gagal: nomor HP baru harus otomatis tersimpan ke customers tenant';

  -- Cek RPC publik get_public_booked_slots: booked_count = 2 tanpa bocor nama/HP pelanggan (AC-04 & AC-13)
  v_pub_slots := public.get_public_booked_slots(v_slug_2, v_test_date);
  assert ((v_pub_slots -> 'slots' -> 0) ->> 'slot_time') = '13:00', 'Slot 13:00 harus tercatat di get_public_booked_slots';
  assert ((v_pub_slots -> 'slots' -> 0) ->> 'booked_count')::integer = 2, 'booked_count jam 13:00 harus bernilai 2';
  assert not ((v_pub_slots -> 'slots' -> 0) ? 'customer_name_snapshot'), 'AC-04 gagal: data pelanggan tidak boleh ada di slot publik';

  -- AC-18: Booking #3 di jam 13:00 harus DITOLAK karena kuota 2 sudah penuh
  v_error_caught := false;
  begin
    perform public.save_booking(jsonb_build_object(
      'booking_date', to_char(v_test_date, 'YYYY-MM-DD'),
      'slot_time', '13:00',
      'customer_phone', '081900001234',
      'customer_name', 'Pelanggan Ketiga',
      'items', jsonb_build_array(jsonb_build_object('product_id', v_svc_public, 'quantity', 1))
    ));
  exception when others then
    v_error_caught := true;
  end;
  assert v_error_caught, 'AC-18 gagal: booking melebihi kuota per jam harus ditolak';

  -- Update Booking #1 di slot yang sama (13:00) tetap DIIZINKAN (mengecualikan dirinya sendiri dari hitungan kuota)
  v_booking_1 := public.save_booking(jsonb_build_object(
    'booking_id', v_b1_id,
    'booking_date', to_char(v_test_date, 'YYYY-MM-DD'),
    'slot_time', '13:00',
    'customer_id', v_cust_a,
    'customer_phone', '0812-7777-8888',
    'notes', 'Catatan diperbarui',
    'items', jsonb_build_array(jsonb_build_object('product_id', v_svc_public, 'quantity', 1))
  ));
  assert (v_booking_1 ->> 'notes') = 'Catatan diperbarui', 'Update catatan booking di slot penuh milik sendiri harus berhasil';

  -- AC-19: Tandai Booking #2 sebagai no_show -> otomatis melepas kuota (terisi menjadi 1/2)
  perform public.set_booking_status(v_b2_id, 'no_show');

  -- Booking berstatus no_show tidak boleh diubah lagi
  v_error_caught := false;
  begin
    perform public.save_booking(jsonb_build_object(
      'booking_id', v_b2_id,
      'booking_date', to_char(v_test_date, 'YYYY-MM-DD'),
      'slot_time', '14:00',
      'customer_phone', '081355559999',
      'items', jsonb_build_array(jsonb_build_object('product_id', v_svc_public, 'quantity', 1))
    ));
  exception when others then
    v_error_caught := true;
  end;
  assert v_error_caught, 'AC-19 gagal: booking no_show tidak boleh diubah lagi';

  -- Karena Booking #2 sudah no_show, slot 13:00 kembali tersedia untuk Booking #3
  v_booking_3 := public.save_booking(jsonb_build_object(
    'booking_date', to_char(v_test_date, 'YYYY-MM-DD'),
    'slot_time', '13:00',
    'customer_phone', '081900001234',
    'customer_name', 'Pelanggan Pengganti',
    'items', jsonb_build_array(jsonb_build_object('product_id', v_svc_public, 'quantity', 1))
  ));
  assert (v_booking_3 ->> 'status') = 'confirmed', 'AC-19 gagal: slot yang dilepas no_show harus bisa diisi lagi';

  -- ==========================================================================
  -- 5. AC-22, AC-23, AC-24: Atomisitas Pembayaran POS, Anti Tagih 2x, Komisi & Void
  -- ==========================================================================
  -- Proses Booking #1 ke Kasir (create_transaction dengan booking_id + staf komisi)
  v_tx_1 := public.create_transaction(jsonb_build_object(
    'booking_id', v_b1_id,
    'customer_id', v_cust_a,
    'payment_method', 'qris',
    'items', jsonb_build_array(
      jsonb_build_object(
        'product_id', v_svc_public,
        'quantity', 1,
        'staff_ids', jsonb_build_array(v_staff_a)
      )
    )
  ));
  v_tx_1_id := (v_tx_1 ->> 'id')::uuid;

  select status into v_status from public.bookings where id = v_b1_id;
  assert v_status = 'completed', 'AC-22 gagal: status booking harus otomatis menjadi completed setelah pembayaran';
  assert (v_tx_1 ->> 'booking_id')::uuid = v_b1_id, 'AC-22 gagal: transaksi harus menyimpan booking_id';

  -- Pastikan perhitungan komisi (10% x Rp 150.000 = Rp 15.000) tetap utuh tidak regresi
  select tis.commission_amount into v_comm_amt
  from public.transaction_item_staff tis
  join public.transaction_items ti on ti.id = tis.transaction_item_id
  where ti.transaction_id = v_tx_1_id and tis.staff_id = v_staff_a;
  assert v_comm_amt = 15000, format('Regresi komisi! Seharusnya 15000, dapat %s', v_comm_amt);

  -- AC-23: Mencoba membayar Booking #1 untuk kedua kalinya WAJIB DITOLAK
  v_error_caught := false;
  begin
    perform public.create_transaction(jsonb_build_object(
      'booking_id', v_b1_id,
      'customer_id', v_cust_a,
      'payment_method', 'cash',
      'amount_paid', 200000,
      'items', jsonb_build_array(
        jsonb_build_object('product_id', v_svc_public, 'quantity', 1)
      )
    ));
  exception when others then
    v_error_caught := true;
  end;
  assert v_error_caught, 'AC-23 gagal: booking yang sudah completed tidak boleh ditagih dua kali';

  -- AC-24: Owner melakukan Void pada nota Booking #1 -> status booking kembali ke confirmed & siap diproses ulang
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner_a::text)::text, true);
  perform public.void_transaction(v_tx_1_id, 'Salah pilih metode bayar');

  select status into v_status from public.bookings where id = v_b1_id;
  assert v_status = 'confirmed', 'AC-24 gagal: void nota seharusnya mengembalikan booking ke confirmed';

  -- Proses ulang Booking #1 setelah nota lama di-void -> BERHASIL
  v_tx_2 := public.create_transaction(jsonb_build_object(
    'booking_id', v_b1_id,
    'customer_id', v_cust_a,
    'payment_method', 'cash',
    'amount_paid', 150000,
    'items', jsonb_build_array(
      jsonb_build_object(
        'product_id', v_svc_public,
        'quantity', 1,
        'staff_ids', jsonb_build_array(v_staff_a)
      )
    )
  ));
  select status into v_status from public.bookings where id = v_b1_id;
  assert v_status = 'completed', 'AC-24 gagal: booking yang kembali confirmed harus bisa diproses ulang ke kasir';

  -- ==========================================================================
  -- 6. AC-01 (Penonaktifan Kembali oleh Superadmin): Data tetap ada tapi publik tertutup
  -- ==========================================================================
  perform set_config('request.jwt.claims', json_build_object('sub', v_superadmin::text)::text, true);
  perform public.set_business_booking_feature(v_biz_a, false);

  assert public.get_public_booking_page(v_slug_2) is null,
    'AC-01 gagal: saat superadmin mematikan fitur, halaman publik harus langsung mengembalikan null';
  assert exists (select 1 from public.bookings where id = v_b1_id),
    'Data historis booking tidak boleh terhapus saat fitur dimatikan sementara';

  -- ==========================================================================
  -- CLEANUP
  -- ==========================================================================
  perform set_config('request.jwt.claims', '', true);
  delete from public.businesses where id in (v_biz_a, v_biz_b);
  delete from public.profiles where id = v_superadmin;

  raise notice '>>> Semua pengujian SQL Phase 1 (Public Booking & Jadwal Treatment) BERHASIL!';
end;
$$;

-- ============================================================================
-- Panduan Uji Konkurensi 2 Sesi (AC-18 — pg_advisory_xact_lock):
-- Untuk menguji balapan 2 kasir di slot dengan sisa kuota 1 pada 2 tab SQL Editor:
--   Tab 1: BEGIN; SELECT public.save_booking(... slot '15:00' ...); -- jangan COMMIT dulu
--   Tab 2: SELECT public.save_booking(... slot '15:00' ...); -- akan menunggu lock Tab 1
--   Tab 1: COMMIT; -> Tab 2 otomatis menerima error 'Kuota jadwal ... sudah penuh'.
-- ============================================================================
