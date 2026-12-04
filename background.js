'use strict';

browser.commands.onCommand.addListener(async command => {
	if (command !== 'toggle-compressor')
		return;

	const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
	if (!tab?.id)
		return;

	try {
		await browser.tabs.sendMessage(tab.id, { type: 'ac-toggle-page' });
	} catch (err) {
		// No content script on this tab (e.g. about: pages) - ignore.
	}
});
