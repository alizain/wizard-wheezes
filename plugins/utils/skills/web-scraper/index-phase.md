# Phase 2: Index - Detailed Reference

## Exploration Workflow

1. **Navigate to index page** - see top-level structure
2. **Click into detail page** - see individual item structure
3. **Check for paywall signals** - some content may be gated
4. **Interact and watch network** - determine capture method

### Login State Check (Critical)

**If NOT logged in during steps 2-3: STOP IMMEDIATELY.**

Paywall signals:
- "Get the code →" links instead of actual content
- "Sign in" or "Get full access" in header
- Only first item has full content (free sample)

```
DON'T: Continue exploring while logged out (wastes tokens)
DO: Navigate to login, ask user to login, verify with Phase 1 selector
```

## Part A: Information Hierarchy

**Before writing selectors, map the conceptual structure.**

This is about understanding the site's mental model:
- What are the entities?
- How do they nest?
- What names make sense?

**Example hierarchy:**
```
Category (h2 on index)      → Marketing, Application UI
  └─ Section (h3 on index)  → Page Sections, Elements
      └─ Sub-section (link) → Hero Sections (12 components)
          └─ Item (h2)      → "Simple centered"
              └─ Variant    → HTML, React, Vue
```

**Key questions for user:**
- How many levels deep?
- What entity names make sense?
- What's the leaf node (actual item you're extracting)?

## Part B: Capture Method Decision

**Check network requests to decide: DOM scraping vs HTTP API**

| Method | When to Use | How to Check |
|--------|-------------|--------------||
| **Scrape DOM** | Code embedded in page/JS bundle | No XHR when switching tabs |
| **HTTP API** | Data fetched dynamically | See XHR with JSON responses |

**In MCP Playwright:**
1. `browser_network_requests` - see current requests
2. Interact (switch tabs, select options)
3. `browser_network_requests` again - compare
4. If data appears without new XHR → embedded in JS

## Part C: Output Data Model

**Before extracting, agree on what and how.**

Critical because:
- Changing model mid-scrape is expensive
- Model should mirror discovered hierarchy
- User may have format requirements

**Key questions:**
1. What fields per entity? (name, slug, url, code variants, metadata)
2. What format? (JSON, individual files, both)
3. What folder structure? (flat, mirrors hierarchy)

**Example types:**
```typescript
interface SubcategoryInfo {
  name: string        // "Hero Sections"
  url: string         // Full URL
  componentCount: number
}

interface CategoryInfo {
  name: string        // "Marketing"
  slug: string        // "marketing"
  groups: {
    name: string
    subcategories: SubcategoryInfo[]
  }[]
}

interface ComponentCode {
  html: string
  react: string
  vue: string
}
```

**Example output structure:**
```
output/
  index.json                    # Full category index
  marketing/
    hero-sections/
      simple-centered.html
      simple-centered.tsx
      simple-centered.vue
```

## Summary Format

**Present to user before Phase 3:**

```markdown
## Phase 2 Summary

### Information Hierarchy
Category → Section → Sub-section → Item → Variant
(tree diagram with actual values found)

### Capture Method
| Option | Approach | Verdict |
|--------|----------|---------|
| DOM | Navigate, click tabs, extract from <code> | Recommended |
| API | Replicate fetch requests | Not viable (embedded) |

### Output Data Model
- Types: CategoryInfo, SubcategoryInfo, ScrapedComponent
- Storage: index.json + individual code files
- Structure: output/{category}/{subcategory}/{component}.{ext}

### Counts
- X categories, Y subcategories, Z total items

### Questions:
1. Does hierarchy make sense?
2. Data model complete?
3. Additional metadata needed?
4. Ready to implement?
```

**Only proceed to Phase 3 after user confirms.**
