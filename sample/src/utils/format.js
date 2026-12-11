import { log } from './log';
export function formatDate(d) { log(d); return String(d); }
export function escapeHtml(s) { return String(s).replace(/</g, '&lt;'); }
