import { describe, expect, it } from "vitest";

import { parseCodeMeta } from "../src/lib/markdown";
import type { TelegramMessage } from "../src/lib/telegram";
import {
	parseTelegramMessage,
	renderPlainNoteHtml,
	verifySecret,
} from "../src/lib/telegram";

const makeMsg = (overrides: Partial<TelegramMessage>): TelegramMessage => ({
	message_id: 100,
	date: 1_765_900_440,
	chat: { id: -1_001_234_567_890, type: "channel" },
	...overrides,
});

describe("parseTelegramMessage", () => {
	it("ignores messages without #note", () => {
		const text = "普通频道消息 #linux";
		const res = parseTelegramMessage(
			makeMsg({
				text,
				entities: [{ type: "hashtag", offset: 7, length: 6 }],
			}),
		);

		expect(res).toEqual({ action: "ignore" });
	});

	it("recognizes /del as delete", () => {
		expect(parseTelegramMessage(makeMsg({ text: "  /del \n" }))).toEqual({
			action: "delete",
		});
	});

	it("strips trailing tag line, preserves inline tags without #, and handles UTF-16 emoji offsets", () => {
		const text = "🔥 在 #Linux 下调试 `niri` 窗口\n\n#Note #Dev #随笔";
		// "🔥 " is 3 UTF-16 code units (2 surrogate + 1 space)
		const linuxOff = text.indexOf("#Linux");
		const codeOff = text.indexOf("`niri`");
		const noteOff = text.indexOf("#Note");
		const devOff = text.indexOf("#Dev");
		const cjkOff = text.indexOf("#随笔");

		const res = parseTelegramMessage(
			makeMsg({
				text,
				entities: [
					{ type: "hashtag", offset: linuxOff, length: 6 },
					{ type: "code", offset: codeOff, length: 6 },
					{ type: "hashtag", offset: noteOff, length: 5 },
					{ type: "hashtag", offset: devOff, length: 4 },
					{ type: "hashtag", offset: cjkOff, length: 3 },
				],
			}),
		);

		expect(res.action).toBe("upsert");

		if (res.action !== "upsert") {
			return;
		}

		expect(res.tags).toEqual(["linux", "dev", "随笔"]);
		expect(res.bodyText).toBe("🔥 在 Linux 下调试 `niri` 窗口");
		expect(res.bodyHtml).toBe(
			"<p>🔥 在 Linux 下调试 <code>`niri`</code> 窗口</p>",
		);
	});

	it("strips leading tag-only lines cleanly", () => {
		const text = "#note #NixOS\n排查完 boot.initrd.prepend 问题。";
		const res = parseTelegramMessage(
			makeMsg({
				text,
				entities: [
					{ type: "hashtag", offset: 0, length: 5 },
					{ type: "hashtag", offset: 6, length: 6 },
				],
			}),
		);

		expect(res.action).toBe("upsert");

		if (res.action !== "upsert") {
			return;
		}

		expect(res.tags).toEqual(["nixos"]);
		expect(res.bodyText).toBe("排查完 boot.initrd.prepend 问题。");
		expect(res.bodyHtml).toBe("<p>排查完 boot.initrd.prepend 问题。</p>");
	});

	it("extracts leading blockquote + source URL and trailing own-blog post ref", () => {
		const quote = "Make invalid states unrepresentable.";
		const src = "https://matklad.github.io/2026/post";
		const body = "写 Vue Language Tools 虚拟代码映射时很有同感。";
		const ref = "https://mk1.io/writing/thinkpad-amd-ssdt-power-limit";
		const tail = "#note #dev";
		const text = `${quote}\n${src}\n\n${body}\n${ref}\n${tail}`;

		const res = parseTelegramMessage(
			makeMsg({
				text,
				entities: [
					{ type: "blockquote", offset: 0, length: quote.length },
					{ type: "url", offset: text.indexOf(src), length: src.length },
					{ type: "url", offset: text.indexOf(ref), length: ref.length },
					{ type: "hashtag", offset: text.indexOf("#note"), length: 5 },
					{ type: "hashtag", offset: text.indexOf("#dev"), length: 4 },
				],
			}),
		);

		expect(res.action).toBe("upsert");

		if (res.action !== "upsert") {
			return;
		}

		expect(res.quote).toEqual({
			text: quote,
			source: "matklad.github.io",
			url: src,
		});
		expect(res.ref).toEqual({
			url: "/writing/thinkpad-amd-ssdt-power-limit",
			label: "thinkpad amd ssdt power limit",
		});
		expect(res.bodyText).toBe(body);
		expect(res.tags).toEqual(["dev"]);
	});

	it("normalizes legacy /posts/<slug> own-blog refs to /writing/<slug>", () => {
		const ref = "https://mk1.io/posts/thinkpad-amd-ssdt-power-limit";
		const text = `旧链接测试\n${ref}\n#note`;
		const res = parseTelegramMessage(
			makeMsg({
				text,
				entities: [
					{ type: "url", offset: text.indexOf(ref), length: ref.length },
					{ type: "hashtag", offset: text.indexOf("#note"), length: 5 },
				],
			}),
		);

		expect(res.action).toBe("upsert");

		if (res.action !== "upsert") {
			return;
		}

		expect(res.ref).toEqual({
			url: "/writing/thinkpad-amd-ssdt-power-limit",
			label: "thinkpad amd ssdt power limit",
		});
	});

	it("renders pre code blocks with diff styling and escapes untrusted HTML/URLs", () => {
		const code = "- --ozone-platform=x11\n+ --enable-wayland-ime";
		const text = `<script>alert(1)</script> bad\n${code}\n#note`;
		const res = parseTelegramMessage(
			makeMsg({
				text,
				entities: [
					{
						type: "text_link",
						offset: text.indexOf("bad"),
						length: 3,
						url: "javascript:alert(1)",
					},
					{
						type: "pre",
						offset: text.indexOf(code),
						length: code.length,
						language: "diff",
					},
					{ type: "hashtag", offset: text.indexOf("#note"), length: 5 },
				],
			}),
		);

		expect(res.action).toBe("upsert");

		if (res.action !== "upsert") {
			return;
		}

		expect(res.bodyHtml).not.toContain("<script>");
		expect(res.bodyHtml).not.toContain("javascript:");
		expect(res.bodyHtml).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
		expect(res.bodyHtml).toContain('class="note-code-line is-del"');
		expect(res.bodyHtml).toContain('class="note-code-line is-add"');
	});

	it("reads caption and caption_entities on photo posts", () => {
		const caption = "多图测试\n#note #linux";
		const res = parseTelegramMessage(
			makeMsg({
				caption,
				caption_entities: [
					{ type: "hashtag", offset: caption.indexOf("#note"), length: 5 },
					{ type: "hashtag", offset: caption.indexOf("#linux"), length: 6 },
				],
				photo: [
					{
						file_id: "abc",
						file_unique_id: "u1",
						width: 1280,
						height: 800,
					},
				],
			}),
		);

		expect(res.action).toBe("upsert");

		if (res.action !== "upsert") {
			return;
		}

		expect(res.bodyText).toBe("多图测试");
		expect(res.tags).toEqual(["linux"]);
	});
});

describe("verifySecret", () => {
	it("accepts matching secrets and rejects mismatches or empty values", async () => {
		await expect(
			verifySecret("s3cr3t-token", "s3cr3t-token"),
		).resolves.toBeTruthy();
		await expect(
			verifySecret("s3cr3t-token", "other-token"),
		).resolves.toBeFalsy();
		await expect(verifySecret("", "s3cr3t-token")).resolves.toBeFalsy();
		await expect(verifySecret(null, "s3cr3t-token")).resolves.toBeFalsy();
	});
});

describe("renderPlainNoteHtml", () => {
	it("escapes HTML and wraps inline code spans", () => {
		expect(renderPlainNoteHtml("Use `STTS[16]` <55C>\n\nSecond line")).toBe(
			"<p>Use <code>STTS[16]</code> &lt;55C&gt;</p><p>Second line</p>",
		);
	});
});

describe("parseCodeMeta", () => {
	it("parses code block titles and ignores flag tokens", () => {
		expect(parseCodeMeta('title="ssdt.asl" collapse')).toEqual({
			title: "ssdt.asl",
		});
		expect(parseCodeMeta("acpi-boost.nix")).toEqual({
			title: "acpi-boost.nix",
		});
		expect(parseCodeMeta(undefined)).toEqual({});
	});
});
