// Don't send analytics events more often than defined here. I.e. search-as-you-type implementation should fire
// an analytics event after a pause this long occures
const SEARCH_ANALYTICS_DEBOUNCE_TIME = 2500;

/**
 * Custom function for external analytics collection
 */
let externalAnalyticsCallback = null;
export function setExternalAnalyticsCallback(cb) {
  externalAnalyticsCallback = cb;
}
function callExternalAnalyticsCallback(data) {
  if (externalAnalyticsCallback) {
    externalAnalyticsCallback(data);
  }
}

/**
 * Possibility to disable analytics altogether
 */
let collectAnalytics = true;
export function setCollectAnalytics(collect) {
  collectAnalytics = collect;
}

/**
 * Possibility to intercept analytics keyword before sending analytics events
 */
let analyticsKeywordInterceptor = null;
export function setAnalyticsKeywordInterceptor(cb) {
  analyticsKeywordInterceptor = typeof cb === 'function' ? cb : null;
}

function getAnalyticsKeyword(action, keyword, payload) {
  if (!analyticsKeywordInterceptor) {
    return keyword;
  }

  try {
    const interceptedKeyword = analyticsKeywordInterceptor({ action, keyword, payload });
    if (typeof interceptedKeyword === 'string') {
      return interceptedKeyword;
    }
  } catch (e) {
    console.warn('analyticsKeywordInterceptor error:', e);
  }

  return keyword;
}

/**
 * Send info on search results to analytics
 */
let sendSearchStatsTimeout = null;
let previousKeyword = null;
let searchStatsSent = false; // If a search result is clicked within the SEARCH_ANALYTICS_DEBOUNCE_TIME, send search stats from onLinkClick
export function sendSearchStats(client, keyword, numberOfResults, processingTimeMs) {
  if (collectAnalytics === false) return;
  const action = 'search';

  if (sendSearchStatsTimeout) {
    clearTimeout(sendSearchStatsTimeout);
  }

  sendSearchStatsTimeout = setTimeout(() => {
    // Don't send if keyword not changed (i.e. filters changed)
    if (keyword !== previousKeyword) {
      const payload = { numberOfResults, processingTimeMs };
      const analyticsKeyword = getAnalyticsKeyword(action, keyword, payload);
      client.sendStatsEvent(action, analyticsKeyword, { numberOfResults });
      callExternalAnalyticsCallback({
        action,
        keyword: analyticsKeyword,
        numberOfResults,
        processingTimeMs
      });
      previousKeyword = keyword;
      searchStatsSent = true;
    }
  }, SEARCH_ANALYTICS_DEBOUNCE_TIME);
}

/**
 * Send a search event for a keyword that redirected to a Quicklink. No search request
 * runs for these keywords, so this is their only analytics record. Sent at once
 * (no debounce) because the page is about to navigate. Tagged with analyticsTag
 * so the searches can be told apart in the dashboard. numberOfResults is 1 (the
 * destination) so the keyword is not counted as a "No hit" search.
 */
export function sendQuicklinkStats(client, keyword, url, tag) {
  if (collectAnalytics === false) return;
  const action = 'search';
  const numberOfResults = 1;
  const payload = { numberOfResults, quicklink: url };
  const analyticsKeyword = getAnalyticsKeyword(action, keyword, payload);

  const settings = typeof client.getSettings === 'function' ? client.getSettings() : null;
  const previousTag = settings ? settings.analyticsTag : undefined;
  client.setAnalyticsTag(tag);
  try {
    client.sendStatsEvent(action, analyticsKeyword, { numberOfResults });
  } finally {
    client.setAnalyticsTag(previousTag);
  }
  callExternalAnalyticsCallback({
    action,
    keyword: analyticsKeyword,
    numberOfResults,
    quicklink: url
  });
}

/**
 * Send info on autocomplete results to analytics. Supports multiple sources
 */
let autocompleteStatsTimeout = null;
let autocompletePreviousKeyword = null;
export function sendAutocompleteStats(keyword, statsArray) {
  if (collectAnalytics === false || !statsArray || statsArray.length < 1) return;
  const action = 'search';

  if (autocompleteStatsTimeout) {
    clearTimeout(autocompleteStatsTimeout);
  }

  autocompleteStatsTimeout = setTimeout(() => {
    // Don't send if keyword not changed (i.e. filters changed)
    if (keyword !== autocompletePreviousKeyword) {
      statsArray.forEach((c, sourceIndex) => {
        const payload = { numberOfResults: c.numberOfResults, sourceIndex };
        const analyticsKeyword = getAnalyticsKeyword(action, keyword, payload);
        c.client.sendStatsEvent(action, analyticsKeyword, { numberOfResults: c.numberOfResults });
      });
      autocompletePreviousKeyword = keyword;
      searchStatsSent = true;
    }
  }, SEARCH_ANALYTICS_DEBOUNCE_TIME);
}

/**
 * Add click trackers to search result links
 */
export function addClickTrackers(client, linkArray, searchResults) {
  if (linkArray && linkArray.length > 0) {
    for (let i = 0; i < linkArray.length; i++) {
      // Enter pressed when link is active
      linkArray[i].addEventListener('keyup', (e) => {
        if (e.keyCode === 13) {
          onLinkClick(e, client, searchResults);
        }
      });

      // Link clicked with mouse / tapped on mobile
      linkArray[i].addEventListener('pointerdown', (e) => {
        // Ignore right clicks
        if (e.button && e.buttons && e.button === e.buttons) {
          return;
        }
        onLinkClick(e, client, searchResults);
      });
    }
  }
}

function findDocId(element) {
  const docId = element.getAttribute('data-analytics-click');
  if (element.nodeName === 'BODY' || element.nodeName === 'body') {
    return null;
  }
  if (docId) {
    return docId;
  }
  return findDocId(element.parentNode);
}

function onLinkClick(e, client, searchResults) {
  if (collectAnalytics === false) return;

  // Support data attributes in parent and grandparent elements
  const documentId = findDocId(e.target);
  const position = getDocumentPosition(
    client.getSettings().paging.pageSize,
    searchResults,
    documentId
  );
  const keyword = client.getSettings().keyword;
  const clickPayload = { documentId, position };
  const analyticsKeyword = getAnalyticsKeyword('click', keyword, clickPayload);

  client.sendStatsEvent('click', analyticsKeyword, { documentId, position });
  callExternalAnalyticsCallback({
    action: 'click',
    keyword: analyticsKeyword,
    documentId,
    position
  });

  // Search stats were not sent within SEARCH_ANALYTICS_DEBOUNCE_TIME
  if (searchStatsSent === false) {
    if (sendSearchStatsTimeout) {
      clearTimeout(sendSearchStatsTimeout);
      sendSearchStatsTimeout = null;
    }

    if (autocompleteStatsTimeout) {
      clearTimeout(autocompleteStatsTimeout);
      autocompleteStatsTimeout = null;
    }

    const numberOfResults = searchResults
      ? searchResults.total_hits || searchResults.hits?.length
      : 0;
    const processingTimeMs = searchResults ? searchResults.processing_time_ms : 0;
    const searchPayload = { numberOfResults, processingTimeMs };
    const searchKeyword = getAnalyticsKeyword('search', keyword, searchPayload);
    client.sendStatsEvent('search', searchKeyword, { numberOfResults });
    searchStatsSent = true;
    callExternalAnalyticsCallback({
      action: 'search',
      keyword: searchKeyword,
      numberOfResults,
      processingTimeMs
    });
  }
}

export function getDocumentPosition(pageSize, searchResults, docid) {
  if (searchResults && searchResults.hits) {
    // Calculate offset if the user is not on results page 1
    const currentPage = searchResults.page || 1;
    const offset = (currentPage - 1) * pageSize;

    // Find document's position in results array
    for (let i = 0; i < searchResults.hits.length; i++) {
      if (searchResults.hits[i].id === docid) {
        return offset + (i + 1);
      }
    }
  }
  return 0;
}
