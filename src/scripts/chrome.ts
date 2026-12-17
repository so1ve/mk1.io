import { escapeHtml } from "../lib/format";

interface SearchItem {
	kind: "post" | "project";
	title: string;
	summary?: string;
	meta: string;
	date?: string;
	url: string;
	search: string;
}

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

function initChrome() {
	const currentTheme = (): "light" | "dark" =>
		document.documentElement.dataset.theme === "dark" ? "dark" : "light";

	function applyTheme(theme: "light" | "dark") {
		document.documentElement.dataset.theme = theme;
		try {
			localStorage.setItem("mk-theme", theme);
		} catch {}
		renderCoverField();
		window.dispatchEvent(new CustomEvent("mk-theme-change", { detail: theme }));
	}

	function clearNotesRailNames(root: ParentNode = document) {
		for (const el of root.querySelectorAll<HTMLElement>("[data-notes-rail]")) {
			el.style.viewTransitionName = "";
		}
	}

	let pendingNotesRail = false;

	document.addEventListener("astro:before-preparation", (rawEvent) => {
		const event = rawEvent as TransitionPreparationEvent;
		for (const id of ["#search-modal", "#lightbox", "#annot-drawer"]) {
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
		const event = rawEvent as TransitionBeforeSwapEvent;
		event.newDocument.documentElement.dataset.theme =
			document.documentElement.dataset.theme ?? "light";

		if (pendingNotesRail) {
			const nextRail =
				event.newDocument.querySelector<HTMLElement>("[data-notes-rail]");
			if (nextRail) {
				nextRail.style.viewTransitionName = "notes-tag-rail";
			}
		}
	});

	document.addEventListener("astro:page-load", () => {
		pendingNotesRail = false;
		clearNotesRailNames();
		renderCoverField();
	});

	window.addEventListener("resize", () => {
		renderCoverField();
	});

	document.querySelector("#util-theme")?.addEventListener("click", () => {
		applyTheme(currentTheme() === "dark" ? "light" : "dark");
	});

	document.querySelector("#util-top")?.addEventListener("click", () => {
		window.scrollTo({ top: 0, behavior: "smooth" });
	});

	// Unified image lightbox with View Transition zoom from the source image
	const lightbox = document.querySelector<HTMLDialogElement>("#lightbox");
	const lightboxImg = document.querySelector<HTMLImageElement>("#lightbox-img");
	const lightboxCaption =
		document.querySelector<HTMLElement>("#lightbox-caption");

	interface LightboxItem {
		src: string;
		alt: string;
		sourceEl?: HTMLImageElement;
	}

	let gallery: LightboxItem[] = [];
	let galleryIdx = 0;
	let lightboxClosing = false;

	function isInViewport(el: HTMLElement | undefined): el is HTMLElement {
		if (!el?.isConnected) {
			return false;
		}
		const r = el.getBoundingClientRect();

		return (
			r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight
		);
	}

	async function transitionImage(update: () => void) {
		if (
			typeof document.startViewTransition !== "function" ||
			window.matchMedia("(prefers-reduced-motion: reduce)").matches
		) {
			update();

			return;
		}
		const transition = document.startViewTransition(update);
		try {
			await transition.finished;
		} catch (error) {
			if (
				!(error instanceof DOMException) ||
				(error.name !== "AbortError" && error.name !== "InvalidStateError")
			) {
				throw error;
			}
		}
	}

	function clearZoomTransitionClass() {
		for (const el of document.querySelectorAll(".image-zoom-transition")) {
			el.classList.remove("image-zoom-transition");
		}
	}

	function clearLightbox() {
		clearZoomTransitionClass();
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

	function showLightboxItem(idx: number) {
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
	}

	async function openLightbox(items: LightboxItem[], startIdx: number) {
		if (!lightbox || !lightboxImg || items.length === 0) {
			return;
		}
		const dialogEl = lightbox;
		const imgEl = lightboxImg;

		gallery = items;
		showLightboxItem(startIdx);
		if (dialogEl.open) {
			return;
		}

		const sourceEl = gallery[galleryIdx]?.sourceEl;
		if (!isInViewport(sourceEl)) {
			dialogEl.showModal();

			return;
		}

		if (!imgEl.complete) {
			await imgEl.decode().catch(() => {});
		}

		clearZoomTransitionClass();
		sourceEl.classList.add("image-zoom-transition");
		await transitionImage(() => {
			sourceEl.classList.remove("image-zoom-transition");
			imgEl.classList.add("image-zoom-transition");
			dialogEl.showModal();
		});
		imgEl.classList.remove("image-zoom-transition");
	}

	async function closeLightbox() {
		if (!lightbox?.open || !lightboxImg || lightboxClosing) {
			return;
		}
		const dialogEl = lightbox;
		const imgEl = lightboxImg;
		const target = gallery[galleryIdx]?.sourceEl;

		lightboxClosing = true;
		try {
			if (isInViewport(target)) {
				clearZoomTransitionClass();
				imgEl.classList.add("image-zoom-transition");
				await transitionImage(() => {
					dialogEl.close();
					imgEl.classList.remove("image-zoom-transition");
					target.classList.add("image-zoom-transition");
				});
				target.classList.remove("image-zoom-transition");
			} else {
				dialogEl.close();
			}
		} finally {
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
			if (!dialogEl.open || gallery.length < 2) {
				return;
			}
			if (event.key === "ArrowRight") {
				event.preventDefault();
				showLightboxItem(galleryIdx + 1);
			} else if (event.key === "ArrowLeft") {
				event.preventDefault();
				showLightboxItem(galleryIdx - 1);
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
			!proseImg.closest("a") &&
			!(proseImg.complete && proseImg.naturalWidth === 0)
		) {
			const scope = proseImg.closest(".prose");
			const imgs = (
				scope
					? [...scope.querySelectorAll<HTMLImageElement>("img")]
					: [proseImg]
			).filter(
				(img) => !img.closest("a") && !(img.complete && img.naturalWidth === 0),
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

	// Search modal (lazy-fetches /search.json on first open)
	const modal = document.querySelector<HTMLDialogElement>("#search-modal");
	const input = document.querySelector<HTMLInputElement>("#search-input");
	const clearBtn = document.querySelector<HTMLButtonElement>("#clear-search");
	const status = document.querySelector<HTMLElement>("#search-status");
	const results = document.querySelector<HTMLElement>("#search-results");

	let corpus: SearchItem[] | null = null;
	let loading: Promise<SearchItem[]> | null = null;
	let activeIndex = 0;

	async function loadCorpus(): Promise<SearchItem[]> {
		if (corpus) {
			return corpus;
		}
		loading ??= fetch("/search.json")
			.then(async (r): Promise<SearchItem[]> => {
				if (!r.ok) {
					return [];
				}
				const data: unknown = await r.json();

				return Array.isArray(data) ? (data as SearchItem[]) : [];
			})
			.catch(() => [])
			.then((items) => {
				corpus = items;

				return items;
			});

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
		const safe = escapeHtml(text);

		return re ? safe.replace(re, "<mark>$1</mark>") : safe;
	}

	function renderSearch(query: string) {
		if (!results) {
			return;
		}
		const items = corpus ?? [];
		const trimmed = query.trim();
		const terms = trimmed.toLowerCase().split(/\s+/).filter(Boolean);

		if (clearBtn) {
			clearBtn.hidden = query.length === 0;
		}

		const hits: SearchItem[] =
			terms.length > 0
				? items
						.filter((item) => terms.every((t) => item.search.includes(t)))
						.sort((a, b) => {
							const aTitle = a.title.toLowerCase();
							const bTitle = b.title.toLowerCase();
							const aScore = terms.filter((t) => aTitle.includes(t)).length;
							const bScore = terms.filter((t) => bTitle.includes(t)).length;

							return bScore - aScore;
						})
						.slice(0, 12)
				: items.filter((item) => item.kind === "post").slice(0, 6);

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

		const pattern = terms
			.map((t) => t.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&"))
			.join("|");
		const re = pattern ? new RegExp(`(${pattern})`, "gi") : null;

		results.innerHTML = hits
			.map((h, idx) => {
				const isExternal = h.url.startsWith("http");
				const titleHtml = highlightText(h.title, re);
				const summaryHtml = h.summary
					? `<p class="search-hit-summary">${highlightText(h.summary, re)}</p>`
					: "";
				const extArrow = isExternal
					? '<span class="search-hit-ext" aria-hidden="true">↗</span>'
					: "";
				const external = isExternal ? ' target="_blank" rel="noopener"' : "";

				return `<a class="search-hit${idx === 0 ? " is-active" : ""}" role="option" aria-selected="${idx === 0}" data-hit-idx="${idx}" href="${escapeHtml(h.url)}"${external}><div class="search-hit-top"><span class="search-hit-title">${titleHtml}${extArrow}</span><span class="search-hit-meta">${highlightText(h.meta, re)}</span></div>${summaryHtml}</a>`;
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
		await loadCorpus();
		renderSearch(input.value);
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
