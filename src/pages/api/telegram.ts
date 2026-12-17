import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";

import type { NoteMedia } from "../../lib/notes-db";
import {
	deleteNoteByTgTarget,
	findNoteByMediaGroupId,
	upsertTelegramNote,
} from "../../lib/notes-db";
import type { TelegramMessage, TelegramUpdate } from "../../lib/telegram";
import { parseTelegramMessage, verifySecret } from "../../lib/telegram";

export const prerender = false;

const MAX_IMAGE_BYTES = 12 * 1024 * 1024;

const json = (body: unknown, status = 200): Response =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json; charset=utf-8" },
	});

function inferImageExt(
	filePath: string,
	mimeType?: string,
): {
	ext: string;
	contentType: string;
} {
	const mimeMap: Record<string, string> = {
		"image/jpeg": "jpg",
		"image/png": "png",
		"image/webp": "webp",
		"image/gif": "gif",
		"image/avif": "avif",
	};
	if (mimeType && mimeMap[mimeType]) {
		return { ext: mimeMap[mimeType], contentType: mimeType };
	}
	const extMatch = /\.([a-z0-9]+)$/i.exec(filePath);
	const rawExt = extMatch?.[1]?.toLowerCase() ?? "jpg";
	switch (rawExt) {
		case "png": {
			return { ext: "png", contentType: "image/png" };
		}
		case "webp": {
			return { ext: "webp", contentType: "image/webp" };
		}
		case "gif": {
			return { ext: "gif", contentType: "image/gif" };
		}
		case "avif": {
			return { ext: "avif", contentType: "image/avif" };
		}
		default: {
			return { ext: "jpg", contentType: "image/jpeg" };
		}
	}
}

async function sha256Hex(data: ArrayBuffer): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", data);

	return [...new Uint8Array(digest)]
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");
}

async function uploadTelegramImage(
	msg: TelegramMessage,
): Promise<NoteMedia | null> {
	let fileId: string | undefined;
	let width: number | undefined;
	let height: number | undefined;
	let mimeType: string | undefined;

	if (msg.photo && msg.photo.length > 0) {
		const largest = msg.photo.reduce((best, cur) =>
			cur.width * cur.height >= best.width * best.height ? cur : best,
		);
		fileId = largest.file_id;
		width = largest.width;
		height = largest.height;
	} else if (msg.document?.mime_type?.startsWith("image/")) {
		fileId = msg.document.file_id;
		mimeType = msg.document.mime_type;
	}

	if (!fileId) {
		return null;
	}

	const botToken = env.TELEGRAM_BOT_TOKEN;
	if (!botToken) {
		throw new Error("TELEGRAM_BOT_TOKEN is not configured");
	}

	const metaRes = await fetch(
		`https://api.telegram.org/bot${botToken}/getFile?file_id=${encodeURIComponent(fileId)}`,
	);
	if (!metaRes.ok) {
		throw new Error(`Telegram getFile failed: HTTP ${metaRes.status}`);
	}
	const meta = await metaRes.json<{
		ok: boolean;
		result?: { file_path?: string; file_size?: number };
	}>();
	const filePath = meta.result?.file_path;
	if (!meta.ok || !filePath) {
		throw new Error("Telegram getFile returned no file_path");
	}
	if ((meta.result?.file_size ?? 0) > MAX_IMAGE_BYTES) {
		throw new Error("Image exceeds 12MB limit");
	}

	const fileRes = await fetch(
		`https://api.telegram.org/file/bot${botToken}/${filePath}`,
	);
	if (!fileRes.ok) {
		throw new Error(`Telegram file download failed: HTTP ${fileRes.status}`);
	}
	const bytes = await fileRes.arrayBuffer();
	if (bytes.byteLength > MAX_IMAGE_BYTES) {
		throw new Error("Image exceeds 12MB limit");
	}

	const hash = (await sha256Hex(bytes)).slice(0, 12);
	const { ext, contentType } = inferImageExt(filePath, mimeType);
	const d = new Date((msg.date + 8 * 3600) * 1000);
	const yyyy = d.getUTCFullYear();
	const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
	const key = `notes/${yyyy}/${mm}/${hash}.${ext}`;

	await env.IMG_BUCKET.put(key, bytes, {
		httpMetadata: {
			contentType,
			cacheControl: "public, max-age=31536000, immutable",
		},
	});

	const baseUrl = (env.IMG_BASE_URL || "https://img.mk1.io").replace(
		/\/+$/,
		"",
	);

	return {
		key,
		url: `${baseUrl}/${key}`,
		width,
		height,
		alt: "",
		tgMessageId: msg.message_id,
	};
}

async function deleteTelegramMessage(
	chatId: number,
	messageId: number,
): Promise<void> {
	const botToken = env.TELEGRAM_BOT_TOKEN;
	if (!botToken) {
		return;
	}
	await fetch(`https://api.telegram.org/bot${botToken}/deleteMessage`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ chat_id: chatId, message_id: messageId }),
	}).catch((error) => {
		console.error(
			JSON.stringify({
				event: "telegram_delete_message_failed",
				messageId,
				error: String(error),
			}),
		);
	});
}

async function cleanupR2Media(media: NoteMedia[]): Promise<void> {
	const keys = media.map((m) => m.key).filter(Boolean);
	if (keys.length === 0) {
		return;
	}
	await env.IMG_BUCKET.delete(keys);
}

export const POST: APIRoute = async ({ request }) => {
	const providedSecret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
	const valid = await verifySecret(providedSecret, env.TELEGRAM_WEBHOOK_SECRET);
	if (!valid) {
		return json({ error: "Unauthorized" }, 401);
	}

	let update: TelegramUpdate;
	try {
		update = await request.json();
	} catch {
		return json({ error: "Invalid JSON" }, 400);
	}

	const isEdit = Boolean(update.edited_channel_post);
	const post = update.edited_channel_post ?? update.channel_post;
	if (!post) {
		return json({ ok: true, ignored: "non_channel_update" });
	}

	if (
		!env.TELEGRAM_CHANNEL_ID ||
		String(post.chat.id) !== String(env.TELEGRAM_CHANNEL_ID).trim()
	) {
		return json({ ok: true, ignored: "wrong_channel" });
	}

	const parsed = parseTelegramMessage(post);

	if (parsed.action === "delete") {
		const removed = await deleteNoteByTgTarget(
			env.DB,
			post.message_id,
			post.media_group_id,
		);
		await cleanupR2Media(removed.media);
		await deleteTelegramMessage(post.chat.id, post.message_id);

		return json({ ok: true, action: "deleted", found: removed.deleted });
	}

	if (parsed.action === "ignore") {
		// On edit, removing #note unpublishes a previously synced note.
		if (isEdit) {
			const removed = await deleteNoteByTgTarget(
				env.DB,
				post.message_id,
				post.media_group_id,
			);
			if (removed.deleted) {
				await cleanupR2Media(removed.media);

				return json({ ok: true, action: "unpublished" });
			}
		}

		// Follow-up photo in a multi-image album whose first item had #note.
		const hasCaptionOrText =
			(post.text ?? post.caption ?? "").trim().length > 0;
		if (!isEdit && post.media_group_id && !hasCaptionOrText) {
			const existing = await findNoteByMediaGroupId(
				env.DB,
				post.media_group_id,
			);
			if (existing) {
				const uploaded = await uploadTelegramImage(post);
				if (uploaded) {
					await upsertTelegramNote(env.DB, {
						tgMessageId: post.message_id,
						mediaGroupId: post.media_group_id,
						createdAt: post.date,
						updatedAt: post.edit_date ?? post.date,
						bodyText: "",
						bodyHtml: "",
						tags: [],
						media: [uploaded],
						quote: null,
						ref: null,
					});

					return json({ ok: true, action: "album_appended" });
				}
			}
		}

		return json({ ok: true, action: "ignored" });
	}

	const uploaded = await uploadTelegramImage(post);
	await upsertTelegramNote(env.DB, {
		tgMessageId: post.message_id,
		mediaGroupId: post.media_group_id ?? null,
		createdAt: post.date,
		updatedAt: post.edit_date ?? post.date,
		bodyText: parsed.bodyText,
		bodyHtml: parsed.bodyHtml,
		tags: parsed.tags,
		media: uploaded ? [uploaded] : [],
		quote: parsed.quote,
		ref: parsed.ref,
	});

	return json({ ok: true, action: isEdit ? "updated" : "created" });
};
