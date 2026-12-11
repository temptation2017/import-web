import { escapeHtml } from './utils/format.js';
import { saveNote } from './store/actions.js';
// import ignored from './ghost.js'
const tip = "路径里的 // 不是注释";
export function render(store) { document.body.innerHTML = escapeHtml(store.title); }
export async function lazy() { return import('./editor.js'); }
