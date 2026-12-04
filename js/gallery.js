/*
 * Thư viện ảnh tự động theo thư mục.
 *
 *   gallery/
 *     Du-lich/   anh1.jpg, anh2.png ...   -> mục menu "Du lich"
 *     Gia-dinh/  ...                       -> mục menu "Gia dinh"
 *
 * Thêm một thư mục mới trong gallery/ là menu tự có thêm mục đó.
 *
 * Cách lấy danh sách file (trình duyệt không tự liệt kê được thư mục):
 *   1. Trên GitHub Pages (*.github.io): đọc cây thư mục của repo qua GitHub API.
 *   2. Chạy trên máy (Live Server, `python -m http.server`...): đọc trang
 *      liệt kê thư mục mà server trả về.
 *   3. Dự phòng cho host khác: file gallery/albums.json
 *      { "Ten-thu-muc": ["anh1.jpg", "anh2.jpg"], ... }
 */
(function () {
    'use strict';

    const CONFIG = {
        root: 'gallery',            // thư mục gốc chứa các album
        github: {                   // để trống: tự đoán từ tên miền *.github.io
            owner: '',
            repo: '',
            branch: 'HEAD'
        },
        cacheSeconds: 120,          // lưu tạm kết quả GitHub API để đỡ tốn lượt gọi
        resolutions: [480, 960, 1280, 1920, 2560, 3840]
    };

    const IMAGE_RE = /\.(jpe?g|png|gif|webp|bmp|avif|svg)$/i;
    const byName = (a, b) => a.localeCompare(b, 'vi', { numeric: true, sensitivity: 'base' });
    const $ = (id) => document.getElementById(id);

    const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');
    // "1-Tình-yêu" -> "Tình yêu" (số đầu tên chỉ để sắp thứ tự menu)
    const prettyName = (s) => s.normalize('NFC').replace(/^\d+[-_. ]+/, '').replace(/[-_]+/g, ' ').trim();
    const fileName = (p) => decodeURIComponent(p.split('/').pop());

    // ------------------------------------------------------------------
    // 1. Lấy danh sách album
    // ------------------------------------------------------------------

    /** Trả về { "TenAlbum": ["url ảnh", ...], ... } */
    async function loadAlbums() {
        const errors = [];
        const sources = location.hostname.endsWith('.github.io')
            ? [fromGitHub, fromManifest, fromDirListing]
            : [fromDirListing, fromManifest, fromGitHub];

        for (const source of sources) {
            try {
                const albums = await source();
                if (albums && Object.keys(albums).length) return albums;
            } catch (e) {
                errors.push(source.name + ': ' + e.message);
            }
        }
        const err = new Error('Không đọc được thư mục ảnh.');
        err.details = errors;
        throw err;
    }

    function githubTarget() {
        let { owner, repo } = CONFIG.github;
        let basePath = '/';
        if (!owner && location.hostname.endsWith('.github.io')) {
            owner = location.hostname.split('.')[0];
        }
        if (!repo && owner) {
            // Trang dự án: owner.github.io/ten-repo/  -> repo = ten-repo
            const first = location.pathname.split('/').filter(Boolean)[0];
            if (first && !/\.html?$/i.test(first)) {
                repo = first;
                basePath = '/' + first + '/';
            } else {
                repo = owner + '.github.io';
            }
        }
        return owner && repo ? { owner, repo, basePath } : null;
    }

    async function fromGitHub() {
        const t = githubTarget();
        if (!t) throw new Error('không xác định được repo GitHub');

        const url = `https://api.github.com/repos/${t.owner}/${t.repo}/git/trees/${CONFIG.github.branch}?recursive=1`;
        const cacheKey = 'gallery-tree:' + url;
        let tree;
        const cached = JSON.parse(sessionStorage.getItem(cacheKey) || 'null');
        if (cached && Date.now() - cached.time < CONFIG.cacheSeconds * 1000) {
            tree = cached.tree;
        } else {
            const res = await fetch(url, { headers: { Accept: 'application/vnd.github+json' } });
            if (!res.ok) throw new Error('GitHub API trả về ' + res.status);
            tree = (await res.json()).tree.map((n) => ({ path: n.path, type: n.type }));
            try { sessionStorage.setItem(cacheKey, JSON.stringify({ time: Date.now(), tree })); } catch (_) {}
        }

        const prefix = CONFIG.root + '/';
        const albums = {};
        for (const node of tree) {
            // thư mục con trực tiếp của gallery/ là album, kể cả khi chưa có ảnh
            if (node.type === 'tree' && node.path.startsWith(prefix) && !node.path.slice(prefix.length).includes('/')) {
                albums[node.path.slice(prefix.length)] = albums[node.path.slice(prefix.length)] || [];
                continue;
            }
            if (node.type !== 'blob' || !node.path.startsWith(prefix) || !IMAGE_RE.test(node.path)) continue;
            const parts = node.path.slice(prefix.length).split('/');
            if (parts.length < 2) continue; // ảnh nằm thẳng trong gallery/, không thuộc album nào
            const album = parts[0];
            (albums[album] = albums[album] || []).push(t.basePath + encodePath(node.path));
        }
        return albums;
    }

    async function fromManifest() {
        const res = await fetch(`${CONFIG.root}/albums.json`, { cache: 'no-cache' });
        if (!res.ok) throw new Error('không có albums.json');
        const data = await res.json();
        const albums = {};
        for (const [album, files] of Object.entries(data)) {
            albums[album] = files.map((f) => `${CONFIG.root}/${encodePath(album)}/${encodePath(f)}`);
        }
        return albums;
    }

    /** Đọc các liên kết trong trang liệt kê thư mục của server. */
    async function listDir(dirUrl) {
        const res = await fetch(dirUrl, { cache: 'no-cache' });
        if (!res.ok) throw new Error(dirUrl + ' trả về ' + res.status);
        const html = await res.text();
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const base = new URL(dirUrl, location.href);
        const dirs = [], files = [];
        for (const a of doc.querySelectorAll('a[href]')) {
            const href = a.getAttribute('href');
            if (!href || href.startsWith('?') || href.startsWith('#')) continue;
            const abs = new URL(href, base);
            // chỉ lấy mục con trực tiếp của thư mục này
            if (abs.origin !== base.origin || !abs.pathname.startsWith(base.pathname) || abs.pathname === base.pathname) continue;
            const rest = abs.pathname.slice(base.pathname.length);
            if (/^[^/]+\/$/.test(rest)) dirs.push(abs.pathname);
            else if (/^[^/]+$/.test(rest) && IMAGE_RE.test(rest)) files.push(abs.pathname);
        }
        return { dirs: [...new Set(dirs)], files: [...new Set(files)] };
    }

    async function fromDirListing() {
        const root = await listDir(CONFIG.root + '/');
        const albums = {};
        await Promise.all(root.dirs.map(async (dir) => {
            const name = decodeURIComponent(dir.split('/').filter(Boolean).pop());
            albums[name] = (await listDir(dir)).files;
        }));
        return albums;
    }

    // ------------------------------------------------------------------
    // 2. Menu + lưới ảnh
    // ------------------------------------------------------------------

    let albums = {};
    let current = [];   // danh sách url ảnh của album đang xem

    function renderMenu(names, active) {
        const menu = $('menu');
        menu.innerHTML = '';
        for (const name of names) {
            const a = document.createElement('a');
            a.href = '#' + encodeURIComponent(name);
            a.textContent = prettyName(name);
            a.title = `${albums[name].length} ảnh`;
            if (name === active) a.classList.add('active');
            a.addEventListener('click', () => menu.classList.remove('open'));
            menu.appendChild(a);
        }
    }

    function showAlbum() {
        const names = Object.keys(albums).sort(byName);
        let name = decodeURIComponent(location.hash.slice(1));
        if (!albums[name]) name = names[0];

        renderMenu(names, name);
        current = albums[name].slice().sort((a, b) => byName(fileName(a), fileName(b)));
        $('albumTitle').textContent = prettyName(name);
        $('albumCount').textContent = `${current.length} ảnh`;
        document.title = prettyName(name) + ' – Thư viện ảnh';

        const grid = $('grid');
        grid.innerHTML = '';
        $('status').innerHTML = current.length ? '' :
            `Album này chưa có ảnh. Hãy bỏ ảnh vào thư mục <code>${CONFIG.root}/${escapeHtml(name)}/</code> rồi push lên GitHub.`;
        current.forEach((src, i) => {
            const fig = document.createElement('figure');
            const img = document.createElement('img');
            img.loading = 'lazy';
            img.decoding = 'async';
            img.alt = fileName(src);
            img.onload = () => img.classList.add('loaded');
            img.src = src;
            const cap = document.createElement('figcaption');
            cap.textContent = fileName(src);
            fig.append(img, cap);
            fig.addEventListener('click', () => openLightbox(i));
            grid.appendChild(fig);
        });
    }

    // ------------------------------------------------------------------
    // 3. Lightbox: chọn độ phân giải, phóng to/thu nhỏ, kéo, tải về
    // ------------------------------------------------------------------

    const lb = {
        index: 0,
        original: null,     // Image gốc đã tải
        variants: [],       // [{ label, width, height, url, blobUrl? }]
        zoom: 'fit',        // 'fit' hoặc số (1 = 100%)
        token: 0
    };

    function openLightbox(i) {
        $('lightbox').hidden = false;
        document.body.style.overflow = 'hidden';
        loadInLightbox(i);
    }

    function closeLightbox() {
        $('lightbox').hidden = true;
        document.body.style.overflow = '';
        releaseVariants();
        $('lbImg').removeAttribute('src');
    }

    function releaseVariants() {
        lb.variants.forEach((v) => v.blobUrl && URL.revokeObjectURL(v.blobUrl));
        lb.variants = [];
    }

    function loadInLightbox(i) {
        lb.index = (i + current.length) % current.length;
        const src = current[lb.index];
        const token = ++lb.token;
        releaseVariants();
        $('lbLoading').hidden = false;
        $('lbInfo').innerHTML = `<b>${escapeHtml(fileName(src))}</b> · ${lb.index + 1}/${current.length}`;

        const img = new Image();
        img.onload = () => {
            if (token !== lb.token) return;
            lb.original = img;
            const w = img.naturalWidth, h = img.naturalHeight;
            lb.variants = CONFIG.resolutions
                .filter((rw) => rw < w)
                .map((rw) => ({ label: `${rw} × ${Math.round(h * rw / w)}`, width: rw, height: Math.round(h * rw / w) }));
            lb.variants.push({ label: `Gốc ${w} × ${h}`, width: w, height: h, url: src });

            const sel = $('lbRes');
            sel.innerHTML = '';
            lb.variants.forEach((v, k) => sel.add(new Option(v.label, k)));
            sel.value = lb.variants.length - 1;   // mặc định: ảnh gốc
            lb.zoom = 'fit';
            selectVariant(lb.variants.length - 1);
        };
        img.onerror = () => {
            if (token !== lb.token) return;
            $('lbLoading').textContent = 'Không tải được ảnh';
        };
        $('lbLoading').textContent = 'Đang tải…';
        img.src = src;
    }

    /** Tạo (một lần) ảnh ở độ phân giải đã chọn bằng canvas, rồi hiển thị. */
    async function selectVariant(k) {
        const v = lb.variants[k];
        const token = lb.token;
        if (!v.url) {
            $('lbLoading').textContent = 'Đang tạo ảnh ' + v.label + '…';
            $('lbLoading').hidden = false;
            const blob = await resize(lb.original, v.width, v.height, fileName(current[lb.index]));
            if (token !== lb.token) return;
            v.blobUrl = v.url = URL.createObjectURL(blob);
            v.ext = blob.type === 'image/png' ? 'png' : 'jpg';
        }
        const el = $('lbImg');
        el.onload = () => { $('lbLoading').hidden = true; applyZoom(); };
        el.src = v.url;
        el.dataset.w = v.width;
        el.dataset.h = v.height;

        const dl = $('lbDownload');
        const base = fileName(current[lb.index]).replace(/\.[^.]+$/, '');
        dl.href = v.url;
        dl.download = v.blobUrl ? `${base}_${v.width}x${v.height}.${v.ext}` : fileName(current[lb.index]);
    }

    function resize(img, w, h, name) {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, w, h);
        const type = /\.(png|gif|webp|svg)$/i.test(name) ? 'image/png' : 'image/jpeg';
        return new Promise((resolve) => canvas.toBlob(resolve, type, 0.92));
    }

    function applyZoom() {
        const stage = $('lbStage'), el = $('lbImg');
        if (lb.zoom === 'fit') {
            stage.classList.add('fit');
            el.style.width = el.style.height = '';
            $('lbZoomVal').textContent = 'Vừa màn hình';
        } else {
            stage.classList.remove('fit');
            el.style.width = Math.round(el.dataset.w * lb.zoom) + 'px';
            el.style.height = Math.round(el.dataset.h * lb.zoom) + 'px';
            $('lbZoomVal').textContent = Math.round(lb.zoom * 100) + '%';
        }
    }

    function currentScale() {
        if (lb.zoom !== 'fit') return lb.zoom;
        const el = $('lbImg');
        return el.clientWidth / el.dataset.w || 1;
    }

    function zoomBy(factor) {
        const stage = $('lbStage');
        // giữ điểm giữa khung nhìn khi phóng to/thu nhỏ
        const cx = (stage.scrollLeft + stage.clientWidth / 2) / stage.scrollWidth;
        const cy = (stage.scrollTop + stage.clientHeight / 2) / stage.scrollHeight;
        lb.zoom = Math.min(8, Math.max(0.05, currentScale() * factor));
        applyZoom();
        stage.scrollLeft = cx * stage.scrollWidth - stage.clientWidth / 2;
        stage.scrollTop = cy * stage.scrollHeight - stage.clientHeight / 2;
    }

    function setupLightbox() {
        $('lbClose').onclick = closeLightbox;
        $('lbPrev').onclick = () => loadInLightbox(lb.index - 1);
        $('lbNext').onclick = () => loadInLightbox(lb.index + 1);
        $('lbZoomIn').onclick = () => zoomBy(1.25);
        $('lbZoomOut').onclick = () => zoomBy(0.8);
        $('lbFit').onclick = () => { lb.zoom = 'fit'; applyZoom(); };
        $('lbRes').onchange = (e) => selectVariant(+e.target.value);

        const stage = $('lbStage');
        stage.addEventListener('wheel', (e) => { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15); }, { passive: false });
        stage.addEventListener('dblclick', () => {
            lb.zoom = lb.zoom === 'fit' ? 1 : 'fit';
            applyZoom();
        });
        stage.addEventListener('click', (e) => { if (e.target === stage) closeLightbox(); });

        // kéo để di chuyển ảnh khi đã phóng to
        let drag = null;
        stage.addEventListener('pointerdown', (e) => {
            if (e.target !== $('lbImg')) return;
            drag = { x: e.clientX, y: e.clientY, l: stage.scrollLeft, t: stage.scrollTop };
            stage.classList.add('dragging');
            stage.setPointerCapture(e.pointerId);
        });
        stage.addEventListener('pointermove', (e) => {
            if (!drag) return;
            stage.scrollLeft = drag.l - (e.clientX - drag.x);
            stage.scrollTop = drag.t - (e.clientY - drag.y);
        });
        const endDrag = () => { drag = null; stage.classList.remove('dragging'); };
        stage.addEventListener('pointerup', endDrag);
        stage.addEventListener('pointercancel', endDrag);

        document.addEventListener('keydown', (e) => {
            if ($('lightbox').hidden) return;
            if (e.key === 'Escape') closeLightbox();
            else if (e.key === 'ArrowLeft') loadInLightbox(lb.index - 1);
            else if (e.key === 'ArrowRight') loadInLightbox(lb.index + 1);
            else if (e.key === '+' || e.key === '=') zoomBy(1.25);
            else if (e.key === '-') zoomBy(0.8);
            else if (e.key === '0') { lb.zoom = 'fit'; applyZoom(); }
        });
    }

    function escapeHtml(s) {
        return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    // ------------------------------------------------------------------
    // Khởi động
    // ------------------------------------------------------------------

    async function init() {
        setupLightbox();
        $('menuToggle').onclick = () => $('menu').classList.toggle('open');
        $('status').textContent = 'Đang đọc thư mục ảnh…';
        try {
            albums = await loadAlbums();
            $('status').textContent = '';
            showAlbum();
            window.addEventListener('hashchange', showAlbum);
        } catch (e) {
            $('menu').innerHTML = '';
            $('status').innerHTML =
                `Chưa có album nào. Hãy tạo thư mục con trong <code>${CONFIG.root}/</code> và bỏ ảnh vào đó.<br>` +
                `Nếu mở file trực tiếp (file://), hãy chạy bằng Live Server hoặc <code>python -m http.server</code>.` +
                (e.details ? `<br><small>${e.details.map(escapeHtml).join('<br>')}</small>` : '');
        }
    }

    init();
})();
