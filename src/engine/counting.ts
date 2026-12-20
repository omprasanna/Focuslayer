export const COUNTED_ATTR = 'data-fl-counted';
export const COUNTED_RULES_ATTR = 'data-fl-counted-rules';

function parseRuleSet(el: Element): Set<string> {
  const raw = el.getAttribute(COUNTED_RULES_ATTR);
  if (!raw) return new Set<string>();
  return new Set(
    raw
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part.length > 0),
  );
}

/**
 * Marks a DOM element as counted for a specific rule using `data-fl-counted`
 * and `data-fl-counted-rules` so repeated MutationObserver scans never
 * double-count the same node.
 *
 * Returns `true` if newly counted for `ruleKey`, or `false` if already counted.
 */
export function markElementCounted(el: Element, ruleKey: string): boolean {
  const hasCountedAttr = el.getAttribute(COUNTED_ATTR) === 'true';
  const rules = parseRuleSet(el);

  if (hasCountedAttr && rules.size === 0) {
    return false;
  }
  if (rules.has(ruleKey)) {
    return false;
  }

  rules.add(ruleKey);
  el.setAttribute(COUNTED_ATTR, 'true');
  el.setAttribute(COUNTED_RULES_ATTR, [...rules].join(','));
  return true;
}

/**
 * Clears `data-fl-counted` tracking for a specific rule (or all rules when
 * `ruleKey` is omitted).
 */
export function clearElementCounted(el: Element, ruleKey?: string): void {
  if (!ruleKey) {
    el.removeAttribute(COUNTED_ATTR);
    el.removeAttribute(COUNTED_RULES_ATTR);
    return;
  }

  const rules = parseRuleSet(el);
  if (!rules.delete(ruleKey)) {
    return;
  }

  if (rules.size === 0) {
    el.removeAttribute(COUNTED_ATTR);
    el.removeAttribute(COUNTED_RULES_ATTR);
  } else {
    el.setAttribute(COUNTED_RULES_ATTR, [...rules].join(','));
  }
}

export function clearCountedByRule(
  ruleKey: string,
  root: ParentNode = document,
): void {
  const nodes = root.querySelectorAll(`[${COUNTED_ATTR}="true"]`);
  for (const node of nodes) {
    clearElementCounted(node, ruleKey);
  }
}

export function clearAllCounted(root: ParentNode = document): void {
  const nodes = root.querySelectorAll(`[${COUNTED_ATTR}="true"]`);
  for (const node of nodes) {
    clearElementCounted(node);
  }
}
