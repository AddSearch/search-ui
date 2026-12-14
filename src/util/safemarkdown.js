import { Marked } from 'marked';
import createDOMPurify from 'dompurify';

const ALLOWED_TAGS = [
  'p',
  'br',
  'strong',
  'em',
  'del',
  'ul',
  'ol',
  'li',
  'blockquote',
  'code',
  'pre',
  'hr',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'a'
];
const SAFE_URL = /^(?:https?:|mailto:)/i;

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Raw HTML in LLM answers is never parsed as HTML, so it is escaped and shown as text;
// markdown images render as their alt text
const marked = new Marked({
  breaks: true,
  gfm: true,
  tokenizer: {
    html: () => undefined,
    tag: () => undefined
  },
  renderer: {
    image: ({ text }) => escapeHtml(text)
  }
});

let purifier = null;
function getPurifier() {
  if (!purifier) {
    purifier = createDOMPurify(window);
    purifier.addHook('afterSanitizeAttributes', (node) => {
      if (node.tagName === 'A') {
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      }
    });
  }
  return purifier;
}

export function renderSafeMarkdown(text) {
  if (typeof text !== 'string') {
    return '';
  }
  return getPurifier().sanitize(marked.parse(text), {
    ALLOWED_TAGS,
    ALLOWED_ATTR: ['href', 'target', 'rel', 'start'],
    ALLOWED_URI_REGEXP: SAFE_URL,
    ADD_URI_SAFE_ATTR: ['start']
  });
}

export function safeUrl(url) {
  return typeof url === 'string' && SAFE_URL.test(url.trim()) ? url : '#';
}
