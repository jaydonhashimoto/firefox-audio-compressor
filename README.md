# Universal Audio Compressor

A Firefox extension (Manifest V3) that adds an optional dynamic-range audio
compressor (and gain/makeup-volume control) to `<video>` elements on any
website, using the Web Audio API. It collects no data.

## Origin

The compression graph (`MediaElementAudioSourceNode` ->
`DynamicsCompressorNode` -> optional `GainNode` -> destination) is adapted
from [FrankerFaceZ](https://github.com/FrankerFaceZ/FrankerFaceZ)'s player
"Audio Compressor" feature (`src/sites/shared/player.jsx`), Copyright Dan
Salvato LLC, licensed under the Apache License 2.0 (see `LICENSE`). It has
been rewritten here to operate on any `<video>` element in the page instead
of Twitch's React player internals, so it isn't tied to Twitch.

## Install (temporary, for development)

1. Open `about:debugging#/runtime/this-firefox` in Firefox.
2. Click "Load Temporary Add-on…" and select `manifest.json` in this folder.

Temporary add-ons are removed when Firefox restarts. A permanent install
needs a build signed by Mozilla (via addons.mozilla.org).

## Usage

- A small **AC** badge appears floating over the top-left corner of every
  `<video>` element found on a page. Click it to toggle the compressor for
  that specific video.
- The toolbar popup has a page-wide toggle (also bound to
  `Ctrl+Shift+Y` / `Cmd+Shift+Y`) and sliders for Threshold, Knee, Ratio,
  Attack, Release, and optional makeup Gain. Changes apply live to every
  tab currently using the compressor.
- Settings are stored with `storage.sync`, so they follow you across
  devices if Firefox Sync is on.

## Known limitation: cross-origin video

Browsers only let a `MediaElementAudioSourceNode` read audio from a
`<video>` if the resource is same-origin, or cross-origin **with** CORS
headers and the element's `crossOrigin` attribute set before playback
starts. If a site loads video from a different, non-CORS origin, routing
it through this extension's Web Audio graph will produce silence — that's
a browser security restriction, not a bug in this extension, and there's
no way to work around it after the page has already started loading the
video.

Sites that stream via MSE/blob URLs into the `<video>` element (which is
how Twitch, YouTube, and most modern players work) are unaffected by this.
