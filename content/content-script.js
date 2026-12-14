'use strict';

(function () {
	const { VideoCompressor, DEFAULT_SETTINGS } = window.__audioCompressorEngine;

	// video element -> { engine, wrapper, reposition, dispose }
	// A regular Map (not WeakMap) so we can iterate all tracked videos -
	// entries are removed explicitly by sweep() below, so this doesn't leak.
	const tracked = new Map();
	let currentSettings = { ...DEFAULT_SETTINGS };
	let lastActive = null; // most recently toggled/hovered VideoCompressor

	// Firefox injects content scripts into already-open tabs whenever the
	// extension is installed or reloaded, and the previous instance's
	// badges (and possibly its observers) survive in the page - which shows
	// up as stacked AC buttons. Each instance claims the document; a stale
	// instance notices it's been superseded and tears its UI down, and the
	// new one removes any orphaned badges left behind.
	const INSTANCE = Math.random().toString(36).slice(2);
	document.documentElement.dataset.acInstance = INSTANCE;
	for (const el of document.querySelectorAll('.ac-overlay'))
		el.remove();
	const isCurrent = () => document.documentElement.dataset.acInstance === INSTANCE;

	// Tiny or hidden <video> elements (preview players, ad slots, decoys)
	// shouldn't get a badge.
	const MIN_WIDTH = 80;
	const MIN_HEIGHT = 45;

	chrome.storage.sync.get('acSettings', data => {
		if (!data || !data.acSettings)
			return;
		currentSettings = { ...DEFAULT_SETTINGS, ...data.acSettings };
		// Storage reads are async, so videos found before this callback
		// were created with the defaults - give them the saved settings.
		for (const entry of tracked.values())
			entry.engine.updateSettings(currentSettings);
	});

	chrome.storage.onChanged.addListener((changes, area) => {
		if (area !== 'sync' || !changes.acSettings)
			return;

		currentSettings = { ...DEFAULT_SETTINGS, ...changes.acSettings.newValue };
		for (const entry of tracked.values())
			entry.engine.updateSettings(currentSettings);
	});

	function makeButton(video) {
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'ac-toggle-btn';
		btn.title = 'Toggle audio compressor';
		btn.textContent = 'AC';

		const wrapper = document.createElement('div');
		wrapper.className = 'ac-overlay';
		wrapper.appendChild(btn);

		btn.addEventListener('click', async e => {
			e.preventDefault();
			e.stopPropagation();
			const entry = tracked.get(video);
			if (!entry)
				return;

			const active = await entry.engine.toggle();
			lastActive = entry.engine;
			wrapper.classList.toggle('ac-active', active);
		});

		return { wrapper, btn };
	}

	function positionOverlay(video, wrapper) {
		// Videos come in every possible layout (fixed, absolute, inline,
		// fullscreen, shadow DOM hosts, etc.), so rather than trying to
		// reparent into player-specific control bars like FrankerFaceZ
		// does for Twitch, we float a small badge over the video's own
		// bounding box and keep it there.
		const parent = overlayParentFor(video);
		if (parent && wrapper.parentNode !== parent)
			parent.appendChild(wrapper);

		const rect = video.getBoundingClientRect();
		const shown = parent != null
			&& rect.width >= MIN_WIDTH && rect.height >= MIN_HEIGHT
			&& isRendered(video);

		wrapper.style.position = 'fixed';
		wrapper.style.top = `${rect.top + 8}px`;
		wrapper.style.left = `${rect.left + 8}px`;
		wrapper.style.display = shown ? '' : 'none';
	}

	// A non-zero box isn't enough: sites hide inactive players with
	// opacity:0 / visibility:hidden (YouTube's hover-preview player does),
	// which would otherwise leave a stray badge over whatever is beneath.
	function isRendered(video) {
		if (typeof video.checkVisibility === 'function')
			return video.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
		return true;
	}

	function composedContains(ancestor, node) {
		for (let n = node; n; n = n.parentNode || n.host) {
			if (n === ancestor)
				return true;
		}
		return false;
	}

	// In fullscreen only the fullscreen element's subtree is rendered, so a
	// badge on document.body would vanish. Move it inside the fullscreen
	// element while that contains the video. If the <video> itself is the
	// fullscreen element there's nowhere to put a child, so hide the badge.
	function overlayParentFor(video) {
		const fs = document.fullscreenElement;
		if (!fs)
			return document.body;
		if (fs === video)
			return null;
		return composedContains(fs, video) ? fs : document.body;
	}

	function track(video) {
		if (tracked.has(video) || video.dataset.acIgnore != null)
			return;

		const engine = new VideoCompressor(video, currentSettings);
		const { wrapper } = makeButton(video);
		document.body.appendChild(wrapper);

		const reposition = () => positionOverlay(video, wrapper);

		const ro = new ResizeObserver(reposition);
		ro.observe(video);
		window.addEventListener('scroll', reposition, true);
		window.addEventListener('resize', reposition);
		video.addEventListener('play', reposition);

		// keepAudio: when a newer instance takes over, leave the audio graph
		// alone - closing its AudioContext would permanently silence a video
		// that's currently routed through it.
		const dispose = ({ keepAudio = false } = {}) => {
			ro.disconnect();
			window.removeEventListener('scroll', reposition, true);
			window.removeEventListener('resize', reposition);
			video.removeEventListener('play', reposition);
			wrapper.remove();
			if (!keepAudio)
				engine.destroy();
			tracked.delete(video);
		};

		tracked.set(video, { engine, wrapper, reposition, dispose });
		reposition();
	}

	// A video can be removed from the page either directly, or by removing
	// some ancestor - possibly the host element of the shadow root the video
	// itself lives in, which is a mutation on a *different* tree than the
	// video's own root. `isConnected` is the one check that correctly
	// answers "is this still part of the live document" across shadow
	// boundaries, so cleanup is a sweep over tracked videos rather than a
	// per-video observer watching a single (possibly wrong) root.
	function sweep() {
		for (const [video, entry] of tracked) {
			if (!video.isConnected)
				entry.dispose();
		}
	}

	// Roots (document + any shadow roots discovered so far) that already
	// have a scan + mutation observer attached, so we don't double up.
	const observedRoots = new WeakSet();

	function handleAddedNode(node) {
		if (!(node instanceof Element))
			return;
		if (node.tagName === 'VIDEO')
			track(node);
		else
			scan(node);
		// Custom-element players commonly attach their shadow root
		// synchronously in the constructor, before the element is inserted,
		// so it's already present by the time we see this node added.
		if (node.shadowRoot)
			observeRoot(node.shadowRoot);
	}

	function observeRoot(root) {
		if (observedRoots.has(root))
			return;
		observedRoots.add(root);

		scan(root);

		const observer = new MutationObserver(mutations => {
			if (!isCurrent())
				return shutdown();
			for (const m of mutations)
				for (const node of m.addedNodes)
					handleAddedNode(node);
			sweep();
		});
		observer.observe(root, { childList: true, subtree: true });
		observers.push(observer);
	}

	const observers = [];
	let pollTimer = null;

	function shutdown() {
		for (const o of observers)
			o.disconnect();
		observers.length = 0;
		clearInterval(pollTimer);
		window.removeEventListener('popstate', onNavigate);
		document.removeEventListener('fullscreenchange', repositionAll);
		document.removeEventListener('visibilitychange', repositionAll);
		for (const entry of Array.from(tracked.values()))
			entry.dispose({ keepAudio: true });
	}

	function repositionAll() {
		for (const entry of tracked.values())
			entry.reposition();
	}

	function scan(root = document) {
		// One pass over the subtree rather than two separate
		// querySelectorAll('video') + querySelectorAll('*') walks - this
		// runs on every DOM mutation anywhere on the page (subtree:true),
		// so halving the traversal cost here matters on mutation-heavy
		// pages (live chat, infinite scroll), especially combined with
		// all_frames running a copy of this in every iframe.
		for (const el of root.querySelectorAll('*')) {
			if (el.tagName === 'VIDEO')
				track(el);
			// Shadow DOM is closed to querySelectorAll, so this is also
			// how we find elements with an (open) shadow root attached.
			else if (el.shadowRoot)
				observeRoot(el.shadowRoot);
		}
	}

	observeRoot(document);

	// Content scripts aren't re-injected on same-document SPA navigations
	// (history.pushState-style routing, e.g. YouTube/Twitter/Reddit), so
	// videos already tracked before a navigation are left as-is - which is
	// usually correct if the site reuses the same <video> element across
	// "pages". What we do need to redo on navigation is (a) scan for any
	// newly-added videos and (b) refresh badge positions, since layout can
	// change without a resize/scroll event firing.
	let lastUrl = location.href;
	function onNavigate() {
		sweep();
		scan();
		repositionAll();
	}
	// The same tick also re-syncs badge positions: videos can move without
	// resizing (content loading above the player, layout shifts), which
	// fires none of scroll/resize/ResizeObserver. A few
	// getBoundingClientRect calls twice a second is negligible, and it's
	// skipped entirely for background tabs.
	pollTimer = setInterval(() => {
		if (!isCurrent())
			return shutdown();
		if (location.href !== lastUrl) {
			lastUrl = location.href;
			onNavigate();
		} else if (!document.hidden) {
			sweep();
			repositionAll();
		}
	}, 500);
	window.addEventListener('popstate', onNavigate);
	document.addEventListener('fullscreenchange', repositionAll);
	document.addEventListener('visibilitychange', repositionAll);

	async function toggleAllOnPage() {
		let result = null;
		for (const entry of tracked.values()) {
			result = await entry.engine.toggle(result === null ? undefined : result);
			lastActive = entry.engine;
			entry.wrapper.classList.toggle('ac-active', result);
		}
		return result;
	}

	chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
		if (!msg || typeof msg !== 'object')
			return;

		if (msg.type === 'ac-toggle-page') {
			toggleAllOnPage().then(active => sendResponse({ active }));
			return true;
		}

		if (msg.type === 'ac-get-status') {
			sendResponse({
				videoCount: tracked.size,
				anyActive: Array.from(tracked.values()).some(entry => entry.engine?.compressed)
			});
			return true;
		}
	});
})();
