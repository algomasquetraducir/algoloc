// Sample SVG screenshots for Screenshot Room (lazy-loaded so Node/jsdom tests skip ?raw assets).

import source01 from '../../samples/screenshots/source-01.svg?raw';
import source02 from '../../samples/screenshots/source-02.svg?raw';
import source03 from '../../samples/screenshots/source-03.svg?raw';
import target01 from '../../samples/screenshots/target-01.svg?raw';
import target02 from '../../samples/screenshots/target-02.svg?raw';
import target03 from '../../samples/screenshots/target-03.svg?raw';

export const SAMPLE_PAIRS = [
    { sourceName: 'source-01.svg', targetName: 'target-01.svg', sourceText: source01, targetText: target01 },
    { sourceName: 'source-02.svg', targetName: 'target-02.svg', sourceText: source02, targetText: target02 },
    { sourceName: 'source-03.svg', targetName: 'target-03.svg', sourceText: source03, targetText: target03 }
];
