import { bindings, defineConfig } from "cf/config";

export default defineConfig({
	worker: {
		name: "mk1",
		compatibilityDate: "2026-12-17",
		compatibilityFlags: ["nodejs_compat"],
		entrypoint: "@astrojs/cloudflare/entrypoints/server",
		domains: ["mk1.io", "www.mk1.io", "so1ve.dev", "www.so1ve.dev"],
		assets: {
			notFoundHandling: "404-page",
			runWorkerFirst: ["/notes", "/notes/*", "/api/*"],
		},
		observability: {
			enabled: true,
			logs: {
				enabled: true,
				headSamplingRate: 1,
			},
			traces: {
				enabled: true,
				headSamplingRate: 0.1,
			},
		},
		env: {
			DB: bindings.d1({ name: "mk1-notes" }),
			IMG_BUCKET: bindings.r2({ name: "image" }),
			IMG_BASE_URL: bindings.text("https://img.mk1.io"),
			GITHUB_CLIENT_ID: bindings.text("Ov23liwf9w3ayrzrMQWT"),
			GITHUB_CLIENT_SECRET: bindings.secret(),
			SESSION_SECRET: bindings.secret(),
			TELEGRAM_WEBHOOK_SECRET: bindings.secret(),
			TELEGRAM_BOT_TOKEN: bindings.secret(),
			TELEGRAM_CHANNEL_ID: bindings.secret(),
			TELEGRAM_ADMIN_CHAT_ID: bindings.secret(),
			NOTES_API_TOKEN: bindings.secret(),
		},
	},
});
