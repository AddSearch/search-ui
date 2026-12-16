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
const SAFE_URL = /^(?:https?:|mailto:|tel:)/i;
// Answer links may also be relative or anchors; no other scheme and no protocol-relative //host
const LINK_URL = /^(?:https?:|mailto:|tel:|[#?]|\/(?![/\\])|\.{1,2}\/|[^\s:/\\?#]+(?:[/?#]|$))/i;
const LINE_BREAK = /^<br\s*\/?>/i;

// Raw HTML in LLM answers is never parsed as HTML, so it is escaped and shown as text,
// except <br> which LLMs use for line breaks in table cells; images render as alt text
const marked = new Marked({
  breaks: true,
  gfm: true,
  tokenizer: {
    html: () => undefined,
    tag: (src) => {
      const match = LINE_BREAK.exec(src);
      return match ? { type: 'html', raw: match[0], text: '<br>', block: false } : undefined;
    }
  },
  renderer: {
    // marked has already escaped the alt text
    image: ({ text }) => text,
    // Level-one headings render as h2 so answers never add a page-level heading
    heading({ tokens, depth }) {
      return depth === 1 ? `<h2>${this.parser.parseInline(tokens)}</h2>\n` : false;
    }
  }
});

let purifier = null;
function getPurifier() {
  if (!purifier) {
    purifier = createDOMPurify(window);
    purifier.addHook('afterSanitizeAttributes', (node) => {
      // In-page anchors stay in the same tab
      if (node.tagName === 'A' && !node.getAttribute('href')?.startsWith('#')) {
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
    ALLOWED_ATTR: ['href', 'target', 'rel', 'start', 'align'],
    ALLOWED_URI_REGEXP: LINK_URL,
    // DOMPurify checks non URI-safe attribute values against ALLOWED_URI_REGEXP too
    ADD_URI_SAFE_ATTR: ['start', 'align']
  });
}

export function safeUrl(url) {
  return typeof url === 'string' && SAFE_URL.test(url.trim()) ? url : '#';
}
