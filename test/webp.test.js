const assert = require('node:assert/strict');
const { test } = require('node:test');
const { applicableImageMagickRecipes, imageMagickOutputPath } = require('../src/compression/recipes');
const { webpKind } = require('../src/compression/webp');

test('WebP detection selects animation-safe recipes even for extensionless or mislabeled images', () => {
    const still = Buffer.from('RIFF\x04\0\0\0WEBP', 'latin1');
    const animated = Buffer.from('RIFF\x16\0\0\0WEBPVP8X\x0a\0\0\0\x02', 'latin1');
    assert.equal(webpKind(Buffer.from('RIFF\x04\0\0\0WAVE', 'latin1')), undefined);
    assert.equal(webpKind(still), 'still');
    assert.equal(webpKind(animated), 'animated');

    const webpVariants = ['qualityWebP', 'losslessWebP'];
    assert.deepEqual(applicableImageMagickRecipes('asset', webpKind(still)).map(recipe => recipe.name), webpVariants);
    assert.deepEqual(applicableImageMagickRecipes('asset.JPG', webpKind(animated)).map(recipe => recipe.name), webpVariants);
    assert.deepEqual(applicableImageMagickRecipes('asset.webp', webpKind(animated)).map(recipe => recipe.name), webpVariants);
});

test('WebP recipes add a real extension and preserve a matching one', () => {
    const recipes = applicableImageMagickRecipes('photo.png');
    const recipe = recipes.find(item => item.name === 'qualityWebP');
    assert.ok(recipe);
    assert.equal(imageMagickOutputPath(recipe, 'compressed-photo.png'), 'qualityWebP_compressed-photo.webp');
    assert.equal(imageMagickOutputPath(recipe, 'compressed-assetwebp'), 'qualityWebP_compressed-assetwebp.webp');
    assert.equal(imageMagickOutputPath(recipe, 'compressed-photo.WEBP'), 'qualityWebP_compressed-photo.WEBP');
});
