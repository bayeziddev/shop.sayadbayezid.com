#!/usr/bin/env node
/**
 * Static storefront export for GitHub Pages.
 *
 * The Cloudflare Worker stays the backend (Hono API, payments, admin, client portal, invoices, images).
 * This script saves a static copy of the PUBLIC pages from the live Worker into ./site so GitHub Pages
 * can serve them on a domain whose DNS lives elsewhere (e.g. shop.sayadbayezid.com at Hostinger:
 * one CNAME record `shop → <user>.github.io`).
 *
 * In the copied pages, the browser JS sends every /api/* call to the Worker (meta sb-api-base) and
 * images are loaded from the Worker; the Worker allows that origin via CORS (PUBLIC_SITE_URL).
 *
 * When the Worker has its own custom domain (CUSTOM_DOMAIN), that domain is the one real site and this
 * script publishes a forwarding site instead: every old address on the Pages domain (ad links, shared
 * links, search results) lands on the same path of the custom domain, query string and #hash included.
 *
 * Env: WORKER_URL (required)  e.g. https://cwb-agency.<subdomain>.workers.dev
 *      PAGES_DOMAIN (required) e.g. shop.sayadbayezid.com
 *      CUSTOM_DOMAIN (optional) e.g. shop.connectwithbayezid.it.com — first entry wins; turns on forwarding
 *      OUT_DIR (optional, default "site")
 */
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Pages that only make sense on the Worker (private links, server work) are never copied. */
const BACKEND_ONLY = /^\/(admin|api|order|portal|invoice|payments|media|student|learn)(\/|$)/;

/** The admin app and the Worker's _headers file stay on the Worker only. */
export const keepAsset = (src) => !/(^|[\\/])dist[\\/](admin|_headers)([\\/]|$)/.test(src);

/** Point Worker-only resources (uploaded images/videos) at the Worker. */
export function rewriteHtml(html, workerUrl) {
  const base = workerUrl.replace(/\/$/, '');
  return html.replace(/(["'(])\/media\//g, `$1${base}/media/`);
}

/**
 * The admin panel runs on the Worker (it needs the API, cookies and uploads). On the GitHub Pages domain
 * /admin/ is a tiny page that forwards there, so shop.example.com/admin keeps working as an address.
 */
export function adminRedirectHtml(workerUrl) {
  const target = `${workerUrl.replace(/\/$/, '')}/admin/`;
  const t = target.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  return `<!doctype html><html lang="bn"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>অ্যাডমিন প্যানেল</title><meta http-equiv="refresh" content="0; url=${t}"><link rel="canonical" href="${t}"><script>location.replace(${JSON.stringify(target)} + location.hash);</script><style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#0b0a1f;color:#f6f5ff}a{color:#a78bfa}</style></head><body><p>অ্যাডমিন প্যানেলে নিয়ে যাওয়া হচ্ছে… <a href="${t}">এখানে চাপুন</a></p></body></html>\n`;
}

/**
 * The forwarding page for a Pages domain that moved: served as index.html and 404.html, so every path reaches it.
 * The script keeps path, query (utm_*, fbclid) and hash; the meta refresh is the no-JS fallback (home page).
 */
export function forwardHtml(target) {
  const base = `https://${target.replace(/^https?:\/\//, '').replace(/\/.*$/, '')}`;
  const t = base.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  return `<!doctype html><html lang="bn"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex, follow"><title>নতুন ঠিকানায় নিয়ে যাওয়া হচ্ছে…</title><script>location.replace(${JSON.stringify(base)} + location.pathname + location.search + location.hash);</script><meta http-equiv="refresh" content="2; url=${t}/"><link rel="canonical" href="${t}/"><style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#0b0a1f;color:#f6f5ff}a{color:#a78bfa}</style></head><body><p>নতুন ঠিকানায় নিয়ে যাওয়া হচ্ছে… <a href="${t}/">এখানে চাপুন</a></p></body></html>\n`;
}

export async function exportForward({ pagesDomain, target, outDir = 'site', log = console.log }) {
  if (!pagesDomain) throw new Error('PAGES_DOMAIN is not set');
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  const html = forwardHtml(target);
  await writeFile(join(outDir, 'index.html'), html);
  await writeFile(join(outDir, '404.html'), html);
  await writeFile(join(outDir, 'robots.txt'), 'User-agent: *\nAllow: /\n');
  await writeFile(join(outDir, 'CNAME'), `${pagesDomain}\n`);
  await writeFile(join(outDir, '.nojekyll'), '');
  log(`https://${pagesDomain} now forwards every link to https://${target}`);
}

/** "/" → index.html, "/package/x" → package/x.html (GitHub Pages serves it at /package/x). */
export function fileFor(path) {
  const clean = path.split('?')[0].replace(/\/+$/, '');
  return clean === '' ? 'index.html' : `${clean.replace(/^\//, '')}.html`;
}

/** Paths to copy: everything in the Worker's sitemap plus the pages that work fully through the API. */
export function pathsFromSitemap(xml) {
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
  // Each course's enrol page and ad landing page are copied too (kept out of the sitemap on purpose).
  const extra = locs.filter((p) => /^\/course\/[\w-]+$/.test(p)).flatMap((p) => [p.replace(/^\/course\//, '/enroll/'), `/lp${p}`]);
  const all = new Set(['/', ...locs, ...extra, '/checkout', '/account']);
  return [...all].filter((p) => !BACKEND_ONLY.test(p));
}

export async function exportSite({ workerUrl, pagesDomain, outDir = 'site', fetchImpl = fetch, log = console.log }) {
  if (!workerUrl) throw new Error('WORKER_URL is not set');
  if (!pagesDomain) throw new Error('PAGES_DOMAIN is not set');
  const base = workerUrl.replace(/\/$/, '');
  const get = async (path) => {
    const res = await fetchImpl(base + path, { headers: { 'user-agent': 'cwb-static-export' }, redirect: 'manual' });
    return { status: res.status, text: await res.text() };
  };

  // The Worker must already know about the GitHub Pages domain, otherwise the copied pages cannot call its API.
  const home = await get('/');
  if (home.status !== 200) throw new Error(`${base}/ returned HTTP ${home.status} — deploy the Worker first.`);
  if (!home.text.includes('name="sb-api-base"')) {
    throw new Error(
      `The Worker at ${base} is not configured for GitHub Pages yet (no PUBLIC_SITE_URL). ` +
        'Set the GitHub variable PAGES_DOMAIN and re-run the "Deploy to Cloudflare Workers" workflow first.',
    );
  }

  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  // Static assets (CSS, JS, fonts, icons, service worker, manifest) — not the admin app or Worker headers file.
  await cp('dist', outDir, { recursive: true, filter: keepAsset });

  const sitemap = await get('/sitemap.xml');
  const paths = pathsFromSitemap(sitemap.status === 200 ? sitemap.text : '');
  let ok = 0;
  const failed = [];
  for (const path of paths) {
    const page = path === '/' ? home : await get(path);
    if (page.status !== 200) {
      failed.push(`${path} (HTTP ${page.status})`);
      continue;
    }
    const file = join(outDir, fileFor(path));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, rewriteHtml(page.text, base));
    ok++;
  }
  const notFound = await get('/__page_not_found__');
  await writeFile(join(outDir, '404.html'), rewriteHtml(notFound.text, base));
  if (sitemap.status === 200) await writeFile(join(outDir, 'sitemap.xml'), sitemap.text);
  const robots = await get('/robots.txt');
  if (robots.status === 200) await writeFile(join(outDir, 'robots.txt'), robots.text);
  await mkdir(join(outDir, 'admin'), { recursive: true });
  await writeFile(join(outDir, 'admin', 'index.html'), adminRedirectHtml(base));
  await writeFile(join(outDir, 'CNAME'), `${pagesDomain}\n`);
  await writeFile(join(outDir, '.nojekyll'), '');

  log(`Exported ${ok} pages from ${base} for https://${pagesDomain}`);
  if (failed.length) log(`::warning::Skipped ${failed.length} page(s): ${failed.join(', ')}`);
  return { ok, failed, paths };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const pagesDomain = (process.env.PAGES_DOMAIN || '').trim();
  const moved = (process.env.CUSTOM_DOMAIN || '').split(',').map((d) => d.trim().toLowerCase()).find((d) => d && d !== pagesDomain.toLowerCase());
  const outDir = process.env.OUT_DIR || 'site';
  (moved ? exportForward({ pagesDomain, target: moved, outDir }) : exportSite({ workerUrl: process.env.WORKER_URL, pagesDomain, outDir })).catch((e) => {
    console.log(`::error title=Static export::${e.message}`);
    process.exit(1);
  });
}
