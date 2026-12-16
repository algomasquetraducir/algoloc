// scripts/generate-epub-sample.mjs
// Generates a minimal but real sample.epub for Locversia.
import { writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Use the locally installed jszip (devDep).
import JSZip from 'jszip';

const zip = new JSZip();

zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

zip.file('META-INF/container.xml', `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`);

zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="bookid" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:uuid:locversia-sample-001</dc:identifier>
    <dc:title>Locversia EPUB Sample</dc:title>
    <dc:language>en</dc:language>
    <dc:creator>The Locversia Team</dc:creator>
    <meta property="dcterms:modified">2026-06-15T00:00:00Z</meta>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="style" href="style.css" media-type="text/css"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`);

zip.file('OEBPS/nav.xhtml', `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>Contents</title></head>
<body>
  <nav epub:type="toc">
    <h1>Contents</h1>
    <ol>
      <li><a href="ch1.xhtml">Introduction</a></li>
      <li><a href="ch2.xhtml">Getting Started</a></li>
    </ol>
  </nav>
</body>
</html>`);

zip.file('OEBPS/style.css', `body { font-family: serif; max-width: 40em; margin: 2em auto; }
h1 { color: #2a2a2a; }
h2 { color: #444; }`);

zip.file('OEBPS/ch1.xhtml', `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head>
  <title>Introduction</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <h1>Welcome to Locversia</h1>
  <p>This is the introduction chapter of the Locversia sample e-book. It demonstrates how EPUB files are translated with Locversia.</p>
  <p>The translation-only workflow preserves the original e-book's structure, images, and styles.</p>
  <h2>Features</h2>
  <ul>
    <li>Translatable text in body paragraphs and headings</li>
    <li>Translatable attributes like alt, title, and aria-label</li>
    <li>All other EPUB content is passed through unchanged</li>
  </ul>
</body>
</html>`);

zip.file('OEBPS/ch2.xhtml', `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head>
  <title>Getting Started</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <h1>Getting Started</h1>
  <p>Follow these steps to translate an EPUB file with Locversia:</p>
  <ol>
    <li>Drag the EPUB file into the drop zone.</li>
    <li>Translate each entry in the editor.</li>
    <li>Save the file - the EPUB is rebuilt with your translations.</li>
  </ol>
  <p>Note: the EPUB round-trip is a best-effort pass. Always validate the output in an e-book reader.</p>
</body>
</html>`);

const buf = await zip.generateAsync({ type: 'nodebuffer' });
const out = join(__dirname, '..', 'samples', 'sample.epub');
writeFileSync(out, buf);
console.log(`Wrote ${out} (${buf.length} bytes)`);
