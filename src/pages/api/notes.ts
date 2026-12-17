import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";

import { SITE } from "../../data/site";
import {
	formatHost,
	formatNoteParts,
	normalizeTag,
	parseHttpUrl,
} from "../../lib/format";
import type {
	NoteMedia,
	NoteQuote,
	NoteRecord,
	NoteRef,
} from "../../lib/notes-db";
import { insertCliNote, listNotes } from "../../lib/notes-db";
import type { SearchItem } from "../../lib/search";
import { renderPlainNoteHtml, verifySecret } from "../../lib/telegram";

export const prerender = false;

function noteToSearchItem(note: NoteRecord): SearchItem {
	const parts = formatNoteParts(note.createdAt);
	const rawLines = note.bodyText
		.split("\n")
		.map((l) => l.trim())
		.filter(Boolean);
	const lead = rawLines[0] ?? note.quote?.text ?? note.id;
	const title = lead.length > 72 ? `${lead.slice(0, 72).trimEnd()}…` : lead;
	const rest = rawLines.slice(1).join(" ");
	const summarySource =
		rest.length > 0 ? rest : (note.quote?.text ?? note.bodyText);
	const summary =
		summarySource.length > 180
			? `${summarySource.slice(0, 180).trimEnd()}…`
			: summarySource;
	const tagSuffix =
		note.tags.length > 0
			? ` · ${note.tags
					.slice(0, 2)
					.map((t) => `#${t}`)
					.join(" ")}`
			: "";
	const body = [
		note.bodyText,
		note.quote?.text ?? "",
		note.quote?.source ?? "",
		note.ref?.label ?? "",
	]
		.filter(Boolean)
		.join(" ")
		.replaceAll(/\s+/g, " ")
		.trim();

	return {
		kind: "note",
		title,
		summary: summary === title ? "" : summary,
		meta: `Note${tagSuffix} · ${parts.dayLabel}`,
		date: parts.dayLabel,
		tags: note.tags,
		url: `/notes#note-${note.id}`,
		body,
	};
}

export const GET: APIRoute = async () => {
	try {
		const notes = await listNotes(env.DB, 200);
		const items = notes.map(noteToSearchItem);

		return Response.json(items, {
			headers: { "Cache-Control": "public, max-age=60, s-maxage=60" },
		});
	} catch (error) {
		console.error(
			JSON.stringify({ event: "notes_search_failed", error: String(error) }),
		);

		return Response.json([], { headers: { "Cache-Control": "no-store" } });
	}
};

interface CreateNotePayload {
	text?: unknown;
	tags?: unknown;
	media?: unknown;
	quote?: unknown;
	ref?: unknown;
}

function safeRefUrl(raw: unknown): string | null {
	if (typeof raw !== "string") {
		return null;
	}
	const trimmed = raw.trim();
	if (trimmed.startsWith("/")) {
		if (
			trimmed.startsWith("//") ||
			// eslint-disable-next-line no-control-regex
			/[\u0000-\u001F\u007F\\]/.test(trimmed)
		) {
			return null;
		}
		try {
			const resolved = new URL(trimmed, SITE.url);
			if (resolved.origin !== SITE.url) {
				return null;
			}

			return `${resolved.pathname}${resolved.search}${resolved.hash}`;
		} catch {
			return null;
		}
	}

	return parseHttpUrl(trimmed);
}

export const POST: APIRoute = async ({ request }) => {
	const authHeader = request.headers.get("Authorization") ?? "";
	const token = authHeader.startsWith("Bearer ")
		? authHeader.slice("Bearer ".length).trim()
		: null;
	const valid = await verifySecret(token, env.NOTES_API_TOKEN);
	if (!valid) {
		return Response.json({ error: "Unauthorized" }, { status: 401 });
	}

	let payload: CreateNotePayload;
	try {
		payload = await request.json();
	} catch {
		return Response.json({ error: "Invalid JSON" }, { status: 400 });
	}

	const text = typeof payload.text === "string" ? payload.text.trim() : "";
	if (!text) {
		return Response.json({ error: "text is required" }, { status: 400 });
	}

	const tags = Array.isArray(payload.tags)
		? [
				...new Set(
					payload.tags
						.filter((t): t is string => typeof t === "string")
						.map(normalizeTag)
						.filter(Boolean),
				),
			]
		: [];

	const media: NoteMedia[] = Array.isArray(payload.media)
		? payload.media.flatMap((m) => {
				if (typeof m !== "object" || m === null) {
					return [];
				}
				const candidate = m as NoteMedia;
				const url = parseHttpUrl(candidate.url);
				if (!url || typeof candidate.key !== "string") {
					return [];
				}

				return [
					{
						key: candidate.key,
						url,
						width:
							typeof candidate.width === "number" ? candidate.width : undefined,
						height:
							typeof candidate.height === "number"
								? candidate.height
								: undefined,
						alt: typeof candidate.alt === "string" ? candidate.alt : "",
					},
				];
			})
		: [];

	let quote: NoteQuote | null = null;
	if (typeof payload.quote === "object" && payload.quote !== null) {
		const rawQuote = payload.quote as NoteQuote;
		const quoteUrl = parseHttpUrl(rawQuote.url);
		if (typeof rawQuote.text === "string" && quoteUrl) {
			quote = {
				text: rawQuote.text.trim(),
				source:
					typeof rawQuote.source === "string" && rawQuote.source.trim()
						? rawQuote.source.trim()
						: formatHost(quoteUrl),
				url: quoteUrl,
			};
		}
	}

	let ref: NoteRef | null = null;
	if (typeof payload.ref === "object" && payload.ref !== null) {
		const rawRef = payload.ref as NoteRef;
		const refUrl = safeRefUrl(rawRef.url);
		if (refUrl && typeof rawRef.label === "string" && rawRef.label.trim()) {
			ref = { url: refUrl, label: rawRef.label.trim() };
		}
	}

	const record = await insertCliNote(env.DB, {
		createdAt: Math.floor(Date.now() / 1000),
		bodyText: text,
		bodyHtml: renderPlainNoteHtml(text),
		tags,
		media,
		quote,
		ref,
	});

	return Response.json({ ok: true, id: record.id }, { status: 201 });
};
