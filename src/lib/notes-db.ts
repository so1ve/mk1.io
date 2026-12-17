import { formatNoteParts } from "./format";

export interface NoteMedia {
	key: string;
	url: string;
	width?: number;
	height?: number;
	alt?: string;
	tgMessageId?: number;
}

export interface NoteQuote {
	text: string;
	source: string;
	url: string;
}

export interface NoteRef {
	url: string;
	label: string;
}

export interface NoteRecord {
	id: string;
	tgMessageId: number | null;
	mediaGroupId: string | null;
	createdAt: number;
	updatedAt: number;
	bodyText: string;
	bodyHtml: string;
	tags: string[];
	media: NoteMedia[];
	quote: NoteQuote | null;
	ref: NoteRef | null;
}

interface RawNoteRow {
	id: string;
	tg_message_id: number | null;
	media_group_id: string | null;
	created_at: number;
	updated_at: number;
	body_text: string;
	body_html: string;
	tags_json: string;
	media_json: string;
	quote_json: string | null;
	ref_json: string | null;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
	if (!raw) {
		return fallback;
	}
	try {
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

const mapRow = (row: RawNoteRow): NoteRecord => ({
	id: row.id,
	tgMessageId: row.tg_message_id,
	mediaGroupId: row.media_group_id,
	createdAt: row.created_at,
	updatedAt: row.updated_at,
	bodyText: row.body_text,
	bodyHtml: row.body_html,
	tags: safeJsonParse<string[]>(row.tags_json, []),
	media: safeJsonParse<NoteMedia[]>(row.media_json, []),
	quote: safeJsonParse<NoteQuote | null>(row.quote_json, null),
	ref: safeJsonParse<NoteRef | null>(row.ref_json, null),
});

export function generateNoteId(
	unixSeconds: number,
	suffix?: string | number,
): string {
	const shifted = new Date((unixSeconds + 8 * 3600) * 1000);
	const yyyy = shifted.getUTCFullYear();
	const mm = String(shifted.getUTCMonth() + 1).padStart(2, "0");
	const dd = String(shifted.getUTCDate()).padStart(2, "0");
	const hh = String(shifted.getUTCHours()).padStart(2, "0");
	const min = String(shifted.getUTCMinutes()).padStart(2, "0");
	const base = `${yyyy}${mm}${dd}-${hh}${min}`;

	return suffix === undefined ? base : `${base}-${suffix}`;
}

export async function listNotes(
	db: D1Database,
	limit = 200,
): Promise<NoteRecord[]> {
	const result = await db
		.prepare(
			`SELECT id, tg_message_id, media_group_id, created_at, updated_at,
			        body_text, body_html, tags_json, media_json, quote_json, ref_json
			 FROM notes
			 ORDER BY created_at DESC, id DESC
			 LIMIT ?`,
		)
		.bind(limit)
		.all<RawNoteRow>();

	return (result.results ?? []).map(mapRow);
}

export async function findNoteByMediaGroupId(
	db: D1Database,
	mediaGroupId: string,
): Promise<NoteRecord | null> {
	const row = await db
		.prepare(
			`SELECT id, tg_message_id, media_group_id, created_at, updated_at,
			        body_text, body_html, tags_json, media_json, quote_json, ref_json
			 FROM notes
			 WHERE media_group_id = ?
			 LIMIT 1`,
		)
		.bind(mediaGroupId)
		.first<RawNoteRow>();

	return row ? mapRow(row) : null;
}

export interface UpsertTelegramNoteInput {
	tgMessageId: number;
	mediaGroupId: string | null;
	createdAt: number;
	updatedAt: number;
	bodyText: string;
	bodyHtml: string;
	tags: string[];
	media: NoteMedia[];
	quote: NoteQuote | null;
	ref: NoteRef | null;
}

export async function upsertTelegramNote(
	db: D1Database,
	input: UpsertTelegramNoteInput,
): Promise<void> {
	const id = generateNoteId(input.createdAt, input.tgMessageId);
	const tagsJson = JSON.stringify(input.tags);
	const mediaJson = JSON.stringify(input.media);
	const quoteJson = input.quote ? JSON.stringify(input.quote) : null;
	const refJson = input.ref ? JSON.stringify(input.ref) : null;

	if (input.mediaGroupId) {
		await db
			.prepare(
				`INSERT INTO notes (
					id, tg_message_id, media_group_id, created_at, updated_at,
					body_text, body_html, tags_json, media_json, quote_json, ref_json
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				ON CONFLICT(media_group_id) DO UPDATE SET
					tg_message_id = CASE
						WHEN excluded.body_text != '' THEN excluded.tg_message_id
						ELSE COALESCE(notes.tg_message_id, excluded.tg_message_id)
					END,
					updated_at = MAX(notes.updated_at, excluded.updated_at),
					body_text = CASE WHEN excluded.body_text != '' THEN excluded.body_text ELSE notes.body_text END,
					body_html = CASE WHEN excluded.body_html != '' THEN excluded.body_html ELSE notes.body_html END,
					tags_json = CASE WHEN excluded.body_text != '' THEN excluded.tags_json ELSE notes.tags_json END,
					quote_json = CASE WHEN excluded.body_text != '' THEN excluded.quote_json ELSE notes.quote_json END,
					ref_json = CASE WHEN excluded.body_text != '' THEN excluded.ref_json ELSE notes.ref_json END,
					media_json = (
						SELECT COALESCE(json_group_array(json(v)), '[]')
						FROM (
							SELECT value AS v
							FROM (
								SELECT value FROM json_each(notes.media_json)
								UNION
								SELECT value FROM json_each(excluded.media_json)
							)
							ORDER BY COALESCE(json_extract(value, '$.tgMessageId'), 0) ASC, json_extract(value, '$.key') ASC
						)
					)`,
			)
			.bind(
				id,
				input.tgMessageId,
				input.mediaGroupId,
				input.createdAt,
				input.updatedAt,
				input.bodyText,
				input.bodyHtml,
				tagsJson,
				mediaJson,
				quoteJson,
				refJson,
			)
			.run();

		return;
	}

	await db
		.prepare(
			`INSERT INTO notes (
				id, tg_message_id, media_group_id, created_at, updated_at,
				body_text, body_html, tags_json, media_json, quote_json, ref_json
			) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(tg_message_id) DO UPDATE SET
				updated_at = MAX(notes.updated_at, excluded.updated_at),
				body_text = excluded.body_text,
				body_html = excluded.body_html,
				tags_json = excluded.tags_json,
				quote_json = excluded.quote_json,
				ref_json = excluded.ref_json,
				media_json = CASE
					WHEN json_array_length(excluded.media_json) > 0 THEN excluded.media_json
					ELSE notes.media_json
				END`,
		)
		.bind(
			id,
			input.tgMessageId,
			input.createdAt,
			input.updatedAt,
			input.bodyText,
			input.bodyHtml,
			tagsJson,
			mediaJson,
			quoteJson,
			refJson,
		)
		.run();
}

export async function deleteNoteByTgTarget(
	db: D1Database,
	tgMessageId: number,
	mediaGroupId?: string | null,
): Promise<{ deleted: boolean; media: NoteMedia[] }> {
	const row = mediaGroupId
		? await db
				.prepare(
					"SELECT id, media_json FROM notes WHERE media_group_id = ? OR tg_message_id = ? LIMIT 1",
				)
				.bind(mediaGroupId, tgMessageId)
				.first<{ id: string; media_json: string }>()
		: await db
				.prepare(
					"SELECT id, media_json FROM notes WHERE tg_message_id = ? LIMIT 1",
				)
				.bind(tgMessageId)
				.first<{ id: string; media_json: string }>();

	if (!row) {
		return { deleted: false, media: [] };
	}

	await db.prepare("DELETE FROM notes WHERE id = ?").bind(row.id).run();

	return {
		deleted: true,
		media: safeJsonParse<NoteMedia[]>(row.media_json, []),
	};
}

export interface InsertCliNoteInput {
	createdAt: number;
	bodyText: string;
	bodyHtml: string;
	tags: string[];
	media: NoteMedia[];
	quote: NoteQuote | null;
	ref: NoteRef | null;
}

export async function insertCliNote(
	db: D1Database,
	input: InsertCliNoteInput,
): Promise<NoteRecord> {
	const rand = crypto.randomUUID().slice(0, 6);
	const id = generateNoteId(input.createdAt, rand);
	await db
		.prepare(
			`INSERT INTO notes (
				id, tg_message_id, media_group_id, created_at, updated_at,
				body_text, body_html, tags_json, media_json, quote_json, ref_json
			) VALUES (?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
		)
		.bind(
			id,
			input.createdAt,
			input.createdAt,
			input.bodyText,
			input.bodyHtml,
			JSON.stringify(input.tags),
			JSON.stringify(input.media),
			input.quote ? JSON.stringify(input.quote) : null,
			input.ref ? JSON.stringify(input.ref) : null,
		)
		.run();

	return {
		id,
		tgMessageId: null,
		mediaGroupId: null,
		createdAt: input.createdAt,
		updatedAt: input.createdAt,
		bodyText: input.bodyText,
		bodyHtml: input.bodyHtml,
		tags: input.tags,
		media: input.media,
		quote: input.quote,
		ref: input.ref,
	};
}

export interface NoteMonthGroup {
	monthKey: string;
	monthLabel: string;
	ghost: string;
	items: (NoteRecord & {
		dayLabel: string;
		timeLabel: string;
		iso: string;
	})[];
}

export function groupNotesByMonth(notes: NoteRecord[]): NoteMonthGroup[] {
	const byMonth = new Map<string, NoteMonthGroup>();
	for (const note of notes) {
		const parts = formatNoteParts(note.createdAt);
		let group = byMonth.get(parts.monthKey);
		if (!group) {
			group = {
				monthKey: parts.monthKey,
				monthLabel: parts.monthLabel,
				ghost: parts.ghost,
				items: [],
			};
			byMonth.set(parts.monthKey, group);
		}
		group.items.push({
			...note,
			dayLabel: parts.dayLabel,
			timeLabel: parts.timeLabel,
			iso: parts.iso,
		});
	}

	return [...byMonth.values()];
}
