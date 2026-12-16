// Local heuristics for cloud pre-translate risk education.

import { pathToFileURL } from 'url';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

const {
    isHighRiskCloudPretranslate,
    AI_CLOUD_HIGH_RISK_EMPTY
} = await import(pathToFileURL(path.join(root, 'src/core/ai/aiCloudRisk.js')).href);

function assert(cond, msg) {
    if (!cond) throw new Error(msg);
}

assert(AI_CLOUD_HIGH_RISK_EMPTY === 5, 'threshold 5');
assert(
    isHighRiskCloudPretranslate({ providerClass: 'cloud', emptyCount: 6 }) === true,
    'cloud >5 is high risk'
);
assert(
    isHighRiskCloudPretranslate({ providerClass: 'cloud', emptyCount: 5 }) === false,
    'cloud =5 not high risk without slow history'
);
assert(
    isHighRiskCloudPretranslate({ providerClass: 'local', emptyCount: 100 }) === false,
    'local never high risk'
);

console.log('aiCloudRisk: 4 passed, 0 failed');
