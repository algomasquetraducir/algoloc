import { getState } from '../core/state.js';
import { t } from '../core/i18n.js';

/** Real project file name, or empty when the workspace is idle. */
function openFileLabel() {
    const name = getState('currentFileName') || '';
    if (!getState('currentProjectId')) return '';
    if (!name || name === 'translations') return '';
    return name;
}

/**
 * Tab title follows the open room or the loaded file.
 * A language refresh must not put a loaded project back to plain AlgoLoc.
 */
export function syncDocumentTitle() {
    const room = new URLSearchParams(window.location.search).get('room');
    const manager = room === 'glossary' || room === 'memory';
    document.body.classList.toggle('is-room', manager);
    const file = openFileLabel();
    if (manager) {
        const short = t(room === 'glossary' ? 'rw_glossary_tab' : 'rw_memory_tab');
        document.title = file ? `${short} · ${file} · AlgoLoc` : `${short} · AlgoLoc`;
        return;
    }
    document.title = file ? `${file} · AlgoLoc` : t('workspace_page_title');
}
