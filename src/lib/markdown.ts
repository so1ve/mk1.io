import type { Element, ElementContent, Root as HastRoot } from "hast";
import { toString as hastToString } from "hast-util-to-string";
import type { Code, Root as MdastRoot } from "mdast";
import { visit } from "unist-util-visit";
import { parse as parseYaml } from "yaml";

import { escapeHtml } from "./format";
import { languageIconSvg } from "./lang-icons";

interface DeviceItem {
	name: string;
	description?: string;
	image?: string;
	specs?: string[];
}

function escapeUrl(url: string): string {
	const trimmed = url.trim();
	if (/^(?:https?:|\/)/i.test(trimmed)) {
		return escapeHtml(trimmed);
	}

	return "";
}

/**
 * Renders ```devices YAML code fences (from migrated Inkcairn posts) into
 * clean cotton-monograph hardware cards.
 */
export const remarkDevices = () => (tree: MdastRoot) => {
	visit(tree, "code", (node: Code, index, parent) => {
		if (node.lang !== "devices" || index === undefined || !parent) {
			return;
		}
		const parsed = parseYaml(node.value) as DeviceItem[] | null;
		if (!Array.isArray(parsed) || parsed.length === 0) {
			return;
		}
		const cards = parsed
			.filter((d) => d && typeof d.name === "string" && d.name.trim())
			.map((device) => {
				const name = escapeHtml(device.name.trim());
				const img = device.image ? escapeUrl(device.image) : "";
				const desc = device.description?.trim()
					? `<p class="device-card-desc">${escapeHtml(device.description.trim())}</p>`
					: "";
				const specs =
					Array.isArray(device.specs) && device.specs.length > 0
						? `<p class="device-card-specs">${device.specs
								.map((s) => escapeHtml(String(s).trim()))
								.filter(Boolean)
								.join(" / ")}</p>`
						: "";
				const stage = img
					? `<div class="hw-stage"><img class="hw-img" src="${img}" alt="${name}" loading="lazy" decoding="async"></div>`
					: "";

				return `<li class="device-card">${stage}<div class="device-card-body"><h3 class="device-card-name">${name}</h3>${desc}${specs}</div></li>`;
			})
			.join("\n");

		parent.children[index] = {
			type: "html",
			value: `<ul class="device-list">${cards}</ul>`,
		};
	});
};

/**
 * Converts standard GFM footnotes ([^1]) into margin sidenotes matching the
 * Quiet Cotton Monograph reading layout (>=1240px margin, inline on smaller
 * screens).
 */
export const rehypeSidenotes = () => (tree: HastRoot) => {
	const definitions = new Map<string, ElementContent[]>();
	let footnotesSectionParent: {
		parent: HastRoot | Element;
		index: number;
	} | null = null;

	visit(tree, "element", (node: Element, index, parent) => {
		if (
			node.tagName === "section" &&
			(node.properties?.dataFootnotes !== undefined ||
				(Array.isArray(node.properties?.className) &&
					node.properties.className.includes("footnotes")))
		) {
			if (parent && index !== undefined) {
				footnotesSectionParent = {
					parent,
					index,
				};
			}
			visit(node, "element", (li: Element) => {
				if (li.tagName !== "li" || typeof li.properties?.id !== "string") {
					return;
				}
				const id = li.properties.id;
				const content: ElementContent[] = [];
				for (const child of li.children) {
					if (child.type === "element" && child.tagName === "p") {
						for (const inner of child.children) {
							if (
								inner.type === "element" &&
								inner.tagName === "a" &&
								inner.properties?.dataFootnoteBackref !== undefined
							) {
								continue;
							}
							content.push(inner);
						}
					} else {
						content.push(child);
					}
				}
				definitions.set(id, content);
			});
		}
	});

	if (definitions.size === 0) {
		return;
	}

	let counter = 0;
	const usedIds = new Set<string>();

	visit(tree, "element", (node: Element) => {
		if (node.tagName !== "p") {
			return;
		}
		const insertedNotes: Element[] = [];
		for (let i = 0; i < node.children.length; i++) {
			const child = node.children[i];
			if (child?.type !== "element" || child.tagName !== "sup") {
				continue;
			}
			const link = child.children.find(
				(c): c is Element => c.type === "element" && c.tagName === "a",
			);
			const href =
				typeof link?.properties?.href === "string" ? link.properties.href : "";
			if (!href.startsWith("#")) {
				continue;
			}
			const defId = href.slice(1);
			const defNodes = definitions.get(defId);
			if (!defNodes) {
				continue;
			}
			counter += 1;
			usedIds.add(defId);
			node.children[i] = {
				type: "element",
				tagName: "sup",
				properties: { className: ["sn-ref"] },
				children: [{ type: "text", value: String(counter) }],
			};
			insertedNotes.push({
				type: "element",
				tagName: "span",
				properties: { className: ["sidenote"] },
				children: [
					{
						type: "element",
						tagName: "span",
						properties: { className: ["sidenote-num"] },
						children: [{ type: "text", value: String(counter) }],
					},
					...defNodes,
				],
			});
		}
		if (insertedNotes.length > 0) {
			const existing = Array.isArray(node.properties?.className)
				? node.properties.className
				: [];
			node.properties = {
				...node.properties,
				className: [...existing, "sidenote-anchor"],
			};
			node.children.push(...insertedNotes);
		}
	});

	if (footnotesSectionParent && usedIds.size === definitions.size) {
		const { parent, index } = footnotesSectionParent as {
			parent: HastRoot | Element;
			index: number;
		};
		parent.children.splice(index, 1);
	}
};

/**
 * Wraps Markdown tables in a horizontally scrollable container so wide tables
 * never push narrow viewports past the viewport width.
 */
export const rehypeTableWrap = () => (tree: HastRoot) => {
	visit(tree, "element", (node: Element, index, parent) => {
		if (node.tagName !== "table" || index === undefined || !parent) {
			return;
		}
		if (
			parent.type === "element" &&
			Array.isArray(parent.properties?.className) &&
			parent.properties.className.includes("table-wrap")
		) {
			return;
		}
		parent.children[index] = {
			type: "element",
			tagName: "div",
			properties: { className: ["table-wrap"] },
			children: [node],
		};
	});
};

interface FenceMeta {
	title?: string;
}

export function parseCodeMeta(meta: string | undefined): FenceMeta {
	if (!meta) {
		return {};
	}
	let title: string | undefined;

	const titleMatch = meta.match(/title=(?:"([^"]+)"|'([^']+)'|(\S+))/);
	if (titleMatch) {
		title = titleMatch[1] ?? titleMatch[2] ?? titleMatch[3];
	}

	const cleaned = meta.replace(/title=(?:"[^"]+"|'[^']+'|\S+)/g, "").trim();
	for (const token of cleaned.split(/[\s,]+/).filter(Boolean)) {
		if (
			token === "collapse" ||
			token === "collapsible" ||
			token === "twoslash" ||
			token === "diff"
		) {
			continue;
		}
		title ??= token;
	}

	return { title };
}

const COPY_BUTTON_CHILDREN: ElementContent[] = [
	{
		type: "element",
		tagName: "svg",
		properties: {
			className: ["copy-icon"],
			viewBox: "0 0 16 16",
			ariaHidden: "true",
		},
		children: [
			{
				type: "element",
				tagName: "g",
				properties: { transform: "translate(1 1)" },
				children: [
					{
						type: "element",
						tagName: "rect",
						properties: { x: "5", y: "5", width: "8", height: "8", rx: "1" },
						children: [],
					},
					{
						type: "element",
						tagName: "path",
						properties: {
							d: "M3 11H2a1 1 0 0 1-1-1V2a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v1",
						},
						children: [],
					},
				],
			},
		],
	},
	{
		type: "element",
		tagName: "svg",
		properties: {
			className: ["copy-success"],
			viewBox: "0 0 16 16",
			ariaHidden: "true",
		},
		children: [
			{
				type: "element",
				tagName: "path",
				properties: { d: "m2.5 8 3 3 8-8" },
				children: [],
			},
		],
	},
];

function svgStringToHast(svg: string): Element {
	const classMatch = svg.match(/class="([^"]+)"/);
	const viewBoxMatch = svg.match(/viewBox="([^"]+)"/);
	const inner = svg.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");
	const children: Element[] = [];
	const tagRegex = /<(path|rect|ellipse|circle) ([^>]+?)\/?>(?:<\/\1>)?/g;
	for (const match of inner.matchAll(tagRegex)) {
		const tagName = match[1];
		const attrs = match[2];
		const properties: Record<string, string> = {};
		for (const attr of attrs.matchAll(/([\w-]+)="([^"]*)"/g)) {
			properties[attr[1]] = attr[2]!;
		}
		children.push({ type: "element", tagName, properties, children: [] });
	}

	return {
		type: "element",
		tagName: "svg",
		properties: {
			className: (classMatch?.[1] ?? "code-lang-icon").split(" "),
			viewBox: viewBoxMatch?.[1] ?? "0 0 24 24",
			ariaHidden: "true",
		},
		children,
	};
}

/**
 * Shiki transformer that decorates every code block with the monograph header
 * (language SVG icon + filename/language label) and copy button.
 */
export const shikiCodeFrame = () => ({
	name: "mk1-code-frame",
	pre(
		this: { options: { lang?: string; meta?: { __raw?: string } } },
		node: Element,
	) {
		const lang =
			this.options.lang && this.options.lang.length > 0
				? this.options.lang
				: "text";
		const rawMeta = this.options.meta?.__raw;
		const { title } = parseCodeMeta(rawMeta);
		const label = title && title.length > 0 ? title : lang;

		node.properties = {
			...node.properties,
			dataLanguage: lang,
		};
		// Remove inline Shiki background so our cotton/charcoal var(--code-bg) rules cleanly
		if (typeof node.properties.style === "string") {
			node.properties.style = node.properties.style
				.replace(/background-color:[^;]+;?/g, "")
				.trim();
		}

		const headerChildren: ElementContent[] = [
			{
				type: "element",
				tagName: "span",
				properties: { className: ["code-lang"], ariaHidden: "true" },
				children: [
					svgStringToHast(languageIconSvg(lang)),
					{ type: "text", value: label },
				],
			},
			{
				type: "element",
				tagName: "button",
				properties: {
					className: ["copy-code"],
					type: "button",
					ariaLabel: "Copy code",
					title: "Copy code",
				},
				children: COPY_BUTTON_CHILDREN,
			},
		];

		node.children = [...headerChildren, ...node.children];
	},
	code(node: Element) {
		node.children = node.children.filter(
			(child) => !(child.type === "text" && child.value === "\n"),
		);
	},
	line(
		this: { options: { lang?: string; meta?: { __raw?: string } } },
		node: Element,
	) {
		const existing = Array.isArray(node.properties?.className)
			? node.properties.className
			: [];
		const classes = [...existing.filter((c) => c !== "line"), "code-line"];
		const lang = this.options.lang?.toLowerCase();
		const rawMeta = this.options.meta?.__raw ?? "";
		const isDiff = lang === "diff" || /\bdiff\b/.test(rawMeta);
		if (isDiff) {
			const text = hastToString(node);
			if (text.startsWith("+") && !text.startsWith("+++")) {
				classes.push("is-diff-add");
			} else if (text.startsWith("-") && !text.startsWith("---")) {
				classes.push("is-diff-del");
			}
		}
		node.properties = {
			...node.properties,
			className: classes,
		};
	},
});
