import { clampStr, normalizeBdPhone, taka } from './util';

/**
 * Optional details a client can leave at checkout, so the team does not have to ask for them again
 * while building the site (footer contacts, domain, trade licence). All optional; stored as JSON on the order.
 */
export const SITE_INFO_FIELDS = {
  domain: 'পছন্দের ডোমেইন',
  address: 'ব্যবসার ঠিকানা',
  trade_license: 'ট্রেড লাইসেন্স নম্বর',
  phone: 'ফুটারের ফোন / হোয়াটসঅ্যাপ',
  email: 'ফুটারের ইমেইল',
  social: 'ফেসবুক পেজ / সোশ্যাল লিংক',
  note: 'আর কিছু জানাতে চান',
} as const;
export type SiteInfo = Partial<Record<keyof typeof SITE_INFO_FIELDS, string>>;

const MAX: Record<keyof typeof SITE_INFO_FIELDS, number> = { domain: 120, address: 300, trade_license: 60, phone: 40, email: 200, social: 300, note: 1000 };

/** Reads `site_<field>` from a checkout body; unknown keys are dropped, every value is trimmed and capped. */
export function readSiteInfo(body: Record<string, unknown>): SiteInfo {
  const out: SiteInfo = {};
  for (const k of Object.keys(SITE_INFO_FIELDS) as (keyof typeof SITE_INFO_FIELDS)[]) {
    const raw = clampStr(body[`site_${k}`], MAX[k]).trim();
    const v = k === 'note' ? raw : raw.replace(/\s+/g, ' ');
    if (v) out[k] = k === 'domain' ? v.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '') : v;
  }
  return out;
}

export function parseSiteInfo(json: string | null | undefined): SiteInfo {
  try { const v = JSON.parse(json || '{}'); return v && typeof v === 'object' ? (v as SiteInfo) : {}; } catch { return {}; }
}

/** [label, value] pairs in a fixed order, for emails, WhatsApp text and the admin. */
export function siteInfoPairs(info: SiteInfo): [string, string][] {
  return (Object.keys(SITE_INFO_FIELDS) as (keyof typeof SITE_INFO_FIELDS)[]).filter((k) => info[k]).map((k) => [SITE_INFO_FIELDS[k], info[k]!]);
}

export interface SourceFields {
  utm_source?: string | null; utm_medium?: string | null; utm_campaign?: string | null; utm_content?: string | null;
  fbclid?: string | null; landing_page_id?: number | null; referral_code?: string | null; source_url?: string | null; kind?: string | null;
}
export type SourceKey = 'facebook' | 'google' | 'landing' | 'referral' | 'campaign' | 'direct';

/**
 * Where an order (or lead) came from, in one short label: Facebook/Instagram ad, Google, a landing page,
 * a referral code, another UTM campaign, or the site itself.
 */
export function sourceOf(o: SourceFields): { key: SourceKey; label: string; detail: string } {
  const src = (o.utm_source || '').toLowerCase();
  const med = (o.utm_medium || '').toLowerCase();
  const paid = /cpc|ppc|paid|ads?$|cpm|social_paid/.test(med);
  const lp = o.landing_page_id ? `ল্যান্ডিং পেজ #${o.landing_page_id}` : '';
  const detail = [o.utm_campaign, o.utm_content].filter(Boolean).join(' / ');
  let key: SourceKey;
  let label: string;
  if (o.fbclid || /facebook|^fb|instagram|^ig$|meta|messenger/.test(src)) { key = 'facebook'; label = o.fbclid || paid ? 'ফেসবুক/ইনস্টাগ্রাম বিজ্ঞাপন' : 'ফেসবুক/ইনস্টাগ্রাম'; }
  else if (/google|youtube/.test(src)) { key = 'google'; label = paid ? 'গুগল বিজ্ঞাপন' : 'গুগল'; }
  else if (o.landing_page_id) { key = 'landing'; label = 'ল্যান্ডিং পেজ'; }
  else if (o.referral_code) { key = 'referral'; label = `রেফারেল (${o.referral_code})`; }
  else if (src) { key = 'campaign'; label = o.utm_source!; }
  else { key = 'direct'; label = 'ওয়েবসাইট (সরাসরি)'; }
  if (lp && key !== 'landing') label += ` → ${lp}`;
  else if (key === 'landing') label = lp;
  return { key, label, detail };
}

export interface OrderSummaryInput {
  order_number: string; customer_name: string; customer_phone: string; customer_email?: string; business_name?: string; total: number; kind?: string;
}

/** The message the client sends us on WhatsApp after ordering: everything we need, already written. */
export function orderWhatsappText(o: OrderSummaryInput, items: string[], info: SiteInfo): string {
  return [
    'আসসালামু আলাইকুম, আমি ওয়েবসাইট থেকে অর্ডার করেছি।',
    `অর্ডার নম্বর: ${o.order_number}`,
    `${o.kind === 'course' ? 'কোর্স' : 'প্যাকেজ'}: ${items.join(', ')}`,
    `মোট: ${taka(o.total)}`,
    `নাম: ${o.customer_name}`,
    `মোবাইল: ${o.customer_phone}`,
    o.customer_email ? `ইমেইল: ${o.customer_email}` : '',
    o.business_name ? `ব্যবসার নাম: ${o.business_name}` : '',
    ...siteInfoPairs(info).map(([k, v]) => `${k}: ${v}`),
  ].filter(Boolean).join('\n');
}

/** Team alert text for a new order / payment, with a one-tap WhatsApp link to the client. */
export function orderAlertText(o: OrderSummaryInput & SourceFields & { payment_method?: string; is_internal?: number }, items: string[], info: SiteInfo, headline: string, adminUrl: string): string {
  const src = sourceOf(o);
  return [
    `${o.is_internal ? '🧪 টেস্ট অর্ডার (আপনার নিজের ব্রাউজার) — ' : ''}${headline}`,
    `অর্ডার: ${o.order_number} — ${taka(o.total)}`,
    `${o.kind === 'course' ? 'কোর্স' : 'প্যাকেজ'}: ${items.join(', ')}`,
    `নাম: ${o.customer_name}`,
    `মোবাইল: ${o.customer_phone}`,
    o.customer_email ? `ইমেইল: ${o.customer_email}` : '',
    o.business_name ? `ব্যবসা: ${o.business_name}` : '',
    o.payment_method ? `পেমেন্ট মাধ্যম: ${o.payment_method}` : '',
    `উৎস: ${src.label}${src.detail ? ` (${src.detail})` : ''}`,
    ...siteInfoPairs(info).map(([k, v]) => `${k}: ${v}`),
    `হোয়াটসঅ্যাপে কথা বলুন: https://wa.me/${normalizeBdPhone(o.customer_phone) || o.customer_phone.replace(/\D/g, '')}`,
    `অ্যাডমিনে দেখুন: ${adminUrl}`,
  ].filter(Boolean).join('\n');
}
