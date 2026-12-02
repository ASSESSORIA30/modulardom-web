import { PRIVACY_POLICY } from '@/content/site';
/*
  Everything the server needs from its environment, read in one place. None of it reaches the
  browser: no variable here starts with NEXT_PUBLIC_, and this file is only imported from
  src/server and src/app/api.

  All integrations are OFF unless their variables are set (see docs/operations.md).
*/
const on = (v: string | undefined) => v === 'true' || v === '1';

const FORMSPREE_DEFAULT = 'https://formspree.io/f/mkopwkyo';
/** only a real Formspree form address is ever used: nothing else can be made the destination of the forms */
export function formspree(v: string | undefined, fallback: string | null = FORMSPREE_DEFAULT): string | null {
  if (v === undefined || v === '') return fallback;
  return /^https:\/\/formspree\.io\/f\/[a-z0-9]{6,20}$/.test(v) ? v : null;
}

export const env = {
  /** ModularDom CRM's published tariff, e.g. https://<crm>/api/configurador/tarifa (JSON) */
  tariffUrl: process.env.CRM_TARIFF_URL || null,
  /** show indicative prices to visitors: needs a tariff AND this explicit switch */
  pricingPublic: on(process.env.PRICING_PUBLIC),
  /** where leads are delivered, and the shared secret that signs them */
  leadUrl: process.env.CRM_LEAD_URL || null,
  leadSecret: process.env.CRM_LEAD_SECRET || null,
  leadsEnabled: on(process.env.CRM_LEADS_ENABLED),
  crmProtectionBypass: process.env.CRM_PROTECTION_BYPASS || null,
  /**
   * Formspree form that e-mails every form of the site to ModularDom. A Formspree endpoint is an
   * address, not a secret. FORMSPREE_URL replaces it; FORMSPREE_URL=off switches it off.
   */
  formspreeUrl: formspree(process.env.FORMSPREE_URL),
  /** bearer token for /api/admin/*; without it those routes do not exist */
  adminToken: process.env.ADMIN_TOKEN || null,
  siteUrl: (process.env.SITE_URL || (process.env.VERCEL_ENV === 'production' && process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:3000')).replace(/\/$/, ''),
  /** search engines may index the site: off on every preview */
  indexable: process.env.VERCEL_ENV === 'production' && on(process.env.SITE_INDEXABLE),
};

/** personal data is only collected in production once the privacy policy is published */
export const privacyGate = (vercelEnv = process.env.VERCEL_ENV, published = PRIVACY_POLICY.published) => published || vercelEnv !== 'production';
/** the same gate holds for the e-mail channel: it carries the same personal data, to one more processor */
export const formspreeLive = () => !!env.formspreeUrl && privacyGate();
export const leadsLive = () => env.leadsEnabled && !!env.leadUrl && !!env.leadSecret && privacyGate();
