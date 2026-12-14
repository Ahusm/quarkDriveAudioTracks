// ==UserScript==
// @name         夸克网盘网页音轨切换
// @namespace    local.quark.audio.tracks
// @version      0.1.1
// @description  为夸克网盘网页播放器添加随原生控制栏显隐的多音轨切换菜单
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
    let modifiedRoot = null, oldPosition = '', oldPriority = '';
    let toolbar = null, toolbarObserver = null;
    const trackEvents = ['addtrack', 'removetrack', 'change'];
    const videoEvents = ['loadedmetadata', 'emptied', 'play'];

    function title(t, i) {
        const lang = (t.language || '').trim().toLowerCase();
        const name = languageNames[lang] || languageNames[lang.split('-')[0]] || lang || '未知语言';
        const raw = (t.label || '').trim();
        const label = raw && !/^(soundhandler|audiohandler|audio|sound)$/i.test(raw) ? ` · ${raw}` : '';
        return `${name} · 音轨 ${i + 1}${label}`;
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

    function setOpen(value) {
        open = value;
        if (!host) return;
        host.shadowRoot.querySelector('.menu').hidden = !open;
        host.shadowRoot.querySelector('.trigger').setAttribute('aria-expanded', String(open));
    }

    function createHost() {
        const el = document.createElement('div');
        el.id = 'quark-audio-track-menu';
        el.style.cssText = 'position:absolute;top:56px;right:16px;z-index:2147483647;pointer-events:none;opacity:0;visibility:hidden;transition:opacity .5s,visibility 0s linear .5s;';
        el.inert = true;
        const shadow = el.attachShadow({mode: 'open'});
        shadow.innerHTML = `<style>
            :host {font: 13px/1.5 system-ui, "Microsoft YaHei", sans-serif; color:#fff;}
            button {font:inherit; color:inherit; cursor:pointer; border:0;}
            .trigger {background:rgba(22,22,22,.85); border:1px solid #ffffff30; padding:7px 12px; border-radius:6px;}
            .trigger:hover,.option:hover {background:#444;}
            .menu {position:absolute;top:calc(100% + 6px);right:0;width:max-content;min-width:180px;max-width:min(320px,75vw);max-height:50vh;overflow:auto;background:rgba(25,25,25,.96);border:1px solid #ffffff30;border-radius:8px;padding:5px;box-shadow:0 5px 22px #0006;}
            .menu[hidden] {display:none;}
            .heading,.hint {padding:6px 9px;color:#bbb;font-size:12px;}
            .option {display:flex;align-items:center;gap:10px;width:100%;text-align:left;background:none;padding:8px 9px;border-radius:4px;overflow-wrap:anywhere;}
            .option[aria-checked="true"] {color:#85b7ff;}
            .mark {margin-left:auto;flex-shrink:0;}
            .status {padding:6px 9px;color:#f4c78b;font-size:12px;}
            .status:empty {display:none;}
        </style><button type="button" class="trigger" aria-haspopup="menu" aria-expanded="false">音轨</button>
        <div class="menu" hidden><div class="heading">音轨选择</div><div class="options" role="menu"></div><div class="hint"></div><div class="status" role="status"></div></div>`;
        // 阻止操作菜单时触发夸克播放器的点击播放或快捷键。
        for (const type of ['click','dblclick','pointerdown','pointerup','mousedown','mouseup','keydown','keyup']) {
            el.addEventListener(type, e => e.stopPropagation());
        }
        shadow.querySelector('.trigger').addEventListener('click', () => setOpen(!open));
        shadow.addEventListener('keydown', e => {
            if (e.key === 'Escape') {setOpen(false); shadow.querySelector('.trigger').focus();}
        });
        return el;
    }

    // 夸克 4.6.11 的自定义工具栏：#videoRef，显示时添加
    // Toolbar--video-toolbar-show--<hash>。不用 Video.js 自带的 userActive 状态。
    function findToolbar() {
        const root = video?.closest('#videoContainer, .video-container');
        return root?.querySelector('#videoRef') || null;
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
        if (toolbar?.isConnected && !toolbar.hidden && toolbar.getAttribute('aria-hidden') !== 'true') {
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
            setOpen(false);
            host.shadowRoot.activeElement?.blur();
        }
        // 隐藏时立即停止交互，视觉上与原生工具栏使用相同的淡出时间。
        host.inert = !visible;
        host.style.pointerEvents = visible ? 'auto' : 'none';
        host.style.transition = visible ? 'opacity .5s, visibility 0s' : 'opacity .5s, visibility 0s linear .5s';
        host.style.visibility = visible ? 'visible' : 'hidden';
        host.style.opacity = visible ? '1' : '0';
    }

    function restoreRoot() {
        if (modifiedRoot && modifiedRoot.style.getPropertyValue('position') === 'relative' && !modifiedRoot.style.getPropertyPriority('position')) {
            if (oldPosition) modifiedRoot.style.setProperty('position', oldPosition, oldPriority);
            else modifiedRoot.style.removeProperty('position');
        }
        modifiedRoot = null;
    }

    function place() {
        if (!video) return;
        const fs = document.fullscreenElement;
        // 原生 video 元素自身全屏时，HTML 兄弟节点无法覆盖在它上方。
        if (fs === video) {if (host) host.hidden = true; return;}
        const player = video.closest('.video-js') || video.parentElement;
        const root = fs && fs.contains(video) && (!player || !fs.contains(player)) ? fs : player;
        if (!root) return;
        if (!host) host = createHost();
        if (host.parentElement !== root) {
            restoreRoot();
            if (getComputedStyle(root).position === 'static') {
                modifiedRoot = root;
                oldPosition = root.style.getPropertyValue('position');
                oldPriority = root.style.getPropertyPriority('position');
                root.style.setProperty('position', 'relative');
            }
            root.appendChild(host);
        }
    }

    function select(index) {
        if (!tracks || !tracks[index]) return;
        try {
            // 先启用目标，再关闭其余音轨，避免暂时没有启用音轨。
            tracks[index].enabled = true;
            for (let i = 0; i < tracks.length; i++) {
                if (i !== index) tracks[i].enabled = false;
            }
            if (!tracks[index].enabled) throw new Error('浏览器未接受音轨切换');
            setOpen(false);
            refresh(true);
        } catch (e) {
            refresh(true);
            if (host) host.shadowRoot.querySelector('.status').textContent = `切换失败：${e.message}`;
        }
    }

    function refresh(force = false) {
        if (!video) return;
        place();
        if (!host) return;
        if (document.fullscreenElement === video) {syncToolbar(); return;}
        const items = Array.from(tracks || []);
        const unsupported = !('audioTracks' in video);
        host.hidden = !unsupported && items.length < 2;
        syncToolbar();
        if (host.hidden) {setOpen(false); return;}
        const next = JSON.stringify([unsupported, ...items.map(t => [t.id,t.label,t.language,t.enabled])]);
        if (!force && next === signature) return;
        signature = next;
        const shadow = host.shadowRoot;
        const current = items.findIndex(t => t.enabled);
        shadow.querySelector('.trigger').textContent = unsupported ? '音轨：未启用' : `音轨 ${current < 0 ? '—' : current + 1}/${items.length} ▾`;
        const options = shadow.querySelector('.options');
        options.replaceChildren();
        shadow.querySelector('.status').textContent = '';
        shadow.querySelector('.hint').textContent = unsupported
            ? '请开启浏览器实验性 Web 平台功能并重启。'
            : '语言按文件元数据标注，同名音轨请试听区分。';
        items.forEach((t, i) => {
            const b = document.createElement('button');
            b.type = 'button'; b.className = 'option';
            b.setAttribute('role','menuitemradio');
            b.setAttribute('aria-checked', String(t.enabled));
            const name = document.createElement('span'); name.textContent = title(t, i);
            const mark = document.createElement('span'); mark.className = 'mark'; mark.textContent = t.enabled ? '✓' : '';
            b.append(name, mark);
            b.addEventListener('click', () => select(i));
            options.appendChild(b);
        });
    }

    function onChange() {refresh();}
    function detach() {
        for (const type of trackEvents) tracks?.removeEventListener(type, onChange);
        for (const type of videoEvents) video?.removeEventListener(type, onChange);
        toolbarObserver?.disconnect(); toolbarObserver = toolbar = null;
        host?.remove(); restoreRoot();
        video = tracks = host = null; signature = ''; open = false;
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
        refresh();
    }
    document.addEventListener('fullscreenchange', tick);
    document.addEventListener('pointerdown', e => {
        if (open && host && !e.composedPath().includes(host)) setOpen(false);
    }, true);
    setInterval(tick, 500);
    tick();
})();
