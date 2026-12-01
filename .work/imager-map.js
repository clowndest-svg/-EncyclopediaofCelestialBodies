    // =========================================================================
    // 深空影像台 · 卫星详查（GPS 级）
    // Esri World Imagery 免密钥瓦片 + Web Mercator；瓦片只驻留内存，不写 C 盘
    // =========================================================================
    const IMG_MAP_TILE = 256;
    const IMG_MAP_MIN_Z = 2;
    const IMG_MAP_MAX_Z = 19;
    const IMG_MAP_IMAGERY = (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
    const IMG_MAP_LABELS = (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/${z}/${y}/${x}`;

    let imgmap = null;

    function imgmapClamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
    function imgmapLon2X(lon, z) { return (lon + 180) / 360 * Math.pow(2, z); }
    function imgmapLat2Y(lat, z) {
      const r = imgmapClamp(lat, -85.05112878, 85.05112878) * Math.PI / 180;
      return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * Math.pow(2, z);
    }
    function imgmapX2Lon(x, z) { return x / Math.pow(2, z) * 360 - 180; }
    function imgmapY2Lat(y, z) {
      const n = Math.PI - 2 * Math.PI * y / Math.pow(2, z);
      return 180 / Math.PI * Math.atan(Math.sinh(n));
    }
    function imgmapTileKey(layer, z, x, y) { return `${layer}/${z}/${x}/${y}`; }

    function initImagerMap() {
      if (imgmap || typeof document === 'undefined') return;
      const host = document.createElement('div');
      host.id = 'img-map';
      host.className = 'imgmap-root';
      host.setAttribute('aria-hidden', 'true');
      host.innerHTML = `
        <canvas id="imgmap-canvas"></canvas>
        <div class="imgmap-top">
          <button type="button" id="imgmap-back" class="imgmap-btn">← 返回地球</button>
          <div class="imgmap-heading">
            <b id="imgmap-name">卫星详查</b>
            <span id="imgmap-sub">Esri World Imagery · 可缩放至建筑级</span>
          </div>
          <div class="imgmap-tools">
            <button type="button" id="imgmap-label" class="imgmap-btn on" title="显示地名与道路标注">标注</button>
            <button type="button" id="imgmap-recenter" class="imgmap-btn" title="回到当前地标">⌖ 地标</button>
            <button type="button" id="imgmap-full" class="imgmap-btn" title="切换沉浸模式">全屏</button>
          </div>
        </div>
        <div class="imgmap-zoom">
          <button type="button" id="imgmap-zin" aria-label="放大">+</button>
          <span id="imgmap-zval">z12</span>
          <button type="button" id="imgmap-zout" aria-label="缩小">−</button>
        </div>
        <div class="imgmap-compass"><span>北</span><i></i></div>
        <div class="imgmap-bottom">
          <span id="imgmap-coord">—</span>
          <span id="imgmap-scale">—</span>
          <span class="imgmap-credit">影像 © Esri · Maxar · Earthstar Geographics · OpenStreetMap contributors</span>
        </div>
        <div id="imgmap-status" class="imgmap-status"></div>
      `;
      document.body.appendChild(host);

      const canvas = host.querySelector('#imgmap-canvas');
      const ctx = canvas.getContext('2d', { alpha: false });
      imgmap = {
        host, canvas, ctx,
        open: false,
        lon: 139.75, lat: 35.45, zoom: 12,
        place: null,
        showLabels: true,
        cache: new Map(),
        pending: new Set(),
        raf: 0,
        dragging: false,
        lastX: 0, lastY: 0,
        statusTimer: 0,
        dpr: Math.min(window.devicePixelRatio || 1, 2)
      };

      const $ = (id) => host.querySelector('#' + id);
      host.querySelector('#imgmap-back').onclick = () => imgmapClose();
      host.querySelector('#imgmap-zin').onclick = () => imgmapZoom(1);
      host.querySelector('#imgmap-zout').onclick = () => imgmapZoom(-1);
      host.querySelector('#imgmap-recenter').onclick = () => { if (imgmap.place) imgmapGoto(imgmap.place); };
      host.querySelector('#imgmap-label').onclick = (e) => {
        imgmap.showLabels = !imgmap.showLabels;
        e.currentTarget.classList.toggle('on', imgmap.showLabels);
        imgmapSchedule();
      };
      host.querySelector('#imgmap-full').onclick = (e) => {
        const on = host.classList.toggle('imgmap-immersive');
        e.currentTarget.classList.toggle('on', on);
      };

      canvas.addEventListener('wheel', (ev) => {
        ev.preventDefault();
        const r = canvas.getBoundingClientRect();
        imgmapZoomAt(ev.deltaY < 0 ? 0.55 : -0.55, ev.clientX - r.left, ev.clientY - r.top);
      }, { passive: false });
      canvas.addEventListener('dblclick', (ev) => {
        const r = canvas.getBoundingClientRect();
        imgmapZoomAt(1, ev.clientX - r.left, ev.clientY - r.top);
      });
      canvas.addEventListener('pointerdown', (ev) => {
        imgmap.dragging = true;
        imgmap.lastX = ev.clientX; imgmap.lastY = ev.clientY;
        canvas.setPointerCapture(ev.pointerId);
        host.classList.add('imgmap-dragging');
      });
      canvas.addEventListener('pointermove', (ev) => {
        if (!imgmap.dragging) return;
        const dx = ev.clientX - imgmap.lastX, dy = ev.clientY - imgmap.lastY;
        imgmap.lastX = ev.clientX; imgmap.lastY = ev.clientY;
        imgmapPanPixels(dx, dy);
      });
      const endDrag = () => { imgmap.dragging = false; host.classList.remove('imgmap-dragging'); };
      canvas.addEventListener('pointerup', endDrag);
      canvas.addEventListener('pointercancel', endDrag);

      window.addEventListener('keydown', (ev) => {
        if (!imgmap || !imgmap.open) return;
        if (ev.key === 'Escape') { ev.preventDefault(); imgmapClose(); return; }
        if (ev.key === '+' || ev.key === '=') { imgmapZoom(1); return; }
        if (ev.key === '-' || ev.key === '_') { imgmapZoom(-1); return; }
        const step = 60;
        if (ev.key === 'ArrowLeft') { imgmapPanPixels(step, 0); ev.preventDefault(); }
        if (ev.key === 'ArrowRight') { imgmapPanPixels(-step, 0); ev.preventDefault(); }
        if (ev.key === 'ArrowUp') { imgmapPanPixels(0, step); ev.preventDefault(); }
        if (ev.key === 'ArrowDown') { imgmapPanPixels(0, -step); ev.preventDefault(); }
      });
      window.addEventListener('resize', () => { if (imgmap && imgmap.open) imgmapSchedule(); });

      imgmap.$ = $;
    }

    function imgmapStatus(text, bad) {
      if (!imgmap) return;
      const el = imgmap.$('imgmap-status');
      el.textContent = text;
      el.classList.toggle('imgmap-status-bad', !!bad);
      el.classList.add('on');
      clearTimeout(imgmap.statusTimer);
      imgmap.statusTimer = setTimeout(() => el.classList.remove('on'), bad ? 4200 : 1900);
    }

    function imgmapFetchTile(layer, z, x, y, done) {
      if (!imgmap) return;
      const key = imgmapTileKey(layer, z, x, y);
      const hit = imgmap.cache.get(key);
      if (hit) { done(hit); return; }
      if (imgmap.pending.has(key)) return;
      imgmap.pending.add(key);
      const url = layer === 'l' ? IMG_MAP_LABELS(z, x, y) : IMG_MAP_IMAGERY(z, x, y);

      // cache:'no-store' 阻止浏览器写入磁盘缓存；Blob URL 仅存在于内存
      fetch(url, { cache: 'no-store', mode: 'cors' })
        .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); })
        .then((blob) => new Promise((resolve, reject) => {
          const im = new Image();
          const obj = URL.createObjectURL(blob);
          im.onload = () => { URL.revokeObjectURL(obj); resolve(im); };
          im.onerror = () => { URL.revokeObjectURL(obj); reject(new Error('decode')); };
          im.src = obj;
        }))
        .then((im) => {
          imgmap.pending.delete(key);
          imgmap.cache.set(key, im);
          while (imgmap.cache.size > 256) {
            const oldest = imgmap.cache.keys().next().value;
            imgmap.cache.delete(oldest);
          }
          done(im);
        })
        .catch(() => {
          imgmap.pending.delete(key);
          if (layer === 'i') imgmapStatus('离线：显示已缓存影像或最近视图', true);
          done(null);
        });
    }

    function imgmapScreenToGeo(px, py) {
      const z = Math.round(imgmap.zoom);
      const scale = Math.pow(2, imgmap.zoom - z);
      const cx = imgmapLon2X(imgmap.lon, z), cy = imgmapLat2Y(imgmap.lat, z);
      const w = imgmap.canvas.clientWidth, h = imgmap.canvas.clientHeight;
      const tx = cx + (px - w / 2) / (IMG_MAP_TILE * scale);
      const ty = cy + (py - h / 2) / (IMG_MAP_TILE * scale);
      return { lon: imgmapX2Lon(tx, z), lat: imgmapY2Lat(ty, z) };
    }

    function imgmapPanPixels(dx, dy) {
      if (!imgmap || !imgmap.open) return;
      const z = Math.round(imgmap.zoom);
      const scale = Math.pow(2, imgmap.zoom - z);
      const cx = imgmapLon2X(imgmap.lon, z), cy = imgmapLat2Y(imgmap.lat, z);
      const nx = cx - dx / (IMG_MAP_TILE * scale);
      const ny = cy - dy / (IMG_MAP_TILE * scale);
      imgmap.lon = imgmapX2Lon(nx, z);
      imgmap.lat = imgmapY2Lat(ny, z);
      imgmapSchedule();
    }

    function imgmapZoomAt(delta, px, py) {
      if (!imgmap || !imgmap.open) return;
      const before = imgmapScreenToGeo(px, py);
      const next = imgmapClamp(imgmap.zoom + delta, IMG_MAP_MIN_Z, IMG_MAP_MAX_Z);
      if (Math.abs(next - imgmap.zoom) < 1e-4) return;
      imgmap.zoom = next;
      const after = imgmapScreenToGeo(px, py);
      imgmap.lon += before.lon - after.lon;
      imgmap.lat = imgmapClamp(imgmap.lat + before.lat - after.lat, -85, 85);
      imgmapSchedule();
    }

    function imgmapZoom(delta) {
      if (!imgmap || !imgmap.open) return;
      imgmapZoomAt(delta, imgmap.canvas.clientWidth / 2, imgmap.canvas.clientHeight / 2);
    }

    function imgmapGoto(place) {
      if (!imgmap || !place) return;
      imgmap.place = place;
      imgmap.lon = place.lon;
      imgmap.lat = place.lat;
      imgmap.zoom = place.type === '城市' ? 15 : 14;
      imgmap.$('imgmap-name').textContent = place.name;
      imgmap.$('imgmap-sub').textContent = `${place.country} · ${place.region} · ${place.type}`;
      imgmapSchedule();
    }

    function imgmapOpen(place) {
      if (!imgmap) initImagerMap();
      if (!imgmap) return;
      imgmap.open = true;
      imgmap.host.classList.add('on');
      imgmap.host.setAttribute('aria-hidden', 'false');
      if (place) imgmapGoto(place);
      setTimeout(() => imgmapSchedule(), 40);
    }

    function imgmapClose() {
      if (!imgmap) return;
      imgmap.open = false;
      imgmap.host.classList.remove('on');
      imgmap.host.setAttribute('aria-hidden', 'true');
      // 释放瓦片内存，不落盘
      imgmap.cache.clear();
      imgmap.pending.clear();
    }

    function imgmapSchedule() {
      if (!imgmap || !imgmap.open || imgmap.raf) return;
      imgmap.raf = requestAnimationFrame(() => { imgmap.raf = 0; imgmapRender(); });
    }

    function imgmapRender() {
      if (!imgmap || !imgmap.open) return;
      const c = imgmap.canvas, dpr = imgmap.dpr;
      const w = c.clientWidth, h = c.clientHeight;
      if (!w || !h) return;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
        c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
      }
      const g = imgmap.ctx;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = '#0a1220';
      g.fillRect(0, 0, w, h);

      const z = Math.round(imgmap.zoom);
      const scale = Math.pow(2, imgmap.zoom - z);
      const tilePx = IMG_MAP_TILE * scale;
      const cx = imgmapLon2X(imgmap.lon, z), cy = imgmapLat2Y(imgmap.lat, z);
      const x0 = Math.floor(cx - w / (2 * tilePx)) - 1;
      const x1 = Math.ceil(cx + w / (2 * tilePx)) + 1;
      const y0 = Math.floor(cy - h / (2 * tilePx)) - 1;
      const y1 = Math.ceil(cy + h / (2 * tilePx)) + 1;
      const n = Math.pow(2, z);

      const findTile = (layer, tx, ty) => {
        for (let up = 0; up < 4; up++) {
          const zz = z - up;
          if (zz < IMG_MAP_MIN_Z) break;
          const div = Math.pow(2, up);
          const px = Math.floor(tx / div), py = Math.floor(ty / div);
          const hit = imgmap.cache.get(imgmapTileKey(layer, zz, px, py));
          if (hit) return { im: hit, up };
        }
        return null;
      };

      let missing = 0, total = 0;
      const drawLayer = (layer, alpha) => {
        g.globalAlpha = alpha;
        for (let ty = y0; ty <= y1; ty++) {
          if (ty < 0 || ty >= n) continue;
          for (let tx = x0; tx <= x1; tx++) {
            const wx = ((tx % n) + n) % n;
            if (layer === 'i') total++;
            const src = findTile(layer, wx, ty);
            if (src) {
              const div = Math.pow(2, src.up);
              const bx = Math.floor(wx / div) * div;
              const by = Math.floor(ty / div) * div;
              const sx = (bx - cx) * tilePx + w / 2;
              const sy = (by - cy) * tilePx + h / 2;
              g.drawImage(src.im, sx, sy, Math.ceil(tilePx * div) + 1, Math.ceil(tilePx * div) + 1);
              if (layer === 'i' && src.up > 0) missing++;
            } else if (layer === 'i') {
              missing++;
            }
            imgmapFetchTile(layer, z, wx, ty, imgmapSchedule);
          }
        }
        g.globalAlpha = 1;
      };
      drawLayer('i', 1);
      if (imgmap.showLabels) drawLayer('l', 0.92);
      if (missing > 0) {
        const st = imgmap.$('imgmap-status');
        st.textContent = `影像加载中 ${Math.max(0, total - missing)}/${total} · 已按比例显示上级影像`;
        st.classList.add('on');
        st.classList.remove('imgmap-status-bad');
      }

      imgmap.$('imgmap-zval').textContent = 'z' + imgmap.zoom.toFixed(1);
      imgmap.$('imgmap-coord').textContent =
        `${Math.abs(imgmap.lat).toFixed(4)}°${imgmap.lat >= 0 ? 'N' : 'S'}  ` +
        `${Math.abs(imgmap.lon).toFixed(4)}°${imgmap.lon >= 0 ? 'E' : 'W'}`;
      // 屏幕像素对应的地面尺度（赤道处）
      const metersPerPixel = 156543.03392 * Math.cos(imgmap.lat * Math.PI / 180) / Math.pow(2, imgmap.zoom);
      imgmap.$('imgmap-scale').textContent = metersPerPixel >= 1000
        ? `${(metersPerPixel / 1000).toFixed(1)} km/px`
        : `${metersPerPixel.toFixed(1)} m/px`;
    }
