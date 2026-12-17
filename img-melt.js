class Melt extends HTMLElement {
  connectedCallback() {
    this.totalMoved = 0;
    this.doJiggle = this.hasAttribute('jiggle');
    this.blend = this.hasAttribute('blend');
    if (this.hasAttribute('mix')) {
      const mixAttr = this.getAttribute('mix').trim().toUpperCase();
      const valid = mixAttr === '' || /^[VH]+$/.test(mixAttr);
      this.mixV = valid && (mixAttr === '' || mixAttr.includes('V'));
      this.mixH = valid && (mixAttr === '' || mixAttr.includes('H'));
    } else {
      this.mixV = false;
      this.mixH = false;
    }
    this.src = this.getAttribute('src') || false;
    this.await = this.getAttribute('await') || false;

    this.stepBound = this.step.bind(this);

    // create shadow dom and a canvas and attach the two together
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.shadow = this.attachShadow({ mode: 'closed' });
    this.shadow.appendChild(this.canvas);

    if (this.src) {
      const img = new Image();
      img.crossOrigin = 'Anonymous';
      img.onload = () => {
        this.canvas.setAttribute('width', img.width);
        this.canvas.setAttribute('height', img.height);
        this.ctx.drawImage(img, 0, 0, img.width, img.height);
        this.w = img.width;
        this.h = img.height;
        this.initPixels();
        if (this.await) {
          this.addEventListener(this.await, () => requestAnimationFrame(this.stepBound), { once: true });
        } else {
          requestAnimationFrame(this.stepBound);
        }
      };
      img.src = this.src;
    } else {
      this.w = Number(this.getAttribute('width')) || 300;
      this.h = Number(this.getAttribute('height')) || 300;
      this.drawBalls();
      this.initPixels();
      requestAnimationFrame(this.stepBound);
    }
  }

  parseIgnore(attr) {
    if (!attr) return null;
    const trimmed = attr.trim();
    if (!trimmed) return null;

    let colorStr = trimmed;
    let tol = 0;
    const match = trimmed.match(/^(.*[^\s,])[,\s]+(\d+(?:\.\d+)?)$/);
    if (match) {
      colorStr = match[1];
      tol = Math.min(255, Number(match[2]));
    }

    const c = document.createElement('canvas');
    c.width = 1;
    c.height = 1;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#010203';
    ctx.fillStyle = colorStr;
    if (ctx.fillStyle === '#010203') {
      ctx.fillStyle = '#040506';
      ctx.fillStyle = colorStr;
      if (ctx.fillStyle === '#040506') return null;
    }
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return { r, g, b, tol };
  }

  initPixels() {
    this.img = this.ctx.getImageData(0, 0, this.w, this.h);
    this.data = this.img.data;
    this.pixels = new Uint32Array(this.data.buffer);
    this.topY = 0;
    this.bottomY = this.h - 1;
    this.frame = 0;
    this.rng = (Math.random() * 0xffffffff) | 1;

    const ignore = this.parseIgnore(this.getAttribute('ignore'));
    if (ignore) {
      const { r: ir, g: ig, b: ib, tol } = ignore;
      const data = this.data;
      const len = this.w * this.h;
      const collapsible = new Uint8Array(len);
      let count = 0;
      for (let i = 0; i < len; i++) {
        const b = i << 2;
        if (data[b + 3] === 0) continue;
        if (
          Math.abs(data[b] - ir) <= tol &&
          Math.abs(data[b + 1] - ig) <= tol &&
          Math.abs(data[b + 2] - ib) <= tol
        ) {
          collapsible[i] = 1;
          count++;
        }
      }
      this.collapsible = count > 0 ? collapsible : null;
    } else {
      this.collapsible = null;
    }
  }

  drawBalls() {
    this.ctx.globalAlpha = 1;
    this.canvas.setAttribute("width", this.w);
    this.canvas.setAttribute("height", this.h);

    for (let i = 0; i < 100; i++) {
      this.circle(
        Math.random() * this.w,
        Math.random() * this.h,
        Math.random() * this.w / 10,
        this.randomColour()
      );
    }
  }

  randomByte() {
    return Math.floor(255 * Math.random());
  }

  randomColour() {
    return `rgb(${this.randomByte()},${this.randomByte()},${this.randomByte()})`;
  }

  circle(x, y, r, col) {
    x += 0.5;
    y += 0.5;
    this.ctx.beginPath();
    this.ctx.moveTo(x, y);
    this.ctx.arc(x, y, r, 0, 2 * Math.PI);
    this.ctx.fillStyle = col;
    this.ctx.fill();
  }

  /*
   * merge pixels to move colours down and transparency up:
   * if the pixel below has some transparency, and the above has some opacity,
   * shift as much opacity from above to below as you can,
   * and do a weighted average of the two colours based on how much opacity
   * below had and how much was transferred
   */
  mergePixels(data, a, b) {
    const alphaA = data[a + 3];
    const alphaB = data[b + 3];
    if (alphaA === 0 || alphaB === 255) return false;

    const finalAlpha = Math.min(alphaA + alphaB, 255);
    const transferred = finalAlpha - alphaB;
    const original = alphaB;
    const inv = 1 / finalAlpha;
    data[b]     = ((data[a]     * transferred + data[b]     * original) * inv + 0.5) | 0;
    data[b + 1] = ((data[a + 1] * transferred + data[b + 1] * original) * inv + 0.5) | 0;
    data[b + 2] = ((data[a + 2] * transferred + data[b + 2] * original) * inv + 0.5) | 0;
    data[b + 3] = finalAlpha;
    data[a + 3] = alphaA - transferred;
    return true;
  }


  /*
   * gently mix RGB channels of two neighbouring pixels 1 unit closer per step
   * when |diff| >= 2, conserving total colour sum and avoiding +/-1 oscillation
   */
  mixPixels(data, a, b) {
    let changed = false;
    let d = data[a] - data[b];
    if (d >= 2) { data[a]--; data[b]++; changed = true; }
    else if (d <= -2) { data[a]++; data[b]--; changed = true; }

    d = data[a + 1] - data[b + 1];
    if (d >= 2) { data[a + 1]--; data[b + 1]++; changed = true; }
    else if (d <= -2) { data[a + 1]++; data[b + 1]--; changed = true; }

    d = data[a + 2] - data[b + 2];
    if (d >= 2) { data[a + 2]--; data[b + 2]++; changed = true; }
    else if (d <= -2) { data[a + 2]++; data[b + 2]--; changed = true; }

    return changed;
  }


  step() {
    const w = this.w;
    const blend = this.blend;
    const mixV = this.mixV;
    const mixH = this.mixH;
    const doJiggle = this.doJiggle;
    const data = this.data;
    const pixels = this.pixels;
    const collapsible = this.collapsible;
    const frame = this.frame++;
    let rng = this.rng;

    let moved = 0;
    let mixed = 0;
    let dirtyTop = this.h;
    let dirtyBottom = -1;
    let firstNonEmptyY = this.bottomY;

    // loop from the bottom to the top
    // moving the upper pixel down if it is
    // non transparent and the pixel below is transparent.
    for (let y = this.bottomY - 1; y >= this.topY; y--) {
      const rowAbove = y * w;
      const rowBelow = rowAbove + w;
      const prevMoved = moved;
      const prevMixed = mixed;
      let rowHasPixels = false;
      let vertMixed = false;

      // Alternate horizontal scan direction per row & frame when jiggling or
      // horizontally mixing so neither direction gets priority.
      const ltr = (doJiggle || mixH) && ((y + frame) & 1) === 0;
      const startX = ltr ? 0 : w - 1;
      const endX = ltr ? w : -1;
      const stepX = ltr ? 1 : -1;

      for (let x = startX; x !== endX; x += stepX) {
        const above = rowAbove + x;
        const aboveByte = above << 2;
        const alphaA = data[aboveByte + 3];
        if (alphaA === 0 || (collapsible && collapsible[above])) continue;

        rowHasPixels = true;

        let bx = x;
        if (doJiggle) {
          rng ^= rng << 13;
          rng ^= rng >>> 17;
          rng ^= rng << 5;
          const r = rng & 7;
          if (r === 0 && x > 0) bx = x - 1;
          else if (r === 7 && x < w - 1) bx = x + 1;
        }

        const below = rowBelow + bx;
        const belowByte = below << 2;
        const alphaB = data[belowByte + 3];

        if (alphaB === 0) {
          const tmp = pixels[below];
          pixels[below] = pixels[above];
          pixels[above] = tmp;
          moved++;
        } else if (collapsible && collapsible[below]) {
          pixels[below] = pixels[above];
          pixels[above] = 0;
          collapsible[below] = 0;
          moved++;
        } else if (blend && alphaB < 255) {
          if (this.mergePixels(data, aboveByte, belowByte)) moved++;
        } else if (mixV) {
          if (this.mixPixels(data, aboveByte, belowByte)) {
            mixed++;
            vertMixed = true;
          }
        }

        if (mixH && data[aboveByte + 3] > 0) {
          const nx = x + stepX;
          if (nx >= 0 && nx < w) {
            const neigh = rowAbove + nx;
            const neighByte = neigh << 2;
            if (data[neighByte + 3] > 0 && !(collapsible && collapsible[neigh])) {
              if (this.mixPixels(data, aboveByte, neighByte)) mixed++;
            }
          }
        }
      }

      if (rowHasPixels) firstNonEmptyY = y;
      if (moved > prevMoved || vertMixed) {
        if (y < dirtyTop) dirtyTop = y;
        if (y + 1 > dirtyBottom) dirtyBottom = y + 1;
      } else if (mixed > prevMixed) {
        if (y < dirtyTop) dirtyTop = y;
        if (y > dirtyBottom) dirtyBottom = y;
      }
    }

    // Horizontal mix on the bottom row as well
    if (mixH && this.bottomY === this.h - 1) {
      const y = this.h - 1;
      const row = y * w;
      const ltr = ((y + frame) & 1) === 0;
      const startX = ltr ? 0 : w - 1;
      const endX = ltr ? w : -1;
      const stepX = ltr ? 1 : -1;
      const prevMixed = mixed;

      for (let x = startX; x !== endX; x += stepX) {
        const nx = x + stepX;
        if (nx < 0 || nx >= w) continue;
        const p1 = row + x;
        const p2 = row + nx;
        const b1 = p1 << 2;
        const b2 = p2 << 2;
        if (
          data[b1 + 3] > 0 && data[b2 + 3] > 0 &&
          !(collapsible && (collapsible[p1] || collapsible[p2]))
        ) {
          if (this.mixPixels(data, b1, b2)) mixed++;
        }
      }
      if (mixed > prevMixed) {
        if (y < dirtyTop) dirtyTop = y;
        if (y > dirtyBottom) dirtyBottom = y;
      }
    }

    this.rng = rng;
    this.topY = firstNonEmptyY;

    // shrink bottomY past any rows that are now 100% opaque and non-collapsible
    // (skip when mixing so settled bottom rows keep blending until gravity settles)
    if (!mixV && !mixH) {
      while (this.bottomY > this.topY) {
        const rowPx = this.bottomY * w;
        let full = true;
        for (let x = 0; x < w; x++) {
          if (data[((rowPx + x) << 2) + 3] !== 255 || (collapsible && collapsible[rowPx + x])) {
            full = false;
            break;
          }
        }
        if (!full) break;
        this.bottomY--;
      }
    }

    if (dirtyBottom >= dirtyTop) {
      this.ctx.putImageData(this.img, 0, 0, 0, dirtyTop, w, dirtyBottom - dirtyTop + 1);
    }
    if (moved > 0) {
      this.totalMoved += moved;
      requestAnimationFrame(this.stepBound);
    }
  }
}

customElements.define('img-melt', Melt);
