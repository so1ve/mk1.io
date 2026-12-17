export interface HardwareItem {
	role: string;
	name: string;
	spec: string;
	img: string;
}

export interface ToolItem {
	name: string;
	role: string;
	url: string;
	iconKey:
		| "nixos"
		| "niri-wayland"
		| "ghostty"
		| "fish"
		| "neovim"
		| "incipit"
		| "chrome"
		| "latchshot";
}

export const HARDWARE: HardwareItem[] = [
	{
		role: "Laptop",
		name: "ThinkPad P14s Gen 5 AMD",
		spec: "Ryzen 7 PRO 8840HS / NixOS",
		img: "/images/uses/thinkpad-p14s.webp",
	},
	{
		role: "Display",
		name: "Dell P2723QE",
		spec: '27" 4K 60Hz / 90W USB-C Hub',
		img: "/images/uses/dell-p2723qe.webp",
	},
	{
		role: "Keyboard",
		name: "迈从 Mix 87",
		spec: "TKL / SOCD",
		img: "/images/uses/mchose-mix87.webp",
	},
	{
		role: "Mouse",
		name: "ATK 烈空 F1v2 大师版",
		spec: "39g / 16000 DPI",
		img: "/images/uses/atk-f1v2.webp",
	},
	{
		role: "Phone",
		name: "OnePlus 13",
		spec: "24GB / 1TB",
		img: "/images/uses/oneplus-13.webp",
	},
	{
		role: "Tablet",
		name: "OnePlus Pad Pro",
		spec: "8GB / 256GB",
		img: "/images/uses/oneplus-pad-pro.webp",
	},
];

export const DAILY_TOOLS: ToolItem[] = [
	{
		name: "NixOS",
		role: "OS",
		url: "https://nixos.org",
		iconKey: "nixos",
	},
	{
		name: "niri / Wayland",
		role: "Compositor",
		url: "https://github.com/YaLTeR/niri",
		iconKey: "niri-wayland",
	},
	{
		name: "Ghostty",
		role: "Terminal",
		url: "https://ghostty.org",
		iconKey: "ghostty",
	},
	{
		name: "Fish",
		role: "Shell",
		url: "https://fishshell.com",
		iconKey: "fish",
	},
	{
		name: "Neovim",
		role: "Editor",
		url: "https://neovim.io",
		iconKey: "neovim",
	},
	{
		name: "Incipit",
		role: "Writing",
		url: "https://incipit.ele.fm",
		iconKey: "incipit",
	},
	{
		name: "Chrome",
		role: "Browser",
		url: "https://www.google.com/chrome/",
		iconKey: "chrome",
	},
	{
		name: "Latchshot",
		role: "Capture",
		url: "https://github.com/so1ve/latchshot",
		iconKey: "latchshot",
	},
];
