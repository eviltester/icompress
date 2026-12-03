const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { suggestedSaveFilename } = require('../gui/saveFilename');

test('Save As uses the URL filename and the variant format', () => {
    const suggest = (variant, original) => suggestedSaveFilename(path.join('scan', variant), original);
    assert.equal(suggest('quality_compressed-photo.png', 'https://example.com/assets/photo.png?w=800#preview'), 'photo.png');
    assert.equal(suggest('quality_compressed-photo.jpg', 'https://example.com/Blue%20Caf%C3%A9.JPEG?auto=true'), 'Blue Café.JPEG');
    assert.equal(suggest('qualityPNG_compressed-photo.png', 'https://example.com/photo.jpg?download=1'), 'photo.png');
    assert.equal(suggest('jpgSampler_compressed-photo.jpg', 'https://example.com/raw-image'), 'raw-image.jpg');
});

test('Save As suggests a valid basename and falls back when the URL has no filename', () => {
    const suggest = original => suggestedSaveFilename(path.join('scan', 'quality_compressed-image.png'), original);
    assert.equal(suggest('https://example.com/one%2Ftwo%3Fthree.png'), 'one_two_three.png');
    assert.equal(suggest('https://example.com/CON.png'), '_CON.png');
    assert.equal(suggest('https://example.com/photo%FF.png'), 'photo%FF.png');
    assert.equal(suggest('https://example.com/asset/?id=80'), 'quality_compressed-image.png');
    assert.equal(suggest('/photos/photo.png'), 'quality_compressed-image.png');
});
