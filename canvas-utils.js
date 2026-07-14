function createNoopContext(canvas) {
  const state = {
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    font: '10px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    imageSmoothingEnabled: true,
  };

  const noop = () => {};
  const ctx = new Proxy(state, {
    get(target, prop) {
      if (prop === 'canvas') return canvas;
      if (prop === 'createImageData') {
        return (w, h) => ({
          width: w,
          height: h,
          data: new Uint8ClampedArray(w * h * 4),
        });
      }
      if (prop === 'getImageData') {
        return (x, y, w, h) => ({
          width: w,
          height: h,
          data: new Uint8ClampedArray(w * h * 4),
        });
      }
      if (prop === 'measureText') {
        return (text) => ({ width: String(text ?? '').length * 10 });
      }
      if (prop === 'isPointInPath' || prop === 'isPointInStroke') return () => false;
      if (prop === 'drawImage') return noop;
      if (prop === 'putImageData' || prop === 'clearRect' || prop === 'fillRect' || prop === 'strokeRect') return noop;
      if (prop === 'beginPath' || prop === 'closePath' || prop === 'moveTo' || prop === 'lineTo' || prop === 'bezierCurveTo' || prop === 'quadraticCurveTo' || prop === 'arc' || prop === 'ellipse' || prop === 'fill' || prop === 'stroke' || prop === 'save' || prop === 'restore' || prop === 'clip' || prop === 'translate' || prop === 'rotate' || prop === 'scale' || prop === 'setTransform' || prop === 'transform' || prop === 'resetTransform' || prop === 'fillText' || prop === 'strokeText') {
        return noop;
      }
      if (prop in target) return target[prop];
      return undefined;
    },
    set(target, prop, value) {
      target[prop] = value;
      return true;
    },
  });

  return ctx;
}

export function createCanvasLike(width = 1, height = 1) {
  if (typeof OffscreenCanvas !== 'undefined') {
    try {
      return new OffscreenCanvas(width, height);
    } catch {
      // Fall through to the shim below.
    }
  }

  if (typeof document !== 'undefined' && document?.createElement) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }

  const canvas = {
    width,
    height,
    style: {},
    getContext(type) {
      if (type !== '2d') return null;
      if (!this._ctx) this._ctx = createNoopContext(canvas);
      return this._ctx;
    },
    toDataURL() {
      return '';
    },
    addEventListener() {},
    removeEventListener() {},
    setAttribute() {},
    getAttribute() { return null; },
  };

  return canvas;
}
