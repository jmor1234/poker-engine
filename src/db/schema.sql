-- Idempotent. Applied with `npm run db:schema`. Money and time are bigint cents / epoch milliseconds.

create table if not exists accounts (
  user_id       text    primary key,
  bankroll      bigint  not null check (bankroll >= 0),
  last_bonus_at bigint,
  version       bigint  not null check (version >= 0)
);

create table if not exists ledger (
  user_id    text   not null references accounts (user_id),
  version    bigint not null,
  kind       text   not null check (kind in ('welcome', 'bonus', 'buyIn', 'cashOut', 'gift')),
  amount     bigint not null,
  at         bigint not null,
  key        text   not null,
  session_id text,
  table_id   text,
  primary key (user_id, version)
);
-- For a ledger created before the column existed. Every row written then was a Kitchen Table join, the only table the
-- app ever sat at, so the data is made true once rather than guessed at on every read. A no-op on every later run.
alter table ledger add column if not exists table_id text;
-- The kind list grew (gift, 2026-09-06). Re-stating the constraint is how an existing table picks it up; idempotent.
alter table ledger drop constraint if exists ledger_kind_check;
alter table ledger add constraint ledger_kind_check check (kind in ('welcome', 'bonus', 'buyIn', 'cashOut', 'gift'));
update ledger set table_id = 'kitchen' where table_id is null and key like '%:join';
-- Idempotency: a repeated key is an already-applied posting, never a second one.
create unique index if not exists ledger_user_key on ledger (user_id, key);

create table if not exists hands (
  user_id    text      not null,
  session_id text      not null,
  hand_index bigint    not null,
  saved_seq  bigserial not null,
  record     jsonb     not null,
  saved_at   bigint,
  primary key (user_id, session_id, hand_index)
);
-- For hands saved before this column existed. Nullable on purpose: those rows have no saved time. 2026-09-15.
alter table hands add column if not exists saved_at bigint;

-- No policies: nothing is readable through the Data API. The owner connection bypasses RLS.
alter table accounts enable row level security;
alter table ledger   enable row level security;
alter table hands    enable row level security;
