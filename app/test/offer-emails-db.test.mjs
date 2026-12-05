import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'

test('offer emails: secret check, opt-out, one email per offer, anti-flood limits, private tables', async t => {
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

  const seller = randomUUID(), buyer = randomUUID(), buyer2 = randomUUID()
  for (const [id, name] of [[seller, 'seller'], [buyer, 'buyer'], [buyer2, 'buyer2']]) await db.query('insert into auth.users(id,email) values($1,$2)', [id, `${name}.offer-email-fixture@iiitd.ac.in`])
  await db.exec("update profiles set status='approved'")
  await db.query("update profiles set display_name='Ravi' where id=$1", [buyer])
  const secret = (await db.query('select secret from email_config')).rows[0].secret
  assert.ok(secret.length >= 32)
  const listing = async (title) => (await db.query(`insert into listings(seller_id,title,listing_type,category,condition,price_inr) values($1,$2,'sale','cycles','good',1500) returning id`, [seller, title])).rows[0].id
  const conversation = async (l, b) => (await db.query('insert into conversations(listing_id,buyer_id,seller_id) values($1,$2,$3) returning id', [l, b, seller])).rows[0].id
  const offer = async (l, c, b, amount = 1200) => (await db.query('insert into offers(conversation_id,listing_id,buyer_id,amount_inr) values($1,$2,$3,$4) returning id', [c, l, b, amount])).rows[0].id
  const as = async (id, role) => { await db.exec(`reset role; set role ${role}`); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id ?? '']) }
  const claimAs = async (id, s = secret) => { await as(null, 'anon'); try { return (await db.query('select offer_email_claim($1,$2) as c', [id, s])).rows[0].c } finally { await db.exec('reset role') } }

  const cycle = await listing('Cycle'), c1 = await conversation(cycle, buyer)
  const o1 = await offer(cycle, c1, buyer)
  await assert.rejects(claimAs(o1, 'wrong'), /Not allowed/)
  const first = await claimAs(o1)
  assert.equal(first.to, 'seller.offer-email-fixture@iiitd.ac.in')
  assert.equal(first.buyer_name, 'Ravi')
  assert.equal(first.title, 'Cycle')
  assert.equal(first.amount_inr, 1200)
  assert.equal(first.asking_inr, 1500)
  assert.equal(first.link, `/inbox/${c1}`)
  assert.equal(await claimAs(o1), null, 'the same offer is never emailed twice')
  assert.equal(await claimAs(await offer(cycle, c1, buyer, 1300)), null, 'same buyer, same listing within 6 hours: no second email')

  const c2 = await conversation(cycle, buyer2)
  const o3 = await offer(cycle, c2, buyer2)
  assert.ok(await claimAs(o3), 'a different buyer still emails')
  await db.query('select offer_email_release($1,$2)', [o3, secret])
  assert.ok(await claimAs(o3), 'a released claim (send failed) can be claimed again')

  await as(seller, 'authenticated')
  assert.equal((await db.query('select my_offer_emails() v')).rows[0].v, true, 'on by default')
  assert.equal((await db.query('select set_offer_emails(false) v')).rows[0].v, false)
  assert.equal((await db.query('select my_offer_emails() v')).rows[0].v, false)
  await assert.rejects(db.query('select * from email_prefs'), /permission denied/)
  await assert.rejects(db.query('select * from offer_emails'), /permission denied/)
  await assert.rejects(db.query('select * from email_config'), /permission denied/)
  await assert.rejects(db.query('select offer_email_claim($1,$2)', [o1, secret]), /permission denied/)
  await db.exec('reset role')
  const lamp = await listing('Lamp'), c3 = await conversation(lamp, buyer)
  assert.equal(await claimAs(await offer(lamp, c3, buyer)), null, 'opted-out sellers get no email')

  await as(seller, 'authenticated'); await db.query('select set_offer_emails(true)'); await db.exec('reset role')
  await db.exec(`insert into offer_emails(offer_id,seller_id) select o.id, '${seller}' from (select id from offers where id not in (select offer_id from offer_emails) limit 1) o`)
  for (let i = 0; i < 20; i++) {
    const l = await listing(`Item ${i}`), c = await conversation(l, buyer2)
    const id = await offer(l, c, buyer2)
    await db.query('insert into offer_emails(offer_id,seller_id,listing_id,buyer_id) values($1,$2,$3,$4) on conflict do nothing', [id, seller, l, buyer2])
  }
  const desk = await listing('Desk'), c4 = await conversation(desk, buyer)
  assert.equal(await claimAs(await offer(desk, c4, buyer)), null, 'at most 20 offer emails per seller per day')

  await as(null, 'anon')
  await assert.rejects(db.query('select set_offer_emails(false)'), /permission denied/)
  await assert.rejects(db.query('select my_offer_emails()'), /permission denied/)
})
