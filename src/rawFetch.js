// The browser's own fetch, taken before the loading screen (ui/loading.js) wraps it to count what's loading; apart so the
// scene editor can load the world without that screen.
export const rawFetch = window.fetch.bind(window);
