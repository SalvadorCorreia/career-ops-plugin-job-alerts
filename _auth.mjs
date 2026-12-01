// Sender authentication for job alert emails, fail-closed.
//
// authResultsClauses() and the Gmail authserv-id rule are taken from career-ops'
// bundled gmail plugin (plugins/gmail/_helpers.mjs, MIT, career-ops contributors).
// This file adds one rule on top: Gmail's DMARC verdict must pass AND name the
// alert sender's own domain, so a message that passes DMARC for some other
// domain cannot pose as an Indeed or LinkedIn alert.

/** Gmail's own authserv-id, with the optional RFC 8601 authres-version. */
const GMAIL_AUTHSERV_ID = /^mx\.google\.com(?:\s+\d+)?$/i;

/**
 * Split an Authentication-Results value into its clauses, dropping comments
 * (which nest) and respecting quoted strings, so a quoted `;` in a sender's own
 * MAIL FROM cannot open a clause of its own.
 * @param {string} value
 * @returns {string[]}
 */
export function authResultsClauses(value) {
  const clauses = [];
  let current = '';
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === '\\' && i + 1 < value.length && (quoted || depth > 0)) {
      if (depth === 0) current += ch + value[i + 1];
      i++;
      continue;
    }
    if (quoted) {
      current += ch;
      if (ch === '"') quoted = false;
      continue;
    }
    if (depth > 0) {
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      continue;
    }
    if (ch === '(') { depth++; current += ' '; continue; }
    if (ch === '"') { quoted = true; current += ch; continue; }
    if (ch === ';') { clauses.push(current.trim()); current = ''; continue; }
    current += ch;
  }
  clauses.push(current.trim());
  return clauses;
}

/**
 * The domain Gmail's own DMARC verdict passed for, lowercased; '' when Gmail
 * reported anything but a pass, or when only someone else's
 * Authentication-Results headers are present (a sender can write those).
 * @param {Array<{ name: string, value: string }>} headers
 * @returns {string}
 */
export function dmarcPassDomain(headers) {
  for (const h of Array.isArray(headers) ? headers : []) {
    if (h?.name?.toLowerCase() !== 'authentication-results') continue;
    const clauses = authResultsClauses(h.value || '');
    if (!GMAIL_AUTHSERV_ID.test(clauses[0])) continue;
    for (const clause of clauses.slice(1)) {
      if (!/^dmarc\s*=\s*pass\b/i.test(clause)) continue;
      const m = clause.match(/\bheader\.from\s*=\s*([A-Za-z0-9.-]+)/i);
      return m ? m[1].toLowerCase().replace(/\.$/, '') : '';
    }
    // Gmail spoke and it was not a pass; no header below it overrides that.
    return '';
  }
  return '';
}

/** Whether `domain` is `base` or one of its subdomains. */
export function domainWithin(domain, base) {
  return domain === base || domain.endsWith(`.${base}`);
}
