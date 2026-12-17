import { onPageLoad, syncSlidingRail } from "./chrome";

function initLatchshot(signal: AbortSignal): () => void {
	const stageEl = document.querySelector<HTMLElement>("#toy-latch");
	const reticleEl = document.querySelector<HTMLElement>("#latch-reticle");
	const tagEl = document.querySelector<HTMLElement>("#latch-tag");
	const statusEl = document.querySelector<HTMLElement>("#latch-status");

	if (!stageEl || !reticleEl || !tagEl || !statusEl) {
		return () => {};
	}

	const wins = [...stageEl.querySelectorAll<HTMLElement>(".latch-win")];
	let dragging = false;
	let dragOrigin: { x: number; y: number } | null = null;

	function placeReticle(
		x: number,
		y: number,
		w: number,
		h: number,
		label: string,
	) {
		reticleEl!.style.left = `${Math.round(x)}px`;
		reticleEl!.style.top = `${Math.round(y)}px`;
		reticleEl!.style.width = `${Math.round(w)}px`;
		reticleEl!.style.height = `${Math.round(h)}px`;
		reticleEl!.classList.toggle("tag-inside", y < 24);
		tagEl!.textContent = `${Math.round(w)}×${Math.round(h)} ${label}`;
	}

	function snapToWin(win: HTMLElement | undefined) {
		if (!win) {
			return;
		}
		const sr = stageEl!.getBoundingClientRect();
		const wr = win.getBoundingClientRect();
		if (!sr.width || !wr.width) {
			return;
		}
		placeReticle(
			wr.left - sr.left,
			wr.top - sr.top,
			wr.width,
			wr.height,
			win.dataset.wname ?? "window",
		);
	}

	const snapDefault = () => snapToWin(wins[2]);
	requestAnimationFrame(snapDefault);
	window.addEventListener("resize", snapDefault, { signal });

	stageEl.addEventListener(
		"pointermove",
		(event) => {
			const sr = stageEl.getBoundingClientRect();
			const mx = Math.max(0, Math.min(sr.width, event.clientX - sr.left));
			const my = Math.max(0, Math.min(sr.height, event.clientY - sr.top));
			if (dragging && dragOrigin) {
				const x = Math.min(dragOrigin.x, mx);
				const y = Math.min(dragOrigin.y, my);
				const w = Math.max(12, Math.abs(mx - dragOrigin.x));
				const h = Math.max(12, Math.abs(my - dragOrigin.y));
				placeReticle(x, y, w, h, "region");
				statusEl.textContent = "dragging crop";

				return;
			}
			for (const w of wins) {
				const r = w.getBoundingClientRect();
				if (
					event.clientX >= r.left &&
					event.clientX <= r.right &&
					event.clientY >= r.top &&
					event.clientY <= r.bottom
				) {
					snapToWin(w);
					statusEl.textContent = "window snap";
					break;
				}
			}
		},
		{ signal },
	);

	stageEl.addEventListener(
		"pointerdown",
		(event) => {
			const sr = stageEl.getBoundingClientRect();
			dragging = true;
			dragOrigin = { x: event.clientX - sr.left, y: event.clientY - sr.top };
			reticleEl.classList.add("is-dragging");
			stageEl.setPointerCapture(event.pointerId);
		},
		{ signal },
	);

	stageEl.addEventListener(
		"pointerup",
		() => {
			if (!dragging) {
				return;
			}
			dragging = false;
			reticleEl.classList.remove("is-dragging");
			statusEl.textContent = `captured ${(tagEl.textContent ?? "").split(" ")[0]}`;
		},
		{ signal },
	);

	return snapDefault;
}

function initProjectFilter(signal: AbortSignal, onFilterChange: () => void) {
	const grid = document.querySelector<HTMLElement>("#exhibit-grid");
	const catRowEl = document.querySelector<HTMLElement>("#proj-cat-row");
	if (!grid || !catRowEl) {
		return;
	}

	const cards = [...grid.querySelectorAll<HTMLElement>(".exhibit-card")];
	syncSlidingRail(catRowEl, '.cat-btn[aria-current="page"]', {
		animate: false,
		yOffset: 1,
	});
	window.addEventListener(
		"resize",
		() => {
			syncSlidingRail(catRowEl, '.cat-btn[aria-current="page"]', {
				animate: false,
				yOffset: 1,
			});
		},
		{ signal },
	);

	catRowEl.addEventListener(
		"click",
		(event) => {
			const btn = (
				event.target as HTMLElement | null
			)?.closest<HTMLButtonElement>("[data-pcat]");
			if (!btn?.dataset.pcat) {
				return;
			}
			const cat = btn.dataset.pcat;
			for (const b of catRowEl.querySelectorAll<HTMLButtonElement>(
				".cat-btn",
			)) {
				b.setAttribute("aria-current", b === btn ? "page" : "false");
			}
			syncSlidingRail(catRowEl, '.cat-btn[aria-current="page"]', {
				animate: true,
				yOffset: 1,
			});
			const visible: HTMLElement[] = [];
			for (const c of cards) {
				const match = cat === "All" || c.dataset.pcat === cat;
				c.hidden = !match;
				c.classList.remove("is-wide");
				if (match) {
					visible.push(c);
				}
			}
			if (visible.length % 2 === 1) {
				visible[0]?.classList.add("is-wide");
			}
			requestAnimationFrame(onFilterChange);
		},
		{ signal },
	);
}

function initVolar(signal: AbortSignal) {
	const vStage = document.querySelector<HTMLElement>("#toy-volar");
	const vMap = document.querySelector<HTMLElement>("#volar-map");
	if (!vStage || !vMap) {
		return;
	}

	const PAIR_LOC: Record<string, string> = {
		props: "SFC 1:8 ↔ TS 1:11",
		click: "SFC 2:10 ↔ TS 2:10",
		count: "SFC 3:6 ↔ TS 3:12",
	};

	function handleEvent(event: Event) {
		const tok = (event.target as HTMLElement | null)?.closest<HTMLElement>(
			".volar-tok",
		);
		const pair = tok?.dataset.pair;
		if (!pair) {
			return;
		}
		for (const el of vStage!.querySelectorAll<HTMLElement>(".volar-tok")) {
			el.classList.toggle("is-on", el.dataset.pair === pair);
		}
		vMap!.textContent = PAIR_LOC[pair] ?? "";
	}

	vStage.addEventListener("mouseover", handleEvent, { signal });
	vStage.addEventListener("click", handleEvent, { signal });
}

function initClerc(signal: AbortSignal) {
	const clercStage = document.querySelector<HTMLElement>("#toy-clerc");
	const cOut = document.querySelector<HTMLElement>("#clerc-out");
	if (!clercStage || !cOut) {
		return;
	}

	const state: Record<string, boolean> = {
		watch: true,
		port: true,
		prod: false,
	};

	function renderClerc() {
		const portVal = state.port ? "3000" : "5173";
		const modeVal = state.prod ? '"production"' : '"development"';
		cOut!.innerHTML =
			"{\n" +
			`  <span class="tok-prop">watch</span>: <span class="tok-kwd">${String(state.watch)}</span>,\n` +
			`  <span class="tok-prop">port</span>:  <span class="tok-num">${portVal}</span>,\n` +
			`  <span class="tok-prop">mode</span>:  <span class="tok-str">${modeVal}</span>\n` +
			"}";
	}

	clercStage.addEventListener(
		"click",
		(event) => {
			const btn = (
				event.target as HTMLElement | null
			)?.closest<HTMLButtonElement>(".clerc-flag");
			const key = btn?.dataset.flag;
			if (!btn || !key) {
				return;
			}
			state[key] = !state[key];
			btn.setAttribute("aria-pressed", String(state[key]));
			renderClerc();
		},
		{ signal },
	);
	renderClerc();
}

function initRelvi(signal: AbortSignal) {
	const relviInput = document.querySelector<HTMLInputElement>("#relvi-input");
	const rList = document.querySelector<HTMLElement>("#relvi-list");
	if (!relviInput || !rList) {
		return;
	}

	const APPS = [
		{ name: "Ghostty", hint: "terminal" },
		{ name: "Latchshot", hint: "screenshot" },
		{ name: "Incipit", hint: "writing" },
		{ name: "Chrome", hint: "browser" },
	];

	function fuzzyNodes(text: string, query: string): Node[] | null {
		if (!query) {
			return [document.createTextNode(text)];
		}
		let qi = 0;
		const q = query.toLowerCase();
		const nodes: Node[] = [];
		for (const ch of text) {
			if (qi < q.length && ch.toLowerCase() === q[qi]) {
				const mark = document.createElement("mark");
				mark.textContent = ch;
				nodes.push(mark);
				qi++;
			} else {
				nodes.push(document.createTextNode(ch));
			}
		}

		return qi === q.length ? nodes : null;
	}

	function renderRelvi(raw: string) {
		const term = raw.trim();
		const rows: HTMLLIElement[] = [];
		for (const app of APPS) {
			const nameNodes = fuzzyNodes(app.name, term);
			const hintNodes = fuzzyNodes(app.hint, term);
			if (!term || nameNodes || hintNodes) {
				const li = document.createElement("li");
				li.className = rows.length === 0 ? "relvi-row is-top" : "relvi-row";
				const left = document.createElement("span");
				for (const node of nameNodes ?? [document.createTextNode(app.name)]) {
					left.appendChild(node);
				}
				const right = document.createElement("span");
				for (const node of hintNodes ?? [document.createTextNode(app.hint)]) {
					right.appendChild(node);
				}
				li.appendChild(left);
				li.appendChild(right);
				rows.push(li);
			}
		}
		if (rows.length === 0) {
			const li = document.createElement("li");
			li.className = "relvi-row";
			li.innerHTML = "<span>No matches</span><span>0</span>";
			rows.push(li);
		}
		rList!.replaceChildren(...rows);
	}

	relviInput.addEventListener("input", () => renderRelvi(relviInput.value), {
		signal,
	});
	renderRelvi("");
}

function initFirn(signal: AbortSignal) {
	const firnRun = document.querySelector("#firn-run");
	const firnStatus = document.querySelector("#firn-status");
	if (!firnRun || !firnStatus) {
		return;
	}

	const firnNodes = [...document.querySelectorAll("[data-fstep]")];
	const firnEdges = [...document.querySelectorAll("[data-fedge]")];
	let timers: number[] = [];

	function clearTimers() {
		for (const id of timers) {
			window.clearTimeout(id);
		}
		timers = [];
	}

	signal.addEventListener("abort", clearTimers, { once: true });

	firnRun.addEventListener(
		"click",
		() => {
			clearTimers();
			function setStep(idx: number) {
				for (const [i, n] of firnNodes.entries()) {
					n.classList.toggle("is-lit", i === idx);
				}
				for (const [i, ed] of firnEdges.entries()) {
					ed.classList.toggle("is-lit", i === idx - 1);
				}
			}
			setStep(0);
			firnStatus.textContent = "GET /9a7f…narinfo";
			timers.push(
				window.setTimeout(() => {
					setStep(1);
					firnStatus.textContent = "D1 lookup → sha256:8e4c…";
				}, 280),
			);
			timers.push(
				window.setTimeout(() => {
					setStep(2);
					firnStatus.textContent = "200 HIT 12ms → 302 ghcr.io";
				}, 600),
			);
		},
		{ signal },
	);
}

onPageLoad((signal) => {
	const snapDefaultLatch = initLatchshot(signal);
	initProjectFilter(signal, snapDefaultLatch);
	initVolar(signal);
	initClerc(signal);
	initRelvi(signal);
	initFirn(signal);
});
