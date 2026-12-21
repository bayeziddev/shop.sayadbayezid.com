import type { Role } from '../../shared/status';

export interface Env {
  DB: D1Database;
  KV: KVNamespace;
  /** Optional: R2 must be enabled on the account. Without it, uploads are disabled but the site works. */
  MEDIA?: R2Bucket;
  ASSETS: Fetcher;
  AI?: Ai;
  BROWSER?: Fetcher;

  // vars
  /** Origin of the Worker itself (payments, emails, portal, admin, API). */
  SITE_URL: string;
  /**
   * Optional public storefront origin when the static pages are hosted elsewhere (GitHub Pages),
   * e.g. https://shop.sayadbayezid.com. Used for canonical URLs, sitemap and CORS.
   */
  PUBLIC_SITE_URL?: string;
  /** Origins of our other sites (the demo hub) allowed to send browsing events to /api/track. See partnerOrigins(). */
  TRACK_PARTNER_ORIGINS?: string;
  APP_ENV: 'production' | 'staging' | 'development' | 'test';
  /** 'live' | 'sandbox'. In sandbox NO Purchase event ever reaches the Meta pixel or CAPI. */
  PAYMENT_MODE: 'live' | 'sandbox';
  META_PIXEL_ID?: string;
  META_GRAPH_VERSION?: string;
  /** owner/name of the GitHub repository (written by the deploy workflow), for the storefront refresh. */
  GITHUB_REPO?: string;

  // secrets (wrangler secret put …) — never sent to the browser
  ADMIN_SETUP_TOKEN?: string;
  DATA_ENCRYPTION_KEY?: string; // base64, 32 bytes
  SESSION_SECRET?: string;
  META_CAPI_TOKEN?: string;
  SSLCOMMERZ_STORE_ID?: string;
  SSLCOMMERZ_STORE_PASSWORD?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  GEMINI_API_KEY?: string;
  OPENAI_API_KEY?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  SMS_API_URL?: string;
  SMS_API_KEY?: string;
  SMS_SENDER_ID?: string;
  WHATSAPP_TOKEN?: string;
  WHATSAPP_PHONE_NUMBER_ID?: string;
  WHATSAPP_TEMPLATE?: string;
  ADMIN_ALERT_EMAIL?: string;
  /** New-lead alerts (all optional): Telegram bot → chat, and any webhook (Discord, Slack, Make/Zapier, CallMeBot…). */
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  LEAD_WEBHOOK_URL?: string;
  /**
   * Google service account key (the JSON Google gives you, or base64 of it). Lets the Worker stream course videos
   * and files from Google Drive that are shared only with the service account's email, and reach Gemini through
   * Vertex AI. Synced from the GitHub secret of the same name.
   */
  GOOGLE_SERVICES_JSON?: string;
  /**
   * GitHub token that may start the "Publish storefront to GitHub Pages" workflow (fine-grained: this repository,
   * Actions = read and write). With it, every admin change to prices, offers, packages or courses refreshes the
   * public copy within about two minutes instead of waiting for the next scheduled run.
   */
  PAGES_REFRESH_TOKEN?: string;
}

export interface AdminUser {
  id: number;
  email: string;
  name: string;
  role: Role;
}

export type AppBindings = { Bindings: Env; Variables: { admin: AdminUser; requestId: string } };
