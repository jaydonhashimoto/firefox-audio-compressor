'use strict';

const DEFAULTS = {
	threshold: -50,
	knee: 40,
	ratio: 12,
	attack: 0,
	release: 0.25,
	gainEnabled: false,
	gainValue: 1,
	gainMin: 0,
	gainMax: 2
};

const fields = ['threshold', 'knee', 'ratio', 'attack', 'release', 'gain-value'];
const keyForField = { 'gain-value': 'gainValue' };

function fieldEl(name) {
	return document.getElementById(name);
}

function render(settings) {
	for (const name of fields) {
		const key = keyForField[name] || name;
		const input = fieldEl(name);
		const out = fieldEl(`${name}-out`);
		input.value = settings[key];
		out.textContent = key === 'attack' || key === 'release' || key === 'gainValue'
			? Number(settings[key]).toFixed(2)
			: settings[key];
	}
	fieldEl('gain-enabled').checked = !!settings.gainEnabled;
}

function readSettings() {
	const out = {};
	for (const name of fields) {
		const key = keyForField[name] || name;
		out[key] = Number(fieldEl(name).value);
	}
	out.gainEnabled = fieldEl('gain-enabled').checked;
	return out;
}

function save(settings) {
	browser.storage.sync.set({ acSettings: settings });
}

async function init() {
	const { acSettings } = await browser.storage.sync.get('acSettings');
	const settings = { ...DEFAULTS, ...acSettings };
	render(settings);

	for (const name of fields) {
		fieldEl(name).addEventListener('input', () => save(readSettings()));
	}
	fieldEl('gain-enabled').addEventListener('change', () => save(readSettings()));

	document.getElementById('toggle-page').addEventListener('click', async () => {
		const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
		if (!tab?.id)
			return;

		try {
			const res = await browser.tabs.sendMessage(tab.id, { type: 'ac-toggle-page' });
			document.getElementById('status').textContent = res?.active ? 'Compressor: on' : 'Compressor: off';
		} catch (err) {
			document.getElementById('status').textContent = 'No video detected on this page';
		}
	});

	try {
		const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
		if (tab?.id) {
			const res = await browser.tabs.sendMessage(tab.id, { type: 'ac-get-status' });
			if (res)
				document.getElementById('status').textContent =
					`${res.videoCount} video${res.videoCount === 1 ? '' : 's'} found${res.anyActive ? ' (compressing)' : ''}`;
		}
	} catch (err) {
		document.getElementById('status').textContent = '';
	}
}

init();
