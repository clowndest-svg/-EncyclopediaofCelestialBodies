    // =========================================================================
    // 深空影像台 L0-I · DEEP SPACE IMAGER
    // 复刻「真实影像行星观测台」：NASA 影像贴图 + 解析大气散射 + 电影机位预设
    // 本模块自包含：场景、着色器、HUD、机位系统、遥测、图层与诊断
    // =========================================================================
    const IMG_EARTH_R = 20;
    const IMG_MOON_R = IMG_EARTH_R * 0.2727;
    const IMG_MOON_DIST = IMG_EARTH_R * 5.2;
    const IMG_SUN_DIR = new THREE.Vector3(0.70, 0.20, 0.685).normalize();
    const IMG_KM_PER_UNIT = 6371 / IMG_EARTH_R;
    const IMG_DIVE = { hold: 1100, dive: 5800, rise: 2600, fov1: 40 };
    const IMG_CREDIT_ORBIT = '数据来源 NASA Blue Marble · NASA GSFC / Reto Stöckli · USGS Astrogeology · Solar System Scope (CC BY 4.0)';
    const IMG_CREDIT_DETAIL = '影像 © Esri · Maxar · Earthstar Geographics · NASA GIBS Blue Marble · 标注 © OpenStreetMap contributors';

    const IMG_PLANETS = [
      { id: 'mercury', name: '水星', color: '#a8a29e', r: 8,    pos: [-560, -70, 420] },
      { id: 'venus',   name: '金星', color: '#e8c88a', r: 18,   pos: [210, -40, 690] },
      { id: 'earth',   name: '地球', color: '#5ba8e8', r: IMG_EARTH_R, pos: [0, 0, 0] },
      { id: 'mars',    name: '火星', color: '#d9694a', r: 12,   pos: [640, 46, -140] },
      { id: 'jupiter', name: '木星', color: '#d8a97a', r: 34,   pos: [-1020, 130, -640] },
      { id: 'saturn',  name: '土星', color: '#e0cf9a', r: 30,   pos: [1120, -96, 720] },
      { id: 'uranus',  name: '天王星', color: '#8fd8e6', r: 22, pos: [-1340, 170, 940] },
      { id: 'neptune', name: '海王星', color: '#5b7ce8', r: 21, pos: [1440, -150, -920] }
    ];

    const IMG_LAYERS = [
      { key: 'clouds', label: '云层' },
      { key: 'atmo', label: '大气散射' },
      { key: 'lights', label: '城市灯光' },
      { key: 'nebula', label: '星云尘埃' },
      { key: 'orbit', label: '轨道线' },
      { key: 'flare', label: '太阳耀斑' },
      { key: 'warm', label: '晨昏暖色' }
    ];

    // ---------- 噪声与通用 GLSL 片段 ----------
    const IMG_GLSL_NOISE = `
      float imgHash(vec3 p){ p = fract(p * 0.3183099 + vec3(0.1,0.2,0.3)); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
      float imgNoise(vec3 x){
        vec3 i = floor(x), f = fract(x); f = f*f*(3.0-2.0*f);
        return mix(mix(mix(imgHash(i+vec3(0,0,0)), imgHash(i+vec3(1,0,0)), f.x),
                       mix(imgHash(i+vec3(0,1,0)), imgHash(i+vec3(1,1,0)), f.x), f.y),
                   mix(mix(imgHash(i+vec3(0,0,1)), imgHash(i+vec3(1,0,1)), f.x),
                       mix(imgHash(i+vec3(0,1,1)), imgHash(i+vec3(1,1,1)), f.x), f.y), f.z);
      }
      float imgFbm(vec3 p){
        float a = 0.5, s = 0.0;
        for(int i=0;i<4;i++){ s += a * imgNoise(p); p *= 2.03; a *= 0.5; }
        return s;
      }
    `;

    const IMG_GLSL_CRATER = `
      float imgCraterLayer(vec3 p, float freq) {
        vec3 q = p * freq;
        vec3 ip = floor(q);
        vec3 fp = fract(q);
        float acc = 0.0;
        for (int z = -1; z <= 1; z++) {
          for (int y = -1; y <= 1; y++) {
            for (int x = -1; x <= 1; x++) {
              vec3 g = vec3(float(x), float(y), float(z));
              vec3 cell = ip + g;
              float r1 = imgHash(cell);
              float r2 = imgHash(cell + 17.31);
              float r3 = imgHash(cell + 41.77);
              vec3 center = g + vec3(r1, r2, r3);
              float rad = 0.16 + 0.40 * r1;
              float d = length(fp - center) / rad;
              if (d < 1.0) {
                float bowl = (1.0 - d * d) * 0.62;
                float rimRing = exp(-pow((d - 0.90) / 0.15, 2.0)) * 0.52;
                acc = max(acc, bowl + rimRing);
              }
            }
          }
        }
        return acc;
      }
    `;

    const IMG_SURFACE_VERT = `
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying vec3 vLocalPos;
      void main(){
        vUv = uv;
        vLocalPos = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `;

    // ---------- 真实影像地表（地球 / 月球 / 火星共用） ----------
    const IMG_SURFACE_FRAG = `
      precision highp float;
      uniform sampler2D uDay;
      uniform sampler2D uNight;
      uniform sampler2D uClouds;
      uniform float uHasDay, uHasNight, uHasClouds;
      uniform float uBump, uDetail, uClose, uSpec, uNightBoost, uTint, uCloudShadow, uExposure, uSunset;
      uniform float uTexFade, uCraterAmt;
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunLocal;
      uniform vec3 uTintColor;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying vec3 vLocalPos;
      ${IMG_GLSL_NOISE}
      ${IMG_GLSL_CRATER}

      void main(){
        vec3 Ng = normalize(vNormalW);
        vec3 N = Ng;
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);

        vec3 base = uHasDay > 0.5 ? texture2D(uDay, vUv).rgb : vec3(0.5);
        float lum = dot(base, vec3(0.299, 0.587, 0.114));

        // 海洋遮罩（蓝色主导且偏暗）
        float ocean = uSpec > 0.01
          ? smoothstep(0.010, 0.085, base.b - max(base.r * 1.06, base.g * 0.96)) * (1.0 - smoothstep(0.22, 0.44, base.r))
          : 0.0;

        // 由亮度梯度重建法线（贴图即高程）
        if (uBump > 0.01) {
          float e = 1.0 / 900.0;
          float lx = dot(texture2D(uDay, vUv + vec2(e, 0.0)).rgb, vec3(0.299,0.587,0.114)) - lum;
          float ly = dot(texture2D(uDay, vUv + vec2(0.0, e)).rgb, vec3(0.299,0.587,0.114)) - lum;
          vec3 up = abs(N.y) > 0.95 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
          vec3 T = normalize(cross(up, N));
          vec3 B = cross(N, T);
          N = normalize(N - (T * lx + B * ly) * 26.0 * uBump * (1.0 - ocean * 0.85));
        }

        // 近距离程序化细节（等效地形 LOD：反照率 + 法线 + 撞击坑）
        if (uClose > 0.004) {
          // 贴图被放大后趋于块状：向自身亮度收敛，细节交给程序化地形
          float tFade = smoothstep(0.28, 0.90, uClose) * uTexFade;
          base = mix(base, vec3(0.30 + lum * 0.34), tFade);

          // 中尺度地形（30~10 km 起伏）
          float f1 = imgFbm(vLocalPos * (48.0 + 150.0 * uClose));
          float f2 = imgFbm(vLocalPos * (150.0 + 420.0 * uClose) + 11.0);
          base *= 1.0 + (f1 - 0.5) * 0.20 * uDetail * uClose;
          base *= 1.0 + (f2 - 0.5) * 0.11 * uDetail * uClose;

          // 起伏法线（同尺度）
          float hf = 110.0 + 260.0 * uClose;
          float e2 = 0.00032;
          float n0 = imgFbm(vLocalPos * hf);
          float nx = imgFbm((vLocalPos + vec3(e2, 0.0, 0.0)) * hf);
          float ny = imgFbm((vLocalPos + vec3(0.0, e2, 0.0)) * hf);
          vec3 upv = abs(N.y) > 0.95 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
          vec3 Tn = normalize(cross(upv, N));
          vec3 Bn = cross(N, Tn);
          N = normalize(N - (Tn * (nx - n0) + Bn * (ny - n0)) * 7.0 * uClose * uDetail);

          // 撞击坑（贴地时启用；坑径 ~35 km / ~12 km 两层）
          if (uClose > 0.22 && uCraterAmt > 0.01) {
            float cr1 = imgCraterLayer(vLocalPos, 44.0);
            float cr2 = imgFbm(vLocalPos * 165.0 + 5.7);
            base *= 1.0 + (0.11 * cr1 + 0.09 * (cr2 - 0.5)) * uCraterAmt;
          }
        }

        float ndl = dot(N, L);

        // 云影
        if (uHasClouds > 0.5 && uCloudShadow > 0.001) {
          vec2 off = normalize(uSunLocal.xz + vec2(1e-4)) * 0.010;
          float cs = texture2D(uClouds, vUv + off).r;
          base *= 1.0 - smoothstep(0.12, 0.62, cs) * uCloudShadow;
        }

        vec3 col = base * max(ndl, 0.0) * 1.22;
        col += base * 0.022;                                   // 极弱环境光

        // 海洋镜面高光
        if (uSpec > 0.01 && ocean > 0.01) {
          vec3 H = normalize(L + V);
          float sp = pow(max(dot(N, H), 0.0), 110.0);
          col += vec3(1.0, 0.97, 0.92) * sp * ocean * uSpec * 2.4;
        }

        // 城市灯光
        if (uHasNight > 0.5) {
          float dayMask = smoothstep(-0.06, 0.20, ndl);
          vec3 lights = texture2D(uNight, vUv).rgb;
          lights = max(lights - vec3(0.012, 0.016, 0.030), 0.0) * 2.6;
          col += lights * (1.0 - dayMask) * uNightBoost;
        }

        // 晨昏线暖色散射
        float ndlGeo = dot(Ng, L);
        float sunset = pow(1.0 - clamp(abs(ndlGeo) * 8.0, 0.0, 1.0), 8.0);
        col += vec3(1.0, 0.45, 0.18) * sunset * uSunset * (1.0 - ocean * 0.35);

        col = mix(col, col * uTintColor, uTint);
        gl_FragColor = vec4(col * uExposure, 1.0);
      }
    `;

    // ---------- 程序化行星（水/金/木/土/天/海） ----------
    const IMG_PROC_FRAG = `
      precision highp float;
      uniform vec3 uColA;
      uniform vec3 uColB;
      uniform vec3 uColC;
      uniform float uBand, uCraters, uSwirl, uPolar, uTime, uExposure;
      uniform vec3 uSunDir;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying vec3 vLocalPos;
      ${IMG_GLSL_NOISE}

      void main(){
        vec3 N = normalize(vNormalW);
        vec3 L = normalize(uSunDir);
        vec3 p = normalize(vLocalPos);
        float lat = p.y;

        vec3 col = uColA;
        if (uBand > 0.01) {
          float warp = (imgFbm(p * 3.4 + vec3(0.0, uTime * 0.02, 0.0)) - 0.5) * 0.55;
          float bands = sin((lat * 11.0 + warp * 3.2) * 3.14159);
          bands = 0.5 + 0.5 * bands;
          bands = smoothstep(0.15, 0.85, bands);
          col = mix(uColA, uColB, bands * uBand);
          float storm = smoothstep(0.62, 0.92, imgFbm(p * 6.0 + 3.1));
          col = mix(col, uColC, storm * 0.55 * uBand);
        }
        if (uCraters > 0.01) {
          float ridged = 1.0 - abs(imgFbm(p * 9.0) * 2.0 - 1.0);
          float craters = pow(ridged, 2.4);
          float fine = 1.0 - abs(imgNoise(p * 42.0) * 2.0 - 1.0);
          col *= 0.80 + 0.42 * craters + 0.14 * fine * uCraters;
        }
        if (uSwirl > 0.01) {
          float s = imgFbm(p * 5.0 + vec3(uTime * 0.015, 0.0, uTime * 0.01));
          col = mix(col, uColB, smoothstep(0.42, 0.78, s) * uSwirl);
        }
        if (uPolar > 0.01) {
          float cap = smoothstep(0.80, 0.94, abs(lat) + (imgFbm(p * 12.0) - 0.5) * 0.12);
          col = mix(col, vec3(0.94, 0.96, 0.99), cap * uPolar);
        }

        float ndl = dot(N, L);
        vec3 outc = col * max(ndl, 0.0) * 1.2 + col * 0.028;
        float sunset = pow(1.0 - clamp(abs(ndl) * 3.2, 0.0, 1.0), 6.0);
        outc += vec3(1.0, 0.5, 0.24) * sunset * 0.30;
        gl_FragColor = vec4(outc * uExposure, 1.0);
      }
    `;

    // ---------- 解析大气散射（背面壳 · 加色混合） ----------
    const IMG_ATMO_VERT = `
      varying vec3 vWorldPos;
      varying vec3 vNormalW;
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `;
    const IMG_ATMO_FRAG = `
      precision highp float;
      uniform vec3 uCenter;
      uniform float uPlanetR;
      uniform float uAtmoR;
      uniform vec3 uSunDir;
      uniform vec3 uColor;
      uniform float uStrength;
      uniform float uDensity;
      varying vec3 vWorldPos;
      varying vec3 vNormalW;

      void main(){
        vec3 ro = cameraPosition - uCenter;
        vec3 rd = normalize(vWorldPos - cameraPosition);

        float b = dot(ro, rd);
        float cAtm = dot(ro, ro) - uAtmoR * uAtmoR;
        float dAtm = b * b - cAtm;
        if (dAtm < 0.0) discard;
        float sq = sqrt(dAtm);
        float t0 = max(-b - sq, 0.0);
        float t1 = -b + sq;

        float cPl = dot(ro, ro) - uPlanetR * uPlanetR;
        float dPl = b * b - cPl;
        if (dPl > 0.0) {
          float tp = -b - sqrt(dPl);
          if (tp > 0.0) t1 = min(t1, tp);
        }
        if (t1 <= t0) discard;

        const int STEPS = 12;
        float ds = (t1 - t0) / float(STEPS);
        float H = uPlanetR * 0.055;
        vec3 sum = vec3(0.0);
        float mu = dot(rd, normalize(uSunDir));
        float phase = 0.75 * (1.0 + mu * mu);

        for (int i = 0; i < STEPS; i++) {
          float t = t0 + ds * (float(i) + 0.5);
          vec3 p = ro + rd * t;
          float h = length(p) - uPlanetR;
          if (h < 0.0) continue;
          float dens = exp(-h / H) * ds / uPlanetR;
          float sunAlt = dot(normalize(p), normalize(uSunDir));
          float lit = smoothstep(-0.22, 0.30, sunAlt);
          vec3 tint = mix(vec3(0.30, 0.52, 1.0), vec3(0.72, 0.86, 1.0), clamp(sunAlt * 0.5 + 0.5, 0.0, 1.0));
          sum += tint * dens * lit;
        }

        float alpha = 1.0 - exp(-dot(sum, vec3(0.333)) * uDensity * uStrength);
        vec3 col = sum / max(dot(sum, vec3(0.333)), 1e-4) * uColor;
        gl_FragColor = vec4(col * alpha * uStrength * phase * 3.2, alpha);
      }
    `;

    // ---------- 云层 ----------
    const IMG_CLOUD_FRAG = `
      precision highp float;
      uniform sampler2D uClouds;
      uniform float uHasClouds, uOpacity, uTime, uExposure;
      uniform vec3 uSunDir;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      void main(){
        if (uHasClouds < 0.5) discard;
        float c = texture2D(uClouds, vUv).r;
        float a = smoothstep(0.16, 0.62, c);
        if (a < 0.008) discard;
        vec3 N = normalize(vNormalW);
        vec3 L = normalize(uSunDir);
        float ndl = dot(N, L);
        float lit = smoothstep(-0.16, 0.34, ndl);
        vec3 col = mix(vec3(0.05, 0.07, 0.13), vec3(1.02, 1.01, 1.0), lit);
        float rim = pow(1.0 - clamp(abs(ndl) * 2.2, 0.0, 1.0), 5.0);
        col += vec3(1.0, 0.52, 0.26) * rim * 0.55;
        gl_FragColor = vec4(col * uExposure, a * uOpacity * (0.30 + 0.70 * lit));
      }
    `;

    // ---------- 土星环 ----------
    const IMG_RING_FRAG = `
      precision highp float;
      uniform vec3 uSunDir;
      uniform float uInner, uOuter, uExposure;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      ${IMG_GLSL_NOISE}
      void main(){
        float t = vUv.x;
        float bands = 0.62
          + 0.20 * sin(t * 46.0)
          + 0.12 * sin(t * 121.0 + 1.7)
          + 0.08 * sin(t * 233.0 + 0.4);
        bands *= smoothstep(0.0, 0.05, t) * (1.0 - smoothstep(0.93, 1.0, t));
        float cassini = 1.0 - 0.85 * exp(-pow((t - 0.62) / 0.030, 2.0));
        float alpha = clamp(bands, 0.0, 1.0) * 0.72 * cassini;
        if (alpha < 0.01) discard;
        vec3 col = mix(vec3(0.72, 0.66, 0.52), vec3(0.96, 0.93, 0.85), bands);
        gl_FragColor = vec4(col * uExposure, alpha);
      }
    `;
    const IMG_RING_VERT = `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main(){
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `;

    // ---------- 星点 ----------
    const IMG_STAR_VERT = `
      attribute float aSize;
      attribute vec3 aColor;
      varying vec3 vColor;
      uniform float uPixelRatio;
      uniform float uTime;
      void main(){
        vColor = aColor;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float tw = 0.86 + 0.14 * sin(uTime * 1.7 + position.x * 0.11 + position.y * 0.07);
        gl_PointSize = aSize * uPixelRatio * tw;
        gl_Position = projectionMatrix * mv;
      }
    `;
    const IMG_STAR_FRAG = `
      precision highp float;
      varying vec3 vColor;
      void main(){
        vec2 d = gl_PointCoord - vec2(0.5);
        float r = dot(d, d) * 4.0;
        float a = exp(-r * 3.2);
        if (a < 0.01) discard;
        gl_FragColor = vec4(vColor * a, a);
      }
    `;

    // =========================================================================
    // 运行时状态
    // =========================================================================
    let imager = null;
    let imagerPrevStarOpacity = 0.9;
    let imagerEntered = false;

    function imgTexture(key, onLoad) {
      const data = typeof IMAGER_TEXTURES !== 'undefined' ? IMAGER_TEXTURES[key] : null;
      if (!data) { onLoad && onLoad(null); return null; }
      const tex = new THREE.TextureLoader().load(data, (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        onLoad && onLoad(t);
      });
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      return tex;
    }

    function imgBookTexture(key) {
      const data = typeof BOOK_TEXTURES !== 'undefined' && BOOK_TEXTURES ? BOOK_TEXTURES[key] : null;
      if (!data) return null;
      const tex = new THREE.TextureLoader().load(data);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      return tex;
    }

    function imgLatLonToVec3(lat, lon, radius) {
      const phi = THREE.MathUtils.degToRad(lon + 180);
      const theta = THREE.MathUtils.degToRad(90 - lat);
      return new THREE.Vector3(
        -Math.cos(phi) * Math.sin(theta),
        Math.cos(theta),
        Math.sin(phi) * Math.sin(theta)
      ).multiplyScalar(radius);
    }

    function imgMakeNebulaTexture(seed, hueA, hueB) {
      const size = 256;
      const cv = document.createElement('canvas');
      cv.width = cv.height = size;
      const ctx = cv.getContext('2d');
      const img = ctx.createImageData(size, size);
      const rnd = (n) => { const x = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453; return x - Math.floor(x); };
      const noise = (x, y) => {
        const xi = Math.floor(x), yi = Math.floor(y);
        const xf = x - xi, yf = y - yi;
        const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
        const n00 = rnd(xi * 57 + yi * 131), n10 = rnd((xi + 1) * 57 + yi * 131);
        const n01 = rnd(xi * 57 + (yi + 1) * 131), n11 = rnd((xi + 1) * 57 + (yi + 1) * 131);
        return (n00 * (1 - u) + n10 * u) * (1 - v) + (n01 * (1 - u) + n11 * u) * v;
      };
      const ca = new THREE.Color(hueA), cb = new THREE.Color(hueB);
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const nx = x / size, ny = y / size;
          let f = 0, amp = 0.5, fr = 3.2;
          for (let o = 0; o < 5; o++) { f += amp * noise(nx * fr, ny * fr); amp *= 0.52; fr *= 2.07; }
          const dx = nx - 0.5, dy = ny - 0.5;
          const radial = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) * 2.05);
          const dens = Math.pow(Math.max(0, f - 0.30) / 0.70, 2.1) * radial;
          const t = Math.min(1, dens * 2.2);
          const i = (y * size + x) * 4;
          img.data[i] = (ca.r * (1 - t) + cb.r * t) * 255;
          img.data[i + 1] = (ca.g * (1 - t) + cb.g * t) * 255;
          img.data[i + 2] = (ca.b * (1 - t) + cb.b * t) * 255;
          img.data[i + 3] = Math.min(255, dens * 255 * 1.5);
        }
      }
      ctx.putImageData(img, 0, 0);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    }

    function imgMakeGlowTexture(inner, outer, power) {
      const size = 128;
      const cv = document.createElement('canvas');
      cv.width = cv.height = size;
      const ctx = cv.getContext('2d');
      const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      g.addColorStop(0, inner);
      g.addColorStop(0.35, outer);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
      ctx.fill();
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      void power;
      return tex;
    }

    // =========================================================================
    // 场景构建
    // =========================================================================
    function buildImagerScene() {
      const group = scaleGroups.L0I;
      const root = new THREE.Group();
      group.add(root);

      const sunDir = IMG_SUN_DIR.clone();
      const state0 = {
        group, root,
        sunDir,
        sunLocal: new THREE.Vector3(),
        bodies: {},
        moonPivot: null,
        earthSpin: 0,
        moonAngle: 0.9,
        freezeMoon: false,
        lockSpin: false,
        layers: { clouds: true, atmo: true, lights: true, nebula: true, orbit: true, flare: true, warm: true },
        preset: 'global',
        tween: null,
        queue: [],
        focus: 'earth',
        landmark: null,
        clockBase: Date.now(),
        skyGroup: null,
        flareGroup: null,
        labels: []
      };

      // ---- 天空：星点 + 星云（跟随相机，等效无限远） ----
      const sky = new THREE.Group();
      root.add(sky);
      state0.skyGroup = sky;

      const starCount = 11000;
      const sGeo = new THREE.BufferGeometry();
      const sPos = new Float32Array(starCount * 3);
      const sCol = new Float32Array(starCount * 3);
      const sSize = new Float32Array(starCount);
      const palette = [
        new THREE.Color(0xaec8ff), new THREE.Color(0xffffff), new THREE.Color(0xfff2d8),
        new THREE.Color(0xffd0a8), new THREE.Color(0xd8e6ff), new THREE.Color(0xffc4c4)
      ];
      for (let i = 0; i < starCount; i++) {
        const r = 1500 + Math.random() * 420;
        const th = Math.random() * Math.PI * 2;
        const ph = Math.acos(2 * Math.random() - 1);
        sPos[i * 3] = r * Math.sin(ph) * Math.cos(th);
        sPos[i * 3 + 1] = r * Math.cos(ph);
        sPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
        const c = palette[(Math.random() * palette.length) | 0];
        const b = 0.35 + Math.pow(Math.random(), 2.2) * 0.9;
        sCol[i * 3] = c.r * b; sCol[i * 3 + 1] = c.g * b; sCol[i * 3 + 2] = c.b * b;
        sSize[i] = 0.9 + Math.pow(Math.random(), 3.4) * 4.2;
      }
      sGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
      sGeo.setAttribute('aColor', new THREE.BufferAttribute(sCol, 3));
      sGeo.setAttribute('aSize', new THREE.BufferAttribute(sSize, 1));
      const starMat = new THREE.ShaderMaterial({
        vertexShader: IMG_STAR_VERT,
        fragmentShader: IMG_STAR_FRAG,
        uniforms: {
          uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
          uTime: { value: 0 }
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      sky.add(new THREE.Points(sGeo, starMat));
      state0.starMat = starMat;

      // 星云层
      const nebulaGroup = new THREE.Group();
      sky.add(nebulaGroup);
      state0.nebulaGroup = nebulaGroup;
      const nebSpecs = [
        { seed: 3.1, a: '#3b2a63', b: '#8f4b7a', s: 2400, p: [820, 260, -1180], o: 0.52 },
        { seed: 7.7, a: '#123a55', b: '#2f7fa8', s: 2000, p: [-1080, -320, 760], o: 0.40 },
        { seed: 12.3, a: '#2a1f3f', b: '#5b4a8a', s: 2600, p: [120, -520, 1320], o: 0.34 }
      ];
      for (const spec of nebSpecs) {
        const tex = imgMakeNebulaTexture(spec.seed, spec.a, spec.b);
        const spr = new THREE.Sprite(new THREE.SpriteMaterial({
          map: tex, transparent: true, depthWrite: false, depthTest: false,
          blending: THREE.AdditiveBlending, opacity: spec.o
        }));
        spr.position.set(...spec.p);
        spr.scale.set(spec.s, spec.s, 1);
        nebulaGroup.add(spr);
      }

      // ---- 太阳（贴在天空上，随视角恒定方向） ----
      const sunGroup = new THREE.Group();
      sky.add(sunGroup);
      state0.sunGroup = sunGroup;
      const sunPos = sunDir.clone().multiplyScalar(1350);
      const coreSpr = new THREE.Sprite(new THREE.SpriteMaterial({
        map: imgMakeGlowTexture('rgba(255,255,255,1)', 'rgba(255,240,205,0.85)', 1),
        transparent: true, depthWrite: false, depthTest: false,
        blending: THREE.AdditiveBlending, opacity: 1
      }));
      coreSpr.position.copy(sunPos);
      coreSpr.scale.setScalar(320);
      sunGroup.add(coreSpr);
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({
        map: imgMakeGlowTexture('rgba(255,238,205,0.55)', 'rgba(255,190,120,0.16)', 1),
        transparent: true, depthWrite: false, depthTest: false,
        blending: THREE.AdditiveBlending, opacity: 1
      }));
      halo.position.copy(sunPos);
      halo.scale.setScalar(1250);
      sunGroup.add(halo);
      const streak = new THREE.Sprite(new THREE.SpriteMaterial({
        map: imgMakeGlowTexture('rgba(255,250,235,0.9)', 'rgba(180,220,255,0.22)', 1),
        transparent: true, depthWrite: false, depthTest: false,
        blending: THREE.AdditiveBlending, opacity: 0.5
      }));
      streak.position.copy(sunPos);
      streak.scale.set(2600, 46, 1);
      sunGroup.add(streak);
      state0.flareGroup = sunGroup;
      state0.flare = { core: coreSpr, halo, streak };

      // ---- 地球 ----
      const earthGroup = new THREE.Group();
      root.add(earthGroup);

      const earthUniforms = {
        uDay: { value: null }, uNight: { value: null }, uClouds: { value: null },
        uHasDay: { value: 0 }, uHasNight: { value: 0 }, uHasClouds: { value: 0 },
        uBump: { value: 0.85 }, uDetail: { value: 1.0 }, uClose: { value: 0 },
        uSpec: { value: 1.0 }, uNightBoost: { value: 1.0 }, uTint: { value: 0 },
        uTintColor: { value: new THREE.Color(0xffffff) },
        uCloudShadow: { value: 0.42 }, uExposure: { value: 1.0 }, uSunset: { value: 0.12 },
        uTexFade: { value: 0.0 }, uCraterAmt: { value: 0.0 },
        uSunDir: { value: sunDir }, uSunLocal: { value: new THREE.Vector3(1, 0, 0) },
        uTime: { value: 0 }
      };
      const earthGeo = new THREE.SphereGeometry(IMG_EARTH_R, 192, 128);
      const earthMesh = new THREE.Mesh(earthGeo, new THREE.ShaderMaterial({
        vertexShader: IMG_SURFACE_VERT, fragmentShader: IMG_SURFACE_FRAG, uniforms: earthUniforms
      }));
      earthMesh.userData.imgBody = 'earth';
      earthGroup.add(earthMesh);

      const cloudMat = new THREE.ShaderMaterial({
        vertexShader: IMG_SURFACE_VERT, fragmentShader: IMG_CLOUD_FRAG,
        uniforms: {
          uClouds: { value: null }, uHasClouds: { value: 0 }, uOpacity: { value: 0.94 },
          uTime: { value: 0 }, uExposure: { value: 1.0 }, uSunDir: { value: sunDir }
        },
        transparent: true, depthWrite: false, side: THREE.FrontSide
      });
      const cloudMesh = new THREE.Mesh(new THREE.SphereGeometry(IMG_EARTH_R * 1.006, 128, 72), cloudMat);
      cloudMesh.renderOrder = 2;
      earthGroup.add(cloudMesh);

      const atmoMat = new THREE.ShaderMaterial({
        vertexShader: IMG_ATMO_VERT, fragmentShader: IMG_ATMO_FRAG,
        uniforms: {
          uCenter: { value: new THREE.Vector3(0, 0, 0) },
          uPlanetR: { value: IMG_EARTH_R },
          uAtmoR: { value: IMG_EARTH_R * 1.085 },
          uSunDir: { value: sunDir },
          uColor: { value: new THREE.Color(0x63a6ff) },
          uStrength: { value: 1.0 },
          uDensity: { value: 1.0 }
        },
        transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending
      });
      const atmoMesh = new THREE.Mesh(new THREE.SphereGeometry(IMG_EARTH_R * 1.085, 96, 64), atmoMat);
      atmoMesh.renderOrder = 1;
      earthGroup.add(atmoMesh);

      // 内层薄雾（贴合地表边缘）
      const hazeMat = new THREE.ShaderMaterial({
        vertexShader: IMG_ATMO_VERT,
        fragmentShader: `
          precision highp float;
          uniform vec3 uSunDir; uniform vec3 uColor; uniform float uStrength;
          varying vec3 vWorldPos; varying vec3 vNormalW;
          void main(){
            vec3 N = normalize(vNormalW);
            vec3 V = normalize(cameraPosition - vWorldPos);
            vec3 L = normalize(uSunDir);
            float rim = pow(clamp(1.0 - abs(dot(N, V)), 0.0, 1.0), 2.6);
            float lit = smoothstep(-0.30, 0.55, dot(N, L));
            float a = rim * (0.10 + 0.90 * lit) * uStrength;
            gl_FragColor = vec4(uColor * a * 1.4, a);
          }
        `,
        uniforms: {
          uSunDir: { value: sunDir },
          uColor: { value: new THREE.Color(0x6fb2ff) },
          uStrength: { value: 0.85 }
        },
        transparent: true, depthWrite: false, side: THREE.FrontSide, blending: THREE.AdditiveBlending
      });
      const hazeMesh = new THREE.Mesh(new THREE.SphereGeometry(IMG_EARTH_R * 1.002, 128, 72), hazeMat);
      hazeMesh.renderOrder = 3;
      earthGroup.add(hazeMesh);

      state0.bodies.earth = {
        id: 'earth', group: earthGroup, mesh: earthMesh, uniforms: earthUniforms,
        cloudMesh, cloudMat, atmoMesh, atmoMat, hazeMesh, hazeMat,
        r: IMG_EARTH_R, spin: 0.010, tilt: 0.409, kind: 'surface'
      };

      // 地球贴图
      imgTexture('imager_earth_day', (t) => {
        if (!t) return;
        earthUniforms.uDay.value = t; earthUniforms.uHasDay.value = 1;
      });
      imgTexture('imager_earth_night', (t) => {
        if (!t) return;
        earthUniforms.uNight.value = t; earthUniforms.uHasNight.value = 1;
      });
      imgTexture('imager_earth_clouds', (t) => {
        if (!t) return;
        earthUniforms.uClouds.value = t; earthUniforms.uHasClouds.value = 1;
        cloudMat.uniforms.uClouds.value = t; cloudMat.uniforms.uHasClouds.value = 1;
      });

      // ---- 月球（绕地球） ----
      const moonPivot = new THREE.Group();
      moonPivot.rotation.x = THREE.MathUtils.degToRad(5.1);
      root.add(moonPivot);
      state0.moonPivot = moonPivot;

      const moonUniforms = {
        uDay: { value: null }, uNight: { value: null }, uClouds: { value: null },
        uHasDay: { value: 0 }, uHasNight: { value: 0 }, uHasClouds: { value: 0 },
        uBump: { value: 0.95 }, uDetail: { value: 1.0 }, uClose: { value: 0 },
        uSpec: { value: 0 }, uNightBoost: { value: 0 }, uTint: { value: 0.10 },
        uTintColor: { value: new THREE.Color(0xf2ece4) },
        uCloudShadow: { value: 0 }, uExposure: { value: 1.06 }, uSunset: { value: 0.10 },
        uTexFade: { value: 0.86 }, uCraterAmt: { value: 1.0 },
        uSunDir: { value: sunDir }, uSunLocal: { value: new THREE.Vector3(1, 0, 0) },
        uTime: { value: 0 }
      };
      const moonMesh = new THREE.Mesh(
        new THREE.SphereGeometry(IMG_MOON_R, 160, 96),
        new THREE.ShaderMaterial({ vertexShader: IMG_SURFACE_VERT, fragmentShader: IMG_SURFACE_FRAG, uniforms: moonUniforms })
      );
      moonMesh.position.set(IMG_MOON_DIST, 0, 0);
      moonMesh.userData.imgBody = 'moon';
      moonPivot.add(moonMesh);
      imgTexture('imager_moon', (t) => {
        if (!t) return;
        moonUniforms.uDay.value = t; moonUniforms.uHasDay.value = 1;
      });
      state0.bodies.moon = {
        id: 'moon', group: moonPivot, mesh: moonMesh, uniforms: moonUniforms,
        r: IMG_MOON_R, spin: 0.0, kind: 'surface', parent: 'earth'
      };

      // 月球轨道线
      const orbitGeo = new THREE.RingGeometry(IMG_MOON_DIST - 0.16, IMG_MOON_DIST + 0.16, 256);
      orbitGeo.rotateX(-Math.PI / 2);
      const orbitLine = new THREE.Mesh(orbitGeo, new THREE.MeshBasicMaterial({
        color: 0x4a86c8, side: THREE.DoubleSide, transparent: true, opacity: 0.18, depthWrite: false
      }));
      orbitLine.rotation.x = THREE.MathUtils.degToRad(5.1);
      root.add(orbitLine);
      state0.orbitLine = orbitLine;

      // ---- 其余行星 ----
      const procSpecs = {
        mercury: { colA: 0x8b8681, colB: 0x6d6863, colC: 0x9d9791, band: 0, craters: 1.0, swirl: 0, polar: 0, atmo: null },
        venus:   { colA: 0xd8b273, colB: 0xf0dcae, colC: 0xc79a55, band: 0.25, craters: 0, swirl: 0.85, polar: 0, atmo: 0xe8cf9a },
        jupiter: { colA: 0xbd8f66, colB: 0xe8d6b6, colC: 0xa8674a, band: 1.0, craters: 0, swirl: 0.32, polar: 0.08, atmo: 0xd9c2a0 },
        saturn:  { colA: 0xc9b184, colB: 0xeadcb4, colC: 0xa89060, band: 0.72, craters: 0, swirl: 0.16, polar: 0.06, atmo: 0xd8c8a4 },
        uranus:  { colA: 0x8fd3e0, colB: 0xb6e8f0, colC: 0x7cc2d2, band: 0.20, craters: 0, swirl: 0.10, polar: 0.12, atmo: 0x9fe0ee },
        neptune: { colA: 0x3c5cc4, colB: 0x5f83e0, colC: 0x2f4aa8, band: 0.26, craters: 0, swirl: 0.22, polar: 0.05, atmo: 0x6f92ee }
      };

      for (const p of IMG_PLANETS) {
        if (p.id === 'earth') continue;

        // 火星：使用真实影像贴图 + 稀薄尘霾大气
        if (p.id === 'mars') {
          const g = new THREE.Group();
          g.position.set(...p.pos);
          root.add(g);
          const mu = {
            uDay: { value: null }, uNight: { value: null }, uClouds: { value: null },
            uHasDay: { value: 0 }, uHasNight: { value: 0 }, uHasClouds: { value: 0 },
            uBump: { value: 1.1 }, uDetail: { value: 1.0 }, uClose: { value: 0 },
            uSpec: { value: 0 }, uNightBoost: { value: 0 }, uTint: { value: 0.06 },
            uTintColor: { value: new THREE.Color(0xffe2cf) },
            uCloudShadow: { value: 0 }, uExposure: { value: 1.04 }, uSunset: { value: 0.30 },
            uTexFade: { value: 0.45 }, uCraterAmt: { value: 0.30 },
            uSunDir: { value: sunDir }, uSunLocal: { value: new THREE.Vector3(1, 0, 0) },
            uTime: { value: 0 }
          };
          const mesh = new THREE.Mesh(
            new THREE.SphereGeometry(p.r, 144, 88),
            new THREE.ShaderMaterial({ vertexShader: IMG_SURFACE_VERT, fragmentShader: IMG_SURFACE_FRAG, uniforms: mu })
          );
          mesh.userData.imgBody = 'mars';
          g.add(mesh);
          imgTexture('imager_mars', (t) => {
            if (!t) return;
            mu.uDay.value = t; mu.uHasDay.value = 1;
          });
          const dustMat = new THREE.ShaderMaterial({
            vertexShader: IMG_ATMO_VERT, fragmentShader: IMG_ATMO_FRAG,
            uniforms: {
              uCenter: { value: new THREE.Vector3(0, 0, 0) },
              uPlanetR: { value: p.r }, uAtmoR: { value: p.r * 1.035 },
              uSunDir: { value: sunDir }, uColor: { value: new THREE.Color(0xd9a37a) },
              uStrength: { value: 0.42 }, uDensity: { value: 0.7 }
            },
            transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending
          });
          const dust = new THREE.Mesh(new THREE.SphereGeometry(p.r * 1.035, 64, 40), dustMat);
          g.add(dust);
          state0.bodies.mars = {
            id: 'mars', group: g, mesh, uniforms: mu, atmo: dust, r: p.r,
            spin: 0.0075, kind: 'surface', color: p.color, name: p.name
          };
          continue;
        }

        const spec = procSpecs[p.id];
        if (!spec) continue;
        const g = new THREE.Group();
        g.position.set(...p.pos);
        root.add(g);
        const uniforms = {
          uColA: { value: new THREE.Color(spec.colA) },
          uColB: { value: new THREE.Color(spec.colB) },
          uColC: { value: new THREE.Color(spec.colC) },
          uBand: { value: spec.band },
          uCraters: { value: spec.craters },
          uSwirl: { value: spec.swirl },
          uPolar: { value: spec.polar },
          uTime: { value: 0 },
          uExposure: { value: 1.0 },
          uSunDir: { value: sunDir }
        };
        const mesh = new THREE.Mesh(
          new THREE.SphereGeometry(p.r, p.id === 'jupiter' || p.id === 'saturn' ? 128 : 80, p.id === 'jupiter' || p.id === 'saturn' ? 80 : 48),
          new THREE.ShaderMaterial({ vertexShader: IMG_SURFACE_VERT, fragmentShader: IMG_PROC_FRAG, uniforms })
        );
        mesh.userData.imgBody = p.id;
        g.add(mesh);

        let atmo = null;
        if (spec.atmo) {
          const am = new THREE.ShaderMaterial({
            vertexShader: IMG_ATMO_VERT, fragmentShader: IMG_ATMO_FRAG,
            uniforms: {
              uCenter: { value: new THREE.Vector3(0, 0, 0) },
              uPlanetR: { value: p.r },
              uAtmoR: { value: p.r * 1.05 },
              uSunDir: { value: sunDir },
              uColor: { value: new THREE.Color(spec.atmo) },
              uStrength: { value: 0.55 },
              uDensity: { value: 0.8 }
            },
            transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending
          });
          atmo = new THREE.Mesh(new THREE.SphereGeometry(p.r * 1.05, 64, 40), am);
          g.add(atmo);
        }

        if (p.id === 'saturn') {
          const ringGeo = new THREE.RingGeometry(p.r * 1.34, p.r * 2.28, 220, 1);
          const pos = ringGeo.attributes.position;
          const uv = ringGeo.attributes.uv;
          for (let i = 0; i < pos.count; i++) {
            const v = new THREE.Vector3().fromBufferAttribute(pos, i);
            const t = (v.length() - p.r * 1.34) / (p.r * 2.28 - p.r * 1.34);
            uv.setXY(i, t, 0.5);
          }
          const ring = new THREE.Mesh(ringGeo, new THREE.ShaderMaterial({
            vertexShader: IMG_RING_VERT, fragmentShader: IMG_RING_FRAG,
            uniforms: {
              uSunDir: { value: sunDir }, uInner: { value: p.r * 1.34 },
              uOuter: { value: p.r * 2.28 }, uExposure: { value: 1.0 }
            },
            transparent: true, depthWrite: false, side: THREE.DoubleSide
          }));
          ring.rotation.x = Math.PI / 2 - 0.42;
          g.add(ring);
          state0.bodies.saturnRing = ring;
        }

        state0.bodies[p.id] = {
          id: p.id, group: g, mesh, uniforms, atmo, r: p.r, spin: 0.006, kind: 'proc',
          color: p.color, name: p.name
        };
      }

      // ---- 星空：隐藏全局点云，避免与影像台星空叠影 ----
      state0.ready = true;
      return state0;
    }

    // =========================================================================
    // 机位系统
    // =========================================================================
    function imgMoonWorldPos(target) {
      if (!imager) return target.set(IMG_MOON_DIST, 0, 0);
      const m = imager.bodies.moon.mesh;
      m.updateWorldMatrix(true, false);
      return m.getWorldPosition(target);
    }

    function imgEarthWorldPos(target) {
      if (!imager) return target.set(0, 0, 0);
      imager.bodies.earth.mesh.updateWorldMatrix(true, false);
      return imager.bodies.earth.mesh.getWorldPosition(target);
    }

    function imgSurfaceNormalFrom(camPos, center, radius) {
      return camPos.clone().sub(center).normalize().multiplyScalar(radius);
    }

    // 计算某个机位预设的 { pos, look, fov }
    function imgPresetPose(key, opt) {
      const fov = opt && opt.fov ? opt.fov : 50;
      const earth = imgEarthWorldPos(new THREE.Vector3());
      const moon = imgMoonWorldPos(new THREE.Vector3());
      const R = IMG_EARTH_R;
      const mR = IMG_MOON_R;

      if (key === 'global') {
        const dir = new THREE.Vector3(0.12, 0.30, 1).normalize();
        return { pos: dir.multiplyScalar(R * 3.35), look: earth.clone(), fov: 50, up: new THREE.Vector3(0, 1, 0) };
      }
      if (key === 'globalFar') {
        const dir = new THREE.Vector3(-0.2, 0.42, 1).normalize();
        return { pos: dir.multiplyScalar(R * 4.6), look: earth.clone(), fov: 46, up: new THREE.Vector3(0, 1, 0) };
      }
      if (key === 'fromMoon' || key === 'moonOrbit' || key === 'moonSurface') {
        // 站在月面某点：以当地竖直为相机 up，按「地平线落点」反解视轴俯角
        const cfg = key === 'fromMoon'
          ? { angle: 86, altR: 0.030, horizonPct: 0.45, fov: 78 }
          : key === 'moonOrbit'
            ? { angle: 83, altR: 0.045, horizonPct: 0.38, fov: 76 }
            : { angle: 88, altR: 0.012, horizonPct: 0.35, fov: 72 };

        const toEarth = earth.clone().sub(moon).normalize();
        const worldUp = new THREE.Vector3(0, 1, 0);
        let tangent = new THREE.Vector3().crossVectors(toEarth, worldUp);
        if (tangent.lengthSq() < 1e-6) tangent.set(1, 0, 0);
        tangent.normalize();

        const a = THREE.MathUtils.degToRad(cfg.angle);
        // 选择朝向太阳的一侧，避免把机位放到月夜面
        let n = toEarth.clone().multiplyScalar(Math.cos(a))
          .add(tangent.clone().multiplyScalar(Math.sin(a))).normalize();
        if (n.dot(IMG_SUN_DIR) < 0.05) {
          n = toEarth.clone().multiplyScalar(Math.cos(a))
            .add(tangent.clone().multiplyScalar(-Math.sin(a))).normalize();
        }
        const alt = mR * cfg.altR;
        const camPos = moon.clone().add(n.clone().multiplyScalar(mR + alt));

        const e = earth.clone().sub(camPos).normalize();
        const up = n.clone();
        const eh = e.clone().sub(up.clone().multiplyScalar(e.dot(up)));
        if (eh.lengthSq() < 1e-8) eh.copy(tangent);
        eh.normalize();

        const dip = Math.acos(THREE.MathUtils.clamp(mR / (mR + alt), -1, 1));
        const halfFov = THREE.MathUtils.degToRad(cfg.fov) * 0.5;
        // 地平线相对视轴的角偏移（正 = 在地平线以上）
        const delta = Math.atan(Math.tan(halfFov) * (1 - 2 * cfg.horizonPct));
        const pitch = -dip - delta;
        const viewDir = eh.clone().multiplyScalar(Math.cos(pitch))
          .add(up.clone().multiplyScalar(Math.sin(pitch))).normalize();

        const lookDist = Math.max(mR * 0.09, alt * 4.0);
        const look = camPos.clone().add(viewDir.multiplyScalar(lookDist));
        return { pos: camPos, look, fov: cfg.fov, up: up.clone() };
      }
      if (key === 'mars' || key === 'mercury' || key === 'venus' || key === 'jupiter' || key === 'saturn' || key === 'uranus' || key === 'neptune') {
        const b = imager.bodies[key];
        const c = b.group.position.clone();
        const d = b.r * (key === 'saturn' ? 4.6 : 3.5);
        const dir = new THREE.Vector3(0.25, 0.22, 1).normalize();
        return { pos: c.clone().add(dir.multiplyScalar(d)), look: c.clone(), fov: 50, up: new THREE.Vector3(0, 1, 0) };
      }
      return imgPresetPose('global');
    }

    // 选一个当前处于白昼侧的地标，保证俯冲后地表被照亮
    function imgBestLandmark() {
      const earthMesh = imager.bodies.earth.mesh;
      let best = IMG_LANDMARKS[0], bestScore = -2;
      for (const lm of IMG_LANDMARKS) {
        const local = imgLatLonToVec3(lm.lat, lm.lon, 1);
        const world = local.clone().applyQuaternion(earthMesh.quaternion).normalize();
        const score = world.dot(IMG_SUN_DIR);
        if (score > bestScore) { bestScore = score; best = lm; }
      }
      return best;
    }

    function nowMs() { return (typeof performance !== 'undefined' ? performance.now() : Date.now()); }
    function imgEaseInOut(p) { return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2; }
    function imgSmooth(v, a, b) {
      const t = THREE.MathUtils.clamp((v - a) / (b - a), 0, 1);
      return t * t * (3 - 2 * t);
    }

    // 地表法向（随地球自转变化；俯冲期间自转锁定）
    function imgLandmarkNormal(lm) {
      const local = imgLatLonToVec3(lm.lat, lm.lon, 1);
      return local.applyQuaternion(imager.bodies.earth.mesh.quaternion).normalize();
    }
    function imgLocalNorth(n) {
      const east = new THREE.Vector3(0, 1, 0).cross(n);
      if (east.lengthSq() < 1e-8) east.set(1, 0, 0);
      east.normalize();
      return new THREE.Vector3().crossVectors(n, east).normalize();
    }
    function imgLocalEast(n) {
      const e = new THREE.Vector3(0, 1, 0).cross(n);
      if (e.lengthSq() < 1e-8) e.set(1, 0, 0);
      return e.normalize();
    }

    // 地标上空的悬停机位：正对地标、北向上
    function imgHoldPose(lm) {
      const earth = imgEarthWorldPos(new THREE.Vector3());
      const R = IMG_EARTH_R;
      const n = imgLandmarkNormal(lm);
      return {
        pos: earth.clone().add(n.clone().multiplyScalar(R * 1.62)),
        look: earth.clone().add(n.clone().multiplyScalar(R)),
        fov: 50, up: imgLocalNorth(n)
      };
    }
    // 地标正上方、指定高度的机位
    function imgNadirPose(lm, alt, fov) {
      const earth = imgEarthWorldPos(new THREE.Vector3());
      const R = IMG_EARTH_R;
      const n = imgLandmarkNormal(lm);
      return {
        pos: earth.clone().add(n.clone().multiplyScalar(R + alt)),
        look: earth.clone().add(n.clone().multiplyScalar(R)),
        fov, up: imgLocalNorth(n)
      };
    }

    // 让 3D 视角覆盖的地面宽度与影像层一致（Web Mercator）
    function imgGroundWidthForZoom(z, lat) {
      const w = window.innerWidth || 1280;
      return w * 156543.03392 * Math.cos(lat * Math.PI / 180) / Math.pow(2, z);
    }
    function imgMatchZoom(alt, fov, lat) {
      const w = window.innerWidth || 1280, h = window.innerHeight || 720;
      const widthM = 2 * alt * IMG_KM_PER_UNIT * 1000 * Math.tan(THREE.MathUtils.degToRad(fov) / 2) * (w / h);
      const mpp = widthM / w;
      return THREE.MathUtils.clamp(
        Math.log2(156543.03392 * Math.cos(lat * Math.PI / 180) / mpp), IMG_MAP_MIN_Z + 0.3, IMG_MAP_MAX_Z);
    }
    function imgAltForZoom(z, fov, lat) {
      const widthM = imgGroundWidthForZoom(z, lat);
      return widthM / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2)) / 1000 / IMG_KM_PER_UNIT;
    }
    function imgTargetZoom(lm) {
      return { '城市': 15.6, '景区': 14.6, '古迹': 16.0, '地貌': 12.8 }[lm.type] || 14.5;
    }

    function imgFlyTo(pose, dur, arc) {
      if (!imager) return;
      const from = {
        pos: camera.position.clone(),
        look: controls.target.clone(),
        fov: camera.fov,
        up: camera.up.clone()
      };
      imager.tween = {
        t: 0,
        startedAt: (typeof performance !== 'undefined' ? performance.now() : Date.now()),
        dur: Math.max(0.2, dur || 1.9),
        from, to: { pos: pose.pos.clone(), look: pose.look.clone(), fov: pose.fov || 50, up: (pose.up || new THREE.Vector3(0, 1, 0)).clone() },
        arc: arc === undefined ? 0.18 : arc
      };
    }

    function imgFlyChain(list) {
      imager.queue = list.slice();
      imgAdvanceQueue();
    }

    function imgAdvanceQueue() {
      if (!imager || !imager.queue.length) return;
      const step = imager.queue.shift();
      imager.pending = step;
      if (typeof step.action === 'function') { step.action(); return; }
      imgFlyTo(step.pose, step.dur, step.arc);
    }

    function imgApplyPose(pose, fov) {
      camera.position.copy(pose.pos);
      controls.target.copy(pose.look);
      if (pose.up) camera.up.copy(pose.up); else camera.up.set(0, 1, 0);
      if (fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
      camera.lookAt(controls.target);
    }

    // =========================================================================
    // 预设 / 交互
    // =========================================================================
    const IMG_PRESET_META = {
      global:     { title: '全球影像', caption: '地球 · 蓝色家园', focus: 'earth', spin: true },
      globalFar:  { title: '全球影像', caption: '', focus: 'earth', spin: true },
      fromMoon:   { title: '月球轨道', caption: '从月球看地球', focus: 'earth', spin: false, freeze: true },
      moonOrbit:  { title: '月球轨道', caption: '', focus: 'earth', spin: false, freeze: true },
      moonSurface:{ title: '月球地表', caption: '', focus: 'earth', spin: false, freeze: true },
      mars:       { title: '近看火星', caption: '火星 · 红色荒原', focus: 'mars', spin: true },
      landmark:   { title: '三维地形', caption: '', focus: 'earth', spin: false }
    };

    function imgGotoPreset(key, opts) {
      if (!imager) return;
      if (key === 'landmark') {
        imgDiveTo((opts && opts.landmark) || imgBestLandmark());
        return;
      }
      if (!(opts && opts.fromTour)) imgStopTour();
      imgAbortDetail();
      let meta = IMG_PRESET_META[key];
      if (!meta && imager.bodies[key]) {
        const nm = (IMG_PLANETS.find((x) => x.id === key) || {}).name || '天体';
        meta = { title: '近看' + nm, caption: nm + ' · 影像观测', focus: key, spin: true };
      }
      if (!meta) meta = IMG_PRESET_META.global;
      imager.preset = key;
      imager.landmark = null;
      imager.lockSpin = !meta.spin;
      imager.freezeMoon = !!meta.freeze;
      if (meta.focus) imgSetFocus(meta.focus, false);
      const pc = document.getElementById('img-place-card');
      if (pc) pc.classList.remove('on');

      const pose = imgPresetPose(key);
      imgFlyTo(pose, opts && opts.dur ? opts.dur : 1.9, 0.2);
      imgSetTitle(meta.title);
      if (meta.caption) imgCaption(meta.caption);
    }

    // =========================================================================
    // 一镜到底：飞到地标上空 → 悬停 → 影像层与相机同比例推进 → 地表漫游
    // =========================================================================
    function imgShowPlaceCard(lm) {
      const pc = document.getElementById('img-place-card');
      if (!pc) return;
      pc.classList.add('on');
      const q = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
      q('img-place-name', lm.name);
      q('img-place-country', lm.country + ' · ' + lm.region);
      q('img-place-meta', `${lm.type}  ${Math.abs(lm.lat).toFixed(4)}°${lm.lat >= 0 ? 'N' : 'S'}  ${Math.abs(lm.lon).toFixed(4)}°${lm.lon >= 0 ? 'E' : 'W'}`);
      q('img-place-desc', lm.desc || '');
    }
    function imgSetCredit(text) {
      const el = document.getElementById('img-credit-body');
      if (el) el.textContent = text || IMG_CREDIT_ORBIT;
    }

    // 从漫游 / 俯冲中立即脱身（用户改选了别的目标）
    function imgAbortDetail() {
      if (!imager) return;
      if (imager.detail) {
        imager.detail = null;
        document.body.classList.remove('img-detail');
        imgSetCredit(null);
      }
      if (imager.descent) imager.descent = null;
      if (typeof imgmapClose === 'function') imgmapClose();
      // 把相机抬到安全高度，避免后续插值穿过地面
      if (camera.position.length() < IMG_EARTH_R * 1.05) {
        imgApplyPose(imgHoldPose(imager.landmark || IMG_LANDMARKS[0]), 50);
      }
    }

    function imgDiveTo(lm) {
      if (!imager || !lm) return;
      imgStopTour();
      imgAbortDetail();
      imager.preset = 'landmark';
      imager.landmark = lm;
      imager.lockSpin = true;        // 锁定自转，地标位置保持不变
      imager.freezeMoon = true;
      imager.focus = 'earth';
      imgSetFocus('earth', false);
      imgSunOverLandmark(lm, 2.4);   // 太阳平滑移到地标斜上方
      imgSetTitle('飞往地标');
      imgCaption('飞往 · ' + lm.name);
      imgShowPlaceCard(lm);
      imgFlyChain([
        { pose: imgHoldPose(lm), dur: 2.6, arc: 0.2 },
        { action: () => imgStartDive(lm) }
      ]);
    }

    function imgStartDive(lm) {
      const hold = imgHoldPose(lm);
      const zStart = imgMatchZoom(hold.pos.distanceTo(hold.look), hold.fov, lm.lat);
      imager.descent = {
        lm, phase: 'hold', t0: nowMs(), hold,
        zStart, zEnd: imgTargetZoom(lm), diveDur: IMG_DIVE.dive,
        fov0: hold.fov, fov1: IMG_DIVE.fov1
      };
      // 悬停期间影像层以透明状态预加载
      if (typeof imgmapBegin === 'function') imgmapBegin(lm, zStart);
    }

    function imgUpdateDescent(now) {
      const d = imager.descent;
      if (!d) return;
      const lm = d.lm;
      const t = now - d.t0;
      if (d.phase === 'hold') {
        imgApplyPose(d.hold, d.hold.fov);
        if (t >= IMG_DIVE.hold) {
          d.phase = 'dive';
          d.t0 = now;
          imgCaption(lm.name);
          imgSetCredit(IMG_CREDIT_DETAIL);
        }
        return;
      }
      const rising = d.phase === 'rise';
      const p = Math.min(1, t / d.diveDur);
      const e = imgEaseInOut(p);
      const z = THREE.MathUtils.lerp(d.zStart, d.zEnd, rising ? 1 - e : e);
      const fov = THREE.MathUtils.lerp(d.fov0, d.fov1, rising ? 1 - e : e);
      if (typeof imgmapSetView === 'function') {
        const deltaLon = rising ? THREE.MathUtils.euclideanModulo(lm.lon - d.fromLon + 180, 360) - 180 : 0;
        const lon = rising ? d.fromLon + deltaLon * e : lm.lon;
        const lat = rising ? THREE.MathUtils.lerp(d.fromLat, lm.lat, e) : lm.lat;
        imgmapSetView(lon, lat, z);
      }
      if (rising) {
        imgmapFade(1 - imgSmooth(p, 0.35, 0.92), 1);
        imgmapSetFlash(0);
      } else {
        // 前半段是 3D 影像与平面影像的溶解：缩短双重曝光，并用穿云高光遮住差异
        const fade = imgSmooth(p, 0, 0.30);
        imgmapFade(fade, imgSmooth(p, 0, 0.62));
        const w = imgSmooth(p, 0.02, 0.17) * (1 - imgSmooth(p, 0.17, 0.34));
        imgmapSetFlash(0.42 * w);
      }
      const alt = Math.max(IMG_EARTH_R * 0.0025, imgAltForZoom(z, fov, lm.lat));
      imgApplyPose(imgNadirPose(lm, alt), fov);

      if (p >= 1) {
        imager.descent = null;
        imgmapSetFlash(0);
        if (rising) imgFinishRise(lm);
        else imgEnterDetail(lm);
      }
    }

    function imgEnterDetail(lm) {
      imager.detail = lm;
      document.body.classList.add('img-detail');
      if (typeof imgmapSetInteractive === 'function') imgmapSetInteractive(true);
      imgmapFade(1, 1);
      imager.tween = null;
      imager.queue = [];
      imgSetTitle(lm.name);
      imgCaption('拖拽平移 · 滚轮缩放 · Esc 返回地球', true);
      imgSetCredit(IMG_CREDIT_DETAIL);
    }

    function imgReturnFromDetail() {
      if (!imager || !imager.detail || imager.descent) return;
      const lm = imager.detail;
      const hold = imgHoldPose(lm);
      const zStart = imgMatchZoom(hold.pos.distanceTo(hold.look), hold.fov, lm.lat);
      imager.detail = null;            // 恢复 3D 渲染
      document.body.classList.remove('img-detail');
      imgmapSetInteractive(false);
      imager.descent = {
        lm, phase: 'rise', t0: nowMs(), hold,
        zStart, zEnd: imgmap ? imgmap.zoom : 12, diveDur: IMG_DIVE.rise,
        fromLon: imgmap ? imgmap.lon : lm.lon, fromLat: imgmap ? imgmap.lat : lm.lat,
        fov0: IMG_DIVE.fov1, fov1: hold.fov
      };
      imgSetTitle('飞离地标');
      imgSetCredit(null);
    }

    function imgFinishRise(lm) {
      imgmapClose();
      imager.preset = 'global';
      imager.landmark = null;
      imager.lockSpin = false;
      imager.freezeMoon = false;
      const pc = document.getElementById('img-place-card');
      if (pc) pc.classList.remove('on');
      imgSetFocus('earth', false);
      imgFlyTo(imgPresetPose('global'), 2.2, 0.2);
      imgSetTitle('全球影像');
      imgCaption('全球影像 · 蓝色家园');
    }

    function imgSetFocus(id, fly) {
      if (!imager) return;
      imager.focus = id;
      const rail = document.getElementById('img-rail');
      if (rail) {
        rail.querySelectorAll('.img-rail-item').forEach((el) => {
          el.classList.toggle('active', el.dataset.body === id);
        });
      }
      const enc = (typeof ENCYCLOPEDIA !== 'undefined') ? (ENCYCLOPEDIA[id] || ENCYCLOPEDIA.earth) : null;
      if (enc) {
        try { renderEncyclopedia(id); } catch (e) { /* 左面板可能已收起 */ }
      }
      if (fly) {
        if (id === 'earth') imgGotoPreset('global');
        else if (imager.bodies[id]) imgGotoPreset(id);
      }
    }

    // ---------- 太阳时刻、昼面构图、自动巡览 ----------
    let imgTourTimer = 0;
    const IMG_TOUR_STEPS = ['global', 'fromMoon', 'moonOrbit', 'moonSurface', 'mars'];
    let imgTourIndex = 0;

    function imgSunDirFromHour(h) {
      // 24 小时映射到绕 Y 轴一整圈；保持约 11° 的太阳高度
      const az = (h / 24) * Math.PI * 2 - Math.PI / 2;
      return new THREE.Vector3(Math.cos(az) * 0.978, 0.20, Math.sin(az) * 0.978).normalize();
    }
    function imgSyncSun() {
      if (!imager) return;
      if (imager.sunGroup) {
        for (const spr of imager.sunGroup.children) spr.position.copy(IMG_SUN_DIR).multiplyScalar(1350);
      }
      const az = Math.atan2(IMG_SUN_DIR.z, IMG_SUN_DIR.x);
      const h = ((az + Math.PI / 2) / (Math.PI * 2) * 24 + 24) % 24;
      const hh = Math.floor(h), mm = Math.round((h - hh) * 60);
      const el = document.getElementById('img-sun-time');
      if (el) el.textContent = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
      const sl = document.getElementById('img-sun-slider');
      if (sl && document.activeElement !== sl) sl.value = String(h);
    }
    function imgSetSunDir(dir, dur) {
      if (!imager) return;
      const target = dir.clone().normalize();
      if (!dur) { imager.sunTween = null; IMG_SUN_DIR.copy(target); imgSyncSun(); return; }
      imager.sunTween = { from: IMG_SUN_DIR.clone(), to: target, t0: nowMs(), dur };
    }
    function imgUpdateSunTween(now) {
      const tw = imager.sunTween;
      if (!tw) return;
      const p = Math.min(1, (now - tw.t0) / (tw.dur * 1000));
      IMG_SUN_DIR.copy(tw.from).lerp(tw.to, imgEaseInOut(p)).normalize();
      imgSyncSun();
      if (p >= 1) imager.sunTween = null;
    }
    function imgSetSunHour(hour, sourceEvent) {
      if (!imager) return;
      const h = imgmapClamp(Number(hour) || 0, 0, 24);
      imgSetSunDir(imgSunDirFromHour(h), 0);
      if (!sourceEvent) {
        const sl = document.getElementById('img-sun-slider');
        if (sl) sl.value = String(h);
      }
    }
    // 把太阳移到地标斜上方，保证俯冲全程地表被照亮
    function imgSunOverLandmark(lm, dur) {
      const n = imgLandmarkNormal(lm);
      const dir = n.clone()
        .add(imgLocalNorth(n).multiplyScalar(0.55))
        .add(imgLocalEast(n).multiplyScalar(0.38))
        .normalize();
      imgSetSunDir(dir, dur);
    }

    function imgFaceSun() {
      if (!imager) return;
      const camDir = camera.position.clone().sub(imgEarthWorldPos(new THREE.Vector3())).normalize();
      let az = Math.atan2(camDir.z, camDir.x);
      const hour = ((az + Math.PI / 2) / (Math.PI * 2) * 24 + 24) % 24;
      imgSetSunDir(imgSunDirFromHour(hour), 0.6);
      imgCaption('日照面已朝向观测者');
    }

    function imgStopTour() {
      if (imgTourTimer) { clearInterval(imgTourTimer); imgTourTimer = 0; }
      const b = document.querySelector('[data-img-act="tour"]');
      if (b) b.classList.remove('on');
    }

    function imgToggleTour() {
      if (imgTourTimer) { imgStopTour(); imgCaption('巡览已暂停'); return; }
      const b = document.querySelector('[data-img-act="tour"]');
      if (b) b.classList.add('on');
      imgTourIndex = 0;
      const step = () => {
        const key = IMG_TOUR_STEPS[imgTourIndex % IMG_TOUR_STEPS.length];
        imgTourIndex++;
        imgGotoPreset(key, { fromTour: true });
      };
      step();
      imgTourTimer = setInterval(step, 8000);
    }

    function imgSetTitle(text) {
      const el = document.getElementById('img-scene-title');
      if (!el) return;
      el.style.opacity = '0';
      setTimeout(() => { el.textContent = text; el.style.opacity = '1'; }, 160);
    }

    let imgCaptionTimer = 0;
    function imgCaption(text, small) {
      const el = document.getElementById('img-caption');
      if (!el) return;
      if (!text) { el.classList.remove('on'); return; }
      el.textContent = text;
      el.classList.toggle('sm', !!small);
      el.classList.add('on');
      clearTimeout(imgCaptionTimer);
      imgCaptionTimer = setTimeout(() => el.classList.remove('on'), small ? 4200 : 2600);
    }

    // =========================================================================
    // HUD 绑定
    // =========================================================================
    function bindImagerUI() {
      const rail = document.getElementById('img-rail');
      if (!rail) return;
      const header = document.getElementById('observatory-header');
      const hud = document.getElementById('imager-hud');
      const positionControls = () => {
        const top = Math.max(62, Math.ceil(header.getBoundingClientRect().bottom) + 8);
        hud.style.setProperty('--imager-controls-top', top + 'px');
      };
      positionControls();
      new ResizeObserver(positionControls).observe(header);
      window.addEventListener('resize', positionControls);
      rail.innerHTML = IMG_PLANETS.map((p) => `
        <button type="button" class="img-rail-item" data-body="${p.id}" role="option" aria-selected="false">
          <span class="img-rail-dot" style="background:${p.color};color:${p.color}"></span>
          <span>${p.name}</span>
        </button>`).join('');
      rail.querySelectorAll('.img-rail-item').forEach((el) => {
        el.addEventListener('click', () => {
          const id = el.dataset.body;
          imgSetFocus(id, false);
          if (id === 'earth') imgGotoPreset('global');
          else imgGotoPreset(id);
          rail.querySelectorAll('.img-rail-item').forEach((o) => o.setAttribute('aria-selected', String(o === el)));
        });
      });

      const viewPop = document.getElementById('img-view-pop');
      const layerPop = document.getElementById('img-layer-pop');
      const diagPop = document.getElementById('img-diag-pop');

      const viewItems = [
        { key: 'global', label: '全球影像' },
        { key: 'fromMoon', label: '从月球看地球' },
        { key: 'moonOrbit', label: '月球轨道' },
        { key: 'moonSurface', label: '月球地表' },
        { key: 'mars', label: '近看火星' }
      ];
      viewPop.classList.add('img-pop-wide');
      const types = ['全部', '城市', '景区', '地貌', '古迹'];
      viewPop.innerHTML = `
        <div class="img-pop-head">轨道机位</div>
        ${viewItems.map((v) => `<button type="button" class="img-pop-item" data-view="${v.key}">${v.label}<span class="img-pop-tick">●</span></button>`).join('')}
        <div class="img-pop-head" style="margin-top:6px">地标 · ${IMG_LANDMARKS.length} 处</div>
        <div class="img-pop-hint">选择任意地标，镜头会自动飞到上空、悬停，再一镜到底推进到地表，可继续缩放到房屋与树木。</div>
        <div class="img-pop-search">
          <input type="search" id="img-place-search" placeholder="搜索国家 / 城市 / 景区…" autocomplete="off">
          <div class="img-pop-types">${types.map((t, i) => `<button type="button" data-type="${t}" class="${i === 0 ? 'on' : ''}">${t}</button>`).join('')}</div>
        </div>
        <div id="img-place-list" class="img-pop-list"></div>
      `;

      const placeList = viewPop.querySelector('#img-place-list');
      const renderPlaces = () => {
        const q = (viewPop.querySelector('#img-place-search').value || '').trim().toLowerCase();
        const typeBtn = viewPop.querySelector('.img-pop-types .on');
        const type = typeBtn ? typeBtn.dataset.type : '全部';
        const filtered = IMG_LANDMARKS.filter((l) =>
          (type === '全部' || l.type === type) &&
          (!q || `${l.name}${l.country}${l.region}${l.type}`.toLowerCase().includes(q))
        );
        if (!filtered.length) {
          placeList.innerHTML = '<div class="img-pop-empty">没有匹配的地标</div>';
          return;
        }
        const groups = new Map();
        for (const l of filtered) {
          if (!groups.has(l.country)) groups.set(l.country, []);
          groups.get(l.country).push(l);
        }
        placeList.innerHTML = [...groups.entries()].map(([country, items], gi) => `
          <details class="img-pop-group" ${gi < 2 || q ? 'open' : ''}>
            <summary>${country}<span>${items.length}</span></summary>
            ${items.map((l) => `<button type="button" class="img-pop-item" data-landmark="${l.id}">${l.name}<span class="img-pop-kind">${l.type}</span></button>`).join('')}
          </details>`).join('');
        placeList.querySelectorAll('[data-landmark]').forEach((el) => {
          el.addEventListener('click', () => {
            const lm = IMG_LANDMARKS.find((l) => l.id === el.dataset.landmark);
            imgGotoPreset('landmark', { landmark: lm });
            viewPop.querySelectorAll('.img-pop-item').forEach((o) => o.classList.toggle('on', o === el));
            viewPop.classList.remove('on');
          });
        });
      };
      viewPop.querySelector('#img-place-search').addEventListener('input', renderPlaces);
      viewPop.querySelectorAll('.img-pop-types button').forEach((el) => {
        el.addEventListener('click', () => {
          viewPop.querySelectorAll('.img-pop-types button').forEach((o) => o.classList.toggle('on', o === el));
          renderPlaces();
        });
      });
      renderPlaces();

      viewPop.querySelectorAll('[data-view]').forEach((el) => {
        el.addEventListener('click', () => {
          imgGotoPreset(el.dataset.view);
          viewPop.querySelectorAll('.img-pop-item').forEach((o) => o.classList.toggle('on', o === el));
          viewPop.classList.remove('on');
        });
      });

      layerPop.innerHTML = '<div class="img-pop-head">图层</div>' + IMG_LAYERS.map((l) =>
        `<button type="button" class="img-pop-item on" data-layer="${l.key}">${l.label}<span class="img-pop-tick">●</span></button>`).join('');
      layerPop.querySelectorAll('[data-layer]').forEach((el) => {
        el.addEventListener('click', () => {
          const k = el.dataset.layer;
          imager.layers[k] = !imager.layers[k];
          el.classList.toggle('on', imager.layers[k]);
          imgApplyLayers();
        });
      });

      diagPop.innerHTML = '<div class="img-pop-head">诊断</div><div id="img-diag-rows"></div>';

      const act = (name) => document.querySelector(`[data-img-act="${name}"]`);
      const viewBtn = act('view');
      const layerBtn = act('layers');
      const diagBtn = act('diag');

      const togglePop = (pop, btn) => {
        const willOpen = !pop.classList.contains('on');
        [viewPop, layerPop, diagPop].forEach((p) => p.classList.remove('on'));
        [viewBtn, layerBtn, diagBtn].forEach((b) => b && b.classList.remove('on'));
        if (willOpen) { pop.classList.add('on'); btn && btn.classList.add('on'); }
      };

      viewBtn && viewBtn.addEventListener('click', () => togglePop(viewPop, viewBtn));
      layerBtn && layerBtn.addEventListener('click', () => togglePop(layerPop, layerBtn));
      diagBtn && diagBtn.addEventListener('click', () => { togglePop(diagPop, diagBtn); imgRenderDiag(); });

      act('fromMoon') && act('fromMoon').addEventListener('click', () => imgGotoPreset('fromMoon'));
      act('back') && act('back').addEventListener('click', () => imgReturnFromDetail());
      const labelBtn = act('labels');
      labelBtn && labelBtn.addEventListener('click', () => {
        if (!imgmap) return;
        imgmap.showLabels = !imgmap.showLabels;
        labelBtn.classList.toggle('on', imgmap.showLabels);
        imgmapSchedule();
      });
      const sunSlider = document.getElementById('img-sun-slider');
      sunSlider && sunSlider.addEventListener('input', (e) => imgSetSunHour(e.target.value, true));
      act('dayface') && act('dayface').addEventListener('click', imgFaceSun);
      act('tour') && act('tour').addEventListener('click', imgToggleTour);
      act('shot') && act('shot').addEventListener('click', () => {
        try { takeScreenshot(); } catch (e) { showToast('截图不可用'); }
      });


      const credit = document.getElementById('img-credit');
      credit && credit.addEventListener('click', () => credit.classList.toggle('collapsed'));

      // 点击空白处关闭弹层
      document.getElementById('imager-hud').addEventListener('pointerdown', (ev) => {
        if (ev.target.closest('.img-pop') || ev.target.closest('.img-chip')) return;
        [viewPop, layerPop, diagPop].forEach((p) => p.classList.remove('on'));
        [viewBtn, layerBtn, diagBtn].forEach((b) => b && b.classList.remove('on'));
      });

      // 键盘：数字键快速切预设
      window.addEventListener('keydown', (ev) => {
        if (state.currentScale !== 'L0I' || ev.metaKey || ev.ctrlKey || ev.altKey) return;
        const map = { '1': 'global', '2': 'fromMoon', '3': 'moonOrbit', '4': 'moonSurface', '5': 'mars', '6': 'landmark' };
        if (map[ev.key]) { ev.preventDefault(); imgGotoPreset(map[ev.key]); }
      });
    }

    function imgApplyLayers() {
      if (!imager) return;
      const L = imager.layers;
      const b = imager.bodies;
      if (b.earth) {
        b.earth.cloudMesh.visible = L.clouds;
        b.earth.atmoMesh.visible = L.atmo;
        b.earth.hazeMesh.visible = L.atmo;
        b.earth.uniforms.uNightBoost.value = L.lights ? 1.0 : 0.0;
        b.earth.uniforms.uCloudShadow.value = L.clouds ? 0.42 : 0.0;
      }
      if (imager.nebulaGroup) imager.nebulaGroup.visible = L.nebula;
      if (imager.orbitLine) imager.orbitLine.visible = L.orbit;
      if (imager.flareGroup) imager.flareGroup.visible = L.flare;
      const warmBase = { earth: 0.12, moon: 0.10, mars: 0.30 };
      for (const k of Object.keys(warmBase)) {
        const body = imager.bodies[k];
        if (body && body.uniforms && body.uniforms.uSunset) {
          body.uniforms.uSunset.value = L.warm ? warmBase[k] : 0;
        }
      }
    }

    function imgRenderDiag() {
      const rows = document.getElementById('img-diag-rows');
      if (!rows) return;
      const info = renderer.info;
      const d = camera.position.distanceTo(controls.target);
      const texSize = imager && imager.bodies.earth.uniforms.uDay.value ? imager.bodies.earth.uniforms.uDay.value.image.width + '×' + imager.bodies.earth.uniforms.uDay.value.image.height : '—';
      rows.innerHTML = [
        ['绘制调用', info.render.calls],
        ['三角面', info.render.triangles.toLocaleString('en-US')],
        ['贴图', info.memory.textures],
        ['几何体', info.memory.geometries],
        ['帧率', (document.getElementById('hud-fps') || {}).textContent || '—'],
        ['相机距离', d.toFixed(3)],
        ['地球贴图', texSize],
        ['当前机位', imager ? imager.preset : '—']
      ].map(([k, v]) => `<div class="img-diag-row"><span>${k}</span><b>${v}</b></div>`).join('');
    }

    // =========================================================================
    // 进入 / 离开 / 逐帧
    // =========================================================================
    function initImager() {
      if (imager) return;
      imager = buildImagerScene();
      if (typeof initImagerMap === 'function') initImagerMap();
      bindImagerUI();
      imgApplyLayers();
      const b = imager.bodies.earth;
      b.mesh.rotation.z = b.tilt;
    }

    function imagerEnter() {
      if (!imager) initImager();
      imagerEntered = true;
      document.body.classList.add('img-mode');
      const hud = document.getElementById('imager-hud');
      if (hud) { hud.classList.add('on'); hud.setAttribute('aria-hidden', 'false'); }

      // 相机参数适配近距观测
      imagerPrevStarOpacity = starfieldMat ? starfieldMat.opacity : 0.9;
      if (starfieldMat) starfieldMat.opacity = 0;
      if (imager.globalStars) imager.globalStars.visible = false;
      camera.near = 0.004;
      camera.fov = 50;
      camera.updateProjectionMatrix();
      controls.minDistance = 0.004;
      controls.maxDistance = 2600;

      state.camTransition = null;
      imager.tween = null;
      imager.queue = [];
      imager.layers = { clouds: true, atmo: true, lights: true, nebula: true, orbit: true, flare: true };
      const layerPop = document.getElementById('img-layer-pop');
      layerPop && layerPop.querySelectorAll('.img-pop-item').forEach((o) => o.classList.add('on'));
      imgApplyLayers();

      imager.moonAngle = 0.9;
      imager.moonPivot.rotation.y = imager.moonAngle;
      imager.bodies.earth.mesh.rotation.y = -2.1;
      imager.bodies.earth.cloudMesh.rotation.y = -2.1;

      imgSetSunHour(14, false);
      imgFaceSun();
      imgApplyPose(imgPresetPose('global'), 50);
      imgSetTitle('全球影像');
      imgSetFocus('earth', false);
      imgCaption('全球影像 · 蓝色家园');
      imager.preset = 'global';
      imager.lockSpin = false;
      imager.freezeMoon = false;
    }

    function imagerHome() {
      if (!imager) return;
      imgAbortDetail();
      imager.tween = null;
      imager.queue = [];
      imager.preset = 'global';
      imager.lockSpin = false;
      imager.freezeMoon = false;
      imgSetSunHour(14, false);
      imgFaceSun();
      imgApplyPose(imgPresetPose('global'), 50);
      imgSetTitle('全球影像');
    }

    function imagerExit() {
      imgStopTour();
      if (imager) imgAbortDetail();
      const pc = document.getElementById('img-place-card');
      if (pc) pc.classList.remove('on');
      if (!imagerEntered) return;
      imagerEntered = false;
      document.body.classList.remove('img-mode');
      const hud = document.getElementById('imager-hud');
      if (hud) { hud.classList.remove('on'); hud.setAttribute('aria-hidden', 'true'); }
      if (starfieldMat) starfieldMat.opacity = imagerPrevStarOpacity;
      if (imager && imager.globalStars) imager.globalStars.visible = true;
      camera.near = 0.1;
      camera.up.set(0, 1, 0);
      camera.fov = 50;
      camera.updateProjectionMatrix();
      controls.minDistance = 4;
      controls.maxDistance = 900;
      if (imager) { imager.tween = null; imager.queue = []; }
      const cap = document.getElementById('img-caption');
      cap && cap.classList.remove('on');
    }

    function imgUpdateTween(dt) {
      const tw = imager.tween;
      if (!tw) return false;
      void dt;
      const nowMs = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      tw.t = Math.min(1, (nowMs - tw.startedAt) / (tw.dur * 1000));
      const e = tw.t < 0.5 ? 4 * tw.t * tw.t * tw.t : 1 - Math.pow(-2 * tw.t + 2, 3) / 2;

      const look = tw.from.look.clone().lerp(tw.to.look, e);
      const d0 = tw.from.pos.distanceTo(tw.from.look);
      const d1 = tw.to.pos.distanceTo(tw.to.look);
      const dist = THREE.MathUtils.lerp(d0, d1, e);

      const q0 = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1),
        tw.from.pos.clone().sub(tw.from.look).normalize());
      const q1 = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1),
        tw.to.pos.clone().sub(tw.to.look).normalize());
      const q = q0.clone().slerp(q1, e);
      const dir = new THREE.Vector3(0, 0, 1).applyQuaternion(q);

      // 弧线：中段抬高，模拟轨道运镜
      const lift = Math.sin(Math.PI * e) * tw.arc * dist;
      const pos = look.clone().add(dir.multiplyScalar(dist)).add(new THREE.Vector3(0, lift, 0));

      camera.position.copy(pos);
      controls.target.copy(look);
      camera.up.copy(tw.from.up).lerp(tw.to.up, e).normalize();

      const fov = THREE.MathUtils.lerp(tw.from.fov, tw.to.fov, e);
      if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }

      if (tw.t >= 1) {
        imager.tween = null;
        if (imager.queue.length) imgAdvanceQueue();
        return false;
      }
      return true;
    }

    function imgTelemetry() {
      const zoomEl = document.getElementById('img-zoom');
      const pitchEl = document.getElementById('img-pitch');
      if (!zoomEl || !pitchEl) return;

      const camPos = camera.position;
      const viewDir = controls.target.clone().sub(camPos).normalize();
      let best = null;
      const consider = (center, R) => {
        const d = camPos.distanceTo(center);
        const ratio = d / R;
        if (!best || ratio < best.ratio) best = { center, R, d, ratio };
      };
      consider(imgEarthWorldPos(new THREE.Vector3()), IMG_EARTH_R);
      consider(imgMoonWorldPos(new THREE.Vector3()), IMG_MOON_R);
      for (const k of ['mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune']) {
        const b = imager.bodies[k];
        if (b) consider(b.group.position, b.r);
      }
      if (!best) return;

      const t = THREE.MathUtils.clamp((3.35 - best.ratio) / (3.35 - 1.02), 0, 1);
      const zoom = 1.10 + 13.2 * Math.pow(t, 0.62);

      const up = camPos.clone().sub(best.center).normalize();
      const dot = THREE.MathUtils.clamp(viewDir.dot(up.clone().negate()), -1, 1);
      const pitch = THREE.MathUtils.radToDeg(Math.acos(dot));

      const sunAltEl = document.getElementById('img-sun-alt');
      const inDetail = imager.detail || (imager.descent && imager.descent.phase !== 'rise');
      const setLabel = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
      if (inDetail && imgmap) {
        setLabel('img-tl-l1', '级别');
        setLabel('img-tl-l2', '比例');
        setLabel('img-tl-l3', '坐标');
        zoomEl.textContent = 'z' + imgmap.zoom.toFixed(1);
        pitchEl.textContent = imgmapMetrics().scale;
        sunAltEl.textContent =
          `${Math.abs(imgmap.lat).toFixed(3)}°${imgmap.lat >= 0 ? 'N' : 'S'} ${Math.abs(imgmap.lon).toFixed(3)}°${imgmap.lon >= 0 ? 'E' : 'W'}`;
        return;
      }
      setLabel('img-tl-l1', '缩放');
      setLabel('img-tl-l2', '俯仰角');
      setLabel('img-tl-l3', '太阳');
      zoomEl.textContent = zoom.toFixed(2);
      pitchEl.textContent = pitch.toFixed(1) + '\u00b0';
      if (sunAltEl) sunAltEl.textContent = Math.round(THREE.MathUtils.radToDeg(Math.asin(IMG_SUN_DIR.y))) + '\u00b0';
    }

    function imgClockTick() {
      const el = document.getElementById('img-clock');
      if (!el) return;
      el.removeAttribute('data-placeholder');
      const now = new Date();
      const p = (n) => String(n).padStart(2, '0');
      el.textContent = `${now.getUTCFullYear()}-${p(now.getUTCMonth() + 1)}-${p(now.getUTCDate())} ${p(now.getUTCHours())}:${p(now.getUTCMinutes())} UTC`;
    }

    let imgClockAcc = 0;
    function nowWall0() { return (typeof performance !== 'undefined' ? performance.now() : Date.now()); }
    function imagerFrame(dt) {
      if (!imager || state.currentScale !== 'L0I') return;
      const t = dt || 0.016;

      // 天体自转 / 公转
      const earth = imager.bodies.earth;
      if (!imager.lockSpin) earth.mesh.rotation.y += earth.spin * t;
      earth.cloudMesh.rotation.y += earth.spin * 1.28 * t;
      if (!imager.freezeMoon) {
        imager.moonAngle += 0.018 * t;
        imager.moonPivot.rotation.y = imager.moonAngle;
      }
      for (const k of ['mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune']) {
        const b = imager.bodies[k];
        if (!b) continue;
        b.mesh.rotation.y += b.spin * t;
        b.uniforms.uTime.value += t;
      }
      imager.bodies.moon.mesh.rotation.y += 0.006 * t;

      // 太阳方向在局部坐标（供云影偏移）
      earth.uniforms.uSunLocal.value.copy(IMG_SUN_DIR).applyQuaternion(earth.mesh.quaternion.clone().invert());
      imager.bodies.moon.uniforms.uSunLocal.value.copy(IMG_SUN_DIR);

      // 近距细节强度
      const camToEarth = camera.position.length();
      const close = THREE.MathUtils.clamp((IMG_EARTH_R * 2.6 - camToEarth) / (IMG_EARTH_R * 1.6), 0, 1);
      earth.uniforms.uClose.value = close;
      earth.uniforms.uDetail.value = 0.6 + close * 0.9;

      const moonWp = imgMoonWorldPos(new THREE.Vector3());
      const camToMoon = camera.position.distanceTo(moonWp);
      imager.bodies.moon.uniforms.uClose.value = THREE.MathUtils.clamp((IMG_MOON_R * 3.0 - camToMoon) / (IMG_MOON_R * 1.6), 0, 1);

      // 天空跟随相机
      imager.skyGroup.position.copy(camera.position);
      imager.starMat.uniforms.uTime.value += t;

      // 云层整体微移
      imager.bodies.earth.cloudMat.uniforms.uTime.value += t;

      // 太阳光斑强度：靠近地球时更明显
      if (imager.flare) {
        const vis = imager.layers.flare ? 1 : 0;
        imager.flare.core.material.opacity = 0.95 * vis;
        imager.flare.halo.material.opacity = 0.55 * vis;
        imager.flare.streak.material.opacity = 0.42 * vis;
      }

      // 太阳方向平滑过渡
      if (imager.sunTween) imgUpdateSunTween(nowWall0());

      // 机位：俯冲推进优先，其次常规飞行
      if (imager.descent) imgUpdateDescent(nowWall0());
      else if (imager.tween) imgUpdateTween(t);

      imager._trace = {
        p: camera.position.toArray().map((v) => Math.round(v * 100) / 100),
        tgt: controls.target.toArray().map((v) => Math.round(v * 100) / 100),
        ct: !!state.camTransition,
        tw: !!imager.tween,
        tt: imager.tween ? Math.round(imager.tween.t * 100) / 100 : null,
        preset: imager.preset,
        locked: state.lockedBody ? state.lockedBody.id : null
      };
      imgTelemetry();
      const nowWall = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      if (nowWall - imgClockAcc > 500) { imgClockAcc = nowWall; imgClockTick(); }
      if (document.getElementById('img-diag-pop').classList.contains('on')) imgRenderDiag();
    }

    // 供自动化测试读取
    function imagerSnapshot() {
      if (!imager) return null;
      const pose = imgPresetPose('global');
      return {
        ready: !!imager.ready,
        preset: imager.preset,
        focus: imager.focus,
        layers: { ...imager.layers },
        camDist: camera.position.distanceTo(controls.target),
        fov: camera.fov,
        earthTex: !!(imager.bodies.earth.uniforms.uDay.value),
        moonTex: !!(imager.bodies.moon.uniforms.uDay.value),
        bodies: Object.keys(imager.bodies),
        title: (document.getElementById('img-scene-title') || {}).textContent,
        zoom: (document.getElementById('img-zoom') || {}).textContent,
        pitch: (document.getElementById('img-pitch') || {}).textContent,
        detail: !!imager.detail,
        descent: imager.descent ? imager.descent.phase : null,
        landmark: imager.landmark ? imager.landmark.id : null,
        map: imgmap ? {
          open: imgmap.open, zoom: +imgmap.zoom.toFixed(2),
          opacity: +parseFloat(getComputedStyle(imgmap.host).opacity).toFixed(2)
        } : null,
        globalPose: pose.pos.toArray().map((v) => Math.round(v * 1000) / 1000)
      };
    }

    // 调试 / 自动化测试入口（只读为主，不影响生产逻辑）
    try {
      window.__imager = {
        get state() { return imager; },
        pose: (k, o) => imgPresetPose(k, o),
        goto: (k, o) => imgGotoPreset(k, o),
        landmark: (id) => {
          const lm = IMG_LANDMARKS.find((l) => l.id === id) || IMG_LANDMARKS[0];
          return imgHoldPose(lm);
        },
        enter: () => switchScale('L0I'),
        snapshot: () => imagerSnapshot(),
        camera: () => camera,
        controls: () => controls,
        THREE: () => THREE,
        moonWorld: () => imgMoonWorldPos(new THREE.Vector3()),
        renderInfo: () => ({ ...renderer.info.render }),
        landmarks: () => IMG_LANDMARKS,
        map: () => imgmap,
        dive: (id) => imgDiveTo(IMG_LANDMARKS.find((l) => l.id === id) || IMG_LANDMARKS[0]),
        leave: () => imgReturnFromDetail(),
        hudOverlaps: () => {
          const els = [...document.querySelectorAll('#imager-hud .img-card, #observatory-header .brand-lockup, #observatory-header .header-tools')].filter((e) => {
            const cs = getComputedStyle(e);
            if (cs.display === 'none' || cs.visibility === 'hidden') return false;
            return !e.classList.contains('img-pop') || e.classList.contains('on');
          });
          const rects = els.map((e) => ({ id: e.id || e.className, r: e.getBoundingClientRect() }));
          const out = [];
          for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
            const a = rects[i].r, b = rects[j].r;
            const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            if (ox > 2 && oy > 2) out.push([rects[i].id, rects[j].id, Math.round(ox), Math.round(oy)]);
          }
          return out;
        }
      };
    } catch (e) { /* noop */ }
