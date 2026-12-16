/**
 * Sonner appends an empty <style> element to <head> while its module evaluates and then fills
 * it with CSS. Under `style-src 'self' 'nonce-…'` that element is blocked and reported as a CSP
 * violation. Its stylesheet is bundled from `sonner/dist/styles.css` instead (globals.css), so
 * the runtime injection is redundant.
 *
 * Importing this module immediately BEFORE `sonner` drops that one append: the override only
 * lives for the current synchronous module-evaluation pass and only swallows detached, empty
 * <style> elements. If Sonner ever changes how it injects, the worst case is a console CSP
 * report — toasts stay styled either way.
 */
if (typeof document !== "undefined" && document.head) {
  const head = document.head;
  const original = head.appendChild.bind(head);

  const restore = () => {
    Reflect.deleteProperty(head, "appendChild");
  };

  head.appendChild = function appendChild<T extends Node>(node: T): T {
    if (node instanceof HTMLStyleElement && node.childNodes.length === 0 && !node.hasAttribute("nonce")) {
      restore();
      return node;
    }
    return original(node);
  };

  queueMicrotask(restore);
}

export {};
