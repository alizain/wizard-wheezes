/**
 * Tailwind Plus UI Blocks Scraper
 *
 * Usage:
 *   npx tsx scraper.ts
 *   DEBUG=1 npx tsx scraper.ts
 *
 * ## DATA MODEL
 *
 * index.jsonl - one line per component:
 *   {"id":"marketing/hero-sections/simple-centered","category":"Marketing","section":"Page Sections","subsection":"Hero Sections","name":"Simple centered"}
 *
 * code/{version}/{language}/{category}/{subsection}/{slug}.{ext}
 *   code/v4/react/marketing/hero-sections/simple-centered.tsx
 *   code/v3/html/marketing/hero-sections/simple-centered.html
 *
 * ## HIERARCHY (from /plus/ui-blocks)
 *
 * Category (h2): Marketing, Application UI, Ecommerce
 *   └─ Section (h3): Page Sections, Elements, Feedback
 *       └─ Subcategory (link): Hero Sections, Feature Sections
 *           └─ Component (h2 on detail page): Simple centered, Split with screenshot
 *               └─ Version: v4.1, v3.4
 *                   └─ Language: HTML, React, Vue
 *
 * ## SELECTORS
 *
 * Login detection:
 *   - logged in:  header button:text-is("Account")
 *   - logged out: header a:text-is("Sign in")
 *
 * Index page (/plus/ui-blocks):
 *   - category:    main h2 (Marketing, Application UI, Ecommerce)
 *   - section:     h3 within category container
 *   - subcategory: ul > li > a after each h3, contains p (name) + p (count)
 *
 * Detail page (/plus/ui-blocks/marketing/sections/heroes):
 *   - component name: main h2
 *   - code tab:       tab:text-is("Code") within each component block
 *   - version:        combobox inside tabpanel "Code" (options: v4.1, v3.4)
 *   - language:       combobox with options HTML, React, Vue (outside tabpanel, always visible)
 *   - code content:   code element inside tabpanel "Code"
 *
 * ## EXTRACTION FLOW
 *
 * 1. Login: goto /plus/login, wait for header button:text-is("Account")
 * 2. Index: goto /plus/ui-blocks, extract category→section→subcategory hierarchy
 * 3. For each subcategory URL:
 *    a. Navigate to page
 *    b. Get all component names (main h2)
 *    c. For each component:
 *       - Click its "Code" tab
 *       - For each version (v4.1, v3.4):
 *         - Select version from combobox
 *         - For each language (HTML, React, Vue):
 *           - Select language from combobox
 *           - Extract code element text
 *           - Save to code/{version}/{language}/{path}/{slug}.{ext}
 *    d. Append component metadata to index.jsonl
 */

import * as fs from "node:fs"
import * as path from "node:path"
import { chromium, type Locator, type Page } from "playwright"

/**
 * Find the repo root by walking up to find the wizard-wheezes package.json.
 */
function findRepoRoot(startDir: string): string {
	let dir = startDir
	while (dir !== path.dirname(dir)) {
		const pkgPath = path.join(dir, "package.json")
		if (fs.existsSync(pkgPath)) {
			const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"))
			if (pkg.name === "wizard-wheezes") return dir
		}
		dir = path.dirname(dir)
	}
	throw new Error("Could not find repo root (wizard-wheezes package.json)")
}

const REPO_ROOT = findRepoRoot(import.meta.dirname)
const BASE_URL = "https://tailwindcss.com/plus"
const DEBUG = process.env.DEBUG === "1"
// Output goes to the plugin skill assets folder
const OUTPUT_DIR = path.join(
	REPO_ROOT,
	"plugins/utils/skills/tailwind-ui/assets",
)
// Auth state is stored at repo root so it can be shared across scripts
const AUTH_STATE_FILE = path.join(REPO_ROOT, "auth-state.json")

const VERSIONS = ["v4", "v3"] as const
const LANGUAGES = ["html", "react", "vue"] as const
const VERSION_LABELS: Record<string, string> = { v3: "v3.4", v4: "v4.1" }
const LANGUAGE_LABELS: Record<string, string> = {
	html: "HTML",
	react: "React",
	vue: "Vue",
}
const EXTENSIONS: Record<string, string> = { html: "html", react: "tsx", vue: "vue" }

// ============================================================================
// TYPES
// ============================================================================

interface SubcategoryInfo {
	name: string
	url: string
	componentCount: number
}

interface CategoryInfo {
	name: string
	slug: string
	groups: {
		name: string
		subcategories: SubcategoryInfo[]
	}[]
}

interface ComponentIndex {
	id: string
	category: string
	section: string
	subsection: string
	name: string
}

// ============================================================================
// UTILS
// ============================================================================

function log(...args: unknown[]) {
	if (DEBUG) {
		console.log("[DEBUG]", ...args)
	}
}

function slugify(text: string): string {
	return text
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/(^-|-$)/g, "")
}

function ensureDir(dir: string) {
	if (!fs.existsSync(dir)) {
		fs.mkdirSync(dir, { recursive: true })
	}
}

// ============================================================================
// BROWSER HELPERS
// ============================================================================

/**
 * Gets the section container for a specific component.
 * Each component is wrapped in a <section> element.
 */
function getComponentSection(page: Page, componentIndex: number): Locator {
	return page.locator("main section").nth(componentIndex)
}

/**
 * Wait for the selected option in a select element to have the expected text.
 * Uses page.waitForFunction which polls until the condition is met.
 * This replaces arbitrary timeouts with actual DOM state verification.
 */
async function waitForSelectedOptionText(
	page: Page,
	selectLocator: Locator,
	expectedText: string,
	timeout = 15000,
): Promise<void> {
	const selectElement = await selectLocator.elementHandle()
	if (!selectElement) throw new Error("Select element not found")

	await page.waitForFunction(
		({ select, text }) => {
			if (!(select instanceof HTMLSelectElement))
				throw new Error("Expected HTMLSelectElement")
			const selectedOption = select.options[select.selectedIndex]
			return selectedOption?.textContent?.trim() === text
		},
		{ select: selectElement, text: expectedText },
		{ timeout },
	)
}

/**
 * Opens the Code tab for a component at the given index.
 * If there's a previous component, closes its Code panel first
 * to ensure only one tabpanel is visible (needed for version selector).
 * Waits for the Code tabpanel to be visible before returning.
 */
async function openCodePanel(page: Page, componentIndex: number): Promise<void> {
	if (componentIndex > 0) {
		const prevSection = getComponentSection(page, componentIndex - 1)
		await prevSection.getByRole("tab", { name: "Preview" }).click()
	}
	const section = getComponentSection(page, componentIndex)
	await section.getByRole("tab", { name: "Code" }).click()
	await section.getByRole("tabpanel", { name: "Code" }).waitFor({ state: "visible" })
}

/**
 * Selects a version in the Code tabpanel's combobox.
 * The version selector is INSIDE the tabpanel.
 * Waits for the selection to be confirmed before returning.
 */
async function selectVersion(
	page: Page,
	tabpanel: ReturnType<Page["getByRole"]>,
	version: string,
): Promise<void> {
	const versionLabel = VERSION_LABELS[version]
	const versionSelect = tabpanel.getByRole("combobox")
	await versionSelect.selectOption({ label: versionLabel })
	await waitForSelectedOptionText(page, versionSelect, versionLabel)
}

/**
 * Selects a language using the component's language selector.
 * The language selector is OUTSIDE the tabpanel, scoped to the component's section.
 * Waits for the selection to be confirmed before returning.
 */
async function selectLanguage(
	page: Page,
	componentIndex: number,
	language: string,
): Promise<void> {
	const section = getComponentSection(page, componentIndex)
	const languageLabel = LANGUAGE_LABELS[language]
	// Language selector is outside the tabpanel - it's the first select in the section
	// that's not inside a tabpanel
	const languageSelect = section.locator("select").first()

	await languageSelect.selectOption({ label: languageLabel })
	await waitForSelectedOptionText(page, languageSelect, languageLabel)
}

/**
 * Extracts code content from a Code tabpanel.
 */
async function extractCode(tabpanel: ReturnType<Page["getByRole"]>): Promise<string> {
	return (await tabpanel.locator("code").textContent()) || ""
}

/**
 * Gets all component names from the current page.
 * Components are identified by h2 elements containing links to #component-* anchors.
 */
async function getComponentNames(page: Page): Promise<string[]> {
	return page.evaluate(() => {
		const links = document.querySelectorAll('main a[href^="#component-"]')
		return Array.from(links).map((link) => {
			const h2 = link.closest("h2")
			return h2?.textContent?.trim() || ""
		})
	})
}

/**
 * Creates a ComponentIndex entry from component details.
 */
function createComponentIndex(
	name: string,
	categorySlug: string,
	sectionName: string,
	subcategoryName: string,
	subcategorySlug: string,
): ComponentIndex {
	const slug = slugify(name)
	return {
		category: categorySlug,
		id: `${categorySlug}/${subcategorySlug}/${slug}`,
		name,
		section: sectionName,
		subsection: subcategoryName,
	}
}

// ============================================================================
// AUTH
// ============================================================================

async function isLoggedIn(page: Page): Promise<boolean> {
	const accountButton = await page.$('header button:text-is("Account")')
	return accountButton !== null
}

async function ensureLoggedIn(page: Page): Promise<void> {
	await page.goto(`${BASE_URL}/login`)
	await page.waitForLoadState("networkidle")

	if (await isLoggedIn(page)) {
		console.log("✓ Already logged in")
		return
	}

	console.log("⏳ Please log in manually in the browser window...")
	console.log("  (waiting up to 5 minutes for Account button in header...)")
	await page.waitForSelector('header button:text-is("Account")', { timeout: 300000 })
	console.log("✓ Login successful")
}

// ============================================================================
// SCRAPING: INDEX
// ============================================================================

async function getCategories(page: Page): Promise<CategoryInfo[]> {
	await page.goto(`${BASE_URL}/ui-blocks`)
	await page.waitForLoadState("networkidle")

	const categories = await page.evaluate(() => {
		const results: CategoryInfo[] = []
		const main = document.querySelector("main")
		if (!main) return results

		const categoryNames = ["Marketing", "Application UI", "Ecommerce"]

		for (const categoryName of categoryNames) {
			const h2 = Array.from(main.querySelectorAll("h2")).find(
				(h) => h.textContent?.trim() === categoryName,
			)
			if (!h2) continue

			let container: HTMLElement | null = h2.parentElement
			while (container && container.querySelectorAll("h3").length === 0) {
				container = container.parentElement
			}
			if (!container) continue

			const groups: CategoryInfo["groups"] = []
			const h3Elements = container.querySelectorAll("h3")

			for (const h3 of h3Elements) {
				const groupName = h3.textContent?.trim()
				if (!groupName) continue

				const ul = h3.parentElement?.nextElementSibling
				if (!ul || ul.tagName !== "UL") continue

				const subcategories: SubcategoryInfo[] = []
				const links = ul.querySelectorAll("a")

				for (const link of links) {
					const href = link.getAttribute("href")
					const paragraphs = link.querySelectorAll("p")
					if (paragraphs.length >= 2 && href) {
						const name = paragraphs[0].textContent?.trim()
						const countText = paragraphs[1].textContent?.trim()
						const countMatch = countText?.match(/(\d+)/)

						if (name && countMatch) {
							subcategories.push({
								componentCount: parseInt(countMatch[1], 10),
								name,
								url: href,
							})
						}
					}
				}

				if (subcategories.length > 0) {
					groups.push({ name: groupName, subcategories })
				}
			}

			if (groups.length > 0) {
				results.push({
					groups,
					name: categoryName,
					slug: categoryName.toLowerCase().replace(/\s+/g, "-"),
				})
			}
		}

		return results
	})

	return categories
}

// ============================================================================
// SCRAPING: COMPONENTS
// ============================================================================

async function scrapeSubcategoryPage(
	page: Page,
	url: string,
	categorySlug: string,
	sectionName: string,
	subcategoryName: string,
): Promise<ComponentIndex[]> {
	await page.goto(url)
	await page.waitForLoadState("networkidle")

	const subcategorySlug = slugify(subcategoryName)
	const components: ComponentIndex[] = []
	const componentNames = await getComponentNames(page)

	log(`Found ${componentNames.length} components`)

	for (let i = 0; i < componentNames.length; i++) {
		const name = componentNames[i]
		if (!name) continue

		const component = createComponentIndex(
			name,
			categorySlug,
			sectionName,
			subcategoryName,
			subcategorySlug,
		)

		log(`Processing component ${i + 1}/${componentNames.length}: ${name}`)

		await openCodePanel(page, i)

		for (const version of VERSIONS) {
			// Get fresh tabpanel reference each version iteration
			// (required for correct DOM state after version switch)
			const section = getComponentSection(page, i)
			const tabpanel = section.getByRole("tabpanel", { name: "Code" })
			await selectVersion(page, tabpanel, version)

			for (const language of LANGUAGES) {
				await selectLanguage(page, i, language)

				const code = await extractCode(tabpanel)
				if (code) {
					saveCode(version, language, component.id, code)
					log(`  Saved ${version}/${language}`)
				}
			}
		}

		components.push(component)
	}

	return components
}

// ============================================================================
// OUTPUT
// ============================================================================

function appendToIndex(component: ComponentIndex) {
	const indexPath = path.join(OUTPUT_DIR, "index.jsonl")
	fs.appendFileSync(indexPath, `${JSON.stringify(component)}\n`)
}

function saveCode(version: string, language: string, componentId: string, code: string) {
	const ext = EXTENSIONS[language]
	const filePath = path.join(
		OUTPUT_DIR,
		"code",
		version,
		language,
		`${componentId}.${ext}`,
	)
	ensureDir(path.dirname(filePath))
	fs.writeFileSync(filePath, code)
}

// ============================================================================
// MAIN
// ============================================================================

async function main() {
	console.log("🚀 Starting Tailwind Plus Scraper\n")

	ensureDir(OUTPUT_DIR)

	// Clear existing index
	const indexPath = path.join(OUTPUT_DIR, "index.jsonl")
	if (fs.existsSync(indexPath)) {
		fs.unlinkSync(indexPath)
	}

	const browser = await chromium.launch({
		headless: false,
	})

	// Load saved auth state if it exists
	const hasAuthState = fs.existsSync(AUTH_STATE_FILE)
	const context = hasAuthState
		? await browser.newContext({ storageState: AUTH_STATE_FILE })
		: await browser.newContext()

	const page = await context.newPage()

	try {
		// Step 1: Login (with state persistence)
		await ensureLoggedIn(page)

		// Save auth state after successful login
		await context.storageState({ path: AUTH_STATE_FILE })
		console.log(`✓ Auth state saved to ${AUTH_STATE_FILE}\n`)

		// Step 2: Index
		console.log("\n📂 Fetching categories...")
		const categories = await getCategories(page)

		let totalSubcategories = 0
		for (const cat of categories) {
			for (const group of cat.groups) {
				totalSubcategories += group.subcategories.length
			}
		}
		console.log(
			`Found ${categories.length} categories with ${totalSubcategories} subcategories`,
		)

		// Step 3: Scrape components
		let scraped = 0
		for (const category of categories) {
			console.log(`\n📁 ${category.name}`)

			for (const group of category.groups) {
				console.log(`  └─ ${group.name}`)

				for (const subcategory of group.subcategories) {
					scraped++
					console.log(
						`     └─ [${scraped}/${totalSubcategories}] ${subcategory.name} (${subcategory.componentCount})`,
					)

					try {
						const components = await scrapeSubcategoryPage(
							page,
							subcategory.url,
							category.slug,
							group.name,
							subcategory.name,
						)

						for (const component of components) {
							appendToIndex(component)
						}

						console.log(`        ✓ Saved ${components.length} components`)
					} catch (error) {
						console.error(`        ✗ Error: ${error}`)
					}
				}
			}
		}

		console.log("\n✅ Scraping complete!")
		console.log(`Output saved to: ${path.resolve(OUTPUT_DIR)}`)
	} catch (error) {
		console.error("❌ Error:", error)
		throw error
	} finally {
		await browser.close()
	}
}

main().catch(console.error)
