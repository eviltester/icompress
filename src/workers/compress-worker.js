const { parentPort, workerData } = require('worker_threads');
const path = require('path');
const { stat } = require('fs').promises;
const ImageDetails = require('../domain/imageDetails');
const Compress = require('../compression/imageCompression');

async function run() {
    const { inputFile, outputFolder } = workerData;
    const file = path.resolve(inputFile);
    const info = await stat(file);
    if (!info.isFile()) throw new Error('Choose a file to compress.');

    const image = new ImageDetails.Image();
    image.setSrc(file);
    image.setFullFilePath(file);
    image.setOriginalFileName(path.basename(file));
    image.setContentLength(info.size);
    image.setState(ImageDetails.States.READY_TO_COMPRESS);

    await Compress.compressTo(image, outputFolder, true, true,
        (compressionResult) => parentPort.postMessage({ compressionResult }));
    parentPort.postMessage({ done: `Compressed ${path.basename(file)}.` });
}

run().catch((error) => {
    parentPort.postMessage({ error: error.message || error.errorReport?.message || 'Could not compress the image. See the log for details.' });
});
