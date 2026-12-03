const HTTP = require("../http/httpWrapper");
const IpcLogging = require('../app/IpcLoggerClient');

function PageStatesEnum(){
    this.INITIALISED = "INITIALISED";
    this.FOUND = "FOUND";
    this.SCANNING = "SCANNING";
    this.SCANNED = "SCANNED";
    this.IN_ERROR = "IN_ERROR";
}

const States = new PageStatesEnum();

function* srcsetUrls(srcset) {
    let remaining = srcset;
    while (remaining) {
        remaining = remaining.replace(/^[,\t\n\f\r ]+/, '');
        const url = remaining.match(/^[^\t\n\f\r ]+/)?.[0];
        if (!url) return;
        // A URL can contain commas. Only skip descriptors after its whitespace.
        if (url.endsWith(',')) {
            yield url.replace(/,+$/, '');
            remaining = remaining.slice(url.length);
        } else {
            yield url;
            const next = remaining.indexOf(',', url.length);
            if (next === -1) return;
            remaining = remaining.slice(next + 1);
        }
    }
}

class Page{

    #url;
    #state;
    #states;
    #dom;
    #errorReport;
    #imageUrls;
    #ipcLogger;

    constructor(pageUrl) {
        this.#url = pageUrl;
        this.#state = States.INITIALISED;
        this.#states = [States.INITIALISED];
        this.#errorReport = "";
        this.#imageUrls= [];

        this.#ipcLogger = new IpcLogging.IpcLoggerClient("page.js")
        this.#ipcLogger.connect();

        this.toJSON = function() {
            return {
                url : this.#url,
                state : this.#state,
                states : this.#states,
                imageUrls : this.#imageUrls,
                errorReport: this.#errorReport,
            };
        };
    }

    getUrl() {
        return this.#url;
    }

    getErrorReport() {
        return this.#errorReport;
    }

    getState() {
        return this.#state;
    }

    setState(newState){
        // console.log(this.#url);
        // console.log(newState);

        this.#state = newState;
        this.#states.push(newState);
    }

    logMessage(message){
        //console.log(message);
        this.#ipcLogger.logMessage(message);
    }

    async getDom() {
        this.logMessage("Getting page " + this.#url);
        try {
            this.#dom = await HTTP.getDomFromUrl(this.#url);
            this.setState(States.FOUND);
            return this;
        } catch (error) {
            this.#errorReport = error;
            this.setState(States.IN_ERROR);
            throw error;
        }
    }

    getAllImageUrlsFromDom(){
        const imageUrls = new Set();
        try {
            const document = this.#dom.window.document;
            const addImage = (src, webpOnly = false) => {
                if (!src) return;
                try {
                    const url = new URL(src, document.baseURI);
                    if (url.protocol === 'http:' || url.protocol === 'https:') {
                        if (webpOnly && !url.pathname.toLowerCase().endsWith('.webp')) return;
                        url.hash = '';
                        imageUrls.add(url.href);
                    }
                } catch {
                    // Ignore malformed image URLs without dropping the whole page.
                }
            };
            for (const image of document.querySelectorAll('img[src]')) {
                addImage(image.getAttribute('src').trim());
            }
            for (const source of document.querySelectorAll('picture > source[srcset], img[srcset]')) {
                const type = source.getAttribute('type')?.split(';', 1)[0].trim().toLowerCase();
                const webpSource = source.tagName === 'SOURCE' && type === 'image/webp';
                for (const src of srcsetUrls(source.getAttribute('srcset'))) {
                    addImage(src, !webpSource);
                }
            }
        } finally {
            this.#dom.window.close();
            this.#dom = undefined;
        }
        this.#imageUrls = [...imageUrls];
        return this.#imageUrls;
    }

}


module.exports ={
    States,
    Page
}
