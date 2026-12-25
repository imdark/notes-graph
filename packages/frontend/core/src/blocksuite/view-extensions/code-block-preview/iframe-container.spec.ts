/**
 * @vitest-environment happy-dom
 */
import { describe, expect, test } from 'vitest';

import { linkIframe } from './iframe-container';

describe('linkIframe', () => {
  test('renders the block HTML in place instead of loading a remote page', () => {
    const iframe = document.createElement('iframe');

    linkIframe(iframe, '<p>aaa</p>');

    expect(iframe.getAttribute('src')).toBeNull();
    expect(iframe.srcdoc).toBe('<p>aaa</p>');
  });

  test('sandboxes the frame to an opaque origin', () => {
    const iframe = document.createElement('iframe');

    linkIframe(iframe, '<p>aaa</p>');

    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts');
  });

  test('keeps the sandbox to scripts only when the HTML changes', () => {
    const iframe = document.createElement('iframe');

    linkIframe(iframe, '<p>aaa</p>');
    linkIframe(iframe, '<p>bbb</p>');

    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts');
    expect(iframe.srcdoc).toBe('<p>bbb</p>');
  });
});
