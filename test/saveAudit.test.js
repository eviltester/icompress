const assert = require('node:assert/strict');
const fs = require('node:fs').promises;
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createSaveAudit } = require('../src/persistence/saveAudit');

test('image audit entries persist across reopening until cleared', async t => {
    const tempRoot = await fs.realpath(os.tmpdir());
    const folder = await fs.mkdtemp(path.join(tempRoot, 'image-squishy-audit-'));
    t.after(async () => {
        const target = await fs.realpath(folder);
        assert.equal(path.dirname(target), tempRoot);
        assert.match(path.basename(target), /^image-squishy-audit-/);
        await fs.rm(target, { recursive: true, force: true });
    });
    const file = path.join(folder, 'app data', 'image-save-audit.txt');
    const audit = createSaveAudit(file);
    assert.equal(await audit.read(), '');

    const photo = 'https://example.com/photo.jpg?width=800&fit=cover';
    const destination = 'D:\\website\\new images\\photo.jpg';
    const local = '/tmp/image\nsource.jpg';
    const secondDestination = '/tmp/saved image.jpg';
    const firstTime = new Date('2026-12-03T10:01:30.000Z');
    const secondTime = new Date('2026-12-03T10:01:42.000Z');
    await Promise.all([
        audit.append(photo, destination, firstTime),
        audit.append(local, secondDestination, secondTime),
    ]);

    const reopened = createSaveAudit(file);
    assert.equal(await reopened.read(),
        '2026-12-03T10:01:30.000Z - https://example.com/photo.jpg?width=800&fit=cover - ' +
        'saved compressed version to D:\\website\\new images\\photo.jpg\n' +
        '2026-12-03T10:01:42.000Z - /tmp/image\\nsource.jpg - saved compressed version to /tmp/saved image.jpg\n');

    await audit.clear();
    assert.equal(await reopened.read(), '');

    await Promise.all([
        reopened.append(photo, destination, firstTime),
        reopened.clear(),
        reopened.append(local, secondDestination, secondTime),
    ]);
    assert.equal(await audit.read(),
        '2026-12-03T10:01:42.000Z - /tmp/image\\nsource.jpg - saved compressed version to /tmp/saved image.jpg\n');
});
