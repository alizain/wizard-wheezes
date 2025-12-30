# Selector Design Patterns

## Pareto Optimal Selectors

**Goal:** Least likely to break + least likely false positives

| Prefer | Over | Why |
|--------|------|-----|
| `<header>`, `<nav>`, `<main>` | `div`, `[class*="..."]` | Semantic elements are stable |
| `:text-is("exact")` | `:has-text("contains")` | Avoids false matches |
| Scoped: `header button` | Global: `button` | Won't match login form |
| `[role="tab"]` | `.tab-class` | ARIA roles are stable |
| `getByRole()`, `selectOption()` | `page.evaluate()` + dispatchEvent | Triggers React state |
| Flat selectors | `.locator("..")` chains | Parent traversal is fragile |

## React/HeadlessUI Components

**Modern component libraries require Playwright's interaction methods, not DOM manipulation.**

```typescript
// BAD: DOM manipulation doesn't trigger React state
await page.evaluate(() => {
  const select = document.querySelector('select')
  select.value = 'React'
  select.dispatchEvent(new Event('change', { bubbles: true }))
})
// Result: DOM changes but React state doesn't, code panel shows old content

// GOOD: Playwright methods trigger proper events
await page.selectOption('select', { label: 'React' })
// Result: React state updates, code panel shows React code
```

**HeadlessUI tabs** have dynamic IDs like `headlessui-tabs-tab-:R12qc6lkq:`. Don't match these. Use:
```typescript
await container.getByRole('tab', { name: 'Code' }).click()
```

## Multi-Component Handling

**When processing multiple components on one page, tabpanels accumulate.**

After clicking Code on component 2, there are now TWO visible Code tabpanels. Selectors like `.first()` will get the wrong one.

**Pattern: Reset previous component before processing next:**
```typescript
for (let i = 0; i < components.length; i++) {
  // Reset previous component's state
  if (i > 0) {
    await page.getByRole("tab", { name: "Preview" }).nth(i - 1).click()
    await page.waitForTimeout(100)
  }

  // Now only ONE Code tabpanel is visible
  await page.getByRole("tab", { name: "Code" }).nth(i).click()
  const tabpanel = page.getByRole("tabpanel", { name: "Code" }).first()
  // ...extract from tabpanel
}
```

**First-component edge case:** Index-based selectors like `.nth(0)` can behave unexpectedly. Always verify first component extraction matches expected content type.

## Verification Requirements

**NEVER trust selectors without verification. Verify AFTER EACH ACTION.**

```dot
digraph verify_loop {
    rankdir=LR;
    action [label="Action"];
    snapshot [label="Snapshot"];
    verify [label="Verify"];
    next [label="Next"];
    debug [label="Debug"];

    action -> snapshot -> verify;
    verify -> next [label="correct"];
    verify -> debug [label="wrong"];
    debug -> action;
}
```

**Don't batch actions then check at end. Verify each step:**

```typescript
// BAD: Trust selector blindly
const account = await page.$('button:has-text("Account")')
if (account) console.log("Logged in!") // WRONG - might match "Sign in to account"

// GOOD: Verify what you found
const buttons = await page.evaluate(() =>
  Array.from(document.querySelectorAll('header button'))
    .map(b => b.textContent?.trim())
)
console.log("Header buttons:", buttons) // SEE what's actually there
await page.screenshot({ path: 'verify.png' }) // CONFIRM visually
```

## Debugging Failed Selectors

**When a selector fails, don't guess. Inspect:**

```typescript
const debug = await page.evaluate(() => ({
  tabpanels: document.querySelectorAll('[role="tabpanel"]').length,
  selects: document.querySelectorAll('select').length,
  selectsInTabpanel: [...document.querySelectorAll('select')]
    .filter(s => s.closest('[role="tabpanel"]')).length
}))
console.log('Debug:', debug)
```

## Login Detection Pattern

```typescript
async function checkLoginStatus(page: Page) {
  // Dump header contents for debugging FIRST
  const headerInfo = await page.evaluate(() => {
    const header = document.querySelector("header")
    return {
      buttons: Array.from(header?.querySelectorAll("button") || [])
        .map(b => b.textContent?.trim()),
      links: Array.from(header?.querySelectorAll("a") || [])
        .map(a => a.textContent?.trim())
    }
  })
  console.log("Header contents:", JSON.stringify(headerInfo))

  // Check with scoped, exact-match selector
  const accountButton = await page.$('header button:text-is("Account")')
  if (accountButton) return { isLoggedIn: true }

  const signInLink = await page.$('header a:text-is("Sign in")')
  if (signInLink) return { isLoggedIn: false }

  return { isLoggedIn: false, debug: headerInfo }
}
```

## Document Your Selectors

Always explain reasoning:

```typescript
// Login detection - scoped to header to avoid matching login form
// Uses exact text match because "Sign in to account" would false-match "Account"
const accountButton = await page.$('header button:text-is("Account")')
```

Mark DOM structure discoveries:

```typescript
/**
 * DOM Structure for category extraction:
 *
 * main
 *   └── section (per category)
 *         ├── div > h2 "Marketing"
 *         └── div > h3 "Page Sections"
 *               └── (next sibling) ul > li > a (subcategory links)
 *
 * Key insight: UL is sibling of h3's parent, not child
 */
```
