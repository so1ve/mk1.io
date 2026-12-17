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
	matchedTerms?: string[];
	snippet: string;
}

interface MarkdownHeading {
	depth: number;
	slug: string;
	text: string;
}

const MAX_SHORT_CODE_BLOCK = 300;
const SNIPPET_LEN = 140;
const HAS_CJK_RE = /[\u3400-\u9FFF]/;
const CJK_CHAR_RE = /[\u3400-\u9FFF]/g;
const LATIN_WORD_RE = /[a-z0-9]+/g;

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

const compactLatin = (text: string): string =>
	text.replaceAll(/[^a-z0-9\u3400-\u9FFF]+/g, "");

const extractLatinWords = (lowerText: string): string[] => [
	...new Set(lowerText.match(LATIN_WORD_RE) ?? []),
];

/**
 * Optimal String Alignment (Damerau-Levenshtein) distance with an early cutoff.
 * Handles insertions, deletions, substitutions, and adjacent transpositions.
 */
function boundedEditDistance(a: string, b: string, maxDist: number): number {
	const lenA = a.length;
	const lenB = b.length;
	if (Math.abs(lenA - lenB) > maxDist) {
		return Number.POSITIVE_INFINITY;
	}
	if (a === b) {
		return 0;
	}

	const rows: number[][] = Array.from({ length: lenA + 1 }, () =>
		Array.from<number>({ length: lenB + 1 }).fill(maxDist + 1),
	);
	for (let i = 0; i <= lenA; i++) {
		rows[i][0] = i;
	}
	for (let j = 0; j <= lenB; j++) {
		rows[0][j] = j;
	}

	for (let i = 1; i <= lenA; i++) {
		let rowMin = maxDist + 1;
		const from = Math.max(1, i - maxDist - 1);
		const to = Math.min(lenB, i + maxDist + 1);
		for (let j = from; j <= to; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			let val = Math.min(
				rows[i - 1][j] + 1,
				rows[i][j - 1] + 1,
				rows[i - 1][j - 1] + cost,
			);
			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
				val = Math.min(val, rows[i - 2][j - 2] + 1);
			}
			rows[i][j] = val;
			if (val < rowMin) {
				rowMin = val;
			}
		}
		if (rowMin > maxDist) {
			return Number.POSITIVE_INFINITY;
		}
	}

	return rows[lenA][lenB] <= maxDist
		? rows[lenA][lenB]
		: Number.POSITIVE_INFINITY;
}

function maxEditDistanceFor(termLen: number): number {
	if (termLen <= 3) {
		return 0;
	}
	if (termLen <= 7) {
		return 1;
	}

	return 2;
}

/**
 * Checks whether `needle` appears as an ordered subsequence within a compact span.
 * Returns a quality ratio in (0, 1] or 0 if no tight match exists.
 */
function tightSubsequenceScore(
	haystack: string,
	needle: string,
	maxGapFactor: number,
): number {
	if (needle.length < 3 || haystack.length < needle.length) {
		return 0;
	}
	const firstChar = needle[0];
	const maxSpan = Math.ceil(needle.length * maxGapFactor) + 3;
	let bestSpan = Number.POSITIVE_INFINITY;

	let startSearch = 0;
	while (startSearch <= haystack.length - needle.length) {
		const start = haystack.indexOf(firstChar, startSearch);
		if (start === -1) {
			break;
		}
		let pos = start + 1;
		let matched = true;
		for (let i = 1; i < needle.length; i++) {
			const next = haystack.indexOf(needle[i], pos);
			if (next === -1 || next - start >= maxSpan) {
				matched = false;
				break;
			}
			pos = next + 1;
		}
		if (matched) {
			const span = pos - start;
			if (span < bestSpan) {
				bestSpan = span;
			}
		}
		startSearch = start + 1;
	}

	if (!Number.isFinite(bestSpan)) {
		return 0;
	}

	return Math.max(0.35, needle.length / bestSpan);
}

interface FuzzyFieldMatch {
	quality: number;
	exact: boolean;
	highlights: string[];
}

/**
 * Matches a single query term against a lowercased field with exact, separator-folded,
 * typo-tolerant Latin word, CJK ordered-subsequence, and CJK bigram fallback matching.
 */
function matchTermInField(
	lowerText: string,
	words: string[],
	term: string,
	allowSubsequence: boolean,
): FuzzyFieldMatch | null {
	if (!lowerText || !term) {
		return null;
	}

	// 1. Exact substring match
	const exactIdx = lowerText.indexOf(term);
	if (exactIdx !== -1) {
		return {
			quality: isWordBoundary(lowerText, exactIdx) ? 1 : 0.92,
			exact: true,
			highlights: [term],
		};
	}

	// 2. CJK fuzzy match (tight ordered subsequence + bigram overlap for reordered phrases)
	if (HAS_CJK_RE.test(term)) {
		if (term.length < 3) {
			return null;
		}

		const cjkChars = [...new Set(term.match(CJK_CHAR_RE) ?? [])];
		if (cjkChars.length === 0) {
			return null;
		}
		const presentChars = cjkChars.filter((ch) => lowerText.includes(ch));
		const charCoverage = presentChars.length / cjkChars.length;
		if (charCoverage < 0.75) {
			return null;
		}

		const bigrams: string[] = [];
		for (let i = 0; i < term.length - 1; i++) {
			bigrams.push(term.slice(i, i + 2));
		}
		const matchedBigrams = bigrams.filter((bg) => lowerText.includes(bg));
		const bigramCoverage =
			bigrams.length > 0 ? matchedBigrams.length / bigrams.length : 0;

		const subseq = allowSubsequence
			? tightSubsequenceScore(lowerText, term, 3.5)
			: 0;

		// Require either a tight ordered subsequence OR strong bigram coverage
		if (subseq > 0 && (matchedBigrams.length > 0 || charCoverage === 1)) {
			return {
				quality: 0.62 + subseq * 0.2,
				exact: false,
				highlights: matchedBigrams.length > 0 ? matchedBigrams : presentChars,
			};
		}

		const minBigrams = bigrams.length <= 2 ? 1 : Math.ceil(bigrams.length / 2);
		if (matchedBigrams.length >= minBigrams) {
			return {
				quality: 0.52 + bigramCoverage * 0.22,
				exact: false,
				highlights: matchedBigrams,
			};
		}

		return null;
	}

	// 3. Separator-folded match (e.g. "nixrepin" -> "nix-repin", "proverlay" -> "pr overlay")
	const foldedTerm = compactLatin(term);
	if (foldedTerm.length >= 4) {
		const foldedText = compactLatin(lowerText);
		if (foldedText.includes(foldedTerm)) {
			const matchedWords = words.filter(
				(w) => w.length >= 2 && foldedTerm.includes(w),
			);

			return {
				quality: 0.85,
				exact: false,
				highlights: matchedWords.length > 0 ? matchedWords : [term],
			};
		}
	}

	// 4. Typo-tolerant word / prefix matching (Damerau-Levenshtein)
	const maxDist = maxEditDistanceFor(foldedTerm.length);
	if (maxDist > 0) {
		let bestDist = maxDist + 1;
		let bestWord = "";

		for (const word of words) {
			if (word.length < 3) {
				continue;
			}
			// Full-word edit distance
			if (Math.abs(word.length - foldedTerm.length) <= maxDist) {
				const dist = boundedEditDistance(foldedTerm, word, bestDist - 1);
				if (dist < bestDist) {
					bestDist = dist;
					bestWord = word;
					if (dist === 1 && foldedTerm.length <= 6) {
						break;
					}
				}
			}
			// Prefix edit distance for longer words (e.g. "typscr" -> "typescript")
			if (word.length > foldedTerm.length + 1 && foldedTerm.length >= 4) {
				const prefix = word.slice(0, foldedTerm.length);
				const dist = boundedEditDistance(
					foldedTerm,
					prefix,
					Math.min(1, bestDist - 1),
				);
				if (dist < bestDist) {
					bestDist = dist;
					bestWord = word;
				}
			}
		}

		if (bestDist <= maxDist && bestWord) {
			const quality = bestDist === 1 ? 0.68 : 0.54;

			return {
				quality,
				exact: false,
				highlights: [bestWord],
			};
		}
	}

	// 5. Tight subsequence match on short fields (titles, headings, repo names)
	if (allowSubsequence && foldedTerm.length >= 4) {
		const foldedText = compactLatin(lowerText);
		const subseq = tightSubsequenceScore(foldedText, foldedTerm, 2.2);
		if (subseq >= 0.45) {
			return {
				quality: 0.48 + subseq * 0.16,
				exact: false,
				highlights: [],
			};
		}
	}

	return null;
}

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

/**
 * Splits a search query into normalized tokens, automatically separating
 * mixed Latin/CJK runs (e.g. "nix缓存" -> ["nix", "缓存"]) while keeping #tags intact.
 */
export function parseSearchTerms(query: string): string[] {
	const rawTokens = query
		.trim()
		.toLowerCase()
		.split(/\s+/)
		.filter((t) => t.length > 0);

	const expanded: string[] = [];
	for (const token of rawTokens) {
		if (token.startsWith("#") && token.length > 1) {
			expanded.push(token);
			continue;
		}
		const segments = token
			.replaceAll(/([a-z0-9])([\u3400-\u9FFF])/g, "$1 $2")
			.replaceAll(/([\u3400-\u9FFF])([a-z0-9])/g, "$1 $2")
			.split(" ")
			.filter((s) => s.length > 0);
		expanded.push(...segments);
	}

	return [...new Set(expanded)];
}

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
		const titleWords = extractLatinWords(titleLower);
		const metaLower = item.meta.toLowerCase();
		const metaWords = extractLatinWords(metaLower);
		const summaryLower = item.summary.toLowerCase();
		const summaryWords = extractLatinWords(summaryLower);
		const tagsLower = (item.tags ?? []).map((t) => t.toLowerCase());
		const bodyLower = (item.body ?? "").toLowerCase();
		let bodyWords: string[] | null = null;
		const getBodyWords = () => (bodyWords ??= extractLatinWords(bodyLower));

		const sectionsLower = (item.sections ?? []).map((s) => ({
			section: s,
			headingLower: s.heading.toLowerCase(),
			headingWords: extractLatinWords(s.heading.toLowerCase()),
			textLower: s.text.toLowerCase(),
			textWords: null as string[] | null,
		}));

		let score = 0;
		let matchedAll = true;
		let allInTitle = true;
		let allInSummary = true;
		const highlightSet = new Set<string>();

		for (const term of terms) {
			const isTagQuery = term.startsWith("#") && term.length > 1;
			const bare = isTagQuery ? term.slice(1) : term;
			const bareDist = maxEditDistanceFor(bare.length);

			let termMatched = false;

			// Title
			if (isTagQuery) {
				allInTitle = false;
			} else {
				const titleMatch = matchTermInField(titleLower, titleWords, bare, true);
				if (titleMatch) {
					termMatched = true;
					score += titleMatch.exact
						? 30 + (titleMatch.quality === 1 ? 8 : 0)
						: Math.round(28 * titleMatch.quality);
					for (const h of titleMatch.highlights) {
						highlightSet.add(h);
					}
				} else {
					allInTitle = false;
				}
			}

			// Tags (exact, substring, or 1-2 edit typo)
			if (tagsLower.includes(bare)) {
				termMatched = true;
				score += isTagQuery ? 36 : 24;
				highlightSet.add(bare);
			} else {
				const subTag = tagsLower.find((t) => t.includes(bare));
				if (subTag) {
					termMatched = true;
					score += 14;
					highlightSet.add(bare);
				} else if (bareDist > 0) {
					const fuzzyTag = tagsLower.find(
						(t) => boundedEditDistance(bare, t, bareDist) <= bareDist,
					);
					if (fuzzyTag) {
						termMatched = true;
						score += isTagQuery ? 24 : 15;
						highlightSet.add(fuzzyTag);
					}
				}
			}

			// Meta
			const metaMatch = matchTermInField(
				metaLower,
				metaWords,
				isTagQuery ? term : bare,
				false,
			);
			if (metaMatch) {
				termMatched = true;
				score += metaMatch.exact ? 14 : Math.round(10 * metaMatch.quality);
				for (const h of metaMatch.highlights) {
					highlightSet.add(h);
				}
			}

			// Summary
			if (isTagQuery) {
				allInSummary = false;
			} else {
				const sumMatch = matchTermInField(
					summaryLower,
					summaryWords,
					bare,
					true,
				);
				if (sumMatch) {
					termMatched = true;
					score += sumMatch.exact ? 10 : Math.round(7 * sumMatch.quality);
					for (const h of sumMatch.highlights) {
						highlightSet.add(h);
					}
				} else {
					allInSummary = false;
				}
			}

			// Note body
			if (!isTagQuery && bodyLower) {
				const bodyMatch = matchTermInField(
					bodyLower,
					getBodyWords(),
					bare,
					false,
				);
				if (bodyMatch) {
					termMatched = true;
					score += bodyMatch.exact
						? 5 + Math.min(4, countOccurrences(bodyLower, bare) - 1)
						: Math.round(5 * bodyMatch.quality);
					for (const h of bodyMatch.highlights) {
						highlightSet.add(h);
					}
				}
			}

			// Post sections (capped to best heading + best section text per term)
			let matchedInSection = false;
			let bestHeadingPoints = 0;
			let bestTextPoints = 0;
			if (!isTagQuery) {
				for (const sec of sectionsLower) {
					const headMatch = matchTermInField(
						sec.headingLower,
						sec.headingWords,
						bare,
						true,
					);
					if (headMatch) {
						matchedInSection = true;
						const pts = headMatch.exact
							? 20
							: Math.round(14 * headMatch.quality);
						if (pts > bestHeadingPoints) {
							bestHeadingPoints = pts;
						}
						for (const h of headMatch.highlights) {
							highlightSet.add(h);
						}
					}

					if (sec.textLower.includes(bare)) {
						matchedInSection = true;
						const pts =
							5 + Math.min(3, countOccurrences(sec.textLower, bare) - 1);
						if (pts > bestTextPoints) {
							bestTextPoints = pts;
						}
						highlightSet.add(bare);
					} else if (!termMatched && !matchedInSection) {
						// Only pay for fuzzy body scan if term hasn't matched exact yet
						sec.textWords ??= extractLatinWords(sec.textLower);
						const textMatch = matchTermInField(
							sec.textLower,
							sec.textWords,
							bare,
							false,
						);
						if (textMatch) {
							matchedInSection = true;
							const pts = Math.round(5 * textMatch.quality);
							if (pts > bestTextPoints) {
								bestTextPoints = pts;
							}
							for (const h of textMatch.highlights) {
								highlightSet.add(h);
							}
						}
					}
				}
			}
			if (matchedInSection) {
				termMatched = true;
				score += bestHeadingPoints + bestTextPoints;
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
		} else if (terms.length > 1 && allInTitle) {
			score += 40;
		}

		const matchedTerms = [...highlightSet];
		const snippetTerms =
			matchedTerms.length > 0
				? matchedTerms
				: terms.map((t) =>
						t.startsWith("#") && t.length > 1 ? t.slice(1) : t,
					);

		// Choose best matching section for deep anchor jump + snippet
		let bestSection: SearchSection | undefined;
		let bestSectionScore = 0;

		for (const sec of sectionsLower) {
			let secScore = 0;
			for (const tok of snippetTerms) {
				if (sec.headingLower.includes(tok)) {
					secScore += 6;
				}
				if (sec.textLower.includes(tok)) {
					secScore += 2 + Math.min(2, countOccurrences(sec.textLower, tok) - 1);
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
				snippet = buildSearchSnippet(bestSection.text, snippetTerms);
			} else if (item.body) {
				snippet = buildSearchSnippet(item.body, snippetTerms);
			}
		}

		hits.push({
			item,
			url,
			score,
			matchedHeading,
			matchedTerms,
			snippet,
		});
	}

	return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}
