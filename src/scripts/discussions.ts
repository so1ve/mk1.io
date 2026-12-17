import type { SessionUser } from "../lib/auth";
import type {
	DiscussionItem,
	DiscussionQuote,
	DiscussionReply,
} from "../lib/discussions-db";
import { escapeHtml, formatDate, formatShortDate } from "../lib/format";
import { findAnchorOffset } from "../lib/text-anchor";
import { onPageLoad } from "./chrome";

interface DiscussionsResponse {
	user: SessionUser | null;
	items: DiscussionItem[];
}

interface TextSegment {
	node: Text;
	start: number;
	end: number;
	inCode: boolean;
}

interface TextIndex {
	text: string;
	segments: TextSegment[];
}

interface RangeSplit {
	prose: Range[];
	code: Range[];
	all: Range[];
	primary: Range;
	last: Range;
}

interface AnchoredAnnotation {
	item: DiscussionItem;
	start: number;
	end: number;
	proseRanges: Range[];
	codeRanges: Range[];
	allRanges: Range[];
	primaryRange: Range;
	lastRange: Range;
}

interface SidenoteCluster {
	id: string;
	start: number;
	end: number;
	items: DiscussionItem[];
	proseRanges: Range[];
	codeRanges: Range[];
	allRanges: Range[];
	primaryRange: Range;
	lastRange: Range;
}

interface SelectionDraft {
	quote: DiscussionQuote;
	proseRanges: Range[];
	codeRanges: Range[];
	primaryRange: Range;
	anchorBlock: HTMLElement | null;
}

const THUMB_SVG =
	'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10v12M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"></path></svg>';

const GITHUB_SVG =
	'<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2C6.475 2 2 6.475 2 12a9.994 9.994 0 0 0 6.838 9.488c.5.087.687-.213.687-.476 0-.237-.013-1.024-.013-1.862-2.512.463-3.162-.612-3.362-1.175-.113-.288-.6-1.175-1.025-1.413-.35-.187-.85-.65-.013-.662.788-.013 1.35.725 1.538 1.025.9 1.512 2.338 1.087 2.912.825.088-.65.35-1.087.638-1.337-2.225-.25-4.55-1.113-4.55-4.938 0-1.088.387-1.987 1.025-2.688-.1-.25-.45-1.275.1-2.65 0 0 .837-.262 2.75 1.026a9.28 9.28 0 0 1 2.5-.338c.85 0 1.7.112 2.5.337 1.912-1.3 2.75-1.024 2.75-1.024.55 1.375.2 2.4.1 2.65.637.7 1.025 1.587 1.025 2.687 0 3.838-2.337 4.688-4.562 4.938.362.312.675.912.675 1.85 0 1.337-.013 2.412-.013 2.75 0 .262.188.574.688.474A10.016 10.016 0 0 0 22 12c0-5.525-4.475-10-10-10Z"></path></svg>';

const PEN_SVG =
	'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"></path></svg>';

const CLOSE_SVG =
	'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"></path></svg>';

const SKIP_SELECTOR =
	"button, script, style, svg, .code-lang, .copy-code, .inline-annot-slip, .sn-ref, .sidenote";
const IGNORE_ORIGIN_SELECTOR =
	"#comments, .sidenotes-rail, .inline-annot-slip, .mk-header, .mk-footer, .margin-utils";
const OUTER_BLOCK_SELECTOR = "pre, table, .device-list";
const INNER_BLOCK_SELECTOR = "p, li, blockquote, h2, h3, h4";
const CONTEXT_LEN = 48;
const WIDE_BREAKPOINT = 1240;

const isWideLayout = (): boolean => window.innerWidth >= WIDE_BREAKPOINT;

const supportsCssHighlights = (): boolean =>
	typeof CSS !== "undefined" &&
	"highlights" in CSS &&
	typeof Highlight !== "undefined";

function buildTextIndex(root: HTMLElement): TextIndex {
	const segments: TextSegment[] = [];
	const parts: string[] = [];
	let offset = 0;

	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
		acceptNode(node) {
			const parent = node.parentElement;
			if (!parent || parent.closest(SKIP_SELECTOR)) {
				return NodeFilter.FILTER_REJECT;
			}

			return node.nodeValue ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
		},
	});

	let current = walker.nextNode();
	while (current) {
		const textNode = current as Text;
		const val = textNode.nodeValue ?? "";
		const start = offset;
		offset += val.length;
		const inCode = Boolean(textNode.parentElement?.closest("pre"));
		segments.push({ node: textNode, start, end: offset, inCode });
		parts.push(val);
		current = walker.nextNode();
	}

	return { text: parts.join(""), segments };
}

function offsetToBoundary(
	segments: TextSegment[],
	target: number,
	isEnd: boolean,
): { node: Text; offset: number } | null {
	for (const seg of segments) {
		if (isEnd ? target <= seg.end : target < seg.end) {
			return {
				node: seg.node,
				offset: Math.max(0, Math.min(seg.node.length, target - seg.start)),
			};
		}
	}
	const last = segments.at(-1);

	return last ? { node: last.node, offset: last.node.length } : null;
}

function rangeFromOffsets(
	segments: TextSegment[],
	start: number,
	end: number,
): Range | null {
	const a = offsetToBoundary(segments, start, false);
	const b = offsetToBoundary(segments, end, true);
	if (!a || !b) {
		return null;
	}
	const range = document.createRange();
	range.setStart(a.node, a.offset);
	range.setEnd(b.node, b.offset);

	return range;
}

function splitRangesByCode(
	segments: TextSegment[],
	start: number,
	end: number,
): RangeSplit | null {
	const runs: { start: number; end: number; inCode: boolean }[] = [];
	for (const seg of segments) {
		if (seg.end <= start) {
			continue;
		}
		if (seg.start >= end) {
			break;
		}
		const a = Math.max(start, seg.start);
		const b = Math.min(end, seg.end);
		if (b <= a) {
			continue;
		}
		const prev = runs.at(-1);
		if (prev && prev.inCode === seg.inCode && prev.end === a) {
			prev.end = b;
		} else {
			runs.push({ start: a, end: b, inCode: seg.inCode });
		}
	}

	const prose: Range[] = [];
	const code: Range[] = [];
	const all: Range[] = [];
	for (const run of runs) {
		const range = rangeFromOffsets(segments, run.start, run.end);
		if (!range) {
			continue;
		}
		all.push(range);
		if (run.inCode) {
			code.push(range);
		} else {
			prose.push(range);
		}
	}

	const primary = all[0];
	const last = all.at(-1);
	if (!primary || !last) {
		return null;
	}

	return { prose, code, all, primary, last };
}

function pointInRange(range: Range, x: number, y: number): boolean {
	for (const rect of range.getClientRects()) {
		if (
			rect.width > 0 &&
			rect.height > 0 &&
			x >= rect.left - 2 &&
			x <= rect.right + 2 &&
			y >= rect.top - 2 &&
			y <= rect.bottom + 2
		) {
			return true;
		}
	}

	return false;
}

function nodeToElement(node: Node | null): HTMLElement | null {
	if (!node) {
		return null;
	}

	return node.nodeType === Node.TEXT_NODE
		? node.parentElement
		: (node as HTMLElement);
}

function rangeAnchorTop(range: Range): number {
	const r = range.getBoundingClientRect();
	const preEl = nodeToElement(range.startContainer)?.closest("pre");
	if (!preEl) {
		return r.top;
	}
	const preRect = preEl.getBoundingClientRect();
	const minTop = preRect.top + 38;
	const maxTop = Math.max(minTop, preRect.bottom - 28);

	return Math.max(minTop, Math.min(maxTop, r.top));
}

function enclosingBlock(node: Node, prose: HTMLElement): HTMLElement | null {
	const el = nodeToElement(node);
	const outer = el?.closest<HTMLElement>(OUTER_BLOCK_SELECTOR);
	if (outer && prose.contains(outer)) {
		return outer;
	}
	const inner = el?.closest<HTMLElement>(INNER_BLOCK_SELECTOR);
	if (inner && prose.contains(inner)) {
		return inner;
	}

	return null;
}

function formatUnixDate(unixSeconds: number, compact = false): string {
	const date = new Date(unixSeconds * 1000);

	return compact ? formatShortDate(date) : formatDate(date);
}

function signInHref(hash = ""): string {
	const next = `${window.location.pathname}${window.location.search}${hash}`;

	return `/api/auth/github?next=${encodeURIComponent(next)}`;
}

function renderEntryHtml(
	entry: DiscussionItem | DiscussionReply,
	user: SessionUser | null,
	options: {
		canReply: boolean;
		compact?: boolean;
	},
): string {
	const canDelete = Boolean(
		user && (user.id === entry.authorId || user.isAdmin),
	);
	const compact = Boolean(options.compact);

	const avatarHtml = entry.authorAvatar
		? `<img class="comment-avatar" src="${escapeHtml(entry.authorAvatar)}" alt="" loading="lazy" decoding="async" />`
		: "";

	const authorHtml = entry.authorUrl
		? `<a class="comment-author" href="${escapeHtml(entry.authorUrl)}" target="_blank" rel="noopener">${escapeHtml(entry.authorLogin)}</a>`
		: `<span class="comment-author">${escapeHtml(entry.authorLogin)}</span>`;

	const hasReacts = entry.reactionCount > 0;
	const reactCount = hasReacts ? `<span>${entry.reactionCount}</span>` : "";

	const repliesHtml =
		"replies" in entry && entry.replies.length > 0
			? `<div class="comment-replies">${entry.replies
					.map((r) => renderEntryHtml(r, user, { canReply: false, compact }))
					.join("")}</div>`
			: "";

	return `<div class="comment-item${compact ? " is-compact" : ""}" id="comment-${escapeHtml(entry.id)}" data-entry-id="${escapeHtml(entry.id)}">
		<div class="comment-meta">
			<div class="comment-who">
				${avatarHtml}
				${authorHtml}
				<time class="comment-date">${escapeHtml(formatUnixDate(entry.createdAt, compact))}</time>
			</div>
			<div class="comment-actions${hasReacts || entry.reactedByMe ? " has-signal" : ""}">
				<button class="comment-act-btn${entry.reactedByMe ? " is-on" : ""}${hasReacts ? " has-count" : ""}" data-react-id="${escapeHtml(entry.id)}" type="button" aria-label="${user ? "Like" : "Sign in with GitHub to like"}" aria-pressed="${entry.reactedByMe}" title="${user ? "Like" : "Sign in with GitHub to like"}">${THUMB_SVG}${reactCount}</button>
				${options.canReply && user ? `<button class="comment-act-btn" data-reply-open="${escapeHtml(entry.id)}" type="button">Reply</button>` : ""}
				${canDelete ? `<button class="comment-act-btn is-danger" data-delete-id="${escapeHtml(entry.id)}" type="button">Delete</button>` : ""}
			</div>
		</div>
		<div class="comment-body">${entry.bodyHtml}</div>
		<div class="reply-slot" data-reply-slot="${escapeHtml(entry.id)}"></div>
		${repliesHtml}
	</div>`;
}

function clusterAnnotations(anchored: AnchoredAnnotation[]): SidenoteCluster[] {
	const sorted = [...anchored].sort((a, b) => a.start - b.start);
	const clusters: SidenoteCluster[] = [];

	for (const a of sorted) {
		const prev = clusters.at(-1);
		if (prev && a.start < prev.end) {
			prev.end = Math.max(prev.end, a.end);
			prev.items.push(a.item);
			prev.proseRanges.push(...a.proseRanges);
			prev.codeRanges.push(...a.codeRanges);
			prev.allRanges.push(...a.allRanges);
			prev.lastRange = a.lastRange;
		} else {
			clusters.push({
				id: a.item.id,
				start: a.start,
				end: a.end,
				items: [a.item],
				proseRanges: [...a.proseRanges],
				codeRanges: [...a.codeRanges],
				allRanges: [...a.allRanges],
				primaryRange: a.primaryRange,
				lastRange: a.lastRange,
			});
		}
	}

	return clusters;
}

onPageLoad((signal) => {
	const root = document.querySelector<HTMLElement>("[data-discussion-root]");
	if (!root) {
		return;
	}

	const pageKey = root.dataset.pageKey ?? window.location.pathname;
	const annotatable = root.dataset.annotatable === "true";

	const countEl = root.querySelector<HTMLElement>("#discussion-count");
	const authEl = root.querySelector<HTMLElement>("#discussion-auth");
	const composerEl = root.querySelector<HTMLElement>("#discussion-composer");
	const listEl = root.querySelector<HTMLElement>("#discussion-list");

	const utilAnnotBtn = document.querySelector<HTMLButtonElement>("#util-annot");
	const utilAnnotCount =
		document.querySelector<HTMLElement>("#util-annot-count");
	const utilCommentsCount = document.querySelector<HTMLElement>(
		"#util-comments-count",
	);

	const articlePlate = annotatable
		? document.querySelector<HTMLElement>("[data-article-plate]")
		: null;
	const proseEl = annotatable
		? document.querySelector<HTMLElement>(".prose")
		: null;
	const railEl = annotatable
		? document.querySelector<HTMLElement>("#sidenotes-rail")
		: null;
	const orphanedEl = annotatable
		? document.querySelector<HTMLElement>("#orphaned-annots")
		: null;
	const mobileTriggerEl = annotatable
		? document.querySelector<HTMLButtonElement>("#annot-mobile-trigger")
		: null;

	let user: SessionUser | null = null;
	let items: DiscussionItem[] = [];
	let textIndex: TextIndex | null = proseEl ? buildTextIndex(proseEl) : null;
	let anchored: AnchoredAnnotation[] = [];
	let clusters: SidenoteCluster[] = [];
	let orphaned: DiscussionItem[] = [];

	let annotateMode = false;
	let activeClusterId: string | null = null;
	let hoveredClusterId: string | null = null;
	let pendingDraft: SelectionDraft | null = null;
	let composerDraft: SelectionDraft | null = null;
	let activeInlineSlip: HTMLElement | null = null;

	function clearHighlights() {
		if (supportsCssHighlights()) {
			CSS.highlights.delete("mk-annot");
			CSS.highlights.delete("mk-annot-active");
			CSS.highlights.delete("mk-annot-code");
			CSS.highlights.delete("mk-annot-code-active");
		}
		proseEl?.classList.remove("is-over-annot", "is-annot-mode");
	}

	function removeInlineSlip() {
		activeInlineSlip?.remove();
		activeInlineSlip = null;
	}

	signal.addEventListener(
		"abort",
		() => {
			clearHighlights();
			removeInlineSlip();
			if (mobileTriggerEl) {
				mobileTriggerEl.hidden = true;
			}
		},
		{ once: true },
	);

	const getComments = (): DiscussionItem[] =>
		items.filter((it) => it.kind === "comment");

	const getAnnotations = (): DiscussionItem[] =>
		items.filter((it) => it.kind === "annotation");

	const totalThreadCount = (list: DiscussionItem[]): number =>
		list.reduce((sum, it) => sum + 1 + it.replies.length, 0);

	function setHighlightRanges(name: string, ranges: Range[]) {
		if (!supportsCssHighlights()) {
			return;
		}
		if (ranges.length === 0) {
			CSS.highlights.delete(name);
		} else {
			CSS.highlights.set(name, new Highlight(...ranges));
		}
	}

	function syncActiveHighlight() {
		if (!supportsCssHighlights()) {
			return;
		}
		const proseRanges: Range[] = [];
		const codeRanges: Range[] = [];
		if (composerDraft) {
			proseRanges.push(...composerDraft.proseRanges);
			codeRanges.push(...composerDraft.codeRanges);
		}
		const targetId = hoveredClusterId ?? activeClusterId;
		if (targetId) {
			const cl = clusters.find((c) => c.id === targetId);
			if (cl) {
				proseRanges.push(...cl.proseRanges);
				codeRanges.push(...cl.codeRanges);
			}
		}
		setHighlightRanges("mk-annot-active", proseRanges);
		setHighlightRanges("mk-annot-code-active", codeRanges);
	}

	function syncActiveCardClasses() {
		if (!railEl) {
			return;
		}
		for (const card of railEl.querySelectorAll<HTMLElement>(
			"[data-sidenote-cluster]",
		)) {
			const cid = card.dataset.sidenoteCluster;
			card.classList.toggle("is-active", cid === activeClusterId);
			card.classList.toggle("is-hover", cid === hoveredClusterId);
		}
	}

	function setAnnotateMode(next: boolean) {
		annotateMode = next;
		proseEl?.classList.toggle("is-annot-mode", annotateMode);
		if (utilAnnotBtn) {
			utilAnnotBtn.classList.toggle("is-active", annotateMode);
			utilAnnotBtn.setAttribute("aria-pressed", String(annotateMode));
		}
		if (!annotateMode) {
			composerDraft = null;
			pendingDraft = null;
			removeInlineSlip();
			if (mobileTriggerEl) {
				mobileTriggerEl.hidden = true;
			}
			renderSidenotes();
			syncActiveHighlight();
		}
	}

	function syncUtilCounts() {
		const commentTotal = totalThreadCount(getComments());
		if (utilCommentsCount) {
			utilCommentsCount.textContent =
				commentTotal > 99 ? "99+" : String(commentTotal);
			utilCommentsCount.hidden = commentTotal === 0;
		}
		if (utilAnnotCount && annotatable) {
			const annotTotal = getAnnotations().length;
			utilAnnotCount.textContent = annotTotal > 99 ? "99+" : String(annotTotal);
			utilAnnotCount.hidden = annotTotal === 0;
		}
	}

	function rebuildAnchors() {
		if (!proseEl) {
			return;
		}
		textIndex = buildTextIndex(proseEl);
		anchored = [];
		orphaned = [];

		for (const item of getAnnotations()) {
			if (!item.quote) {
				continue;
			}
			const start = findAnchorOffset(
				textIndex.text,
				item.quote.exact,
				item.quote.prefix,
				item.quote.suffix,
			);
			if (start === -1) {
				orphaned.push(item);
				continue;
			}
			const end = start + item.quote.exact.length;
			const split = splitRangesByCode(textIndex.segments, start, end);
			if (split) {
				anchored.push({
					item,
					start,
					end,
					proseRanges: split.prose,
					codeRanges: split.code,
					allRanges: split.all,
					primaryRange: split.primary,
					lastRange: split.last,
				});
			} else {
				orphaned.push(item);
			}
		}

		clusters = clusterAnnotations(anchored);

		setHighlightRanges(
			"mk-annot",
			anchored.flatMap((a) => a.proseRanges),
		);
		setHighlightRanges(
			"mk-annot-code",
			anchored.flatMap((a) => a.codeRanges),
		);
		syncActiveHighlight();
	}

	const draftStorageKey = `mk-comment-draft:${pageKey}`;

	function readSavedDraft(): string {
		try {
			return sessionStorage.getItem(draftStorageKey) ?? "";
		} catch {
			return "";
		}
	}

	function writeSavedDraft(value: string) {
		try {
			if (value.trim()) {
				sessionStorage.setItem(draftStorageKey, value);
			} else {
				sessionStorage.removeItem(draftStorageKey);
			}
		} catch {}
	}

	function renderComposerInner(quote: DiscussionQuote): string {
		const actionHtml = user
			? `<button class="comment-cancel-btn" data-close-composer type="button">Cancel</button>
				<button class="comment-submit-btn" type="submit">Post</button>`
			: `<a class="comment-auth-link is-compact" href="${escapeHtml(signInHref())}" title="Sign in with GitHub">${GITHUB_SVG}<span>Sign in to post</span></a>`;

		return `<div class="sidenote-composer-head">
			<blockquote class="sidenote-quote">${escapeHtml(quote.exact)}</blockquote>
			<button class="sidenote-close-btn" data-close-composer type="button" aria-label="Close">${CLOSE_SVG}</button>
		</div>
		<form class="comment-form is-sidenote" data-comment-form="annotation">
			<textarea class="comment-textarea is-compact" name="body" rows="2" maxlength="4000" placeholder="Add a margin note..." required></textarea>
			<div class="comment-box-bar">
				<span class="comment-form-error" hidden></span>
				<div class="comment-form-btns">${actionHtml}</div>
			</div>
		</form>`;
	}

	function layoutSidenotes() {
		if (!railEl || !articlePlate || !isWideLayout()) {
			return;
		}
		const plateTop = articlePlate.getBoundingClientRect().top;

		interface PositionedCard {
			el: HTMLElement;
			targetY: number;
		}
		const placed: PositionedCard[] = [];

		for (const card of railEl.querySelectorAll<HTMLElement>(
			"[data-sidenote-cluster]",
		)) {
			const cid = card.dataset.sidenoteCluster;
			const cl = clusters.find((c) => c.id === cid);
			if (!cl) {
				continue;
			}
			const top = rangeAnchorTop(cl.primaryRange);
			placed.push({ el: card, targetY: Math.max(0, top - plateTop - 4) });
		}

		const composerCard = railEl.querySelector<HTMLElement>(
			"[data-sidenote-composer]",
		);
		if (composerCard && composerDraft) {
			const top = rangeAnchorTop(composerDraft.primaryRange);
			placed.push({
				el: composerCard,
				targetY: Math.max(0, top - plateTop - 4),
			});
		}

		const triggerBtn = railEl.querySelector<HTMLElement>(
			"[data-sidenote-trigger]",
		);
		if (triggerBtn && pendingDraft && !composerDraft) {
			const top = rangeAnchorTop(pendingDraft.primaryRange);
			placed.push({
				el: triggerBtn,
				targetY: Math.max(0, top - plateTop - 2),
			});
		}

		placed.sort((a, b) => a.targetY - b.targetY);

		let cursorY = 0;
		for (const item of placed) {
			const top = Math.max(item.targetY, cursorY);
			item.el.style.top = `${Math.round(top)}px`;
			const h = item.el.offsetHeight || 40;
			cursorY = top + h + 14;
		}
	}

	function renderSidenotes() {
		if (!railEl) {
			return;
		}

		if (!isWideLayout()) {
			railEl.replaceChildren();

			return;
		}

		// Preserve any open reply textarea or composer draft value across re-renders.
		const existingComposerText =
			railEl.querySelector<HTMLTextAreaElement>(
				"[data-sidenote-composer] textarea",
			)?.value ?? "";

		const parts: string[] = [];

		for (const cl of clusters) {
			const isActive = activeClusterId === cl.id;
			const isHover = hoveredClusterId === cl.id;
			const entriesHtml = cl.items
				.map((it) =>
					renderEntryHtml(it, user, { canReply: true, compact: true }),
				)
				.join("");
			parts.push(
				`<div class="sidenote-card${isActive ? " is-active" : ""}${isHover ? " is-hover" : ""}" data-sidenote-cluster="${escapeHtml(cl.id)}">${entriesHtml}</div>`,
			);
		}

		if (composerDraft) {
			parts.push(
				`<div class="sidenote-composer" data-sidenote-composer>${renderComposerInner(composerDraft.quote)}</div>`,
			);
		} else if (pendingDraft) {
			parts.push(
				`<button class="sidenote-trigger" data-sidenote-trigger type="button">${PEN_SVG}<span>Annotate</span></button>`,
			);
		}

		railEl.innerHTML = parts.join("");

		if (existingComposerText) {
			const ta = railEl.querySelector<HTMLTextAreaElement>(
				"[data-sidenote-composer] textarea",
			);
			if (ta) {
				ta.value = existingComposerText;
			}
		}

		layoutSidenotes();
	}

	function openNarrowInlineSlip(options: {
		block: HTMLElement;
		cluster?: SidenoteCluster;
		draft?: SelectionDraft;
	}) {
		removeInlineSlip();
		if (!proseEl) {
			return;
		}
		const slip = document.createElement("div");
		slip.className = "inline-annot-slip";

		const quoteText =
			options.draft?.quote.exact ??
			options.cluster?.items[0]?.quote?.exact ??
			"";

		const entriesHtml = options.cluster
			? options.cluster.items
					.map((it) =>
						renderEntryHtml(it, user, { canReply: true, compact: true }),
					)
					.join("")
			: "";

		const slipActionHtml = user
			? '<button class="comment-submit-btn" type="submit">Post</button>'
			: `<a class="comment-auth-link is-compact" href="${escapeHtml(signInHref())}" title="Sign in with GitHub">${GITHUB_SVG}<span>Sign in with GitHub</span></a>`;

		const composerHtml = options.draft
			? renderComposerInner(options.draft.quote)
			: `<div class="sidenote-composer-head">
					<blockquote class="sidenote-quote">${escapeHtml(quoteText)}</blockquote>
					<button class="sidenote-close-btn" data-close-slip type="button" aria-label="Close">${CLOSE_SVG}</button>
				</div>
				${entriesHtml}
				<form class="comment-form is-sidenote is-separated" data-comment-form="annotation">
					<textarea class="comment-textarea is-compact" name="body" rows="2" maxlength="4000" placeholder="Add a margin note..." required></textarea>
					<div class="comment-box-bar">
						<span class="comment-form-error" hidden></span>
						<div class="comment-form-btns">${slipActionHtml}</div>
					</div>
				</form>`;

		slip.innerHTML = options.draft
			? `${composerHtml}${entriesHtml ? `<div class="inline-annot-existing">${entriesHtml}</div>` : ""}`
			: composerHtml;

		// Insert immediately after the enclosing block (or inside <li> to keep list markup valid).
		options.block.insertAdjacentElement(
			options.block.tagName === "LI" ? "beforeend" : "afterend",
			slip,
		);
		activeInlineSlip = slip;
		wireFormContainer(slip);

		if (options.draft) {
			composerDraft = options.draft;
		} else if (options.cluster?.items[0]?.quote) {
			composerDraft = {
				quote: options.cluster.items[0].quote,
				proseRanges: options.cluster.proseRanges,
				codeRanges: options.cluster.codeRanges,
				primaryRange: options.cluster.primaryRange,
				anchorBlock: options.block,
			};
		}
		syncActiveHighlight();

		if (options.draft) {
			slip.querySelector<HTMLTextAreaElement>("textarea")?.focus();
		}
	}

	function renderOrphaned() {
		if (!orphanedEl) {
			return;
		}
		if (orphaned.length === 0) {
			orphanedEl.hidden = true;
			orphanedEl.replaceChildren();

			return;
		}
		orphanedEl.hidden = false;
		orphanedEl.innerHTML = `<details class="orphaned-details">
			<summary>${orphaned.length} unanchored ${orphaned.length === 1 ? "annotation" : "annotations"}</summary>
			<div class="orphaned-list">${orphaned
				.map((it) => {
					const quote = it.quote
						? `<div class="orphaned-quote">${escapeHtml(it.quote.exact)}</div>`
						: "";

					return `<div class="orphaned-item">${quote}${renderEntryHtml(it, user, { canReply: false, compact: true })}</div>`;
				})
				.join("")}</div>
		</details>`;
	}

	function renderAuthHeader() {
		if (!authEl) {
			return;
		}
		if (user) {
			const avatar = user.avatar
				? `<img class="comment-user-avatar" src="${escapeHtml(user.avatar)}" alt="" />`
				: "";
			authEl.innerHTML = `<div class="comment-user">${avatar}<span>@${escapeHtml(user.login)}</span><span class="comment-user-sep" aria-hidden="true">/</span><button class="comment-signout-btn" id="discussion-signout" type="button">Sign out</button></div>`;
		} else {
			authEl.innerHTML = "";
		}
	}

	function renderMainComposer() {
		if (!composerEl) {
			return;
		}
		composerEl.hidden = false;
		const existingValue =
			composerEl.querySelector<HTMLTextAreaElement>("textarea")?.value ??
			readSavedDraft();
		const actionHtml = user
			? '<button class="comment-submit-btn" type="submit">Post</button>'
			: `<a class="comment-auth-link" href="${escapeHtml(signInHref("#comments"))}">${GITHUB_SVG}<span>Sign in with GitHub</span></a>`;

		composerEl.innerHTML = `<form class="comment-form" data-comment-form="main">
			<div class="comment-box">
				<textarea class="comment-textarea" name="body" rows="3" maxlength="4000" placeholder="Write a comment..." required></textarea>
				<div class="comment-box-bar">
					<span class="comment-form-error" hidden></span>
					<div class="comment-form-btns">${actionHtml}</div>
				</div>
			</div>
		</form>`;

		const ta = composerEl.querySelector<HTMLTextAreaElement>("textarea");
		if (ta) {
			if (existingValue) {
				ta.value = existingValue;
			}
			ta.addEventListener(
				"input",
				() => {
					writeSavedDraft(ta.value);
				},
				{ signal },
			);
		}
	}

	function renderCommentList() {
		const comments = getComments();
		const total = totalThreadCount(comments);
		if (countEl) {
			countEl.textContent = String(total);
			countEl.hidden = total === 0;
		}
		if (!listEl) {
			return;
		}
		if (comments.length === 0) {
			listEl.innerHTML = '<p class="comment-empty">No comments yet.</p>';

			return;
		}
		listEl.innerHTML = comments
			.map((item) => renderEntryHtml(item, user, { canReply: true }))
			.join("");
	}

	function renderAll() {
		renderAuthHeader();
		renderMainComposer();
		renderCommentList();
		rebuildAnchors();
		renderSidenotes();
		renderOrphaned();
		syncUtilCounts();
	}

	function captureCurrentSelection(): SelectionDraft | null {
		if (!proseEl) {
			return null;
		}
		const sel = window.getSelection();
		if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
			return null;
		}
		const range = sel.getRangeAt(0);
		if (
			nodeToElement(range.startContainer)?.closest(IGNORE_ORIGIN_SELECTOR) ||
			nodeToElement(range.endContainer)?.closest(IGNORE_ORIGIN_SELECTOR)
		) {
			return null;
		}

		textIndex ??= buildTextIndex(proseEl);
		let firstOff: number | null = null;
		let lastOff: number | null = null;

		for (const seg of textIndex.segments) {
			const len = seg.node.length;
			const startCmp = range.comparePoint(seg.node, 0);
			if (startCmp > 0) {
				break;
			}
			const endCmp = range.comparePoint(seg.node, len);
			if (endCmp < 0) {
				continue;
			}
			const localStart =
				range.startContainer === seg.node
					? range.startOffset
					: startCmp === 0
						? 0
						: len;
			const localEnd =
				range.endContainer === seg.node
					? range.endOffset
					: endCmp === 0
						? len
						: 0;
			if (localEnd <= localStart) {
				continue;
			}
			firstOff ??= seg.start + localStart;
			lastOff = seg.start + localEnd;
		}

		if (firstOff === null || lastOff === null || lastOff <= firstOff) {
			return null;
		}

		const rawSlice = textIndex.text.slice(firstOff, lastOff);
		const leadTrim = rawSlice.length - rawSlice.trimStart().length;
		const trailTrim = rawSlice.length - rawSlice.trimEnd().length;
		const a = firstOff + leadTrim;
		const b = lastOff - trailTrim;
		if (b <= a) {
			return null;
		}

		const exact = textIndex.text.slice(a, b);
		if (exact.length < 2 || exact.length > 600) {
			return null;
		}

		const split = splitRangesByCode(textIndex.segments, a, b);
		if (!split) {
			return null;
		}

		const prefix = textIndex.text.slice(Math.max(0, a - CONTEXT_LEN), a);
		const suffix = textIndex.text.slice(b, b + CONTEXT_LEN);

		return {
			quote: { exact, prefix, suffix },
			proseRanges: split.prose,
			codeRanges: split.code,
			primaryRange: split.primary,
			anchorBlock: enclosingBlock(split.last.endContainer, proseEl),
		};
	}

	function openComposerForDraft(draft: SelectionDraft) {
		pendingDraft = null;
		if (mobileTriggerEl) {
			mobileTriggerEl.hidden = true;
		}
		window.getSelection()?.removeAllRanges();

		if (isWideLayout()) {
			composerDraft = draft;
			renderSidenotes();
			syncActiveHighlight();
			railEl
				?.querySelector<HTMLTextAreaElement>(
					"[data-sidenote-composer] textarea",
				)
				?.focus();
		} else if (draft.anchorBlock) {
			openNarrowInlineSlip({ block: draft.anchorBlock, draft });
		}
	}

	function hidePendingTriggers() {
		const hadPending = pendingDraft !== null;
		pendingDraft = null;
		if (mobileTriggerEl) {
			mobileTriggerEl.hidden = true;
		}
		if (hadPending && isWideLayout()) {
			renderSidenotes();
		}
	}

	function handleSelectionEnd() {
		const draft = captureCurrentSelection();
		if (!draft) {
			hidePendingTriggers();

			return;
		}

		if (annotateMode) {
			openComposerForDraft(draft);

			return;
		}

		if (composerDraft) {
			const existingTa = railEl?.querySelector<HTMLTextAreaElement>(
				"[data-sidenote-composer] textarea",
			);
			if (!existingTa || existingTa.value.trim().length === 0) {
				composerDraft = null;
				syncActiveHighlight();
			}
		}

		pendingDraft = draft;
		if (isWideLayout()) {
			renderSidenotes();
		} else if (mobileTriggerEl) {
			const rect = draft.primaryRange.getBoundingClientRect();
			mobileTriggerEl.hidden = false;
			const btnRect = mobileTriggerEl.getBoundingClientRect();
			const left = Math.max(
				12,
				Math.min(
					window.innerWidth - btnRect.width - 12,
					rect.left + rect.width / 2 - btnRect.width / 2,
				),
			);
			const top = Math.min(
				window.innerHeight - btnRect.height - 12,
				rect.bottom + 8,
			);
			mobileTriggerEl.style.left = `${Math.round(left)}px`;
			mobileTriggerEl.style.top = `${Math.round(top)}px`;
		}
	}

	async function submitForm(form: HTMLFormElement) {
		const textarea = form.querySelector<HTMLTextAreaElement>("textarea");
		if (!user) {
			if (textarea && form.dataset.commentForm === "main") {
				writeSavedDraft(textarea.value);
			}
			window.location.href = signInHref(
				form.dataset.commentForm === "annotation" ? "" : "#comments",
			);

			return;
		}
		const submitBtn = form.querySelector<HTMLButtonElement>(
			'button[type="submit"]',
		);
		const errEl = form.querySelector<HTMLElement>(".comment-form-error");
		if (!textarea || !submitBtn) {
			return;
		}
		const body = textarea.value.trim();
		if (!body) {
			return;
		}
		const mode = form.dataset.commentForm;
		const parentId = form.dataset.parentId;

		submitBtn.disabled = true;
		if (errEl) {
			errEl.hidden = true;
			errEl.textContent = "";
		}

		try {
			const reqBody: Record<string, unknown> = {
				pageKey,
				body,
				kind: mode === "annotation" ? "annotation" : "comment",
			};
			if (parentId) {
				reqBody.parentId = parentId;
			} else if (mode === "annotation" && composerDraft) {
				reqBody.quote = composerDraft.quote;
			}

			const res = await fetch("/api/discussions", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(reqBody),
			});
			const data: {
				item?: DiscussionItem | DiscussionReply;
				error?: string;
			} = await res.json();
			if (!res.ok || !data.item) {
				throw new Error(data.error ?? "Failed to post");
			}

			if (parentId) {
				const parent = items.find((it) => it.id === parentId);
				parent?.replies.push(data.item as DiscussionReply);
			} else {
				items.push(data.item as DiscussionItem);
				if (mode === "annotation") {
					activeClusterId = data.item.id;
					composerDraft = null;
					removeInlineSlip();
				}
			}
			textarea.value = "";
			if (mode === "main") {
				writeSavedDraft("");
			}
			renderAll();
		} catch (error) {
			if (errEl) {
				errEl.textContent =
					error instanceof Error ? error.message : "Failed to post";
				errEl.hidden = false;
			}
		} finally {
			submitBtn.disabled = false;
		}
	}

	function findEntryById(id: string): {
		entry: DiscussionItem | DiscussionReply;
		parent?: DiscussionItem;
	} | null {
		for (const item of items) {
			if (item.id === id) {
				return { entry: item };
			}
			for (const reply of item.replies) {
				if (reply.id === id) {
					return { entry: reply, parent: item };
				}
			}
		}

		return null;
	}

	async function handleActionClick(event: Event, container: HTMLElement) {
		const target = event.target as HTMLElement | null;

		if (target?.closest("[data-close-composer]")) {
			composerDraft = null;
			removeInlineSlip();
			renderSidenotes();
			syncActiveHighlight();

			return;
		}

		if (target?.closest("[data-close-slip]")) {
			composerDraft = null;
			activeClusterId = null;
			removeInlineSlip();
			syncActiveHighlight();

			return;
		}

		if (target?.closest("[data-sidenote-trigger]")) {
			if (pendingDraft) {
				openComposerForDraft(pendingDraft);
			}

			return;
		}

		const signoutBtn = target?.closest<HTMLButtonElement>(
			"#discussion-signout",
		);
		if (signoutBtn) {
			signoutBtn.disabled = true;
			await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
			user = null;
			for (const it of items) {
				it.reactedByMe = false;
				for (const r of it.replies) {
					r.reactedByMe = false;
				}
			}
			renderAll();

			return;
		}

		const reactBtn = target?.closest<HTMLButtonElement>("[data-react-id]");
		if (reactBtn) {
			if (!user) {
				window.location.href = signInHref("#comments");

				return;
			}
			const id = reactBtn.dataset.reactId;
			if (!id) {
				return;
			}
			reactBtn.disabled = true;
			try {
				const res = await fetch(
					`/api/discussions/${encodeURIComponent(id)}/react`,
					{ method: "POST" },
				);
				if (res.ok) {
					const data: { reacted: boolean; count: number } = await res.json();
					const found = findEntryById(id);
					if (found) {
						found.entry.reactedByMe = data.reacted;
						found.entry.reactionCount = data.count;
					}
					renderCommentList();
					renderSidenotes();
					if (activeInlineSlip && activeClusterId && !isWideLayout()) {
						const cl = clusters.find((c) => c.id === activeClusterId);
						const block =
							cl && proseEl
								? enclosingBlock(cl.lastRange.endContainer, proseEl)
								: null;
						if (cl && block) {
							openNarrowInlineSlip({ block, cluster: cl });
						}
					}
				}
			} finally {
				reactBtn.disabled = false;
			}

			return;
		}

		const replyOpenBtn =
			target?.closest<HTMLButtonElement>("[data-reply-open]");
		if (replyOpenBtn) {
			const parentId = replyOpenBtn.dataset.replyOpen;
			if (!parentId) {
				return;
			}
			const slot = container.querySelector<HTMLElement>(
				`[data-reply-slot="${CSS.escape(parentId)}"]`,
			);
			if (!slot) {
				return;
			}
			if (slot.childElementCount > 0) {
				slot.replaceChildren();
				requestAnimationFrame(layoutSidenotes);

				return;
			}
			for (const other of container.querySelectorAll<HTMLElement>(
				"[data-reply-slot]",
			)) {
				other.replaceChildren();
			}
			const isCompact = Boolean(
				container.closest(".sidenotes-rail, .inline-annot-slip"),
			);
			slot.innerHTML = `<form class="comment-form is-reply" data-comment-form="reply" data-parent-id="${escapeHtml(parentId)}">
				<div class="comment-box">
					<textarea class="comment-textarea${isCompact ? " is-compact" : ""}" name="body" rows="2" maxlength="4000" placeholder="Write a reply..." required></textarea>
					<div class="comment-box-bar">
						<span class="comment-form-error" hidden></span>
						<div class="comment-form-btns">
							<button class="comment-cancel-btn" data-reply-cancel type="button">Cancel</button>
							<button class="comment-submit-btn" type="submit">Reply</button>
						</div>
					</div>
				</div>
			</form>`;
			slot.querySelector<HTMLTextAreaElement>("textarea")?.focus();
			requestAnimationFrame(layoutSidenotes);

			return;
		}

		const cancelBtn = target?.closest<HTMLButtonElement>("[data-reply-cancel]");
		if (cancelBtn) {
			cancelBtn.closest("[data-reply-slot]")?.replaceChildren();
			requestAnimationFrame(layoutSidenotes);

			return;
		}

		const deleteBtn = target?.closest<HTMLButtonElement>("[data-delete-id]");
		if (deleteBtn) {
			const id = deleteBtn.dataset.deleteId;
			if (!id) {
				return;
			}
			if (deleteBtn.dataset.armed !== "true") {
				deleteBtn.dataset.armed = "true";
				deleteBtn.textContent = "Confirm?";
				window.setTimeout(() => {
					if (deleteBtn.isConnected && deleteBtn.dataset.armed === "true") {
						delete deleteBtn.dataset.armed;
						deleteBtn.textContent = "Delete";
					}
				}, 3000);

				return;
			}
			deleteBtn.disabled = true;
			const res = await fetch(`/api/discussions/${encodeURIComponent(id)}`, {
				method: "DELETE",
			});
			if (res.ok) {
				const found = findEntryById(id);
				if (found?.parent) {
					found.parent.replies = found.parent.replies.filter(
						(r) => r.id !== id,
					);
				} else {
					items = items.filter((it) => it.id !== id);
					if (activeClusterId === id) {
						activeClusterId = null;
					}
				}
				removeInlineSlip();
				renderAll();
			} else {
				deleteBtn.disabled = false;
				delete deleteBtn.dataset.armed;
				deleteBtn.textContent = "Delete";
			}

			return;
		}

		const card = target?.closest<HTMLElement>("[data-sidenote-cluster]");
		if (card && !target?.closest("a, button, textarea")) {
			const cid = card.dataset.sidenoteCluster ?? null;
			activeClusterId = activeClusterId === cid ? null : cid;
			syncActiveCardClasses();
			syncActiveHighlight();
		}
	}

	function wireFormContainer(container: HTMLElement) {
		container.addEventListener(
			"click",
			(event) => {
				void handleActionClick(event, container);
			},
			{ signal },
		);

		container.addEventListener(
			"submit",
			(event) => {
				const form = (
					event.target as HTMLElement | null
				)?.closest<HTMLFormElement>("[data-comment-form]");
				if (form) {
					event.preventDefault();
					void submitForm(form);
				}
			},
			{ signal },
		);

		container.addEventListener(
			"input",
			(event) => {
				const ta = (
					event.target as HTMLElement | null
				)?.closest<HTMLTextAreaElement>("textarea.comment-textarea");
				if (!ta) {
					return;
				}
				ta.style.height = "auto";
				ta.style.height = `${ta.scrollHeight}px`;
				if (container === railEl) {
					layoutSidenotes();
				}
			},
			{ signal },
		);

		container.addEventListener(
			"keydown",
			(event) => {
				const ta = (
					event.target as HTMLElement | null
				)?.closest<HTMLTextAreaElement>("textarea");
				if (!ta) {
					return;
				}
				if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
					const form = ta.closest<HTMLFormElement>("[data-comment-form]");
					if (form) {
						event.preventDefault();
						void submitForm(form);
					}
				}
			},
			{ signal },
		);
	}

	wireFormContainer(root);
	if (railEl) {
		wireFormContainer(railEl);

		railEl.addEventListener(
			"pointerdown",
			(event) => {
				if (
					(event.target as HTMLElement | null)?.closest(
						"[data-sidenote-trigger]",
					)
				) {
					event.preventDefault();
				}
			},
			{ signal },
		);

		railEl.addEventListener(
			"mouseover",
			(event) => {
				const card = (event.target as HTMLElement | null)?.closest<HTMLElement>(
					"[data-sidenote-cluster]",
				);
				const nextId = card?.dataset.sidenoteCluster ?? null;
				if (nextId !== hoveredClusterId) {
					hoveredClusterId = nextId;
					syncActiveHighlight();
				}
			},
			{ signal },
		);

		railEl.addEventListener(
			"mouseleave",
			() => {
				if (hoveredClusterId !== null) {
					hoveredClusterId = null;
					syncActiveHighlight();
				}
			},
			{ signal },
		);
	}
	if (orphanedEl) {
		wireFormContainer(orphanedEl);
	}

	if (utilAnnotBtn && annotatable) {
		utilAnnotBtn.addEventListener(
			"pointerdown",
			(event) => {
				// Keep text selection alive when clicking the Annotate toggle button.
				event.preventDefault();
			},
			{ signal },
		);
		utilAnnotBtn.addEventListener(
			"click",
			() => {
				const draft = captureCurrentSelection();
				if (draft) {
					openComposerForDraft(draft);

					return;
				}
				setAnnotateMode(!annotateMode);
			},
			{ signal },
		);
	}

	if (mobileTriggerEl) {
		mobileTriggerEl.addEventListener(
			"pointerdown",
			(event) => {
				event.preventDefault();
			},
			{ signal },
		);
		mobileTriggerEl.addEventListener(
			"click",
			() => {
				if (pendingDraft) {
					openComposerForDraft(pendingDraft);
				}
			},
			{ signal },
		);
	}

	if (proseEl) {
		document.addEventListener(
			"selectionchange",
			() => {
				const sel = window.getSelection();
				if (!sel || sel.isCollapsed) {
					hidePendingTriggers();
				}
			},
			{ signal },
		);

		document.addEventListener(
			"keydown",
			(event) => {
				if (event.key !== "Escape") {
					return;
				}
				if (composerDraft || activeInlineSlip || activeClusterId) {
					composerDraft = null;
					activeClusterId = null;
					removeInlineSlip();
					renderSidenotes();
					syncActiveHighlight();
				}
				if (annotateMode) {
					setAnnotateMode(false);
				}
			},
			{ signal },
		);

		let pointerStartedInArticle = false;

		document.addEventListener(
			"pointerdown",
			(event) => {
				const target = event.target as HTMLElement | null;
				pointerStartedInArticle = Boolean(
					target &&
						!target.closest(
							`${IGNORE_ORIGIN_SELECTOR}, .copy-code, button, input, textarea`,
						),
				);
			},
			{ signal },
		);

		document.addEventListener(
			"pointerup",
			() => {
				if (!pointerStartedInArticle) {
					return;
				}
				pointerStartedInArticle = false;
				requestAnimationFrame(handleSelectionEnd);
			},
			{ signal },
		);

		proseEl.addEventListener(
			"keyup",
			() => {
				requestAnimationFrame(handleSelectionEnd);
			},
			{ signal },
		);

		proseEl.addEventListener(
			"pointermove",
			(event) => {
				if (clusters.length === 0) {
					return;
				}
				const hit = clusters.find((cl) =>
					cl.allRanges.some((r) =>
						pointInRange(r, event.clientX, event.clientY),
					),
				);
				proseEl.classList.toggle("is-over-annot", Boolean(hit));
				const nextHover = hit?.id ?? null;
				if (nextHover !== hoveredClusterId) {
					hoveredClusterId = nextHover;
					if (railEl) {
						for (const card of railEl.querySelectorAll<HTMLElement>(
							"[data-sidenote-cluster]",
						)) {
							card.classList.toggle(
								"is-hover",
								card.dataset.sidenoteCluster === nextHover,
							);
						}
					}
					syncActiveHighlight();
				}
			},
			{ signal },
		);

		proseEl.addEventListener(
			"pointerleave",
			() => {
				proseEl.classList.remove("is-over-annot");
				if (hoveredClusterId !== null) {
					hoveredClusterId = null;
					if (railEl) {
						for (const card of railEl.querySelectorAll<HTMLElement>(
							"[data-sidenote-cluster]",
						)) {
							card.classList.remove("is-hover");
						}
					}
					syncActiveHighlight();
				}
			},
			{ signal },
		);

		proseEl.addEventListener(
			"click",
			(event) => {
				const sel = window.getSelection();
				if (sel && !sel.isCollapsed) {
					return;
				}
				const target = event.target as HTMLElement | null;
				if (
					target?.closest(
						"a, img, button, input, textarea, .copy-code, .inline-annot-slip",
					)
				) {
					return;
				}
				const hit = clusters.find((cl) =>
					cl.allRanges.some((r) =>
						pointInRange(r, event.clientX, event.clientY),
					),
				);
				if (!hit) {
					if (activeClusterId) {
						activeClusterId = null;
						syncActiveCardClasses();
						syncActiveHighlight();
					}

					return;
				}

				if (isWideLayout()) {
					activeClusterId = activeClusterId === hit.id ? null : hit.id;
					syncActiveCardClasses();
					syncActiveHighlight();
				} else {
					const block = enclosingBlock(hit.lastRange.endContainer, proseEl);
					if (block) {
						activeClusterId = hit.id;
						openNarrowInlineSlip({ block, cluster: hit });
					}
				}
			},
			{ signal },
		);

		// Reflow sidenotes when viewport resizes, code blocks scroll, or images finish loading.
		proseEl.addEventListener(
			"scroll",
			(event) => {
				if ((event.target as HTMLElement | null)?.closest("pre")) {
					layoutSidenotes();
				}
			},
			{ capture: true, passive: true, signal },
		);
		window.addEventListener(
			"resize",
			() => {
				renderSidenotes();
				if (isWideLayout()) {
					removeInlineSlip();
				}
			},
			{ signal },
		);
		proseEl.addEventListener(
			"load",
			() => {
				requestAnimationFrame(layoutSidenotes);
			},
			{ capture: true, signal },
		);
		if (document.fonts?.ready) {
			void document.fonts.ready.then(() => {
				if (!signal.aborted) {
					layoutSidenotes();
				}
			});
		}
	}

	async function loadDiscussions() {
		try {
			const res = await fetch(
				`/api/discussions?page=${encodeURIComponent(pageKey)}`,
				{ signal },
			);
			if (!res.ok) {
				throw new Error(`HTTP ${res.status}`);
			}
			const data: DiscussionsResponse = await res.json();
			if (signal.aborted) {
				return;
			}
			user = data.user;
			items = data.items;
			renderAll();
		} catch (error) {
			if (signal.aborted) {
				return;
			}
			console.error(error);
			if (listEl) {
				listEl.innerHTML =
					'<p class="comment-empty">Discussions are temporarily unavailable.</p>';
			}
		}
	}

	void loadDiscussions();
});
