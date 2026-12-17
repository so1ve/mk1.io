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
	{
		name: "so1ve/limn",
		tag: "Tooling",
		note: "An experimental syntax highlighter exploring a lighter tokenization pipeline.",
		url: "https://github.com/so1ve/limn",
	},
];

export interface FallbackPinnedProject {
	owner: string;
	name: string;
	description: string;
	language: string;
	stars: number;
	forks: number;
	url: string;
}

/**
 * Fallback data when building locally without GITHUB_TOKEN.
 * In CI / production builds with GITHUB_TOKEN, live GitHub pinned repos replace this.
 */
export const FALLBACK_PINNED: FallbackPinnedProject[] = [
	{
		owner: "vuejs",
		name: "language-tools",
		description: "High-performance Vue language tooling based on Volar.js.",
		language: "TypeScript",
		stars: 6800,
		forks: 589,
		url: "https://github.com/vuejs/language-tools",
	},
	{
		owner: "vue-vine",
		name: "vue-vine",
		description: "Another style of writing Vue components.",
		language: "TypeScript",
		stars: 1400,
		forks: 66,
		url: "https://github.com/vue-vine/vue-vine",
	},
	{
		owner: "clercjs",
		name: "clerc",
		description: "Full-featured CLI library for TypeScript.",
		language: "TypeScript",
		stars: 226,
		forks: 3,
		url: "https://github.com/clercjs/clerc",
	},
	{
		owner: "so1ve",
		name: "vue.ts",
		description: "Enhanced TypeScript support for Vue.js.",
		language: "TypeScript",
		stars: 112,
		forks: 5,
		url: "https://github.com/so1ve/vue.ts",
	},
	{
		owner: "so1ve",
		name: "latchshot",
		description: "Window-aware screenshot tool for Wayland.",
		language: "Rust",
		stars: 11,
		forks: 1,
		url: "https://github.com/so1ve/latchshot",
	},
	{
		owner: "so1ve",
		name: "relvi",
		description: "A focused launcher for Wayland.",
		language: "Rust",
		stars: 3,
		forks: 1,
		url: "https://github.com/so1ve/relvi",
	},
];
