-- Tiap pengunjung punya ruang kerja sendiri. Aplikasi memakai peran selisih_app yang terkena row-level security,
-- jadi kueri yang lupa menyaring ruang kerja tetap tidak bisa melihat data orang lain.
do $$ begin
  if not exists (select from pg_roles where rolname = 'selisih_app') then
    create role selisih_app nologin;
  end if;
  execute format('grant selisih_app to %I with set true', current_user);
end $$;

create table if not exists workspace (
  id uuid primary key,
  store text not null,
  category text not null check (category in ('mikro', 'reguler', 'pendidikan', 'spbu')),
  created_at timestamptz not null default now(),
  used_at timestamptz not null default now()
);
alter table workspace add column if not exists used_at timestamptz not null default now();
-- Versi lama mengisi ruang kerja dengan data contoh yang disimpan tiga hari. Jadwal hapusnya tetap itu.
do $$ begin
  if exists (select from information_schema.columns where table_schema = current_schema() and table_name = 'workspace' and column_name = 'sample_date') then
    update workspace set used_at = created_at - interval '27 days';
    alter table workspace drop column sample_date;
  end if;
end $$;

create or replace function current_workspace() returns uuid language sql stable
  as $$ select nullif(current_setting('app.workspace', true), '')::uuid $$;

create table if not exists import (
  id bigint generated always as identity primary key,
  workspace_id uuid not null default current_workspace() references workspace on delete cascade,
  kind text not null check (kind in ('penjualan', 'pencairan', 'mutasi')),
  filename text not null,
  total int not null,
  added int not null,
  created_at timestamptz not null default now()
);
create index if not exists import_workspace on import (workspace_id);

create table if not exists sale (
  id bigint generated always as identity primary key,
  workspace_id uuid not null default current_workspace() references workspace on delete cascade,
  import_id bigint not null references import on delete cascade,
  invoice text not null,
  ref text,
  amount bigint not null check (amount > 0),
  paid_at timestamptz not null,
  held boolean not null default false, -- pasangannya dilepas orang, jangan dipasangkan otomatis lagi
  unique (workspace_id, invoice)
);
create index if not exists sale_paid on sale (workspace_id, paid_at);

create table if not exists credit (
  id bigint generated always as identity primary key,
  workspace_id uuid not null default current_workspace() references workspace on delete cascade,
  import_id bigint not null references import on delete cascade,
  fingerprint text not null,
  description text not null,
  amount bigint not null check (amount > 0),
  booked_at timestamptz not null,
  held boolean not null default false,
  unique (workspace_id, fingerprint)
);
create index if not exists credit_booked on credit (workspace_id, booked_at);

create table if not exists batch (
  id bigint generated always as identity primary key,
  workspace_id uuid not null default current_workspace() references workspace on delete cascade,
  code text not null,
  credit_id bigint references credit,
  unique (workspace_id, code)
);
create index if not exists batch_credit on batch (credit_id);

create table if not exists line (
  id bigint generated always as identity primary key,
  workspace_id uuid not null default current_workspace() references workspace on delete cascade,
  import_id bigint not null references import on delete cascade,
  batch_id bigint not null references batch on delete cascade,
  line_no text not null,
  ref text not null,
  paid_at timestamptz not null,
  gross bigint not null check (gross > 0),
  fee bigint not null check (fee >= 0),
  net bigint not null check (net = gross - fee),
  sale_id bigint unique references sale,
  method text check (method in ('ref', 'nominal', 'manual')),
  check ((sale_id is null) = (method is null)),
  unique (workspace_id, line_no)
);
create index if not exists line_batch on line (batch_id);
create index if not exists line_ref on line (workspace_id, ref);

create table if not exists suggestion (
  id bigint generated always as identity primary key,
  workspace_id uuid not null default current_workspace() references workspace on delete cascade,
  sale_id bigint references sale on delete cascade,
  line_ids bigint[],
  credit_id bigint references credit on delete cascade,
  batch_ids bigint[],
  check ((sale_id is null) <> (credit_id is null))
);
create index if not exists suggestion_workspace on suggestion (workspace_id);

-- Susunan kolom yang pernah dipakai, supaya berkas berikutnya dari bank yang sama langsung terbaca.
create table if not exists layout (
  workspace_id uuid not null default current_workspace() references workspace on delete cascade,
  signature text not null,
  layout jsonb not null,
  used_at timestamptz not null default now(),
  primary key (workspace_id, signature)
);

create table if not exists review (
  workspace_id uuid not null default current_workspace() references workspace on delete cascade,
  finding text not null,
  status text not null check (status in ('ditagih', 'selesai')),
  note text not null default '',
  updated_at timestamptz not null default now(),
  primary key (workspace_id, finding)
);

create table if not exists journal (
  id bigint generated always as identity primary key,
  workspace_id uuid not null default current_workspace() references workspace on delete cascade,
  credit_id bigint references credit,
  happened_at timestamptz not null,
  memo text not null,
  created_at timestamptz not null default now()
);
create index if not exists journal_workspace on journal (workspace_id, happened_at desc);

-- Debit positif, kredit negatif.
create table if not exists entry (
  journal_id bigint not null references journal on delete cascade,
  workspace_id uuid not null default current_workspace() references workspace on delete cascade,
  account text not null check (account in ('perjalanan', 'bank', 'mdr', 'selisih', 'tak_dikenal', 'penjualan')),
  amount bigint not null check (amount <> 0),
  primary key (journal_id, account)
);
create index if not exists entry_workspace on entry (workspace_id, account);

-- Diperiksa saat commit, jadi baris debit dan kredit boleh masuk satu per satu di dalam transaksi.
create or replace function check_journal_balance() returns trigger language plpgsql as $$
begin
  if (select sum(amount) from entry where journal_id = new.journal_id) <> 0 then
    raise exception 'Jurnal % tidak seimbang', new.journal_id using errcode = 'check_violation';
  end if;
  return null;
end $$;
do $$ begin
  if not exists (select from pg_trigger where tgname = 'entry_balanced') then
    create constraint trigger entry_balanced after insert on entry
      deferrable initially deferred for each row execute function check_journal_balance();
  end if;
end $$;

do $$
declare t text;
begin
  foreach t in array array['import', 'sale', 'credit', 'batch', 'line', 'suggestion', 'layout', 'review', 'journal', 'entry'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists own_rows on %I', t);
    execute format('create policy own_rows on %I using (workspace_id = (select current_workspace())) with check (workspace_id = (select current_workspace()))', t);
  end loop;
end $$;
alter table workspace enable row level security;
drop policy if exists own_rows on workspace;
create policy own_rows on workspace using (id = (select current_workspace()));

grant usage on schema public to selisih_app;
grant select on workspace, import, sale, credit, batch, line, suggestion, layout, review, journal, entry to selisih_app;
-- Jurnal hanya bisa ditambah. Koreksi dilakukan dengan jurnal balik, bukan mengubah yang lama.
grant insert on import, sale, credit, batch, line, suggestion, layout, review, journal, entry to selisih_app;
grant update (credit_id) on batch to selisih_app;
grant update (sale_id, method) on line to selisih_app;
grant update (held) on sale, credit to selisih_app;
grant update (used_at) on workspace to selisih_app;
grant update (layout, used_at) on layout to selisih_app;
grant update (status, note, updated_at) on review to selisih_app;
grant delete on suggestion, review to selisih_app;
