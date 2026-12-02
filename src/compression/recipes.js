const Path = require('path');

function paletteRecipe(colours, depth, alphaPosition) {
    const depthLabel = String(depth).padStart(2, '0');
    const alpha = ' -alpha Remove';
    const quality = ' -quality 85%';
    const settings = alphaPosition === 'before' ? alpha + quality
        : alphaPosition === 'after' ? quality + alpha : quality;
    return {
        name: `colourDepthQuality${colours}x${depthLabel}${alphaPosition ? 'na' : ''}`,
        template: 'magick convert ${inputFileName} -strip +dither -colors ' +
            `${colours} -depth ${depth}${settings} ` + '${outputFileName}',
        outputAppend: '',
        description: `Limits the palette to ${colours.toLocaleString('en-GB')} colours without dithering and requests ${depth}-bit depth. ` +
            (alphaPosition ? 'Composites the image over a background to remove transparency.' : 'Keeps the input format.'),
    };
}

const imageMagickRecipes = [
    {
        name: 'quality',
        template: 'magick convert ${inputFileName} -strip -quality 85% ${outputFileName}',
        outputAppend: '',
        description: 'Re-encodes in the input format at setting 85. The encoder interprets that setting based on the output format.',
    },
    paletteRecipe(32, 8),
    paletteRecipe(64, 8),
    paletteRecipe(128, 8),
    paletteRecipe(256, 8),
    paletteRecipe(256, 8, 'before'),
    paletteRecipe(1024, 12),
    paletteRecipe(2048, 12),
    paletteRecipe(2048, 12, 'after'),
    paletteRecipe(4096, 12),
    paletteRecipe(32768, 16),
    paletteRecipe(256, 16),
    {
        name: 'jpgSampler',
        template: 'magick convert ${inputFileName} -sampling-factor 4:2:0 -strip -quality 85% -interlace JPEG ${outputFileName}',
        outputAppend: 'jpg',
        description: 'Writes JPEG with 4:2:0 chroma subsampling. This stores less colour detail and can soften coloured edges.',
    },
    {
        name: 'jpgProgressive',
        template: 'magick convert ${inputFileName} -strip -quality 85% -interlace Plane ${outputFileName}',
        outputAppend: 'jpg',
        description: 'Writes progressive JPEG, which can display a coarse preview before the entire image loads.',
    },
    {
        name: 'colourDepthPNG',
        template: 'magick convert ${inputFileName} -strip +dither -colors 32 -depth 8 ${outputFileName}',
        outputAppend: 'png',
        description: 'Writes PNG after limiting the palette to 32 colours without dithering and requesting 8-bit depth.',
    },
    {
        name: 'qualityPNG',
        template: 'magick convert ${inputFileName} -strip -quality 85% ${outputFileName}',
        outputAppend: 'png',
        description: 'Writes PNG with lossless compression and filtering settings from quality 85. This recipe applies no palette reduction.',
    },
];

const animatedGifRecipe = {
    template: 'ffmpeg -i ${inputFileName} -lavfi "mpdecimate,fps=3,scale=0:-1:flags=lanczos[x];[x]split[x1][x2];[x1]palettegen[p];[x2][p]paletteuse" -vsync 0 -y ${outputFileName}',
    description: 'FFmpeg drops near-duplicate frames, resamples the animation to 3 frames per second, and generates and applies a GIF colour palette. ImageMagick then uses that intermediate GIF as its input.',
};

function applicableImageMagickRecipes(fileName) {
    const extension = Path.extname(fileName);
    return imageMagickRecipes.filter(recipe => recipe.outputAppend !== 'jpg' || extension !== '.png');
}

function imageMagickOutputPath(recipe, outputFileName) {
    const { dir, name, ext } = Path.parse(outputFileName);
    const extension = recipe.outputAppend && !outputFileName.endsWith(recipe.outputAppend)
        ? '.' + recipe.outputAppend : ext;
    return Path.join(dir, recipe.name + '_' + name + extension);
}

function gifIntermediatePath(inputFile, destination = '') {
    return Path.join(destination, 'ffmpeged-' + Path.basename(inputFile));
}

module.exports = { applicableImageMagickRecipes, imageMagickRecipes, animatedGifRecipe, imageMagickOutputPath, gifIntermediatePath };
