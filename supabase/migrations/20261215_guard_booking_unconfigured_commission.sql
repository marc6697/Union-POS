-- ============================================================================
-- Guardrail Booking untuk Menu Berkomisi yang Belum Diatur Bobotnya
-- Migration: 20261215_guard_booking_unconfigured_commission.sql
--
-- Tujuan:
-- 1. RPC save_booking: menolak penyimpanan jadwal treatment apabila terdapat
--    layanan dengan has_commission = true namun besaran komisi atau bobot
--    pembagian 2/3 orangnya masih NULL (Belum Diatur di menu Komisi).
-- 2. RPC get_public_booking_page: menyembunyikan produk/layanan publik yang
--    has_commission = true tetapi pengaturan komisinya belum lengkap agar
--    pelanggan publik tidak mem-booking menu yang belum siap ditransaksikan.
-- ============================================================================

-- 1. Perbarui RPC save_booking(payload jsonb)
create or replace function public.save_booking(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller_id uuid;
  v_business_id uuid;
  v_booking_id uuid;
  v_existing public.bookings%rowtype;

  v_booking_date date;
  v_slot_str text;
  v_slot_time time;
  v_notes text;

  v_customer_id uuid;
  v_input_name text;
  v_input_phone text;
  v_norm_phone text;
  v_cust record;

  v_items_json jsonb;
  v_item jsonb;
  v_item_count integer;
  v_p_id uuid;
  v_qty integer;
  v_prod record;
  v_existing_idx integer;

  v_item_prod_ids uuid[] := array[]::uuid[];
  v_item_names text[] := array[]::text[];
  v_item_prices numeric(15, 2)[] := array[]::numeric(15, 2)[];
  v_item_qtys integer[] := array[]::integer[];

  v_quota integer;
  v_booked_count integer;
  v_result jsonb;
begin
  -- 1. Autentikasi & validasi fitur tenant
  v_caller_id := auth.uid();
  if v_caller_id is null then
    raise exception 'Tidak terautentikasi' using errcode = '42501';
  end if;

  select business_id
  into v_business_id
  from public.profiles
  where id = v_caller_id
    and role in ('owner', 'staff')
    and is_active = true
    and deleted_at is null;

  if v_business_id is null then
    raise exception 'Profil pengguna tidak valid atau tidak memiliki akses bisnis' using errcode = '42501';
  end if;

  if not public.booking_feature_active(v_business_id) then
    raise exception 'Fitur Online Booking & Jadwal Treatment tidak aktif untuk bisnis ini' using errcode = '42501';
  end if;

  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'Payload jadwal booking tidak valid' using errcode = '22000';
  end if;

  -- 2. Validasi booking_id (jika mode ubah), tanggal, slot jam, dan catatan
  if nullif(trim(coalesce(payload ->> 'booking_id', '')), '') is not null then
    v_booking_id := (payload ->> 'booking_id')::uuid;

    select * into v_existing
    from public.bookings
    where id = v_booking_id
      and business_id = v_business_id
    for update;

    if not found then
      raise exception 'Jadwal booking tidak ditemukan pada bisnis ini' using errcode = '22000';
    end if;

    if v_existing.status <> 'confirmed' then
      raise exception 'Hanya jadwal berstatus Terjadwal yang dapat diubah' using errcode = '22000';
    end if;
  end if;

  if nullif(trim(coalesce(payload ->> 'booking_date', '')), '') is null then
    raise exception 'Tanggal booking wajib diisi' using errcode = '22000';
  end if;
  v_booking_date := (payload ->> 'booking_date')::date;

  v_slot_str := trim(coalesce(payload ->> 'slot_time', ''));
  if v_slot_str !~ '^([01][0-9]|2[0-3]):00(:00)?$' then
    raise exception 'Format slot jam tidak valid (harus jam bulat HH:00)' using errcode = '22000';
  end if;
  v_slot_time := v_slot_str::time;

  v_notes := nullif(trim(coalesce(payload ->> 'notes', '')), '');
  if v_notes is not null and char_length(v_notes) > 500 then
    raise exception 'Catatan maksimal 500 karakter' using errcode = '22000';
  end if;

  -- 3. Validasi daftar treatment (wajib Jasa aktif milik bisnis ini & komisi lengkap bila berkomisi)
  v_items_json := payload -> 'items';
  if v_items_json is null or jsonb_typeof(v_items_json) <> 'array' or jsonb_array_length(v_items_json) = 0 then
    raise exception 'Minimal pilih 1 layanan (treatment)' using errcode = '22000';
  end if;

  v_item_count := jsonb_array_length(v_items_json);
  for i in 0 .. v_item_count - 1 loop
    v_item := v_items_json -> i;
    if nullif(trim(coalesce(v_item ->> 'product_id', '')), '') is null then
      raise exception 'ID layanan pada daftar treatment tidak valid' using errcode = '22000';
    end if;

    v_p_id := (v_item ->> 'product_id')::uuid;
    v_qty := coalesce((v_item ->> 'quantity')::integer, 1);

    if v_qty < 1 or v_qty > 99 then
      raise exception 'Kuantitas layanan harus antara 1 sampai 99' using errcode = '22000';
    end if;

    select
      id,
      name,
      type,
      selling_price,
      is_active,
      deleted_at,
      has_commission,
      commission_type,
      commission_value,
      commission_split_2_primary,
      commission_split_2_assistant,
      commission_split_3_primary,
      commission_split_3_assistant_1,
      commission_split_3_assistant_2
    into v_prod
    from public.products
    where id = v_p_id
      and business_id = v_business_id;

    if not found then
      raise exception 'Layanan tidak ditemukan pada bisnis ini' using errcode = '22000';
    end if;

    if v_prod.deleted_at is not null or v_prod.is_active = false then
      raise exception 'Layanan "%" sudah tidak aktif atau telah dihapus', v_prod.name using errcode = '22000';
    end if;

    if v_prod.type <> 'service' then
      raise exception 'Hanya item bertipe Jasa yang dapat dimasukkan ke jadwal treatment ("%" adalah Barang)', v_prod.name using errcode = '22000';
    end if;

    -- Guardrail: jika layanan berkomisi, wajib sudah lengkap besaran & bobot pembagiannya
    if coalesce(v_prod.has_commission, false) = true then
      if v_prod.commission_type is null
         or coalesce(v_prod.commission_value, 0) <= 0
         or v_prod.commission_split_2_primary is null
         or v_prod.commission_split_2_assistant is null
         or v_prod.commission_split_3_primary is null
         or v_prod.commission_split_3_assistant_1 is null
         or v_prod.commission_split_3_assistant_2 is null then
        raise exception 'Komisi dan bobot pembagian untuk layanan "%" belum diatur di menu Komisi', v_prod.name using errcode = '22000';
      end if;
    end if;

    -- Gabungkan kuantitas bila produk yang sama dikirim lebih dari sekali
    v_existing_idx := array_position(v_item_prod_ids, v_p_id);
    if v_existing_idx is not null then
      if v_item_qtys[v_existing_idx] + v_qty > 99 then
        raise exception 'Total kuantitas layanan "%" melebihi batas 99', v_prod.name using errcode = '22000';
      end if;
      v_item_qtys[v_existing_idx] := v_item_qtys[v_existing_idx] + v_qty;
    else
      v_item_prod_ids := array_append(v_item_prod_ids, v_p_id);
      v_item_names := array_append(v_item_names, v_prod.name);
      v_item_prices := array_append(v_item_prices, v_prod.selling_price);
      v_item_qtys := array_append(v_item_qtys, v_qty);
    end if;
  end loop;

  -- 4. Kunci slot target dengan advisory lock transaksi untuk mencegah race condition kuota (AC-18)
  perform pg_advisory_xact_lock(
    hashtext('union_pos_booking_slot'),
    hashtext(v_business_id::text || ':' || v_booking_date::text || ':' || to_char(v_slot_time, 'HH24:MI'))
  );

  select coalesce(bs.booking_slot_quota, 1)
  into v_quota
  from public.business_settings bs
  where bs.business_id = v_business_id;

  if not found then
    v_quota := 1;
  end if;

  select count(*)::integer
  into v_booked_count
  from public.bookings b
  where b.business_id = v_business_id
    and b.booking_date = v_booking_date
    and b.slot_time = v_slot_time
    and b.status in ('confirmed', 'completed')
    and (v_booking_id is null or b.id <> v_booking_id);

  if v_booked_count >= v_quota then
    raise exception 'Kuota jadwal pada % jam % sudah penuh (%/%)',
      to_char(v_booking_date, 'DD-MM-YYYY'),
      to_char(v_slot_time, 'HH24:MI'),
      v_booked_count,
      v_quota
      using errcode = '22000';
  end if;

  -- 5. Resolusi Pelanggan Anti-Duplikat per Tenant (AC-16)
  v_input_name := nullif(trim(coalesce(payload ->> 'customer_name', '')), '');
  v_input_phone := trim(coalesce(payload ->> 'customer_phone', ''));

  if nullif(trim(coalesce(payload ->> 'customer_id', '')), '') is not null then
    v_customer_id := (payload ->> 'customer_id')::uuid;

    select id, name, phone_number
    into v_cust
    from public.customers
    where id = v_customer_id
      and business_id = v_business_id
      and deleted_at is null;

    if not found then
      raise exception 'Pelanggan yang dipilih tidak ditemukan pada bisnis ini' using errcode = '22000';
    end if;
  else
    v_norm_phone := public.normalize_phone(v_input_phone);
    if v_norm_phone !~ '^[0-9]{9,15}$' then
      raise exception 'Nomor telepon pelanggan wajib diisi (9-15 digit)' using errcode = '22000';
    end if;

    select id, name, phone_number
    into v_cust
    from public.customers
    where business_id = v_business_id
      and deleted_at is null
      and public.normalize_phone(phone_number) = v_norm_phone
    order by is_active desc, created_at asc
    limit 1;

    if not found then
      if v_input_name is null then
        raise exception 'Nomor % belum terdaftar. Masukkan Nama Pelanggan untuk mendaftarkan pelanggan baru.', v_norm_phone using errcode = '22000';
      end if;

      insert into public.customers (
        business_id,
        created_by,
        name,
        phone_number,
        is_active
      ) values (
        v_business_id,
        v_caller_id,
        v_input_name,
        v_norm_phone,
        true
      )
      returning id, name, phone_number
      into v_cust;
    end if;
  end if;

  -- 6. Simpan header booking & ganti daftar item secara atomik
  if v_booking_id is null then
    insert into public.bookings (
      business_id,
      customer_id,
      customer_name_snapshot,
      customer_phone_snapshot,
      booking_date,
      slot_time,
      status,
      notes,
      created_by
    ) values (
      v_business_id,
      v_cust.id,
      coalesce(v_input_name, v_cust.name),
      coalesce(nullif(public.normalize_phone(v_input_phone), ''), public.normalize_phone(v_cust.phone_number), v_cust.phone_number),
      v_booking_date,
      v_slot_time,
      'confirmed',
      v_notes,
      v_caller_id
    )
    returning id into v_booking_id;
  else
    update public.bookings
    set customer_id = v_cust.id,
        customer_name_snapshot = coalesce(v_input_name, v_cust.name),
        customer_phone_snapshot = coalesce(nullif(public.normalize_phone(v_input_phone), ''), public.normalize_phone(v_cust.phone_number), v_cust.phone_number),
        booking_date = v_booking_date,
        slot_time = v_slot_time,
        notes = v_notes,
        updated_at = now()
    where id = v_booking_id
      and business_id = v_business_id;

    delete from public.booking_items
    where booking_id = v_booking_id;
  end if;

  for i in 1 .. coalesce(array_length(v_item_prod_ids, 1), 0) loop
    insert into public.booking_items (
      booking_id,
      product_id,
      product_name_snapshot,
      price_snapshot,
      quantity
    ) values (
      v_booking_id,
      v_item_prod_ids[i],
      v_item_names[i],
      v_item_prices[i],
      v_item_qtys[i]
    );
  end loop;

  -- 7. Kembalikan data booking lengkap beserta items
  select jsonb_build_object(
    'id', b.id,
    'business_id', b.business_id,
    'customer_id', b.customer_id,
    'customer_name_snapshot', b.customer_name_snapshot,
    'customer_phone_snapshot', b.customer_phone_snapshot,
    'booking_date', to_char(b.booking_date, 'YYYY-MM-DD'),
    'slot_time', to_char(b.slot_time, 'HH24:MI'),
    'status', b.status,
    'notes', b.notes,
    'created_by', b.created_by,
    'created_at', b.created_at,
    'updated_at', b.updated_at,
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', bi.id,
          'booking_id', bi.booking_id,
          'product_id', bi.product_id,
          'product_name_snapshot', bi.product_name_snapshot,
          'price_snapshot', bi.price_snapshot,
          'quantity', bi.quantity
        )
        order by bi.created_at asc, bi.id asc
      )
      from public.booking_items bi
      where bi.booking_id = b.id
    ), '[]'::jsonb)
  )
  into v_result
  from public.bookings b
  where b.id = v_booking_id;

  return v_result;
end;
$$;

revoke all on function public.save_booking(jsonb) from public;
grant execute on function public.save_booking(jsonb) to authenticated;


-- 2. Perbarui RPC get_public_booking_page(p_slug text)
create or replace function public.get_public_booking_page(p_slug text)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_clean_slug text;
  v_biz record;
  v_now_wib timestamp;
  v_today_wib date;
  v_items jsonb;
  v_closed_dates jsonb;
begin
  v_clean_slug := lower(trim(coalesce(p_slug, '')));
  if v_clean_slug = '' then
    return null;
  end if;

  select
    b.id as business_id,
    b.business_name,
    bs.booking_accepting,
    bs.booking_closed_message,
    bs.booking_whatsapp_number,
    bs.booking_message_template,
    bs.booking_slot_quota,
    bs.booking_max_days_ahead,
    bs.booking_operating_hours,
    bs.tax_enabled
  into v_biz
  from public.business_settings bs
  join public.businesses b on b.id = bs.business_id
  where bs.public_booking_slug is not null
    and lower(bs.public_booking_slug) = v_clean_slug
    and bs.public_booking_enabled = true
    and b.booking_feature_enabled = true
    and b.status = 'active'
    and b.deleted_at is null;

  -- Respons identik (null) untuk slug tidak ada / bisnis nonaktif / modul mati / halaman mati (AC-02)
  if not found then
    return null;
  end if;

  v_now_wib := now() at time zone 'Asia/Jakarta';
  v_today_wib := v_now_wib::date;

  -- Hanya mengekspos item publik yang aktif & sudah lengkap pengaturan komisinya (bila berkomisi)
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', p.id,
      'name', p.name,
      'type', p.type,
      'unit', p.unit,
      'selling_price', p.selling_price
    )
    order by p.type desc, p.name asc
  ), '[]'::jsonb)
  into v_items
  from public.products p
  where p.business_id = v_biz.business_id
    and p.is_public = true
    and p.is_active = true
    and p.deleted_at is null
    and (
      coalesce(p.has_commission, false) = false
      or (
        p.commission_type in ('percent', 'amount')
        and coalesce(p.commission_value, 0) > 0
        and p.commission_split_2_primary is not null
        and p.commission_split_2_assistant is not null
        and p.commission_split_3_primary is not null
        and p.commission_split_3_assistant_1 is not null
        and p.commission_split_3_assistant_2 is not null
      )
    );

  select coalesce(jsonb_agg(
    to_char(cd.closed_date, 'YYYY-MM-DD')
    order by cd.closed_date asc
  ), '[]'::jsonb)
  into v_closed_dates
  from public.booking_closed_dates cd
  where cd.business_id = v_biz.business_id
    and cd.closed_date >= v_today_wib
    and cd.closed_date <= (v_today_wib + v_biz.booking_max_days_ahead);

  return jsonb_build_object(
    'business_name', v_biz.business_name,
    'booking_accepting', v_biz.booking_accepting,
    'booking_closed_message', v_biz.booking_closed_message,
    'booking_whatsapp_number', v_biz.booking_whatsapp_number,
    'booking_message_template', v_biz.booking_message_template,
    'booking_slot_quota', v_biz.booking_slot_quota,
    'booking_max_days_ahead', v_biz.booking_max_days_ahead,
    'booking_operating_hours', v_biz.booking_operating_hours,
    'tax_enabled', v_biz.tax_enabled,
    'closed_dates', v_closed_dates,
    'items', v_items,
    'server_today', to_char(v_today_wib, 'YYYY-MM-DD'),
    'server_now', to_char(v_now_wib, 'YYYY-MM-DD"T"HH24:MI:SS')
  );
end;
$$;

revoke all on function public.get_public_booking_page(text) from public;
grant execute on function public.get_public_booking_page(text) to anon, authenticated;
