// Text that comes from a file or a link (channel names, axis names) must go through this before it is put into innerHTML.
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
