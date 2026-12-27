import assert from 'node:assert';
import {
  normalize,
  validateUrl,
  parseEntries,
  createMatcher,
  matcherFromText,
  createQuicklinks,
  xhrLoader
} from '../../src/util/quicklinks';

const CONFIG = {
  'library': 'https://example.com/library',
  'public library': 'https://example.com/library',
  'pay taxes': 'https://payments.example.com',
  'contact': 'https://example.com/contact'
};

const silence = () => {
  const warn = console.warn;
  console.warn = () => {};
  return () => (console.warn = warn);
};

function setup(setting, load) {
  const navigations = [];
  const redirects = [];
  const ql = createQuicklinks(setting, {
    load,
    navigate: (url, replace) => navigations.push([url, replace]),
    onRedirect: (keyword, hit) => redirects.push([keyword, hit.url])
  });
  return { ql, navigations, redirects };
}

describe('quicklinks', () => {
  describe('matching', () => {
    it('matches the whole keyword only', () => {
      const m = createMatcher(CONFIG);
      assert.deepStrictEqual(m.lookup('library'), {
        term: 'library',
        url: 'https://example.com/library'
      });
      assert.strictEqual(m.lookup('librar'), null);
      assert.strictEqual(m.lookup('library hours'), null);
      assert.strictEqual(m.lookup('the library'), null);
      assert.strictEqual(m.lookup('weather'), null);
    });

    it('ignores case, outer whitespace and repeated inner whitespace', () => {
      const m = createMatcher(CONFIG);
      ['LIBRARY', 'Library', '  library  ', '\tlibrary\n', 'Public   Library'].forEach((q) =>
        assert.ok(m.lookup(q), q)
      );
      assert.strictEqual(normalize('  Pay  TAXES '), 'pay taxes');
    });

    it('treats composed and decomposed Unicode the same', () => {
      const m = createMatcher({ café: 'https://example.com/cafe' });
      assert.ok(m.lookup('Café'));
    });

    it('never matches empty or non-string keywords', () => {
      const m = createMatcher(CONFIG);
      ['', '   ', null, undefined, 42, {}].forEach((q) => assert.strictEqual(m.lookup(q), null));
    });

    it('supports several terms for one destination', () => {
      const m = createMatcher(CONFIG);
      assert.strictEqual(m.lookup('library').url, m.lookup('public library').url);
      assert.strictEqual(m.size, 4);
      assert.deepStrictEqual(m.errors, []);
    });
  });

  describe('destination URLs', () => {
    it('accepts external, unindexed, port, query, fragment and Unicode host URLs', () => {
      const urls = [
        'https://github.com/AddSearch',
        'https://app.addsearch.com/',
        'http://intranet.example.com:8080/path?x=1#frag',
        'https://kääntäjä.fi/ohje',
        'HTTPS://EXAMPLE.COM',
        'https://example.com:65535/',
        'https://[2001:db8::1]/library',
        'http://[::1]:8080/',
        'https://[::]/',
        'https://[2001:0db8:0000:0000:0000:ff00:0042:8329]/',
        'https://[::ffff:192.0.2.128]/'
      ];
      urls.forEach((u) => assert.strictEqual(validateUrl(u), u, u));
      assert.strictEqual(validateUrl('  https://example.com/  '), 'https://example.com/');
    });

    it('rejects unsafe and invalid URLs', () => {
      const bad = {
        js: 'javascript:alert(1)',
        data: 'data:text/html,<script>alert(1)</script>',
        ftp: 'ftp://example.com/file',
        file: 'file:///etc/passwd',
        relative: '/contact',
        protocolRelative: '//evil.example.com',
        noscheme: 'example.com',
        creds: 'https://user:pass@example.com/',
        userOnly: 'https://user@example.com/',
        backslash: String.raw`https:\\evil.example.com`,
        space: 'https://exa mple.com',
        portTooHigh: 'https://example.com:65536/',
        ipv6Creds: 'https://user@[2001:db8::1]/',
        ipv6Unclosed: 'https://[2001:db8::1/',
        ipv6TripleColon: 'https://[:::]/library',
        ipv6TwoDoubleColons: 'https://[1::2::3]/',
        ipv6TooManyGroups: 'https://[1:2:3:4:5:6:7:8:9]/',
        ipv6TooFewGroups: 'https://[1:2:3]/',
        ipv6LongGroup: 'https://[12345::1]/',
        ipv6LeadingColon: 'https://[:1::2]/',
        ipv6BadIPv4: 'https://[::ffff:300.0.2.128]/',
        ipv6Empty: 'https://[]/',
        ipv4OutOfRange: 'https://192.168.1.300/',
        encodedSpaceInHost: 'https://www.example.com%20/',
        bracketInHost: 'https://exa[mple.com/',
        empty: '',
        number: 42,
        obj: { url: 'https://example.com' },
        nul: null
      };
      const m = createMatcher({ ...bad, good: 'https://example.com/' });
      assert.strictEqual(m.size, 1);
      assert.strictEqual(m.errors.length, Object.keys(bad).length);
      m.errors.forEach((e) => assert.strictEqual(e.type, 'invalid-url'));
    });
  });

  describe('configuration validation', () => {
    it('rejects empty terms', () => {
      const m = createMatcher({ '   ': 'https://example.com' });
      assert.strictEqual(m.size, 0);
      assert.strictEqual(m.errors[0].type, 'empty-term');
    });

    it('detects duplicate JSON keys that JSON.parse would hide', () => {
      const text = '{"contact": "https://a.example.com", "contact": "https://b.example.com"}';
      assert.strictEqual(parseEntries(text).length, 2);
      const m = matcherFromText(text);
      assert.strictEqual(m.lookup('contact'), null);
      assert.strictEqual(m.errors[0].type, 'conflict');
    });

    it('disables conflicting terms regardless of order', () => {
      const a = createMatcher([
        ['Contact', 'https://a.example.com'],
        [' contact ', 'https://b.example.com'],
        ['CONTACT', 'https://a.example.com'],
        ['other', 'https://c.example.com']
      ]);
      assert.strictEqual(a.lookup('contact'), null);
      assert.strictEqual(a.lookup('other').url, 'https://c.example.com');
      const b = createMatcher([
        ['CONTACT', 'https://a.example.com'],
        [' contact ', 'https://b.example.com']
      ]);
      assert.strictEqual(b.lookup('contact'), null);
    });

    it('keeps a repeated term with the same URL, with a warning', () => {
      const m = createMatcher([
        ['Library', 'https://example.com/library'],
        ['library ', 'https://example.com/library']
      ]);
      assert.strictEqual(m.lookup('library').url, 'https://example.com/library');
      assert.strictEqual(m.errors.length, 0);
      assert.strictEqual(m.warnings[0].type, 'duplicate');
    });

    it('treats object property names as ordinary terms', () => {
      const m = matcherFromText(
        '{"constructor": "https://example.com/c", "__proto__": "https://example.com/p", "toString": "https://example.com/t"}'
      );
      assert.deepStrictEqual(m.errors, []);
      assert.strictEqual(m.lookup('constructor').url, 'https://example.com/c');
      assert.strictEqual(m.lookup('__proto__').url, 'https://example.com/p');
      assert.strictEqual(m.lookup('tostring').url, 'https://example.com/t');
      assert.strictEqual(m.lookup('hasownproperty'), null);
    });

    it('accepts an empty configuration', () => {
      const m = matcherFromText('{}');
      assert.strictEqual(m.size, 0);
      assert.deepStrictEqual(m.errors, []);
    });

    it('never throws on malformed JSON or a wrong top level', () => {
      [
        '',
        '{',
        '{"a": }',
        'null',
        '[]',
        '"s"',
        '42',
        "{'a': 'b'}",
        '{"a": "https://x.com",}'
      ].forEach((text) => {
        const m = matcherFromText(text);
        assert.strictEqual(m.size, 0, text);
        assert.strictEqual(m.errors[0].type, 'malformed-json', text);
      });
    });

    it('parses escapes and nested values', () => {
      const text = String.raw`{"say \"hi\"": "https://example.com/hi", "nested": {"x": [1, {"y": "}"}]}, "b,c": "https://example.com/bc"}`;
      assert.deepStrictEqual(
        parseEntries(text).map((e) => e[0]),
        ['say "hi"', 'nested', 'b,c']
      );
    });
  });

  describe('createQuicklinks', () => {
    it('without the setting, always proceeds', () => {
      const s = setup(undefined);
      let proceeded = 0;
      assert.strictEqual(
        s.ql.intercept('library', () => proceeded++),
        false
      );
      assert.strictEqual(proceeded, 1);
      assert.strictEqual(s.ql.enabled, false);
    });

    it('redirects a match and does not proceed', () => {
      const s = setup(CONFIG);
      let proceeded = 0;
      assert.strictEqual(
        s.ql.intercept(' LIBRARY ', () => proceeded++),
        true
      );
      assert.strictEqual(proceeded, 0);
      assert.deepStrictEqual(s.navigations, [['https://example.com/library', false]]);
      assert.deepStrictEqual(s.redirects, [['LIBRARY', 'https://example.com/library']]);
    });

    it('passes the replace option to navigation', () => {
      const s = setup(CONFIG);
      s.ql.intercept('library', () => {}, { replace: true });
      assert.deepStrictEqual(s.navigations, [['https://example.com/library', true]]);
    });

    it('runs beforeRedirect only on a redirect', () => {
      const s = setup(CONFIG);
      let before = 0;
      s.ql.intercept('weather', () => {}, { beforeRedirect: () => before++ });
      assert.strictEqual(before, 0);
      s.ql.intercept('library', () => {}, { beforeRedirect: () => before++ });
      assert.strictEqual(before, 1);
    });

    it('proceeds without a match, for empty keywords too', () => {
      const s = setup(CONFIG);
      let proceeded = 0;
      s.ql.intercept('weather', () => proceeded++);
      s.ql.intercept('', () => proceeded++);
      assert.strictEqual(proceeded, 2);
      assert.deepStrictEqual(s.navigations, []);
    });

    it('ignores further submits after a redirect', () => {
      const s = setup(CONFIG);
      let proceeded = 0;
      s.ql.intercept('library', () => proceeded++);
      assert.strictEqual(
        s.ql.intercept('weather', () => proceeded++),
        true
      );
      assert.strictEqual(proceeded, 0);
      assert.strictEqual(s.navigations.length, 1);
    });

    it('accepts submits again after the redirect lock times out', (done) => {
      const navigations = [];
      const ql = createQuicklinks(CONFIG, {
        redirectLockMs: 10,
        navigate: (url) => navigations.push(url)
      });
      ql.intercept('library', () => {});
      setTimeout(() => {
        let proceeded = 0;
        ql.intercept('weather', () => proceeded++);
        assert.strictEqual(proceeded, 1);
        done();
      }, 30);
    });

    it('releases the lock when the page comes back from the back-forward cache', () => {
      const s = setup(CONFIG);
      let proceeded = 0;
      s.ql.intercept('library', () => {});
      const e = new window.Event('pageshow');
      e.persisted = true;
      window.dispatchEvent(e);
      s.ql.intercept('weather', () => proceeded++);
      assert.strictEqual(proceeded, 1);
    });

    it('keeps the lock on a normal pageshow', () => {
      const s = setup(CONFIG);
      let proceeded = 0;
      s.ql.intercept('library', () => {});
      const e = new window.Event('pageshow');
      e.persisted = false;
      window.dispatchEvent(e);
      s.ql.intercept('weather', () => proceeded++);
      assert.strictEqual(proceeded, 0);
    });

    it('releases the lock after a same-page (#hash) destination', () => {
      const s = setup(CONFIG);
      let proceeded = 0;
      s.ql.intercept('library', () => {});
      window.dispatchEvent(new window.Event('hashchange'));
      s.ql.intercept('weather', () => proceeded++);
      assert.strictEqual(proceeded, 1);
    });

    it('a redirect still happens if analytics throws', () => {
      const ql = createQuicklinks(CONFIG, {
        navigate: (url) => (ql.navigated = url),
        onRedirect: () => {
          throw new Error('stats down');
        }
      });
      ql.intercept('library', () => {});
      assert.strictEqual(ql.navigated, 'https://example.com/library');
    });

    it('if navigation throws, searches instead and does not log a redirect', () => {
      const proceeded = [];
      const redirects = [];
      const ql = createQuicklinks(CONFIG, {
        navigate: () => {
          throw new SyntaxError('Invalid URL');
        },
        onRedirect: (keyword) => redirects.push(keyword)
      });
      assert.strictEqual(
        ql.intercept('library', () => proceeded.push('library')),
        false
      );
      assert.deepStrictEqual(proceeded, ['library']);
      assert.deepStrictEqual(redirects, []);
      // Not locked: the next submit is handled
      ql.intercept('weather', () => proceeded.push('weather'));
      assert.deepStrictEqual(proceeded, ['library', 'weather']);
    });

    describe('xhrLoader', () => {
      let requests;
      let original;
      beforeEach(() => {
        requests = [];
        original = globalThis.XMLHttpRequest;
        globalThis.XMLHttpRequest = class {
          open(method, url, async) {
            Object.assign(this, { method, url, async });
          }
          send() {
            requests.push(this);
          }
        };
      });
      afterEach(() => (globalThis.XMLHttpRequest = original));

      function load() {
        const results = [];
        xhrLoader('/q.json', 3000, (err, text) => results.push([err, text]));
        return { xhr: requests[0], results };
      }

      it('sends an async GET with the timeout and returns the text on 2xx', () => {
        const { xhr, results } = load();
        assert.deepStrictEqual(
          [xhr.method, xhr.url, xhr.async, xhr.timeout],
          ['GET', '/q.json', true, 3000]
        );
        Object.assign(xhr, { status: 200, responseText: '{}' });
        xhr.onload();
        assert.deepStrictEqual(results, [[null, '{}']]);
      });

      it('reports an HTTP error status', () => {
        const { xhr, results } = load();
        xhr.status = 404;
        xhr.onload();
        assert.deepStrictEqual(results, [
          [{ type: 'load-failed', url: '/q.json', status: 404 }, undefined]
        ]);
      });

      it('reports a network error', () => {
        const { xhr, results } = load();
        xhr.onerror();
        assert.strictEqual(results[0][0].type, 'load-failed');
      });

      it('reports a timeout, and calls back only once', () => {
        const { xhr, results } = load();
        xhr.ontimeout();
        xhr.onerror();
        assert.deepStrictEqual(results, [
          [{ type: 'load-timeout', url: '/q.json', timeoutMs: 3000 }, undefined]
        ]);
      });

      it('reports an aborted request (Esc, Stop button, window.stop())', () => {
        const { xhr, results } = load();
        xhr.onabort();
        assert.deepStrictEqual(results, [[{ type: 'load-aborted', url: '/q.json' }, undefined]]);
      });

      it('reports a request that cannot be opened', () => {
        globalThis.XMLHttpRequest = class {
          open() {
            throw new Error('blocked');
          }
        };
        const results = [];
        xhrLoader('/q.json', 3000, (err) => results.push(err));
        assert.deepStrictEqual(results, [
          { type: 'load-failed', url: '/q.json', message: 'blocked' }
        ]);
      });
    });

    describe('window listeners', () => {
      let added;
      let original;
      beforeEach(() => {
        added = [];
        original = globalThis.window;
        globalThis.window = { addEventListener: (type) => added.push(type) };
      });
      afterEach(() => (globalThis.window = original));

      it('adds none when quicklinks is not set, so the instance can be garbage collected', () => {
        createQuicklinks(undefined, {});
        createQuicklinks(null, {});
        createQuicklinks(false, {});
        assert.deepStrictEqual(added, []);
      });

      it('adds pageshow, hashchange and popstate when quicklinks is set', () => {
        createQuicklinks(CONFIG, {});
        assert.deepStrictEqual(added.sort(), ['hashchange', 'pageshow', 'popstate']);
      });
    });

    describe('configuration loaded from a URL', () => {
      it('holds a submit until loaded, then redirects', () => {
        let respond;
        const s = setup('/quicklinks.json', (url, timeout, cb) => (respond = cb));
        let proceeded = 0;
        assert.strictEqual(
          s.ql.intercept('library', () => proceeded++),
          true
        );
        assert.strictEqual(s.navigations.length, 0);
        respond(null, JSON.stringify(CONFIG));
        assert.strictEqual(proceeded, 0);
        assert.strictEqual(s.navigations.length, 1);
      });

      it('holds a submit until loaded, then proceeds without a match', () => {
        let respond;
        const s = setup('/quicklinks.json', (url, timeout, cb) => (respond = cb));
        let proceeded = 0;
        s.ql.intercept('weather', () => proceeded++);
        assert.strictEqual(proceeded, 0);
        respond(null, JSON.stringify(CONFIG));
        assert.strictEqual(proceeded, 1);
      });

      it('acts only on the latest submit made while loading', () => {
        let respond;
        const s = setup('/quicklinks.json', (url, timeout, cb) => (respond = cb));
        const done = [];
        s.ql.intercept('library', () => done.push('library'));
        s.ql.intercept('weather', () => done.push('weather'));
        respond(null, JSON.stringify(CONFIG));
        assert.deepStrictEqual(done, ['weather']);
        assert.deepStrictEqual(s.navigations, []);
      });

      it('an empty submit replaces a submit held while loading', () => {
        let respond;
        const s = setup('/quicklinks.json', (url, timeout, cb) => (respond = cb));
        const done = [];
        s.ql.intercept('library', () => done.push('library'));
        s.ql.intercept('', () => done.push('empty'));
        respond(null, JSON.stringify(CONFIG));
        assert.deepStrictEqual(done, ['empty']);
        assert.deepStrictEqual(s.navigations, []);
      });

      it('cancelPending() drops a submit held while loading', () => {
        let respond;
        const s = setup('/quicklinks.json', (url, timeout, cb) => (respond = cb));
        s.ql.intercept('library', () => {});
        s.ql.cancelPending();
        respond(null, JSON.stringify(CONFIG));
        assert.deepStrictEqual(s.navigations, []);
      });

      it('passes the load timeout to the loader', () => {
        let timeout;
        setup('/quicklinks.json', (url, t) => (timeout = t));
        assert.strictEqual(timeout, 3000);
      });

      ['load-failed', 'load-timeout'].forEach((type) => {
        it('keeps normal search working after ' + type, () => {
          const restore = silence();
          let respond;
          const s = setup('/quicklinks.json', (url, timeout, cb) => (respond = cb));
          let proceeded = 0;
          s.ql.intercept('library', () => proceeded++);
          respond({ type, url: '/quicklinks.json' });
          restore();
          assert.strictEqual(proceeded, 1);
          assert.strictEqual(s.ql.matcher.errors[0].type, type);
          assert.strictEqual(s.navigations.length, 0);
        });
      });

      it('keeps normal search working after malformed JSON', () => {
        const restore = silence();
        const s = setup('/quicklinks.json', (url, timeout, cb) => cb(null, '{oops'));
        restore();
        let proceeded = 0;
        s.ql.intercept('library', () => proceeded++);
        assert.strictEqual(proceeded, 1);
        assert.strictEqual(s.ql.matcher.errors[0].type, 'malformed-json');
      });
    });

    it('reports an invalid setting and keeps search working', () => {
      const restore = silence();
      const s = setup(['library']);
      restore();
      let proceeded = 0;
      s.ql.intercept('library', () => proceeded++);
      assert.strictEqual(proceeded, 1);
      assert.strictEqual(s.ql.matcher.errors[0].type, 'invalid-setting');
    });
  });
});
