export function linkIframe(iframe: HTMLIFrameElement, html: string) {
  // Scripts only, no allow-same-origin: the block HTML runs in an opaque
  // origin and can't reach the app's storage, cookies or parent window.
  // The sandbox must be set before srcdoc, which starts the navigation.
  iframe.setAttribute('sandbox', 'allow-scripts');
  iframe.srcdoc = html;
}
