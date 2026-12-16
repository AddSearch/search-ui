import assert from 'node:assert';
import AddSearchUI from '../../src/index';
import { AUTOCOMPLETE_TYPE } from '../../src/components/autocomplete';
import { fetchSearchResultsStory } from '../../src/actions/search';
import { observeStoreByKey } from '../../src/store';

const KEYCODE_ENTER = 13;
const QUICKLINKS = {
  pricing: 'https://www.addsearch.com/keyword-search-pricing/',
  github: 'https://github.com/AddSearch'
};

function createClient(paging) {
  const calls = { search: [], stats: [], tags: [] };
  let analyticsTag = 'site-tag';
  const stubs = {
    getSettings: () => ({
      paging: { page: 1, pageSize: 10, sortBy: 'relevance', sortOrder: 'desc', ...paging },
      analyticsTag
    }),
    search: (keyword) => calls.search.push(keyword),
    suggestions: (keyword, callback) =>
      callback({ suggestions: [{ value: 'pricing' }, { value: 'price list' }] }),
    setAnalyticsTag: (tag) => {
      analyticsTag = tag;
      calls.tags.push(tag);
    },
    sendStatsEvent: (type, keyword, data) =>
      calls.stats.push({ type, keyword, data, tag: analyticsTag })
  };
  const client = new Proxy(stubs, {
    get: (target, prop) => (prop in target ? target[prop] : () => {})
  });
  return { client, calls };
}

function createUI(settings, paging) {
  const { client, calls } = createClient(paging);
  const ui = new AddSearchUI(client, settings);
  const navigations = [];
  ui.quicklinks.navigate = (url, replace) => navigations.push({ url, replace });
  return { ui, client, calls, navigations };
}

function getInput() {
  return document.querySelector('#searchfield input');
}

function submitWithEnter(keyword) {
  const field = getInput();
  field.value = keyword;
  field.onkeypress({ keyCode: KEYCODE_ENTER, target: field });
}

function setUrl(search) {
  window.history.replaceState(null, '', '/' + search);
}

// Stand-in for XMLHttpRequest so the JSON file form runs through the real loader
function installFakeXhr() {
  const requests = [];
  const original = globalThis.XMLHttpRequest;
  globalThis.XMLHttpRequest = class {
    open(method, url) {
      this.url = url;
    }
    send() {
      requests.push(this);
    }
    respond(text) {
      this.status = 200;
      this.responseText = text;
      this.onload();
    }
    abort() {
      this.onabort();
    }
  };
  return { requests, restore: () => (globalThis.XMLHttpRequest = original) };
}

function setupWithFile(extraSettings, fieldConf) {
  const r = createUI({ quicklinks: '/quicklinks.json', ...extraSettings });
  r.ui.searchField({ containerId: 'searchfield', autofocus: false, ...fieldConf });
  r.ui.searchResults({ containerId: 'results' });
  r.ui.start();
  return r;
}

function clickSuggestion(keyword) {
  const li = document.querySelector('#autocomplete [data-keyword="' + keyword + '"]');
  assert.ok(li, 'suggestion "' + keyword + '" rendered');
  li.onmousedown({ target: li });
}

function setupWithSuggestions() {
  const r = createUI({ quicklinks: QUICKLINKS });
  r.ui.searchField({ containerId: 'searchfield', autofocus: false });
  r.ui.autocomplete({
    containerId: 'autocomplete',
    sources: [{ type: AUTOCOMPLETE_TYPE.SUGGESTIONS }]
  });
  r.ui.searchResults({ containerId: 'results' });
  r.ui.start();
  const field = getInput();
  field.value = 'pri';
  field.oninput({ target: field });
  return r;
}

describe('quicklinks in Search UI', () => {
  beforeEach(() => {
    document.body.innerHTML =
      '<div id="searchfield"></div><div id="autocomplete"></div><div id="results"></div>';
    setUrl('');
    sessionStorage.clear();
  });

  after(() => setUrl(''));

  describe('search field', () => {
    it('Enter on a Quicklink keyword redirects without searching', () => {
      const { ui, calls, navigations } = createUI({ quicklinks: QUICKLINKS });
      ui.searchField({ containerId: 'searchfield', autofocus: false });
      ui.searchResults({ containerId: 'results' });
      ui.start();

      submitWithEnter('  Pricing ');
      assert.deepStrictEqual(navigations, [
        { url: 'https://www.addsearch.com/keyword-search-pricing/', replace: false }
      ]);
      assert.deepStrictEqual(calls.search, []);
    });

    it('the search button on a Quicklink keyword redirects', () => {
      const { ui, calls, navigations } = createUI({ quicklinks: QUICKLINKS });
      ui.searchField({ containerId: 'searchfield', autofocus: false, button: 'Search' });
      ui.start();

      getInput().value = 'GitHub';
      document.querySelector('#searchfield button').onclick();
      assert.strictEqual(navigations[0].url, 'https://github.com/AddSearch');
      assert.deepStrictEqual(calls.search, []);
    });

    it('other keywords search as before', () => {
      const { ui, calls, navigations } = createUI({ quicklinks: QUICKLINKS });
      ui.searchField({ containerId: 'searchfield', autofocus: false });
      ui.searchResults({ containerId: 'results' });
      ui.start();

      submitWithEnter('site search');
      assert.deepStrictEqual(navigations, []);
      assert.deepStrictEqual(calls.search, ['site search']);
    });

    it('a Quicklink keyword skips the results page redirect too', () => {
      const { ui, navigations } = createUI({
        quicklinks: QUICKLINKS,
        searchResultsPageUrl: '/search-results'
      });
      ui.searchField({ containerId: 'searchfield', autofocus: false });
      ui.start();

      submitWithEnter('pricing');
      assert.deepStrictEqual(navigations, [
        { url: 'https://www.addsearch.com/keyword-search-pricing/', replace: false }
      ]);
    });

    it('search-as-you-type never redirects', () => {
      const { ui, calls, navigations } = createUI({ quicklinks: QUICKLINKS });
      ui.searchField({ containerId: 'searchfield', autofocus: false, searchAsYouType: true });
      ui.searchResults({ containerId: 'results' });
      ui.start();

      const field = getInput();
      field.value = 'pricing';
      field.oninput({ target: field });
      assert.deepStrictEqual(navigations, []);
      assert.deepStrictEqual(calls.search, ['pricing']);
    });

    it('searchui.search() never redirects', () => {
      const { ui, calls, navigations } = createUI({ quicklinks: QUICKLINKS });
      ui.searchResults({ containerId: 'results' });
      ui.start();

      ui.search('pricing');
      assert.deepStrictEqual(navigations, []);
      assert.deepStrictEqual(calls.search, ['pricing']);
    });

    it('without the setting nothing changes', () => {
      const { ui, calls, navigations } = createUI();
      ui.searchField({ containerId: 'searchfield', autofocus: false });
      ui.searchResults({ containerId: 'results' });
      ui.start();

      submitWithEnter('pricing');
      assert.deepStrictEqual(navigations, []);
      assert.deepStrictEqual(calls.search, ['pricing']);
    });
  });

  describe('autocomplete', () => {
    it('clicking a Quicklink suggestion redirects without searching', () => {
      const { calls, navigations } = setupWithSuggestions();
      clickSuggestion('pricing');
      assert.strictEqual(navigations[0].url, 'https://www.addsearch.com/keyword-search-pricing/');
      assert.deepStrictEqual(calls.search, []);
    });

    it('clicking another suggestion searches as before', () => {
      const { calls, navigations } = setupWithSuggestions();
      clickSuggestion('price list');
      assert.deepStrictEqual(navigations, []);
      assert.deepStrictEqual(calls.search, ['price list']);
    });
  });

  describe('results page start-up', () => {
    it('a Quicklink keyword in the URL redirects with replace and no search', () => {
      setUrl('?search=Pricing');
      const { ui, calls, navigations } = createUI({ quicklinks: QUICKLINKS });
      ui.searchResults({ containerId: 'results' });
      ui.start();

      assert.deepStrictEqual(navigations, [
        { url: 'https://www.addsearch.com/keyword-search-pricing/', replace: true }
      ]);
      assert.deepStrictEqual(calls.search, []);
    });

    describe('host page that sets history.state before start()', () => {
      const goBack = () =>
        new Promise((resolve) => {
          window.addEventListener('popstate', resolve, { once: true });
          window.history.back();
        });

      it('Back to the page the visitor arrived on shows results instead of redirecting again', async () => {
        window.history.replaceState({ router: 1 }, '', '/?search=pricing');
        const first = createUI({ quicklinks: QUICKLINKS });
        first.ui.searchResults({ containerId: 'results' });
        first.ui.start();
        assert.deepStrictEqual(first.navigations, [
          { url: 'https://www.addsearch.com/keyword-search-pricing/', replace: true }
        ]);

        // Search UI pushed an entry for its own state, so the redirect replaces that one.
        // Back lands on the entry the visitor arrived on, loaded again.
        window.onpopstate = null; // the redirected page is gone
        await goBack();
        assert.deepStrictEqual(window.history.state, { router: 1, search: 'pricing' });

        const again = createUI({ quicklinks: QUICKLINKS });
        again.ui.searchResults({ containerId: 'results' });
        again.ui.start();
        assert.deepStrictEqual(again.navigations, []);
        assert.deepStrictEqual(again.calls.search, ['pricing']);
      });

      it("leaves the host's state alone for a keyword that is not a Quicklink", async () => {
        window.history.replaceState({ router: 1 }, '', '/?search=roof');
        const { ui } = createUI({ quicklinks: QUICKLINKS });
        ui.searchResults({ containerId: 'results' });
        ui.start();

        window.onpopstate = null;
        await goBack();
        assert.deepStrictEqual(window.history.state, { router: 1 });
      });
    });

    it('other keywords in the URL search as before', () => {
      setUrl('?search=site%20search');
      const { ui, calls, navigations } = createUI({ quicklinks: QUICKLINKS });
      ui.searchResults({ containerId: 'results' });
      ui.start();

      assert.deepStrictEqual(navigations, []);
      assert.deepStrictEqual(calls.search, ['site search']);
    });

    it('a Quicklink keyword from session storage redirects and is removed from storage', () => {
      sessionStorage.setItem(
        'addsearch-searchParameters',
        JSON.stringify({ search: 'github', search_page: '2' })
      );
      sessionStorage.setItem('addsearch-submittedKeyword', 'github');
      const { ui, calls, navigations } = createUI({
        quicklinks: QUICKLINKS,
        searchPersistence: 'session-storage'
      });
      ui.searchResults({ containerId: 'results' });
      ui.start();

      assert.deepStrictEqual(navigations, [{ url: 'https://github.com/AddSearch', replace: true }]);
      assert.deepStrictEqual(calls.search, []);
      assert.deepStrictEqual(JSON.parse(sessionStorage.getItem('addsearch-searchParameters')), {
        search_page: '2'
      });
    });

    it('back/forward (popstate) to a Quicklink keyword searches instead of redirecting', () => {
      const { ui, calls, navigations } = createUI({ quicklinks: QUICKLINKS });
      ui.searchResults({ containerId: 'results' });
      ui.start();

      setUrl('?search=pricing');
      window.onpopstate({});
      assert.deepStrictEqual(navigations, []);
      assert.deepStrictEqual(calls.search, ['pricing']);
    });

    it('clears the stored keyword even if analyticsCallback throws', () => {
      sessionStorage.setItem('addsearch-searchParameters', JSON.stringify({ search: 'github' }));
      sessionStorage.setItem('addsearch-submittedKeyword', 'github');
      const { ui, navigations } = createUI({
        quicklinks: QUICKLINKS,
        searchPersistence: 'session-storage',
        analyticsCallback: () => {
          throw new Error('callback failed');
        }
      });
      ui.searchResults({ containerId: 'results' });
      ui.start();

      assert.strictEqual(navigations.length, 1);
      assert.deepStrictEqual(JSON.parse(sessionStorage.getItem('addsearch-searchParameters')), {});
    });

    it('a new URL keyword redirects also when the client has a default sort order', () => {
      // Search UI writes the sort parameter, and the keyword with it, to history.state first
      setUrl('?search=pricing');
      const { ui, navigations } = createUI({ quicklinks: QUICKLINKS }, { sortBy: 'date' });
      ui.searchResults({ containerId: 'results' });
      ui.start();

      assert.strictEqual(navigations.length, 1);
    });

    it('a keyword Search UI saved on this page searches on reload or Back', () => {
      // e.g. search-as-you-type wrote ?search=pricing, then the visitor reloads or comes back
      window.history.replaceState({ search: 'pricing' }, '', '/?search=pricing');
      const { ui, calls, navigations } = createUI({ quicklinks: QUICKLINKS });
      ui.searchResults({ containerId: 'results' });
      ui.start();

      assert.deepStrictEqual(navigations, []);
      assert.deepStrictEqual(calls.search, ['pricing']);
    });

    it('a keyword in session storage that no search field sent searches', () => {
      sessionStorage.setItem('addsearch-searchParameters', JSON.stringify({ search: 'github' }));
      const { ui, calls, navigations } = createUI({
        quicklinks: QUICKLINKS,
        searchPersistence: 'session-storage'
      });
      ui.searchResults({ containerId: 'results' });
      ui.start();

      assert.deepStrictEqual(navigations, []);
      assert.deepStrictEqual(calls.search, ['github']);
    });

    it('a search-field-only instance leaves the submitted keyword marker to the results page', () => {
      sessionStorage.setItem('addsearch-submittedKeyword', 'github');
      const header = createUI({ quicklinks: QUICKLINKS, searchPersistence: 'session-storage' });
      header.ui.searchField({ containerId: 'searchfield', autofocus: false });
      header.ui.start();

      assert.strictEqual(sessionStorage.getItem('addsearch-submittedKeyword'), 'github');
    });

    it('the submitted keyword marker is used only once', () => {
      sessionStorage.setItem('addsearch-searchParameters', JSON.stringify({ search: 'site' }));
      sessionStorage.setItem('addsearch-submittedKeyword', 'site');
      const { ui } = createUI({ quicklinks: QUICKLINKS, searchPersistence: 'session-storage' });
      ui.searchResults({ containerId: 'results' });
      ui.start();

      assert.strictEqual(sessionStorage.getItem('addsearch-submittedKeyword'), null);
    });

    it('if the browser cannot navigate, the page still searches and start() completes', () => {
      setUrl('?search=pricing');
      const { ui, calls } = createUI({ quicklinks: QUICKLINKS });
      ui.quicklinks.navigate = () => {
        throw new SyntaxError('Invalid URL');
      };
      ui.searchResults({ containerId: 'results' });
      ui.start();

      assert.deepStrictEqual(calls.search, ['pricing']);
      assert.deepStrictEqual(calls.stats, []);
    });

    it('matchAllQuery start-up is not affected', () => {
      const { ui, calls, navigations } = createUI({
        quicklinks: { '*': 'https://example.com/' },
        matchAllQuery: true
      });
      ui.searchResults({ containerId: 'results' });
      ui.start();

      assert.deepStrictEqual(navigations, []);
      assert.deepStrictEqual(calls.search, ['*']);
    });
  });

  describe('JSON file', () => {
    let xhr;
    const FILE = JSON.stringify(QUICKLINKS);
    beforeEach(() => (xhr = installFakeXhr()));
    afterEach(() => xhr.restore());

    it('loads the file and redirects a submit held while loading', () => {
      const { calls, navigations } = setupWithFile();
      submitWithEnter('pricing');
      assert.deepStrictEqual(navigations, []);
      assert.strictEqual(xhr.requests[0].url, '/quicklinks.json');

      xhr.requests[0].respond(FILE);
      assert.strictEqual(navigations[0].url, 'https://www.addsearch.com/keyword-search-pricing/');
      assert.deepStrictEqual(
        calls.search.filter((k) => !k.startsWith('_addsearch_')),
        []
      );
    });

    it('an aborted load turns Quicklinks off and runs the held submit as a search', () => {
      const { calls, navigations } = setupWithFile();
      submitWithEnter('pricing');
      xhr.requests[0].abort();

      assert.deepStrictEqual(navigations, []);
      assert.strictEqual(calls.search.at(-1), 'pricing');
      submitWithEnter('other');
      assert.strictEqual(calls.search.at(-1), 'other');
    });

    it('an aborted load runs a new keyword from the results page URL as a search', () => {
      setUrl('?search=pricing');
      const { calls, navigations } = setupWithFile();
      xhr.requests[0].abort();

      assert.deepStrictEqual(navigations, []);
      assert.strictEqual(calls.search.at(-1), 'pricing');
    });

    it('search-as-you-type replaces a submit held while loading', () => {
      const { navigations } = setupWithFile({}, { searchAsYouType: true });
      submitWithEnter('pricing');
      const field = getInput();
      field.value = 'pricing p';
      field.oninput({ target: field });

      xhr.requests[0].respond(FILE);
      assert.deepStrictEqual(navigations, []);
    });

    it('typing a keyword below minLengthToShowResults replaces a submit held while loading', () => {
      const { navigations } = setupWithFile(
        { minLengthToShowResults: 3 },
        { searchAsYouType: true }
      );
      submitWithEnter('pricing');
      const field = getInput();
      field.value = 'p';
      field.oninput({ target: field });

      xhr.requests[0].respond(FILE);
      assert.deepStrictEqual(navigations, []);
    });

    it('searchui.search() replaces a submit held while loading', () => {
      const { ui, navigations } = setupWithFile();
      submitWithEnter('pricing');
      ui.search('other');

      xhr.requests[0].respond(FILE);
      assert.deepStrictEqual(navigations, []);
    });

    it('an empty submit replaces a submit held while loading', () => {
      const { calls, navigations } = setupWithFile({ matchAllQuery: true });
      submitWithEnter('pricing');
      submitWithEnter('');

      xhr.requests[0].respond(FILE);
      assert.deepStrictEqual(navigations, []);
      assert.strictEqual(calls.search.at(-1), '*');
    });

    it('an empty submit to the results page replaces a submit held while loading', () => {
      const r = createUI({
        quicklinks: '/quicklinks.json',
        matchAllQuery: true,
        searchResultsPageUrl: '/search-results'
      });
      r.ui.searchField({ containerId: 'searchfield', autofocus: false });
      r.ui.start();
      submitWithEnter('pricing');
      // jsdom reports the results page navigation as not implemented
      const error = console.error;
      console.error = () => {};
      try {
        submitWithEnter('');
      } finally {
        console.error = error;
      }

      xhr.requests[0].respond(FILE);
      assert.deepStrictEqual(r.navigations, []);
    });

    it('redirects a page-load keyword held while loading', () => {
      setUrl('?search=pricing');
      const { navigations } = setupWithFile();
      xhr.requests[0].respond(FILE);
      assert.deepStrictEqual(navigations, [
        { url: 'https://www.addsearch.com/keyword-search-pricing/', replace: true }
      ]);
    });

    it('a filter, sort or paging search replaces a submit held while loading', () => {
      const { ui, client, navigations } = setupWithFile();
      submitWithEnter('pricing');
      // Filters, sorting, paging and load more dispatch this directly
      ui.reduxStore.dispatch(
        fetchSearchResultsStory(client, 'pricing', null, false, false, ui.reduxStore)
      );

      xhr.requests[0].respond(FILE);
      assert.deepStrictEqual(navigations, []);
    });

    it('a warm-up query does not replace a submit held while loading', () => {
      const { ui, client, navigations } = setupWithFile();
      submitWithEnter('pricing');
      ui.reduxStore.dispatch(
        fetchSearchResultsStory(client, '_addsearch_0.1', null, false, false, ui.reduxStore)
      );

      xhr.requests[0].respond(FILE);
      assert.strictEqual(navigations.length, 1);
    });

    it('searchui.clear() replaces a submit held while loading', () => {
      const { ui, navigations } = setupWithFile();
      submitWithEnter('pricing');
      ui.clear();

      xhr.requests[0].respond(FILE);
      assert.deepStrictEqual(navigations, []);
    });

    it('back/forward to an entry without a keyword replaces a submit held while loading', () => {
      const { navigations } = setupWithFile();
      submitWithEnter('pricing');
      setUrl('');
      window.dispatchEvent(new window.PopStateEvent('popstate', { state: null }));

      xhr.requests[0].respond(FILE);
      assert.deepStrictEqual(navigations, []);
    });

    it('back/forward replaces a page-load keyword held while loading', () => {
      setUrl('?search=pricing');
      const { calls, navigations } = setupWithFile();
      setUrl('?search=other');
      window.onpopstate({});

      xhr.requests[0].respond(FILE);
      assert.deepStrictEqual(navigations, []);
      assert.strictEqual(calls.search.at(-1), 'other');
    });
  });

  describe('analytics', () => {
    it('sends one search event tagged "quicklink" and restores the tag', () => {
      const { ui, calls } = createUI({ quicklinks: QUICKLINKS });
      ui.searchField({ containerId: 'searchfield', autofocus: false });
      ui.start();

      submitWithEnter(' Pricing ');
      assert.deepStrictEqual(calls.stats, [
        { type: 'search', keyword: 'Pricing', data: { numberOfResults: 1 }, tag: 'quicklink' }
      ]);
      assert.strictEqual(calls.tags.at(-1), 'site-tag');
    });

    it('respects collectAnalytics: false', () => {
      const { ui, calls, navigations } = createUI({
        quicklinks: QUICKLINKS,
        collectAnalytics: false
      });
      ui.searchField({ containerId: 'searchfield', autofocus: false });
      ui.start();

      submitWithEnter('pricing');
      assert.strictEqual(navigations.length, 1);
      assert.deepStrictEqual(calls.stats, []);
    });

    it('calls analyticsCallback and analyticsKeywordInterceptor', () => {
      const seen = [];
      const { ui, calls } = createUI({
        quicklinks: QUICKLINKS,
        analyticsCallback: (data) => seen.push(data),
        analyticsKeywordInterceptor: ({ keyword }) => keyword.toUpperCase()
      });
      ui.searchField({ containerId: 'searchfield', autofocus: false });
      ui.start();

      submitWithEnter('pricing');
      assert.strictEqual(calls.stats[0].keyword, 'PRICING');
      assert.deepStrictEqual(seen, [
        {
          action: 'search',
          keyword: 'PRICING',
          numberOfResults: 1,
          quicklink: 'https://www.addsearch.com/keyword-search-pricing/'
        }
      ]);
    });
  });

  describe('sites without the setting', () => {
    it('a repeated clear leaves the search state unchanged, so its observers do not run', () => {
      const { ui } = createUI();
      ui.searchField({ containerId: 'searchfield', autofocus: false });
      ui.searchResults({ containerId: 'results' });
      ui.start();
      ui.search('roof');
      ui.clear();

      let changes = 0;
      observeStoreByKey(ui.reduxStore, 'search', () => changes++);
      changes = 0; // the initial call
      ui.clear();
      ui.clear();
      assert.strictEqual(changes, 0);
    });

    it('a repeated search for the same keyword leaves the search state unchanged', () => {
      const { ui } = createUI();
      ui.searchField({ containerId: 'searchfield', autofocus: false });
      ui.searchResults({ containerId: 'results' });
      ui.start();
      ui.search('roof');

      const before = JSON.stringify(ui.reduxStore.getState().search);
      ui.search('roof');
      assert.strictEqual(JSON.stringify(ui.reduxStore.getState().search), before);
    });
  });
});
