const fs = require('fs').promises;
const path = require('path');

const singleLine = text => text.replace(/[\r\n]/g, character => character === '\r' ? '\\r' : '\\n');

function createSaveAudit(file) {
    let pending = Promise.resolve();

    function enqueue(operation) {
        const result = pending.then(operation);
        pending = result.catch(() => {});
        return result;
    }

    return {
        append(source, destination, timestamp = new Date()) {
            const line = timestamp.toISOString() + ' - ' + singleLine(source)
                + ' - saved compressed version to ' + singleLine(destination) + '\n';
            return enqueue(async () => {
                await fs.mkdir(path.dirname(file), { recursive: true });
                await fs.appendFile(file, line, 'utf8');
            });
        },
        read() {
            return enqueue(async () => {
                try {
                    return await fs.readFile(file, 'utf8');
                } catch (error) {
                    if (error.code === 'ENOENT') return '';
                    throw error;
                }
            });
        },
        clear() {
            return enqueue(() => fs.rm(file, { force: true }));
        },
    };
}

module.exports = { createSaveAudit };
