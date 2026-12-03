-- One database, two folders.
-- servicetitan: a SIMULATED stand-in for Summit Air's ServiceTitan.
-- dashboard:    our own records of what the agent did.
create schema if not exists servicetitan;
create schema if not exists dashboard;

create table if not exists servicetitan.customers (
  id text primary key, first_name text not null, last_name text not null,
  phone text not null, street text not null, unit text, borough text not null,
  zip text not null, property_type text not null default 'residential');
-- How to get in, and any pets. For the technician only; the agent never reads it out.
alter table servicetitan.customers add column if not exists access_notes text;
create index if not exists customers_phone on servicetitan.customers (phone);

create table if not exists servicetitan.memberships (
  id text primary key, customer_id text not null references servicetitan.customers(id),
  plan text not null, expires_on date not null);

create table if not exists servicetitan.technicians (
  id text primary key, name text not null, boroughs text[] not null, on_call boolean not null default false);

create table if not exists servicetitan.time_slots (
  id text primary key, technician_id text not null references servicetitan.technicians(id),
  starts_at timestamptz not null, ends_at timestamptz not null,
  priority_only boolean not null default false,
  status text not null default 'open' check (status in ('open','booked')),
  unique (technician_id, starts_at)); -- no technician is in two places at once

create table if not exists servicetitan.visits (
  id text primary key,
  call_id text not null unique,                                    -- a retry can't book twice
  slot_id text not null unique references servicetitan.time_slots(id), -- two callers can't share a time
  customer_id text references servicetitan.customers(id),
  name text not null, phone text not null, street text not null, unit text,
  borough text not null, zip text not null,
  property_type text not null check (property_type = 'residential'), -- residential-only, enforced here too
  issue_type text not null, issue text not null, system_type text, access_notes text,
  occupants text, member_status text not null, urgency text not null,
  created_at timestamptz not null default now());

create table if not exists servicetitan.callbacks (
  id text primary key, call_id text not null, reason text not null, name text, phone text,
  summary text not null, status text not null default 'open', created_at timestamptz not null default now(),
  unique (call_id, reason));

create table if not exists dashboard.accounts (id text primary key, name text not null, note text);
create table if not exists dashboard.agents (
  id text primary key, account_id text not null references dashboard.accounts(id),
  name text not null, phone text, cartesia_agent_id text, model text);
create table if not exists dashboard.calls (
  id text primary key, agent_id text not null references dashboard.agents(id),
  source text not null default 'phone', caller_id text,
  started_at timestamptz not null default now(), ended_at timestamptz, end_reason text,
  outcome text, urgency text, urgency_reason text, version text,
  facts jsonb not null default '{}', facts_turn int not null default 0,
  state jsonb not null default '{}');
create table if not exists dashboard.call_steps (
  id bigserial primary key, call_id text not null references dashboard.calls(id) on delete cascade,
  turn int not null, kind text not null, data jsonb not null default '{}', ms int,
  created_at timestamptz not null default now());
create index if not exists call_steps_call on dashboard.call_steps (call_id, id);
create table if not exists dashboard.alerts (
  id text primary key, call_id text not null references dashboard.calls(id) on delete cascade,
  kind text not null, summary text not null,
  status text not null default 'new' check (status in ('new','off','calling','accepted','no_answer','failed')),
  attempts int not null default 0, cartesia_call_id text, accepted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (call_id, kind)); -- one alert per emergency

-- Added after review.
alter table servicetitan.visits add column if not exists started text;
alter table dashboard.alerts drop constraint if exists alerts_status_check;
alter table dashboard.alerts add constraint alerts_status_check check (status in ('new','off','calling','accepted','declined','no_answer','failed','capped','cancelled'));

-- What Summit Air did before, so Casey can recognize returning customers.
create table if not exists servicetitan.past_visits (
  id text primary key, customer_id text not null references servicetitan.customers(id),
  visited_on date not null, work text not null, system text, technician text);
