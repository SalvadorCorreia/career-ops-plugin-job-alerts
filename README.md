# career-ops-plugin-job-alerts

A [career-ops](https://github.com/career-ops-hq/career-ops) plugin that turns the job
alert emails in your Gmail into pipeline leads, **one lead per job**, each with its own
title, company and place, and a stable posting link.

The bundled `gmail` plugin sweeps every link out of an email and names each lead after
the subject, so a digest of ten Indeed jobs becomes ten leads titled "Job lead (email)"
(issue [#3731](https://github.com/career-ops-hq/career-ops/issues/3731)), which a
`portals.yml` title filter then drops. This plugin reads each alert's own text instead.

| Alert | Read from | Lead link |
|---|---|---|
| Indeed (`jobalert.indeed.com`, any country site) | each job block: title, "Company - Place", the `jk` job id | `https://<cc>.indeed.com/viewjob?jk=<id>` |
| LinkedIn (`jobs-noreply@`, `jobalerts-noreply@linkedin.com`) | each job block: title, company, place, the `/jobs/view/<id>` link | `https://www.linkedin.com/jobs/view/<id>/` |

Read-only, no model, no tracker writes. The engine writes the leads to
`data/pipeline.md` after your `portals.yml` title and location filters and
`data/blacklist.md`; a job it has seen before is not added again.

## Install

```bash
node plugins.mjs add job-alerts      # once listed in the registry
```

Until then, copy the files (`manifest.json`, `index.mjs`, `_*.mjs`, `skill.md`) into
`plugins.local/job-alerts/` in your data root.

## Keys

The same three as the bundled `gmail` plugin, in your `.env`:

```
GMAIL_CLIENT_ID=....apps.googleusercontent.com
GMAIL_CLIENT_SECRET=...
GMAIL_REFRESH_TOKEN=...
```

They are free. In [Google Cloud Console](https://console.cloud.google.com/), signed in
to the mailbox that receives your alerts:

1. Create a project, then APIs & Services → Library → **Gmail API** → Enable.
2. Google Auth Platform → Get started; audience **External**.
3. Branding: fill in a home page and a privacy policy link (any page of yours; nobody
   reviews them unless you apply for verification).
4. Audience → **Publish app**. Left in "Testing", Google expires the refresh token after
   seven days. Your own use needs no verification; you see a warning screen once.
5. Clients → Create client → **Desktop app**. Keep the client ID and secret.
6. Get a refresh token for the scope `https://www.googleapis.com/auth/gmail.readonly`
   with any OAuth 2.0 tool that supports Desktop clients (loopback redirect).

## Settings (`config/plugins.yml`)

```yaml
plugins:
  job-alerts: { enabled: true, label: "Job Alerts", days_back: 7 }
```

| Setting | Default | |
|---|---|---|
| `label` | none | only mail under this Gmail label |
| `days_back` | 7 | each run reads this many days back (1 to 60) |
| `senders` | Indeed's and LinkedIn's alert senders | addresses or domains for the Gmail `from:` search |
| `max_messages` | 50 | at most this many messages per run (1 to 500) |

## How it decides

- **Authentic mail only.** A message is read only when Gmail's own
  `Authentication-Results` (authserv-id `mx.google.com`) reports `dmarc=pass` for the
  alert sender's domain. Headers written by anyone else are ignored, and a message that
  passes DMARC for another domain is skipped. Forwarded alerts keep their DKIM
  signature and pass.
- **Nothing inferred.** A field the alert does not state stays empty.
- **No cursor file.** Each run re-reads the last `days_back` days and the engine drops
  what it has already seen, so a failed run loses nothing.
- **Encoded text.** Gmail's API usually hands over a part already decoded while its
  header still says `quoted-printable`; decoding again would corrupt `jk=2e…`. A part
  is decoded only when it declares quoted-printable and still reads as encoded (every
  `=` opens an escape or a soft line break).
- **Sponsored Indeed jobs** link through an ad token with no job id, so there is no
  stable posting URL for them. They are counted and reported, not added.
- **Skips are reported**, never silent: `node plugins.mjs run job-alerts --dry-run`
  prints how many messages were skipped and why (not authenticated, no text part, no
  jobs found, which usually means the sender changed its layout).

## Develop

```bash
node test/smoke.mjs
```

The fixtures in `test/fixtures/` are invented jobs laid out exactly like real alerts.
No test reads a mailbox.

## License

MIT. The `Authentication-Results` reader and the quoted-printable decoder come from
career-ops' bundled `gmail` plugin (MIT).
