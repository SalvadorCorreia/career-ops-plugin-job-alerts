// career-ops-plugin-job-alerts
// Job alert emails (Indeed, LinkedIn) from your own Gmail into the career-ops
// pipeline, one lead per job with its own title, company and place.
//
// Read-only: it lists and reads messages and changes nothing in the mailbox.
// No cursor file: each run re-reads the last `days_back` days, and the engine
// drops what it has already seen (scan-history), so a run that fails halfway
// loses nothing. All network access goes through ctx.fetch (allowedHosts).

import { dmarcPassDomain, domainWithin } from './_auth.mjs';
import { accessToken, fromDomain, getMessage, header, listMessageIds, plainText } from './_gmail.mjs';
import { PARSERS, parserFor } from './_parse.mjs';

/** The senders each parser reads by default (the `from:` part of the search). */
export const DEFAULT_SENDERS = ['jobalert.indeed.com', 'jobs-noreply@linkedin.com', 'jobalerts-noreply@linkedin.com'];

function intSetting(value, fallback, min, max, name) {
  if (value === undefined || value === null) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`job-alerts: ${name} must be a whole number from ${min} to ${max}`);
  return n;
}

/** The Gmail search for one run, from the plugin's settings. */
export function buildQuery(settings = {}) {
  const days = intSetting(settings.days_back, 7, 1, 60, 'days_back');
  const senders = Array.isArray(settings.senders) && settings.senders.length ? settings.senders : DEFAULT_SENDERS;
  for (const s of senders) {
    if (typeof s !== 'string' || !/^[A-Za-z0-9._%+-]*@?[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(s)) {
      throw new Error(`job-alerts: sender "${s}" is not an address or a domain`);
    }
  }
  let q = `from:(${senders.join(' OR ')}) newer_than:${days}d`;
  if (settings.label !== undefined) {
    if (typeof settings.label !== 'string' || !settings.label.trim() || /["\\]/.test(settings.label)) {
      throw new Error('job-alerts: label must be a label name without quotes or backslashes');
    }
    q = `label:"${settings.label.trim()}" ${q}`;
  }
  return q;
}

/**
 * Turn one Gmail message into jobs, or explain why it gave none.
 * @returns {{ jobs: import('./_parse.mjs').Job[], unlinked?: number, skipped?: string }}
 */
export function jobsFromMessage(msg) {
  const headers = msg?.payload?.headers || [];
  const domain = fromDomain(header(headers, 'from'));
  const parser = parserFor(domain);
  if (!parser) return { jobs: [], skipped: 'no parser for this sender' };
  // Fail closed: Gmail's own DMARC pass, for the alert sender's own domain.
  if (!domainWithin(dmarcPassDomain(headers), parser.domain)) return { jobs: [], skipped: 'not authenticated (DMARC)' };
  const text = plainText(msg.payload);
  if (!text) return { jobs: [], skipped: 'no text part' };
  const { jobs, unlinked } = parser.parse(text);
  if (jobs.length || unlinked) return { jobs, unlinked };
  return { jobs, unlinked, skipped: `no ${parser.id} jobs found in the text (format changed?)` };
}

export default {
  async ingest(ctx) {
    const settings = ctx?.settings || {};
    const query = buildQuery(settings);
    const max = intSetting(settings.max_messages, 50, 1, 500, 'max_messages');
    const token = await accessToken(ctx);
    const ids = await listMessageIds(ctx, token, query, max);
    ctx.log(`job-alerts: ${ids.length} message(s) for ${query}`);

    const byUrl = new Map();
    const skipped = {};
    let unlinkedTotal = 0;
    for (const id of ids) {
      let msg;
      try {
        msg = await getMessage(ctx, token, id);
      } catch (err) {
        skipped[`read failed (${err.message})`] = (skipped[`read failed (${err.message})`] || 0) + 1;
        continue;
      }
      const { jobs, unlinked = 0, skipped: why } = jobsFromMessage(msg);
      if (why) skipped[why] = (skipped[why] || 0) + 1;
      unlinkedTotal += unlinked;
      for (const job of jobs) if (!byUrl.has(job.url)) byUrl.set(job.url, job);
    }
    for (const [why, n] of Object.entries(skipped)) ctx.log(`job-alerts: ${n} message(s) skipped: ${why}`);
    if (unlinkedTotal) ctx.log(`job-alerts: ${unlinkedTotal} sponsored job(s) left out: their link carries no job id`);
    ctx.log(`job-alerts: ${byUrl.size} job(s) from ${PARSERS.map(p => p.id).join(', ')} alerts`);
    return [...byUrl.values()];
  },
};
