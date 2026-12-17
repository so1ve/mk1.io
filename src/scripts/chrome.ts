interface SearchItem {
	kind: "post" | "project";
	title: string;
	summary?: string;
	meta: string;
	date?: string;
	url: string;
	search: string;
}

function hash2(x: number, y: number, period: number, seed: number): number {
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

const escapeHtml = (text: string): string =>
	text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;");

function initChrome() {
	const currentTheme = (): "light" | "dark" =>
		document.documentElement.dataset.theme === "dark" ? "dark" : "light";

	function setTheme(theme: "light" | "dark") {
		document.documentElement.dataset.theme = theme;
		try {
			localStorage.setItem("mk-theme", theme);
		} catch {}
		renderCoverField();
		const giscusFrame = document.querySelector<HTMLIFrameElement>(
			"iframe.giscus-frame",
		);
		giscusFrame?.contentWindow?.postMessage(
			{ giscus: { setConfig: { theme: theme === "dark" ? "dark" : "light" } } },
			"https://giscus.app",
		);
		window.dispatchEvent(new CustomEvent("mk-theme-change", { detail: theme }));
	}

	renderCoverField();
	window.addEventListener("resize", () => renderCoverField());

	document.querySelector("#util-theme")?.addEventListener("click", () => {
		setTheme(currentTheme() === "dark" ? "light" : "dark");
	});

	document.querySelector("#util-top")?.addEventListener("click", () => {
		window.scrollTo({ top: 0, behavior: "smooth" });
	});

	// Code copy and opt-in collapse across articles and snippets
	document.addEventListener("click", async (event) => {
		const target = event.target as HTMLElement | null;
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

			return;
		}

		const toggleBtn = target?.closest<HTMLButtonElement>(".code-toggle");
		if (toggleBtn) {
			const pre = toggleBtn.closest("pre[data-collapsible]");
			if (pre) {
				const collapsed = pre.hasAttribute("data-collapsed");
				pre.toggleAttribute("data-collapsed", !collapsed);
				toggleBtn.setAttribute("aria-expanded", String(collapsed));
				toggleBtn.textContent = collapsed ? "Collapse" : "Show all";
			}
		}
	});

	// Search modal (lazy-fetches /search.json on first open)
	const modal = document.querySelector<HTMLDialogElement>("#search-modal");
	const input = document.querySelector<HTMLInputElement>("#search-input");
	const clearBtn = document.querySelector<HTMLButtonElement>("#clear-search");
	const status = document.querySelector<HTMLElement>("#search-status");
	const results = document.querySelector<HTMLElement>("#search-results");

	if (!modal || !input || !results) {
		return;
	}
	const modalEl = modal;
	const inputEl = input;
	const resultsEl = results;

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
		const hits = [
			...resultsEl.querySelectorAll<HTMLAnchorElement>(".search-hit"),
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
			resultsEl.innerHTML = `<div class="search-empty">No matches for "${escapeHtml(trimmed)}"</div>`;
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

		resultsEl.innerHTML = hits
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

	async function openSearch() {
		modalEl.showModal();
		inputEl.value = "";
		if (clearBtn) {
			clearBtn.hidden = true;
		}
		inputEl.focus();
		await loadCorpus();
		renderSearch(inputEl.value);
	}

	for (const trigger of document.querySelectorAll("[data-open-search]")) {
		trigger.addEventListener("click", () => {
			void openSearch();
		});
	}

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
				void openSearch();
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
			void openSearch();
		}
	});
}

initChrome();
