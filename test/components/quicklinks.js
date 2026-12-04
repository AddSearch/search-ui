import assert from 'node:assert';
import AddSearchUI from '../../src/index';
import { AUTOCOMPLETE_TYPE } from '../../src/components/autocomplete';

const KEYCODE_ENTER = 13;
const QUICKLINKS = {
  pricing: 'https://www.addsearch.com/keyword-search-pricing/',
  github: 'https://github.com/AddSearch'
};

function createClient() {
  const calls = { search: [], stats: [], tags: [] };
  let analyticsTag = 'site-tag';
  const stubs = {
    getSettings: () => ({
      paging: { page: 1, pageSize: 10, sortBy: 'relevance', sortOrder: 'desc' },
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

function createUI(settings) {
  const { client, calls } = createClient();
  const ui = new AddSearchUI(client, settings);
  const navigations = [];
  ui.quicklinks.navigate = (url, replace) => navigations.push({ url, replace });
  return { ui, calls, navigations };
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

  describe('analytics', () => {
    it('sends one search event tagged "quicklink" and restores the tag', () => {
      const { ui, calls } = createUI({ quicklinks: QUICKLINKS });
      ui.searchField({ containerId: 'searchfield', autofocus: false });
      ui.start();

      submitWithEnter(' Pricing ');
      assert.deepStrictEqual(calls.stats, [
        { type: 'search', keyword: 'Pricing', data: { numberOfResults: 1 }, tag: 'quicklink' }
      ]);
      assert.strictEqual(calls.tags[calls.tags.length - 1], 'site-tag');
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
});
