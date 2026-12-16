// src/ui/resourcePanelDrop.js
// Drag-and-drop of TMX / TBX / CSV onto a working TM or glossary panel.

/**
 * Makes a panel a file drop target without stealing clicks from Insert actions.
 *
 * @param {HTMLElement | null} panel
 * @param {{
 *   isAcceptable: (file: File) => boolean,
 *   onFile: (file: File) => void | Promise<void>,
 *   onReject?: (file: File) => void
 * }} options
 */
export function bindPanelFileDrop(panel, { isAcceptable, onFile, onReject }) {
    if (!panel) return;

    let dragDepth = 0;

    const prevent = (event) => {
        event.preventDefault();
        event.stopPropagation();
    };

    const hasFiles = (event) => {
        const types = event.dataTransfer?.types;
        if (!types) return false;
        return [...types].includes('Files');
    };

    panel.addEventListener('dragenter', (event) => {
        if (!hasFiles(event)) return;
        prevent(event);
        dragDepth += 1;
        panel.classList.add('is-file-drop-target');
    });

    panel.addEventListener('dragover', (event) => {
        if (!hasFiles(event)) return;
        prevent(event);
        event.dataTransfer.dropEffect = 'copy';
    });

    panel.addEventListener('dragleave', (event) => {
        prevent(event);
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) {
            panel.classList.remove('is-file-drop-target');
        }
    });

    panel.addEventListener('drop', async (event) => {
        prevent(event);
        dragDepth = 0;
        panel.classList.remove('is-file-drop-target');
        const file = event.dataTransfer?.files?.[0];
        if (!file) return;
        if (!isAcceptable(file)) {
            onReject?.(file);
            return;
        }
        await onFile(file);
    });
}
