// Tests for career-ops-plugin-job-alerts. No network: Google is mocked.
// Run: node test/smoke.mjs
// Plain node:assert and a tiny runner: the career-ops registry audit allows
// node:assert but not node:test.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import plugin, { buildQuery, jobsFromMessage } from '../index.mjs';
import { dmarcPassDomain } from '../_auth.mjs';
import { fromDomain, plainText } from '../_gmail.mjs';
import { indeedJobUrl, linkedinJobUrl, parseIndeed, parseLinkedIn, parserFor } from '../_parse.mjs';

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const fixture = name => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
const b64url = s => Buffer.from(s, 'utf8').toString('base64url');
const gmailAuth = (domain, verdict = 'pass') => ({
  name: 'Authentication-Results',
  value: `mx.google.com; dkim=pass header.i=@${domain}; spf=pass smtp.mailfrom=x@${domain}; dmarc=${verdict} (p=REJECT sp=REJECT dis=NONE) header.from=${domain}`,
});
const message = (id, from, text, extraHeaders = [], opts = {}) => ({
  id,
  payload: {
    mimeType: 'multipart/alternative',
    headers: [{ name: 'From', value: from }, { name: 'Subject', value: 'alert' }, ...extraHeaders],
    parts: [
      ...(text === null ? [] : [{
        mimeType: 'text/plain',
        headers: opts.qp ? [{ name: 'Content-Transfer-Encoding', value: 'quoted-printable' }] : [],
        body: { data: b64url(text) },
      }]),
      { mimeType: 'text/html', headers: [], body: { data: b64url('<p>html</p>') } },
    ],
  },
});
const INDEED = 'Indeed <donotreply@jobalert.indeed.com>';
const LINKEDIN = 'LinkedIn <jobs-noreply@linkedin.com>';

test('manifest declares only what the plugin does', () => {
  assert.equal(manifest.id, 'job-alerts');
  assert.equal(manifest.name, 'career-ops-plugin-job-alerts');
  assert.deepEqual(manifest.hooks, ['ingest']);
  assert.equal(manifest.humanInTheLoop, true);
  assert.equal(manifest.jobPostings, true);
  assert.deepEqual(manifest.allowedHosts, ['oauth2.googleapis.com', 'gmail.googleapis.com']);
  assert.equal(typeof plugin.ingest, 'function');
});

test('Indeed (pt): one job per block, its own title, company and place, canonical URL', () => {
  assert.deepEqual(parseIndeed(fixture('indeed-pt.txt')).jobs, [
    { title: 'Junior Security Engineer', url: 'https://pt.indeed.com/viewjob?jk=0123456789abcdef', company: 'Exemplo Tecnologia, S.A.', location: 'Lisboa' },
    { title: 'AppSec Analyst', url: 'https://pt.indeed.com/viewjob?jk=fedcba9876543210', company: 'Firma - Norte - Lda', location: '4000 Porto' },
    { title: 'Penetration Tester', url: 'https://pt.indeed.com/viewjob?jk=00112233445566aa', company: 'Outra Empresa', location: '' },
  ]);
});

test('Indeed: a sponsored job (no job id in its link) is counted, not kept', () => {
  const sponsored = fixture('indeed-pt.txt').replace('Penetration Tester\nOutra Empresa', 'Sponsored Role\nAnúncio, Lda - Braga')
    .replace('https://pt.indeed.com/rc/clk/dl?jk=00112233445566aa&from=ja', 'https://pt.indeed.com/pagead/clk/dl?mo=r&ad=TOKEN&tk=CCCC');
  const { jobs, unlinked } = parseIndeed(sponsored);
  assert.equal(jobs.length, 2);
  assert.equal(unlinked, 1);
  assert.equal(jobsFromMessage(message('s', INDEED, sponsored, [gmailAuth('indeed.com')])).unlinked, 1);
});

test('Indeed (dk, CRLF line ends): the single job', () => {
  assert.deepEqual(parseIndeed(fixture('indeed-dk.txt')).jobs, [
    { title: 'Junior Backend Developer', url: 'https://dk.indeed.com/viewjob?jk=abcdef0123456789', company: 'Eksempel A/S', location: 'København' },
  ]);
});

test('LinkedIn: each job its own lead; search, help and unsubscribe links ignored', () => {
  assert.deepEqual(parseLinkedIn(fixture('linkedin.txt')).jobs, [
    { title: 'Information Security Engineer (AppSec)', url: 'https://www.linkedin.com/jobs/view/4100000001/', company: 'Example Bank', location: 'Portugal' },
    { title: 'Application Security Engineer', url: 'https://www.linkedin.com/jobs/view/4100000002/', company: 'Sample Labs', location: 'Lisbon Metropolitan Area' },
  ]);
});

test('LinkedIn: other languages (no "View job:" label) parse the same way', () => {
  const fr = fixture('linkedin.txt').replace(/View job: /g, "Voir l'offre : ");
  assert.deepEqual(parseLinkedIn(fr).jobs.map(j => j.title), ['Information Security Engineer (AppSec)', 'Application Security Engineer']);
});

test('job URLs: only real job links on the real hosts', () => {
  assert.equal(indeedJobUrl('https://uk.indeed.com/viewjob?jk=0123456789ABCDEF'), 'https://uk.indeed.com/viewjob?jk=0123456789abcdef');
  assert.equal(indeedJobUrl('https://indeed.co.uk/rc/clk?jk=0123456789abcdef'), 'https://indeed.co.uk/viewjob?jk=0123456789abcdef');
  assert.equal(indeedJobUrl('https://pt.indeed.com/jobs?q=x&jk=0123456789abcdef'), '');
  assert.equal(indeedJobUrl('https://pt.indeed.com/rc/clk/dl?jk=0123456789abcdeg'), '');
  assert.equal(indeedJobUrl('https://pt.indeed.com/rc/clk/dl?jk=0123'), '');
  assert.equal(indeedJobUrl('https://indeed.com.evil.test/rc/clk?jk=0123456789abcdef'), '');
  assert.equal(indeedJobUrl('http://pt.indeed.com/rc/clk?jk=0123456789abcdef'), '');
  assert.equal(linkedinJobUrl('https://www.linkedin.com/jobs/view/4100000001'), 'https://www.linkedin.com/jobs/view/4100000001/');
  assert.equal(linkedinJobUrl('https://www.linkedin.com/comm/jobs/search-results/?currentJobId=4100000001'), '');
  assert.equal(linkedinJobUrl('https://linkedin.com.evil.test/jobs/view/4100000001/'), '');
});

test('parserFor picks by the sender domain only', () => {
  assert.equal(parserFor('jobalert.indeed.com').id, 'indeed');
  assert.equal(parserFor('linkedin.com').id, 'linkedin');
  assert.equal(parserFor('indeed.com.evil.test'), null);
  assert.equal(parserFor('notindeed.com'), null);
});

test('fromDomain reads the address, not the display name', () => {
  assert.equal(fromDomain('"jobs@indeed.com" <alerts@evil.test>'), 'evil.test');
  assert.equal(fromDomain('donotreply@jobalert.indeed.com'), 'jobalert.indeed.com');
  assert.equal(fromDomain('no address'), '');
});

test('DMARC: only Gmail\'s own verdict counts, and it names the passing domain', () => {
  assert.equal(dmarcPassDomain([gmailAuth('indeed.com')]), 'indeed.com');
  assert.equal(dmarcPassDomain([gmailAuth('indeed.com', 'fail')]), '');
  assert.equal(dmarcPassDomain([{ name: 'Authentication-Results', value: 'evil.test; dmarc=pass header.from=indeed.com' }]), '');
  assert.equal(dmarcPassDomain([gmailAuth('indeed.com', 'fail'), { name: 'Authentication-Results', value: 'mx.google.com; dmarc=pass header.from=indeed.com' }]), '');
  assert.equal(dmarcPassDomain([{ name: 'Authentication-Results', value: 'mx.google.com; dmarc=fail reason="not dmarc=pass" header.from=indeed.com' }]), '');
  assert.equal(dmarcPassDomain([]), '');
});

test('a message gives jobs only when Gmail authenticated the alert sender\'s own domain', () => {
  const text = fixture('indeed-pt.txt');
  assert.equal(jobsFromMessage(message('1', INDEED, text, [gmailAuth('indeed.com')])).jobs.length, 3);
  assert.match(jobsFromMessage(message('2', INDEED, text, [gmailAuth('indeed.com', 'fail')])).skipped, /DMARC/);
  assert.match(jobsFromMessage(message('3', INDEED, text, [gmailAuth('evil.test')])).skipped, /DMARC/);
  assert.match(jobsFromMessage(message('4', INDEED, text, [])).skipped, /DMARC/);
  assert.match(jobsFromMessage(message('5', 'x@example.com', text, [gmailAuth('example.com')])).skipped, /no parser/);
  assert.match(jobsFromMessage(message('6', INDEED, null, [gmailAuth('indeed.com')])).skipped, /no text part/);
  assert.match(jobsFromMessage(message('7', INDEED, 'Indeed\n\nnothing here\n', [gmailAuth('indeed.com')])).skipped, /format changed/);
});

// RFC 2045 quoted-printable: `=` and non-ASCII bytes escaped, lines folded at 76.
const toQuotedPrintable = text => text.split(/\r?\n/).map(line => {
  let enc = '';
  for (const b of Buffer.from(line, 'utf8')) enc += (b === 0x3d || b > 0x7e) ? `=${b.toString(16).toUpperCase().padStart(2, '0')}` : String.fromCharCode(b);
  const out = [];
  while (enc.length > 75) {
    let cut = 75;
    if (enc[cut - 1] === '=') cut -= 1; else if (enc[cut - 2] === '=') cut -= 2;
    out.push(`${enc.slice(0, cut)}=`);
    enc = enc.slice(cut);
  }
  return [...out, enc].join('\n');
}).join('\n');

test('a quoted-printable text part is decoded before parsing', () => {
  const qp = toQuotedPrintable(fixture('indeed-dk.txt'));
  assert.ok(qp.includes('jk=3D') && /=\n/.test(qp));
  const msg = message('q', INDEED, qp, [gmailAuth('indeed.com')], { qp: true });
  assert.ok(plainText(msg.payload).includes('København'));
  assert.deepEqual(jobsFromMessage(msg).jobs.map(j => j.url), ['https://dk.indeed.com/viewjob?jk=abcdef0123456789']);
});

test('an already-decoded part that still declares quoted-printable is left alone', () => {
  // What Gmail's API returns in practice: decoded text, header unchanged.
  const msg = message('g', INDEED, fixture('indeed-pt.txt'), [gmailAuth('indeed.com')], { qp: true });
  assert.deepEqual(jobsFromMessage(msg).jobs.map(j => j.url), [
    'https://pt.indeed.com/viewjob?jk=0123456789abcdef',
    'https://pt.indeed.com/viewjob?jk=fedcba9876543210',
    'https://pt.indeed.com/viewjob?jk=00112233445566aa',
  ]);
});

test('a part whose only escapes are non-ASCII letters is still decoded', () => {
  const msg = message('n', INDEED, 'Lisboa =E2=80=94 S=C3=A3o', [gmailAuth('indeed.com')], { qp: true });
  assert.equal(plainText(msg.payload), 'Lisboa — São');
});

test('settings are checked and turned into one Gmail search', () => {
  assert.equal(buildQuery({}), 'from:(jobalert.indeed.com OR jobs-noreply@linkedin.com OR jobalerts-noreply@linkedin.com) newer_than:7d');
  assert.equal(buildQuery({ label: 'Job Alerts', days_back: 3, senders: ['jobalert.indeed.com'] }), 'label:"Job Alerts" from:(jobalert.indeed.com) newer_than:3d');
  assert.throws(() => buildQuery({ days_back: 0 }), /days_back/);
  assert.throws(() => buildQuery({ label: 'a" OR from:x' }), /label/);
  assert.throws(() => buildQuery({ senders: ['x) OR (y'] }), /sender/);
});

test('ingest: pages through the search, keeps only authentic alerts, one lead per job', async () => {
  const msgs = {
    a: message('a', INDEED, fixture('indeed-pt.txt'), [gmailAuth('indeed.com')]),
    b: message('b', LINKEDIN, fixture('linkedin.txt'), [gmailAuth('linkedin.com')]),
    c: message('c', INDEED, fixture('indeed-pt.txt'), [gmailAuth('indeed.com')]), // same jobs again
    d: message('d', INDEED, fixture('indeed-dk.txt'), [gmailAuth('indeed.com', 'fail')]), // spoofed
  };
  const calls = [];
  const logs = [];
  const ok = body => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
  const ctx = {
    env: { GMAIL_CLIENT_ID: 'id', GMAIL_CLIENT_SECRET: 'secret', GMAIL_REFRESH_TOKEN: 'refresh' },
    settings: { label: 'Job Alerts' },
    log: m => logs.push(m),
    fetch: async (url, opts = {}) => {
      calls.push(url);
      if (url.startsWith('https://oauth2.googleapis.com/token')) {
        assert.equal(opts.method, 'POST');
        return ok({ access_token: 'access' });
      }
      assert.equal(opts.headers.Authorization, 'Bearer access');
      const u = new URL(url);
      if (u.pathname.endsWith('/messages')) {
        assert.equal(u.searchParams.get('q'), buildQuery({ label: 'Job Alerts' }));
        return u.searchParams.get('pageToken')
          ? ok({ messages: [{ id: 'c' }, { id: 'd' }] })
          : ok({ messages: [{ id: 'a' }, { id: 'b' }], nextPageToken: 'p2' });
      }
      return ok(msgs[u.pathname.split('/').pop()]);
    },
  };
  const jobs = await plugin.ingest(ctx);
  assert.deepEqual(jobs.map(j => j.url), [
    'https://pt.indeed.com/viewjob?jk=0123456789abcdef',
    'https://pt.indeed.com/viewjob?jk=fedcba9876543210',
    'https://pt.indeed.com/viewjob?jk=00112233445566aa',
    'https://www.linkedin.com/jobs/view/4100000001/',
    'https://www.linkedin.com/jobs/view/4100000002/',
  ]);
  assert.ok(calls.every(u => u.startsWith('https://oauth2.googleapis.com/') || u.startsWith('https://gmail.googleapis.com/')));
  assert.ok(logs.some(l => /1 message\(s\) skipped: not authenticated/.test(l)));
  assert.ok(!logs.join('\n').includes('refresh') && !logs.join('\n').includes('secret'));
});

test('ingest: failed message reads are counted together, without their ids', async () => {
  const logs = [];
  const ok = body => ({ ok: true, status: 200, json: async () => body, text: async () => '' });
  const ctx = {
    env: { GMAIL_CLIENT_ID: 'id', GMAIL_CLIENT_SECRET: 'secret', GMAIL_REFRESH_TOKEN: 'refresh' },
    settings: {},
    log: m => logs.push(m),
    fetch: async url => url.startsWith('https://oauth2') ? ok({ access_token: 'a' })
      : url.includes('/messages?') ? ok({ messages: [{ id: 'm1' }, { id: 'm2' }] })
      : { ok: false, status: 500, json: async () => ({}), text: async () => '' },
  };
  assert.deepEqual(await plugin.ingest(ctx), []);
  assert.ok(logs.includes('job-alerts: 2 message(s) skipped: read failed (Gmail API 500 on messages/<id>)'), logs.join('\n'));
});

test('ingest: a failed token refresh is an error, not an empty result', async () => {
  const ctx = {
    env: { GMAIL_CLIENT_ID: 'id', GMAIL_CLIENT_SECRET: 'secret', GMAIL_REFRESH_TOKEN: 'refresh' },
    settings: {},
    log: () => {},
    fetch: async () => ({ ok: false, status: 400, text: async () => '{"error":"invalid_grant"}' }),
  };
  await assert.rejects(plugin.ingest(ctx), /token refresh failed: 400.*invalid_grant/);
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL ${name}\n${err?.stack || err}`);
  }
}
console.log(`${tests.length - failed}/${tests.length} passed`);
if (failed) process.exit(1);
