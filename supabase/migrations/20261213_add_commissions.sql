-- Migration: Add per-product commission & split weights, owner-only protections, and RPC updates
-- Jalankan di Supabase SQL Editor (idempotent & aman dijalankan ulang).

-- ============================================================================
-- 1. Kolom komisi & bobot per menu pada tabel public.products (TANPA default otomatis)
-- ============================================================================
alter table public.products
  add column if not exists commission_type text,
  add column if not exists commission_value numeric(15, 2),
  add column if not exists commission_split_2_primary numeric(5, 2),
  add column if not exists commission_split_2_assistant numeric(5, 2),
  add column if not exists commission_split_3_primary numeric(5, 2),
  add column if not exists commission_split_3_assistant_1 numeric(5, 2),
  add column if not exists commission_split_3_assistant_2 numeric(5, 2);

-- Bersihkan constraint lama & lepas default/not-null jika pernah menjalankan versi sebelumnya
alter table public.products drop constraint if exists products_commission_type_check;
alter table public.products drop constraint if exists products_commission_value_check;
alter table public.products drop constraint if exists products_commission_split_2_check;
alter table public.products drop constraint if exists products_commission_split_3_check;

alter table public.products
  alter column commission_type drop not null,
  alter column commission_type drop default,
  alter column commission_value drop not null,
  alter column commission_value drop default;

-- Normalisasi item yang nilai komisinya masih <= 0 menjadi NULL (status: Belum Diatur)
update public.products
set commission_type = null,
    commission_value = null
where coalesce(commission_value, 0) <= 0;

alter table public.products add constraint products_commission_type_check
  check (commission_type is null or commission_type in ('percent', 'amount'));

alter table public.products add constraint products_commission_value_check
  check (
    (commission_type is null and commission_value is null)
    or (
      commission_type is not null
      and commission_value is not null
      and commission_value > 0
      and (commission_type <> 'percent' or commission_value <= 100)
    )
  );

alter table public.products add constraint products_commission_split_2_check
  check (
    (commission_split_2_primary is null and commission_split_2_assistant is null)
    or (
      commission_split_2_primary is not null
      and commission_split_2_assistant is not null
      and commission_split_2_primary >= 0 and commission_split_2_primary <= 100
      and commission_split_2_assistant >= 0 and commission_split_2_assistant <= 100
      and (commission_split_2_primary + commission_split_2_assistant) = 100
    )
  );

alter table public.products add constraint products_commission_split_3_check
  check (
    (
      commission_split_3_primary is null
      and commission_split_3_assistant_1 is null
      and commission_split_3_assistant_2 is null
    )
    or (
      commission_split_3_primary is not null
      and commission_split_3_assistant_1 is not null
      and commission_split_3_assistant_2 is not null
      and commission_split_3_primary >= 0 and commission_split_3_primary <= 100
      and commission_split_3_assistant_1 >= 0 and commission_split_3_assistant_1 <= 100
      and commission_split_3_assistant_2 >= 0 and commission_split_3_assistant_2 <= 100
      and (
        commission_split_3_primary
        + commission_split_3_assistant_1
        + commission_split_3_assistant_2
      ) = 100
    )
  );

-- Trigger proteksi: hanya Owner (atau Superadmin) yang boleh mengisi/mengubah nilai & bobot komisi produk
create or replace function public.enforce_owner_product_commission()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and not (public.is_business_owner() or public.is_superadmin()) then
    if tg_op = 'INSERT' then
      if new.commission_type is not null
         or new.commission_value is not null
         or new.commission_split_2_primary is not null
         or new.commission_split_2_assistant is not null
         or new.commission_split_3_primary is not null
         or new.commission_split_3_assistant_1 is not null
         or new.commission_split_3_assistant_2 is not null then
        raise exception 'Hanya pemilik bisnis (owner) yang berhak mengatur nilai dan bobot komisi' using errcode = '42501';
      end if;
    elsif tg_op = 'UPDATE' then
      if new.commission_type is distinct from old.commission_type
         or new.commission_value is distinct from old.commission_value
         or new.commission_split_2_primary is distinct from old.commission_split_2_primary
         or new.commission_split_2_assistant is distinct from old.commission_split_2_assistant
         or new.commission_split_3_primary is distinct from old.commission_split_3_primary
         or new.commission_split_3_assistant_1 is distinct from old.commission_split_3_assistant_1
         or new.commission_split_3_assistant_2 is distinct from old.commission_split_3_assistant_2 then
        raise exception 'Hanya pemilik bisnis (owner) yang berhak mengubah nilai dan bobot komisi' using errcode = '42501';
      end if;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists check_owner_product_commission on public.products;
create trigger check_owner_product_commission
  before insert or update on public.products
  for each row
  execute function public.enforce_owner_product_commission();


-- ============================================================================
-- 2. Dasar perhitungan komisi pada tabel public.business_settings
-- ============================================================================
alter table public.business_settings
  add column if not exists commission_base text not null default 'gross';

alter table public.business_settings drop constraint if exists business_settings_commission_base_check;
alter table public.business_settings add constraint business_settings_commission_base_check
  check (commission_base in ('gross', 'net'));

-- Bersihkan kolom bobot global lama jika pernah dibuat sebelumnya (bobot kini melekat per produk)
alter table public.business_settings drop constraint if exists business_settings_split_2_check;
alter table public.business_settings drop constraint if exists business_settings_split_3_check;
alter table public.business_settings
  drop column if exists commission_split_2_primary,
  drop column if exists commission_split_2_assistant,
  drop column if exists commission_split_3_primary,
  drop column if exists commission_split_3_assistant_1,
  drop column if exists commission_split_3_assistant_2;


-- ============================================================================
-- 3. Kolom peran & bobot snapshot pada tabel public.transaction_item_staff
-- ============================================================================
alter table public.transaction_item_staff
  add column if not exists staff_role text not null default 'primary',
  add column if not exists share_percent numeric(5, 2) not null default 100;

alter table public.transaction_item_staff drop constraint if exists transaction_item_staff_role_check;
alter table public.transaction_item_staff add constraint transaction_item_staff_role_check
  check (staff_role in ('primary', 'assistant'));

alter table public.transaction_item_staff drop constraint if exists transaction_item_staff_share_check;
alter table public.transaction_item_staff add constraint transaction_item_staff_share_check
  check (share_percent >= 0 and share_percent <= 100);

create index if not exists transaction_item_staff_item_idx
  on public.transaction_item_staff (transaction_item_id);


-- ============================================================================
-- 4. Update RPC: create_transaction
-- - Menolak produk has_commission = true apabila nilai komisi atau bobot belum diatur.
-- - Menghitung pembagian komisi 1-3 orang memakai bobot spesifik produk tersebut.
-- - Menyimpan snapshot komisi presisi 2 desimal (tanpa pembulatan paksa ke bilangan bulat).
-- ============================================================================
create or replace function public.create_transaction(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller_id uuid;
  v_business_id uuid;

  -- Customer
  v_cust_id uuid;
  v_cust_name text;
  v_cust_phone text;

  -- Items payload & loop
  v_items_json jsonb;
  v_item_count integer;
  v_item jsonb;
  v_p_id uuid;
  v_qty numeric;
  v_prod record;

  -- Financial accumulator
  v_subtotal numeric(15, 2) := 0;
  v_item_disc_total numeric(15, 2) := 0;
  v_subtotal_after_item numeric(15, 2) := 0;

  v_disc_type text;
  v_disc_val numeric;
  v_disc_amt numeric;
  v_gross numeric;
  v_after_item numeric;

  -- Arrays untuk menyimpan hasil hitung tiap baris sebelum insert
  v_prod_ids uuid[] := '{}';
  v_prod_names text[] := '{}';
  v_prod_types text[] := '{}';
  v_units text[] := '{}';
  v_unit_prices numeric[] := '{}';
  v_cost_prices numeric[] := '{}';
  v_qtys numeric[] := '{}';
  v_grosses numeric[] := '{}';
  v_item_disc_types text[] := '{}';
  v_item_disc_values numeric[] := '{}';
  v_item_disc_amounts numeric[] := '{}';
  v_after_items numeric[] := '{}';
  v_order_disc_shares numeric[] := '{}';
  v_line_totals numeric[] := '{}';
  v_has_commissions boolean[] := '{}';
  v_comm_types text[] := '{}';
  v_comm_values numeric[] := '{}';
  v_split_2_p numeric[] := '{}';
  v_split_2_a numeric[] := '{}';
  v_split_3_p numeric[] := '{}';
  v_split_3_a1 numeric[] := '{}';
  v_split_3_a2 numeric[] := '{}';
  v_item_staff_jsons jsonb[] := '{}';

  -- Order-level discount
  v_order_disc_type text;
  v_order_disc_val numeric;
  v_order_disc_amt numeric := 0;
  v_allocated_share_sum numeric := 0;
  v_share numeric;

  -- Settings (Tax & Commission Base)
  v_tax_enabled boolean := false;
  v_tax_rate numeric(5, 2) := 10;
  v_commission_base text := 'gross';

  v_tax_rate_snapshot numeric(5, 2) := 0;
  v_tax_amount numeric(15, 2) := 0;
  v_taxable numeric(15, 2) := 0;
  v_total numeric(15, 2) := 0;

  -- Payment
  v_pay_method text;
  v_amount_paid numeric(15, 2);
  v_change_amount numeric(15, 2) := 0;

  -- Database records
  v_invoice_no text;
  v_tx_id uuid;
  v_item_id uuid;

  -- Staff & commission calculation per item
  v_staff_arr jsonb;
  v_staff_len integer;
  v_valid_staff_ids uuid[];
  v_valid_staff_names text[];
  v_valid_staff_count integer;
  v_s_id uuid;
  v_staff_name text;
  v_staff_role text;
  v_share_pct numeric(5, 2);
  v_comm_base_amount numeric;
  v_comm_pool numeric;
  v_comm_amt numeric(15, 2);
  v_snap_comm_type text;
  v_snap_comm_rate numeric;

  v_result jsonb;
  i integer;
  j integer;
  k integer;
begin
  -- 1. Verifikasi caller
  v_caller_id := auth.uid();
  if v_caller_id is null then
    raise exception 'Unauthorized: Pengguna belum terautentikasi' using errcode = '42501';
  end if;

  select business_id into v_business_id
  from public.profiles
  where id = v_caller_id and deleted_at is null and is_active = true;

  if v_business_id is null then
    raise exception 'Profil pengguna tidak valid atau tidak memiliki bisnis aktif' using errcode = '42501';
  end if;

  -- 2. Validasi daftar item
  v_items_json := payload->'items';
  if v_items_json is null or jsonb_typeof(v_items_json) <> 'array' or jsonb_array_length(v_items_json) = 0 then
    raise exception 'Daftar item transaksi tidak boleh kosong' using errcode = '22000';
  end if;

  v_item_count := jsonb_array_length(v_items_json);

  -- 3. Validasi pelanggan (jika disertakan)
  if payload->>'customer_id' is not null and trim(payload->>'customer_id') <> '' then
    v_cust_id := (payload->>'customer_id')::uuid;
    select name, phone_number into v_cust_name, v_cust_phone
    from public.customers
    where id = v_cust_id and business_id = v_business_id and deleted_at is null;

    if not found then
      raise exception 'Pelanggan tidak ditemukan atau tidak aktif pada bisnis ini' using errcode = '22000';
    end if;
  end if;

  -- 4. Loop verifikasi produk, lock stok, validasi konfigurasi komisi, hitung harga & diskon item
  for i in 0 .. v_item_count - 1 loop
    v_item := v_items_json->i;
    v_p_id := (v_item->>'product_id')::uuid;
    v_qty := coalesce((v_item->>'quantity')::numeric, 0);

    if v_qty <= 0 then
      raise exception 'Kuantitas item harus lebih besar dari 0' using errcode = '22000';
    end if;

    select
      name, type, unit, selling_price, cost_price, track_stock, stock,
      has_commission, commission_type, commission_value,
      commission_split_2_primary, commission_split_2_assistant,
      commission_split_3_primary, commission_split_3_assistant_1, commission_split_3_assistant_2,
      is_active, deleted_at
    into v_prod
    from public.products
    where id = v_p_id and business_id = v_business_id
    for update;

    if not found then
      raise exception 'Produk dengan ID % tidak ditemukan pada bisnis ini', v_p_id using errcode = '22000';
    end if;

    if v_prod.deleted_at is not null or v_prod.is_active = false then
      raise exception 'Produk "%" sudah tidak aktif atau telah dihapus', v_prod.name using errcode = '22000';
    end if;

    -- Guardrail: jika produk berkomisi, wajib sudah lengkap besaran & bobot pembagiannya
    if coalesce(v_prod.has_commission, false) = true then
      if v_prod.commission_type is null
         or coalesce(v_prod.commission_value, 0) <= 0
         or v_prod.commission_split_2_primary is null
         or v_prod.commission_split_2_assistant is null
         or v_prod.commission_split_3_primary is null
         or v_prod.commission_split_3_assistant_1 is null
         or v_prod.commission_split_3_assistant_2 is null then
        raise exception 'Komisi dan bobot pembagian untuk "%" belum diatur di menu Komisi', v_prod.name using errcode = '22000';
      end if;
    end if;

    -- Validasi dan kurangi stok untuk barang fisik bertrack_stock
    if v_prod.type = 'product' and v_prod.track_stock = true then
      if v_prod.stock < v_qty then
        raise exception 'Stok tidak mencukupi untuk produk "%": sisa %, diminta %', v_prod.name, v_prod.stock, v_qty using errcode = '22000';
      end if;

      update public.products
      set stock = stock - v_qty
      where id = v_p_id;
    end if;

    -- Hitung harga kotor (gross)
    v_gross := round(v_prod.selling_price * v_qty, 0);
    v_subtotal := v_subtotal + v_gross;

    -- Hitung diskon item
    v_disc_type := v_item->>'discount_type';
    v_disc_val := coalesce((v_item->>'discount_value')::numeric, 0);

    if v_disc_type = 'percent' then
      if v_disc_val < 0 or v_disc_val > 100 then
        raise exception 'Diskon persen item harus antara 0 dan 100' using errcode = '22000';
      end if;
      v_disc_amt := round(v_gross * (v_disc_val / 100.0), 0);
    elsif v_disc_type = 'amount' then
      if v_disc_val < 0 then
        raise exception 'Nominal diskon item tidak boleh negatif' using errcode = '22000';
      end if;
      if v_disc_val > v_gross then
        raise exception 'Diskon item (Rp %) tidak boleh melebihi total harga item (Rp %)', v_disc_val, v_gross using errcode = '22000';
      end if;
      v_disc_amt := round(v_disc_val, 0);
    else
      v_disc_type := null;
      v_disc_val := 0;
      v_disc_amt := 0;
    end if;

    v_after_item := v_gross - v_disc_amt;
    v_item_disc_total := v_item_disc_total + v_disc_amt;
    v_subtotal_after_item := v_subtotal_after_item + v_after_item;

    -- Kumpulkan data baris
    v_prod_ids := array_append(v_prod_ids, v_p_id);
    v_prod_names := array_append(v_prod_names, v_prod.name);
    v_prod_types := array_append(v_prod_types, v_prod.type);
    v_units := array_append(v_units, coalesce(v_prod.unit, 'pcs'));
    v_unit_prices := array_append(v_unit_prices, v_prod.selling_price);
    v_cost_prices := array_append(v_cost_prices, v_prod.cost_price);
    v_qtys := array_append(v_qtys, v_qty);
    v_grosses := array_append(v_grosses, v_gross);
    v_item_disc_types := array_append(v_item_disc_types, v_disc_type);
    v_item_disc_values := array_append(v_item_disc_values, v_disc_val);
    v_item_disc_amounts := array_append(v_item_disc_amounts, v_disc_amt);
    v_after_items := array_append(v_after_items, v_after_item);
    v_has_commissions := array_append(v_has_commissions, coalesce(v_prod.has_commission, false));
    v_comm_types := array_append(v_comm_types, coalesce(v_prod.commission_type, 'percent'));
    v_comm_values := array_append(v_comm_values, coalesce(v_prod.commission_value, 0));
    v_split_2_p := array_append(v_split_2_p, coalesce(v_prod.commission_split_2_primary, 100));
    v_split_2_a := array_append(v_split_2_a, coalesce(v_prod.commission_split_2_assistant, 0));
    v_split_3_p := array_append(v_split_3_p, coalesce(v_prod.commission_split_3_primary, 100));
    v_split_3_a1 := array_append(v_split_3_a1, coalesce(v_prod.commission_split_3_assistant_1, 0));
    v_split_3_a2 := array_append(v_split_3_a2, coalesce(v_prod.commission_split_3_assistant_2, 0));
    v_item_staff_jsons := array_append(v_item_staff_jsons, v_item->'staff_ids');
  end loop;

  -- 5. Hitung diskon tingkat transaksi (order-level)
  v_order_disc_type := payload->>'discount_type';
  v_order_disc_val := coalesce((payload->>'discount_value')::numeric, 0);

  if v_order_disc_type = 'percent' then
    if v_order_disc_val < 0 or v_order_disc_val > 100 then
      raise exception 'Diskon persen transaksi harus antara 0 dan 100' using errcode = '22000';
    end if;
    v_order_disc_amt := round(v_subtotal_after_item * (v_order_disc_val / 100.0), 0);
  elsif v_order_disc_type = 'amount' then
    if v_order_disc_val < 0 then
      raise exception 'Nominal diskon transaksi tidak boleh negatif' using errcode = '22000';
    end if;
    if v_order_disc_val > v_subtotal_after_item then
      raise exception 'Diskon transaksi (Rp %) tidak boleh melebihi subtotal setelah diskon item (Rp %)', v_order_disc_val, v_subtotal_after_item using errcode = '22000';
    end if;
    v_order_disc_amt := round(v_order_disc_val, 0);
  else
    v_order_disc_type := null;
    v_order_disc_val := 0;
    v_order_disc_amt := 0;
  end if;

  -- 6. Alokasi proporsional diskon transaksi ke setiap baris
  v_allocated_share_sum := 0;
  for i in 1 .. v_item_count loop
    if i < v_item_count then
      if v_subtotal_after_item > 0 and v_order_disc_amt > 0 then
        v_share := round(v_order_disc_amt * (v_after_items[i] / v_subtotal_after_item), 0);
      else
        v_share := 0;
      end if;
      v_allocated_share_sum := v_allocated_share_sum + v_share;
    else
      v_share := v_order_disc_amt - v_allocated_share_sum;
    end if;

    v_order_disc_shares := array_append(v_order_disc_shares, v_share);
    v_line_totals := array_append(v_line_totals, v_after_items[i] - v_share);
  end loop;

  -- 7. Baca konfigurasi PPN & Dasar Komisi server-side dari business_settings
  select tax_enabled, tax_rate, commission_base
  into v_tax_enabled, v_tax_rate, v_commission_base
  from public.business_settings
  where business_id = v_business_id;

  if not found then
    v_tax_enabled := false;
    v_tax_rate := 10;
    v_commission_base := 'gross';
  end if;

  v_taxable := v_subtotal_after_item - v_order_disc_amt;

  if v_tax_enabled = true then
    v_tax_rate_snapshot := v_tax_rate;
    v_tax_amount := round(v_taxable * (v_tax_rate / 100.0), 0);
  else
    v_tax_rate_snapshot := 0;
    v_tax_amount := 0;
  end if;

  v_total := v_taxable + v_tax_amount;

  -- 8. Validasi Pembayaran
  v_pay_method := payload->>'payment_method';
  if v_pay_method not in ('cash', 'qris', 'card') then
    raise exception 'Metode pembayaran tidak valid: %', v_pay_method using errcode = '22000';
  end if;

  v_amount_paid := coalesce((payload->>'amount_paid')::numeric, 0);

  if v_pay_method = 'cash' then
    if v_amount_paid < v_total then
      raise exception 'Nominal pembayaran tunai (Rp %) kurang dari total tagihan (Rp %)', v_amount_paid, v_total using errcode = '22000';
    end if;
    v_change_amount := v_amount_paid - v_total;
  else
    v_amount_paid := v_total;
    v_change_amount := 0;
  end if;

  -- 9. Buat nomor invoice race-safe
  v_invoice_no := public.generate_invoice_no(v_business_id);

  -- 10. Insert header transaksi
  insert into public.transactions (
    business_id,
    invoice_no,
    customer_id,
    customer_name_snapshot,
    customer_phone_snapshot,
    transaction_date,
    subtotal,
    item_discount_total,
    discount_type,
    discount_value,
    discount_amount,
    tax_rate_snapshot,
    tax_amount,
    total,
    payment_method,
    amount_paid,
    change_amount,
    status,
    created_by
  ) values (
    v_business_id,
    v_invoice_no,
    v_cust_id,
    v_cust_name,
    v_cust_phone,
    now(),
    v_subtotal,
    v_item_disc_total,
    v_order_disc_type,
    v_order_disc_val,
    v_order_disc_amt,
    v_tax_rate_snapshot,
    v_tax_amount,
    v_total,
    v_pay_method,
    v_amount_paid,
    v_change_amount,
    'completed',
    v_caller_id
  ) returning id into v_tx_id;

  -- 11. Insert item transaksi & hitung snapshot komisi berdasarkan bobot produk
  for i in 1 .. v_item_count loop
    insert into public.transaction_items (
      transaction_id,
      business_id,
      product_id,
      product_name,
      product_type,
      unit,
      unit_price,
      cost_price,
      quantity,
      discount_type,
      discount_value,
      discount_amount,
      order_discount_share,
      line_total,
      has_commission
    ) values (
      v_tx_id,
      v_business_id,
      v_prod_ids[i],
      v_prod_names[i],
      v_prod_types[i],
      v_units[i],
      v_unit_prices[i],
      v_cost_prices[i],
      v_qtys[i],
      v_item_disc_types[i],
      v_item_disc_values[i],
      v_item_disc_amounts[i],
      v_order_disc_shares[i],
      v_line_totals[i],
      v_has_commissions[i]
    ) returning id into v_item_id;

    -- Validasi daftar staf pelaksana (maksimal 3 berbeda per item)
    v_staff_arr := v_item_staff_jsons[i];
    v_valid_staff_ids := '{}';
    v_valid_staff_names := '{}';

    if v_staff_arr is not null and jsonb_typeof(v_staff_arr) = 'array' then
      v_staff_len := jsonb_array_length(v_staff_arr);
      if v_staff_len > 3 then
        raise exception 'Maksimal 3 staf pelaksana per item' using errcode = '22000';
      end if;

      for j in 0 .. v_staff_len - 1 loop
        if nullif(trim(coalesce(v_staff_arr->>j, '')), '') is not null then
          v_s_id := (v_staff_arr->>j)::uuid;

          if v_s_id = any(v_valid_staff_ids) then
            raise exception 'Staf yang sama tidak boleh dipilih lebih dari sekali pada satu item' using errcode = '22000';
          end if;

          select full_name into v_staff_name
          from public.profiles
          where id = v_s_id
            and business_id = v_business_id
            and deleted_at is null
            and is_active = true;

          if not found then
            raise exception 'Staf dengan ID % tidak ditemukan atau bukan bagian dari bisnis ini', v_s_id using errcode = '22000';
          end if;

          v_valid_staff_ids := array_append(v_valid_staff_ids, v_s_id);
          v_valid_staff_names := array_append(v_valid_staff_names, v_staff_name);
        end if;
      end loop;
    end if;

    v_valid_staff_count := coalesce(array_length(v_valid_staff_ids, 1), 0);

    if v_valid_staff_count > 0 then
      v_comm_pool := 0;
      v_snap_comm_type := null;
      v_snap_comm_rate := null;

      if v_has_commissions[i] = true and v_comm_values[i] > 0 then
        v_snap_comm_type := v_comm_types[i];
        v_snap_comm_rate := v_comm_values[i];

        if v_comm_types[i] = 'percent' then
          v_comm_base_amount := case
            when v_commission_base = 'net' then v_line_totals[i]
            else v_grosses[i]
          end;
          v_comm_pool := v_comm_base_amount * (v_comm_values[i] / 100.0);
        else
          v_comm_pool := v_comm_values[i] * v_qtys[i];
        end if;
      end if;

      for k in 1 .. v_valid_staff_count loop
        v_staff_role := case when k = 1 then 'primary' else 'assistant' end;

        if v_valid_staff_count = 1 then
          v_share_pct := 100;
        elsif v_valid_staff_count = 2 then
          v_share_pct := case when k = 1 then v_split_2_p[i] else v_split_2_a[i] end;
        else
          v_share_pct := case
            when k = 1 then v_split_3_p[i]
            when k = 2 then v_split_3_a1[i]
            else v_split_3_a2[i]
          end;
        end if;

        if v_comm_pool > 0 then
          v_comm_amt := round((v_comm_pool * (v_share_pct / 100.0))::numeric, 2);
        else
          v_comm_amt := 0;
        end if;

        insert into public.transaction_item_staff (
          transaction_item_id,
          business_id,
          staff_id,
          staff_name_snapshot,
          staff_role,
          share_percent,
          commission_type,
          commission_rate,
          commission_amount
        ) values (
          v_item_id,
          v_business_id,
          v_valid_staff_ids[k],
          v_valid_staff_names[k],
          v_staff_role,
          v_share_pct,
          v_snap_comm_type,
          v_snap_comm_rate,
          v_comm_amt
        );
      end loop;
    end if;
  end loop;

  -- 12. Return data transaksi yang dibuat
  select jsonb_build_object(
    'id', t.id,
    'invoice_no', t.invoice_no,
    'business_id', t.business_id,
    'customer_id', t.customer_id,
    'customer_name_snapshot', t.customer_name_snapshot,
    'customer_phone_snapshot', t.customer_phone_snapshot,
    'transaction_date', t.transaction_date,
    'subtotal', t.subtotal,
    'item_discount_total', t.item_discount_total,
    'discount_type', t.discount_type,
    'discount_value', t.discount_value,
    'discount_amount', t.discount_amount,
    'tax_rate_snapshot', t.tax_rate_snapshot,
    'tax_amount', t.tax_amount,
    'total', t.total,
    'payment_method', t.payment_method,
    'amount_paid', t.amount_paid,
    'change_amount', t.change_amount,
    'status', t.status,
    'created_by', t.created_by,
    'created_at', t.created_at
  ) into v_result
  from public.transactions t
  where t.id = v_tx_id;

  return v_result;
end;
$$;

revoke all on function public.create_transaction(jsonb) from public;
grant execute on function public.create_transaction(jsonb) to authenticated;


-- ============================================================================
-- 5. RPC Khusus Owner: get_commission_entries
-- ============================================================================
create or replace function public.get_commission_entries(
  p_start_date timestamptz,
  p_end_date timestamptz
)
returns table (
  id uuid,
  transaction_id uuid,
  invoice_no text,
  transaction_date timestamptz,
  transaction_item_id uuid,
  product_name text,
  product_type text,
  quantity numeric(12, 2),
  unit_price numeric(15, 2),
  line_total numeric(15, 2),
  staff_id uuid,
  staff_name_snapshot text,
  staff_role text,
  share_percent numeric(5, 2),
  commission_type text,
  commission_rate numeric,
  commission_amount numeric(15, 2)
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller_id uuid;
  v_business_id uuid;
  v_role text;
begin
  v_caller_id := auth.uid();
  if v_caller_id is null then
    raise exception 'Unauthorized: Pengguna belum terautentikasi' using errcode = '42501';
  end if;

  select p.business_id, p.role into v_business_id, v_role
  from public.profiles p
  where p.id = v_caller_id and p.deleted_at is null and p.is_active = true;

  if v_role is null or v_role not in ('owner', 'superadmin') then
    raise exception 'Hanya pemilik bisnis (owner) yang berhak mengakses laporan komisi' using errcode = '42501';
  end if;

  if v_business_id is null then
    raise exception 'Bisnis aktif tidak ditemukan pada akun ini' using errcode = '42501';
  end if;

  return query
  select
    tis.id,
    t.id as transaction_id,
    t.invoice_no,
    t.transaction_date,
    ti.id as transaction_item_id,
    ti.product_name,
    ti.product_type,
    ti.quantity,
    ti.unit_price,
    ti.line_total,
    tis.staff_id,
    tis.staff_name_snapshot,
    tis.staff_role,
    tis.share_percent,
    tis.commission_type,
    tis.commission_rate,
    tis.commission_amount
  from public.transaction_item_staff tis
  join public.transaction_items ti on ti.id = tis.transaction_item_id
  join public.transactions t on t.id = ti.transaction_id
  where t.business_id = v_business_id
    and t.status = 'completed'
    and t.transaction_date >= p_start_date
    and t.transaction_date <= p_end_date
    and ti.has_commission = true
    and coalesce(tis.commission_amount, 0) > 0
  order by t.transaction_date desc, t.invoice_no desc, tis.created_at asc;
end;
$$;

revoke all on function public.get_commission_entries(timestamptz, timestamptz) from public;
grant execute on function public.get_commission_entries(timestamptz, timestamptz) to authenticated;
