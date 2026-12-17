export type ProjectCategory = "wayland" | "vue" | "tooling";

export interface FeaturedProject {
	id: "latchshot" | "language-tools" | "clerc" | "limn" | "relvi" | "firn";
	owner: string;
	name: string;
	description: string;
	language: string;
	category: ProjectCategory;
	url: string;
	postUrl?: string;
	wide?: boolean;
	stars: number;
	forks: number;
}

/**
 * Single source of truth for featured projects shown on both `/` and `/projects`.
 * In CI / production builds with GITHUB_TOKEN, live stars/forks refresh at build time.
 */
export const FEATURED_PROJECTS: FeaturedProject[] = [
	{
		id: "latchshot",
		owner: "so1ve",
		name: "latchshot",
		description: "Window-aware screenshot tool for Wayland.",
		language: "Rust",
		category: "wayland",
		url: "https://github.com/so1ve/latchshot",
		postUrl: "/writing/latchshot",
		wide: true,
		stars: 12,
		forks: 1,
	},
	{
		id: "language-tools",
		owner: "vuejs",
		name: "language-tools",
		description: "Vue SFC language tooling based on Volar.js.",
		language: "TypeScript",
		category: "vue",
		url: "https://github.com/vuejs/language-tools",
		postUrl: "/writing/1-develop-and-basics",
		stars: 6768,
		forks: 605,
	},
	{
		id: "clerc",
		owner: "clercjs",
		name: "clerc",
		description: "Type-safe CLI library for TypeScript.",
		language: "TypeScript",
		category: "tooling",
		url: "https://github.com/clercjs/clerc",
		postUrl: "/writing/hey-clerc",
		stars: 226,
		forks: 3,
	},
	{
		id: "limn",
		owner: "ekesti",
		name: "limn",
		description:
			"Fast, zero-dependency, synchronous lexical syntax highlighter.",
		language: "TypeScript",
		category: "tooling",
		url: "https://github.com/ekesti/limn",
		wide: true,
		stars: 102,
		forks: 4,
	},
	{
		id: "relvi",
		owner: "so1ve",
		name: "relvi",
		description: "Focused Wayland launcher in Rust.",
		language: "Rust",
		category: "wayland",
		url: "https://github.com/so1ve/relvi",
		stars: 3,
		forks: 1,
	},
	{
		id: "firn",
		owner: "so1ve",
		name: "firn",
		description: "Nix binary cache backed by GHCR and D1.",
		language: "TypeScript",
		category: "tooling",
		url: "https://github.com/so1ve/firn",
		postUrl: "/writing/firn",
		stars: 6,
		forks: 0,
	},
];

export interface ShelfItem {
	name: string;
	tag: string;
	note: string;
	url: string;
}

export const OTHER_WORK: ShelfItem[] = [
	{
		name: "vue-vine/vue-vine",
		tag: "Vue",
		note: "Another style of writing multiple Vue components inside a single TypeScript file.",
		url: "https://github.com/vue-vine/vue-vine",
	},
	{
		name: "so1ve/vue.ts",
		tag: "Vue",
		note: "Enhanced TypeScript support and compiler ergonomics for Vue.js.",
		url: "https://github.com/so1ve/vue.ts",
	},
	{
		name: "so1ve/nix-repin",
		tag: "Nix",
		note: "Automated Nix package update runner powered by per-package source.ts files.",
		url: "https://github.com/so1ve/nix-repin",
	},
	{
		name: "so1ve/gpui-markup",
		tag: "Rust",
		note: "Declarative markup macro for GPUI.",
		url: "https://github.com/so1ve/gpui-markup",
	},
	{
		name: "so1ve/textobject-hud.nvim",
		tag: "Neovim",
		note: "Subtle HUD displaying textobjects available around the cursor.",
		url: "https://github.com/so1ve/textobject-hud.nvim",
	},
];
