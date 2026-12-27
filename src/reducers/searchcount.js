import { WARMUP_QUERY_PREFIX } from '../index';
import { SEARCH_FETCH_START, CLEAR_SEARCH_RESULTS } from '../actions/search';

/**
 * Counts searches started and results cleared (not warm-up queries). Quicklinks uses it to
 * drop a submit held while its file loads when a newer search replaces it.
 *
 * Kept out of the `search` state on purpose: components observe `search` and re-render
 * whenever it changes, and this counter changes on every search and clear.
 */
export default function searchCount(state = 0, action) {
  switch (action.type) {
    case CLEAR_SEARCH_RESULTS:
      return state + 1;
    case SEARCH_FETCH_START:
      return typeof action.keyword === 'string' && action.keyword.startsWith(WARMUP_QUERY_PREFIX)
        ? state
        : state + 1;
    default:
      return state;
  }
}
