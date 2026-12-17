export type DiscussionKind = "comment" | "annotation";

export interface DiscussionQuote {
	exact: string;
	prefix: string;
	suffix: string;
}

export interface DiscussionReply {
	id: string;
	parentId: string;
	authorId: number;
	authorLogin: string;
	authorName: string;
	authorAvatar: string;
	authorUrl: string;
	bodyHtml: string;
	createdAt: number;
	reactionCount: number;
	reactedByMe: boolean;
}

export interface DiscussionItem {
	id: string;
	pageKey: string;
	kind: DiscussionKind;
	authorId: number;
	authorLogin: string;
	authorName: string;
	authorAvatar: string;
	authorUrl: string;
	bodyHtml: string;
	quote: DiscussionQuote | null;
	createdAt: number;
	reactionCount: number;
	reactedByMe: boolean;
	replies: DiscussionReply[];
}

interface RawDiscussionRow {
	id: string;
	page_key: string;
	parent_id: string | null;
	kind: DiscussionKind;
	author_id: number;
	author_login: string;
	author_name: string;
	author_avatar: string;
	author_url: string;
	body_md: string;
	body_html: string;
	quote_exact: string | null;
	quote_prefix: string | null;
	quote_suffix: string | null;
	created_at: number;
	updated_at: number;
}

interface RawReactionRow {
	discussion_id: string;
	cnt: number;
	mine: number;
}

export interface CreateDiscussionInput {
	id?: string;
	pageKey: string;
	parentId: string | null;
	kind: DiscussionKind;
	authorId: number;
	authorLogin: string;
	authorName: string;
	authorAvatar: string;
	authorUrl: string;
	bodyMd: string;
	bodyHtml: string;
	quote: DiscussionQuote | null;
	createdAt?: number;
}

export function normalizePageKey(raw: string): string | null {
	const trimmed = raw.trim();
	if (!trimmed || trimmed.length > 200 || !trimmed.startsWith("/")) {
		return null;
	}
	const clean = trimmed.replace(/\/+$/, "");

	return clean || "/";
}

export async function listPageDiscussions(
	db: D1Database,
	pageKey: string,
	viewerId: number | null,
): Promise<DiscussionItem[]> {
	const { results: rows } = await db
		.prepare(
			`SELECT id, page_key, parent_id, kind, author_id, author_login, author_name,
			        author_avatar, author_url, body_md, body_html,
			        quote_exact, quote_prefix, quote_suffix, created_at, updated_at
			 FROM discussions
			 WHERE page_key = ?
			 ORDER BY created_at ASC`,
		)
		.bind(pageKey)
		.all<RawDiscussionRow>();

	if (rows.length === 0) {
		return [];
	}

	const { results: reactionRows } = await db
		.prepare(
			`SELECT r.discussion_id,
			        COUNT(*) AS cnt,
			        SUM(CASE WHEN r.user_id = ? THEN 1 ELSE 0 END) AS mine
			 FROM discussion_reactions r
			 INNER JOIN discussions d ON d.id = r.discussion_id
			 WHERE d.page_key = ? AND r.emoji = '+1'
			 GROUP BY r.discussion_id`,
		)
		.bind(viewerId ?? -1, pageKey)
		.all<RawReactionRow>();

	const reactions = new Map<string, { count: number; mine: boolean }>();
	for (const r of reactionRows) {
		reactions.set(r.discussion_id, {
			count: Number(r.cnt ?? 0),
			mine: Number(r.mine ?? 0) > 0,
		});
	}

	const topMap = new Map<string, DiscussionItem>();
	const topList: DiscussionItem[] = [];
	const replies: RawDiscussionRow[] = [];

	for (const row of rows) {
		if (row.parent_id) {
			replies.push(row);
			continue;
		}
		const rx = reactions.get(row.id);
		const item: DiscussionItem = {
			id: row.id,
			pageKey: row.page_key,
			kind: row.kind,
			authorId: row.author_id,
			authorLogin: row.author_login,
			authorName: row.author_name || row.author_login,
			authorAvatar: row.author_avatar,
			authorUrl: row.author_url,
			bodyHtml: row.body_html,
			quote: row.quote_exact
				? {
						exact: row.quote_exact,
						prefix: row.quote_prefix ?? "",
						suffix: row.quote_suffix ?? "",
					}
				: null,
			createdAt: row.created_at,
			reactionCount: rx?.count ?? 0,
			reactedByMe: rx?.mine ?? false,
			replies: [],
		};
		topMap.set(item.id, item);
		topList.push(item);
	}

	for (const row of replies) {
		const parent = row.parent_id ? topMap.get(row.parent_id) : undefined;
		if (!parent) {
			continue;
		}
		const rx = reactions.get(row.id);
		parent.replies.push({
			id: row.id,
			parentId: parent.id,
			authorId: row.author_id,
			authorLogin: row.author_login,
			authorName: row.author_name || row.author_login,
			authorAvatar: row.author_avatar,
			authorUrl: row.author_url,
			bodyHtml: row.body_html,
			createdAt: row.created_at,
			reactionCount: rx?.count ?? 0,
			reactedByMe: rx?.mine ?? false,
		});
	}

	return topList;
}

export async function findDiscussionMeta(
	db: D1Database,
	id: string,
): Promise<{
	id: string;
	pageKey: string;
	parentId: string | null;
	kind: DiscussionKind;
	authorId: number;
} | null> {
	const row = await db
		.prepare(
			"SELECT id, page_key, parent_id, kind, author_id FROM discussions WHERE id = ? LIMIT 1",
		)
		.bind(id)
		.first<{
			id: string;
			page_key: string;
			parent_id: string | null;
			kind: DiscussionKind;
			author_id: number;
		}>();
	if (!row) {
		return null;
	}

	return {
		id: row.id,
		pageKey: row.page_key,
		parentId: row.parent_id,
		kind: row.kind,
		authorId: row.author_id,
	};
}

export async function countRecentUserPosts(
	db: D1Database,
	authorId: number,
	windowSeconds: number,
): Promise<number> {
	const since = Math.floor(Date.now() / 1000) - windowSeconds;
	const row = await db
		.prepare(
			"SELECT COUNT(*) AS cnt FROM discussions WHERE author_id = ? AND created_at >= ?",
		)
		.bind(authorId, since)
		.first<{ cnt: number }>();

	return Number(row?.cnt ?? 0);
}

export async function createDiscussion(
	db: D1Database,
	input: CreateDiscussionInput,
): Promise<DiscussionItem | DiscussionReply> {
	const id = input.id ?? `d-${crypto.randomUUID().slice(0, 12)}`;
	const now = input.createdAt ?? Math.floor(Date.now() / 1000);

	await db
		.prepare(
			`INSERT INTO discussions (
				id, page_key, parent_id, kind,
				author_id, author_login, author_name, author_avatar, author_url,
				body_md, body_html,
				quote_exact, quote_prefix, quote_suffix,
				created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		)
		.bind(
			id,
			input.pageKey,
			input.parentId,
			input.kind,
			input.authorId,
			input.authorLogin,
			input.authorName,
			input.authorAvatar,
			input.authorUrl,
			input.bodyMd,
			input.bodyHtml,
			input.quote?.exact ?? null,
			input.quote?.prefix ?? null,
			input.quote?.suffix ?? null,
			now,
			now,
		)
		.run();

	if (input.parentId) {
		return {
			id,
			parentId: input.parentId,
			authorId: input.authorId,
			authorLogin: input.authorLogin,
			authorName: input.authorName || input.authorLogin,
			authorAvatar: input.authorAvatar,
			authorUrl: input.authorUrl,
			bodyHtml: input.bodyHtml,
			createdAt: now,
			reactionCount: 0,
			reactedByMe: false,
		};
	}

	return {
		id,
		pageKey: input.pageKey,
		kind: input.kind,
		authorId: input.authorId,
		authorLogin: input.authorLogin,
		authorName: input.authorName || input.authorLogin,
		authorAvatar: input.authorAvatar,
		authorUrl: input.authorUrl,
		bodyHtml: input.bodyHtml,
		quote: input.quote,
		createdAt: now,
		reactionCount: 0,
		reactedByMe: false,
		replies: [],
	};
}

export async function deleteDiscussionById(
	db: D1Database,
	id: string,
): Promise<void> {
	await db.batch([
		db
			.prepare(
				`DELETE FROM discussion_reactions
				 WHERE discussion_id = ?
				    OR discussion_id IN (SELECT id FROM discussions WHERE parent_id = ?)`,
			)
			.bind(id, id),
		db.prepare("DELETE FROM discussions WHERE parent_id = ?").bind(id),
		db.prepare("DELETE FROM discussions WHERE id = ?").bind(id),
	]);
}

export async function toggleReaction(
	db: D1Database,
	discussionId: string,
	userId: number,
): Promise<{ reacted: boolean; count: number }> {
	const existing = await db
		.prepare(
			"SELECT 1 AS ok FROM discussion_reactions WHERE discussion_id = ? AND user_id = ? AND emoji = '+1' LIMIT 1",
		)
		.bind(discussionId, userId)
		.first<{ ok: number }>();

	let reacted: boolean;
	if (existing) {
		await db
			.prepare(
				"DELETE FROM discussion_reactions WHERE discussion_id = ? AND user_id = ? AND emoji = '+1'",
			)
			.bind(discussionId, userId)
			.run();
		reacted = false;
	} else {
		await db
			.prepare(
				"INSERT OR IGNORE INTO discussion_reactions (discussion_id, user_id, emoji, created_at) VALUES (?, ?, '+1', ?)",
			)
			.bind(discussionId, userId, Math.floor(Date.now() / 1000))
			.run();
		reacted = true;
	}

	const countRow = await db
		.prepare(
			"SELECT COUNT(*) AS cnt FROM discussion_reactions WHERE discussion_id = ? AND emoji = '+1'",
		)
		.bind(discussionId)
		.first<{ cnt: number }>();

	return { reacted, count: Number(countRow?.cnt ?? 0) };
}
