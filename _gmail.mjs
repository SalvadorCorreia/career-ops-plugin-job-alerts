// Read-only Gmail API access through the engine's guarded ctx.fetch.
// decodeQuotedPrintable() and the part decoding follow career-ops' bundled
// gmail plugin (plugins/gmail/_helpers.mjs, MIT, career-ops contributors).

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';

/** Exchange the refresh token for a short-lived access token. */
export async function accessToken(ctx) {
  const res = await ctx.fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: ctx.env.GMAIL_CLIENT_ID,
      client_secret: ctx.env.GMAIL_CLIENT_SECRET,
      refresh_token: ctx.env.GMAIL_REFRESH_TOKEN,
      grant_type: 'refresh_token',
    }).toString(),
  });
  // Google's error body names the problem (invalid_grant, ...) and holds no secret.
  if (!res.ok) throw new Error(`token refresh failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  if (!data.access_token) throw new Error('token refresh returned no access_token');
  return data.access_token;
}

async function getJson(ctx, token, path) {
  const res = await ctx.fetch(`${GMAIL_API}/${path}`, { headers: { Authorization: `Bearer ${token}` } });
  // The path's message id is left out so failures of the same kind count together.
  if (!res.ok) throw new Error(`Gmail API ${res.status} on ${path.split('?')[0].replace(/^messages\/.+$/, 'messages/<id>')}`);
  return res.json();
}

/** Ids of the messages matching a Gmail search, newest first, at most `max`. */
export async function listMessageIds(ctx, token, query, max) {
  const ids = [];
  let pageToken = '';
  do {
    const params = new URLSearchParams({ q: query, maxResults: String(Math.min(100, max - ids.length)) });
    if (pageToken) params.set('pageToken', pageToken);
    const data = await getJson(ctx, token, `messages?${params}`);
    for (const m of data.messages || []) ids.push(m.id);
    pageToken = data.nextPageToken || '';
  } while (pageToken && ids.length < max);
  return ids.slice(0, max);
}

/** One message with headers and every part (`format=full`). */
export function getMessage(ctx, token, id) {
  return getJson(ctx, token, `messages/${encodeURIComponent(id)}?format=full`);
}

/** A header's value, '' when absent. */
export function header(headers, name) {
  const n = name.toLowerCase();
  return (Array.isArray(headers) ? headers : []).find(h => h?.name?.toLowerCase() === n)?.value || '';
}

/** The domain of a From header's address, lowercased; '' when there is none. */
export function fromDomain(from) {
  const addr = (String(from).match(/<([^<>]+)>\s*$/) || [null, String(from)])[1].trim();
  const at = addr.lastIndexOf('@');
  return at === -1 ? '' : addr.slice(at + 1).toLowerCase().replace(/[>\s].*$/, '');
}

/** Decode quoted-printable byte-wise, then read the bytes as UTF-8. */
export function decodeQuotedPrintable(text) {
  const unfolded = text.replace(/=\r?\n/g, '');
  const bytes = [];
  for (let i = 0; i < unfolded.length; i++) {
    if (unfolded[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(unfolded.slice(i + 1, i + 3))) {
      bytes.push(parseInt(unfolded.slice(i + 1, i + 3), 16));
      i += 2;
      continue;
    }
    const cp = String.fromCodePoint(/** @type {number} */ (unfolded.codePointAt(i)));
    for (const b of Buffer.from(cp, 'utf-8')) bytes.push(b);
    i += cp.length - 1;
  }
  return Buffer.from(bytes).toString('utf-8');
}

/**
 * Whether text still reads as quoted-printable: it has an `=`, and every `=`
 * opens an escape (two uppercase hex digits) or a soft line break. Encoded text
 * holds no other `=` (a literal one is `=3D`); decoded links always do
 * (`from=ja`).
 */
export function looksQuotedPrintable(text) {
  return text.includes('=') && !/=(?![0-9A-F]{2}|\r?\n)/.test(text);
}

/** The first text/plain part, decoded; '' when the message has none. */
export function plainText(payload) {
  if (!payload) return '';
  if (payload.mimeType === 'text/plain' && payload.body?.data) {
    const text = Buffer.from(payload.body.data, 'base64url').toString('utf-8');
    // Gmail's API usually hands the part over already decoded while its header
    // still says quoted-printable (40 of 40 real alerts checked on 2026-12-01);
    // decoding again would turn `jk=2e3c…` into a byte. So decode only a part that
    // both declares quoted-printable and still reads as encoded.
    const enc = header(payload.headers, 'content-transfer-encoding').trim().toLowerCase();
    return enc === 'quoted-printable' && looksQuotedPrintable(text) ? decodeQuotedPrintable(text) : text;
  }
  for (const part of payload.parts || []) {
    const text = plainText(part);
    if (text) return text;
  }
  return '';
}
