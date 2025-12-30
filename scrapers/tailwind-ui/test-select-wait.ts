/**
 * Test: Wait for selected option text to match expected label
 *
 * Key insight: Instead of waiting for content-specific markers, we wait for
 * the selected option's TEXT to match our expected label. This verifies the
 * DOM state directly without relying on content patterns.
 *
 * Usage:
 *   npx tsx scrapers/tailwind-ui/test-select-wait.ts
 */

import * as fs from "node:fs"
import * as path from "node:path"
import { chromium, type Locator, type Page } from "playwright"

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
const AUTH_STATE_FILE = path.join(REPO_ROOT, "auth-state.json")
const OUTPUT_DIR = path.join(import.meta.dirname, "test-output")

// These are the LABELS shown in the dropdowns (what the user sees)
const VERSION_LABELS = { v3: "v3.4", v4: "v4.1" } as const
const LANGUAGE_LABELS = { html: "HTML", react: "React", vue: "Vue" } as const
const EXTENSIONS: Record<string, string> = { html: "html", react: "tsx", vue: "vue" }

/**
 * Wait for the selected option in a select element to have the expected text.
 * Uses page.waitForFunction which polls until the condition is met.
 */
async function waitForSelectedOptionText(
	page: Page,
	selectLocator: Locator,
	expectedText: string,
	timeout = 5000,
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

async function main() {
	console.log("🧪 Testing: Wait for selected option text to match\n")

	if (fs.existsSync(OUTPUT_DIR)) {
		fs.rmSync(OUTPUT_DIR, { recursive: true })
	}
	fs.mkdirSync(OUTPUT_DIR, { recursive: true })

	if (!fs.existsSync(AUTH_STATE_FILE)) {
		console.error("❌ No auth state found. Run the main scraper first to login.")
		process.exit(1)
	}

	const browser = await chromium.launch({ headless: false })
	const context = await browser.newContext({ storageState: AUTH_STATE_FILE })
	const page = await context.newPage()

	try {
		console.log("📍 Navigating to test page...")
		await page.goto(
			"https://tailwindcss.com/plus/ui-blocks/marketing/sections/heroes",
		)
		await page.waitForLoadState("networkidle")

		await page.screenshot({ path: path.join(OUTPUT_DIR, "01-initial.png") })

		// Click Code tab
		await page.getByRole("tab", { name: "Code" }).first().click()

		// Wait for Code tabpanel to be visible
		const tabpanel = page.getByRole("tabpanel", { name: "Code" }).first()
		await tabpanel.waitFor({ state: "visible" })

		await page.screenshot({ path: path.join(OUTPUT_DIR, "02-code-tab.png") })

		// Get our locators
		const codeLocator = tabpanel.locator("code")
		const versionSelect = tabpanel.getByRole("combobox")
		const languageSelect = page.locator("select").first()

		// Log initial state
		const initialCode = await codeLocator.textContent()
		console.log(`📝 Initial: ${initialCode?.length} chars`)
		console.log(`   Preview: ${initialCode?.slice(0, 60)}...\n`)

		const versions = ["v4", "v3"] as const
		const languages = ["html", "react", "vue"] as const

		let fileIndex = 3
		for (const version of versions) {
			const versionLabel = VERSION_LABELS[version]
			console.log(`\n📌 Version: ${versionLabel}`)

			// Select version and wait for selected option text to match
			await versionSelect.selectOption({ label: versionLabel })
			await waitForSelectedOptionText(page, versionSelect, versionLabel)
			console.log(`   ✓ Version select confirmed: "${versionLabel}"`)

			for (const language of languages) {
				const languageLabel = LANGUAGE_LABELS[language]
				console.log(`   📌 Language: ${languageLabel}`)

				// Select language and wait for selected option text to match
				await languageSelect.selectOption({ label: languageLabel })
				await waitForSelectedOptionText(page, languageSelect, languageLabel)
				console.log(`      ✓ Language select confirmed: "${languageLabel}"`)

				// Now extract code - the content should be updated
				const code = await codeLocator.textContent()

				// Take screenshot
				const screenshotName = `${String(fileIndex).padStart(2, "0")}-${version}-${language}.png`
				await page.screenshot({ path: path.join(OUTPUT_DIR, screenshotName) })

				// Save code
				const codeFileName = `code-${version}-${language}.${EXTENSIONS[language]}`
				fs.writeFileSync(path.join(OUTPUT_DIR, codeFileName), code || "")

				console.log(`      ✅ ${codeFileName} (${code?.length} chars)`)
				console.log(
					`         Preview: ${code?.slice(0, 80).replace(/\n/g, " ")}...`,
				)

				fileIndex++
			}
		}

		console.log(`\n✅ All files saved to: ${OUTPUT_DIR}`)
	} catch (error) {
		console.error("❌ Error:", error)
		await page.screenshot({ path: path.join(OUTPUT_DIR, "error.png") })
		throw error
	} finally {
		await browser.close()
	}
}

main().catch(console.error)
