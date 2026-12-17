// Sample SVG screenshots for Screenshot Room (lazy-loaded so Node/jsdom tests skip ?raw assets).

import source01 from '../../samples/screenshots/source-01.svg?raw';
import source02 from '../../samples/screenshots/source-02.svg?raw';
import target01 from '../../samples/screenshots/target-01.svg?raw';
import target02 from '../../samples/screenshots/target-02.svg?raw';

export const SAMPLE_PAIRS = [
    { sourceName: 'source-01.svg', targetName: 'target-01.svg', sourceText: source01, targetText: target01 },
    { sourceName: 'source-02.svg', targetName: 'target-02.svg', sourceText: source02, targetText: target02 }
];
