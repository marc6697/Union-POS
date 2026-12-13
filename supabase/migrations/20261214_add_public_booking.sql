-- Migration: Add Public Menu Catalog, WhatsApp Booking & POS Treatment Schedule (Phase 1)
-- Jalankan di Supabase SQL Editor (idempotent & non-destruktif, aman dijalankan ulang).
--
-- Catatan penting:
-- - create_transaction diturunkan langsung dari 20261213_add_commissions.sql (+ atomic booking_id).
-- - void_transaction diturunkan langsung dari 20261019_create_transactions.sql (+ revert booking status).

-- ============================================================================
-- 1. Helper Functions (Phone Normalization & Operating Hours Validation)
-- ============================================================================

create or replace function public.normalize_phone(p_raw text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v_digits text;
begin
  v_digits := regexp_replace(coalesce(p_raw, ''), '[^0-9]', '', 'g');

  if v_digits = '' then
    return null;
  end if;

  if left(v_digits, 1) = '0' then
    return '62' || substr(v_digits, 2);
  elsif left(v_digits, 3) = '620' then
    return '62' || substr(v_digits, 4);
  elsif left(v_digits, 2) = '62' then
    return v_digits;
  elsif left(v_digits, 1) = '8' then
    return '62' || v_digits;
  end if;

  return v_digits;
end;
$$;

revoke all on function public.normalize_phone(text) from public;
grant execute on function public.normalize_phone(text) to authenticated;


create or replace function public.is_valid_operating_hours(p_hours jsonb)
returns boolean
language plpgsql
immutable
set search_path = public
as $$
declare
  v_days text[] := array['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  v_day_key text;
  v_day jsonb;
  v_open text;
  v_close text;
  v_key_count integer;
begin
  if p_hours is null or jsonb_typeof(p_hours) <> 'object' then
    return false;
  end if;

  select count(*) into v_key_count from jsonb_object_keys(p_hours);
  if v_key_count <> 7 then
    return false;
  end if;

  foreach v_day_key in array v_days loop
    if not (p_hours ? v_day_key) then
      return false;
    end if;

    v_day := p_hours -> v_day_key;
    if v_day is null or jsonb_typeof(v_day) <> 'object' then
      return false;
    end if;

    if jsonb_typeof(v_day -> 'is_open') <> 'boolean' then
      return false;
    end if;

    if jsonb_typeof(v_day -> 'open_time') <> 'string' or jsonb_typeof(v_day -> 'close_time') <> 'string' then
      return false;
    end if;

    v_open := v_day ->> 'open_time';
    v_close := v_day ->> 'close_time';

    if v_open !~ '^([01][0-9]|2[0-3]):00$' or v_close !~ '^([01][0-9]|2[0-3]):00$' then
      return false;
    end if;

    if substring(v_close, 1, 2)::integer <= substring(v_open, 1, 2)::integer then
      return false;
    end if;
  end loop;

  return true;
end;
$$;

revoke all on function public.is_valid_operating_hours(jsonb) from public;
grant execute on function public.is_valid_operating_hours(jsonb) to authenticated;


-- ============================================================================
-- 2. Perubahan Tabel Existing: businesses, products, customers index, business_settings
-- ============================================================================

-- 2.1 Tabel businesses: flag izin modul dari Superadmin (default: false)
alter table public.businesses
  add column if not exists booking_feature_enabled boolean not null default false;

create or replace function public.booking_feature_active(p_business_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
    from public.businesses b
    where b.id = p_business_id
      and b.deleted_at is null
      and b.status = 'active'
      and b.booking_feature_enabled = true
  );
$$;

revoke all on function public.booking_feature_active(uuid) from public;
grant execute on function public.booking_feature_active(uuid) to authenticated;


-- 2.2 Tabel products: flag tampil di halaman publik (default: false)
alter table public.products
  add column if not exists is_public boolean not null default false;

create index if not exists products_business_public_idx
  on public.products (business_id, type, name)
  where is_public = true and is_active = true and deleted_at is null;


-- 2.3 Sinkronisasi FK customers.created_by -> public.profiles(id) (sesuai 20261015_create_customers.sql,
--     menggunakan NOT VALID agar baris historis tidak terpengaruh) & index nomor HP ternormalisasi
alter table public.customers
  drop constraint if exists customers_created_by_fkey;

alter table public.customers
  add constraint customers_created_by_fkey
  foreign key (created_by) references public.profiles(id) on delete set null not valid;

create index if not exists customers_business_norm_phone_idx
  on public.customers (business_id, public.normalize_phone(phone_number))
  where deleted_at is null;


-- 2.4 Tabel business_settings: konfigurasi halaman publik & jadwal booking
alter table public.business_settings
  add column if not exists public_booking_enabled boolean not null default false,
  add column if not exists public_booking_slug text,
  add column if not exists booking_accepting boolean not null default true,
  add column if not exists booking_closed_message text,
  add column if not exists booking_whatsapp_number text,
  add column if not exists booking_message_template text,
  add column if not exists booking_slot_quota integer not null default 1,
  add column if not exists booking_max_days_ahead integer not null default 30,
  add column if not exists booking_operating_hours jsonb not null default '{
    "mon": {"is_open": true,  "open_time": "09:00", "close_time": "17:00"},
    "tue": {"is_open": true,  "open_time": "09:00", "close_time": "17:00"},
    "wed": {"is_open": true,  "open_time": "09:00", "close_time": "17:00"},
    "thu": {"is_open": true,  "open_time": "09:00", "close_time": "17:00"},
    "fri": {"is_open": true,  "open_time": "09:00", "close_time": "17:00"},
    "sat": {"is_open": true,  "open_time": "09:00", "close_time": "17:00"},
    "sun": {"is_open": false, "open_time": "09:00", "close_time": "17:00"}
  }'::jsonb;

alter table public.business_settings drop constraint if exists business_settings_booking_quota_check;
alter table public.business_settings add constraint business_settings_booking_quota_check
  check (booking_slot_quota between 1 and 100);

alter table public.business_settings drop constraint if exists business_settings_booking_max_days_check;
alter table public.business_settings add constraint business_settings_booking_max_days_check
  check (booking_max_days_ahead between 1 and 180);

alter table public.business_settings drop constraint if exists business_settings_booking_closed_msg_check;
alter table public.business_settings add constraint business_settings_booking_closed_msg_check
  check (booking_closed_message is null or char_length(booking_closed_message) <= 200);

alter table public.business_settings drop constraint if exists business_settings_booking_template_check;
alter table public.business_settings add constraint business_settings_booking_template_check
  check (booking_message_template is null or char_length(booking_message_template) <= 1000);

alter table public.business_settings drop constraint if exists business_settings_booking_hours_check;
alter table public.business_settings add constraint business_settings_booking_hours_check
  check (public.is_valid_operating_hours(booking_operating_hours));

alter table public.business_settings drop constraint if exists business_settings_public_wa_required_check;
alter table public.business_settings add constraint business_settings_public_wa_required_check
  check (
    not public_booking_enabled
    or (
      booking_whatsapp_number is not null
      and booking_whatsapp_number ~ '^[0-9]{9,15}$'
    )
  );

create unique index if not exists business_settings_public_booking_slug_unique
  on public.business_settings (lower(public_booking_slug))
  where public_booking_slug is not null;


-- Helper internal untuk membuat slug berkode acak kriptografis (berbasis CSPRNG gen_random_uuid)
create or replace function public.generate_unique_booking_slug(p_business_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
  v_base text;
  v_bytes bytea;
  v_alphabet constant text := 'abcdefghjkmnpqrstuvwxyz23456789';
  v_suffix text;
  v_candidate text;
  v_attempt integer;
  i integer;
begin
  select business_name into v_name
  from public.businesses
  where id = p_business_id;

  v_base := regexp_replace(lower(coalesce(v_name, '')), '[^a-z0-9]+', '-', 'g');
  v_base := trim(both '-' from v_base);
  v_base := left(v_base, 24);
  v_base := trim(both '-' from v_base);

  if v_base = '' then
    v_base := 'salon';
  end if;

  for v_attempt in 1 .. 15 loop
    v_bytes := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
    v_suffix := '';
    for i in 0 .. 5 loop
      v_suffix := v_suffix || substr(v_alphabet, (get_byte(v_bytes, i) % 31) + 1, 1);
    end loop;

    v_candidate := v_base || '-' || v_suffix;

    if not exists (
      select 1
      from public.business_settings
      where public_booking_slug is not null
        and lower(public_booking_slug) = lower(v_candidate)
    ) then
      return v_candidate;
    end if;
  end loop;

  raise exception 'Gagal membuat slug unik, silakan coba lagi' using errcode = '23505';
end;
$$;

revoke all on function public.generate_unique_booking_slug(uuid) from public;


-- Trigger proteksi & normalisasi pada business_settings:
-- 1. Blokir perubahan kolom booking apabila fitur booking bisnis sedang nonaktif.
-- 2. Blokir perubahan langsung kolom public_booking_slug dari client (wajib via RPC).
-- 3. Normalisasi booking_whatsapp_number ke 62... dan auto-generate slug saat pertama kali diaktifkan.
create or replace function public.enforce_business_settings_booking_rules()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking_cols_changed boolean := false;
  v_existing_slug text;
  v_default_hours constant jsonb := '{
    "mon": {"is_open": true,  "open_time": "09:00", "close_time": "17:00"},
    "tue": {"is_open": true,  "open_time": "09:00", "close_time": "17:00"},
    "wed": {"is_open": true,  "open_time": "09:00", "close_time": "17:00"},
    "thu": {"is_open": true,  "open_time": "09:00", "close_time": "17:00"},
    "fri": {"is_open": true,  "open_time": "09:00", "close_time": "17:00"},
    "sat": {"is_open": true,  "open_time": "09:00", "close_time": "17:00"},
    "sun": {"is_open": false, "open_time": "09:00", "close_time": "17:00"}
  }'::jsonb;
begin
  -- Normalisasi input string opsional & nomor WA
  if new.booking_closed_message is not null and trim(new.booking_closed_message) = '' then
    new.booking_closed_message := null;
  end if;

  if new.booking_message_template is not null and trim(new.booking_message_template) = '' then
    new.booking_message_template := null;
  end if;

  if new.booking_whatsapp_number is not null then
    if trim(new.booking_whatsapp_number) = '' then
      new.booking_whatsapp_number := null;
    else
      new.booking_whatsapp_number := public.normalize_phone(new.booking_whatsapp_number);
      if new.booking_whatsapp_number is null or new.booking_whatsapp_number !~ '^[0-9]{9,15}$' then
        raise exception 'Nomor WhatsApp admin tidak valid (harus 9-15 digit angka)' using errcode = '22000';
      end if;
    end if;
  end if;

  if tg_op = 'INSERT' then
    select bs.public_booking_slug
    into v_existing_slug
    from public.business_settings bs
    where bs.business_id = new.business_id;
  end if;

  -- Proteksi untuk request dari client (auth.uid() is not null)
  if auth.uid() is not null then
    if tg_op = 'INSERT' then
      if new.public_booking_slug is not null
         and new.public_booking_slug is distinct from v_existing_slug
         and coalesce(current_setting('app.allow_slug_update', true), '') <> 'true' then
        raise exception 'Slug halaman publik hanya dapat dibuat melalui fungsi resmi' using errcode = '42501';
      end if;

      v_booking_cols_changed := (
        new.public_booking_enabled = true
        or (new.public_booking_slug is not null and new.public_booking_slug is distinct from v_existing_slug)
        or new.booking_accepting is distinct from true
        or new.booking_closed_message is not null
        or new.booking_whatsapp_number is not null
        or new.booking_message_template is not null
        or new.booking_slot_quota <> 1
        or new.booking_max_days_ahead <> 30
        or new.booking_operating_hours is distinct from v_default_hours
      );
    elsif tg_op = 'UPDATE' then
      if new.public_booking_slug is distinct from old.public_booking_slug
         and coalesce(current_setting('app.allow_slug_update', true), '') <> 'true' then
        raise exception 'Slug halaman publik hanya dapat diubah melalui fungsi resmi' using errcode = '42501';
      end if;

      v_booking_cols_changed := (
        new.public_booking_enabled is distinct from old.public_booking_enabled
        or new.public_booking_slug is distinct from old.public_booking_slug
        or new.booking_accepting is distinct from old.booking_accepting
        or new.booking_closed_message is distinct from old.booking_closed_message
        or new.booking_whatsapp_number is distinct from old.booking_whatsapp_number
        or new.booking_message_template is distinct from old.booking_message_template
        or new.booking_slot_quota is distinct from old.booking_slot_quota
        or new.booking_max_days_ahead is distinct from old.booking_max_days_ahead
        or new.booking_operating_hours is distinct from old.booking_operating_hours
      );
    end if;

    if v_booking_cols_changed and not public.booking_feature_active(new.business_id) and not public.is_superadmin() then
      raise exception 'Fitur booking publik belum diizinkan untuk bisnis ini' using errcode = '42501';
    end if;
  end if;

  -- Buat slug otomatis jika halaman publik diaktifkan pertama kali dan slug masih kosong
  if new.public_booking_enabled = true and new.public_booking_slug is null then
    if tg_op = 'INSERT' and v_existing_slug is not null then
      new.public_booking_slug := v_existing_slug;
    else
      new.public_booking_slug := public.generate_unique_booking_slug(new.business_id);
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists check_business_settings_booking_rules on public.business_settings;
create trigger check_business_settings_booking_rules
  before insert or update on public.business_settings
  for each row
  execute function public.enforce_business_settings_booking_rules();


-- ============================================================================
-- 3. Tabel Baru: bookings, booking_items, booking_closed_dates + Kolom transactions.booking_id
-- ============================================================================

create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  customer_id uuid not null references public.customers(id),
  customer_name_snapshot text not null,
  customer_phone_snapshot text not null,
  booking_date date not null,
  slot_time time not null check (extract(minute from slot_time) = 0 and extract(second from slot_time) = 0),
  notes text check (notes is null or char_length(notes) <= 500),
  status text not null default 'confirmed'
    check (status in ('confirmed', 'completed', 'cancelled', 'no_show')),
  status_changed_at timestamptz,
  status_changed_by uuid references public.profiles(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists bookings_business_slot_active_idx
  on public.bookings (business_id, booking_date, slot_time)
  where status in ('confirmed', 'completed');

create index if not exists bookings_business_date_status_idx
  on public.bookings (business_id, booking_date, status);

create index if not exists bookings_customer_idx
  on public.bookings (customer_id);

drop trigger if exists set_bookings_updated_at on public.bookings;
create trigger set_bookings_updated_at
  before update on public.bookings
  for each row
  execute function public.set_updated_at();


create table if not exists public.booking_items (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  product_name_snapshot text not null,
  unit_price_snapshot numeric(15, 2) not null default 0 check (unit_price_snapshot >= 0),
  quantity integer not null default 1 check (quantity between 1 and 99),
  created_at timestamptz not null default now()
);

create index if not exists booking_items_booking_idx
  on public.booking_items (booking_id);

create index if not exists booking_items_business_product_idx
  on public.booking_items (business_id, product_id);


create table if not exists public.booking_closed_dates (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  closed_date date not null,
  note text check (note is null or char_length(note) <= 200),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint booking_closed_dates_business_date_unique unique (business_id, closed_date)
);

create index if not exists booking_closed_dates_business_date_idx
  on public.booking_closed_dates (business_id, closed_date);


-- Tautan transaksi ke booking (satu booking hanya boleh memiliki satu transaksi completed aktif)
alter table public.transactions
  add column if not exists booking_id uuid references public.bookings(id) on delete set null;

create unique index if not exists transactions_booking_completed_unique
  on public.transactions (booking_id)
  where booking_id is not null and status = 'completed';

create index if not exists transactions_booking_idx
  on public.transactions (booking_id)
  where booking_id is not null;


-- ============================================================================
-- 4. Row Level Security (RLS) & Pencabutan Akses Tabel Langsung untuk anon
-- ============================================================================

alter table public.bookings enable row level security;
alter table public.booking_items enable row level security;
alter table public.booking_closed_dates enable row level security;

-- Pastikan anon tidak pernah punya privilege akses langsung ke tabel mana pun (AC-03)
revoke all on table
  public.businesses,
  public.business_settings,
  public.products,
  public.customers,
  public.profiles,
  public.transactions,
  public.transaction_items,
  public.transaction_item_staff,
  public.bookings,
  public.booking_items,
  public.booking_closed_dates
from anon;

-- bookings & booking_items: hanya SELECT untuk authenticated (write wajib lewat RPC)
revoke insert, update, delete on table public.bookings from authenticated;
revoke insert, update, delete on table public.booking_items from authenticated;
grant select on table public.bookings to authenticated;
grant select on table public.booking_items to authenticated;
grant select, insert, update, delete on table public.booking_closed_dates to authenticated;

drop policy if exists "bookings_select_policy" on public.bookings;
create policy "bookings_select_policy" on public.bookings
  for select to authenticated
  using (
    business_id = public.current_business_id()
    and public.booking_feature_active(business_id)
  );

drop policy if exists "booking_items_select_policy" on public.booking_items;
create policy "booking_items_select_policy" on public.booking_items
  for select to authenticated
  using (
    business_id = public.current_business_id()
    and public.booking_feature_active(business_id)
  );

drop policy if exists "booking_closed_dates_select_policy" on public.booking_closed_dates;
create policy "booking_closed_dates_select_policy" on public.booking_closed_dates
  for select to authenticated
  using (
    business_id = public.current_business_id()
    and public.booking_feature_active(business_id)
  );

drop policy if exists "booking_closed_dates_insert_policy" on public.booking_closed_dates;
create policy "booking_closed_dates_insert_policy" on public.booking_closed_dates
  for insert to authenticated
  with check (
    public.is_business_owner()
    and business_id = public.current_business_id()
    and public.booking_feature_active(business_id)
  );

drop policy if exists "booking_closed_dates_update_policy" on public.booking_closed_dates;
create policy "booking_closed_dates_update_policy" on public.booking_closed_dates
  for update to authenticated
  using (
    public.is_business_owner()
    and business_id = public.current_business_id()
    and public.booking_feature_active(business_id)
  )
  with check (
    public.is_business_owner()
    and business_id = public.current_business_id()
    and public.booking_feature_active(business_id)
  );

drop policy if exists "booking_closed_dates_delete_policy" on public.booking_closed_dates;
create policy "booking_closed_dates_delete_policy" on public.booking_closed_dates
  for delete to authenticated
  using (
    public.is_business_owner()
    and business_id = public.current_business_id()
    and public.booking_feature_active(business_id)
  );


-- ============================================================================
-- 5. RPC Superadmin & Owner Pengaturan Booking
-- ============================================================================

-- 5.1 Superadmin: Ubah izin modul booking per bisnis
create or replace function public.set_business_booking_feature(
  p_business_id uuid,
  p_enabled boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller_id uuid;
  v_biz public.businesses%rowtype;
begin
  v_caller_id := auth.uid();
  if v_caller_id is null or not public.is_superadmin() then
    raise exception 'Hanya superadmin yang berhak mengubah izin fitur booking bisnis' using errcode = '42501';
  end if;

  if p_business_id is null then
    raise exception 'ID bisnis wajib diisi' using errcode = '22000';
  end if;

  update public.businesses
  set booking_feature_enabled = coalesce(p_enabled, false),
      updated_at = now()
  where id = p_business_id
    and deleted_at is null
  returning * into v_biz;

  if not found then
    raise exception 'Bisnis tidak ditemukan atau sudah dihapus' using errcode = '22000';
  end if;

  return to_jsonb(v_biz);
end;
$$;

revoke all on function public.set_business_booking_feature(uuid, boolean) from public;
grant execute on function public.set_business_booking_feature(uuid, boolean) to authenticated;


-- 5.2 Owner: Buat / acak ulang slug halaman publik
create or replace function public.regenerate_public_booking_slug()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller_id uuid;
  v_business_id uuid;
  v_role text;
  v_new_slug text;
begin
  v_caller_id := auth.uid();
  if v_caller_id is null then
    raise exception 'Unauthorized: Pengguna belum terautentikasi' using errcode = '42501';
  end if;

  select business_id, role into v_business_id, v_role
  from public.profiles
  where id = v_caller_id
    and deleted_at is null
    and is_active = true;

  if v_role is distinct from 'owner' or v_business_id is null then
    raise exception 'Hanya pemilik bisnis (owner) yang berhak mengacak ulang link halaman publik' using errcode = '42501';
  end if;

  if not public.booking_feature_active(v_business_id) then
    raise exception 'Fitur booking publik tidak aktif pada bisnis ini' using errcode = '42501';
  end if;

  v_new_slug := public.generate_unique_booking_slug(v_business_id);

  perform set_config('app.allow_slug_update', 'true', true);

  insert into public.business_settings (
    business_id,
    public_booking_slug,
    updated_at
  ) values (
    v_business_id,
    v_new_slug,
    now()
  )
  on conflict (business_id) do update
    set public_booking_slug = excluded.public_booking_slug,
        updated_at = now();

  perform set_config('app.allow_slug_update', '', true);

  return v_new_slug;
end;
$$;

revoke all on function public.regenerate_public_booking_slug() from public;
grant execute on function public.regenerate_public_booking_slug() to authenticated;


-- ============================================================================
-- 6. RPC Internal POS: Pencarian Pelanggan, Cek Slot, Lock/Ubah/Batal Jadwal
-- ============================================================================

-- 6.1 Cari pelanggan tenant berdasarkan nomor HP ternormalisasi
create or replace function public.find_customer_by_phone(p_phone text)
returns table (
  id uuid,
  name text,
  phone_number text,
  email text,
  address text,
  notes text
)
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_caller_id uuid;
  v_business_id uuid;
  v_role text;
  v_norm text;
begin
  v_caller_id := auth.uid();
  if v_caller_id is null then
    raise exception 'Unauthorized: Pengguna belum terautentikasi' using errcode = '42501';
  end if;

  select p.business_id, p.role into v_business_id, v_role
  from public.profiles p
  where p.id = v_caller_id
    and p.deleted_at is null
    and p.is_active = true;

  if v_business_id is null or v_role not in ('owner', 'staff') then
    raise exception 'Akses ditolak' using errcode = '42501';
  end if;

  if not public.booking_feature_active(v_business_id) then
    raise exception 'Fitur booking tidak aktif pada bisnis ini' using errcode = '42501';
  end if;

  v_norm := public.normalize_phone(p_phone);
  if v_norm is null or char_length(v_norm) < 8 then
    return;
  end if;

  return query
  select
    c.id,
    c.name,
    c.phone_number,
    c.email,
    c.address,
    c.notes
  from public.customers c
  where c.business_id = v_business_id
    and c.deleted_at is null
    and c.is_active = true
    and public.normalize_phone(c.phone_number) = v_norm
  order by c.created_at asc;
end;
$$;

revoke all on function public.find_customer_by_phone(text) from public;
grant execute on function public.find_customer_by_phone(text) to authenticated;


-- 6.2 Ambil informasi slot & kuota harian untuk modal Lock Jadwal di POS
create or replace function public.get_booking_slots(p_date date)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_caller_id uuid;
  v_business_id uuid;
  v_role text;
  v_quota integer := 1;
  v_hours jsonb := '{
    "mon": {"is_open": true,  "open_time": "09:00", "close_time": "17:00"},
    "tue": {"is_open": true,  "open_time": "09:00", "close_time": "17:00"},
    "wed": {"is_open": true,  "open_time": "09:00", "close_time": "17:00"},
    "thu": {"is_open": true,  "open_time": "09:00", "close_time": "17:00"},
    "fri": {"is_open": true,  "open_time": "09:00", "close_time": "17:00"},
    "sat": {"is_open": true,  "open_time": "09:00", "close_time": "17:00"},
    "sun": {"is_open": false, "open_time": "09:00", "close_time": "17:00"}
  }'::jsonb;
  v_day_key text;
  v_day_cfg jsonb;
  v_closed_note text;
  v_is_closed_date boolean := false;
  v_now_wib timestamp;
  v_booked jsonb;
begin
  v_caller_id := auth.uid();
  if v_caller_id is null then
    raise exception 'Unauthorized: Pengguna belum terautentikasi' using errcode = '42501';
  end if;

  if p_date is null then
    raise exception 'Tanggal booking wajib diisi' using errcode = '22000';
  end if;

  select p.business_id, p.role into v_business_id, v_role
  from public.profiles p
  where p.id = v_caller_id
    and p.deleted_at is null
    and p.is_active = true;

  if v_business_id is null or v_role not in ('owner', 'staff') then
    raise exception 'Akses ditolak' using errcode = '42501';
  end if;

  if not public.booking_feature_active(v_business_id) then
    raise exception 'Fitur booking tidak aktif pada bisnis ini' using errcode = '42501';
  end if;

  select bs.booking_slot_quota, bs.booking_operating_hours
  into v_quota, v_hours
  from public.business_settings bs
  where bs.business_id = v_business_id;

  if not found then
    v_quota := 1;
  end if;

  select cd.note, true
  into v_closed_note, v_is_closed_date
  from public.booking_closed_dates cd
  where cd.business_id = v_business_id
    and cd.closed_date = p_date;

  if not found then
    v_is_closed_date := false;
    v_closed_note := null;
  end if;

  v_day_key := (array['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])[extract(isodow from p_date)::integer];
  v_day_cfg := v_hours -> v_day_key;
  v_now_wib := now() at time zone 'Asia/Jakarta';

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'slot_time', to_char(s.slot_time, 'HH24:MI'),
      'booked_count', s.booked_count
    )
    order by s.slot_time asc
  ), '[]'::jsonb)
  into v_booked
  from (
    select b.slot_time, count(*)::integer as booked_count
    from public.bookings b
    where b.business_id = v_business_id
      and b.booking_date = p_date
      and b.status in ('confirmed', 'completed')
    group by b.slot_time
  ) s;

  return jsonb_build_object(
    'booking_date', to_char(p_date, 'YYYY-MM-DD'),
    'server_today', to_char(v_now_wib::date, 'YYYY-MM-DD'),
    'server_now', to_char(v_now_wib, 'HH24:MI'),
    'quota', v_quota,
    'is_day_open', coalesce((v_day_cfg ->> 'is_open')::boolean, false),
    'open_time', v_day_cfg ->> 'open_time',
    'close_time', v_day_cfg ->> 'close_time',
    'is_closed_date', v_is_closed_date,
    'closed_note', v_closed_note,
    'booked_slots', v_booked
  );
end;
$$;

revoke all on function public.get_booking_slots(date) from public;
grant execute on function public.get_booking_slots(date) to authenticated;


-- 6.3 Buat atau ubah jadwal booking (race-safe memakai pg_advisory_xact_lock)
create or replace function public.save_booking(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller_id uuid;
  v_business_id uuid;
  v_role text;

  v_booking_id uuid;
  v_existing public.bookings%rowtype;
  v_booking_date date;
  v_slot_str text;
  v_slot_time time;
  v_notes text;

  -- Items
  v_items_json jsonb;
  v_item_count integer;
  v_item jsonb;
  v_p_id uuid;
  v_qty integer;
  v_prod record;
  v_item_prod_ids uuid[] := '{}';
  v_item_names text[] := '{}';
  v_item_prices numeric[] := '{}';
  v_item_qtys integer[] := '{}';
  v_existing_idx integer;

  -- Customer
  v_explicit_cust_id uuid;
  v_raw_phone text;
  v_norm_phone text;
  v_input_name text;
  v_cust_id uuid;
  v_cust_name text;
  v_cust_phone text;
  v_match_count integer;

  -- Quota
  v_quota integer := 1;
  v_booked_count integer := 0;

  v_saved_id uuid;
  v_result jsonb;
  i integer;
begin
  -- 1. Verifikasi caller & modul aktif
  v_caller_id := auth.uid();
  if v_caller_id is null then
    raise exception 'Unauthorized: Pengguna belum terautentikasi' using errcode = '42501';
  end if;

  select p.business_id, p.role into v_business_id, v_role
  from public.profiles p
  where p.id = v_caller_id
    and p.deleted_at is null
    and p.is_active = true;

  if v_business_id is null or v_role not in ('owner', 'staff') then
    raise exception 'Profil pengguna tidak valid atau tidak memiliki akses' using errcode = '42501';
  end if;

  if not public.booking_feature_active(v_business_id) then
    raise exception 'Fitur jadwal booking tidak aktif pada bisnis ini' using errcode = '42501';
  end if;

  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'Payload jadwal tidak valid' using errcode = '22000';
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

  -- 3. Validasi daftar treatment (wajib Jasa aktif milik bisnis ini)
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
      using errcode = '23514';
  end if;

  -- 5. Resolusi / pembuatan pelanggan pada bisnis terkait (AC-16 & AC-17)
  v_raw_phone := trim(coalesce(payload ->> 'customer_phone', ''));
  v_norm_phone := public.normalize_phone(v_raw_phone);
  v_input_name := trim(coalesce(payload ->> 'customer_name', ''));

  if nullif(trim(coalesce(payload ->> 'customer_id', '')), '') is not null then
    v_explicit_cust_id := (payload ->> 'customer_id')::uuid;

    select c.id, c.name, c.phone_number
    into v_cust_id, v_cust_name, v_cust_phone
    from public.customers c
    where c.id = v_explicit_cust_id
      and c.business_id = v_business_id
      and c.deleted_at is null;

    if not found then
      raise exception 'Pelanggan tidak ditemukan pada bisnis ini' using errcode = '22000';
    end if;

    -- Jika admin mengganti nomor HP di form ke nomor yang berbeda dari pelanggan terpilih,
    -- lakukan resolusi ulang berdasarkan nomor HP baru.
    if v_norm_phone is not null and public.normalize_phone(v_cust_phone) is distinct from v_norm_phone then
      v_cust_id := null;
    end if;
  end if;

  if v_cust_id is null then
    if v_norm_phone is null or v_norm_phone !~ '^[0-9]{9,15}$' then
      raise exception 'Nomor WhatsApp pelanggan tidak valid (9-15 digit angka)' using errcode = '22000';
    end if;

    select count(*)::integer
    into v_match_count
    from public.customers c
    where c.business_id = v_business_id
      and c.deleted_at is null
      and c.is_active = true
      and public.normalize_phone(c.phone_number) = v_norm_phone;

    if v_match_count > 1 then
      raise exception 'Ditemukan lebih dari satu pelanggan dengan nomor HP tersebut. Silakan pilih salah satu pelanggan yang cocok.' using errcode = '22000';
    elsif v_match_count = 1 then
      select c.id, c.name, c.phone_number
      into v_cust_id, v_cust_name, v_cust_phone
      from public.customers c
      where c.business_id = v_business_id
        and c.deleted_at is null
        and c.is_active = true
        and public.normalize_phone(c.phone_number) = v_norm_phone
      limit 1;
    else
      if v_input_name = '' then
        raise exception 'Nama pelanggan wajib diisi untuk pelanggan baru' using errcode = '22000';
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
      returning id, name, phone_number into v_cust_id, v_cust_name, v_cust_phone;
    end if;
  end if;

  -- 6. Simpan header booking & daftar itemnya
  if v_booking_id is null then
    insert into public.bookings (
      business_id,
      customer_id,
      customer_name_snapshot,
      customer_phone_snapshot,
      booking_date,
      slot_time,
      notes,
      status,
      created_by
    ) values (
      v_business_id,
      v_cust_id,
      v_cust_name,
      v_cust_phone,
      v_booking_date,
      v_slot_time,
      v_notes,
      'confirmed',
      v_caller_id
    )
    returning id into v_saved_id;
  else
    update public.bookings
    set customer_id = v_cust_id,
        customer_name_snapshot = v_cust_name,
        customer_phone_snapshot = v_cust_phone,
        booking_date = v_booking_date,
        slot_time = v_slot_time,
        notes = v_notes,
        updated_at = now()
    where id = v_booking_id
      and business_id = v_business_id
    returning id into v_saved_id;

    delete from public.booking_items
    where booking_id = v_saved_id
      and business_id = v_business_id;
  end if;

  for i in 1 .. coalesce(array_length(v_item_prod_ids, 1), 0) loop
    insert into public.booking_items (
      booking_id,
      business_id,
      product_id,
      product_name_snapshot,
      unit_price_snapshot,
      quantity
    ) values (
      v_saved_id,
      v_business_id,
      v_item_prod_ids[i],
      v_item_names[i],
      v_item_prices[i],
      v_item_qtys[i]
    );
  end loop;

  select jsonb_build_object(
    'id', b.id,
    'business_id', b.business_id,
    'customer_id', b.customer_id,
    'customer_name_snapshot', b.customer_name_snapshot,
    'customer_phone_snapshot', b.customer_phone_snapshot,
    'booking_date', to_char(b.booking_date, 'YYYY-MM-DD'),
    'slot_time', to_char(b.slot_time, 'HH24:MI'),
    'notes', b.notes,
    'status', b.status,
    'status_changed_at', b.status_changed_at,
    'status_changed_by', b.status_changed_by,
    'created_by', b.created_by,
    'created_at', b.created_at,
    'updated_at', b.updated_at,
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', bi.id,
          'product_id', bi.product_id,
          'product_name_snapshot', bi.product_name_snapshot,
          'unit_price_snapshot', bi.unit_price_snapshot,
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
  where b.id = v_saved_id;

  return v_result;
end;
$$;

revoke all on function public.save_booking(jsonb) from public;
grant execute on function public.save_booking(jsonb) to authenticated;


-- 6.4 Ubah status jadwal confirmed -> cancelled atau no_show (otomatis melepas kuota)
create or replace function public.set_booking_status(
  p_booking_id uuid,
  p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller_id uuid;
  v_business_id uuid;
  v_role text;
  v_booking public.bookings%rowtype;
begin
  v_caller_id := auth.uid();
  if v_caller_id is null then
    raise exception 'Unauthorized: Pengguna belum terautentikasi' using errcode = '42501';
  end if;

  select p.business_id, p.role into v_business_id, v_role
  from public.profiles p
  where p.id = v_caller_id
    and p.deleted_at is null
    and p.is_active = true;

  if v_business_id is null or v_role not in ('owner', 'staff') then
    raise exception 'Akses ditolak' using errcode = '42501';
  end if;

  if not public.booking_feature_active(v_business_id) then
    raise exception 'Fitur jadwal booking tidak aktif pada bisnis ini' using errcode = '42501';
  end if;

  if p_status is null or p_status not in ('cancelled', 'no_show') then
    raise exception 'Status tujuan tidak valid (hanya boleh Dibatalkan atau Tidak Datang)' using errcode = '22000';
  end if;

  select * into v_booking
  from public.bookings
  where id = p_booking_id
    and business_id = v_business_id
  for update;

  if not found then
    raise exception 'Jadwal booking tidak ditemukan pada bisnis ini' using errcode = '22000';
  end if;

  if v_booking.status <> 'confirmed' then
    raise exception 'Hanya jadwal berstatus Terjadwal yang dapat dibatalkan atau ditandai tidak datang' using errcode = '22000';
  end if;

  update public.bookings
  set status = p_status,
      status_changed_at = now(),
      status_changed_by = v_caller_id,
      updated_at = now()
  where id = v_booking.id
  returning * into v_booking;

  return jsonb_build_object(
    'id', v_booking.id,
    'status', v_booking.status,
    'status_changed_at', v_booking.status_changed_at,
    'status_changed_by', v_booking.status_changed_by
  );
end;
$$;

revoke all on function public.set_booking_status(uuid, text) from public;
grant execute on function public.set_booking_status(uuid, text) to authenticated;


-- ============================================================================
-- 7. Update RPC Transaksi: create_transaction & void_transaction (Atomik dengan Booking)
-- ============================================================================

-- 7.1 create_transaction (diturunkan dari 20261213_add_commissions.sql + booking_id atomik)
create or replace function public.create_transaction(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller_id uuid;
  v_business_id uuid;

  -- Booking (opsional)
  v_booking_id uuid;
  v_booking record;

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

  -- 1b. Kunci & validasi booking (jika transaksi berasal dari Jadwal Booking)
  if payload->>'booking_id' is not null and trim(payload->>'booking_id') <> '' then
    v_booking_id := (payload->>'booking_id')::uuid;

    if not public.booking_feature_active(v_business_id) then
      raise exception 'Fitur jadwal booking tidak aktif pada bisnis ini' using errcode = '42501';
    end if;

    select id, status
    into v_booking
    from public.bookings
    where id = v_booking_id
      and business_id = v_business_id
    for update;

    if not found then
      raise exception 'Jadwal booking tidak ditemukan pada bisnis ini' using errcode = '22000';
    end if;

    if v_booking.status <> 'confirmed' then
      raise exception 'Jadwal booking ini sudah selesai dibayar atau tidak lagi berstatus Terjadwal' using errcode = '22000';
    end if;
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

  -- 10. Insert header transaksi (termasuk tautan booking_id jika ada)
  insert into public.transactions (
    business_id,
    booking_id,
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
    v_booking_id,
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

  -- 10b. Tandai jadwal booking menjadi completed secara atomik di transaksi DB yang sama (AC-22 & AC-23)
  if v_booking_id is not null then
    update public.bookings
    set status = 'completed',
        status_changed_at = now(),
        status_changed_by = v_caller_id,
        updated_at = now()
    where id = v_booking_id
      and business_id = v_business_id;
  end if;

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
    'booking_id', t.booking_id,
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


-- 7.2 void_transaction (diturunkan dari 20261019_create_transactions.sql + revert booking status)
create or replace function public.void_transaction(p_transaction_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller_id uuid;
  v_tx record;
  v_item record;
  v_trimmed_reason text;
  v_is_owner boolean;
  v_result jsonb;
begin
  -- 1. Verifikasi caller
  v_caller_id := auth.uid();
  if v_caller_id is null then
    raise exception 'Unauthorized: Pengguna belum terautentikasi' using errcode = '42501';
  end if;

  v_trimmed_reason := trim(coalesce(p_reason, ''));
  if v_trimmed_reason = '' then
    raise exception 'Alasan pembatalan transaksi (void) wajib diisi' using errcode = '22000';
  end if;

  -- 2. Kunci baris transaksi
  select * into v_tx
  from public.transactions
  where id = p_transaction_id
  for update;

  if not found then
    raise exception 'Transaksi tidak ditemukan' using errcode = '22000';
  end if;

  if v_tx.status = 'voided' then
    raise exception 'Transaksi ini sudah dibatalkan sebelumnya' using errcode = '22000';
  end if;

  -- 3. Cek otorisasi owner bisnis
  select (role = 'owner' and business_id = v_tx.business_id) or role = 'superadmin'
  into v_is_owner
  from public.profiles
  where id = v_caller_id and deleted_at is null;

  if not coalesce(v_is_owner, false) then
    raise exception 'Hanya pemilik bisnis (owner) yang berhak membatalkan transaksi' using errcode = '42501';
  end if;

  -- 4. Kembalikan stok produk fisik yang dilacak stoknya
  for v_item in
    select ti.product_id, ti.quantity, p.track_stock, p.type
    from public.transaction_items ti
    join public.products p on p.id = ti.product_id
    where ti.transaction_id = v_tx.id
  loop
    if v_item.type = 'product' and v_item.track_stock = true and v_item.product_id is not null then
      update public.products
      set stock = stock + v_item.quantity
      where id = v_item.product_id;
    end if;
  end loop;

  -- 5. Tandai status transaksi voided
  update public.transactions
  set status = 'voided',
      voided_at = now(),
      voided_by = v_caller_id,
      void_reason = v_trimmed_reason,
      updated_at = now()
  where id = v_tx.id;

  -- 5b. Jika transaksi memiliki tautan booking berstatus completed, kembalikan ke confirmed (AC-24)
  if v_tx.booking_id is not null then
    update public.bookings
    set status = 'confirmed',
        status_changed_at = now(),
        status_changed_by = v_caller_id,
        updated_at = now()
    where id = v_tx.booking_id
      and business_id = v_tx.business_id
      and status = 'completed';
  end if;

  select jsonb_build_object(
    'id', id,
    'booking_id', booking_id,
    'invoice_no', invoice_no,
    'status', status,
    'voided_at', voided_at,
    'voided_by', voided_by,
    'void_reason', void_reason
  ) into v_result
  from public.transactions
  where id = v_tx.id;

  return v_result;
end;
$$;

revoke all on function public.void_transaction(uuid, text) from public;
grant execute on function public.void_transaction(uuid, text) to authenticated;


-- ============================================================================
-- 8. RPC Publik (Read-Only, SECURITY DEFINER, untuk anon & authenticated)
-- ============================================================================

-- 8.1 Muat halaman katalog & konfigurasi booking publik berdasarkan slug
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

  -- Hanya mengekspos kolom publik yang aman (TANPA cost_price, stock, atau kolom komisi — AC-04 & AC-11)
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
    'server_now', to_char(v_now_wib, 'HH24:MI')
  );
end;
$$;

revoke all on function public.get_public_booking_page(text) from public;
grant execute on function public.get_public_booking_page(text) to anon, authenticated;


-- 8.2 Ambil jumlah slot terisi pada tanggal tertentu untuk halaman publik (TANPA data pelanggan)
create or replace function public.get_public_booked_slots(
  p_slug text,
  p_booking_date date
)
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
  v_day_key text;
  v_day_cfg jsonb;
  v_is_closed_date boolean := false;
  v_slots jsonb;
begin
  v_clean_slug := lower(trim(coalesce(p_slug, '')));
  if v_clean_slug = '' then
    return null;
  end if;

  select
    b.id as business_id,
    bs.booking_accepting,
    bs.booking_slot_quota,
    bs.booking_max_days_ahead,
    bs.booking_operating_hours
  into v_biz
  from public.business_settings bs
  join public.businesses b on b.id = bs.business_id
  where bs.public_booking_slug is not null
    and lower(bs.public_booking_slug) = v_clean_slug
    and bs.public_booking_enabled = true
    and b.booking_feature_enabled = true
    and b.status = 'active'
    and b.deleted_at is null;

  if not found then
    return null;
  end if;

  v_now_wib := now() at time zone 'Asia/Jakarta';
  v_today_wib := v_now_wib::date;

  if p_booking_date is null
     or p_booking_date < v_today_wib
     or p_booking_date > (v_today_wib + v_biz.booking_max_days_ahead) then
    raise exception 'Tanggal di luar rentang pemesanan yang diizinkan' using errcode = '22000';
  end if;

  select exists (
    select 1
    from public.booking_closed_dates cd
    where cd.business_id = v_biz.business_id
      and cd.closed_date = p_booking_date
  ) into v_is_closed_date;

  v_day_key := (array['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])[extract(isodow from p_booking_date)::integer];
  v_day_cfg := v_biz.booking_operating_hours -> v_day_key;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'slot_time', to_char(s.slot_time, 'HH24:MI'),
      'booked_count', s.booked_count
    )
    order by s.slot_time asc
  ), '[]'::jsonb)
  into v_slots
  from (
    select bk.slot_time, count(*)::integer as booked_count
    from public.bookings bk
    where bk.business_id = v_biz.business_id
      and bk.booking_date = p_booking_date
      and bk.status in ('confirmed', 'completed')
    group by bk.slot_time
  ) s;

  return jsonb_build_object(
    'booking_date', to_char(p_booking_date, 'YYYY-MM-DD'),
    'booking_accepting', v_biz.booking_accepting,
    'quota', v_biz.booking_slot_quota,
    'is_day_open', coalesce((v_day_cfg ->> 'is_open')::boolean, false),
    'open_time', v_day_cfg ->> 'open_time',
    'close_time', v_day_cfg ->> 'close_time',
    'is_closed_date', v_is_closed_date,
    'server_today', to_char(v_today_wib, 'YYYY-MM-DD'),
    'server_now', to_char(v_now_wib, 'HH24:MI'),
    'slots', v_slots
  );
end;
$$;

revoke all on function public.get_public_booked_slots(text, date) from public;
grant execute on function public.get_public_booked_slots(text, date) to anon, authenticated;
