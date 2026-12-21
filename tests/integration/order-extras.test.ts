import { SELF, env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import orderFixture from '../fixtures/create-order.json';
import loginFixture from '../fixtures/admin-login.json';

const BASE = 'http://localhost:8787';
const json = (body: unknown, headers: Record<string, string> = {}) => ({ method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const call = async (path: string, init?: RequestInit) => {
  const r = await SELF.fetch(BASE + path, init);
  return { status: r.status, body: (await r.json().catch(() => ({}))) as any };
};
async function setSetting(key: string, value: unknown) {
  await env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, JSON.stringify(value)).run();
  await env.KV.delete('settings:v1');
}
const setChatNumber = (n: string) => env.DB.prepare('UPDATE chat_settings SET whatsapp_number = ? WHERE id = 1').bind(n).run();
async function items() {
  const p = (await call('/api/packages/gadget-market')).body.data;
  return [{ packageId: p.id, addons: [] }];
}
async function adminHeaders(): Promise<Record<string, string>> {
  await call('/api/admin/auth/setup', json(loginFixture.setup));
  const r = await SELF.fetch(BASE + '/api/admin/auth/login', json(loginFixture.login));
  return { cookie: (r.headers.get('set-cookie') || '').split(';')[0], 'x-requested-with': 'admin', origin: BASE };
}
const waitFor = async <T>(fn: () => Promise<T | null | undefined>, tries = 40): Promise<T | null> => {
  for (let i = 0; i < tries; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 25)); }
  return null;
};

describe('checkout site details, order alerts and WhatsApp hand-off', () => {
  it('stores the optional site details, alerts the team and drafts the WhatsApp message', async () => {
    await setSetting('bank_details', 'পরীক্ষা ব্যাংক, হিসাব ১২৩');
    await setSetting('lead_alert_emails', 'owner@example.com');
    await setSetting('whatsapp_number', '');
    await setSetting('whatsapp_link', 'https://wa.me/message/TESTSHORT1');
    await setChatNumber('');
    const { items: _i, ...rest } = orderFixture;
    const r = await call('/api/orders', json({
      ...rest, items: await items(), payment_method: 'bank_transfer',
      site_domain: 'https://AmarShop.com/', site_address: 'মিরপুর ১০, ঢাকা', site_trade_license: 'TRAD/123', site_phone: '01711000000', site_email: 'info@amarshop.com', site_social: 'facebook.com/amarshop', site_hack: 'x',
      attribution: { utm_source: 'facebook', utm_medium: 'paid_social', utm_campaign: 'winter', fbclid: 'abc' },
    }));
    expect(r.status).toBe(201);
    const row = await env.DB.prepare('SELECT id, site_info FROM orders WHERE order_number = ?').bind(r.body.data.orderNumber).first<{ id: number; site_info: string }>();
    expect(JSON.parse(row!.site_info)).toEqual({ domain: 'amarshop.com', address: 'মিরপুর ১০, ঢাকা', trade_license: 'TRAD/123', phone: '01711000000', email: 'info@amarshop.com', social: 'facebook.com/amarshop' });

    // One email alert per order (Resend is not configured in tests, so it is logged as skipped — never faked).
    const logged = await waitFor(() => env.DB.prepare("SELECT status, error, subject FROM notification_log WHERE channel = 'email' AND order_id = ?").bind(row!.id).first<{ status: string; error: string; subject: string }>());
    expect(logged).toMatchObject({ status: 'skipped', error: 'not_configured' });
    expect(logged!.subject).toContain(r.body.data.orderNumber);

    // A short wa.me/message link cannot carry text: the page offers the message to copy.
    let page = await (await SELF.fetch(BASE + r.body.data.orderUrl)).text();
    expect(page).toContain('href="https://wa.me/message/TESTSHORT1"');
    expect(page).toMatch(/data-wa-copy="[^"]*অর্ডার নম্বর: /);
    expect(page).toContain('পছন্দের ডোমেইন: amarshop.com');

    // With a number, WhatsApp opens with the text already typed.
    await setSetting('whatsapp_number', '8801800000000');
    page = await (await SELF.fetch(BASE + r.body.data.orderUrl)).text();
    expect(page).toContain('https://wa.me/8801800000000?text=');
    expect(page).toContain('data-wa-copy=""');

    // Bad footer email is refused, everything else stays optional.
    const bad = await call('/api/orders', json({ ...rest, items: await items(), payment_method: 'bank_transfer', site_email: 'not-an-email' }));
    expect(bad.status).toBe(422);

    // The admin sees where the order came from and the site details.
    const h = await adminHeaders();
    const d = await (await SELF.fetch(`${BASE}/api/admin/orders/${row!.id}`, { headers: h })).json() as any;
    expect(d.data.order.source).toMatchObject({ key: 'facebook', label: 'ফেসবুক/ইনস্টাগ্রাম বিজ্ঞাপন' });
    expect(d.data.order.site_info).toContainEqual(['ট্রেড লাইসেন্স নম্বর', 'TRAD/123']);
    const list = await (await SELF.fetch(`${BASE}/api/admin/orders`, { headers: h })).json() as any;
    expect(list.data.items.find((o: any) => o.id === row!.id).source.key).toBe('facebook');
  });

  it('lead box hand-off returns the chosen options as a WhatsApp summary', async () => {
    await setSetting('whatsapp_number', '');
    await setSetting('whatsapp_link', 'https://wa.me/message/TESTSHORT1');
    await setChatNumber('');
    const r = await call('/api/leads', json({ source: 'leadbox', name: 'রহিম', phone: '01712345678', answers: { site_type: 'ই-কমার্স', category: 'পোশাক', timeline: 'এই সপ্তাহে' } }));
    expect(r.status).toBe(201);
    expect(r.body.data.whatsappUrl).toBe('https://wa.me/message/TESTSHORT1');
    expect(r.body.data.whatsappCopy).toBe(true);
    expect(r.body.data.whatsappText).toContain('• ওয়েবসাইটের ধরন: ই-কমার্স');
    expect(r.body.data.whatsappText).toContain('• ব্যবসার ধরন: পোশাক');
  });
});
