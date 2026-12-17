import { escapeHtml } from "./format";
import { COPY_SVG } from "./icons";
import type { NoteQuote, NoteRef } from "./notes-db";

export interface TelegramEntity {
	type: string;
	offset: number;
	length: number;
	url?: string;
	language?: string;
}

export interface TelegramPhotoSize {
	file_id: string;
	file_unique_id: string;
	width: number;
	height: number;
	file_size?: number;
}

export interface TelegramDocument {
	file_id: string;
	file_unique_id: string;
	file_name?: string;
	mime_type?: string;
	file_size?: number;
}

export interface TelegramMessage {
	message_id: number;
	date: number;
	edit_date?: number;
	chat: { id: number; type?: string; title?: string };
	media_group_id?: string;
	text?: string;
	entities?: TelegramEntity[];
	caption?: string;
	caption_entities?: TelegramEntity[];
	photo?: TelegramPhotoSize[];
	document?: TelegramDocument;
}

export interface TelegramUpdate {
	update_id: number;
	channel_post?: TelegramMessage;
	edited_channel_post?: TelegramMessage;
}

export type ParsedNoteAction =
	| { action: "ignore" }
	| { action: "delete" }
	| {
			action: "upsert";
			bodyText: string;
			bodyHtml: string;
			tags: string[];
			quote: NoteQuote | null;
			ref: NoteRef | null;
	  };

const NOTE_MARKER = "note";
const OWN_POST_HOSTS = new Set(["mk1.io", "blog.mk1.io"]);

/**
 * Constant-time secret check using fixed-length SHA-256 digests so
 * neither timing nor secret length leaks. Works in both workerd and Node.
 */
export async function verifySecret(
	provided: string | null | undefined,
	expected: string | null | undefined,
): Promise<boolean> {
	if (!provided || !expected) {
		return false;
	}
	const enc = new TextEncoder();
	const [aBuf, bBuf] = await Promise.all([
		crypto.subtle.digest("SHA-256", enc.encode(provided)),
		crypto.subtle.digest("SHA-256", enc.encode(expected)),
	]);
	const a = new Uint8Array(aBuf);
	const b = new Uint8Array(bBuf);
	let diff = 0;
	for (const [i, element] of a.entries()) {
		diff |= element ^ b[i];
	}

	return diff === 0;
}

const normalizeTag = (rawWithoutHash: string): string =>
	rawWithoutHash.trim().replace(/[A-Z]+/g, (m) => m.toLowerCase());

function sanitizeHttpUrl(raw: string): string | null {
	const trimmed = raw.trim();
	const candidate = /^https?:\/\//i.test(trimmed)
		? trimmed
		: `https://${trimmed}`;
	try {
		const url = new URL(candidate);
		if (url.protocol !== "http:" && url.protocol !== "https:") {
			return null;
		}

		return url.href;
	} catch {
		return null;
	}
}

function formatHost(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./, "");
	} catch {
		return url;
	}
}

function parseOwnPostRef(rawUrl: string): NoteRef | null {
	const safe = sanitizeHttpUrl(rawUrl);
	if (!safe) {
		return null;
	}
	const u = new URL(safe);
	if (!OWN_POST_HOSTS.has(u.hostname.replace(/^www\./, ""))) {
		return null;
	}
	const match = /^\/posts\/([^/?#]+)/.exec(u.pathname);
	if (!match?.[1]) {
		return null;
	}
	const slug = decodeURIComponent(match[1]).replace(/\.html$/, "");

	return {
		url: `/posts/${slug}`,
		label: slug.replaceAll("-", " "),
	};
}

function renderCodeCard(rawCode: string, language?: string): string {
	const trimmed = rawCode.replace(/^\n+|\n+$/g, "");
	const lines = trimmed.split("\n");
	const nonEmpty = lines.filter((l) => l.trim().length > 0);
	const isDiff =
		language?.toLowerCase() === "diff" ||
		(nonEmpty.length > 0 &&
			nonEmpty.every(
				(l) =>
					l.startsWith("+ ") ||
					l.startsWith("- ") ||
					l.startsWith("@@") ||
					l.startsWith(" "),
			) &&
			nonEmpty.some((l) => l.startsWith("+ ") || l.startsWith("- ")));

	const linesHtml = lines
		.map((line) => {
			let cls = "";
			if (isDiff && line.startsWith("+")) {
				cls = " is-add";
			} else if (isDiff && line.startsWith("-")) {
				cls = " is-del";
			}

			return `<span class="note-code-line${cls}">${escapeHtml(line)}</span>`;
		})
		.join("");

	return `<div class="note-code"><button class="copy-code" data-copy-raw="${escapeHtml(trimmed)}" type="button" aria-label="Copy snippet" title="Copy">${COPY_SVG}</button><div class="note-code-scroll">${linesHtml}</div></div>`;
}

interface TextSpan {
	start: number;
	end: number;
}

const isInsideSpan = (pos: number, spans: TextSpan[]): boolean =>
	spans.some((s) => pos >= s.start && pos < s.end);

function renderInlineSegment(
	raw: string,
	start: number,
	end: number,
	entities: TelegramEntity[],
	omitted: TextSpan[],
): { html: string; text: string } {
	if (start >= end) {
		return { html: "", text: "" };
	}

	// Collect all boundary points inside [start, end] from inline entities and omitted spans.
	const points = new Set<number>([start, end]);
	const relevant = entities.filter(
		(e) =>
			e.offset < end &&
			e.offset + e.length > start &&
			e.type !== "pre" &&
			e.type !== "blockquote" &&
			e.type !== "expandable_blockquote" &&
			e.type !== "hashtag",
	);

	for (const e of relevant) {
		points.add(Math.max(start, e.offset));
		points.add(Math.min(end, e.offset + e.length));
	}
	for (const s of omitted) {
		if (s.start < end && s.end > start) {
			points.add(Math.max(start, s.start));
			points.add(Math.min(end, s.end));
		}
	}

	const sorted = [...points].sort((a, b) => a - b);
	let html = "";
	let text = "";

	for (let i = 0; i < sorted.length - 1; i++) {
		const a = sorted[i];
		const b = sorted[i + 1];
		if (a >= b || isInsideSpan(a, omitted)) {
			continue;
		}
		const slice = raw.slice(a, b);
		text += slice;

		const covering = relevant
			.filter((e) => e.offset <= a && e.offset + e.length >= b)
			.sort((x, y) => y.length - x.length);

		let chunk = escapeHtml(slice).replaceAll("\n", "<br />");
		for (const e of covering) {
			switch (e.type) {
				case "code": {
					chunk = `<code>${escapeHtml(slice)}</code>`;
					break;
				}
				case "bold": {
					chunk = `<strong>${chunk}</strong>`;
					break;
				}
				case "italic": {
					chunk = `<em>${chunk}</em>`;
					break;
				}
				case "strikethrough": {
					chunk = `<del>${chunk}</del>`;
					break;
				}
				case "underline": {
					chunk = `<u>${chunk}</u>`;
					break;
				}
				case "text_link": {
					const safe = e.url ? sanitizeHttpUrl(e.url) : null;
					if (safe) {
						chunk = `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener">${chunk}</a>`;
					}
					break;
				}
				case "url": {
					const fullUrlText = raw.slice(e.offset, e.offset + e.length);
					const safe = sanitizeHttpUrl(fullUrlText);
					if (safe) {
						chunk = `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener">${chunk}</a>`;
					}
					break;
				}
				default: {
					break;
				}
			}
		}
		html += chunk;
	}

	return { html, text };
}

function renderParagraphs(
	raw: string,
	start: number,
	end: number,
	entities: TelegramEntity[],
	omitted: TextSpan[],
): { html: string; text: string } {
	if (start >= end) {
		return { html: "", text: "" };
	}
	const segment = raw.slice(start, end);
	const htmlParts: string[] = [];
	const textParts: string[] = [];

	const blankLineRe = /\n[ \t]*\n+/g;
	let cursor = 0;

	function emitParagraph(pStart: number, pEnd: number) {
		let s = pStart;
		let e = pEnd;
		while (s < e && (/\s/.test(raw[s]) || isInsideSpan(s, omitted))) {
			s++;
		}
		while (e > s && (/\s/.test(raw[e - 1]) || isInsideSpan(e - 1, omitted))) {
			e--;
		}
		if (s >= e) {
			return;
		}
		const rendered = renderInlineSegment(raw, s, e, entities, omitted);
		const cleanedText = rendered.text.replace(/[ \t]{2,}/g, " ").trim();
		const cleanedHtml = rendered.html
			.replace(/^(?:<br \/>|\s)+|(?:<br \/>|\s)+$/g, "")
			.replace(/[ \t]{2,}/g, " ")
			.trim();
		if (cleanedHtml.length > 0) {
			htmlParts.push(`<p>${cleanedHtml}</p>`);
			textParts.push(cleanedText);
		}
	}

	for (const match of segment.matchAll(blankLineRe)) {
		const idx = match.index ?? 0;
		emitParagraph(start + cursor, start + idx);
		cursor = idx + match[0].length;
	}
	emitParagraph(start + cursor, end);

	return {
		html: htmlParts.join(""),
		text: textParts.join("\n\n"),
	};
}

function findLeadingTagLineEnd(
	raw: string,
	hashtags: TelegramEntity[],
): number {
	let cursor = 0;
	while (cursor < raw.length) {
		const nextNewline = raw.indexOf("\n", cursor);
		const lineEnd = nextNewline === -1 ? raw.length : nextNewline;
		const line = raw.slice(cursor, lineEnd);
		if (line.trim().length === 0) {
			if (nextNewline === -1) {
				return raw.length;
			}
			cursor = nextNewline + 1;
			continue;
		}
		const lineTags = hashtags.filter(
			(h) => h.offset >= cursor && h.offset + h.length <= lineEnd,
		);
		let allTags = lineTags.length > 0;
		if (allTags) {
			for (let pos = cursor; pos < lineEnd; pos++) {
				if (/\s/.test(raw[pos])) {
					continue;
				}
				const covered = lineTags.some(
					(h) => pos >= h.offset && pos < h.offset + h.length,
				);
				if (!covered) {
					allTags = false;
					break;
				}
			}
		}
		if (allTags) {
			if (nextNewline === -1) {
				return raw.length;
			}
			cursor = nextNewline + 1;
		} else {
			break;
		}
	}

	return cursor;
}

function findTrailingTagLineStart(
	raw: string,
	hashtags: TelegramEntity[],
): number {
	// Walk backward line-by-line; strip trailing lines containing only hashtags and whitespace.
	let limit = raw.length;
	while (limit > 0) {
		const prevNewline = raw.lastIndexOf("\n", limit - 1);
		const lineStart = prevNewline === -1 ? 0 : prevNewline + 1;
		const line = raw.slice(lineStart, limit);
		if (line.trim().length === 0) {
			limit = prevNewline === -1 ? 0 : prevNewline;
			continue;
		}

		// Verify every non-whitespace char on this line belongs to a hashtag entity.
		const lineTags = hashtags.filter(
			(h) => h.offset >= lineStart && h.offset + h.length <= limit,
		);
		let allTags = lineTags.length > 0;
		if (allTags) {
			for (let pos = lineStart; pos < limit; pos++) {
				if (/\s/.test(raw[pos])) {
					continue;
				}
				const covered = lineTags.some(
					(h) => pos >= h.offset && pos < h.offset + h.length,
				);
				if (!covered) {
					allTags = false;
					break;
				}
			}
		}

		if (allTags) {
			limit = prevNewline === -1 ? 0 : prevNewline;
		} else {
			break;
		}
	}

	return limit;
}

export function parseTelegramMessage(msg: TelegramMessage): ParsedNoteAction {
	const raw = msg.text ?? msg.caption ?? "";
	const entities =
		(msg.text === undefined ? msg.caption_entities : msg.entities) ?? [];

	if (raw.trim() === "/del") {
		return { action: "delete" };
	}

	const hashtags = entities.filter((e) => e.type === "hashtag");
	let hasNoteMarker = false;
	const tags: string[] = [];
	const seenTags = new Set<string>();
	const omitted: TextSpan[] = [];

	for (const h of hashtags) {
		const token = raw.slice(h.offset, h.offset + h.length);
		if (!token.startsWith("#")) {
			continue;
		}
		const name = normalizeTag(token.slice(1));
		if (!name) {
			continue;
		}
		if (name === NOTE_MARKER) {
			hasNoteMarker = true;
			let start = h.offset;
			let end = h.offset + h.length;
			if (end < raw.length && raw[end] === " ") {
				end += 1;
			} else if (start > 0 && raw[start - 1] === " ") {
				start -= 1;
			}
			omitted.push({ start, end });
		} else {
			if (!seenTags.has(name)) {
				seenTags.add(name);
				tags.push(name);
			}
			// Keep the word inside prose, drop the leading '#'.
			omitted.push({ start: h.offset, end: h.offset + 1 });
		}
	}

	if (!hasNoteMarker) {
		return { action: "ignore" };
	}

	let bodyStart = findLeadingTagLineEnd(raw, hashtags);
	let bodyEnd = findTrailingTagLineStart(raw, hashtags);
	if (bodyStart > bodyEnd) {
		bodyStart = bodyEnd;
	}

	// Trim trailing whitespace before inspecting trailing post ref
	while (bodyEnd > bodyStart && /\s/.test(raw[bodyEnd - 1])) {
		bodyEnd--;
	}

	// Detect trailing own-blog post link on its own line -> ref slip
	let ref: NoteRef | null = null;
	const lastNl = raw.lastIndexOf("\n", bodyEnd - 1);
	const lastLineStart = lastNl === -1 ? bodyStart : lastNl + 1;
	const lastLineTrimmed = raw.slice(lastLineStart, bodyEnd).trim();
	const trailingLink = entities.find(
		(e) =>
			(e.type === "url" || e.type === "text_link") &&
			e.offset >= lastLineStart &&
			e.offset + e.length <= bodyEnd &&
			raw.slice(e.offset, e.offset + e.length).trim() === lastLineTrimmed,
	);
	if (trailingLink) {
		const rawHref =
			trailingLink.type === "text_link" && trailingLink.url
				? trailingLink.url
				: lastLineTrimmed;
		const parsedRef = parseOwnPostRef(rawHref);
		if (parsedRef) {
			ref = {
				url: parsedRef.url,
				label:
					trailingLink.type === "text_link" ? lastLineTrimmed : parsedRef.label,
			};
			bodyEnd = lastNl === -1 ? bodyStart : lastNl;
		}
	}

	// Detect leading blockquote + source URL -> structured quote card
	let quote: NoteQuote | null = null;
	const leadingQuote = entities.find(
		(e) =>
			(e.type === "blockquote" || e.type === "expandable_blockquote") &&
			raw.slice(bodyStart, e.offset).trim().length === 0 &&
			e.offset + e.length <= bodyEnd,
	);
	if (leadingQuote) {
		const afterQuote = leadingQuote.offset + leadingQuote.length;
		const nextLineLink = entities.find(
			(e) =>
				(e.type === "url" || e.type === "text_link") &&
				e.offset >= afterQuote &&
				e.offset + e.length <= bodyEnd &&
				raw.slice(afterQuote, e.offset).trim().length === 0,
		);
		if (nextLineLink) {
			const linkText = raw.slice(
				nextLineLink.offset,
				nextLineLink.offset + nextLineLink.length,
			);
			const safeUrl = sanitizeHttpUrl(
				nextLineLink.type === "text_link" && nextLineLink.url
					? nextLineLink.url
					: linkText,
			);
			if (safeUrl) {
				quote = {
					text: raw
						.slice(
							leadingQuote.offset,
							leadingQuote.offset + leadingQuote.length,
						)
						.trim(),
					source:
						nextLineLink.type === "text_link" &&
						!/^https?:\/\//i.test(linkText.trim())
							? linkText.trim()
							: formatHost(safeUrl),
					url: safeUrl,
				};
				bodyStart = nextLineLink.offset + nextLineLink.length;
			}
		}
	}

	// Render remaining range [bodyStart, bodyEnd) splitting around block entities (pre / blockquote).
	const blockEntities = entities
		.filter(
			(e) =>
				(e.type === "pre" ||
					e.type === "blockquote" ||
					e.type === "expandable_blockquote") &&
				e.offset >= bodyStart &&
				e.offset + e.length <= bodyEnd,
		)
		.sort((a, b) => a.offset - b.offset);

	const htmlBlocks: string[] = [];
	const textBlocks: string[] = [];
	let cursor = bodyStart;

	for (const block of blockEntities) {
		if (block.offset < cursor) {
			continue;
		}
		if (block.offset > cursor) {
			const before = renderParagraphs(
				raw,
				cursor,
				block.offset,
				entities,
				omitted,
			);
			if (before.html) {
				htmlBlocks.push(before.html);
			}
			if (before.text) {
				textBlocks.push(before.text);
			}
		}
		const blockRaw = raw.slice(block.offset, block.offset + block.length);
		if (block.type === "pre") {
			htmlBlocks.push(renderCodeCard(blockRaw, block.language));
			textBlocks.push(blockRaw.trim());
		} else {
			const inner = renderInlineSegment(
				raw,
				block.offset,
				block.offset + block.length,
				entities,
				omitted,
			);
			if (inner.html.trim()) {
				htmlBlocks.push(
					`<blockquote class="note-quote"><p>${inner.html.trim()}</p></blockquote>`,
				);
				textBlocks.push(inner.text.trim());
			}
		}
		cursor = block.offset + block.length;
	}

	if (cursor < bodyEnd) {
		const tail = renderParagraphs(raw, cursor, bodyEnd, entities, omitted);
		if (tail.html) {
			htmlBlocks.push(tail.html);
		}
		if (tail.text) {
			textBlocks.push(tail.text);
		}
	}

	const bodyHtml = htmlBlocks.join("");
	const joinedText = textBlocks.join("\n\n").trim();
	const bodyText = joinedText.length > 0 ? joinedText : (quote?.text ?? "");

	return {
		action: "upsert",
		bodyText,
		bodyHtml,
		tags,
		quote,
		ref,
	};
}

/**
 * Simple plain-text / inline-code formatter for CLI-submitted notes (`POST /api/notes`).
 */
export const renderPlainNoteHtml = (text: string): string =>
	text
		.trim()
		.split(/\n[ \t]*\n+/)
		.map((p) => p.trim())
		.filter(Boolean)
		.map((p) => {
			const html = escapeHtml(p)
				.replace(/`([^`]+)`/g, (_, code: string) => `<code>${code}</code>`)
				.replaceAll("\n", "<br />");

			return `<p>${html}</p>`;
		})
		.join("");
