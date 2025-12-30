/**
 * shadcn/ui Documentation Scraper
 *
 * Usage:
 *   npx tsx scraper.ts
 *   DEBUG=1 npx tsx scraper.ts
 *
 * ## DATA MODEL
 *
 * llms.txt provides a structured index with URLs like:
 *   https://ui.shadcn.com/docs/components/button
 *
 * Appending .md gives raw markdown:
 *   https://ui.shadcn.com/docs/components/button.md
 *
 * Output structure:
 *   assets/
 *     index.json         - parsed llms.txt structure
 *     docs/
 *       components/
 *         button.md
 *         dialog.md
 *         ...
 *       installation/
 *         next.md
 *         vite.md
 *         ...
 *
 * ## EXTRACTION FLOW
 *
 * 1. Fetch llms.txt
 * 2. Parse markdown links: [Title](URL)
 * 3. For each URL, fetch URL.md
 * 4. Save to assets/ mirroring URL path structure
 */

import * as fs from "node:fs"
import * as path from "node:path"
import type { Link, ListItem, Root, Text } from "mdast"
import remarkParse from "remark-parse"
import { unified } from "unified"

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
const BASE_URL = "https://ui.shadcn.com"
const DEBUG = process.env.DEBUG === "1"
const OUTPUT_DIR = path.join(
	REPO_ROOT,
	"plugins/utils/skills/shadcn/assets",
)

interface ParsedLink {
	title: string
	url: string
	description: string
	section: string
	subsection?: string
}

interface IndexStructure {
	sections: {
		name: string
		subsections?: {
			name: string
			links: ParsedLink[]
		}[]
		links?: ParsedLink[]
	}[]
}

function log(...args: unknown[]) {
	if (DEBUG) {
		console.log("[DEBUG]", ...args)
	}
}

function ensureDir(dir: string) {
	if (!fs.existsSync(dir)) {
		fs.mkdirSync(dir, { recursive: true })
	}
}

/**
 * Extract text content from mdast node
 */
function getTextContent(node: { children?: unknown[] }): string {
	if (!node.children) return ""
	return node.children
		.filter((child): child is Text => (child as { type: string }).type === "text")
		.map((child) => child.value)
		.join("")
}

/**
 * Parse llms.txt markdown content into structured data using remark AST
 */
function parseLlmsTxt(content: string): IndexStructure {
	const tree = unified().use(remarkParse).parse(content) as Root

	const sections: IndexStructure["sections"] = []
	let currentSection: (typeof sections)[0] | null = null
	let currentSubsection: { name: string; links: ParsedLink[] } | null = null

	for (const node of tree.children) {
		// H2: Section
		if (node.type === "heading" && node.depth === 2) {
			if (currentSection) {
				sections.push(currentSection)
			}
			currentSection = { links: [], name: getTextContent(node) }
			currentSubsection = null
			continue
		}

		// H3: Subsection
		if (node.type === "heading" && node.depth === 3 && currentSection) {
			if (!currentSection.subsections) {
				currentSection.subsections = []
			}
			currentSubsection = { links: [], name: getTextContent(node) }
			currentSection.subsections.push(currentSubsection)
			continue
		}

		// List: contains links
		if (node.type === "list" && currentSection) {
			for (const item of node.children as ListItem[]) {
				// Find the paragraph in the list item
				const paragraph = item.children?.find((c) => c.type === "paragraph")
				if (!paragraph || paragraph.type !== "paragraph") continue

				// Find the link in the paragraph
				const linkNode = paragraph.children?.find((c) => c.type === "link") as
					| Link
					| undefined
				if (!linkNode) continue

				// Extract title from link text
				const title = getTextContent(linkNode)

				// Extract description: text after the link (after ": ")
				const textAfterLink = paragraph.children
					?.filter((c): c is Text => c.type === "text")
					.map((c) => c.value)
					.join("")
				const description = textAfterLink?.replace(/^:\s*/, "") || ""

				const link: ParsedLink = {
					description,
					section: currentSection.name,
					subsection: currentSubsection?.name,
					title,
					url: linkNode.url,
				}

				if (currentSubsection) {
					currentSubsection.links.push(link)
				} else {
					currentSection.links?.push(link)
				}
			}
		}
	}

	if (currentSection) {
		sections.push(currentSection)
	}

	return { sections }
}

/**
 * Extract relative path from URL for file storage
 * https://ui.shadcn.com/docs/components/button -> docs/components/button.md
 */
function urlToPath(url: string): string {
	const urlPath = url.replace(BASE_URL, "").replace(/^\//, "")
	return `${urlPath}.md`
}

/**
 * Fetch markdown content for a URL
 */
async function fetchMarkdown(url: string): Promise<string | null> {
	const mdUrl = `${url}.md`
	try {
		const response = await fetch(mdUrl)
		if (!response.ok) {
			console.error(`Failed to fetch ${mdUrl}: ${response.status}`)
			return null
		}
		return await response.text()
	} catch (error) {
		console.error(`Error fetching ${mdUrl}:`, error)
		return null
	}
}

/**
 * Get all links from the index structure
 */
function getAllLinks(index: IndexStructure): ParsedLink[] {
	const links: ParsedLink[] = []
	for (const section of index.sections) {
		if (section.links) {
			links.push(...section.links)
		}
		if (section.subsections) {
			for (const subsection of section.subsections) {
				links.push(...subsection.links)
			}
		}
	}
	return links
}

async function main() {
	console.log("🚀 Starting shadcn/ui Scraper\n")

	ensureDir(OUTPUT_DIR)

	// Step 1: Fetch llms.txt
	console.log("📥 Fetching llms.txt...")
	const llmsTxtUrl = `${BASE_URL}/llms.txt`
	const response = await fetch(llmsTxtUrl)
	if (!response.ok) {
		throw new Error(`Failed to fetch llms.txt: ${response.status}`)
	}
	const llmsTxt = await response.text()
	console.log("✓ Fetched llms.txt\n")

	// Step 2: Parse structure
	console.log("📊 Parsing structure...")
	const index = parseLlmsTxt(llmsTxt)
	const allLinks = getAllLinks(index)
	console.log(
		`✓ Found ${allLinks.length} pages across ${index.sections.length} sections\n`,
	)

	// Save index
	const indexPath = path.join(OUTPUT_DIR, "index.json")
	fs.writeFileSync(indexPath, JSON.stringify(index, null, 2))
	console.log(`✓ Saved index to ${indexPath}\n`)

	// Step 3: Fetch each page
	console.log("📄 Fetching markdown pages...")
	let success = 0
	let failed = 0

	for (let i = 0; i < allLinks.length; i++) {
		const link = allLinks[i]
		const progress = `[${i + 1}/${allLinks.length}]`

		log(`${progress} Fetching ${link.title}...`)

		const markdown = await fetchMarkdown(link.url)
		if (markdown) {
			const filePath = path.join(OUTPUT_DIR, urlToPath(link.url))
			ensureDir(path.dirname(filePath))
			fs.writeFileSync(filePath, markdown)
			success++
			console.log(`${progress} ✓ ${link.title}`)
		} else {
			failed++
			console.log(`${progress} ✗ ${link.title}`)
		}

		// Small delay to be nice to the server
		await new Promise((resolve) => setTimeout(resolve, 100))
	}

	console.log(`\n✅ Scraping complete!`)
	console.log(`   Success: ${success}`)
	console.log(`   Failed: ${failed}`)
	console.log(`   Output: ${path.resolve(OUTPUT_DIR)}`)
}

main().catch(console.error)
