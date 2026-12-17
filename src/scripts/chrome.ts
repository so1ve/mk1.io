import { escapeHtml } from "../lib/format";
import type { SearchHit, SearchItem } from "../lib/search";
import { parseSearchTerms, searchItems } from "../lib/search";

interface TransitionPreparationEvent extends Event {
	from: URL;
	to: URL;
}

interface TransitionBeforeSwapEvent extends Event {
	newDocument: Document;
}

function normalizePath(pathname: string): string {
	const trimmed = pathname.replace(/\/+$/, "");

	return trimmed || "/";
}

export function syncSlidingRail(
	container: HTMLElement | null,
	activeSelector: string,
	options: { animate?: boolean; yOffset?: number } = {},
) {
	if (!container) {
		return;
	}
	let indicator = container.querySelector<HTMLElement>(
		":scope > .rail-indicator",
	);
	if (!indicator) {
		indicator = document.createElement("span");
		indicator.className = "rail-indicator";
		indicator.setAttribute("aria-hidden", "true");
		container.appendChild(indicator);
	}

	const active = container.querySelector<HTMLElement>(activeSelector);
	if (!active) {
		indicator.style.opacity = "0";
		container.classList.add("has-rail");

		return;
	}

	const cRect = container.getBoundingClientRect();
	const aRect = active.getBoundingClientRect();
	const x = aRect.left - cRect.left + container.scrollLeft;
	const w = aRect.width;
	const y =
		aRect.bottom -
		cRect.top +
		container.scrollTop -
		1.5 +
		(options.yOffset ?? 0);

	const wasVisible = indicator.style.opacity === "1";
	const animate = options.animate !== false;

	if (!animate || !wasVisible) {
		indicator.classList.remove("is-animated");
		if (!animate) {
			indicator.style.width = `${w}px`;
			indicator.style.transform = `translate3d(${x}px, ${y}px, 0)`;
			indicator.style.opacity = "1";
			container.classList.add("has-rail");
			void indicator.offsetWidth;
			indicator.classList.add("is-animated");

			return;
		}
		indicator.style.width = "0px";
		indicator.style.transform = `translate3d(${x + w / 2}px, ${y}px, 0)`;
		void indicator.offsetWidth;
		indicator.classList.add("is-animated");
	}

	indicator.style.width = `${w}px`;
	indicator.style.transform = `translate3d(${x}px, ${y}px, 0)`;
	indicator.style.opacity = "1";
	container.classList.add("has-rail");
}

export function onPageLoad(setup: (signal: AbortSignal) => void) {
	let controller: AbortController | null = null;

	function cleanup() {
		controller?.abort();
		controller = null;
	}

	function run() {
		cleanup();
		controller = new AbortController();
		setup(controller.signal);
	}

	document.addEventListener("astro:page-load", run);
	document.addEventListener("astro:before-swap", cleanup);
}

export function hash2(
	x: number,
	y: number,
	period: number,
	seed: number,
): number {
	const ix = ((x % period) + period) % period;
	const iy = ((y % period) + period) % period;
	let n = (ix * 374_761_393 + iy * 668_265_263 + seed * 1_442_695_041) | 0;
	n = (n ^ (n >>> 13)) * 1_274_126_177;

	return ((n ^ (n >>> 16)) >>> 0) / 4_294_967_296;
}

function smoothNoise(
	x: number,
	y: number,
	period: number,
	seed: number,
): number {
	const x0 = Math.floor(x);
	const y0 = Math.floor(y);
	const fx = x - x0;
	const fy = y - y0;
	const ux = fx * fx * (3 - 2 * fx);
	const uy = fy * fy * (3 - 2 * fy);
	const a = hash2(x0, y0, period, seed);
	const b = hash2(x0 + 1, y0, period, seed);
	const c = hash2(x0, y0 + 1, period, seed);
	const d = hash2(x0 + 1, y0 + 1, period, seed);

	return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy;
}

export function renderCoverField() {
	const canvas = document.querySelector<HTMLCanvasElement>("#cover-field");
	if (!canvas) {
		return;
	}
	const rect = canvas.getBoundingClientRect();
	const dpr = Math.min(2, window.devicePixelRatio || 1);
	const W = Math.max(400, Math.round(rect.width || 832));
	const H = Math.max(260, Math.round(rect.height || 320));
	canvas.width = W * dpr;
	canvas.height = H * dpr;
	const ctx = canvas.getContext("2d");
	if (!ctx) {
		return;
	}
	ctx.scale(dpr, dpr);
	ctx.clearRect(0, 0, W, H);

	const dark = document.documentElement.dataset.theme === "dark";
	const step = 9;
	for (let y = step / 2; y < H; y += step) {
		for (let x = step / 2; x < W; x += step) {
			const nx = x / W;
			const ny = y / H;
			const bias = Math.max(0, nx * 0.92 + (1 - ny) * 0.34 - 0.26);
			if (bias <= 0.01) {
				continue;
			}

			const wave =
				smoothNoise(nx * 2.4, ny * 2, 16, 701) * 0.54 +
				smoothNoise(nx * 5.2, ny * 4.4, 32, 811) * 0.3 +
				smoothNoise(nx * 11, ny * 9, 64, 919) * 0.16;

			const field = Math.max(0, wave - 0.32) * bias ** 1.15 * 1.9;
			if (field < 0.04) {
				continue;
			}

			const pick = hash2(Math.round(x), Math.round(y), 997, 613);
			if (pick > field * 1.5 + 0.06) {
				continue;
			}

			const isPine = pick < 0.32 && field > 0.18;
			const r = 0.6 + Math.min(1.45, field * 1.4);
			const alpha = Math.min(
				dark ? 0.34 : 0.36,
				0.055 + field * (dark ? 0.3 : 0.34),
			);

			ctx.fillStyle = isPine
				? dark
					? `rgba(127, 181, 158, ${alpha.toFixed(3)})`
					: `rgba(37, 83, 70, ${alpha.toFixed(3)})`
				: dark
					? `rgba(218, 214, 204, ${(alpha * 0.72).toFixed(3)})`
					: `rgba(42, 40, 35, ${(alpha * 0.68).toFixed(3)})`;
			ctx.beginPath();
			ctx.arc(x, y, r, 0, Math.PI * 2);
			ctx.fill();
		}
	}
}

type ThemeMode = "system" | "light" | "dark";

const THEME_LABELS: Record<ThemeMode, string> = {
	system: "System",
	light: "Light",
	dark: "Dark",
};

function initChrome() {
	const darkMq = window.matchMedia("(prefers-color-scheme: dark)");

	const systemTheme = (): "light" | "dark" =>
		darkMq.matches ? "dark" : "light";

	function currentThemeMode(): ThemeMode {
		const raw = document.documentElement.dataset.themeMode;

		return raw === "light" || raw === "dark" ? raw : "system";
	}

	function nextThemeMode(mode: ThemeMode): ThemeMode {
		const sys = systemTheme();
		const opp: "light" | "dark" = sys === "dark" ? "light" : "dark";
		if (mode === "system") {
			return opp;
		}
		if (mode === opp) {
			return sys;
		}

		return "system";
	}

	function syncThemeButton() {
		const btn = document.querySelector<HTMLButtonElement>("#util-theme");
		if (!btn) {
			return;
		}
		const mode = currentThemeMode();
		const next = nextThemeMode(mode);
		const label = `Theme: ${THEME_LABELS[mode]} (click for ${THEME_LABELS[next]})`;
		btn.title = label;
		btn.setAttribute("aria-label", label);
	}

	function applyThemeMode(mode: ThemeMode, persist = true) {
		const resolved = mode === "system" ? systemTheme() : mode;
		document.documentElement.dataset.themeMode = mode;
		document.documentElement.dataset.theme = resolved;
		if (persist) {
			try {
				if (mode === "system") {
					localStorage.removeItem("mk-theme");
				} else {
					localStorage.setItem("mk-theme", mode);
				}
			} catch {}
		}
		syncThemeButton();
		renderCoverField();
		window.dispatchEvent(
			new CustomEvent("mk-theme-change", { detail: resolved }),
		);
	}

	darkMq.addEventListener("change", () => {
		if (currentThemeMode() === "system") {
			applyThemeMode("system", false);
		} else {
			syncThemeButton();
		}
	});

	function clearNotesRailNames(root: ParentNode = document) {
		for (const el of root.querySelectorAll<HTMLElement>("[data-notes-rail]")) {
			el.style.viewTransitionName = "";
		}
	}

	let pendingNotesRail = false;
	let brandObserver: IntersectionObserver | null = null;

	function disconnectBrandObserver() {
		brandObserver?.disconnect();
		brandObserver = null;
	}

	function syncBrandAvatar() {
		disconnectBrandObserver();
		const brand = document.querySelector<HTMLElement>(".brand-btn");
		if (!brand) {
			return;
		}
		const portrait = document.querySelector<HTMLElement>(
			".cover-avatar, .portrait-img",
		);
		if (!portrait) {
			brand.dataset.brandAvatar = "visible";

			return;
		}
		const headerHeight =
			document.querySelector<HTMLElement>(".mk-header")?.offsetHeight ?? 50;
		const isPortraitVisible = () =>
			portrait.getBoundingClientRect().bottom > headerHeight;
		brand.dataset.brandAvatar = isPortraitVisible() ? "hidden" : "visible";

		brandObserver = new IntersectionObserver(
			(entries) => {
				const entry = entries[0];
				if (!entry) {
					return;
				}
				brand.dataset.brandAvatar = entry.isIntersecting ? "hidden" : "visible";
			},
			{ rootMargin: `-${headerHeight}px 0px 0px 0px`, threshold: 0 },
		);
		brandObserver.observe(portrait);
	}

	document.addEventListener("astro:before-preparation", (rawEvent) => {
		const event = rawEvent as TransitionPreparationEvent;
		for (const id of ["#search-modal", "#lightbox"]) {
			const dialog = document.querySelector<HTMLDialogElement>(id);
			if (dialog?.open) {
				dialog.close();
			}
		}

		clearNotesRailNames();
		pendingNotesRail = false;

		if (
			normalizePath(event.from.pathname) === "/notes" &&
			normalizePath(event.to.pathname) === "/notes"
		) {
			const rail = document.querySelector<HTMLElement>("[data-notes-rail]");
			if (rail) {
				rail.style.viewTransitionName = "notes-tag-rail";
				pendingNotesRail = true;
			}
		}
	});

	document.addEventListener("astro:before-swap", (rawEvent) => {
		disconnectBrandObserver();
		const event = rawEvent as TransitionBeforeSwapEvent;
		event.newDocument.documentElement.dataset.theme =
			document.documentElement.dataset.theme ?? "light";
		event.newDocument.documentElement.dataset.themeMode =
			document.documentElement.dataset.themeMode ?? "system";

		if (pendingNotesRail) {
			const nextRail =
				event.newDocument.querySelector<HTMLElement>("[data-notes-rail]");
			if (nextRail) {
				nextRail.style.viewTransitionName = "notes-tag-rail";
			}
		}
	});

	function syncMarginUtils() {
		const discRoot = document.querySelector<HTMLElement>(
			"[data-discussion-root]",
		);
		const utilAnnot = document.querySelector<HTMLButtonElement>("#util-annot");
		const utilAnnotCount =
			document.querySelector<HTMLElement>("#util-annot-count");
		const utilComments =
			document.querySelector<HTMLButtonElement>("#util-comments");
		const utilCommentsCount = document.querySelector<HTMLElement>(
			"#util-comments-count",
		);

		const hasDiscussion = Boolean(discRoot);
		const isAnnotatable = discRoot?.dataset.annotatable === "true";

		if (utilAnnot) {
			utilAnnot.hidden = !isAnnotatable;
			utilAnnot.classList.remove("is-active");
			utilAnnot.setAttribute("aria-pressed", "false");
		}
		if (utilAnnotCount && !isAnnotatable) {
			utilAnnotCount.hidden = true;
			utilAnnotCount.textContent = "";
		}
		if (utilComments) {
			utilComments.hidden = !hasDiscussion;
		}
		if (utilCommentsCount && !hasDiscussion) {
			utilCommentsCount.hidden = true;
			utilCommentsCount.textContent = "";
		}
	}

	document.addEventListener("astro:page-load", () => {
		pendingNotesRail = false;
		clearNotesRailNames();
		renderCoverField();
		syncThemeButton();
		syncMarginUtils();
		syncBrandAvatar();
	});

	window.addEventListener("resize", () => {
		renderCoverField();
	});

	document.querySelector("#util-comments")?.addEventListener("click", () => {
		document
			.querySelector("#comments")
			?.scrollIntoView({ behavior: "smooth", block: "start" });
	});

	document.querySelector("#util-theme")?.addEventListener("click", () => {
		applyThemeMode(nextThemeMode(currentThemeMode()));
	});

	document.querySelector("#util-top")?.addEventListener("click", () => {
		window.scrollTo({ top: 0, behavior: "smooth" });
	});

	// Unified image lightbox with physical spring FLIP zoom from source image
	const lightbox = document.querySelector<HTMLDialogElement>("#lightbox");
	const lightboxBackdrop =
		document.querySelector<HTMLElement>("#lightbox-backdrop");
	const lightboxImg = document.querySelector<HTMLImageElement>("#lightbox-img");
	const lightboxCaption =
		document.querySelector<HTMLElement>("#lightbox-caption");

	interface LightboxItem {
		src: string;
		alt: string;
		sourceEl?: HTMLImageElement;
	}

	const SPRING_OPEN =
		"linear(0, 0.0485, 0.1613, 0.3015, 0.4451, 0.578, 0.6928, 0.7868, 0.8604, 0.9156, 0.9552, 0.9822, 0.9995, 1.0096, 1.0146, 1.0162, 1.0157, 1.014, 1.0118, 1.0094, 1.0072, 1.0053, 1.0037, 1.0025, 1)";
	const SPRING_CLOSE =
		"linear(0, 0.0397, 0.1311, 0.2444, 0.3615, 0.4724, 0.5717, 0.6575, 0.7296, 0.7889, 0.837, 0.8753, 0.9054, 0.9289, 0.947, 0.9608, 0.9713, 0.9791, 0.985, 0.9893, 1)";
	const SHADOW_REST = "0 2px 8px rgb(0 0 0 / 0.08)";
	const SHADOW_LIFT = "0 28px 72px rgb(0 0 0 / 0.48)";

	let gallery: LightboxItem[] = [];
	let galleryIdx = 0;
	let lightboxClosing = false;
	let activeAnims: Animation[] = [];

	const prefersReducedMotion = () =>
		window.matchMedia("(prefers-reduced-motion: reduce)").matches;

	function cancelLightboxAnims() {
		for (const anim of activeAnims) {
			anim.cancel();
		}
		activeAnims = [];
	}

	function isInViewport(el: HTMLElement | undefined): el is HTMLElement {
		if (!el?.isConnected) {
			return false;
		}
		const r = el.getBoundingClientRect();

		return (
			r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight
		);
	}

	function flipFrame(from: DOMRect, to: DOMRect, sourceEl?: HTMLElement) {
		const dx = from.left + from.width / 2 - (to.left + to.width / 2);
		const dy = from.top + from.height / 2 - (to.top + to.height / 2);
		const scaleX = from.width / to.width;
		const scaleY = from.height / to.height;
		const scale = Math.max(scaleX, scaleY);
		const insetX = Math.max(0, (to.width - from.width / scale) / 2);
		const insetY = Math.max(0, (to.height - from.height / scale) / 2);
		const transform = `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;

		if (insetX < 0.5 && insetY < 0.5) {
			return { transform, cropped: false, clipPath: "" };
		}
		const rawRadius = sourceEl
			? Number.parseFloat(getComputedStyle(sourceEl).borderRadius) || 0
			: 0;
		const round = (rawRadius / scale).toFixed(2);

		return {
			transform,
			cropped: true,
			clipPath: `inset(${insetY.toFixed(2)}px ${insetX.toFixed(2)}px round ${round}px)`,
		};
	}

	function clearLightbox() {
		cancelLightboxAnims();
		if (lightboxImg) {
			lightboxImg.removeAttribute("src");
			lightboxImg.alt = "";
		}
		if (lightboxCaption) {
			lightboxCaption.textContent = "";
			lightboxCaption.hidden = true;
		}
		gallery = [];
		galleryIdx = 0;
	}

	function showLightboxItem(idx: number, direction = 0) {
		if (!lightboxImg || gallery.length === 0) {
			return;
		}
		galleryIdx = ((idx % gallery.length) + gallery.length) % gallery.length;
		const item = gallery[galleryIdx];
		lightboxImg.src = item.src;
		lightboxImg.alt = item.alt;
		if (lightboxCaption) {
			const text = item.alt.trim();
			lightboxCaption.textContent = text;
			lightboxCaption.hidden = !text;
		}
		if (direction !== 0 && !prefersReducedMotion()) {
			cancelLightboxAnims();
			const anim = lightboxImg.animate(
				[
					{
						opacity: 0.35,
						transform: `translate3d(${direction * 22}px, 0, 0) scale(0.985)`,
					},
					{ opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
				],
				{ duration: 200, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
			);
			activeAnims = [anim];
		}
	}

	async function openLightbox(items: LightboxItem[], startIdx: number) {
		if (!lightbox || !lightboxImg || items.length === 0) {
			return;
		}
		const dialogEl = lightbox;
		const imgEl = lightboxImg;

		cancelLightboxAnims();
		lightboxClosing = false;
		gallery = items;
		showLightboxItem(startIdx);

		if (!imgEl.complete) {
			await imgEl.decode().catch(() => {});
		}

		const sourceEl = gallery[galleryIdx]?.sourceEl;
		const fromRect = isInViewport(sourceEl)
			? sourceEl.getBoundingClientRect()
			: null;

		if (!dialogEl.open) {
			dialogEl.showModal();
		}

		if (prefersReducedMotion()) {
			return;
		}

		const toRect = imgEl.getBoundingClientRect();
		const anims: Animation[] = [];

		if (lightboxBackdrop) {
			anims.push(
				lightboxBackdrop.animate([{ opacity: 0 }, { opacity: 1 }], {
					duration: 260,
					easing: "cubic-bezier(0.22, 1, 0.36, 1)",
				}),
			);
		}

		if (fromRect && toRect.width > 0 && toRect.height > 0) {
			const start = flipFrame(fromRect, toRect, sourceEl);
			const fromKey: Keyframe = start.cropped
				? {
						transform: start.transform,
						clipPath: start.clipPath,
						boxShadow: SHADOW_REST,
					}
				: { transform: start.transform, boxShadow: SHADOW_REST };
			const toKey: Keyframe = start.cropped
				? {
						transform: "translate3d(0, 0, 0) scale(1)",
						clipPath: "inset(0px 0px round 3px)",
						boxShadow: SHADOW_LIFT,
					}
				: {
						transform: "translate3d(0, 0, 0) scale(1)",
						boxShadow: SHADOW_LIFT,
					};
			anims.push(
				imgEl.animate([fromKey, toKey], {
					duration: 420,
					easing: SPRING_OPEN,
				}),
			);
		} else {
			anims.push(
				imgEl.animate(
					[
						{ opacity: 0, transform: "scale(0.94)" },
						{ opacity: 1, transform: "scale(1)" },
					],
					{ duration: 260, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
				),
			);
		}

		if (lightboxCaption && !lightboxCaption.hidden) {
			anims.push(
				lightboxCaption.animate(
					[
						{ opacity: 0, transform: "translate3d(0, 6px, 0)" },
						{ opacity: 1, transform: "translate3d(0, 0, 0)" },
					],
					{
						duration: 220,
						delay: 90,
						easing: "cubic-bezier(0.22, 1, 0.36, 1)",
						fill: "backwards",
					},
				),
			);
		}

		activeAnims = anims;
		await Promise.allSettled(anims.map((a) => a.finished));
		if (activeAnims === anims) {
			activeAnims = [];
		}
	}

	async function closeLightbox() {
		if (!lightbox?.open || !lightboxImg || lightboxClosing) {
			return;
		}
		const dialogEl = lightbox;
		const imgEl = lightboxImg;

		if (prefersReducedMotion()) {
			dialogEl.close();
			clearLightbox();

			return;
		}

		lightboxClosing = true;
		const liveImgRect = imgEl.getBoundingClientRect();
		const liveBackdropOpacity = lightboxBackdrop
			? Number(getComputedStyle(lightboxBackdrop).opacity) || 1
			: 1;
		const target = gallery[galleryIdx]?.sourceEl;

		cancelLightboxAnims();

		const restRect = imgEl.getBoundingClientRect();
		const destRect = isInViewport(target)
			? target.getBoundingClientRect()
			: null;
		const anims: Animation[] = [];

		if (lightboxBackdrop) {
			anims.push(
				lightboxBackdrop.animate(
					[{ opacity: liveBackdropOpacity }, { opacity: 0 }],
					{
						duration: 240,
						easing: "cubic-bezier(0.32, 0.72, 0, 1)",
						fill: "forwards",
					},
				),
			);
		}

		if (lightboxCaption && !lightboxCaption.hidden) {
			anims.push(
				lightboxCaption.animate(
					[
						{ opacity: 1, transform: "translate3d(0, 0, 0)" },
						{ opacity: 0, transform: "translate3d(0, 4px, 0)" },
					],
					{ duration: 110, easing: "ease-out", fill: "forwards" },
				),
			);
		}

		if (destRect && restRect.width > 0 && restRect.height > 0) {
			const start = flipFrame(liveImgRect, restRect);
			const end = flipFrame(destRect, restRect, target);
			const fromKey: Keyframe = end.cropped
				? {
						transform: start.transform,
						clipPath: "inset(0px 0px round 3px)",
						boxShadow: SHADOW_LIFT,
					}
				: { transform: start.transform, boxShadow: SHADOW_LIFT };
			const toKey: Keyframe = end.cropped
				? {
						transform: end.transform,
						clipPath: end.clipPath,
						boxShadow: SHADOW_REST,
					}
				: { transform: end.transform, boxShadow: SHADOW_REST };
			anims.push(
				imgEl.animate([fromKey, toKey], {
					duration: 290,
					easing: SPRING_CLOSE,
					fill: "forwards",
				}),
			);
		} else {
			anims.push(
				imgEl.animate(
					[
						{ opacity: 1, transform: "scale(1)" },
						{ opacity: 0, transform: "scale(0.94)" },
					],
					{
						duration: 180,
						easing: "cubic-bezier(0.32, 0.72, 0, 1)",
						fill: "forwards",
					},
				),
			);
		}

		activeAnims = anims;
		try {
			await Promise.allSettled(anims.map((a) => a.finished));
		} finally {
			dialogEl.close();
			clearLightbox();
			lightboxClosing = false;
		}
	}

	if (lightbox && lightboxImg) {
		const dialogEl = lightbox;

		dialogEl.addEventListener("click", (event) => {
			if (event.target !== lightboxCaption) {
				void closeLightbox();
			}
		});

		dialogEl.addEventListener(
			"wheel",
			(event) => {
				if (dialogEl.open && Math.abs(event.deltaY) >= 18) {
					void closeLightbox();
				}
			},
			{ passive: true },
		);

		dialogEl.addEventListener("cancel", (event) => {
			event.preventDefault();
			void closeLightbox();
		});

		dialogEl.addEventListener("close", () => {
			if (!lightboxClosing) {
				clearLightbox();
			}
		});

		document.addEventListener("keydown", (event) => {
			if (!dialogEl.open || gallery.length < 2 || lightboxClosing) {
				return;
			}
			if (event.key === "ArrowRight") {
				event.preventDefault();
				showLightboxItem(galleryIdx + 1, 1);
			} else if (event.key === "ArrowLeft") {
				event.preventDefault();
				showLightboxItem(galleryIdx - 1, -1);
			}
		});
	}

	// Code copy, lightbox triggers, and delegated search triggers
	document.addEventListener("click", async (event) => {
		const target = event.target as HTMLElement | null;

		const openTrigger = target?.closest<HTMLElement>("[data-open-search]");
		if (openTrigger) {
			void openSearch(openTrigger);

			return;
		}

		const shotBtn = target?.closest<HTMLButtonElement>("[data-zoom-src]");
		if (shotBtn) {
			const group = shotBtn.closest(".note-media");
			const buttons = group
				? [...group.querySelectorAll<HTMLButtonElement>("[data-zoom-src]")]
				: [shotBtn];
			const items = buttons
				.map((btn) => ({
					src: btn.dataset.zoomSrc ?? "",
					alt: btn.dataset.zoomAlt ?? "",
					sourceEl: btn.querySelector<HTMLImageElement>("img") ?? undefined,
				}))
				.filter((item) => item.src);
			const startIdx = Math.max(0, buttons.indexOf(shotBtn));
			void openLightbox(items, startIdx);

			return;
		}

		const proseImg = target?.closest<HTMLImageElement>(".prose img");
		if (
			proseImg &&
			!proseImg.closest("a, .inline-annot-slip") &&
			!(proseImg.complete && proseImg.naturalWidth === 0)
		) {
			const scope = proseImg.closest(".prose");
			const imgs = (
				scope
					? [...scope.querySelectorAll<HTMLImageElement>("img")]
					: [proseImg]
			).filter(
				(img) =>
					!img.closest("a, .inline-annot-slip") &&
					!(img.complete && img.naturalWidth === 0),
			);
			const items = imgs
				.map((img) => ({
					src: img.currentSrc || img.src,
					alt: img.alt,
					sourceEl: img,
				}))
				.filter((item) => item.src);
			const startIdx = Math.max(0, imgs.indexOf(proseImg));
			void openLightbox(items, startIdx);

			return;
		}

		const copyBtn = target?.closest<HTMLButtonElement>(".copy-code");
		if (copyBtn) {
			const raw = copyBtn.dataset.copyRaw;
			let text = raw ?? "";
			if (!raw) {
				const lines = copyBtn.parentElement?.querySelectorAll(".code-line");
				text =
					lines && lines.length > 0
						? [...lines].map((l) => l.textContent ?? "").join("\n")
						: (copyBtn.parentElement?.querySelector("code")?.textContent ?? "");
			}
			try {
				await navigator.clipboard.writeText(text);
			} catch {}
			copyBtn.dataset.copied = "";
			window.setTimeout(() => delete copyBtn.dataset.copied, 1200);
		}
	});

	// Search modal (lazy-fetches /search.json and /api/notes on first open)
	const modal = document.querySelector<HTMLDialogElement>("#search-modal");
	const input = document.querySelector<HTMLInputElement>("#search-input");
	const clearBtn = document.querySelector<HTMLButtonElement>("#clear-search");
	const status = document.querySelector<HTMLElement>("#search-status");
	const results = document.querySelector<HTMLElement>("#search-results");

	let staticItems: SearchItem[] | null = null;
	let noteItems: SearchItem[] | null = null;
	let loading: Promise<void> | null = null;
	let activeIndex = 0;

	const getCorpus = (): SearchItem[] => [
		...(staticItems ?? []),
		...(noteItems ?? []),
	];

	async function fetchSearchEndpoint(url: string): Promise<SearchItem[]> {
		try {
			const res = await fetch(url);
			if (!res.ok) {
				return [];
			}
			const data: unknown = await res.json();

			return Array.isArray(data) ? (data as SearchItem[]) : [];
		} catch {
			return [];
		}
	}

	function ensureCorpusLoaded(): Promise<void> {
		if (staticItems && noteItems) {
			return Promise.resolve();
		}
		loading ??= Promise.all([
			fetchSearchEndpoint("/search.json").then((items) => {
				staticItems = items;
				if (modal?.open && input) {
					renderSearch(input.value);
				}
			}),
			fetchSearchEndpoint("/api/notes").then((items) => {
				noteItems = items;
				if (modal?.open && input && input.value.trim().length > 0) {
					renderSearch(input.value);
				}
			}),
		]).then(() => {});

		return loading;
	}

	function setActiveHit(nextIndex: number, scroll = true) {
		if (!results) {
			return;
		}
		const hits = [
			...results.querySelectorAll<HTMLAnchorElement>(".search-hit"),
		];
		if (hits.length === 0) {
			activeIndex = -1;

			return;
		}
		activeIndex = ((nextIndex % hits.length) + hits.length) % hits.length;
		for (const [idx, el] of hits.entries()) {
			const isActive = idx === activeIndex;
			el.classList.toggle("is-active", isActive);
			el.setAttribute("aria-selected", String(isActive));
			if (isActive && scroll) {
				el.scrollIntoView({ block: "nearest" });
			}
		}
	}

	function highlightText(text: string, re: RegExp | null): string {
		if (!re) {
			return escapeHtml(text);
		}
		let out = "";
		let last = 0;
		re.lastIndex = 0;
		for (const match of text.matchAll(re)) {
			const idx = match.index ?? 0;
			out += escapeHtml(text.slice(last, idx));
			out += `<mark>${escapeHtml(match[0])}</mark>`;
			last = idx + match[0].length;
		}
		out += escapeHtml(text.slice(last));

		return out;
	}

	function renderSearch(query: string) {
		if (!results) {
			return;
		}
		const items = getCorpus();
		const trimmed = query.trim();
		const terms = parseSearchTerms(query);

		if (clearBtn) {
			clearBtn.hidden = query.length === 0;
		}

		const hits: SearchHit[] =
			terms.length > 0
				? searchItems(items, query, 12)
				: items
						.filter((item) => item.kind === "post")
						.slice(0, 6)
						.map((item) => ({
							item,
							url: item.url,
							score: 0,
							snippet: item.summary,
						}));

		if (hits.length === 0) {
			if (status) {
				status.textContent = "";
			}
			results.innerHTML = `<div class="search-empty">No matches for "${escapeHtml(trimmed)}"</div>`;
			activeIndex = -1;

			return;
		}

		if (status) {
			status.textContent =
				terms.length > 0
					? `${hits.length} ${hits.length === 1 ? "result" : "results"}`
					: "Recent";
		}

		const highlightTerms = [
			...new Set(
				terms.flatMap((t) =>
					t.startsWith("#") && t.length > 1 ? [t, t.slice(1)] : [t],
				),
			),
		].sort((a, b) => b.length - a.length);
		const pattern = highlightTerms
			.map((t) => t.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&"))
			.join("|");
		const re = pattern ? new RegExp(`(${pattern})`, "gi") : null;

		results.innerHTML = hits
			.map((hit, idx) => {
				const h = hit.item;
				const isExternal = hit.url.startsWith("http");
				const titleHtml = highlightText(h.title, re);
				const secHtml = hit.matchedHeading
					? `<div class="search-hit-sec">§ ${highlightText(hit.matchedHeading, re)}</div>`
					: "";
				const summaryHtml = hit.snippet
					? `<p class="search-hit-summary">${highlightText(hit.snippet, re)}</p>`
					: "";
				const extArrow = isExternal
					? '<span class="search-hit-ext" aria-hidden="true">↗</span>'
					: "";
				const external = isExternal ? ' target="_blank" rel="noopener"' : "";

				return `<a class="search-hit${idx === 0 ? " is-active" : ""}" role="option" aria-selected="${idx === 0}" data-hit-idx="${idx}" href="${escapeHtml(hit.url)}"${external}><div class="search-hit-top"><span class="search-hit-title">${titleHtml}${extArrow}</span><span class="search-hit-meta">${highlightText(h.meta, re)}</span></div>${secHtml}${summaryHtml}</a>`;
			})
			.join("");
		activeIndex = 0;
	}

	async function openSearch(trigger?: HTMLElement | null) {
		if (!modal || !input) {
			return;
		}
		modal.style.transformOrigin = trigger?.classList.contains("search-cell")
			? "top right"
			: "top center";
		modal.showModal();
		input.value = "";
		if (clearBtn) {
			clearBtn.hidden = true;
		}
		input.focus();
		if (staticItems) {
			renderSearch(input.value);
		}
		await ensureCorpusLoaded();
	}

	if (modal && input && results) {
		const modalEl = modal;
		const inputEl = input;
		const resultsEl = results;

		clearBtn?.addEventListener("click", () => {
			inputEl.value = "";
			inputEl.focus();
			renderSearch("");
		});

		document
			.querySelector("#close-search")
			?.addEventListener("click", () => modalEl.close());

		modalEl.addEventListener("click", (event) => {
			if (event.target === modalEl) {
				modalEl.close();
			}
		});

		resultsEl.addEventListener("click", (event) => {
			if (
				(event.target as HTMLElement | null)?.closest<HTMLAnchorElement>(
					".search-hit",
				)
			) {
				modalEl.close();
			}
		});

		resultsEl.addEventListener("mousemove", (event) => {
			const hit = (
				event.target as HTMLElement | null
			)?.closest<HTMLAnchorElement>(".search-hit");
			if (!hit) {
				return;
			}
			const idx = Number(hit.dataset.hitIdx ?? -1);
			if (idx >= 0 && idx !== activeIndex) {
				setActiveHit(idx, false);
			}
		});

		inputEl.addEventListener("input", () => renderSearch(inputEl.value));

		inputEl.addEventListener("keydown", (event) => {
			if (event.key === "ArrowDown" || (event.ctrlKey && event.key === "n")) {
				event.preventDefault();
				setActiveHit(activeIndex + 1);
			} else if (
				event.key === "ArrowUp" ||
				(event.ctrlKey && event.key === "p")
			) {
				event.preventDefault();
				setActiveHit(activeIndex - 1);
			} else if (event.key === "Enter") {
				const active = resultsEl.querySelector<HTMLAnchorElement>(
					".search-hit.is-active",
				);
				if (active) {
					event.preventDefault();
					active.click();
					modalEl.close();
				}
			}
		});

		document.addEventListener("keydown", (event) => {
			const target = event.target as HTMLElement | null;
			if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
				event.preventDefault();
				if (modalEl.open) {
					modalEl.close();
				} else {
					void openSearch(null);
				}

				return;
			}
			if (
				event.key === "/" &&
				!event.ctrlKey &&
				!event.metaKey &&
				!event.altKey &&
				!modalEl.open &&
				!target?.matches("input, textarea, [contenteditable]")
			) {
				event.preventDefault();
				void openSearch(null);
			}
		});
	}
}

initChrome();
