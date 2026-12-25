-- Website <-> Royal Roots App enquiry sync. Additive only: no rows or columns are removed.
alter table public.customer_enquiries
  add column if not exists enquiry_ref text,
  add column if not exists client_id uuid,
  add column if not exists subject text,
  add column if not exists assigned_name text,
  add column if not exists follow_up_date date,
  add column if not exists updated_by text,
  add column if not exists retry_count integer not null default 0;

create sequence if not exists public.customer_enquiry_ref_seq;
grant usage on sequence public.customer_enquiry_ref_seq to anon, authenticated, service_role;
update public.customer_enquiries set enquiry_ref = 'ENQ-' || to_char(created_at at time zone 'Asia/Kolkata','YYMMDD') || '-' || lpad(nextval('public.customer_enquiry_ref_seq')::text, 4, '0') where enquiry_ref is null;
alter table public.customer_enquiries
  alter column enquiry_ref set default ('ENQ-' || to_char(now() at time zone 'Asia/Kolkata','YYMMDD') || '-' || lpad(nextval('public.customer_enquiry_ref_seq')::text, 4, '0')),
  alter column enquiry_ref set not null;
create unique index if not exists customer_enquiries_ref_key on public.customer_enquiries (enquiry_ref);
create unique index if not exists customer_enquiries_client_key on public.customer_enquiries (client_id);

alter table public.customer_enquiries drop constraint customer_enquiries_status_check;
alter table public.customer_enquiries add constraint customer_enquiries_status_check check (status in
  ('new','pending','reviewing','quote_draft','awaiting_approval','approved','contacted','quotation_sent','converted','rejected','closed'));
alter table public.customer_enquiries drop constraint customer_enquiries_channel_check;
alter table public.customer_enquiries add constraint customer_enquiries_channel_check check (channel in
  ('website','whatsapp','contact_form','website_ai_chat','manual'));

alter policy "Public can submit customer enquiries" on public.customer_enquiries with check (
  length(trim(customer_name)) between 2 and 120
  and length(regexp_replace(phone,'[^0-9]','','g')) between 7 and 15
  and status = 'new' and assigned_to is null and quotation_amount is null and approved_by is null and approved_at is null
  and assigned_name is null and follow_up_date is null and updated_by is null);

-- History / audit log. Kept even if an enquiry is deleted.
create table if not exists public.customer_enquiry_events (
  id bigint generated always as identity primary key,
  enquiry_id uuid not null,
  at timestamptz not null default now(),
  actor text not null default 'system',
  kind text not null,
  detail text not null default '',
  client_id uuid unique
);
create index if not exists customer_enquiry_events_enquiry on public.customer_enquiry_events (enquiry_id, at);
alter table public.customer_enquiry_events enable row level security;
revoke all on public.customer_enquiry_events from anon, authenticated;
grant select on public.customer_enquiry_events to authenticated;
grant select, insert on public.customer_enquiry_events to service_role;
create policy "Sales admins can read enquiry history" on public.customer_enquiry_events
  for select to authenticated using ((select private.is_product_admin()));

create or replace function private.log_enquiry_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who text; ch text := '';
begin
  if tg_op = 'INSERT' then
    insert into public.customer_enquiry_events(enquiry_id, actor, kind, detail) values (new.id, 'website', 'received', new.channel);
    return new;
  end if;
  who := case when auth.uid() is not null then 'website admin' else coalesce(nullif(case when tg_op = 'DELETE' then old.updated_by else new.updated_by end,''), 'app') end;
  if tg_op = 'DELETE' then
    insert into public.customer_enquiry_events(enquiry_id, actor, kind, detail) values (old.id, who, 'deleted', old.enquiry_ref || ' ' || old.customer_name);
    return old;
  end if;
  if new.status is distinct from old.status then ch := ch || 'status: ' || old.status || ' → ' || new.status || '; '; end if;
  if new.assigned_name is distinct from old.assigned_name then ch := ch || 'assigned: ' || coalesce(nullif(new.assigned_name,''),'nobody') || '; '; end if;
  if new.follow_up_date is distinct from old.follow_up_date then ch := ch || 'follow-up: ' || coalesce(new.follow_up_date::text,'none') || '; '; end if;
  if new.quotation_amount is distinct from old.quotation_amount then ch := ch || 'quotation: ' || coalesce(new.quotation_amount::text,'none') || '; '; end if;
  if new.internal_notes is distinct from old.internal_notes then ch := ch || 'notes edited; '; end if;
  if (new.customer_name, new.company_name, new.phone, new.email, new.product, new.quantity, new.delivery_location, new.comments)
     is distinct from (old.customer_name, old.company_name, old.phone, old.email, old.product, old.quantity, old.delivery_location, old.comments)
  then ch := ch || 'customer details changed; '; end if;
  if ch <> '' then
    insert into public.customer_enquiry_events(enquiry_id, actor, kind, detail) values (new.id, who, 'change', rtrim(ch, '; '));
  end if;
  return new;
end $$;
drop trigger if exists customer_enquiries_audit on public.customer_enquiries;
create trigger customer_enquiries_audit after insert or update or delete on public.customer_enquiries
  for each row execute function private.log_enquiry_change();

-- Website entry point: safe to call again with the same client_id (offline retries), and adds
-- follow-up information to an open enquiry instead of creating a duplicate.
create or replace function public.submit_enquiry(p jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_client uuid := (p->>'client_id')::uuid;
  v_name text := left(trim(coalesce(p->>'customer_name','')), 120);
  v_phone text := left(trim(coalesce(p->>'phone','')), 40);
  v_digits text := regexp_replace(coalesce(p->>'phone',''), '[^0-9]', '', 'g');
  v_email text := nullif(left(trim(coalesce(p->>'email','')), 200), '');
  v_company text := nullif(left(trim(coalesce(p->>'company_name','')), 200), '');
  v_product text := nullif(left(trim(coalesce(p->>'product','')), 200), '');
  v_subject text := nullif(left(trim(coalesce(p->>'subject','')), 200), '');
  v_qty text := nullif(left(trim(coalesce(p->>'quantity','')), 200), '');
  v_loc text := nullif(left(trim(coalesce(p->>'delivery_location','')), 200), '');
  v_spec text := nullif(left(trim(coalesce(p->>'specification','')), 500), '');
  v_msg text := nullif(left(trim(coalesce(p->>'comments','')), 2000), '');
  v_date date := case when p->>'required_delivery_date' ~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|1\d|2[0-8])$' then (p->>'required_delivery_date')::date end;
  v_channel text := case when p->>'channel' in ('website','whatsapp','contact_form','website_ai_chat') then p->>'channel' else 'website' end;
  v_url text := left(p->>'source_url', 500);
  v_old public.customer_enquiries;
  v_ref text;
begin
  if v_client is null or length(v_name) < 2 or length(v_digits) not between 7 and 15 then
    raise exception 'invalid enquiry';
  end if;
  perform pg_advisory_xact_lock(hashtext(right(v_digits, 10)));
  select enquiry_ref into v_ref from public.customer_enquiries where client_id = v_client;
  if found then return v_ref; end if;
  select e.enquiry_ref into v_ref from public.customer_enquiry_events h join public.customer_enquiries e on e.id = h.enquiry_id where h.client_id = v_client;
  if found then return v_ref; end if;
  if (select count(*) from public.customer_enquiries e left join public.customer_enquiry_events h on h.enquiry_id = e.id and h.kind = 'customer_update'
      where right(regexp_replace(e.phone,'[^0-9]','','g'), 10) = right(v_digits, 10)
        and coalesce(h.at, e.created_at) > now() - interval '1 hour') >= 10 then
    raise exception 'too many enquiries';
  end if;
  select * into v_old from public.customer_enquiries
   where right(regexp_replace(phone,'[^0-9]','','g'), 10) = right(v_digits, 10)
     and lower(trim(customer_name)) = lower(v_name)
     and (v_product is null or product is null or lower(product) = lower(v_product))
     and status not in ('converted','closed','rejected')
     and created_at > now() - interval '7 days'
   order by created_at desc limit 1 for update;
  if found then
    insert into public.customer_enquiry_events(enquiry_id, actor, kind, detail, client_id)
      values (v_old.id, 'customer', 'customer_update',
              concat_ws(' | ', v_product, 'qty ' || v_qty, v_loc, v_email, v_spec, v_msg), v_client);
    update public.customer_enquiries set
      email = coalesce(email, v_email), company_name = coalesce(company_name, v_company),
      product = coalesce(product, v_product), subject = coalesce(subject, v_subject),
      quantity = coalesce(quantity, v_qty), delivery_location = coalesce(delivery_location, v_loc),
      specification = coalesce(specification, v_spec), required_delivery_date = coalesce(required_delivery_date, v_date),
      comments = case when v_msg is null or position(v_msg in coalesce(comments,'')) > 0 then comments
                      else left(concat_ws(E'\n+ ', comments, v_msg), 4000) end,
      updated_by = 'customer', updated_at = now()
     where id = v_old.id;
    return v_old.enquiry_ref;
  end if;
  insert into public.customer_enquiries(client_id, customer_name, company_name, phone, email, product, subject, specification,
      quantity, delivery_location, required_delivery_date, comments, channel, source_url, retry_count)
    values (v_client, v_name, v_company, v_phone, v_email, v_product, v_subject, v_spec,
      v_qty, v_loc, v_date, v_msg, v_channel, v_url, case when p->>'attempt' ~ '^\d{1,4}$' then greatest((p->>'attempt')::int - 1, 0) else 0 end)
    returning enquiry_ref into v_ref;
  return v_ref;
end $$;
revoke all on function public.submit_enquiry(jsonb) from public;
grant execute on function public.submit_enquiry(jsonb) to anon, authenticated, service_role;
