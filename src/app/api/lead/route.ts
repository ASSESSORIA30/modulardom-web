import { env } from '@/server/env';
import { guardPost, json } from '@/server/guard';
import { dedupeKey, deliver, deliverFormspree, toCrm, visitorTag, webReference } from '@/server/leads';
import { clientKey } from '@/server/rate-limit';
import { publicQuote } from '@/server/quote';
import { getTariff } from '@/server/tariff';
import { parseLead } from '@/server/validate';

/*
  POST /api/lead — every form of the site ends here.
  Answers { delivered: true, reference } only when the CRM or the e-mail channel (Formspree) has
  accepted the request. While both are off it answers { delivered: false, reason: 'disabled' } and the page says so:
  nobody is told a request was received when it was not.
*/
export async function POST(req: Request) {
  const g = await guardPost(req, 'lead', { limit: 6, windowMs: 10 * 60_000, maxBytes: 8_000 });
  if ('error' in g) return g.error;
  const parsed = parseLead(g.body);
  if ('errors' in parsed) {
    // a bot gets the same answer as a success would give it nothing to learn from
    if (parsed.errors.some((e) => e.code === 'spam')) return json(200, { delivered: false, reason: 'disabled' });
    return json(422, { errors: parsed.errors });
  }
  const { lead } = parsed;
  const tariff = lead.config && env.pricingPublic ? await getTariff() : null;
  const quote = tariff && lead.config ? publicQuote(tariff.params, tariff.number, lead.config) : null;
  const reference = webReference();
  const payload = toCrm(lead, quote, reference, new Date(), visitorTag(clientKey(req)));
  const key = dedupeKey(lead);
  // two channels: the CRM (client, opportunity, follow-up) and an e-mail to ModularDom through Formspree.
  // The request counts as received when at least one of them has accepted it.
  const crm = await deliver(payload, key);
  // the CRM keeps the durable limit (per visitor, in its database); the form already knows how to say it
  if (crm.reason === 'rate') return json(429, { error: 'rate' }, { 'Retry-After': '3600' });
  // a repeat the CRM has already seen is not e-mailed again
  const mail = crm.delivered && crm.duplicate ? crm : await deliverFormspree(payload, key);
  const delivered = crm.delivered || mail.delivered;
  const result = delivered
    ? { delivered: true, ...(crm.duplicate || (!crm.delivered && mail.duplicate) ? { duplicate: true } : {}) }
    : { delivered: false, reason: crm.reason === 'disabled' ? mail.reason : crm.reason };
  return json(delivered ? 200 : 202, { ...result, ...(delivered ? { reference } : {}) });
}
