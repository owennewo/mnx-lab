// The way back in a score frame's tools row, the same on every page that has one.
import { css, html } from 'lit';

const arrow = html`<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M12 5l-7 7 7 7"></path></svg>`;

export const backLink = (word: string, href: string, go: (event: MouseEvent) => void) =>
  html`<a slot="back" aria-label=${word} href=${href} @click=${go}>${arrow}<span class="word">${word}</span><span class="crumb" aria-hidden="true">/</span></a>`;

export const backStyles = css`
    /* The way back as a breadcrumb: "Library /" on the title's line, in the
       artist's grey, so the two read as one path rather than a small link
       beside a large heading. Where the title takes a line of its own the
       slash has nothing to lead into and the arrow says "back" instead. */
    a[slot='back'] {
      gap: 10px;
      padding: 0 2px 0 8px;
      font-size: 15px;
      font-weight: 500;
      color: var(--ink-3);
    }
    a[slot='back']:hover {
      color: var(--ink);
    }
    a[slot='back'] svg {
      display: none;
    }
    a[slot='back'] .crumb {
      color: var(--ink-faint);
      font-weight: 400;
    }
    @container (max-width: 820px) {
      a[slot='back'] svg {
        display: block;
      }
      a[slot='back'] .crumb {
        display: none;
      }
    }
    @container (max-width: 560px) {
      a[slot='back'] .word {
        display: none;
      }
    }
`;
