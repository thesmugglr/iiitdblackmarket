import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { formatInr, loadDealSummary, toDealSummary } from '../src/lib/dealStats.ts'

test('toDealSummary maps the database row and treats missing values as zero', () => {
  assert.deepEqual(toDealSummary({ deals_total: '3', deals_7d: 1, deals_30d: 2, amount_inr_total: '1500', rated_smooth: 1, rated_not_smooth: 0, unrated: 2, listings_sold: 4 }),
    { total: 3, week: 1, month: 2, amountInr: 1500, smooth: 1, notSmooth: 0, unrated: 2, listingsSold: 4 })
  assert.deepEqual(toDealSummary({}), { total: 0, week: 0, month: 0, amountInr: 0, smooth: 0, notSmooth: 0, unrated: 0, listingsSold: 0 })
})

test('loadDealSummary fails when the caller is not an admin (no row) or the call errors', async () => {
  await assert.rejects(loadDealSummary({ rpc: async () => ({ data: [], error: null }) }), /unavailable/)
  await assert.rejects(loadDealSummary({ rpc: async () => ({ data: null, error: { message: 'x' } }) }), /unavailable/)
  const s = await loadDealSummary({ rpc: async (name) => ({ data: name === 'deal_summary' ? [{ deals_total: 2 }] : null, error: null }) })
  assert.equal(s.total, 2)
})

test('formatInr uses Indian digit grouping', () => {
  assert.equal(formatInr(125000), '₹1,25,000')
  assert.equal(formatInr(0), '₹0')
})

test('deal_summary: totals for admins, nothing for members, refused for anonymous callers', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`
    create role authenticated; create role anon; create role service_role;
    create schema auth; create schema storage;
    create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}',raw_app_meta_data jsonb default '{}',email_confirmed_at timestamptz default now());
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);
    alter table storage.objects enable row level security;
    create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name,'/') $$;
    create publication supabase_realtime;
  `)
  const directory = new URL('../../supabase/migrations/', import.meta.url)
  const initial = await readFile(new URL('0001_init.sql', directory), 'utf8')
  await db.exec(initial.replace('create extension if not exists pgcrypto;', ''))
  await db.exec('grant usage on schema public,auth,storage to authenticated,anon; grant all on all tables in schema public,storage to authenticated,anon;')
  for (const name of (await readdir(directory)).filter(n => n.endsWith('.sql') && n !== '0001_init.sql').sort()) await db.exec(await readFile(new URL(name, directory), 'utf8'))
  const admin = randomUUID(), seller = randomUUID(), buyer = randomUUID()
  for (const [id, name] of [[admin, 'admin'], [seller, 'seller'], [buyer, 'buyer']]) await db.query('insert into auth.users(id,email) values($1,$2)', [id, `${name}.deal-fixture@iiitd.ac.in`])
  await db.exec("update profiles set status='approved'")
  await db.query("update profiles set role='admin' where id=$1", [admin])
  const listing = (status) => db.query(`insert into listings(seller_id,title,listing_type,category,condition,price_inr,status) values($1,'Fixture item','sale','books','good',100,$2)`, [seller, status])
  await listing('sold'); await listing('sold'); await listing('active')
  const deal = (amount, smooth, age) => db.query(`insert into deals(seller_id,buyer_id,title,amount_inr,smooth,created_at) values($1,$2,'Fixture deal',$3,$4,now() - $5::interval)`, [seller, buyer, amount, smooth, age])
  await deal(500, true, '1 day'); await deal(300, false, '10 days'); await deal(200, null, '40 days')
  const as = async (id, role) => { await db.exec(`reset role; set role ${role}`); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id ?? '']) }

  await as(null, 'anon')
  await assert.rejects(db.query('select * from deal_summary()'), /permission denied/)
  await as(buyer, 'authenticated')
  assert.equal((await db.query('select * from deal_summary()')).rows.length, 0, 'members see nothing')
  await as(admin, 'authenticated')
  const rows = (await db.query('select * from deal_summary()')).rows
  assert.equal(rows.length, 1)
  assert.deepEqual(toDealSummary(rows[0]), { total: 3, week: 1, month: 2, amountInr: 1000, smooth: 1, notSmooth: 1, unrated: 1, listingsSold: 2 })
})
