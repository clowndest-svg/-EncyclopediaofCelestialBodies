    // =========================================================================
    // 深空影像台 · 地表影像层
    // 作用：无缝俯冲时叠在 3D 地球之上的 2D 影像；到达后接管滚轮 / 拖拽 / 双指缩放。
    // 影像：大陆尺度用 NASA GIBS Blue Marble（地形晕渲 + 海底地貌），
    //       街道级用 Esri World Imagery 并做电影级调色。
    // 瓦片只驻留内存（fetch no-store → Blob URL），不写本地磁盘。
    // =========================================================================
    const IMG_MAP_TILE = 256;
    const IMG_MAP_MIN_Z = 2;
    const IMG_MAP_MAX_Z = 19;
    const IMG_MAP_ESRI_FROM = 6.4;      // 从该级别开始叠入街道级影像
    const IMG_MAP_ESRI_FULL = 7.8;
    const IMG_MAP_GIBS = (z, x, y) =>
      `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/${z}/${y}/${x}.jpeg`;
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
    function imgmapSmooth(v, a, b) {
      const t = imgmapClamp((v - a) / (b - a), 0, 1);
      return t * t * (3 - 2 * t);
    }

    function initImagerMap() {
      if (imgmap || typeof document === 'undefined') return;
      const host = document.createElement('div');
      host.id = 'img-map';
      host.className = 'imgmap-root';
      host.setAttribute('aria-hidden', 'true');
      host.innerHTML = `
        <canvas id="imgmap-canvas"></canvas>
        <div id="imgmap-status" class="imgmap-status"></div>
      `;
      document.body.appendChild(host);

      const canvas = host.querySelector('#imgmap-canvas');
      const ctx = canvas.getContext('2d', { alpha: true });
      imgmap = {
        host, canvas, ctx,
        open: false,
        busy: false,               // 俯冲过程中忽略用户输入
        lon: 121.49, lat: 31.24, zoom: 8,
        place: null,
        showLabels: true,
        cache: new Map(),
        pending: new Set(),
        failed: new Map(),
        requests: null,
        raf: 0,
        pointers: new Map(),
        pinchDist: 0,
        dragging: false,
        lastX: 0, lastY: 0,
        statusTimer: 0,
        dpr: Math.min(window.devicePixelRatio || 1, 2),
        grade: typeof ctx.filter === 'string'
      };

      const $ = (id) => host.querySelector('#' + id);
      imgmap.$ = $;

      // ---- 指针：拖拽 / 双指缩放 ----
      canvas.addEventListener('pointerdown', (ev) => {
        if (imgmap.busy) return;
        canvas.setPointerCapture(ev.pointerId);
        imgmap.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
        if (imgmap.pointers.size === 1) {
          imgmap.dragging = true;
          imgmap.lastX = ev.clientX; imgmap.lastY = ev.clientY;
          host.classList.add('imgmap-dragging');
        } else if (imgmap.pointers.size === 2) {
          const [a, b] = [...imgmap.pointers.values()];
          imgmap.pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
        }
      });
      canvas.addEventListener('pointermove', (ev) => {
        if (imgmap.busy || !imgmap.pointers.has(ev.pointerId)) return;
        const prev = imgmap.pointers.get(ev.pointerId);
        imgmap.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
        if (imgmap.pointers.size === 2) {
          const [a, b] = [...imgmap.pointers.values()];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (imgmap.pinchDist > 0 && d > 0) {
            const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
            const r = canvas.getBoundingClientRect();
            imgmapZoomAt(Math.log2(d / imgmap.pinchDist), mx - r.left, my - r.top);
          }
          imgmap.pinchDist = d;
          return;
        }
        if (!imgmap.dragging) return;
        const dx = ev.clientX - prev.x, dy = ev.clientY - prev.y;
        imgmapPanPixels(dx, dy);
      });
      const endPointer = (ev) => {
        imgmap.pointers.delete(ev.pointerId);
        if (imgmap.pointers.size === 0) {
          imgmap.dragging = false;
          host.classList.remove('imgmap-dragging');
        }
        if (imgmap.pointers.size < 2) imgmap.pinchDist = 0;
      };
      canvas.addEventListener('pointerup', endPointer);
      canvas.addEventListener('pointercancel', endPointer);

      canvas.addEventListener('wheel', (ev) => {
        ev.preventDefault();
        if (imgmap.busy) return;
        const r = canvas.getBoundingClientRect();
        imgmapZoomAt(ev.deltaY < 0 ? 0.6 : -0.6, ev.clientX - r.left, ev.clientY - r.top);
      }, { passive: false });
      canvas.addEventListener('dblclick', (ev) => {
        if (imgmap.busy) return;
        const r = canvas.getBoundingClientRect();
        imgmapZoomAt(1, ev.clientX - r.left, ev.clientY - r.top);
      });

      window.addEventListener('keydown', (ev) => {
        if (!imgmap || !imgmap.open || imgmap.busy) return;
        if (ev.key === 'Escape') { ev.preventDefault(); imgReturnFromDetail(); return; }
        if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
        if (ev.key === '+' || ev.key === '=') { imgmapZoom(1); return; }
        if (ev.key === '-' || ev.key === '_') { imgmapZoom(-1); return; }
        const step = 70;
        if (ev.key === 'ArrowLeft') { imgmapPanPixels(step, 0); ev.preventDefault(); }
        if (ev.key === 'ArrowRight') { imgmapPanPixels(-step, 0); ev.preventDefault(); }
        if (ev.key === 'ArrowUp') { imgmapPanPixels(0, step); ev.preventDefault(); }
        if (ev.key === 'ArrowDown') { imgmapPanPixels(0, -step); ev.preventDefault(); }
      });
      window.addEventListener('resize', imgmapSchedule);
      window.addEventListener('online', () => {
        imgmap.failed.clear();
        imgmapSchedule();
      });
      window.addEventListener('offline', imgmapSchedule);
    }

    function imgmapUrl(layer, z, x, y) {
      if (layer === 'b') return IMG_MAP_GIBS(z, x, y);
      if (layer === 'l') return IMG_MAP_LABELS(z, x, y);
      return IMG_MAP_IMAGERY(z, x, y);
    }

    function imgmapFetchTile(layer, z, x, y) {
      const key = imgmapTileKey(layer, z, x, y);
      if (!navigator.onLine || imgmap.cache.has(key) || imgmap.pending.has(key) ||
          imgmap.failed.get(key) > Date.now() || imgmap.pending.size >= 48) return;
      const { signal } = imgmap.requests;
      imgmap.pending.add(key);
      // cache:'no-store' 阻止浏览器写入磁盘缓存；Blob URL 仅存在于内存
      fetch(imgmapUrl(layer, z, x, y), { cache: 'no-store', mode: 'cors', signal })
        .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); })
        .then((blob) => new Promise((resolve, reject) => {
          const im = new Image();
          const obj = URL.createObjectURL(blob);
          im.onload = () => { URL.revokeObjectURL(obj); resolve(im); };
          im.onerror = () => { URL.revokeObjectURL(obj); reject(new Error('decode')); };
          im.src = obj;
        }))
        .then((im) => {
          if (signal.aborted) return;
          imgmap.failed.delete(key);
          imgmap.cache.set(key, im);
          while (imgmap.cache.size > 320) {
            const oldest = imgmap.cache.keys().next().value;
            imgmap.cache.delete(oldest);
          }
        })
        .catch(() => {
          if (signal.aborted) return;
          imgmap.failed.delete(key);
          imgmap.failed.set(key, Date.now() + 10000);
          if (imgmap.failed.size > 320) imgmap.failed.delete(imgmap.failed.keys().next().value);
        })
        .finally(() => {
          if (signal.aborted) return;
          imgmap.pending.delete(key);
          imgmapSchedule();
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
      imgmap.lon = ((imgmapX2Lon(nx, z) + 540) % 360) - 180;
      imgmap.lat = imgmapClamp(imgmapY2Lat(ny, z), -85, 85);
      imgmapSchedule();
    }

    function imgmapZoomAt(delta, px, py) {
      if (!imgmap || !imgmap.open) return;
      const next = imgmapClamp(imgmap.zoom + delta, IMG_MAP_MIN_Z, IMG_MAP_MAX_Z);
      if (Math.abs(next - imgmap.zoom) < 1e-4) return;
      const before = imgmapScreenToGeo(px, py);
      imgmap.zoom = next;
      const after = imgmapScreenToGeo(px, py);
      imgmap.lon = imgmap.lon + before.lon - after.lon;
      imgmap.lat = imgmapClamp(imgmap.lat + before.lat - after.lat, -85, 85);
      imgmapSchedule();
    }

    // 俯冲过程中由 3D 侧驱动视图（经纬度 / 级别连续变化）
    function imgmapSetView(lon, lat, zoom) {
      if (!imgmap) return;
      imgmap.lon = lon;
      imgmap.lat = imgmapClamp(lat, -85, 85);
      imgmap.zoom = imgmapClamp(zoom, IMG_MAP_MIN_Z, IMG_MAP_MAX_Z);
      imgmapSchedule();
    }

    function imgmapZoom(delta) {
      if (!imgmap || !imgmap.open) return;
      imgmapZoomAt(delta, imgmap.canvas.clientWidth / 2, imgmap.canvas.clientHeight / 2);
    }

    // 俯冲开始：以与 3D 视角相同的地表比例打开影像层（透明）
    function imgmapBegin(place, zoom) {
      if (!imgmap) initImagerMap();
      if (!imgmap) return;
      if (imgmap.open) imgmapClose();
      imgmap.requests = new AbortController();
      imgmap.open = true;
      imgmap.busy = true;
      imgmap.place = place;
      imgmap.lon = place.lon;
      imgmap.lat = place.lat;
      imgmap.zoom = zoom;
      imgmap.host.classList.add('on');
      imgmap.host.setAttribute('aria-hidden', 'false');
      imgmapFade(0, 0);
      imgmapSchedule();
    }

    // opacity：影像层不透明度；push：0→1 由轻微放大过渡到原尺寸
    function imgmapFade(opacity, push) {
      if (!imgmap) return;
      const s = 1 + 0.07 * (1 - push);
      imgmap.host.style.opacity = String(opacity);
      imgmap.host.style.transform = `scale(${s.toFixed(4)})`;
    }

    // 3D→平面溶解时的“穿云”高光（纯视觉过渡，不改变影像内容）
    function imgmapSetFlash(v) {
      if (!imgmap) return;
      imgmap.host.style.setProperty('--imgflash', String(v));
    }

    function imgmapSetInteractive(on) {
      if (!imgmap) return;
      imgmap.busy = !on;
    }

    function imgmapClose() {
      if (!imgmap || !imgmap.open) return;
      imgmap.open = false;
      imgmap.busy = false;
      imgmap.host.classList.remove('on', 'imgmap-dragging');
      imgmap.host.setAttribute('aria-hidden', 'true');
      imgmap.pointers.clear();
      imgmap.pinchDist = 0;
      imgmap.dragging = false;
      imgmap.requests.abort();
      imgmap.requests = null;
      imgmap.cache.clear();
      imgmap.pending.clear();
      imgmap.failed.clear();
      cancelAnimationFrame(imgmap.raf);
      imgmap.raf = 0;
      clearTimeout(imgmap.statusTimer);
      imgmap.$('imgmap-status').classList.remove('on');
    }

    function imgmapSchedule() {
      if (!imgmap || !imgmap.open || imgmap.raf) return;
      imgmap.raf = requestAnimationFrame(() => { imgmap.raf = 0; imgmapRender(); });
    }

    function imgmapMetrics() {
      if (!imgmap) return null;
      const mpp = 156543.03392 * Math.cos(imgmap.lat * Math.PI / 180) / Math.pow(2, imgmap.zoom);
      return {
        zoom: imgmap.zoom,
        mpp,
        lon: imgmap.lon,
        lat: imgmap.lat,
        scale: mpp >= 1000 ? `${(mpp / 1000).toFixed(1)} km/px` : `${mpp.toFixed(1)} m/px`
      };
    }

    function imgmapRender() {
      if (!imgmap || !imgmap.open) return;
      const c = imgmap.canvas, dpr = imgmap.dpr, g = imgmap.ctx;
      const w = c.clientWidth, h = c.clientHeight;
      if (!w || !h) return;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
        c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);

      const z = Math.round(imgmap.zoom);
      const scale = Math.pow(2, imgmap.zoom - z);
      const tilePx = IMG_MAP_TILE * scale;
      const cx = imgmapLon2X(imgmap.lon, z), cy = imgmapLat2Y(imgmap.lat, z);
      const x0 = Math.floor(cx - w / (2 * tilePx)) - 1;
      const x1 = Math.ceil(cx + w / (2 * tilePx)) + 1;
      const y0 = Math.floor(cy - h / (2 * tilePx)) - 1;
      const y1 = Math.ceil(cy + h / (2 * tilePx)) + 1;
      const n = Math.pow(2, z);

      // 街道级影像权重：低缩放看 Blue Marble，进入 z6–z8 平滑换成街道级
      const esri = imgmapSmooth(imgmap.zoom, IMG_MAP_ESRI_FROM, IMG_MAP_ESRI_FULL);
      const baseAlpha = 1 - imgmapSmooth(imgmap.zoom, IMG_MAP_ESRI_FULL, IMG_MAP_ESRI_FULL + 0.6);

      const findTile = (layer, tx, ty) => {
        for (let up = 0; up < 5; up++) {
          const zz = z - up;
          if (zz < (layer === 'b' ? 0 : IMG_MAP_MIN_Z)) break;
          const div = Math.pow(2, up);
          const px = Math.floor(tx / div), py = Math.floor(ty / div);
          const hit = imgmap.cache.get(imgmapTileKey(layer, zz, px, py));
          if (hit) return { im: hit, up };
        }
        return null;
      };

      let missing = 0, total = 0, unavailable = false;
      const drawLayer = (layer, alpha, filter, track) => {
        g.globalAlpha = alpha;
        g.filter = filter || 'none';
        for (let ty = y0; ty <= y1; ty++) {
          if (ty < 0 || ty >= n) continue;
          for (let tx = x0; tx <= x1; tx++) {
            const wx = ((tx % n) + n) % n;
            if (track) {
              total++;
              if (imgmap.failed.get(imgmapTileKey(layer, z, wx, ty)) > Date.now()) unavailable = true;
            }
            const src = findTile(layer, wx, ty);
            if (src) {
              const div = Math.pow(2, src.up);
              const sx = (tx - cx) * tilePx + w / 2;
              const sy = (ty - cy) * tilePx + h / 2;
              const sw = src.im.naturalWidth / div, sh = src.im.naturalHeight / div;
              g.drawImage(src.im, (wx % div) * sw, (ty % div) * sh, sw, sh,
                sx, sy, Math.ceil(tilePx) + 1, Math.ceil(tilePx) + 1);
              if (track && src.up > 0) missing++;
            } else if (track) {
              missing++;
            }
            if (layer !== 'i' || esri > 0.02) imgmapFetchTile(layer, z, wx, ty);
          }
        }
        g.globalAlpha = 1;
        g.filter = 'none';
      };

      // 电影级调色：街道级提饱和、压对比、微提亮；Blue Marble 微提饱和
      const gradeImagery = imgmap.grade ? 'saturate(1.16) contrast(1.07) brightness(1.03)' : null;
      const gradeBase = imgmap.grade ? 'saturate(1.12) contrast(1.04)' : null;

      if (baseAlpha > 0.01) drawLayer('b', baseAlpha, gradeBase, esri < 0.5);
      if (esri > 0.01) drawLayer('i', esri, gradeImagery, esri >= 0.5);
      if (imgmap.showLabels && imgmap.zoom > 3.2) drawLayer('l', 0.9 * imgmapSmooth(imgmap.zoom, 3.2, 4.5), null, false);

      // 轨道薄雾：高空时给画面一层淡蓝，随下降消散
      const haze = 0.20 * (1 - imgmapSmooth(imgmap.zoom, 4.2, 7.5));
      if (haze > 0.005) {
        g.globalAlpha = haze;
        g.fillStyle = '#7fb0dc';
        g.fillRect(0, 0, w, h);
        g.globalAlpha = 1;
      }

      if (missing > 0 && !imgmap.busy) {
        const st = imgmap.$('imgmap-status');
        const offline = !navigator.onLine || unavailable;
        st.textContent = offline
          ? '部分影像暂不可用 · 显示已加载内容'
          : `影像加载中 ${total - missing}/${total}`;
        st.classList.add('on');
        st.classList.toggle('imgmap-status-bad', offline);
        clearTimeout(imgmap.statusTimer);
        if (!offline) imgmap.statusTimer = setTimeout(() => st.classList.remove('on'), 1600);
      } else if (!missing) {
        imgmap.$('imgmap-status').classList.remove('on');
      }
    }
