const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { Worker } = require('node:worker_threads');
const { Image } = require('../src/domain/imageDetails');
const { applicableImageMagickRecipes } = require('../src/compression/recipes');
const { ScanSession, sessionPath, saveDoneImage } = require('../src/persistence/scanSession');

test('reopening a completed sitemap restores its results without requesting the site', { timeout: 10000 }, async t => {
    const tempRoot = fs.realpathSync(os.tmpdir());
    const folder = fs.mkdtempSync(path.join(tempRoot, 'image-squishy-test-'));
    t.after(() => {
        const target = fs.realpathSync(folder);
        assert.equal(path.dirname(target), tempRoot);
        assert.match(path.basename(target), /^image-squishy-test-/);
        fs.rmSync(target, { recursive: true, force: true });
    });
    const requests = [];
    const server = http.createServer((request, response) => {
        requests.push(request.url);
        response.writeHead(500).end();
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = 'http://127.0.0.1:' + server.address().port;
    const sitemapUrl = base + '/sitemap.xml';
    const pageUrl = base + '/page';
    const imageUrl = base + '/photo.png';

    const manifest = sessionPath(folder, sitemapUrl);
    const session = ScanSession.create(manifest, sitemapUrl, [pageUrl], {
        processImagesWhileScanning: true,
        minimumImageBytes: 0,
    }, 'sitemap');
    session.recordPage(pageUrl, [imageUrl]);
    const image = new Image();
    image.setFoundOnPageUrl(pageUrl);
    image.setSrc(imageUrl);
    const original = session.planOriginal(image);
    fs.mkdirSync(path.dirname(original), { recursive: true });
    fs.writeFileSync(original, 'original');
    const compressed = path.join(path.dirname(original), 'variant.png');
    fs.writeFileSync(compressed, 'copy');
    const recipes = applicableImageMagickRecipes(original);
    for (const [index, recipe] of recipes.entries()) {
        session.recordVariant({
            sourceUrl: imageUrl, sourcePageUrl: pageUrl, recipe: recipe.name, originalSize: 8,
            status: index === 0 ? 'COMPRESSED' : 'DELETED',
            outputFile: index === 0 ? compressed : undefined, outputSize: index === 0 ? 4 : 8,
        });
    }
    saveDoneImage(manifest, imageUrl, true);
    const checkpoint = fs.readFileSync(manifest, 'utf8');
    fs.appendFileSync(manifest, '{"type":"var');

    const worker = new Worker(require.resolve('../src/workers/scan-worker'), {
        workerData: {
            kind: 'sitemap', guiJob: 'sitemap', outputFolder: folder, input: sitemapUrl,
            toolConfig: { file: path.join(folder, 'imagesquishy.properties'), values: {} },
        },
    });
    t.after(() => worker.terminate());
    const messages = [];
    worker.on('message', message => messages.push(message));
    const exitCode = await new Promise((resolve, reject) => {
        worker.once('exit', resolve);
        worker.once('error', reject);
    });

    assert.equal(exitCode, 0);
    assert.deepEqual(requests, []);
    assert.ok(messages.some(message => message.done?.startsWith('Scan finished.')));
    assert.deepEqual(messages.find(message => message.scanSession).scanSession.doneImages, [imageUrl]);
    const variants = messages.flatMap(message => message.compressionResult || []);
    assert.equal(variants.length, recipes.length);
    assert.equal(variants[0].source, original);
    assert.equal(variants[0].outputFile, compressed);
    assert.ok(variants.slice(1).every(variant => variant.status === 'DELETED'));
    assert.equal(fs.readFileSync(manifest, 'utf8'), checkpoint);
});
