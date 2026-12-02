const HTTP = require('./httpWrapper');
const { States } = require('../domain/imageDetails');
const path = require('path');

async function getImageHeaders(image) {
    image.setState(States.FETCHING_HEADERS);
    const headers = await HTTP.getHeaders(image.getSrc());
    image.setContentLength(headers.get('content-length'));
    image.setContentType(headers.get('content-type'));
    image.setState(States.FETCHED_HEADERS);
    return image;
}

async function downloadImageFile(image, forceDownload) {
    image.setState(States.DOWNLOADING);
    const destination = path.join(image.getFileDirPath(), image.getOriginalFileName());
    image.setFullFilePath(destination);
    await HTTP.downloadFile(image.getSrc(), destination, forceDownload);
    image.setState(States.DOWNLOADED);
    return image;
}

module.exports = { getImageHeaders, downloadImageFile };
