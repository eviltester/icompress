const fs = require('fs');

// The optional VP8X feature byte follows the RIFF header and the VP8X chunk header.
const featureOffset = 20;

function webpKind(data) {
    if (data.length < 12 || data.toString('latin1', 0, 4) !== 'RIFF' || data.toString('latin1', 8, 12) !== 'WEBP') {
        return undefined;
    }
    const animated = data.length > featureOffset && data.toString('latin1', 12, 16) === 'VP8X'
        && (data[featureOffset] & 0x02) !== 0;
    return animated ? 'animated' : 'still';
}

function readWebpKind(file) {
    const fd = fs.openSync(file, 'r');
    try {
        const header = Buffer.alloc(featureOffset + 1);
        const length = fs.readSync(fd, header, 0, header.length, 0);
        return webpKind(header.subarray(0, length));
    } finally {
        fs.closeSync(fd);
    }
}

module.exports = { webpKind, readWebpKind };
