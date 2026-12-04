/*
 * Thư viện ảnh tự động theo thư mục.
 *
 *   gallery/
 *     1-Tình-yêu/              -> mục menu "Tình yêu"
 *       anh1.jpg ...           -> ảnh của mục
 *       Đà-Lạt-2024/           -> gallery con (hiện trong menu xổ xuống + thẻ album)
 *         anh2.jpg ...
 *     2-Gia-đình/ ...
 *
 * Thêm một thư mục mới (ở bất kỳ cấp nào) là menu/album tự có thêm mục đó.
 * Số ở đầu tên chỉ để sắp thứ tự, không hiện ra.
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
    const AUDIO_RE = /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)$/i;

    /**
     * Nhạc nền: { "đường/dẫn/album": ["url nhạc", ...], "": [nhạc chung] }
     * Bỏ file nhạc vào thư mục gallery nào thì trình chiếu gallery đó phát nhạc đó;
     * không có thì dùng nhạc của gallery cha, rồi nhạc chung đặt thẳng trong gallery/.
     */
    let music = {};
    const byName = (a, b) => a.localeCompare(b, 'vi', { numeric: true, sensitivity: 'base' });
    const $ = (id) => document.getElementById(id);

    const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');
    // "1-Tình-yêu" -> "Tình yêu" (số đầu tên chỉ để sắp thứ tự menu)
    const prettyName = (s) => s.normalize('NFC').replace(/^\d+[-_. ]+/, '').replace(/[-_]+/g, ' ').trim();
    const fileName = (p) => decodeURIComponent(p.split('/').pop());

    // ------------------------------------------------------------------
    // 1. Lấy danh sách album
    // ------------------------------------------------------------------

    /**
     * Trả về { "đường/dẫn/album": ["url ảnh", ...], ... }
     * Khoá có thể nhiều cấp: "1-Tình-yêu", "1-Tình-yêu/Đà-Lạt", ...
     */
    async function loadAlbums() {
        const errors = [];
        const sources = location.hostname.endsWith('.github.io')
            ? [fromGitHub, fromManifest, fromDirListing]
            : [fromDirListing, fromManifest, fromGitHub];

        for (const source of sources) {
            try {
                music = {};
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
            if (!node.path.startsWith(prefix)) continue;
            const rel = node.path.slice(prefix.length);
            // mọi thư mục trong gallery/ (mọi cấp) là album, kể cả khi chưa có ảnh
            if (node.type === 'tree') { ensureAlbum(albums, rel); continue; }
            if (node.type !== 'blob') continue;
            const url = t.basePath + encodePath(node.path);
            if (AUDIO_RE.test(rel)) { (music[parentPath(rel)] = music[parentPath(rel)] || []).push(url); continue; }
            if (!IMAGE_RE.test(rel) || !rel.includes('/')) continue; // bỏ ảnh nằm thẳng trong gallery/
            ensureAlbum(albums, parentPath(rel)).push(url);
        }
        return albums;
    }

    async function fromManifest() {
        const res = await fetch(`${CONFIG.root}/albums.json`, { cache: 'no-cache' });
        if (!res.ok) throw new Error('không có albums.json');
        const data = await res.json();
        const albums = {};
        for (const [album, files] of Object.entries(data)) {
            ensureAlbum(albums, album).push(...files.map((f) => `${CONFIG.root}/${encodePath(album)}/${encodePath(f)}`));
        }
        return albums;
    }

    const parentPath = (p) => p.split('/').slice(0, -1).join('/');

    /** Đăng ký album (và các album cha của nó), trả về mảng ảnh của album. */
    function ensureAlbum(albums, path) {
        const parts = path.split('/');
        for (let i = 1; i < parts.length; i++) {
            const p = parts.slice(0, i).join('/');
            albums[p] = albums[p] || [];
        }
        return (albums[path] = albums[path] || []);
    }

    /** Đọc các liên kết trong trang liệt kê thư mục của server. */
    async function listDir(dirUrl) {
        const res = await fetch(dirUrl, { cache: 'no-cache' });
        if (!res.ok) throw new Error(dirUrl + ' trả về ' + res.status);
        const html = await res.text();
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const base = new URL(dirUrl, location.href);
        const dirs = [], files = [], audio = [];
        for (const a of doc.querySelectorAll('a[href]')) {
            const href = a.getAttribute('href');
            if (!href || href.startsWith('?') || href.startsWith('#')) continue;
            const abs = new URL(href, base);
            // chỉ lấy mục con trực tiếp của thư mục này
            if (abs.origin !== base.origin || !abs.pathname.startsWith(base.pathname) || abs.pathname === base.pathname) continue;
            const rest = abs.pathname.slice(base.pathname.length);
            if (/^[^/]+\/$/.test(rest)) dirs.push(abs.pathname);
            else if (/^[^/]+$/.test(rest) && IMAGE_RE.test(rest)) files.push(abs.pathname);
            else if (/^[^/]+$/.test(rest) && AUDIO_RE.test(rest)) audio.push(abs.pathname);
        }
        return { dirs: [...new Set(dirs)], files: [...new Set(files)], audio: [...new Set(audio)] };
    }

    async function fromDirListing() {
        const albums = {};
        const walk = async (dirUrl, rel) => {
            const { dirs, files, audio } = await listDir(dirUrl);
            if (rel) ensureAlbum(albums, rel).push(...files);
            if (audio.length) music[rel] = audio;
            await Promise.all(dirs.map((dir) => {
                const name = decodeURIComponent(dir.split('/').filter(Boolean).pop());
                return walk(dir, rel ? rel + '/' + name : name);
            }));
        };
        await walk(CONFIG.root + '/', '');
        return albums;
    }

    // ------------------------------------------------------------------
    // 2. Menu + lưới ảnh
    // ------------------------------------------------------------------

    let albums = {};
    let current = [];   // danh sách url ảnh của album đang xem

    const baseName = (p) => p.split('/').pop();
    const hashOf = (p) => '#' + p.split('/').map(encodeURIComponent).join('/');
    const sortImages = (list) => list.slice().sort((a, b) => byName(fileName(a), fileName(b)));

    /** Album con trực tiếp của path ('' = cấp gốc), đã sắp xếp. */
    function childrenOf(path) {
        return Object.keys(albums)
            .filter((p) => parentPath(p) === path)
            .sort((a, b) => byName(baseName(a), baseName(b)));
    }

    /** Tổng số ảnh của album, tính cả album con. */
    function totalImages(path) {
        return Object.keys(albums)
            .filter((p) => p === path || p.startsWith(path + '/'))
            .reduce((n, p) => n + albums[p].length, 0);
    }

    /** Ảnh bìa: ảnh đầu tiên của album, nếu không có thì lấy trong album con. */
    function coverOf(path) {
        if (albums[path].length) return sortImages(albums[path])[0];
        for (const child of childrenOf(path)) {
            const c = coverOf(child);
            if (c) return c;
        }
        return null;
    }

    function renderMenu(active) {
        const menu = $('menu');
        const top = active.split('/')[0];
        menu.innerHTML = '';
        for (const path of childrenOf('')) {
            const item = document.createElement('div');
            item.className = 'menu-item';
            const a = document.createElement('a');
            a.href = hashOf(path);
            a.textContent = prettyName(baseName(path));
            a.title = `${totalImages(path)} ảnh`;
            if (path === top) a.classList.add('active');
            item.appendChild(a);

            const subs = childrenOf(path);
            if (subs.length) {
                a.classList.add('has-sub');
                const drop = document.createElement('div');
                drop.className = 'submenu';
                for (const sub of subs) {
                    const s = document.createElement('a');
                    s.href = hashOf(sub);
                    s.textContent = prettyName(baseName(sub));
                    if (active === sub || active.startsWith(sub + '/')) s.classList.add('active');
                    drop.appendChild(s);
                }
                item.appendChild(drop);
            }
            menu.appendChild(item);
        }
        menu.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => menu.classList.remove('open')));
    }

    function renderBreadcrumb(path) {
        const nav = $('breadcrumb');
        nav.innerHTML = '';
        const parts = path.split('/');
        if (parts.length < 2) return;
        parts.forEach((part, i) => {
            const p = parts.slice(0, i + 1).join('/');
            if (i) nav.append(' › ');
            if (i === parts.length - 1) {
                const span = document.createElement('span');
                span.textContent = prettyName(part);
                nav.appendChild(span);
            } else {
                const a = document.createElement('a');
                a.href = hashOf(p);
                a.textContent = prettyName(part);
                nav.appendChild(a);
            }
        });
    }

    function renderSubAlbums(path) {
        const box = $('subAlbums');
        box.innerHTML = '';
        for (const sub of childrenOf(path)) {
            const a = document.createElement('a');
            a.className = 'album-card';
            a.href = hashOf(sub);
            const cover = coverOf(sub);
            const thumb = document.createElement('div');
            thumb.className = 'album-cover';
            if (cover) {
                const img = document.createElement('img');
                img.loading = 'lazy';
                img.alt = '';
                img.onload = () => img.classList.add('loaded');
                img.src = cover;
                thumb.appendChild(img);
            } else {
                thumb.textContent = '🖼';
            }
            const info = document.createElement('div');
            info.className = 'album-info';
            const title = document.createElement('b');
            title.textContent = prettyName(baseName(sub));
            const meta = document.createElement('span');
            const nSub = childrenOf(sub).length;
            meta.textContent = `${totalImages(sub)} ảnh` + (nSub ? ` · ${nSub} album` : '');
            info.append(title, meta);
            a.append(thumb, info);
            box.appendChild(a);
        }
    }

    let slideList = []; // ảnh để trình chiếu: ảnh của album + mọi album con
    let slideMusic = []; // nhạc nền cho trình chiếu

    /** Nhạc của album; nếu không có thì của album cha, ... rồi nhạc chung trong gallery/. */
    function musicFor(path) {
        for (let p = path; ; p = parentPath(p)) {
            if (music[p] && music[p].length) return music[p].slice().sort((a, b) => byName(fileName(a), fileName(b)));
            if (p === '') return [];
        }
    }

    /** Ảnh của album rồi lần lượt ảnh của các album con (theo thứ tự). */
    function allImages(path) {
        return [...sortImages(albums[path]), ...childrenOf(path).flatMap(allImages)];
    }

    function showAlbum() {
        const hash = location.hash.slice(1).split('/').map((s) => { try { return decodeURIComponent(s); } catch (_) { return s; } }).join('/');
        const path = albums[hash] ? hash : childrenOf('')[0];
        const subs = childrenOf(path);

        renderMenu(path);
        renderBreadcrumb(path);
        renderSubAlbums(path);
        current = sortImages(albums[path]);

        const name = prettyName(baseName(path));
        $('albumTitle').textContent = name;
        $('albumCount').textContent = [subs.length && `${subs.length} album`, (current.length || !subs.length) && `${current.length} ảnh`]
            .filter(Boolean).join(' · ');
        $('imagesTitle').hidden = !(subs.length && current.length);
        slideList = allImages(path);
        slideMusic = musicFor(path);
        $('slideBtn').hidden = !slideList.length;
        $('slideBtn').textContent = `▶ Trình chiếu (${slideList.length})` + (slideMusic.length ? ' ♪' : '');
        $('slideBtn').title = slideMusic.length ? 'Có nhạc nền: ' + slideMusic.map(fileName).join(', ') : '';
        document.title = name + ' – Thư viện ảnh';
        window.scrollTo(0, 0);

        const grid = $('grid');
        grid.innerHTML = '';
        $('status').innerHTML = current.length || subs.length ? '' :
            `Album này chưa có ảnh. Hãy bỏ ảnh vào thư mục <code>${CONFIG.root}/${escapeHtml(path)}/</code> rồi push lên GitHub.`;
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

    // ------------------------------------------------------------------
    // 4. Trình chiếu (slideshow) toàn màn hình
    // ------------------------------------------------------------------

    const ss = { list: [], order: [], pos: 0, playing: true, shuffle: false, timer: 0, uiTimer: 0, front: null, token: 0 };

    function openSlideshow() {
        if (!slideList.length) return;
        ss.list = slideList.slice();
        ss.order = ss.list.map((_, i) => i);
        if (ss.shuffle) shuffleOrder();
        ss.pos = 0;
        ss.playing = true;
        $('slideshow').hidden = false;
        document.body.style.overflow = 'hidden';
        const el = $('slideshow');
        if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
        showUi();
        updatePlayBtn();
        showSlide();
        startMusic(slideMusic);
    }

    function closeSlideshow() {
        clearTimeout(ss.timer);
        ss.token++;
        stopMusic();
        $('slideshow').hidden = true;
        document.body.style.overflow = '';
        ['ssImgA', 'ssImgB'].forEach((id) => { $(id).classList.remove('on', 'kb'); $(id).removeAttribute('src'); });
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    }

    function shuffleOrder() {
        const o = ss.order;
        for (let i = o.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [o[i], o[j]] = [o[j], o[i]];
        }
    }

    function slideDuration() { return +$('ssSpeed').value; }

    function showSlide() {
        clearTimeout(ss.timer);
        const token = ++ss.token;
        const src = ss.list[ss.order[ss.pos]];
        const back = ss.front === $('ssImgA') ? $('ssImgB') : $('ssImgA');

        back.onload = () => {
            if (token !== ss.token) return;
            const dur = slideDuration();
            back.style.setProperty('--ss-dur', (dur + 1000) + 'ms');
            back.classList.add('on', 'kb');
            if (ss.front) ss.front.classList.remove('on', 'kb');
            ss.front = back;
            $('ssInfo').textContent = `${ss.pos + 1} / ${ss.list.length} · ${fileName(src)}`;
            startProgress();
            if (ss.playing) ss.timer = setTimeout(nextSlide, dur);
            // tải trước ảnh kế tiếp cho mượt
            new Image().src = ss.list[ss.order[(ss.pos + 1) % ss.list.length]];
        };
        back.removeAttribute('src'); // để onload luôn chạy, kể cả khi trùng ảnh cũ
        back.src = src;
    }

    function startProgress() {
        const bar = $('ssBar');
        bar.style.transition = 'none';
        bar.style.width = '0';
        if (!ss.playing) return;
        void bar.offsetWidth; // ép trình duyệt vẽ lại trước khi chạy hiệu ứng
        bar.style.transition = `width ${slideDuration()}ms linear`;
        bar.style.width = '100%';
    }

    function nextSlide() { ss.pos = (ss.pos + 1) % ss.list.length; showSlide(); }
    function prevSlide() { ss.pos = (ss.pos - 1 + ss.list.length) % ss.list.length; showSlide(); }

    function togglePlay() {
        ss.playing = !ss.playing;
        updatePlayBtn();
        clearTimeout(ss.timer);
        if (ss.playing) { startProgress(); ss.timer = setTimeout(nextSlide, slideDuration()); resumeMusic(); }
        else { startProgress(); pauseMusic(); }
        showUi();
    }

    // ---------- Nhạc nền ----------

    const bgm = new Audio();
    bgm.preload = 'auto';
    const mus = {
        list: [], idx: 0, fadeTimer: 0,
        volume: +(localStorage.getItem('gallery-volume') ?? 0.6),
        muted: localStorage.getItem('gallery-muted') === '1'
    };

    /** Đổi âm lượng từ từ tới `to` trong `ms` mili giây. */
    function fadeTo(to, ms, done) {
        clearInterval(mus.fadeTimer);
        const from = bgm.volume, steps = Math.max(1, Math.round(ms / 50));
        let i = 0;
        mus.fadeTimer = setInterval(() => {
            i++;
            bgm.volume = Math.min(1, Math.max(0, from + (to - from) * (i / steps)));
            if (i >= steps) { clearInterval(mus.fadeTimer); done && done(); }
        }, 50);
    }

    function startMusic(list) {
        mus.list = list;
        mus.idx = 0;
        $('ssMute').hidden = $('ssVolume').hidden = !list.length;
        updateMusicUi();
        if (list.length) playTrack();
    }

    function playTrack() {
        bgm.src = mus.list[mus.idx];
        bgm.muted = mus.muted;
        bgm.volume = 0;
        bgm.play().then(() => fadeTo(mus.volume, 1500)).catch(() => {});
        updateMusicUi();
    }

    // hết bài -> bài kế tiếp trong thư mục (lặp lại danh sách)
    bgm.addEventListener('ended', () => {
        if (!mus.list.length) return;
        mus.idx = (mus.idx + 1) % mus.list.length;
        playTrack();
    });
    // file lỗi -> thử bài kế tiếp (nếu chỉ có 1 bài thì thôi)
    bgm.addEventListener('error', () => {
        if (mus.list.length > 1 && !$('slideshow').hidden) {
            mus.idx = (mus.idx + 1) % mus.list.length;
            playTrack();
        }
    });

    function pauseMusic() { if (mus.list.length) fadeTo(0, 400, () => bgm.pause()); }
    function resumeMusic() {
        if (!mus.list.length) return;
        bgm.play().then(() => fadeTo(mus.volume, 800)).catch(() => {});
    }
    function stopMusic() {
        if (!mus.list.length) return;
        mus.list = [];
        fadeTo(0, 600, () => { bgm.pause(); bgm.removeAttribute('src'); bgm.load(); });
    }

    function toggleMute() {
        mus.muted = !mus.muted;
        bgm.muted = mus.muted;
        localStorage.setItem('gallery-muted', mus.muted ? '1' : '0');
        updateMusicUi();
    }

    function updateMusicUi() {
        $('ssMute').textContent = mus.muted ? '🔇' : '🔊';
        $('ssVolume').value = Math.round(mus.volume * 100);
        $('ssMusic').textContent = mus.list.length ? '♪ ' + fileName(mus.list[mus.idx]).replace(/\.[^.]+$/, '') : '';
    }

    function updatePlayBtn() {
        $('ssPlay').textContent = ss.playing ? '⏸' : '▶';
        $('ssShuffle').classList.toggle('on', ss.shuffle);
    }

    function showUi() {
        const el = $('slideshow');
        el.classList.add('show-ui');
        clearTimeout(ss.uiTimer);
        ss.uiTimer = setTimeout(() => { if (ss.playing) el.classList.remove('show-ui'); }, 2500);
    }

    function setupSlideshow() {
        $('slideBtn').onclick = openSlideshow;
        $('ssClose').onclick = closeSlideshow;
        $('ssMute').onclick = toggleMute;
        $('ssVolume').oninput = (e) => {
            mus.volume = e.target.value / 100;
            clearInterval(mus.fadeTimer);
            bgm.volume = mus.volume;
            localStorage.setItem('gallery-volume', mus.volume);
            if (mus.muted && mus.volume > 0) toggleMute();
        };
        $('ssPlay').onclick = togglePlay;
        $('ssNext').onclick = () => { nextSlide(); showUi(); };
        $('ssPrev').onclick = () => { prevSlide(); showUi(); };
        $('ssSpeed').onchange = () => { if (ss.playing) showSlide(); };
        $('ssShuffle').onclick = () => {
            const curr = ss.order[ss.pos];
            ss.shuffle = !ss.shuffle;
            ss.order = ss.list.map((_, i) => i);
            if (ss.shuffle) shuffleOrder();
            ss.pos = ss.order.indexOf(curr);
            updatePlayBtn();
        };
        $('ssFull').onclick = () => {
            if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
            else $('slideshow').requestFullscreen?.().catch(() => {});
        };

        const el = $('slideshow');
        el.addEventListener('mousemove', showUi);
        el.addEventListener('click', (e) => { if (e.target.classList.contains('ss-img')) showUi(); });

        // vuốt trái/phải trên điện thoại
        let touchX = null;
        el.addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX; }, { passive: true });
        el.addEventListener('touchend', (e) => {
            if (touchX === null) return;
            const dx = e.changedTouches[0].clientX - touchX;
            if (Math.abs(dx) > 50) (dx < 0 ? nextSlide : prevSlide)();
            touchX = null;
        });

        document.addEventListener('keydown', (e) => {
            if (el.hidden) return;
            if (e.key === 'Escape') closeSlideshow();
            else if (e.key === 'ArrowRight') nextSlide();
            else if (e.key === 'ArrowLeft') prevSlide();
            else if (e.key === ' ') { e.preventDefault(); togglePlay(); }
            else if (e.key === 'f' || e.key === 'F') $('ssFull').click();
            else if ((e.key === 'm' || e.key === 'M') && mus.list.length) toggleMute();
            else return;
            showUi();
        });
    }

    async function init() {
        setupLightbox();
        setupSlideshow();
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
