import { describe, expect, it } from "vitest";

import type { SearchItem } from "../src/lib/search";
import {
	buildSearchSnippet,
	extractMarkdownSections,
	searchItems,
} from "../src/lib/search";

describe("extractMarkdownSections", () => {
	it("splits h2/h3 sections, ignores headings inside code fences, and pairs Astro slugs", () => {
		const md = [
			"Opening paragraph about Firn.",
			"",
			"```bash",
			"## not a real heading",
			"export FIRN_SERVER=https://cache.so1ve.dev",
			"```",
			"",
			"## 为什么重写",
			"",
			"之前用 oranc 存 GHCR 镜像层，管理起来很烦。",
			"",
			"### PR Overlay",
			"",
			"每个 PR 独立一个 overlay，合入后自动 gc。",
		].join("\n");

		const sections = extractMarkdownSections(md, [
			{ depth: 2, slug: "为什么重写", text: "为什么重写" },
			{ depth: 3, slug: "pr-overlay", text: "PR Overlay" },
		]);

		expect(sections).toHaveLength(3);
		expect(sections[0].slug).toBe("");
		expect(sections[0].text).toContain("Opening paragraph about Firn");
		expect(sections[0].text).toContain("FIRN_SERVER");
		expect(sections[1]).toEqual({
			heading: "为什么重写",
			slug: "为什么重写",
			text: "之前用 oranc 存 GHCR 镜像层，管理起来很烦。",
		});
		expect(sections[2]).toEqual({
			heading: "PR Overlay",
			slug: "pr-overlay",
			text: "每个 PR 独立一个 overlay，合入后自动 gc。",
		});
	});
});

describe("buildSearchSnippet", () => {
	it("centers a concise snippet around matched Chinese and English terms", () => {
		const body =
			"前面的铺垫文字比较长，用来模拟一篇博客文章里远离开头的一段内容，确保摘要窗口不会停留在开头而是正确滑动。在 ThinkPad P14s 上通过 initrd 注入定制的 SSDT 表把 STTS 功耗墙从 29W 调到 42W 后，散热和风扇表现依然很稳。后面的文字同样很长，用来验证尾部会被正确截断并附带省略号。";

		const snippet = buildSearchSnippet(body, ["ssdt", "42w"], 80);

		expect(snippet).toContain("SSDT");
		expect(snippet).toContain("42W");
		expect(snippet.startsWith("…")).toBeTruthy();
		expect(snippet.endsWith("…")).toBeTruthy();
	});
});

describe("searchItems", () => {
	const corpus: SearchItem[] = [
		{
			kind: "post",
			title: "Firn：用 Cloudflare Workers 搭一个 Nix 二进制缓存",
			summary: "用 Hono 和 D1 重写了一套支持 PR Overlay 的 Nix 缓存。",
			meta: "Linux / NixOS",
			url: "/writing/firn",
			sections: [
				{
					heading: "为什么重写",
					slug: "为什么重写",
					text: "之前跑的是 oranc，把产物塞进 GHCR 镜像层里。",
				},
				{
					heading: "PR Overlay",
					slug: "pr-overlay",
					text: "通过独立的 overlay 隔离未合入分支，避免污染主缓存。",
				},
			],
		},
		{
			kind: "note",
			title: "把 STTS 功耗墙调到 42W",
			summary: "满载温度压在 55C 左右。",
			meta: "Note · #linux · Dec 16",
			tags: ["linux", "thinkpad"],
			url: "/notes#note-20261216-2314",
			body: "把 STTS 功耗墙调到 42W 满载温度压在 55C 左右，风扇噪音很小。",
		},
		{
			kind: "project",
			title: "so1ve/latchshot",
			summary: "Wayland screenshot tool written in Rust.",
			meta: "Rust",
			url: "https://github.com/so1ve/latchshot",
		},
	];

	it("lands on post root when title matches, and jumps to section anchor for body-only matches", () => {
		const titleHits = searchItems(corpus, "Firn");

		expect(titleHits[0]?.url).toBe("/writing/firn");
		expect(titleHits[0]?.matchedHeading).toBeUndefined();

		const bodyHits = searchItems(corpus, "oranc GHCR");

		expect(bodyHits).toHaveLength(1);
		expect(bodyHits[0]?.url).toBe("/writing/firn#为什么重写");
		expect(bodyHits[0]?.matchedHeading).toBe("为什么重写");
		expect(bodyHits[0]?.snippet).toContain("oranc");
	});

	it("searches notes by body content and #tag queries", () => {
		const bodyHits = searchItems(corpus, "风扇噪音");

		expect(bodyHits).toHaveLength(1);
		expect(bodyHits[0]?.item.kind).toBe("note");
		expect(bodyHits[0]?.url).toBe("/notes#note-20261216-2314");
		expect(bodyHits[0]?.snippet).toContain("风扇噪音");

		const tagHits = searchItems(corpus, "#thinkpad");

		expect(tagHits).toHaveLength(1);
		expect(tagHits[0]?.item.kind).toBe("note");
	});
});
