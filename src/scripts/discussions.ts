import type { SessionUser } from "../lib/auth";
import type {
	DiscussionItem,
	DiscussionQuote,
	DiscussionReply,
} from "../lib/discussions-db";
import { escapeHtml, formatDate } from "../lib/format";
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
}

interface TextIndex {
	text: string;
	segments: TextSegment[];
}

interface AnchoredAnnotation {
	item: DiscussionItem;
	start: number;
	end: number;
	range: Range;
}

const THUMB_SVG =
	'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10v12M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"></path></svg>';

const GITHUB_SVG =
	'<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2C6.475 2 2 6.475 2 12a9.994 9.994 0 0 0 6.838 9.488c.5.087.687-.213.687-.476 0-.237-.013-1.024-.013-1.862-2.512.463-3.162-.612-3.362-1.175-.113-.288-.6-1.175-1.025-1.413-.35-.187-.85-.65-.013-.662.788-.013 1.35.725 1.538 1.025.9 1.512 2.338 1.087 2.912.825.088-.65.35-1.087.638-1.337-2.225-.25-4.55-1.113-4.55-4.938 0-1.088.387-1.987 1.025-2.688-.1-.25-.45-1.275.1-2.65 0 0 .837-.262 2.75 1.026a9.28 9.28 0 0 1 2.5-.338c.85 0 1.7.112 2.5.337 1.912-1.3 2.75-1.024 2.75-1.024.55 1.375.2 2.4.1 2.65.637.7 1.025 1.587 1.025 2.687 0 3.838-2.337 4.688-4.562 4.938.362.312.675.912.675 1.85 0 1.337-.013 2.412-.013 2.75 0 .262.188.574.688.474A10.016 10.016 0 0 0 22 12c0-5.525-4.475-10-10-10Z"></path></svg>';

const SKIP_SELECTOR = "pre, button, script, style, svg, .copy-code";
const CONTEXT_LEN = 48;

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
		segments.push({ node: textNode, start, end: offset });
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

function boundaryToOffset(
	segments: TextSegment[],
	node: Node,
	offset: number,
): number | null {
	if (node.nodeType === Node.TEXT_NODE) {
		const seg = segments.find((s) => s.node === node);

		return seg ? seg.start + offset : null;
	}
	// Resolve element boundary to nearest contained text segment.
	const targetChild = node.childNodes[offset];
	if (targetChild) {
		const seg = segments.find((s) => targetChild.contains(s.node));
		if (seg) {
			return seg.start;
		}
	}
	for (let i = segments.length - 1; i >= 0; i--) {
		const seg = segments[i];
		if (node.contains(seg.node)) {
			return seg.end;
		}
	}

	return null;
}

const formatUnixDate = (unixSeconds: number): string =>
	formatDate(new Date(unixSeconds * 1000));

function signInHref(hash = ""): string {
	const next = `${window.location.pathname}${window.location.search}${hash}`;

	return `/api/auth/github?next=${encodeURIComponent(next)}`;
}

function renderEntryHtml(
	entry: DiscussionItem | DiscussionReply,
	user: SessionUser | null,
	options: {
		canReply: boolean;
		showQuote?: boolean;
		orphaned?: boolean;
	},
): string {
	const canDelete = Boolean(
		user && (user.id === entry.authorId || user.isAdmin),
	);
	const quote = "quote" in entry ? entry.quote : null;

	const quoteHtml =
		options.showQuote && quote
			? options.orphaned
				? `<div class="annot-card-quote is-orphaned">${escapeHtml(quote.exact)}</div>`
				: `<button class="annot-card-quote" data-jump-annot="${escapeHtml(entry.id)}" type="button" title="Jump to passage">${escapeHtml(quote.exact)}</button>`
			: "";

	const avatarHtml = entry.authorAvatar
		? `<img class="comment-avatar" src="${escapeHtml(entry.authorAvatar)}" alt="" loading="lazy" decoding="async" />`
		: "";

	const authorHtml = entry.authorUrl
		? `<a class="comment-author" href="${escapeHtml(entry.authorUrl)}" target="_blank" rel="noopener">${escapeHtml(entry.authorLogin)}</a>`
		: `<span class="comment-author">${escapeHtml(entry.authorLogin)}</span>`;

	const reactCount =
		entry.reactionCount > 0 ? `<span>${entry.reactionCount}</span>` : "";

	const repliesHtml =
		"replies" in entry && entry.replies.length > 0
			? `<div class="comment-replies">${entry.replies
					.map((r) => renderEntryHtml(r, user, { canReply: false }))
					.join("")}</div>`
			: "";

	return `<div class="comment-item" id="comment-${escapeHtml(entry.id)}" data-entry-id="${escapeHtml(entry.id)}">
		${quoteHtml}
		<div class="comment-meta">
			${avatarHtml}
			${authorHtml}
			<time class="comment-date">${escapeHtml(formatUnixDate(entry.createdAt))}</time>
		</div>
		<div class="comment-body">${entry.bodyHtml}</div>
		<div class="comment-actions">
			<button class="comment-act-btn${entry.reactedByMe ? " is-on" : ""}" data-react-id="${escapeHtml(entry.id)}" type="button" aria-pressed="${entry.reactedByMe}" title="${user ? "Like" : "Sign in with GitHub to react"}">${THUMB_SVG}${reactCount}</button>
			${options.canReply && user ? `<button class="comment-act-btn" data-reply-open="${escapeHtml(entry.id)}" type="button">Reply</button>` : ""}
			${canDelete ? `<button class="comment-act-btn is-danger" data-delete-id="${escapeHtml(entry.id)}" type="button">Delete</button>` : ""}
		</div>
		<div class="reply-slot" data-reply-slot="${escapeHtml(entry.id)}"></div>
		${repliesHtml}
	</div>`;
}

onPageLoad((signal) => {
	const root = document.querySelector<HTMLElement>("[data-discussion-root]");
	if (!root) {
		return;
	}

	const pageKey = root.dataset.pageKey ?? window.location.pathname;
	const annotatable = root.dataset.annotatable === "true";

	const titleEl = root.querySelector<HTMLElement>("#discussion-title");
	const authEl = root.querySelector<HTMLElement>("#discussion-auth");
	const composerEl = root.querySelector<HTMLElement>("#discussion-composer");
	const listEl = root.querySelector<HTMLElement>("#discussion-list");

	const proseEl = annotatable
		? document.querySelector<HTMLElement>(".prose")
		: null;
	const summaryEl = annotatable
		? document.querySelector<HTMLElement>("#annot-summary")
		: null;
	const popoverEl = document.querySelector<HTMLElement>("#annot-popover");
	const drawerEl = document.querySelector<HTMLDialogElement>("#annot-drawer");
	const drawerTitleEl = drawerEl?.querySelector<HTMLElement>(
		"#annot-drawer-title",
	);
	const drawerBodyEl =
		drawerEl?.querySelector<HTMLElement>("#annot-drawer-body");
	const drawerFootEl =
		drawerEl?.querySelector<HTMLElement>("#annot-drawer-foot");

	let user: SessionUser | null = null;
	let items: DiscussionItem[] = [];
	let textIndex: TextIndex | null = proseEl ? buildTextIndex(proseEl) : null;
	let anchored: AnchoredAnnotation[] = [];
	let activePulseTimer: number | null = null;
	let pendingSelection: DiscussionQuote | null = null;
	let drawerState:
		| { mode: "closed" }
		| { mode: "all" }
		| { mode: "passage"; quote: DiscussionQuote } = { mode: "closed" };

	function clearHighlights() {
		if (activePulseTimer !== null) {
			window.clearTimeout(activePulseTimer);
			activePulseTimer = null;
		}
		if (supportsCssHighlights()) {
			CSS.highlights.delete("mk-annot");
			CSS.highlights.delete("mk-annot-active");
		}
		proseEl?.classList.remove("is-over-annot");
	}

	signal.addEventListener(
		"abort",
		() => {
			clearHighlights();
			if (popoverEl) {
				popoverEl.hidden = true;
			}
			if (drawerEl?.open) {
				drawerEl.close();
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

	function setActiveRanges(ranges: Range[]) {
		if (!supportsCssHighlights()) {
			return;
		}
		if (ranges.length === 0) {
			CSS.highlights.delete("mk-annot-active");
		} else {
			CSS.highlights.set("mk-annot-active", new Highlight(...ranges));
		}
	}

	function rebuildAnchors() {
		if (!proseEl) {
			return;
		}
		textIndex ??= buildTextIndex(proseEl);
		anchored = [];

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
				continue;
			}
			const end = start + item.quote.exact.length;
			const range = rangeFromOffsets(textIndex.segments, start, end);
			if (range) {
				anchored.push({ item, start, end, range });
			}
		}

		if (supportsCssHighlights()) {
			if (anchored.length > 0) {
				CSS.highlights.set(
					"mk-annot",
					new Highlight(...anchored.map((a) => a.range)),
				);
			} else {
				CSS.highlights.delete("mk-annot");
			}
		}
	}

	function renderSummary() {
		if (!summaryEl) {
			return;
		}
		const annots = getAnnotations();
		const count = annots.length;
		summaryEl.hidden = false;
		summaryEl.innerHTML =
			count > 0
				? `<button class="annot-summary-btn" data-open-all-annots type="button">${count} ${count === 1 ? "annotation" : "annotations"}</button><span class="annot-summary-hint">Select text to annotate</span>`
				: `<span class="annot-summary-empty">No annotations yet</span><span class="annot-summary-hint">Select text to annotate</span>`;
	}

	function renderAuthHeader() {
		if (!authEl) {
			return;
		}
		if (user) {
			const avatar = user.avatar
				? `<img class="comment-user-avatar" src="${escapeHtml(user.avatar)}" alt="" />`
				: "";
			authEl.innerHTML = `<div class="comment-user">${avatar}<span>@${escapeHtml(user.login)}</span><button class="comment-signout-btn" id="discussion-signout" type="button">Sign out</button></div>`;
		} else {
			authEl.innerHTML = `<a class="comment-signin-btn" href="${escapeHtml(signInHref("#comments"))}">${GITHUB_SVG}<span>Sign in with GitHub</span></a>`;
		}
	}

	function renderMainComposer() {
		if (!composerEl) {
			return;
		}
		if (!user) {
			composerEl.hidden = true;
			composerEl.innerHTML = "";

			return;
		}
		composerEl.hidden = false;
		if (composerEl.querySelector("textarea")) {
			return;
		}
		composerEl.innerHTML = `<form class="comment-form" data-comment-form="main">
			<textarea class="comment-textarea" name="body" rows="3" maxlength="4000" placeholder="Write a comment..." required></textarea>
			<div class="comment-form-foot">
				<span class="comment-form-error" hidden></span>
				<button class="comment-submit-btn" type="submit">Post</button>
			</div>
		</form>`;
	}

	function renderCommentList() {
		const comments = getComments();
		const total = totalThreadCount(comments);
		if (titleEl) {
			titleEl.textContent = total > 0 ? `Discussion (${total})` : "Discussion";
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

	function matchingAnnotationsForQuote(
		quote: DiscussionQuote,
	): DiscussionItem[] {
		const annots = getAnnotations();
		if (textIndex) {
			const start = findAnchorOffset(
				textIndex.text,
				quote.exact,
				quote.prefix,
				quote.suffix,
			);
			if (start !== -1) {
				const end = start + quote.exact.length;
				const overlapping = anchored
					.filter((a) => a.start < end && a.end > start)
					.map((a) => a.item);
				if (overlapping.length > 0) {
					return overlapping;
				}
			}
		}

		return annots.filter((a) => a.quote?.exact === quote.exact);
	}

	function renderDrawer() {
		if (
			!drawerEl ||
			!drawerTitleEl ||
			!drawerBodyEl ||
			!drawerFootEl ||
			drawerState.mode === "closed"
		) {
			return;
		}

		const anchoredIds = new Set(anchored.map((a) => a.item.id));

		if (drawerState.mode === "all") {
			const annots = getAnnotations();
			drawerTitleEl.textContent =
				annots.length > 0 ? `Annotations (${annots.length})` : "Annotations";
			drawerBodyEl.innerHTML =
				annots.length > 0
					? annots
							.map((item) =>
								renderEntryHtml(item, user, {
									canReply: true,
									showQuote: true,
									orphaned: !anchoredIds.has(item.id),
								}),
							)
							.join("")
					: '<p class="comment-empty">No annotations yet. Select any passage in the article to add one.</p>';
			drawerFootEl.hidden = true;
			drawerFootEl.innerHTML = "";

			return;
		}

		const { quote } = drawerState;
		const matched = matchingAnnotationsForQuote(quote);
		drawerTitleEl.textContent =
			matched.length > 0 ? `Annotations (${matched.length})` : "Annotate";

		const quoteBlock = `<div class="annot-passage">
			<blockquote class="annot-passage-text">${escapeHtml(quote.exact)}</blockquote>
			<button class="annot-copy-quote" data-copy-quote type="button">Copy</button>
		</div>`;

		const entriesHtml =
			matched.length > 0
				? matched
						.map((item) => renderEntryHtml(item, user, { canReply: true }))
						.join("")
				: '<p class="comment-empty">No annotations on this passage yet.</p>';

		drawerBodyEl.innerHTML = `${quoteBlock}<div class="annot-entries">${entriesHtml}</div>`;

		drawerFootEl.hidden = false;
		if (user) {
			const existingDraft =
				drawerFootEl.querySelector<HTMLTextAreaElement>("textarea")?.value ??
				"";
			drawerFootEl.innerHTML = `<form class="comment-form is-drawer" data-comment-form="annotation">
				<textarea class="comment-textarea" name="body" rows="2" maxlength="4000" placeholder="Add an annotation..." required></textarea>
				<div class="comment-form-foot">
					<span class="comment-form-error" hidden></span>
					<button class="comment-submit-btn" type="submit">Post</button>
				</div>
			</form>`;
			const ta = drawerFootEl.querySelector<HTMLTextAreaElement>("textarea");
			if (ta && existingDraft) {
				ta.value = existingDraft;
			}
		} else {
			drawerFootEl.innerHTML = `<a class="comment-signin-btn is-full" href="${escapeHtml(signInHref())}">${GITHUB_SVG}<span>Sign in with GitHub to annotate</span></a>`;
		}
	}

	function renderAll() {
		renderAuthHeader();
		renderMainComposer();
		renderCommentList();
		rebuildAnchors();
		renderSummary();
		renderDrawer();
	}

	function openPassageDrawer(
		quote: DiscussionQuote,
		activeRanges: Range[] = [],
	) {
		if (!drawerEl) {
			return;
		}
		drawerState = { mode: "passage", quote };
		setActiveRanges(activeRanges);
		renderDrawer();
		if (!drawerEl.open) {
			drawerEl.showModal();
		}
		if (user) {
			drawerFootEl?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
		}
	}

	function openAllAnnotationsDrawer() {
		if (!drawerEl) {
			return;
		}
		drawerState = { mode: "all" };
		setActiveRanges([]);
		renderDrawer();
		if (!drawerEl.open) {
			drawerEl.showModal();
		}
	}

	function hidePopover() {
		pendingSelection = null;
		if (popoverEl) {
			popoverEl.hidden = true;
		}
	}

	function updateSelectionPopover() {
		if (!proseEl || !popoverEl || drawerEl?.open) {
			hidePopover();

			return;
		}
		const sel = window.getSelection();
		if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
			hidePopover();

			return;
		}
		const range = sel.getRangeAt(0);
		if (
			!proseEl.contains(range.startContainer) ||
			!proseEl.contains(range.endContainer)
		) {
			hidePopover();

			return;
		}
		const startEl =
			range.startContainer.nodeType === Node.TEXT_NODE
				? range.startContainer.parentElement
				: (range.startContainer as HTMLElement | null);
		const endEl =
			range.endContainer.nodeType === Node.TEXT_NODE
				? range.endContainer.parentElement
				: (range.endContainer as HTMLElement | null);
		if (startEl?.closest(SKIP_SELECTOR) || endEl?.closest(SKIP_SELECTOR)) {
			hidePopover();

			return;
		}

		const exact = sel.toString().trim();
		if (exact.length < 2 || exact.length > 600) {
			hidePopover();

			return;
		}

		textIndex ??= buildTextIndex(proseEl);
		const sOff = boundaryToOffset(
			textIndex.segments,
			range.startContainer,
			range.startOffset,
		);
		const eOff = boundaryToOffset(
			textIndex.segments,
			range.endContainer,
			range.endOffset,
		);
		let prefix = "";
		let suffix = "";
		if (sOff !== null && eOff !== null && eOff > sOff) {
			const rawSlice = textIndex.text.slice(sOff, eOff);
			const leadTrim = rawSlice.length - rawSlice.trimStart().length;
			const trailTrim = rawSlice.length - rawSlice.trimEnd().length;
			const a = sOff + leadTrim;
			const b = Math.max(a, eOff - trailTrim);
			prefix = textIndex.text.slice(Math.max(0, a - CONTEXT_LEN), a);
			suffix = textIndex.text.slice(b, b + CONTEXT_LEN);
		}
		pendingSelection = { exact, prefix, suffix };

		const rect = range.getBoundingClientRect();
		if (rect.width === 0 && rect.height === 0) {
			hidePopover();

			return;
		}
		popoverEl.hidden = false;
		const popRect = popoverEl.getBoundingClientRect();
		const left = Math.max(
			12,
			Math.min(
				window.innerWidth - popRect.width - 12,
				rect.left + rect.width / 2 - popRect.width / 2,
			),
		);
		const aboveTop = rect.top - popRect.height - 8;
		const top = aboveTop >= 12 ? aboveTop : rect.bottom + 8;
		popoverEl.style.left = `${Math.round(left)}px`;
		popoverEl.style.top = `${Math.round(top)}px`;
	}

	async function submitForm(form: HTMLFormElement) {
		const textarea = form.querySelector<HTMLTextAreaElement>("textarea");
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
			} else if (mode === "annotation" && drawerState.mode === "passage") {
				reqBody.quote = drawerState.quote;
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
			}
			textarea.value = "";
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

		const copyQuoteBtn =
			target?.closest<HTMLButtonElement>("[data-copy-quote]");
		if (copyQuoteBtn && drawerState.mode === "passage") {
			try {
				await navigator.clipboard.writeText(drawerState.quote.exact);
			} catch {}
			copyQuoteBtn.textContent = "Copied";
			window.setTimeout(() => {
				copyQuoteBtn.textContent = "Copy";
			}, 1100);

			return;
		}

		const jumpBtn = target?.closest<HTMLButtonElement>("[data-jump-annot]");
		if (jumpBtn) {
			const id = jumpBtn.dataset.jumpAnnot;
			const match = anchored.find((a) => a.item.id === id);
			if (match && drawerEl) {
				drawerEl.close();
				const rect = match.range.getBoundingClientRect();
				window.scrollTo({
					top: Math.max(
						0,
						window.scrollY + rect.top - window.innerHeight * 0.34,
					),
					behavior: "smooth",
				});
				setActiveRanges([match.range]);
				if (activePulseTimer !== null) {
					window.clearTimeout(activePulseTimer);
				}
				activePulseTimer = window.setTimeout(() => {
					setActiveRanges([]);
					activePulseTimer = null;
				}, 1800);
			}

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
					renderDrawer();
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

				return;
			}
			for (const other of container.querySelectorAll<HTMLElement>(
				"[data-reply-slot]",
			)) {
				other.replaceChildren();
			}
			slot.innerHTML = `<form class="comment-form is-reply" data-comment-form="reply" data-parent-id="${escapeHtml(parentId)}">
				<textarea class="comment-textarea" name="body" rows="2" maxlength="4000" placeholder="Write a reply..." required></textarea>
				<div class="comment-form-foot">
					<span class="comment-form-error" hidden></span>
					<div class="comment-form-btns">
						<button class="comment-cancel-btn" data-reply-cancel type="button">Cancel</button>
						<button class="comment-submit-btn" type="submit">Reply</button>
					</div>
				</div>
			</form>`;
			slot.querySelector<HTMLTextAreaElement>("textarea")?.focus();

			return;
		}

		const cancelBtn = target?.closest<HTMLButtonElement>("[data-reply-cancel]");
		if (cancelBtn) {
			cancelBtn.closest("[data-reply-slot]")?.replaceChildren();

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
				}
				renderAll();
			} else {
				deleteBtn.disabled = false;
				delete deleteBtn.dataset.armed;
				deleteBtn.textContent = "Delete";
			}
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
	if (drawerEl) {
		wireFormContainer(drawerEl);

		drawerEl
			.querySelector("#annot-drawer-close")
			?.addEventListener("click", () => drawerEl.close(), { signal });

		drawerEl.addEventListener(
			"click",
			(event) => {
				if (event.target === drawerEl) {
					drawerEl.close();
				}
			},
			{ signal },
		);

		drawerEl.addEventListener(
			"close",
			() => {
				drawerState = { mode: "closed" };
				if (activePulseTimer === null) {
					setActiveRanges([]);
				}
			},
			{ signal },
		);
	}

	if (summaryEl) {
		summaryEl.addEventListener(
			"click",
			(event) => {
				if (
					(event.target as HTMLElement | null)?.closest(
						"[data-open-all-annots]",
					)
				) {
					openAllAnnotationsDrawer();
				}
			},
			{ signal },
		);
	}

	if (popoverEl) {
		popoverEl.addEventListener(
			"pointerdown",
			(event) => {
				// Preserve text selection until click fires.
				event.preventDefault();
			},
			{ signal },
		);
		popoverEl.addEventListener(
			"click",
			() => {
				if (!pendingSelection) {
					return;
				}
				const quote = pendingSelection;
				const selRange = window.getSelection()?.rangeCount
					? window.getSelection()!.getRangeAt(0).cloneRange()
					: null;
				window.getSelection()?.removeAllRanges();
				hidePopover();
				openPassageDrawer(quote, selRange ? [selRange] : []);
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
					hidePopover();
				}
			},
			{ signal },
		);
		proseEl.addEventListener(
			"pointerup",
			() => {
				requestAnimationFrame(updateSelectionPopover);
			},
			{ signal },
		);
		proseEl.addEventListener(
			"keyup",
			() => {
				requestAnimationFrame(updateSelectionPopover);
			},
			{ signal },
		);
		window.addEventListener("scroll", hidePopover, { passive: true, signal });

		proseEl.addEventListener(
			"pointermove",
			(event) => {
				if (anchored.length === 0) {
					return;
				}
				const hit = anchored.some((a) =>
					pointInRange(a.range, event.clientX, event.clientY),
				);
				proseEl.classList.toggle("is-over-annot", hit);
			},
			{ signal },
		);

		proseEl.addEventListener(
			"pointerleave",
			() => {
				proseEl.classList.remove("is-over-annot");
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
				if (target?.closest("a, img, button, pre, input, textarea")) {
					return;
				}
				const hits = anchored.filter((a) =>
					pointInRange(a.range, event.clientX, event.clientY),
				);
				if (hits.length === 0) {
					return;
				}
				const primary = hits[0];
				if (primary.item.quote) {
					openPassageDrawer(
						primary.item.quote,
						hits.map((h) => h.range),
					);
				}
			},
			{ signal },
		);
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
