// Parsers for job alert emails. Pure functions: plain text in, Job[] out.
// Each job gets its own title, company and place from the email body, and a
// stable posting URL rebuilt from the job id, never the tracked click link.

/**
 * @typedef {{ title: string, url: string, company: string, location: string }} Job
 * @typedef {{ jobs: Job[], unlinked: number }} Parsed  unlinked: job blocks whose link carries no job id
 * @typedef {{ id: string, domain: string, parse: (text: string) => Parsed }} Parser
 */

const INDEED_HOST = /^(?:[a-z]{2}\.)?indeed\.(?:com|co\.[a-z]{2}|[a-z]{2})$/i;
const INDEED_JOB_PATH = /^\/(?:rc\/clk(?:\/dl)?|pagead\/clk|viewjob)\/?$/;
const INDEED_JK = /^[0-9a-f]{16}$/i;

/** The canonical posting URL for an Indeed job link, or '' for anything else. */
export function indeedJobUrl(link) {
  let u;
  try { u = new URL(link); } catch { return ''; }
  if (u.protocol !== 'https:' || !INDEED_HOST.test(u.hostname) || !INDEED_JOB_PATH.test(u.pathname)) return '';
  const jk = u.searchParams.get('jk') || '';
  if (!INDEED_JK.test(jk)) return '';
  return `https://${u.hostname.toLowerCase()}/viewjob?jk=${jk.toLowerCase()}`;
}

/** The canonical posting URL for a LinkedIn job link, or '' for anything else. */
export function linkedinJobUrl(link) {
  let u;
  try { u = new URL(link); } catch { return ''; }
  if (u.protocol !== 'https:' || !/^(?:[a-z]{2,3}\.)?linkedin\.com$/i.test(u.hostname)) return '';
  const m = u.pathname.match(/^\/(?:comm\/)?jobs\/view\/(\d{7,})\/?$/);
  return m ? `https://www.linkedin.com/jobs/view/${m[1]}/` : '';
}

const lines = text => text.replace(/\r\n?/g, '\n').split('\n').map(l => l.replace(/[\s​‌ ]+$/u, '').trim());
const URL_IN = /https?:\/\/\S+/;

/**
 * Indeed alert, text part. Jobs are blocks separated by blank lines:
 *   Title
 *   Company - Place
 *   (badges and a summary, zero or more lines)
 *   (age)
 *   https://<cc>.indeed.com/rc/clk/dl?jk=<16 hex>&...
 * A block counts only when its last line is a job link with a `jk` id; the
 * search-results link, the legal links and the alert's own header never do.
 * Sponsored jobs link through `/pagead/clk?ad=<token>` with no `jk`: there is no
 * stable posting URL to give them, so they are counted in `unlinked`, not kept.
 * @param {string} text
 * @returns {Parsed}
 */
export function parseIndeed(text) {
  const jobs = [];
  let unlinked = 0;
  for (const block of String(text || '').replace(/\r\n?/g, '\n').split(/\n[ \t ]*\n/)) {
    const ls = lines(block).filter(Boolean);
    if (ls.length < 3) continue;
    const last = (ls[ls.length - 1].match(URL_IN) || [''])[0];
    if (URL_IN.test(ls[0]) || URL_IN.test(ls[1])) continue;
    const url = indeedJobUrl(last);
    if (!url) {
      if (/^https:\/\/[a-z.]*indeed\.[a-z.]+\/pagead\/clk/i.test(last)) unlinked++;
      continue;
    }
    const at = ls[1].lastIndexOf(' - ');
    jobs.push({
      title: ls[0],
      url,
      company: at === -1 ? ls[1] : ls[1].slice(0, at).trim(),
      location: at === -1 ? '' : ls[1].slice(at + 3).trim(),
    });
  }
  return { jobs, unlinked };
}

/**
 * LinkedIn alert, text part. Each job ends with a line holding its
 * `/jobs/view/<id>` link ("View job: <url>" in English); the lines before it,
 * back to the previous link or separator, are
 *   Title
 *   Company
 *   Place
 *   (badges such as "Apply with resume & profile")
 * @param {string} text
 * @returns {Parsed}
 */
export function parseLinkedIn(text) {
  const jobs = [];
  let pending = [];
  for (const line of lines(String(text || ''))) {
    if (!line) continue;
    if (/^-{5,}$/.test(line)) { pending = []; continue; }
    const link = (line.match(URL_IN) || [''])[0];
    if (!link) { pending.push(line); continue; }
    // Keyed on the job link, not on the English "View job:" label in front of it.
    const url = linkedinJobUrl(link);
    if (url && pending.length >= 2) {
      jobs.push({ title: pending[0], url, company: pending[1], location: pending[2] || '' });
    }
    pending = [];
  }
  return { jobs, unlinked: 0 };
}

/** @type {Parser[]} */
export const PARSERS = [
  { id: 'indeed', domain: 'indeed.com', parse: parseIndeed },
  { id: 'linkedin', domain: 'linkedin.com', parse: parseLinkedIn },
];

/** The parser for a sender domain (`jobalert.indeed.com` → indeed), or null. */
export function parserFor(domain) {
  const d = String(domain || '').toLowerCase();
  return PARSERS.find(p => d === p.domain || d.endsWith(`.${p.domain}`)) || null;
}
