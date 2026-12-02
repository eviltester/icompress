const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const zoomLabel = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

function setupComparisonViewport(dialog) {
    const window = dialog.ownerDocument.defaultView;
    const views = [...dialog.querySelectorAll('.comparison-image')]
        .map(pane => ({ pane, image: pane.querySelector('img') }));
    const zoomIn = dialog.querySelector('#comparison-zoom-in');
    const zoomOut = dialog.querySelector('#comparison-zoom-out');
    const fit = dialog.querySelector('#comparison-fit');
    const readout = dialog.querySelector('#comparison-zoom-level');
    const maximize = dialog.querySelector('#comparison-maximize');
    const maxZoom = 64;
    let zoom = 1;
    let x = 0.5;
    let y = 0.5;
    let frame;

    function paint() {
        if (!dialog.open) return;
        for (const { pane, image } of views) {
            if (image.hidden || !image.complete || !image.naturalWidth) continue;
            const { clientWidth: viewportWidth, clientHeight: viewportHeight } = pane;
            const scale = zoom * Math.min(1, viewportWidth / image.naturalWidth, viewportHeight / image.naturalHeight);
            const width = image.naturalWidth * scale;
            const height = image.naturalHeight * scale;
            // Apply the same fractional position of the image in both viewports.
            const left = width <= viewportWidth ? (viewportWidth - width) / 2 : (viewportWidth - width) * x;
            const top = height <= viewportHeight ? (viewportHeight - height) / 2 : (viewportHeight - height) * y;
            image.style.width = width + 'px';
            image.style.height = height + 'px';
            image.style.transform = 'translate(' + left + 'px, ' + top + 'px)';
        }
    }

    function requestPaint() {
        frame ??= window.requestAnimationFrame(() => {
            frame = undefined;
            paint();
        });
    }

    function setZoom(value) {
        zoom = clamp(value, 1, maxZoom);
        zoomIn.disabled = zoom >= maxZoom;
        zoomOut.disabled = zoom <= 1;
        fit.disabled = zoom <= 1;
        readout.textContent = zoom === 1 ? 'Fit' : zoomLabel.format(zoom) + '×';
        dialog.classList.toggle('is-zoomed', zoom > 1);
        requestPaint();
    }

    function reset() {
        x = 0.5;
        y = 0.5;
        setZoom(1);
    }

    function pointAt(pane, event) {
        const bounds = pane.getBoundingClientRect();
        x = clamp((event.clientX - bounds.left) / bounds.width, 0, 1);
        y = clamp((event.clientY - bounds.top) / bounds.height, 0, 1);
    }

    const movement = {
        ArrowLeft: [-0.08, 0], ArrowRight: [0.08, 0],
        ArrowUp: [0, -0.08], ArrowDown: [0, 0.08],
    };
    const observer = new window.ResizeObserver(requestPaint);
    for (const { pane, image } of views) {
        observer.observe(pane);
        image.addEventListener('load', requestPaint);
        pane.addEventListener('pointermove', event => {
            if (zoom <= 1 || image.hidden) return;
            pointAt(pane, event);
            requestPaint();
        });
        pane.addEventListener('wheel', event => {
            if (image.hidden || !image.naturalWidth || !event.deltaY) return;
            event.preventDefault();
            pointAt(pane, event);
            const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? pane.clientHeight : 1;
            setZoom(zoom * Math.exp(-event.deltaY * units * 0.002));
        }, { passive: false });
        pane.addEventListener('keydown', event => {
            const change = movement[event.key];
            if (zoom <= 1 || !change || image.hidden) return;
            event.preventDefault();
            x = clamp(x + change[0], 0, 1);
            y = clamp(y + change[1], 0, 1);
            requestPaint();
        });
    }

    zoomIn.onclick = () => setZoom(zoom * 1.25);
    zoomOut.onclick = () => setZoom(zoom / 1.25);
    fit.onclick = reset;
    maximize.onclick = () => {
        const maximized = dialog.classList.toggle('is-maximized');
        maximize.textContent = maximized ? 'Restore size' : 'Maximize';
    };
    return reset;
}

module.exports = { setupComparisonViewport };
