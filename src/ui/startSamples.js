// Short files for the Supported files notes. Each one is a real job, not a parser test.

import {
    buildAlgolocTourBytes,
    buildTutorialDocxBytes,
    buildTutorialIdml,
    buildTutorialPo,
    buildTutorialTbx,
    buildTutorialTmx,
    buildTutorialXliff,
    buildTutorialXlsxBytes
} from '../core/startSampleContent.js';
import { loadFile } from '../core/fileManager.js';
import { openDroppedResource } from './openResourceFile.js';
import { openScreenshotRoom } from './screenshotRoom.js';

async function openDocx() {
    const bytes = await buildTutorialDocxBytes();
    const file = new File([bytes], 'localization-guide.docx', {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    });
    await loadFile(file);
}

async function openXlsx() {
    const bytes = await buildTutorialXlsxBytes();
    const file = new File([bytes], 'sunstone-quest.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    await loadFile(file);
}

async function openXliff() {
    const xml = buildTutorialXliff();
    await loadFile(new File([xml], 'help-article.xliff', { type: 'application/xliff+xml' }));
}

async function openPo() {
    const po = buildTutorialPo();
    await loadFile(new File([po], 'lantern-harbor-ui.po', { type: 'text/x-gettext-translation' }));
}

async function openIdml() {
    const xml = buildTutorialIdml();
    await loadFile(new File([xml], 'event-flyer.idml', { type: 'application/xml' }));
}

async function openTmx() {
    const xml = buildTutorialTmx();
    await openDroppedResource(new File([xml], 'algoloc-tour.tmx', { type: 'application/xml' }));
}

async function openTbx() {
    const xml = buildTutorialTbx();
    await openDroppedResource(new File([xml], 'algoloc-terms.tbx', { type: 'application/xml' }));
}

async function openAlgoloc() {
    const bytes = await buildAlgolocTourBytes();
    await loadFile(new File([bytes], 'algoloc-tour.algoloc', { type: 'application/zip' }));
}

/** @type {Record<string, () => Promise<void>>} */
export const START_SAMPLES = {
    documents: openDocx,
    spreadsheet: openXlsx,
    cat: openXliff,
    apps: openPo,
    dtp: openIdml,
    memories: openTmx,
    glossaries: openTbx,
    screenshots: () => openScreenshotRoom(),
    project: openAlgoloc
};
