function commonSuffixLen(a: string, b: string): number {
	let n = 0;
	while (
		n < a.length &&
		n < b.length &&
		a[a.length - 1 - n] === b[b.length - 1 - n]
	) {
		n++;
	}

	return n;
}

function commonPrefixLen(a: string, b: string): number {
	let n = 0;
	while (n < a.length && n < b.length && a[n] === b[n]) {
		n++;
	}

	return n;
}

/**
 * Locates `exact` inside `haystack`, disambiguating repeated occurrences with
 * surrounding `prefix` and `suffix` context. Returns start index or -1 if missing.
 */
export function findAnchorOffset(
	haystack: string,
	exact: string,
	prefix = "",
	suffix = "",
): number {
	if (!exact || !haystack) {
		return -1;
	}

	const MAX_MATCHES = 200;
	const matches: number[] = [];
	let from = 0;
	while (
		from <= haystack.length - exact.length &&
		matches.length < MAX_MATCHES
	) {
		const idx = haystack.indexOf(exact, from);
		if (idx === -1) {
			break;
		}
		matches.push(idx);
		from = idx + 1;
	}

	if (matches.length === 0) {
		return -1;
	}
	if (matches.length === 1) {
		return matches[0];
	}

	let bestIdx = matches[0];
	let bestScore = -1;

	for (const idx of matches) {
		const before = haystack.slice(Math.max(0, idx - prefix.length), idx);
		const after = haystack.slice(
			idx + exact.length,
			idx + exact.length + suffix.length,
		);
		const score =
			commonSuffixLen(before, prefix) + commonPrefixLen(after, suffix);
		if (score > bestScore) {
			bestScore = score;
			bestIdx = idx;
		}
	}

	return bestIdx;
}
