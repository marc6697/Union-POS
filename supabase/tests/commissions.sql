-- ============================================================================
-- SQL Test Suite: Per-Product Staff Split Commission Feature
-- File: supabase/tests/commissions.sql
--
-- Cara menjalankan:
-- Jalankan skrip ini di Supabase SQL Editor (Role: postgres / without RLS)
-- setelah migrasi 20261213_add_commissions.sql.
-- ============================================================================

do $$
declare
  v_biz_id uuid := gen_random_uuid();
  v_owner_id uuid := gen_random_uuid();
  v_staff_1 uuid := gen_random_uuid();
  v_staff_2 uuid := gen_random_uuid();
  v_staff_3 uuid := gen_random_uuid();
  v_prod_smoothing uuid := gen_random_uuid();
  v_prod_coloring uuid := gen_random_uuid();
  v_prod_unconfigured uuid := gen_random_uuid();

  v_tx_id uuid;
  v_comm_1 numeric(15, 2);
  v_comm_2 numeric(15, 2);
  v_comm_3 numeric(15, 2);
  v_count integer;
  v_error_caught boolean;
begin
  raise notice '>>> Memulai Pengujian Fitur Komisi Per Menu...';

  -- Setup Fixtures
  insert into public.businesses (id, business_name, business_code, owner_name, owner_phone, owner_email, business_type)
  values (v_biz_id, 'Salon Test Komisi', 'salontest', 'Owner Salon', '081299990001', 'ownersalon@test.com', 'Salon & Barbershop');

  insert into public.profiles (id, business_id, email, full_name, role, can_login, is_active)
  values
    (v_owner_id, v_biz_id, 'ownersalon@test.com', 'Owner Salon', 'owner', true, true),
    (v_staff_1, v_biz_id, 'rina@test.com', 'Rina', 'staff', true, true),
    (v_staff_2, v_biz_id, null, 'Sari', 'staff', false, true),
    (v_staff_3, v_biz_id, null, 'Dewi', 'staff', false, true);

  -- Menu 1 (Smoothing): Rp 500.000, komisi 10%, bobot 2 org = 60:40, 3 org = 50:25:25
  insert into public.products (
    id, business_id, name, type, selling_price, cost_price, track_stock, stock,
    has_commission, commission_type, commission_value,
    commission_split_2_primary, commission_split_2_assistant,
    commission_split_3_primary, commission_split_3_assistant_1, commission_split_3_assistant_2,
    is_active
  ) values (
    v_prod_smoothing, v_biz_id, 'Treatment Smoothing', 'service', 500000, 0, false, 0,
    true, 'percent', 10,
    60, 40,
    50, 25, 25,
    true
  );

  -- Menu 2 (Coloring): Rp 300.000, komisi nominal Rp 30.000, bobot beda sendiri (2 org = 70:30, 3 org = 34:33:33)
  insert into public.products (
    id, business_id, name, type, selling_price, cost_price, track_stock, stock,
    has_commission, commission_type, commission_value,
    commission_split_2_primary, commission_split_2_assistant,
    commission_split_3_primary, commission_split_3_assistant_1, commission_split_3_assistant_2,
    is_active
  ) values (
    v_prod_coloring, v_biz_id, 'Hair Coloring', 'service', 300000, 0, false, 0,
    true, 'amount', 30000,
    70, 30,
    34, 33, 33,
    true
  );

  -- Menu 3 (Belum Diatur): has_commission = true tapi bobot & nilai belum diisi (NULL)
  insert into public.products (
    id, business_id, name, type, selling_price, cost_price, track_stock, stock,
    has_commission, is_active
  ) values (
    v_prod_unconfigured, v_biz_id, 'Keratin Baru', 'service', 600000, 0, false, 0,
    true, true
  );

  insert into public.business_settings (business_id, tax_enabled, tax_rate, commission_base)
  values (v_biz_id, false, 10, 'gross');

  -- Simulasi kasir (Staff 1)
  perform set_config('request.jwt.claims', json_build_object('sub', v_staff_1::text)::text, true);

  -- TEST 1: Menu has_commission = true yang bobotnya belum diisi WAJIB DITOLAK masuk transaksi
  v_error_caught := false;
  begin
    perform public.create_transaction(jsonb_build_object(
      'payment_method', 'qris',
      'items', jsonb_build_array(
        jsonb_build_object(
          'product_id', v_prod_unconfigured,
          'quantity', 1,
          'staff_ids', jsonb_build_array(v_staff_1)
        )
      )
    ));
  exception when others then
    v_error_caught := true;
  end;
  assert v_error_caught, 'Expected unconfigured has_commission product to be rejected';

  -- TEST 2: Menu 1 (Smoothing 60:40) dengan Diskon 100% tetap dapat komisi penuh dari Harga Normal
  v_tx_id := (public.create_transaction(jsonb_build_object(
    'payment_method', 'cash',
    'amount_paid', 0,
    'items', jsonb_build_array(
      jsonb_build_object(
        'product_id', v_prod_smoothing,
        'quantity', 1,
        'discount_type', 'percent',
        'discount_value', 100,
        'staff_ids', jsonb_build_array(v_staff_1, v_staff_2)
      )
    )
  ))->>'id')::uuid;

  select commission_amount into v_comm_1
  from public.transaction_item_staff tis
  join public.transaction_items ti on ti.id = tis.transaction_item_id
  where ti.transaction_id = v_tx_id and tis.staff_id = v_staff_1;

  select commission_amount into v_comm_2
  from public.transaction_item_staff tis
  join public.transaction_items ti on ti.id = tis.transaction_item_id
  where ti.transaction_id = v_tx_id and tis.staff_id = v_staff_2;

  assert v_comm_1 = 30000, format('Expected 30000 for primary, got %s', v_comm_1);
  assert v_comm_2 = 20000, format('Expected 20000 for assistant, got %s', v_comm_2);

  -- TEST 3: Menu 2 (Coloring bobot berbeda: 2 org = 70:30, 3 org = 34:33:33 pada Rp 30.000)
  v_tx_id := (public.create_transaction(jsonb_build_object(
    'payment_method', 'qris',
    'items', jsonb_build_array(
      jsonb_build_object(
        'product_id', v_prod_coloring,
        'quantity', 1,
        'staff_ids', jsonb_build_array(v_staff_1, v_staff_2)
      ),
      jsonb_build_object(
        'product_id', v_prod_coloring,
        'quantity', 1,
        'staff_ids', jsonb_build_array(v_staff_1, v_staff_2, v_staff_3)
      )
    )
  ))->>'id')::uuid;

  -- Cek baris pertama (2 org 70:30 dari 30.000 -> 21.000 & 9.000)
  select count(*) into v_count
  from public.transaction_item_staff tis
  join public.transaction_items ti on ti.id = tis.transaction_item_id
  where ti.transaction_id = v_tx_id
    and ((tis.staff_id = v_staff_1 and tis.commission_amount = 21000)
      or (tis.staff_id = v_staff_2 and tis.commission_amount = 9000));
  assert v_count = 2, 'Expected 70:30 split (21000 & 9000) on Menu 2';

  -- Cek baris kedua (3 org 34:33:33 dari 30.000 -> 10.200, 9.900, 9.900)
  select count(*) into v_count
  from public.transaction_item_staff tis
  join public.transaction_items ti on ti.id = tis.transaction_item_id
  where ti.transaction_id = v_tx_id
    and ((tis.staff_id = v_staff_1 and tis.commission_amount = 10200)
      or (tis.staff_id = v_staff_2 and tis.commission_amount = 9900)
      or (tis.staff_id = v_staff_3 and tis.commission_amount = 9900));
  assert v_count = 3, 'Expected 34:33:33 split (10200, 9900, 9900) on Menu 2';

  -- TEST 4: Staff ditolak mengakses get_commission_entries
  v_error_caught := false;
  begin
    perform * from public.get_commission_entries(now() - interval '1 day', now() + interval '1 day');
  exception when others then
    v_error_caught := true;
  end;
  assert v_error_caught, 'Expected staff to be rejected from get_commission_entries';

  -- TEST 5: Owner mengakses get_commission_entries & Void menghapus dari laporan
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner_id::text)::text, true);

  select count(*) into v_count
  from public.get_commission_entries(now() - interval '1 day', now() + interval '1 day');
  assert v_count = 7, format('Expected 7 commission rows, got %s', v_count);

  perform public.void_transaction(v_tx_id, 'Salah input nota');

  select count(*) into v_count
  from public.get_commission_entries(now() - interval '1 day', now() + interval '1 day');
  assert v_count = 2, format('Expected 2 commission rows after void, got %s', v_count);

  -- Cleanup
  delete from public.businesses where id = v_biz_id;
  raise notice '>>> Semua pengujian fitur komisi per menu BERHASIL!';
end;
$$;
