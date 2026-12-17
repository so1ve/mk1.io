import { escapeHtml, parseHttpUrl } from "./format";

const applyEmphasis = (text: string): string =>
	text
		.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
		.replace(/~~([^~\n]+)~~/g, "<del>$1</del>")
		.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");

function renderInline(raw: string): string {
	// Strip literal NUL bytes so user text cannot forge internal placeholder tokens.
	const clean = raw.replaceAll("\u0000", "");

	// Extract inline code spans first so Markdown tokens inside backticks stay literal.
	const codeSpans: string[] = [];
	const withCodePlaceholders = clean.replace(
		/`([^`\n]+)`/g,
		(_, code: string) => {
			const idx = codeSpans.push(`<code>${escapeHtml(code)}</code>`) - 1;

			return `\u0000CODE${idx}\u0000`;
		},
	);

	let escaped = escapeHtml(withCodePlaceholders);

	// Placeholder generated <a> tags so bare-URL linking cannot nest inside Markdown
	// links and emphasis regexes cannot corrupt href attributes.
	const links: string[] = [];
	function stashLink(href: string, labelHtml: string): string {
		const idx =
			links.push(
				`<a href="${escapeHtml(href)}" target="_blank" rel="noopener nofollow">${labelHtml}</a>`,
			) - 1;

		return `\u0000LINK${idx}\u0000`;
	}

	// Markdown links: [label](url)
	escaped = escaped.replace(
		/\[([^\]\n]+)\]\(([^)\s]+)\)/g,
		(_, label: string, rawUrl: string) => {
			const unescapedUrl = rawUrl.replaceAll("&amp;", "&");
			const safe = parseHttpUrl(unescapedUrl);
			if (!safe) {
				return label;
			}

			return stashLink(safe, applyEmphasis(label));
		},
	);

	// Bare http(s) URLs not already inside href="..."
	escaped = escaped.replace(
		/(^|[\s(])(https?:\/\/[^\s<>()]+[^\s<>().,!?;:'"\]])/g,
		(_, lead: string, rawUrl: string) => {
			const unescapedUrl = rawUrl.replaceAll("&amp;", "&");
			const safe = parseHttpUrl(unescapedUrl);
			if (!safe) {
				return `${lead}${rawUrl}`;
			}

			return `${lead}${stashLink(safe, rawUrl)}`;
		},
	);

	escaped = applyEmphasis(escaped);

	escaped = escaped.replace(
		/\0LINK(\d+)\0/g,
		(_, idx: string) => links[Number(idx)] ?? "",
	);

	return escaped.replace(
		/\0CODE(\d+)\0/g,
		(_, idx: string) => codeSpans[Number(idx)] ?? "",
	);
}

/**
 * Renders user-authored comment / annotation Markdown to safe HTML.
 * All untrusted input is HTML-escaped before any allowlisted tag is emitted.
 */
export function renderCommentMarkdown(source: string): string {
	const lines = source.replaceAll("\r\n", "\n").trim().split("\n");
	const blocks: string[] = [];
	let i = 0;

	while (i < lines.length) {
		const line = lines[i] ?? "";

		if (line.trim() === "") {
			i++;
			continue;
		}

		// Fenced code block
		if (line.trimStart().startsWith("```")) {
			const codeLines: string[] = [];
			i++;
			while (i < lines.length && !lines[i].trimStart().startsWith("```")) {
				codeLines.push(lines[i]);
				i++;
			}
			if (i < lines.length) {
				i++;
			}
			blocks.push(
				`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`,
			);
			continue;
		}

		// Blockquote
		if (/^\s*>\s?/.test(line)) {
			const quoteLines: string[] = [];
			while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
				quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
				i++;
			}
			blocks.push(
				`<blockquote><p>${quoteLines.map((l) => renderInline(l)).join("<br />")}</p></blockquote>`,
			);
			continue;
		}

		// Unordered list
		if (/^\s*[-*]\s+/.test(line)) {
			const items: string[] = [];
			while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
				items.push(
					`<li>${renderInline(lines[i].replace(/^\s*[-*]\s+/, ""))}</li>`,
				);
				i++;
			}
			blocks.push(`<ul>${items.join("")}</ul>`);
			continue;
		}

		// Paragraph
		const paraLines: string[] = [];
		while (
			i < lines.length &&
			lines[i].trim() !== "" &&
			!lines[i].trimStart().startsWith("```") &&
			!/^\s*>\s?/.test(lines[i]) &&
			!/^\s*[-*]\s+/.test(lines[i])
		) {
			paraLines.push(lines[i]);
			i++;
		}
		blocks.push(
			`<p>${paraLines.map((l) => renderInline(l)).join("<br />")}</p>`,
		);
	}

	return blocks.join("");
}
