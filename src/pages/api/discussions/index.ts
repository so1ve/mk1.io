import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";

import { SITE } from "../../../data/site";
import { isSameOrigin, readSessionUser } from "../../../lib/auth";
import { renderCommentMarkdown } from "../../../lib/comment-markdown";
import type {
	DiscussionKind,
	DiscussionQuote,
} from "../../../lib/discussions-db";
import {
	MAX_PAGE_DISCUSSIONS,
	consumeRateLimit,
	countPageDiscussions,
	createDiscussion,
	findDiscussionMeta,
	listPageDiscussions,
	normalizePageKey,
} from "../../../lib/discussions-db";
import { getPublishedPosts } from "../../../lib/posts";

export const prerender = false;

const MAX_BODY_LEN = 4000;
const MIN_QUOTE_LEN = 2;
const MAX_QUOTE_LEN = 600;
const MAX_CONTEXT_LEN = 80;
const RATE_LIMIT_WINDOW_SEC = 60;
const RATE_LIMIT_MAX_POSTS = 5;
const TG_NOTIFY_MAX_PER_MIN = 10;

const STATIC_DISCUSSION_PAGES = new Set(["/about", "/friends"]);
let cachedPostKeys: Promise<Set<string>> | undefined;

function getPostPageKeys(): Promise<Set<string>> {
	cachedPostKeys ??= getPublishedPosts().then(
		(posts) => new Set(posts.map((p) => p.url)),
	);

	return cachedPostKeys;
}

async function notifyAdminTelegram(text: string): Promise<void> {
	const botToken = env.TELEGRAM_BOT_TOKEN?.trim();
	const adminChatId = env.TELEGRAM_ADMIN_CHAT_ID?.trim();
	if (!botToken || !adminChatId) {
		return;
	}
	try {
		await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				chat_id: adminChatId,
				text,
				disable_web_page_preview: true,
			}),
			signal: AbortSignal.timeout(2500),
		});
	} catch (error) {
		console.error(
			JSON.stringify({
				event: "telegram_notify_failed",
				error: String(error).replaceAll(botToken, "[redacted]"),
			}),
		);
	}
}

export const GET: APIRoute = async ({ request, url }) => {
	const pageKey = normalizePageKey(url.searchParams.get("page") ?? "");
	if (!pageKey) {
		return Response.json(
			{ error: "Missing or invalid page parameter" },
			{ status: 400 },
		);
	}

	const user = await readSessionUser(request, env.SESSION_SECRET);
	const items = await listPageDiscussions(env.DB, pageKey, user?.id ?? null);

	return Response.json(
		{ user, items },
		{ headers: { "Cache-Control": "no-store" } },
	);
};

interface PostBody {
	pageKey?: unknown;
	parentId?: unknown;
	kind?: unknown;
	body?: unknown;
	quote?: {
		exact?: unknown;
		prefix?: unknown;
		suffix?: unknown;
	} | null;
}

export const POST: APIRoute = async ({ request, locals }) => {
	if (!isSameOrigin(request)) {
		return Response.json({ error: "Forbidden" }, { status: 403 });
	}

	const mediaType = (request.headers.get("content-type") ?? "")
		.split(";")[0]
		?.trim()
		.toLowerCase();
	if (mediaType !== "application/json") {
		return Response.json(
			{ error: "Content-Type must be application/json" },
			{ status: 415 },
		);
	}

	const user = await readSessionUser(request, env.SESSION_SECRET);
	if (!user) {
		return Response.json({ error: "Sign in required" }, { status: 401 });
	}

	let payload: PostBody;
	try {
		payload = await request.json();
	} catch {
		return Response.json({ error: "Invalid JSON" }, { status: 400 });
	}

	const pageKey =
		typeof payload.pageKey === "string"
			? normalizePageKey(payload.pageKey)
			: null;
	if (!pageKey) {
		return Response.json({ error: "Invalid pageKey" }, { status: 400 });
	}

	const postKeys = await getPostPageKeys();
	const isPostPage = postKeys.has(pageKey);
	if (!isPostPage && !STATIC_DISCUSSION_PAGES.has(pageKey)) {
		return Response.json(
			{ error: "Page does not accept discussions" },
			{ status: 404 },
		);
	}

	const rawBody = typeof payload.body === "string" ? payload.body.trim() : "";
	if (!rawBody || rawBody.length > MAX_BODY_LEN) {
		return Response.json(
			{ error: `Comment must be 1-${MAX_BODY_LEN} characters` },
			{ status: 400 },
		);
	}

	let parentId: string | null = null;
	let kind: DiscussionKind =
		payload.kind === "annotation" ? "annotation" : "comment";
	let quote: DiscussionQuote | null = null;

	if (typeof payload.parentId === "string" && payload.parentId.trim()) {
		const parent = await findDiscussionMeta(env.DB, payload.parentId.trim());
		if (!parent || parent.pageKey !== pageKey) {
			return Response.json(
				{ error: "Parent thread not found" },
				{ status: 404 },
			);
		}
		// Keep replies single-level: replying to a reply attaches to its root thread.
		parentId = parent.parentId ?? parent.id;
		kind = parent.kind;
	} else if (kind === "annotation") {
		if (!isPostPage) {
			return Response.json(
				{ error: "Annotations are only supported on posts" },
				{ status: 400 },
			);
		}
		const rawExact =
			typeof payload.quote?.exact === "string"
				? payload.quote.exact.trim()
				: "";
		if (rawExact.length < MIN_QUOTE_LEN || rawExact.length > MAX_QUOTE_LEN) {
			return Response.json(
				{
					error: `Selected passage must be ${MIN_QUOTE_LEN}-${MAX_QUOTE_LEN} characters`,
				},
				{ status: 400 },
			);
		}
		const prefix =
			typeof payload.quote?.prefix === "string"
				? payload.quote.prefix.slice(-MAX_CONTEXT_LEN)
				: "";
		const suffix =
			typeof payload.quote?.suffix === "string"
				? payload.quote.suffix.slice(0, MAX_CONTEXT_LEN)
				: "";
		quote = { exact: rawExact, prefix, suffix };
	}

	if (!user.isAdmin) {
		const allowed = await consumeRateLimit(
			env.DB,
			`post:${user.id}`,
			RATE_LIMIT_MAX_POSTS,
			RATE_LIMIT_WINDOW_SEC,
		);
		if (!allowed) {
			return Response.json(
				{ error: "Too many comments, please wait a moment" },
				{ status: 429 },
			);
		}
		const existingCount = await countPageDiscussions(env.DB, pageKey);
		if (existingCount >= MAX_PAGE_DISCUSSIONS) {
			return Response.json(
				{ error: "Discussion limit reached for this page" },
				{ status: 400 },
			);
		}
	}

	const bodyHtml = renderCommentMarkdown(rawBody);
	const item = await createDiscussion(env.DB, {
		pageKey,
		parentId,
		kind,
		authorId: user.id,
		authorLogin: user.login,
		authorName: user.name,
		authorAvatar: user.avatar,
		authorUrl: user.url,
		bodyMd: rawBody,
		bodyHtml,
		quote,
	});

	if (!user.isAdmin) {
		const canNotify = await consumeRateLimit(
			env.DB,
			"tg-notify",
			TG_NOTIFY_MAX_PER_MIN,
			RATE_LIMIT_WINDOW_SEC,
		);
		if (canNotify) {
			const label =
				parentId === null
					? kind === "annotation"
						? "New annotation"
						: "New comment"
					: "New reply";
			const lines = [
				`${label} by @${user.login}`,
				`${SITE.url}${pageKey}`,
				...(quote ? [`> ${quote.exact.slice(0, 140)}`] : []),
				rawBody.slice(0, 400),
			];
			const cfCtx = (
				locals as { cfContext?: { waitUntil: (p: Promise<unknown>) => void } }
			).cfContext;
			const notifyPromise = notifyAdminTelegram(lines.join("\n"));
			if (cfCtx?.waitUntil) {
				cfCtx.waitUntil(notifyPromise);
			} else {
				await notifyPromise;
			}
		}
	}

	return Response.json(
		{ item },
		{ status: 201, headers: { "Cache-Control": "no-store" } },
	);
};
