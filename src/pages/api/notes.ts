import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";

import type { NoteMedia, NoteQuote, NoteRef } from "../../lib/notes-db";
import { insertCliNote } from "../../lib/notes-db";
import { renderPlainNoteHtml, verifySecret } from "../../lib/telegram";

export const prerender = false;

const json = (body: unknown, status = 200): Response =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json; charset=utf-8" },
	});

interface CreateNotePayload {
	text?: unknown;
	tags?: unknown;
	media?: unknown;
	quote?: unknown;
	ref?: unknown;
}

function safeHttpUrl(raw: unknown): string | null {
	if (typeof raw !== "string") {
		return null;
	}
	try {
		const url = new URL(raw.trim());
		if (url.protocol !== "http:" && url.protocol !== "https:") {
			return null;
		}

		return url.href;
	} catch {
		return null;
	}
}

function safeRefUrl(raw: unknown): string | null {
	if (typeof raw !== "string") {
		return null;
	}
	const trimmed = raw.trim();
	if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
		return trimmed;
	}

	return safeHttpUrl(trimmed);
}

export const POST: APIRoute = async ({ request }) => {
	const authHeader = request.headers.get("Authorization") ?? "";
	const token = authHeader.startsWith("Bearer ")
		? authHeader.slice("Bearer ".length).trim()
		: null;
	const valid = await verifySecret(token, env.NOTES_API_TOKEN);
	if (!valid) {
		return json({ error: "Unauthorized" }, 401);
	}

	let payload: CreateNotePayload;
	try {
		payload = await request.json();
	} catch {
		return json({ error: "Invalid JSON" }, 400);
	}

	const text = typeof payload.text === "string" ? payload.text.trim() : "";
	if (!text) {
		return json({ error: "text is required" }, 400);
	}

	const tags = Array.isArray(payload.tags)
		? [
				...new Set(
					payload.tags
						.filter((t): t is string => typeof t === "string")
						.map((t) =>
							t
								.replace(/^#/, "")
								.trim()
								.replace(/[A-Z]+/g, (m) => m.toLowerCase()),
						)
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
				const url = safeHttpUrl(candidate.url);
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
		const quoteUrl = safeHttpUrl(rawQuote.url);
		if (typeof rawQuote.text === "string" && quoteUrl) {
			quote = {
				text: rawQuote.text.trim(),
				source:
					typeof rawQuote.source === "string" && rawQuote.source.trim()
						? rawQuote.source.trim()
						: new URL(quoteUrl).hostname.replace(/^www\./, ""),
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

	return json({ ok: true, id: record.id }, 201);
};
