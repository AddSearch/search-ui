import assert from 'node:assert';
// Entry point first: the components and reducers import each other in a cycle.
import '../../src/index';
import { initRedux } from '../../src/store';
import { setKeyword } from '../../src/actions/keyword';
import { fetchAiAnswersResultStory } from '../../src/actions/aiAnswers';
import AiAnswersresult from '../../src/components/aianswersresult/aianswersresult';

const QUOTA_MESSAGE = 'The index is out of AI Answers quota.';
const GENERIC_MESSAGE = 'We apologize for the inconvenience. Please try again later.';
const CUSTOM_TEMPLATE =
  '{{#if isResultLoading}}LOADING{{/if}}{{#if hadError}}ERROR:{{errorMessage}}{{/if}}';

// The shape js-client sends for every failed request.
const errorResponse = (response, message) => ({
  conversation_id: '',
  answer: '',
  sources: [],
  is_streaming_complete: true,
  error: { response, message }
});

describe('aianswersresult errors', () => {
  let container;
  let store;

  const mount = (conf = {}) => {
    store = initRedux({});
    store.dispatch(setKeyword('shoes'));
    return new AiAnswersresult({}, store, { containerId: 'ai-answers', ...conf });
  };

  const search = (...responses) => {
    const client = { aiAnswers: (keyword, cb) => responses.forEach((response) => cb(response)) };
    store.dispatch(fetchAiAnswersResultStory(client, 'shoes'));
  };

  const errorText = () => container.querySelector('.error-message-text').textContent.trim();

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement('div');
    container.id = 'ai-answers';
    document.body.appendChild(container);
  });

  afterEach(() => container.remove());

  [
    [403, QUOTA_MESSAGE],
    [400, 'The filter is invalid.']
  ].forEach(([status, message]) => {
    it(`shows the message the API sent with a ${status}`, () => {
      mount();
      search(errorResponse(status, message));
      assert.strictEqual(errorText(), message);
      assert.ok(!container.textContent.includes(GENERIC_MESSAGE));
    });
  });

  [
    { name: 'an older js-client', response: errorResponse(500, 'invalid server response') },
    {
      name: 'a streaming failure',
      response: errorResponse(500, 'Streaming request failed: HTTP error! status: 500')
    },
    { name: 'a 4xx without a message', response: errorResponse(403, undefined) }
  ].forEach(({ name, response }) => {
    it(`shows the generic text for ${name}`, () => {
      mount();
      search(response);
      assert.strictEqual(errorText(), GENERIC_MESSAGE);
      assert.ok(!container.textContent.includes(response.error.message));
    });
  });

  it('escapes HTML in the API message', () => {
    mount();
    search(errorResponse(400, '<img src=x>'));
    assert.strictEqual(errorText(), '<img src=x>');
    assert.strictEqual(container.querySelector('.error-message-text img'), null);
  });

  it('gives custom templates the message and stops loading', () => {
    mount({ template: CUSTOM_TEMPLATE });
    search(errorResponse(403, QUOTA_MESSAGE));
    assert.strictEqual(container.textContent, `ERROR:${QUOTA_MESSAGE}`);
  });

  it('gives custom templates no message for a generic failure', () => {
    mount({ template: CUSTOM_TEMPLATE });
    search(errorResponse(500, 'invalid server response'));
    assert.strictEqual(container.textContent, 'ERROR:');
  });

  it('drops the API message when the next search fails without one', () => {
    mount();
    search(errorResponse(403, QUOTA_MESSAGE));
    search(errorResponse(500, 'invalid server response'));
    assert.strictEqual(errorText(), GENERIC_MESSAGE);
  });

  it('shows the answer and no error when the next search succeeds', () => {
    mount({ enableTypewriter: false });
    search(errorResponse(403, QUOTA_MESSAGE));
    search({
      conversation_id: 'c1',
      answer: 'Red shoes',
      sources: [],
      is_streaming_complete: true
    });
    assert.strictEqual(container.querySelector('.error-message'), null);
    assert.ok(container.querySelector('.answer-text').textContent.includes('Red shoes'));
  });
});
