export interface SearchSection {
	heading: string;
	slug: string;
	text: string;
}

export interface SearchItem {
	kind: "post" | "note" | "project";
	title: string;
	summary: string;
	meta: string;
	url: string;
	date?: string;
	tags?: string[];
	sections?: SearchSection[];
	body?: string;
}

export interface SearchHit {
	item: SearchItem;
	url: string;
	score: number;
	matchedHeading?: string;
	snippet: string;
}

interface MarkdownHeading {
	depth: number;
	slug: string;
	text: string;
}

const MAX_SHORT_CODE_BLOCK = 300;
const SNIPPET_LEN = 140;

/**
 * Strips Markdown syntax into clean, searchable plain text.
 * Keeps short code snippets (e.g. CLI commands) while dropping long code dumps.
 */
export const stripSearchMarkdown = (raw: string): string =>
	raw
		.replaceAll(/```[^\n]*\n([\s\S]*?)```/g, (_, code: string) =>
			code.length <= MAX_SHORT_CODE_BLOCK ? ` ${code} ` : " ",
		)
		.replaceAll(/^:::[^\n]*$/gm, " ")
		.replaceAll(/!\[([^\]]*)\]\([^)]*\)/g, " $1 ")
		.replaceAll(/\[([^\]]+)\]\([^)]*\)/g, "$1")
		.replaceAll(/\[\^[^\]]+\]:[^\n]*/g, " ")
		.replaceAll(/\[\^[^\]]+\]/g, "")
		.replaceAll(/<[^>]+>/g, " ")
		.replaceAll(/^\|?(?:[ \t]*:?-{2,}:?[ \t]*\|)+[ \t]*$/gm, " ")
		.replaceAll(/[|`*~#>]/g, " ")
		.replaceAll(/(?<![A-Z0-9])_+|_+(?![A-Z0-9])/gi, "")
		.replaceAll(/\s+/g, " ")
		.trim();

/**
 * Splits a Markdown post into section chunks paired with Astro's rendered heading slugs.
 */
export function extractMarkdownSections(
	markdown: string | undefined,
	headings: MarkdownHeading[],
): SearchSection[] {
	if (!markdown) {
		return [];
	}

	const tocHeadings = headings.filter((h) => h.depth === 2 || h.depth === 3);
	let headingCursor = 0;

	const rawSections: { heading: string; slug: string; lines: string[] }[] = [
		{ heading: "", slug: "", lines: [] },
	];

	let inFence = false;
	for (const line of markdown.replaceAll("\r\n", "\n").split("\n")) {
		const trimmed = line.trimStart();
		if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
			inFence = !inFence;
			rawSections.at(-1)?.lines.push(line);
			continue;
		}

		if (!inFence) {
			const match = /^(#{2,3})[ \t]+(\S.*)$/.exec(trimmed);
			if (match) {
				const depth = match[1].length;
				const plainHeading = stripSearchMarkdown(
					match[2].replace(/[ \t]+#+$/, ""),
				);
				let matched: MarkdownHeading | undefined;
				for (let i = headingCursor; i < tocHeadings.length; i++) {
					const candidate = tocHeadings[i];
					if (
						candidate.depth === depth &&
						candidate.text.trim().toLowerCase() === plainHeading.toLowerCase()
					) {
						matched = candidate;
						headingCursor = i + 1;
						break;
					}
				}
				if (!matched && headingCursor < tocHeadings.length) {
					const fallback = tocHeadings[headingCursor];
					if (fallback.depth === depth) {
						matched = fallback;
						headingCursor++;
					}
				}
				rawSections.push({
					heading: matched?.text.trim() ?? plainHeading,
					slug: matched?.slug ?? "",
					lines: [],
				});
				continue;
			}
		}

		rawSections.at(-1)?.lines.push(line);
	}

	return rawSections
		.map((sec) => ({
			heading: sec.heading,
			slug: sec.slug,
			text: stripSearchMarkdown(sec.lines.join("\n")),
		}))
		.filter((sec) => sec.heading.length > 0 || sec.text.length > 0);
}

function countOccurrences(haystack: string, needle: string, cap = 4): number {
	if (!needle) {
		return 0;
	}
	let count = 0;
	let from = 0;
	while (count < cap) {
		const idx = haystack.indexOf(needle, from);
		if (idx === -1) {
			break;
		}
		count++;
		from = idx + needle.length;
	}

	return count;
}

const isWordBoundary = (text: string, index: number): boolean =>
	index <= 0 || /[\s/.,:;()[\]{}\-_#]/.test(text[index - 1] ?? "");

/**
 * Extracts a concise context snippet centered around the best query match.
 */
export function buildSearchSnippet(
	text: string,
	terms: string[],
	maxLen = SNIPPET_LEN,
): string {
	const clean = text.replaceAll(/\s+/g, " ").trim();
	if (!clean) {
		return "";
	}
	if (clean.length <= maxLen || terms.length === 0) {
		return clean.length <= maxLen
			? clean
			: `${clean.slice(0, maxLen).trimEnd()}…`;
	}

	const lower = clean.toLowerCase();
	const normalizedTerms = terms.map((t) =>
		t.startsWith("#") && t.length > 1 ? t.slice(1) : t,
	);

	// Prefer the earliest match; if multiple terms appear, pick a window with the most distinct terms.
	let bestPos = -1;
	let bestCoverage = 0;
	for (const term of normalizedTerms) {
		const idx = lower.indexOf(term);
		if (idx === -1) {
			continue;
		}
		const winStart = Math.max(0, idx - Math.floor(maxLen / 3));
		const winEnd = Math.min(lower.length, winStart + maxLen);
		const slice = lower.slice(winStart, winEnd);
		const coverage = normalizedTerms.filter((t) => slice.includes(t)).length;
		if (
			coverage > bestCoverage ||
			(coverage === bestCoverage && (bestPos === -1 || idx < bestPos))
		) {
			bestCoverage = coverage;
			bestPos = idx;
		}
	}

	if (bestPos === -1) {
		return `${clean.slice(0, maxLen).trimEnd()}…`;
	}

	let start = Math.max(0, bestPos - Math.floor(maxLen * 0.32));
	let end = Math.min(clean.length, start + maxLen);
	if (end - start < maxLen) {
		start = Math.max(0, end - maxLen);
	}

	// Snap window edges to nearby whitespace when truncating Latin words.
	if (start > 0) {
		const nextSpace = clean.indexOf(" ", start);
		if (nextSpace !== -1 && nextSpace < bestPos && nextSpace - start <= 16) {
			start = nextSpace + 1;
		}
	}
	if (end < clean.length) {
		const prevSpace = clean.lastIndexOf(" ", end);
		if (prevSpace > bestPos + 12 && end - prevSpace <= 16) {
			end = prevSpace;
		}
	}

	const prefix = start > 0 ? "…" : "";
	const suffix = end < clean.length ? "…" : "";

	return `${prefix}${clean.slice(start, end).trim()}${suffix}`;
}

export const parseSearchTerms = (query: string): string[] => [
	...new Set(
		query
			.trim()
			.toLowerCase()
			.split(/\s+/)
			.filter((t) => t.length > 0),
	),
];

export function searchItems(
	items: SearchItem[],
	rawQuery: string,
	limit = 12,
): SearchHit[] {
	const trimmed = rawQuery.trim().toLowerCase();
	const terms = parseSearchTerms(rawQuery);
	if (terms.length === 0) {
		return [];
	}

	const hits: SearchHit[] = [];

	for (const item of items) {
		const titleLower = item.title.toLowerCase();
		const metaLower = item.meta.toLowerCase();
		const summaryLower = item.summary.toLowerCase();
		const tagsLower = (item.tags ?? []).map((t) => t.toLowerCase());
		const bodyLower = (item.body ?? "").toLowerCase();
		const sectionsLower = (item.sections ?? []).map((s) => ({
			section: s,
			headingLower: s.heading.toLowerCase(),
			textLower: s.text.toLowerCase(),
		}));

		let score = 0;
		let matchedAll = true;
		let allInTitle = true;
		let allInSummary = true;

		for (const term of terms) {
			const isTagQuery = term.startsWith("#") && term.length > 1;
			const bare = isTagQuery ? term.slice(1) : term;

			let termMatched = false;

			const titleIdx = titleLower.indexOf(bare);
			if (!isTagQuery && titleIdx !== -1) {
				termMatched = true;
				score += 30 + (isWordBoundary(titleLower, titleIdx) ? 8 : 0);
			} else {
				allInTitle = false;
			}

			if (tagsLower.includes(bare)) {
				termMatched = true;
				score += isTagQuery ? 36 : 24;
			} else if (tagsLower.some((t) => t.includes(bare))) {
				termMatched = true;
				score += 14;
			}

			if (
				metaLower.includes(term) ||
				(!isTagQuery && metaLower.includes(bare))
			) {
				termMatched = true;
				score += 14;
			}

			if (!isTagQuery && summaryLower.includes(bare)) {
				termMatched = true;
				score += 10;
			} else {
				allInSummary = false;
			}

			if (!isTagQuery && bodyLower.includes(bare)) {
				termMatched = true;
				score += 5 + Math.min(4, countOccurrences(bodyLower, bare) - 1);
			}

			let matchedInSection = false;
			for (const sec of sectionsLower) {
				if (!isTagQuery && sec.headingLower.includes(bare)) {
					matchedInSection = true;
					score += 20;
				}
				if (!isTagQuery && sec.textLower.includes(bare)) {
					matchedInSection = true;
					score += 5 + Math.min(3, countOccurrences(sec.textLower, bare) - 1);
				}
			}
			if (matchedInSection) {
				termMatched = true;
			}

			if (!termMatched) {
				matchedAll = false;
				break;
			}
		}

		if (!matchedAll) {
			continue;
		}

		// Phrase & exact-title boosts
		if (titleLower === trimmed) {
			score += 130;
		} else if (titleLower.startsWith(trimmed)) {
			score += 65;
		} else if (titleLower.includes(trimmed)) {
			score += 45;
		}

		// Choose best matching section for deep anchor jump + snippet
		let bestSection: SearchSection | undefined;
		let bestSectionScore = 0;
		const bareTerms = terms.map((t) =>
			t.startsWith("#") && t.length > 1 ? t.slice(1) : t,
		);

		for (const sec of sectionsLower) {
			let secScore = 0;
			for (const bare of bareTerms) {
				if (sec.headingLower.includes(bare)) {
					secScore += 6;
				}
				if (sec.textLower.includes(bare)) {
					secScore +=
						2 + Math.min(2, countOccurrences(sec.textLower, bare) - 1);
				}
			}
			if (terms.length > 1) {
				if (sec.headingLower.includes(trimmed)) {
					secScore += 10;
				}
				if (sec.textLower.includes(trimmed)) {
					secScore += 6;
				}
			}
			if (secScore > bestSectionScore) {
				bestSectionScore = secScore;
				bestSection = sec.section;
			}
		}

		if (terms.length > 1 && bestSectionScore >= 6) {
			score += 12;
		} else if (terms.length > 1 && bodyLower.includes(trimmed)) {
			score += 12;
		}

		// Only jump to a section anchor when the match adds specificity beyond the post title.
		const useSectionAnchor = Boolean(
			bestSection?.slug && !allInTitle && bestSectionScore > 0,
		);
		const url = useSectionAnchor
			? `${item.url}#${bestSection!.slug}`
			: item.url;
		const matchedHeading =
			useSectionAnchor && bestSection?.heading
				? bestSection.heading
				: undefined;

		let snippet = item.summary;
		if (!allInSummary) {
			if (bestSection?.text && bestSectionScore > 0) {
				snippet = buildSearchSnippet(bestSection.text, terms);
			} else if (item.body) {
				snippet = buildSearchSnippet(item.body, terms);
			}
		}

		hits.push({
			item,
			url,
			score,
			matchedHeading,
			snippet,
		});
	}

	return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}
