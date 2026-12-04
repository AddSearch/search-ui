/* global window */
/**
 * Quicklinks: send the visitor straight to a configured URL when a submitted search
 * keyword matches a configured term, instead of showing search results.
 *
 * Setting (Search UI configuration object):
 *   quicklinks: { "search term": "https://destination", ... }   // inline object
 *   quicklinks: "/path/to/quicklinks.json"                       // loaded at start
 *
 * Matching is exact on the whole keyword after normalizing (Unicode NFC, trim,
 * collapse inner whitespace, lowercase). Only explicit submits are checked:
 * search field Enter/button, mouse pick of an autocomplete suggestion, and the
 * keyword a results page reads from the URL or session storage at load.
 * Search-as-you-type, pagination, filters, sorting and searchui.search() never redirect.
 *
 * Written without fetch, URL or Promise to keep the browser support of the library.
 */

export const QUICKLINKS_ANALYTICS_TAG = 'quicklink';
const LOAD_TIMEOUT_MS = 3000;
// After a redirect, further submits are ignored for this long (double Enter,
// keydown + click). The lock is also released when the page is shown again from
// the back-forward cache, or when the destination was on the same page (#hash).
const REDIRECT_LOCK_MS = 1000;

// Absolute http(s) URL, no credentials, no whitespace. Unicode host names and
// bracketed IPv6 hosts allowed. IPv6 syntax and the port range are checked in
// validateUrl. Groups: 1 = IPv6 address, 2 = port.
const VALID_URL =
  /^https?:\/\/(?:[^\s/?#@\\:[\]]+|\[([0-9a-f:.]+)\])(?::(\d{1,5}))?(?:[/?#][^\s]*)?$/i;
const IPV4_TAIL =
  /^(.*:)((?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3})$/;
const HEX_GROUP = /^[0-9a-f]{1,4}$/i;

// IPv6 text forms (RFC 4291 section 2.2), without the URL API for older browsers.
export function isValidIPv6(address) {
  let text = address;
  if (text.indexOf('.') !== -1) {
    // An IPv4 address at the end takes the place of the last two groups
    const v4 = IPV4_TAIL.exec(text);
    if (!v4) return false;
    text = v4[1] + '0:0';
  }
  const halves = text.split('::');
  if (halves.length > 2) return false;
  const groupsOf = (part) => (part === '' ? [] : part.split(':'));
  const groups = groupsOf(halves[0]).concat(halves.length === 2 ? groupsOf(halves[1]) : []);
  if (!groups.every((g) => HEX_GROUP.test(g))) return false;
  return halves.length === 2 ? groups.length <= 7 : groups.length === 8;
}

export function normalize(text) {
  if (typeof text !== 'string') return '';
  const nfc = typeof text.normalize === 'function' ? text.normalize('NFC') : text;
  return nfc.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function validateUrl(value) {
  if (typeof value !== 'string') return null;
  const url = value.trim();
  const m = VALID_URL.exec(url);
  if (!m) return null;
  if (m[1] !== undefined && !isValidIPv6(m[1])) return null;
  if (m[2] !== undefined && Number(m[2]) > 65535) return null;
  return url;
}

/**
 * Parse JSON text and return the top-level object's entries in order, including
 * duplicate keys (JSON.parse keeps only the last one). Throws on malformed JSON
 * or a top level that is not an object.
 */
export function parseEntries(text) {
  const parsed = JSON.parse(text);
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SyntaxError('Quicklinks configuration must be a JSON object');
  }
  const entries = [];
  let i = 0;
  const ws = () => {
    while (/\s/.test(text.charAt(i))) i++;
  };
  const readString = () => {
    const start = i;
    i++;
    while (text.charAt(i) !== '"') i += text.charAt(i) === '\\' ? 2 : 1;
    i++;
    return JSON.parse(text.slice(start, i));
  };
  const skipValue = () => {
    const start = i;
    let depth = 0;
    while (i < text.length) {
      const c = text.charAt(i);
      if (c === '"') {
        readString();
        continue;
      }
      if (c === '{' || c === '[') depth++;
      else if (c === '}' || c === ']') {
        if (depth === 0) break;
        depth--;
      } else if (c === ',' && depth === 0) break;
      i++;
    }
    return JSON.parse(text.slice(start, i));
  };
  ws();
  i++;
  ws();
  while (text.charAt(i) !== '}') {
    const key = readString();
    ws();
    i++;
    ws();
    entries.push([key, skipValue()]);
    ws();
    if (text.charAt(i) === ',') {
      i++;
      ws();
    }
  }
  return entries;
}

/**
 * Build a matcher from entries ([[term, url], ...]) or a plain object.
 * - Empty terms and invalid URLs are rejected (errors).
 * - Same normalized term, same URL: kept once (warning).
 * - Same normalized term, different URLs: the term is disabled (error).
 */
export function createMatcher(input) {
  const entries = Array.isArray(input) ? input : Object.keys(input || {}).map((k) => [k, input[k]]);
  const errors = [];
  const warnings = [];
  // No prototype: terms like "constructor" or "__proto__" must be plain keys.
  const table = Object.create(null);
  const keysByTerm = Object.create(null);
  const conflicted = Object.create(null);

  entries.forEach(([key, value]) => {
    const term = normalize(key);
    if (term === '') {
      errors.push({ type: 'empty-term', key });
      return;
    }
    const url = validateUrl(value);
    if (url === null) {
      errors.push({ type: 'invalid-url', key, value });
      return;
    }
    if (conflicted[term]) {
      errors.push({ type: 'conflict', term, keys: [key], urls: [url] });
      return;
    }
    if (!(term in table)) {
      table[term] = url;
      keysByTerm[term] = [key];
    } else if (table[term] === url) {
      keysByTerm[term].push(key);
      warnings.push({ type: 'duplicate', term, keys: keysByTerm[term].slice(), url });
    } else {
      errors.push({
        type: 'conflict',
        term,
        keys: keysByTerm[term].concat([key]),
        urls: [table[term], url]
      });
      delete table[term];
      conflicted[term] = true;
    }
  });

  const terms = Object.keys(table);
  return {
    lookup(keyword) {
      const term = normalize(keyword);
      if (term === '' || !(term in table)) return null;
      return { term, url: table[term] };
    },
    size: terms.length,
    terms,
    errors,
    warnings
  };
}

export function matcherFromText(text) {
  let entries;
  try {
    entries = parseEntries(text);
  } catch (e) {
    const m = createMatcher([]);
    m.errors.push({ type: 'malformed-json', message: e.message });
    return m;
  }
  return createMatcher(entries);
}

/**
 * Default loader: XMLHttpRequest with a timeout. Calls back exactly once with
 * (errorObject | null, responseText).
 */
export function xhrLoader(url, timeoutMs, callback) {
  let done = false;
  const finish = (err, text) => {
    if (done) return;
    done = true;
    callback(err, text);
  };
  try {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.timeout = timeoutMs;
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) finish(null, xhr.responseText);
      else finish({ type: 'load-failed', url, status: xhr.status });
    };
    xhr.onerror = () => finish({ type: 'load-failed', url });
    xhr.ontimeout = () => finish({ type: 'load-timeout', url, timeoutMs });
    xhr.send();
  } catch (e) {
    finish({ type: 'load-failed', url, message: String(e?.message) });
  }
}

/**
 * Quicklinks controller used by Search UI components.
 *
 * @param setting   the `quicklinks` setting (object, URL string, or undefined)
 * @param options   { load, timeoutMs, redirectLockMs, navigate, onRedirect, log }
 */
export function createQuicklinks(setting, options) {
  const opts = options || {};
  const load = opts.load || xhrLoader;
  const log = opts.log || (() => {});
  let matcher = null; // null while loading
  let pending = null; // latest held submit: { keyword, proceed, redirectOpts }
  let redirecting = false;
  let lockTimer = null;
  const lockMs = typeof opts.redirectLockMs === 'number' ? opts.redirectLockMs : REDIRECT_LOCK_MS;

  function unlock() {
    redirecting = false;
    if (lockTimer !== null) {
      clearTimeout(lockTimer);
      lockTimer = null;
    }
  }

  function lock() {
    unlock();
    redirecting = true;
    lockTimer = setTimeout(unlock, lockMs);
  }

  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('pageshow', (e) => e.persisted && unlock());
    window.addEventListener('hashchange', unlock);
  }

  const controller = {
    enabled: setting !== undefined && setting !== null && setting !== false,
    navigate:
      opts.navigate ||
      ((url, replace) => (replace ? window.location.replace(url) : window.location.assign(url))),
    onRedirect: opts.onRedirect || (() => {}),
    get matcher() {
      return matcher;
    },

    /** Drop a submit held while loading, when a newer one bypasses intercept(). */
    cancelPending() {
      pending = null;
    },

    /**
     * Check a submitted keyword. Calls `proceed()` (the normal search or the
     * results page redirect) when there is no Quicklink. If the configuration is
     * still loading, waits; only the latest submit made while loading is acted on.
     *
     * @return true if handled as a Quicklink or held, false if `proceed` was called
     */
    intercept(keyword, proceed, redirectOpts) {
      if (redirecting) return true;
      if (!controller.enabled || typeof keyword !== 'string' || normalize(keyword) === '') {
        pending = null; // a newer submit replaces one held while loading
        proceed();
        return false;
      }
      if (matcher === null) {
        pending = { keyword, proceed, redirectOpts };
        log('held', { keyword });
        return true;
      }
      return decide(keyword, proceed, redirectOpts);
    }
  };

  function decide(keyword, proceed, redirectOpts) {
    const hit = matcher.lookup(keyword);
    log('check', { keyword, match: hit?.url });
    if (!hit) {
      proceed();
      return false;
    }
    lock();
    // Analytics and cleanup run independently: a failing one must not skip the other.
    try {
      controller.onRedirect(keyword.trim(), hit);
    } catch (e) {
      log('onRedirect-error', { message: String(e?.message) });
    }
    try {
      redirectOpts?.beforeRedirect?.();
    } catch (e) {
      log('beforeRedirect-error', { message: String(e?.message) });
    }
    controller.navigate(hit.url, !!redirectOpts?.replace);
    return true;
  }

  function ready(m) {
    matcher = m;
    if (m.errors.length > 0 || m.warnings.length > 0) {
      console.warn('AddSearch Search UI: problems in quicklinks configuration', {
        errors: m.errors,
        warnings: m.warnings
      });
    }
    if (pending) {
      const p = pending;
      pending = null;
      decide(p.keyword, p.proceed, p.redirectOpts);
    }
  }

  if (!controller.enabled) {
    matcher = createMatcher([]);
  } else if (typeof setting === 'string') {
    load(setting, opts.timeoutMs || LOAD_TIMEOUT_MS, (err, text) => {
      if (err) {
        const m = createMatcher([]);
        m.errors.push(err);
        ready(m);
      } else {
        ready(matcherFromText(text));
      }
    });
  } else if (typeof setting === 'object' && !Array.isArray(setting)) {
    ready(createMatcher(setting));
  } else {
    const m = createMatcher([]);
    m.errors.push({ type: 'invalid-setting', message: 'quicklinks must be an object or a URL' });
    ready(m);
  }

  return controller;
}
