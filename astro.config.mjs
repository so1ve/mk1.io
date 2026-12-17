import cloudflare from "@astrojs/cloudflare";
import { unified } from "@astrojs/markdown-remark";
import { defineConfig } from "astro/config";

import {
	rehypeSidenotes,
	rehypeTableWrap,
	remarkDevices,
	shikiCodeFrame,
} from "./src/lib/markdown";

export default defineConfig({
	site: "https://mk1.io",
	session: false,
	prefetch: {
		defaultStrategy: "hover",
	},
	adapter: cloudflare({
		imageService: "passthrough",
		prerenderEnvironment: "node",
	}),
	markdown: {
		processor: unified({
			remarkPlugins: [remarkDevices],
			rehypePlugins: [rehypeSidenotes, rehypeTableWrap],
		}),
		shikiConfig: {
			themes: {
				light: "vitesse-light",
				dark: "vitesse-dark",
			},
			defaultColor: false,
			langAlias: {
				asl: "c",
			},
			transformers: [shikiCodeFrame()],
		},
	},
});
