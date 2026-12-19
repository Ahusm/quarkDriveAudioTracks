// ==UserScript==
// @name         夸克网盘网页音轨切换
// @namespace    local.quark.audio.tracks
// @version      0.2.7
// @description  在夸克网盘原生底部控制栏中添加鼠标悬停展开、复用原生倍速菜单样式的多音轨切换菜单
// @license      GPL-3.0-only
// @match        https://pan.quark.cn/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(() => {
    'use strict';
    const languageNames = {
        zh: '中文', chi: '中文', zho: '中文', cmn: '普通话',
        yue: '粤语', 'zh-yue': '粤语', ja: '日语', jpn: '日语',
        en: '英语', eng: '英语', ko: '韩语', kor: '韩语',
        fr: '法语', fra: '法语', fre: '法语', de: '德语',
        deu: '德语', ger: '德语', es: '西班牙语', spa: '西班牙语',
        ru: '俄语', rus: '俄语', und: '未知语言'
    };
    let video = null, tracks = null, host = null, signature = '', open = false;
    let toolbar = null, toolbarObserver = null, closeTimer = null;
    let menuAnimation = null;
    // Ant Popover zoom-big（夸克 4.6.11 vendor.css / vendor.js）。
    const motionDuration = 200;
    const motionEnter = 'cubic-bezier(.08,.82,.17,1)';
    const motionLeave = 'cubic-bezier(.78,.14,.15,.86)';
    const trackEvents = ['addtrack', 'removetrack', 'change'];
    const videoEvents = ['loadedmetadata', 'emptied', 'play'];

    function title(t) {
        const lang = (t.language || '').trim().toLowerCase();
        const name = languageNames[lang] || languageNames[lang.split('-')[0]] || lang || '未知语言';
        const raw = (t.label || '').trim();
        const label = raw && !/^(soundhandler|audiohandler|audio|sound)$/i.test(raw) ? ` · ${raw}` : '';
        return `${name}${label}`;
    }

    function chooseVideo() {
        const fs = document.fullscreenElement;
        return Array.from(document.querySelectorAll('video')).filter(v => {
            const r = v.getBoundingClientRect();
            return r.width > 80 && r.height > 60 && (!fs || fs === v || fs.contains(v));
        }).sort((a, b) => {
            const score = v => {
                const r = v.getBoundingClientRect();
                return r.width * r.height * (v.paused ? 1 : 2);
            };
            return score(b) - score(a);
        })[0] || null;
    }

    function cancelClose() {
        if (closeTimer !== null) clearTimeout(closeTimer);
        closeTimer = null;
    }

    function stopMenuAnimation() {
        if (!menuAnimation) return;
        menuAnimation.onfinish = null;
        menuAnimation.cancel();
        menuAnimation = null;
    }

    function setOpen(value, immediate = false) {
        cancelClose();
        if (value && (!host?.isConnected || host.hidden || host.inert)) return;
        if (!host) {open = false; return;}
        if (open === value && !immediate) return;
        const menu = host.querySelector('.menu');
        const content = menu.querySelector('.ant-popover-content');
        // 快速反向悬停时从当前画面继续动画，避免突然跳回起始状态。
        let from = value ? {transform: 'scale(.8)', opacity: 0} : {transform: 'scale(1)', opacity: 1};
        if (menuAnimation && !menu.hidden) {
            const style = getComputedStyle(content);
            from = {transform: style.transform, opacity: Number(style.opacity)};
        }
        stopMenuAnimation();
        open = value;
        host.querySelector('.trigger').setAttribute('aria-expanded', String(open));
        if (!open && menu.contains(document.activeElement)) document.activeElement.blur();
        menu.inert = !open;
        menu.setAttribute('aria-hidden', String(!open));
        if (immediate || matchMedia('(prefers-reduced-motion: reduce)').matches || !content.animate) {
            menu.hidden = !open;
            return;
        }
        // 只缩放内容层，外层定位与透明鼠标桥保持不动。
        menu.hidden = false;
        const to = open ? {transform: 'scale(1)', opacity: 1} : {transform: 'scale(.8)', opacity: 0};
        const animation = content.animate([from, to], {
            duration: motionDuration,
            easing: open ? motionEnter : motionLeave,
            fill: 'both'
        });
        menuAnimation = animation;
        animation.onfinish = () => {
            if (menuAnimation !== animation) return;
            if (!open) menu.hidden = true;
            stopMenuAnimation();
        };
    }

    function createHost() {
        const el = document.createElement('div');
        el.id = 'quark-audio-track-menu';
        el.style.cssText = 'position:relative;flex:0 0 auto;align-self:center;z-index:2;pointer-events:none;';
        el.inert = true;
        // 夸克 4.6.11 原生倍速菜单使用 Ant Popover + Toolbar CSS Modules。
        // 使用普通 DOM，让网页原生样式直接生效；只补充定位、显隐及无障碍样式。
        const shadow = el;
        shadow.innerHTML = `<style>
            #quark-audio-track-menu {display:block;box-sizing:border-box;color:#fff;font-family:inherit;font-size:12px;line-height:1.5;}
            #quark-audio-track-menu[hidden],#quark-audio-track-menu .menu[hidden] {display:none !important;}
            #quark-audio-track-menu .trigger {display:block;box-sizing:border-box;height:60px;min-width:42px;padding:0 16px 0 0;margin:0;border:0;line-height:60px;font:inherit;line-height:60px;font-size:12px;font-weight:400;text-align:center;white-space:nowrap;background:transparent;color:#fff;cursor:pointer;}
            #quark-audio-track-menu .trigger:focus-visible,#quark-audio-track-menu .option:focus-visible {outline:1px solid #fff;outline-offset:-2px;border-radius:6px;}
            #quark-audio-track-menu .menu {position:absolute;top:auto;bottom:calc(100% + 4px);left:calc(50% - 8px);transform:translateX(-50%);width:max-content;padding:0 0 30px;z-index:1030;}
            /* HAR: #videoRef 顶部弹窗 padding-bottom:30px，Ant Popover offset:[0,-4]。 */
            #quark-audio-track-menu .menu::after {content:"";position:absolute;top:100%;left:0;right:0;height:4px;}
            /* 官方顶部弹窗以触发点为缩放中心：内容底部 + 30px padding + 4px offset。 */
            #quark-audio-track-menu .menu > .ant-popover-content {transform-origin:50% calc(100% + 34px);}
            /* 原生类名随版本变化时，使用 HAR 中相同的值作为局部后备样式。 */
            #quark-audio-track-menu .panel {background-color:rgba(34,34,34,.95);border-radius:10px;box-shadow:0 2px 8px rgba(0,0,0,.15);}
            #quark-audio-track-menu .ant-popover-inner-content {padding:6px;}
            #quark-audio-track-menu .options {width:88px;text-align:center;font-size:14px;color:#fff;font-weight:400;user-select:none;max-height:min(50vh,340px);overflow:auto;}
            #quark-audio-track-menu .option {margin:0 0 6px;height:32px;line-height:32px;cursor:pointer;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
            #quark-audio-track-menu .option[aria-checked="true"] {background-color:hsla(0,0%,100%,.2);border-radius:6px;}
            #quark-audio-track-menu .hint,#quark-audio-track-menu .status {padding:4px 6px;max-width:180px;color:#fff;font-size:12px;white-space:normal;}
            #quark-audio-track-menu .status:empty,#quark-audio-track-menu .hint:empty {display:none;}
        </style><button type="button" class="trigger" aria-haspopup="menu" aria-expanded="false">音轨</button>
        <div class="menu ant-popover ant-popover-placement-top Toolbar--video-popover--3KJCqhF" hidden inert aria-hidden="true"><div class="ant-popover-content"><div class="panel ant-popover-inner"><div class="ant-popover-inner-content"><div class="options Toolbar--speed-content--3YwfEz7" role="menu"></div><div class="hint"></div><div class="status" role="status"></div></div></div></div></div>`;
        // 阻止操作菜单时触发夸克播放器的点击播放或快捷键。
        for (const type of ['click','dblclick','pointerdown','pointerup','mousedown','mouseup','keydown','keyup']) {
            el.addEventListener(type, e => e.stopPropagation());
        }
        // 外层菜单的透明 padding 和 4px 透明桥连接按钮与弹窗，鼠标跨过间隙时不关闭。
        el.addEventListener('pointerenter', e => {
            if (e.pointerType === 'mouse' || e.pointerType === 'pen') setOpen(true);
        });
        el.addEventListener('pointerleave', e => {
            if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
            cancelClose();
            closeTimer = setTimeout(() => {
                if (host === el) setOpen(false);
            }, 180);
        });
        // 保留点击、键盘和触屏操作；鼠标点击已展开的按钮不会意外收起。
        let lastPointerType = '';
        const trigger = shadow.querySelector('.trigger');
        trigger.addEventListener('pointerdown', e => {lastPointerType = e.pointerType;});
        trigger.addEventListener('click', e => {
            setOpen(e.detail === 0 || lastPointerType === 'touch' ? !open : true);
            lastPointerType = '';
        });
        shadow.addEventListener('keydown', e => {
            if (e.key === 'Escape') {setOpen(false); shadow.querySelector('.trigger').focus();}
        });
        return el;
    }

    // 夸克 4.6.11 的真实 React 控制栏：#videoRef > foot-toolba-box。
    // 使用 CSS Modules 类名前缀兼容哈希变化，不改动 React 内部状态或原有控件。
    function findToolbar() {
        const root = video?.closest('#videoContainer, .video-container');
        const bar = root?.querySelector('#videoRef') || null;
        const fs = document.fullscreenElement;
        if (fs && (!bar || !fs.contains(bar))) return null;
        return bar;
    }

    function childWithPrefix(parent, prefix) {
        return Array.from(parent?.children || []).find(el =>
            Array.from(el.classList).some(c => c.startsWith(prefix))) || null;
    }

    function syncToolbar() {
        if (!host) return;
        const next = findToolbar();
        if (next !== toolbar) {
            toolbarObserver?.disconnect();
            toolbar = next;
            if (toolbar) {
                toolbarObserver = new MutationObserver(syncToolbar);
                toolbarObserver.observe(toolbar, {
                    attributes: true, attributeFilter: ['class', 'style', 'hidden', 'aria-hidden']
                });
            } else toolbarObserver = null;
        }
        let visible = false;
        if (toolbar?.isConnected && toolbar.contains(host) && !toolbar.hidden && toolbar.getAttribute('aria-hidden') !== 'true') {
            const classes = Array.from(toolbar.classList);
            const known = classes.some(c => /^Toolbar--video-toolbar--/.test(c));
            const style = getComputedStyle(toolbar);
            const shown = known
                ? classes.some(c => /^Toolbar--video-toolbar-show--/.test(c))
                : Number(style.opacity) > 0.05;
            visible = shown && style.display !== 'none' && style.visibility !== 'hidden';
        }
        visible = visible && !host.hidden && document.fullscreenElement !== video;
        if (!visible) {
            setOpen(false, true);
            if (host.contains(document.activeElement)) document.activeElement.blur();
        }
        // 作为原生控制栏的子节点，自动继承其透明度动画，不再重复淡入淡出。
        host.inert = !visible;
        host.style.pointerEvents = visible ? 'auto' : 'none';
    }

    function place() {
        if (!video) return;
        const bar = findToolbar();
        const row = childWithPrefix(bar, 'Toolbar--foot-toolba-box--');
        if (!row) {
            // 找不到已知结构时不遮挡画面，等待页面重建；不回退为悬浮按钮。
            if (host?.isConnected) {setOpen(false, true); host.remove();}
            return;
        }
        if (!host) host = createHost();
        const speed = childWithPrefix(row, 'Toolbar--video-toolbar-speed--');
        const quality = childWithPrefix(row, 'Toolbar--video-toolbar-quality--');
        const anchor = speed || quality;
        if (host.parentElement !== row || (anchor && host.nextElementSibling !== anchor)) {
            setOpen(false, true);
            row.insertBefore(host, anchor || null);
        }
    }


    // Persist only successful, explicit changes; never store audio or signed URLs.
    const AUDIO_MEMORY_KEY = 'quarkDriveAudioTracks:choices:v1';
    const AUDIO_MEMORY_LIMIT = 1000;
    let audioMemoryContext = null;
    const currentFid = () => (location.hash.match(/\/video\/([\da-f]{32})(?:[/?#]|$)/i)?.[1] || '').toLowerCase();
    const trackIdentity = t => [t.id, t.language, t.label, t.kind].map(v => String(v ?? '').trim());
    const trackSignature = list => JSON.stringify(Array.from(list || [], trackIdentity));
    const selectedOnly = (list, index) => Array.from(list).every((t, i) => !!t.enabled === (i === index));
    function loadAudioChoices() {
        try {
            const raw = JSON.parse(localStorage.getItem(AUDIO_MEMORY_KEY) || '{}');
            return Object.fromEntries(Object.entries(raw || {}).filter(([fid, r]) =>
                /^[a-f0-9]{32}$/.test(fid) && Array.isArray(r?.track) && r.track.length === 4 &&
                r.track.every(v => typeof v === 'string') && Number.isFinite(r.at))
                .sort((a,b) => b[1].at - a[1].at).slice(0, AUDIO_MEMORY_LIMIT));
        } catch { return {}; }
    }
    function rememberAudioChoice(fid, track) {
        if (!/^[a-f0-9]{32}$/.test(fid)) return;
        try {
            const choices = loadAudioChoices();
            choices[fid] = {track: trackIdentity(track), at: Date.now()};
            const latest = Object.entries(choices).sort((a,b) => b[1].at - a[1].at)
                .slice(0, AUDIO_MEMORY_LIMIT);
            localStorage.setItem(AUDIO_MEMORY_KEY, JSON.stringify(Object.fromEntries(latest)));
        } catch { /* Storage unavailable: switching still works. */ }
    }
    function matchAudioChoice(list, saved) {
        if (!Array.isArray(saved) || saved.length !== 4) return -1;
        const items = Array.from(list || [], trackIdentity);
        const sameMetadata = t => t.slice(1).every((v,i) => v === saved[i+1]);
        const matches = items.map((t,i) => sameMetadata(t) ? i : -1).filter(i => i >= 0);
        const exact = matches.filter(i => !!saved[0] && items[i][0] === saved[0]);
        if (exact.length === 1) return exact[0];
        // Never fall back to the index; ambiguous metadata is not a match.
        const meaningful = (saved[1] && saved[1] !== 'und') ||
            (saved[2] && !/^(soundhandler|audiohandler|audio|sound)$/i.test(saved[2]));
        return matches.length === 1 && meaningful ? matches[0] : -1;
    }
    function syncAudioMemory(restore = true) {
        const fid = currentFid();
        if (!video || !fid) { audioMemoryContext = null; return null; }
        const source = video.currentSrc || '';
        const old = audioMemoryContext;
        const sameMedia = old && old.video === video && old.source === source && old.tracks === tracks;
        if (!sameMedia || old.fid !== fid) {
            audioMemoryContext = {fid, video, source, tracks, done:false, attempted:null,
                stable:null, waiting:!!sameMedia, sawEmpty:!!(sameMedia && old.sawEmpty)};
        }
        const state = audioMemoryContext;
        if (state.waiting || !source || video.readyState < 1 || !tracks || tracks.length < 2) return null;
        if (!restore || state.done) return state;
        const sig = trackSignature(tracks);
        // Track lists may populate asynchronously. Require two stable polling observations.
        if (state.stable !== sig) {state.stable = sig; return state;}
        if (state.attempted === sig) return state;
        state.attempted = sig;
        const saved = loadAudioChoices()[fid];
        if (!saved) return state;
        const index = matchAudioChoice(tracks, saved.track);
        if (index >= 0 && (selectedOnly(tracks, index) || select(index, false, tracks[index]))) state.done = true;
        return state;
    }
    function audioMemoryMediaEvent(e) {
        const s = audioMemoryContext;
        if (!s || e?.currentTarget !== s.video) return;
        if (e.type === 'emptied') {
            s.waiting = true; s.sawEmpty = true; s.done = false; s.attempted = s.stable = null;
        } else if (e.type === 'loadedmetadata' && s.sawEmpty) {
            // The same video element can be reused for another file.
            if (s.fid === currentFid()) {s.waiting = false; s.sawEmpty = false;}
        }
    }
    function select(index, manual = true, expected = null) {
        if (!tracks || !tracks[index] || (expected && tracks[index] !== expected)) return false;
        const before = manual ? syncAudioMemory(false) : null;
        if (before) before.done = true;
        const target = tracks[index];
        const changed = !selectedOnly(tracks, index);
        try {
            // 先启用目标，再关闭其余音轨，避免暂时没有启用音轨。
            tracks[index].enabled = true;
            for (let i = 0; i < tracks.length; i++) {
                if (i !== index) tracks[i].enabled = false;
            }
            if (!selectedOnly(tracks, index)) throw new Error('浏览器未接受音轨切换');
            if (manual && changed && before && before === audioMemoryContext &&
                before.fid === currentFid() && before.video === video &&
                before.source === video.currentSrc && before.tracks === tracks && video.audioTracks === tracks && tracks[index] === target) {
                rememberAudioChoice(before.fid, target);
            }
            if (manual) setOpen(false);
            refresh(true);
            return true;
        } catch (e) {
            refresh(true);
            if (host && manual) host.querySelector('.status').textContent = `切换失败：${e.message}`;
            return false;
        }
    }

    function refresh(force = false) {
        if (!video) return;
        place();
        if (!host) return;
        if (!host.isConnected || document.fullscreenElement === video) {syncToolbar(); return;}
        const items = Array.from(tracks || []);
        const unsupported = !('audioTracks' in video);
        syncToolbar();
        const next = JSON.stringify([unsupported, ...items.map(t => [t.id,t.label,t.language,t.enabled])]);
        if (!force && next === signature) return;
        signature = next;
        const shadow = host;
        const current = items.findIndex(t => t.enabled);
        const hint = unsupported
            ? '请开启浏览器实验性 Web 平台功能并重启。'
            : items.length === 0 ? '暂未检测到音轨'
            : items.length === 1 ? '当前只有一个音轨，无需切换'
            : '';
        const trigger = shadow.querySelector('.trigger');
        trigger.textContent = '音轨';
        trigger.title = unsupported
            ? '浏览器音轨接口未启用'
            : hint || `当前音轨：${current < 0 ? '未选择' : title(items[current])}`;
        const options = shadow.querySelector('.options');
        options.replaceChildren();
        shadow.querySelector('.status').textContent = '';
        shadow.querySelector('.hint').textContent = hint;
        if (unsupported || items.length < 2) return;
        items.forEach((t, i) => {
            const b = document.createElement('p');
            b.className = 'option' + (t.enabled ? ' Toolbar--active--jfuE-3s' : '');
            b.tabIndex = 0;
            b.setAttribute('role','menuitemradio');
            b.setAttribute('aria-checked', String(t.enabled));
            b.textContent = title(t);
            b.title = title(t);
            b.addEventListener('click', e => { if (e.isTrusted) select(i, true, t); });
            b.addEventListener('keydown', e => {
                if (e.key === 'Enter' || e.key === ' ') {e.preventDefault(); if (e.isTrusted) select(i, true, t);}
            });
            options.appendChild(b);
        });
    }

    function onChange(e) {audioMemoryMediaEvent(e); refresh();}
    function detach() {
        cancelClose();
        stopMenuAnimation();
        for (const type of trackEvents) tracks?.removeEventListener(type, onChange);
        for (const type of videoEvents) video?.removeEventListener(type, onChange);
        toolbarObserver?.disconnect(); toolbarObserver = toolbar = null;
        host?.remove();
        video = tracks = host = null; signature = ''; open = false;
        audioMemoryContext = null;
    }
    function tick() {
        const next = chooseVideo();
        if (next !== video) {
            detach(); video = next;
            for (const type of videoEvents) video?.addEventListener(type, onChange);
        }
        if (!video) return;
        if ((video.audioTracks || null) !== tracks) {
            for (const type of trackEvents) tracks?.removeEventListener(type, onChange);
            tracks = video.audioTracks || null;
            for (const type of trackEvents) tracks?.addEventListener(type, onChange);
            signature = '';
        }
        syncAudioMemory();
        refresh();
    }
    document.addEventListener('fullscreenchange', tick);
    document.addEventListener('pointerdown', e => {
        if (open && host && !e.composedPath().includes(host)) setOpen(false);
    }, true);
    setInterval(tick, 500);
    tick();
})();
