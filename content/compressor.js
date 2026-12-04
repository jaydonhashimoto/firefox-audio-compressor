'use strict';

/*
 * Core Web Audio engine for the Universal Audio Compressor extension.
 *
 * The dynamics-compression graph here (MediaElementAudioSourceNode ->
 * DynamicsCompressorNode -> optional GainNode -> destination) is adapted
 * from FrankerFaceZ's player audio compressor
 * (src/sites/shared/player.jsx, compressPlayer/createCompressor/
 * updateCompressor), https://github.com/FrankerFaceZ/FrankerFaceZ,
 * Copyright Dan Salvato LLC, licensed under the Apache License 2.0.
 * It has been generalized here to work against any HTML <video> element
 * instead of Twitch's React player internals.
 */

const DEFAULT_SETTINGS = Object.freeze({
	threshold: -50,   // dB, -100..0
	knee: 40,         // dB, 0..40
	ratio: 12,        // 0..20
	attack: 0,        // seconds, 0..1
	release: 0.25,    // seconds, 0..1
	gainEnabled: false,
	gainValue: 1,     // 0..10 (1 == unity)
	gainMin: 0,
	gainMax: 2
});

// Cross-origin <video> elements that were never given a crossOrigin
// attribute before their source started loading will produce silence once
// routed through a Web Audio graph (the browser "taints" the media element
// for security reasons). This can't be fixed after the fact by the
// extension - it's a Web Audio API / CORS restriction, not a bug here.
class VideoCompressor {
	constructor(video, settings) {
		this.video = video;
		this.settings = { ...DEFAULT_SETTINGS, ...settings };

		this.ctx = null;
		this.source = null;
		this.compressor = null;
		this.gain = null;
		this.compressed = false;
		this.built = false;
	}

	get isBuilt() {
		return this.built;
	}

	ensureContext() {
		if (this.ctx)
			return this.ctx;

		const Ctor = window.AudioContext || window.webkitAudioContext;
		this.ctx = new Ctor();
		return this.ctx;
	}

	build() {
		if (this.built)
			return;

		const ctx = this.ensureContext();

		try {
			this.source = new MediaElementAudioSourceNode(ctx, { mediaElement: this.video });
		} catch (err) {
			this.source = ctx.createMediaElementSource(this.video);
		}

		// Default: pass audio straight through, unchanged.
		this.source.connect(ctx.destination);

		try {
			this.compressor = new DynamicsCompressorNode(ctx);
		} catch (err) {
			this.compressor = ctx.createDynamicsCompressor();
		}
		this.applyCompressorSettings();

		if (this.settings.gainEnabled)
			this._createGain();

		this.built = true;
	}

	_createGain() {
		const ctx = this.ctx;
		try {
			this.gain = new GainNode(ctx, { gain: this.settings.gainValue });
		} catch (err) {
			this.gain = ctx.createGain();
			this.gain.gain.value = this.settings.gainValue;
		}

		this.compressor.connect(this.gain);

		if (this.compressed) {
			this.compressor.disconnect(this.ctx.destination);
			this.gain.connect(this.ctx.destination);
		}
	}

	_removeGain() {
		if (!this.gain)
			return;

		this.compressor.disconnect(this.gain);
		if (this.compressed) {
			this.gain.disconnect(this.ctx.destination);
			this.compressor.connect(this.ctx.destination);
		}

		this.gain = null;
	}

	applyCompressorSettings() {
		if (!this.compressor)
			return;

		const s = this.settings;
		this.compressor.threshold.value = s.threshold;
		this.compressor.knee.value = s.knee;
		this.compressor.ratio.value = s.ratio;
		this.compressor.attack.value = s.attack;
		this.compressor.release.value = s.release;
	}

	updateSettings(patch) {
		const prevGainEnabled = this.settings.gainEnabled;
		this.settings = { ...this.settings, ...patch };

		if (!this.built)
			return;

		this.applyCompressorSettings();

		if (this.settings.gainEnabled && this.gain)
			this.gain.gain.value = this.settings.gainValue;

		if (this.settings.gainEnabled && !prevGainEnabled)
			this._createGain();
		else if (!this.settings.gainEnabled && prevGainEnabled)
			this._removeGain();
	}

	async toggle(force) {
		if (!this.built) {
			if (force === false)
				return this.compressed;
			this.build();
		}

		const ctx = this.ctx;
		if (ctx.state === 'suspended') {
			try { await ctx.resume(); } catch (err) { /* blocked by autoplay policy until a user gesture */ }
		}

		const wanted = force != null ? force : !this.compressed;
		if (wanted === this.compressed)
			return this.compressed;

		if (wanted) {
			this.source.disconnect(ctx.destination);
			this.source.connect(this.compressor);
			if (this.gain)
				this.gain.connect(ctx.destination);
			else
				this.compressor.connect(ctx.destination);
		} else {
			this.source.disconnect(this.compressor);
			if (this.gain)
				this.gain.disconnect(ctx.destination);
			else
				this.compressor.disconnect(ctx.destination);
			this.source.connect(ctx.destination);
		}

		this.compressed = wanted;
		return this.compressed;
	}

	destroy() {
		try {
			if (this.source) this.source.disconnect();
			if (this.compressor) this.compressor.disconnect();
			if (this.gain) this.gain.disconnect();
			if (this.ctx) this.ctx.close();
		} catch (err) { /* already torn down */ }

		this.ctx = null;
		this.source = null;
		this.compressor = null;
		this.gain = null;
		this.built = false;
		this.compressed = false;
	}
}

// Exposed as a global inside the isolated content-script world so the
// other content-script files (loaded after this one) can use it.
window.__audioCompressorEngine = { VideoCompressor, DEFAULT_SETTINGS };
