window.__ModuleLoader__.load({
  id: '@local/dsh-f10-runner',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useMemo, useRef, useState, useSyncExternalStore } = React
    const API = '/api/f10-runner'
    const PREFS_KEY = 'f10_runner_prefs_v1'
    const UPDATE_POLL_MS = 15 * 60 * 1000
    const UPDATE_SNOOZE_MS = 24 * 60 * 60 * 1000

    const states = {
      idle: '尚未启动',
      starting: '正在启动',
      'waiting-debugger': '等待调试器',
      running: '运行中',
      stopping: '正在停止',
      stopped: '已停止',
      failed: '失败',
    }

    const frameworkLabels = {
      f10: 'F10',
      f9: 'F9',
      frontend: '前端',
    }

    const ICONS = {
      play: 'M7 5.5 18.5 12 7 18.5z',
      debug: 'M5 8l4 4-4 4M11 16h8',
      restart: 'M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5',
      stop: 'M6.5 6.5h11v11h-11z',
      search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l4 4',
      copy: 'M9 9h10v10H9zM5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1',
      link: 'M9 12h6M7 8H6a4 4 0 0 0 0 8h1M17 8h1a4 4 0 0 1 0 8h-1',
      external: 'M14 5h5v5M10 14 19 5M19 13v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5',
      refresh: 'M4 12a8 8 0 0 1 14.9-4M20 4v5h-5M20 12a8 8 0 0 1-14.9 4M4 20v-5h5',
      trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
      db: 'M12 4c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3zM4 7v5c0 1.7 3.6 3 8 3s8-1.3 8-3V7M4 12v5c0 1.7 3.6 3 8 3s8-1.3 8-3v-5',
      eye: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
      save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',
      web: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3.6 9h16.8M3.6 15h16.8M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18',
      bolt: 'M13 2 4 14h7l-1 8 9-12h-7z',
      download: 'M12 4v11M7.5 11.5 12 16l4.5-4.5M5 20h14',
      folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
      chevron: 'm9 6 6 6-6 6',
      plus: 'M12 5v14M5 12h14',
      close: 'M6 6l12 12M18 6 6 18',
      back: 'M15 18l-6-6 6-6',
      pause: 'M8 5v14M16 5v14',
      stepOver: 'M5 14a7 7 0 0 1 13-3M15 7l4 4-4 1M4 18h16',
      stepInto: 'M12 4v11M8 11l4 4 4-4M5 19h14',
      stepOut: 'M12 15V4M8 8l4-4 4 4M5 19h14',
      fold: 'M7 4l5 5 5-5M7 20l5-5 5 5',
      unfold: 'M7 9l5-5 5 5M7 15l5 5 5-5',
      panelLeft: 'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM9 4v16',
      pkg: 'M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3zM12 12l8-4.5M12 12v9M12 12L4 7.5',
      file: 'M6 3h8l4 4v14H6zM14 3v4h4',
      target: 'M12 3v3M12 18v3M3 12h3M18 12h3M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
      settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3h.1a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8v.1a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z',
    }

    const css = [
      '.f10-panel{--f10-ink:var(--dsw-alias-label-primary,#1f2329);--f10-faint:var(--dsw-alias-label-secondary,#646a73);--f10-muted:var(--dsw-alias-label-tertiary,var(--f10-faint));--f10-surface:var(--dsw-alias-bg-layer-1,#ffffff);--f10-raised:var(--dsw-alias-bg-layer-2,#f5f7fa);--f10-hover-bg:var(--dsw-alias-interactive-bg-hover,color-mix(in srgb,var(--f10-ink) 6%,transparent));--f10-line:var(--dsw-alias-border-l1,color-mix(in srgb,var(--f10-ink) 12%,transparent));--f10-line-strong:var(--dsw-alias-border-l2,color-mix(in srgb,var(--f10-ink) 22%,transparent));--f10-accent:#0e8388;--f10-accent-hover:#0a6c70;--f10-accent-ink:#ffffff;--f10-accent-soft:color-mix(in srgb,var(--f10-accent) 11%,transparent);--f10-ok:var(--dsw-alias-state-success-primary,#15804d);--f10-ok-hover:color-mix(in srgb,var(--f10-ok) 88%,#000000);--f10-ok-ink:#ffffff;--f10-warn:var(--dsw-alias-state-warning-primary,var(--dsw-alias-state-warn-primary,#b25e09));--f10-bad:var(--dsw-alias-state-error-primary,var(--dsw-alias-state-danger-primary,#c93b3b));--f10-info:var(--dsw-alias-state-business-primary,#1e5ec8);--f10-code-bg:color-mix(in srgb,var(--f10-raised) 55%,var(--f10-surface));--f10-code-ink:var(--f10-ink);--f10-code-line:var(--f10-line);--f10-code-gutter-bg:color-mix(in srgb,var(--f10-raised) 88%,var(--f10-surface));--f10-code-gutter-hover:color-mix(in srgb,var(--f10-ink) 7%,var(--f10-code-bg));--f10-code-gutter-paused:color-mix(in srgb,var(--f10-warn) 22%,var(--f10-code-bg));--f10-code-gutter-ink:var(--f10-muted);--f10-log-err:color-mix(in srgb,var(--f10-bad) 85%,var(--f10-ink));--f10-log-wrn:color-mix(in srgb,var(--f10-warn) 82%,var(--f10-ink));--f10-log-acc:var(--f10-accent);--f10-j-kw:#7c3aed;--f10-j-ann:#9a6700;--f10-j-str:#116329;--f10-j-com:#6e7781;--f10-j-num:#bc4c00;--f10-scroll-thumb:color-mix(in srgb,var(--f10-ink) 20%,transparent);--f10-scroll-thumb-hover:color-mix(in srgb,var(--f10-ink) 32%,transparent);--f10-backdrop:rgba(15,23,42,.34);--f10-shadow:0 8px 24px rgba(15,23,42,.12);--f10-shadow-lg:0 16px 40px rgba(15,23,42,.18);color-scheme:light;position:relative;display:flex;flex-direction:column;box-sizing:border-box;width:100%;height:100%;min-height:0;overflow:hidden;color:var(--f10-ink);background:var(--f10-surface);font:13px/1.45 "Segoe UI","Microsoft YaHei",sans-serif}',
      '.f10-panel--embedded{height:100%;max-height:min(82vh,980px);min-height:0}',
      '.f10-panel--embedded .f10-modal-backdrop{align-items:stretch;padding:12px}',
      '.f10-panel--embedded .f10-modal{height:100%;max-height:none;max-width:760px}',
      '.f10-panel[data-theme=dark]{--f10-ink:var(--dsw-alias-label-primary,#e6edf3);--f10-faint:var(--dsw-alias-label-secondary,#919dab);--f10-muted:var(--dsw-alias-label-tertiary,#6e7b88);--f10-surface:var(--dsw-alias-bg-layer-1,#161b22);--f10-raised:var(--dsw-alias-bg-layer-2,#1f252e);--f10-hover-bg:var(--dsw-alias-interactive-bg-hover,color-mix(in srgb,var(--f10-ink) 6%,transparent));--f10-line:var(--dsw-alias-border-l1,color-mix(in srgb,var(--f10-ink) 12%,transparent));--f10-line-strong:var(--dsw-alias-border-l2,color-mix(in srgb,var(--f10-ink) 22%,transparent));--f10-accent:#37b6bb;--f10-accent-hover:#4acace;--f10-accent-ink:#06282b;--f10-ok:var(--dsw-alias-state-success-primary,#48c68f);--f10-ok-hover:color-mix(in srgb,var(--f10-ok) 85%,#ffffff);--f10-ok-ink:#06281b;--f10-warn:var(--dsw-alias-state-warning-primary,var(--dsw-alias-state-warn-primary,#e2ac57));--f10-bad:var(--dsw-alias-state-error-primary,var(--dsw-alias-state-danger-primary,#ef7070));--f10-info:var(--dsw-alias-state-business-primary,#7cb7ff);--f10-code-bg:color-mix(in srgb,#000000 28%,var(--f10-surface));--f10-code-ink:color-mix(in srgb,var(--f10-ink) 92%,#c9d8e4);--f10-code-line:var(--f10-line);--f10-code-gutter-bg:color-mix(in srgb,#000000 28%,var(--f10-surface));--f10-code-gutter-hover:color-mix(in srgb,var(--f10-ink) 7%,var(--f10-code-bg));--f10-code-gutter-paused:color-mix(in srgb,var(--f10-warn) 22%,var(--f10-code-bg));--f10-code-gutter-ink:var(--f10-muted);--f10-log-err:#ff9e96;--f10-log-wrn:#f4cc86;--f10-log-acc:#7fd2d6;--f10-j-kw:#c792ea;--f10-j-ann:#e2ac57;--f10-j-str:#8bd696;--f10-j-com:#738d9b;--f10-j-num:#f78c6c;--f10-scroll-thumb:color-mix(in srgb,var(--f10-ink) 22%,transparent);--f10-scroll-thumb-hover:color-mix(in srgb,var(--f10-ink) 36%,transparent);--f10-backdrop:rgba(0,0,0,.56);--f10-shadow:0 8px 24px rgba(0,0,0,.38);--f10-shadow-lg:0 14px 38px rgba(0,0,0,.48);color-scheme:dark}',
      '.f10-panel *{box-sizing:border-box}',
      '.f10-panel :is(input,textarea)::placeholder{color:var(--f10-muted);opacity:.9}',
      '.f10-panel select option{background:var(--f10-surface);color:var(--f10-ink)}',
      '.f10-panel :is(button,a,select,input,textarea):focus-visible{outline:2px solid var(--f10-accent);outline-offset:1px}',
      '.f10-panel svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;flex:none}',
      '.f10-shell{display:grid;grid-template-columns:312px minmax(0,1fr);grid-template-rows:minmax(0,1fr);flex:1 1 auto;min-height:0;overflow:hidden}',
      '.f10-shell--single{grid-template-columns:minmax(0,1fr)}',
      '.f10-sidebar{display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--f10-line);background:var(--f10-raised)}',
      '.f10-side-head{padding:10px 10px 9px;border-bottom:1px solid var(--f10-line);display:flex;flex-direction:column;gap:7px;flex:0 0 auto}',
      '.f10-side-title-row{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}',
      '.f10-brand{display:flex;align-items:center;gap:7px;min-width:0}',
      '.f10-mark{flex:none;width:24px;height:24px;border-radius:6px;display:grid;place-items:center;background:linear-gradient(135deg,#0d6f74,#28a6ab);color:#fff;font:700 10px Consolas,monospace}',
      '.f10-side-title{font-size:13.5px;font-weight:700;white-space:nowrap}',
      '.f10-side-tools{display:flex;align-items:center;gap:5px;flex-wrap:wrap;width:100%}',
      '.f10-side-tools-right{margin-left:auto;display:inline-flex;align-items:center;gap:4px}',
      ".f10-badge{display:inline-flex;align-items:center;gap:4px;padding:1px 6px;border-radius:999px;font:600 11px Consolas,\"Microsoft YaHei\",sans-serif;border:1px solid var(--f10-line);background:var(--f10-surface);color:var(--f10-faint);white-space:nowrap;flex:none}",
      '.f10-badge--ok{border-color:color-mix(in srgb,var(--f10-ok) 38%,transparent);background:color-mix(in srgb,var(--f10-ok) 11%,transparent);color:var(--f10-ok)}',
      '.f10-badge--warn{border-color:color-mix(in srgb,var(--f10-warn) 40%,transparent);background:color-mix(in srgb,var(--f10-warn) 11%,transparent);color:var(--f10-warn)}',
      '.f10-badge--accent{border-color:color-mix(in srgb,var(--f10-accent) 42%,transparent);background:var(--f10-accent-soft);color:var(--f10-accent)}',
      '.f10-badge--f9{border-color:color-mix(in srgb,var(--f10-info) 38%,transparent);background:color-mix(in srgb,var(--f10-info) 11%,transparent);color:var(--f10-info)}',
      '.f10-badge--f10{border-color:color-mix(in srgb,var(--f10-accent) 42%,transparent);background:var(--f10-accent-soft);color:var(--f10-accent)}',
      '.f10-badge--fe{border-color:color-mix(in srgb,var(--f10-ok) 38%,transparent);background:color-mix(in srgb,var(--f10-ok) 11%,transparent);color:var(--f10-ok)}',
      '.f10-pills{display:flex;gap:6px}',
      '.f10-pill{flex:1 1 0;min-height:27px;padding:2px 8px;border-radius:6px;border:1px solid var(--f10-line);background:var(--f10-surface);color:var(--f10-faint);font:inherit;font-size:11.5px;font-weight:600;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:5px;transition:border-color .15s,background .15s,color .15s}',
      '.f10-pill[aria-pressed=true]{border-color:var(--f10-accent);background:var(--f10-accent-soft);color:var(--f10-ink)}',
      '.f10-panel :is(select,input[type=text],input[type=password],input[type=number],input[type=search]){min-height:29px;width:100%;border:1px solid var(--f10-line);border-radius:6px;background:var(--f10-surface);color:var(--f10-ink);padding:4px 8px;font:inherit;font-size:12px}',
      '.f10-panel select{cursor:pointer}',
      '.f10-panel :is(select,input,textarea):disabled{cursor:default;opacity:.55}',
      '.f10-search{position:relative;width:100%}',
      '.f10-search svg{position:absolute;left:9px;top:50%;transform:translateY(-50%);width:13px;height:13px;stroke:var(--f10-faint);pointer-events:none}',
      '.f10-panel .f10-search input{padding-left:28px}',
      '.f10-list{flex:1 1 auto;min-height:0;overflow:auto;padding:6px;display:flex;flex-direction:column;gap:5px}',
      '.f10-folder-box{border:1px solid var(--f10-line);border-radius:7px;background:var(--f10-surface);overflow:hidden;flex:none;transition:border-color .15s,background .15s}',
      '.f10-folder-box:hover{border-color:color-mix(in srgb,var(--f10-accent) 42%,var(--f10-line))}',
      '.f10-folder-box[data-selected=true]{border-color:var(--f10-accent);background:color-mix(in srgb,var(--f10-accent) 6%,var(--f10-surface))}',
      '.f10-folder-head{display:flex;align-items:center;justify-content:space-between;gap:4px;padding:5px 6px;background:color-mix(in srgb,var(--f10-ink) 2.5%,transparent)}',
      '.f10-folder-caret{border:0;background:transparent;color:var(--f10-faint);width:20px;height:20px;padding:0;border-radius:4px;display:grid;place-items:center;cursor:pointer;flex:none}',
      '.f10-folder-caret:hover{background:var(--f10-hover-bg);color:var(--f10-ink)}',
      '.f10-folder-caret svg{transition:transform .15s}',
      '.f10-folder-caret[data-open=true] svg{transform:rotate(90deg)}',
      '.f10-folder-main{border:0;background:transparent;color:inherit;font:inherit;display:flex;align-items:center;gap:6px;min-width:0;flex:1 1 auto;text-align:left;cursor:pointer;padding:2px 3px;border-radius:4px}',
      '.f10-folder-main svg{color:var(--f10-accent);opacity:.9}',
      '.f10-folder-main:hover{color:var(--f10-accent)}',
      '.f10-folder-name{font-size:12.5px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}',
      '.f10-folder-count{font-size:11px;color:var(--f10-faint);white-space:nowrap;flex:none}',
      '.f10-folder-actions{display:flex;align-items:center;gap:3px;flex:none}',
      '.f10-folder-apps{margin:3px 5px 5px 15px;padding-left:10px;border-left:1px solid var(--f10-line-strong);display:flex;flex-direction:column;gap:2px}',
      '.f10-item{border:0;border-radius:5px;background:transparent;padding:5px 7px;cursor:pointer;display:flex;flex-direction:column;gap:2px;transition:background .15s,box-shadow .15s;text-align:left;width:100%;color:inherit;font:inherit;flex:none}',
      '.f10-item:hover{background:var(--f10-hover-bg)}',
      '.f10-item[data-selected=true]{background:color-mix(in srgb,var(--f10-accent) 13%,var(--f10-surface));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--f10-accent) 45%,transparent)}',
      '.f10-item-top{display:flex;align-items:center;justify-content:space-between;gap:5px}',
      '.f10-item-title{display:flex;align-items:center;gap:5px;min-width:0;flex:1 1 auto}',
      '.f10-item-name{font-size:12.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}',
      '.f10-item-right{display:inline-flex;align-items:center;gap:4px;flex:none}',
      '.f10-item-port{font:11px Consolas,monospace;color:var(--f10-faint)}',
      '.f10-item-sub{display:flex;align-items:center;gap:6px;row-gap:2px;flex-wrap:wrap;padding-left:12px;font-size:11px;color:var(--f10-faint);min-width:0}',
      '.f10-item-state{flex:none;font-weight:600}',
      '.f10-main-sub-row{display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0;flex:0 0 100%}',
      '.f10-item-state--bad{color:var(--f10-bad)}',
      '.f10-item-state--warn{color:var(--f10-warn)}',
      '.f10-item-state--accent{color:var(--f10-accent)}',
      '.f10-item-subpath{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}',
      '.f10-dot{width:7px;height:7px;border-radius:50%;background:var(--f10-muted);flex:none}',
      '.f10-dot[data-state=running]{background:var(--f10-ok)}',
      '.f10-dot[data-state=failed]{background:var(--f10-bad)}',
      '.f10-dot:is([data-state=starting],[data-state=waiting-debugger],[data-state=stopping]){background:var(--f10-warn)}',
      '.f10-mini-btn{min-height:21px;padding:1px 6px;border-radius:5px;border:1px solid var(--f10-line);background:var(--f10-surface);color:var(--f10-ink);font:inherit;font-size:11px;font-weight:600;cursor:pointer;flex:none;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;transition:background .15s,border-color .15s}',
      '.f10-mini-btn--start{border-color:color-mix(in srgb,var(--f10-accent) 45%,transparent);background:color-mix(in srgb,var(--f10-accent) 9%,var(--f10-surface));color:var(--f10-accent)}',
      '.f10-mini-btn--start:hover:not(:disabled){background:color-mix(in srgb,var(--f10-accent) 16%,var(--f10-surface));border-color:var(--f10-accent)}',
      '.f10-mini-btn--stop{border-color:color-mix(in srgb,var(--f10-bad) 45%,transparent);background:color-mix(in srgb,var(--f10-bad) 9%,var(--f10-surface));color:var(--f10-bad)}',
      '.f10-mini-btn--stop:hover:not(:disabled){background:color-mix(in srgb,var(--f10-bad) 16%,var(--f10-surface));border-color:var(--f10-bad)}',
      '.f10-mini-btn--visit{border-color:color-mix(in srgb,var(--f10-ok) 48%,transparent);background:color-mix(in srgb,var(--f10-ok) 13%,var(--f10-surface));color:var(--f10-ok)}',
      '.f10-mini-btn--visit:hover{background:color-mix(in srgb,var(--f10-ok) 20%,var(--f10-surface));border-color:var(--f10-ok)}',
      '.f10-mini-btn--ghost{border-color:transparent;background:transparent;color:var(--f10-faint);padding:1px 4px}',
      '.f10-mini-btn--ghost:hover{color:var(--f10-ink);background:var(--f10-hover-bg)}',
      '.f10-hover-x{opacity:0;pointer-events:none;transition:opacity .12s,color .12s,background .12s}',
      '.f10-folder-head:hover .f10-hover-x,.f10-folder-head:focus-within .f10-hover-x,.f10-item:hover .f10-hover-x,.f10-item:focus-within .f10-hover-x{opacity:.85;pointer-events:auto}',
      '.f10-hover-x:hover{opacity:1;color:var(--f10-bad);background:color-mix(in srgb,var(--f10-bad) 14%,transparent)}',
      '@media (hover:none){.f10-hover-x{opacity:.75;pointer-events:auto}}',
      '.f10-side-undo{flex:0 0 auto;border-top:1px solid color-mix(in srgb,var(--f10-accent) 40%,transparent);background:color-mix(in srgb,var(--f10-accent) 10%,var(--f10-surface));padding:7px 9px;display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px}',
      '.f10-side-undo-text{min-width:0;flex:1 1 auto}',
      '.f10-side-undo-title{font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--f10-ink)}',
      '.f10-side-undo-sub{font-size:11px;color:var(--f10-faint)}',
      '.f10-mini-btn:disabled{opacity:.42;cursor:default}',
      '.f10-main{display:flex;flex-direction:column;min-width:0;min-height:0;overflow:hidden;background:var(--f10-surface)}',
      '.f10-head{padding:12px 16px;border-bottom:1px solid var(--f10-line);background:var(--f10-surface);display:flex;flex-direction:column;gap:8px;flex:0 0 auto}',
      '.f10-head-row{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}',
      '.f10-head-info{min-width:0;flex:1 1 240px}',
      '.f10-head-title{display:flex;align-items:center;gap:7px;flex-wrap:wrap}',
      '.f10-head-title h2{margin:0;font-size:15.5px;font-weight:700;letter-spacing:-.01em}',
      '.f10-path{margin-top:2px;font:11.5px/1.35 Consolas,"Microsoft YaHei",monospace;color:var(--f10-faint);overflow-wrap:anywhere}',
      '.f10-status{display:inline-flex;align-items:center;gap:6px;padding:2px 9px;border-radius:999px;border:1px solid var(--f10-line);background:var(--f10-raised);font-size:11.5px;font-weight:600;white-space:nowrap;color:var(--f10-ink)}',
      '.f10-head-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}',
      '.f10-btn{min-height:29px;border:1px solid var(--f10-line);border-radius:6px;background:var(--f10-surface);color:var(--f10-ink);padding:4px 10px;font:inherit;font-size:12px;font-weight:600;display:inline-flex;align-items:center;justify-content:center;gap:5px;cursor:pointer;text-decoration:none;transition:background .15s,border-color .15s}',
      '.f10-btn:hover:not(:disabled){border-color:var(--f10-accent);background:var(--f10-accent-soft)}',
      '.f10-btn:disabled{opacity:.42;cursor:default}',
      '.f10-btn--primary{background:var(--f10-accent);border-color:var(--f10-accent);color:var(--f10-accent-ink)}',
      '.f10-btn--primary:hover:not(:disabled){background:var(--f10-accent-hover);border-color:var(--f10-accent-hover);color:var(--f10-accent-ink)}',
      '.f10-btn--success{background:var(--f10-ok);border-color:var(--f10-ok);color:var(--f10-ok-ink)}',
      '.f10-btn--success:hover:not(:disabled){background:var(--f10-ok-hover);border-color:var(--f10-ok-hover);color:var(--f10-ok-ink)}',
      '.f10-btn--danger{color:var(--f10-bad)}',
      '.f10-main-dd{position:relative;display:inline-flex}',
      '.f10-main-dd-menu{position:absolute;right:0;top:calc(100% + 4px);z-index:40;min-width:340px;background:var(--f10-raised);border:1px solid var(--f10-line);border-radius:8px;box-shadow:0 8px 24px color-mix(in srgb,var(--f10-ink) 22%,transparent);padding:4px;display:flex;flex-direction:column;gap:2px}',
      '.f10-main-dd-row{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:6px}',
      '.f10-main-dd-row:hover{background:var(--f10-hover-bg)}',
      '.f10-main-dd-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:12px Consolas,"Microsoft YaHei",monospace}',
      '.f10-main-dd-port{font:11px Consolas,monospace;color:var(--f10-faint);flex:none}',
      '.f10-main-jump{cursor:pointer}',
      '.f10-main-jump:hover{text-decoration:underline}',
      '.f10-btn--danger:hover:not(:disabled){border-color:var(--f10-bad);background:color-mix(in srgb,var(--f10-bad) 12%,transparent)}',
      '.f10-btn--sm{min-height:25px;padding:2px 8px;font-size:11.5px}',
      '.f10-subbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px}',
      '.f10-inline-field{display:inline-flex;align-items:center;gap:6px}',
      '.f10-inline-field label{font-size:11.5px;color:var(--f10-faint);white-space:nowrap}',
      '.f10-inline-field select{width:auto;min-width:130px;min-height:27px;padding:2px 7px}',
      '.f10-chips{display:flex;align-items:center;gap:6px;flex-wrap:wrap}',
      '.f10-chip{display:inline-flex;align-items:center;gap:5px;padding:3px 8px;border-radius:6px;border:1px solid var(--f10-line);background:var(--f10-raised);font:11.5px Consolas,"Microsoft YaHei",monospace;color:var(--f10-ink);max-width:100%;overflow-wrap:anywhere}',
      '.f10-link{color:var(--f10-accent);text-decoration:none;display:inline-flex;align-items:center;gap:4px}',
      '.f10-link:hover{text-decoration:underline}',
      '.f10-notice{padding:7px 10px;border-radius:6px;border:1px solid color-mix(in srgb,var(--f10-warn) 38%,transparent);background:color-mix(in srgb,var(--f10-warn) 10%,var(--f10-surface));color:color-mix(in srgb,var(--f10-warn) 68%,var(--f10-ink));font-size:12px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;overflow-wrap:anywhere}',
      '.f10-notice--info{border-color:color-mix(in srgb,var(--f10-accent) 32%,transparent);background:color-mix(in srgb,var(--f10-accent) 8%,var(--f10-surface));color:var(--f10-faint)}',
      '.f10-update-notice{flex:none;margin:8px 12px 0}',
      '.f10-update-notice strong{color:var(--f10-ink);margin-right:8px}',
      '.f10-update-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}',
      '.f10-sidebar-icon{position:relative;display:inline-flex;font:600 10px Consolas,monospace}',
      '.f10-sidebar-update-dot{position:absolute;top:-3px;right:-5px;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-error-primary,#d94a4a)}',
      '.f10-notice--error{border-color:color-mix(in srgb,var(--f10-bad) 42%,transparent);background:color-mix(in srgb,var(--f10-bad) 10%,var(--f10-surface));color:var(--f10-log-err)}',
      '.f10-notice--ok{border-color:color-mix(in srgb,var(--f10-ok) 40%,transparent);background:color-mix(in srgb,var(--f10-ok) 10%,var(--f10-surface));color:color-mix(in srgb,var(--f10-ok) 75%,var(--f10-ink))}',
      '.f10-tabs{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0 16px;border-bottom:1px solid var(--f10-line);background:var(--f10-raised);flex:0 0 auto}',
      '.f10-tab-list{display:flex;gap:4px}',
      '.f10-tab{position:relative;padding:9px 12px;border:0;background:transparent;color:var(--f10-faint);font:inherit;font-size:12.5px;font-weight:600;cursor:pointer;display:inline-flex;align-items:center;gap:6px;transition:color .15s}',
      '.f10-tab:hover{color:var(--f10-ink)}',
      '.f10-tab[aria-selected=true]{color:var(--f10-ink)}',
      '.f10-tab[aria-selected=true]::after{content:"";position:absolute;left:8px;right:8px;bottom:0;height:2px;background:var(--f10-accent);border-radius:2px}',
      '.f10-dirty-dot{width:6px;height:6px;border-radius:50%;background:var(--f10-warn)}',
      '.f10-body{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;padding:12px 16px;overflow:hidden}',
      '.f10-body--scroll{overflow:auto;gap:12px}',
      '.f10-log-tools{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;flex:0 0 auto}',
      '.f10-seg{display:inline-flex;padding:2px;border-radius:7px;border:1px solid var(--f10-line);background:var(--f10-raised);gap:2px;flex:none}',      '.f10-seg-item{border:0;background:transparent;color:var(--f10-faint);font:inherit;font-size:11.5px;padding:3px 9px;border-radius:5px;cursor:pointer;white-space:nowrap}',
      '.f10-seg-item[aria-pressed=true]{background:var(--f10-surface);color:var(--f10-ink);font-weight:600;box-shadow:0 1px 2px color-mix(in srgb,var(--f10-ink) 12%,transparent)}',
      // 更新打包失败时的构建输出面板
      '.f10-pkg-log{border:1px solid var(--f10-line-strong);border-radius:8px;background:var(--f10-code-bg);overflow:hidden;display:flex;flex-direction:column;min-height:0}',
      '.f10-pkg-log-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border-bottom:1px solid var(--f10-line);background:var(--f10-raised);flex-wrap:wrap}',
      '.f10-pkg-log-title{font-size:11.5px;font-weight:700;color:var(--f10-bad)}',
      '.f10-pkg-log-path{padding:4px 8px;font:10.5px Consolas,"Microsoft YaHei",monospace;color:var(--f10-faint);border-bottom:1px solid var(--f10-line);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.f10-pkg-log-body{margin:0;padding:8px;max-height:240px;overflow:auto;font:11.5px/1.5 Consolas,"Microsoft YaHei",monospace;color:var(--f10-code-ink);white-space:pre-wrap;word-break:break-all}',
      '.f10-log-search{flex:1 1 150px;min-width:120px}',
      '.f10-toggle{display:inline-flex;align-items:center;gap:4px;font-size:11.5px;color:var(--f10-faint);white-space:nowrap;cursor:pointer}',
      '.f10-toggle input{accent-color:var(--f10-accent);width:13px;height:13px;margin:0}',
      // 环境配置里的滑动开关（外部容器启用/关闭）
      '.f10-switch{display:inline-flex;align-items:center;gap:7px;font-size:11.5px;font-weight:600;color:var(--f10-ink);white-space:nowrap;cursor:pointer;user-select:none;position:relative}',
      '.f10-switch input{position:absolute;opacity:0;width:0;height:0;margin:0}',
      '.f10-switch-track{position:relative;flex:none;width:32px;height:18px;border-radius:9px;background:var(--f10-line-strong);transition:background .15s}',
      '.f10-switch input:checked + .f10-switch-track{background:var(--f10-accent)}',
      '.f10-switch-track::after{content:"";position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:transform .15s}',
      '.f10-switch input:checked + .f10-switch-track::after{transform:translateX(14px)}',
      '.f10-switch input:focus-visible + .f10-switch-track{outline:2px solid color-mix(in srgb,var(--f10-accent) 55%,transparent);outline-offset:2px}',
      '.f10-switch input:disabled + .f10-switch-track{opacity:.55}',
      '.f10-switch input:disabled ~ *{cursor:default}',
      '.f10-count{font:11.5px Consolas,monospace;color:var(--f10-faint);margin-left:auto}',
      '.f10-console{flex:1 1 auto;min-height:180px;overflow:auto;border:1px solid var(--f10-code-line);border-radius:8px;background:var(--f10-code-bg);color:var(--f10-code-ink);padding:10px 12px;font:12px/1.6 "Cascadia Code",Consolas,"Microsoft YaHei",monospace;font-variant-ligatures:none;font-feature-settings:"liga" 0,"calt" 0;white-space:pre-wrap;overflow-wrap:anywhere}',
      '.f10-console::-webkit-scrollbar,.f10-list::-webkit-scrollbar,.f10-body--scroll::-webkit-scrollbar,.f10-events-list::-webkit-scrollbar{width:8px;height:8px}',
      '.f10-console::-webkit-scrollbar-thumb,.f10-list::-webkit-scrollbar-thumb,.f10-body--scroll::-webkit-scrollbar-thumb,.f10-events-list::-webkit-scrollbar-thumb{background:var(--f10-scroll-thumb);border-radius:4px}',
      '.f10-console::-webkit-scrollbar-thumb:hover,.f10-list::-webkit-scrollbar-thumb:hover,.f10-body--scroll::-webkit-scrollbar-thumb:hover,.f10-events-list::-webkit-scrollbar-thumb:hover{background:var(--f10-scroll-thumb-hover)}',
      '.f10-log-line{padding:1px 0}',
      '.f10-log-error{color:var(--f10-log-err)}',
      '.f10-log-warn{color:var(--f10-log-wrn)}',
      '.f10-log-accent{color:var(--f10-log-acc)}',
      '.f10-log-collapsed{color:var(--f10-faint);font-style:italic;user-select:none}',
      '.f10-phases{display:flex;flex-direction:column;gap:4px;padding:6px 10px;border:1px solid var(--f10-line);border-radius:6px;background:var(--f10-raised)}',
      '.f10-phases-head{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11.5px;font-weight:700;color:var(--f10-ink)}',
      '.f10-phases-diff{font-weight:500;color:var(--f10-muted)}',
      '.f10-phases-diff.is-slow{color:var(--f10-warn)}',
      '.f10-phases-diff.is-fast{color:var(--f10-ok)}',
      '.f10-phases-bars{display:flex;gap:2px;height:16px;align-items:stretch}',
      '.f10-phase{display:flex;align-items:center;justify-content:center;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;border-radius:3px;font:10.5px Consolas,"Microsoft YaHei",monospace;background:color-mix(in srgb,var(--f10-accent) 20%,transparent);color:var(--f10-ink);min-width:0}',
      '.f10-port-list{display:flex;flex-direction:column;gap:8px}',
      '.f10-port-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 10px;border:1px solid var(--f10-line);border-radius:8px;background:var(--f10-raised);flex-wrap:wrap}',
      '.f10-port-main{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap}',
      '.f10-port-title{font:700 12px Consolas,"Microsoft YaHei",monospace;color:var(--f10-ink)}',
      '.f10-port-state{font-size:11.5px;color:var(--f10-muted)}',
      '.f10-port-state.is-bad{color:var(--f10-bad)}',
      '.f10-port-state.is-ok{color:var(--f10-ok)}',
      '.f10-port-actions{display:flex;gap:6px;align-items:center}',
      '.f10-pkg-diff{display:flex;flex-direction:column;gap:4px;padding:8px 10px;border:1px solid var(--f10-line);border-radius:8px;background:var(--f10-raised);font-size:11.5px;overflow-wrap:anywhere}',
      '.f10-pkg-diff-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
      '.f10-diff-add{color:var(--f10-ok)}',
      '.f10-diff-chg{color:var(--f10-warn)}',
      '.f10-diff-del{color:var(--f10-bad)}',
      '.f10-recent{border-bottom:1px solid var(--f10-line);padding-bottom:2px;margin-bottom:2px}',
      '.f10-recent-hint{padding:4px 8px;font-size:11.5px;color:var(--f10-faint)}',
      '.f10-recent-row .f10-dbg-tree-sub{margin-left:auto}',
      '.f10-log-line[title^="跳到源码"]:hover{background:color-mix(in srgb,var(--f10-accent) 14%,transparent);border-radius:3px}',
      '.f10-empty{color:var(--f10-muted);font-style:italic}',
      '.f10-cfg-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:9px 12px;border:1px solid var(--f10-line);border-radius:8px;background:var(--f10-raised);flex:0 0 auto}',
      '.f10-cfg-card{border:1px solid var(--f10-line);border-radius:8px;background:var(--f10-raised);padding:12px;display:flex;flex-direction:column;gap:10px}',
      '.f10-cfg-card--warn{border-color:color-mix(in srgb,var(--f10-warn) 55%,transparent)}',
      '.f10-cfg-card-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
      '.f10-cfg-title{font-size:12.5px;font-weight:700;display:inline-flex;align-items:center;gap:6px}',
      '.f10-cfg-sub{font:11.5px Consolas,monospace;color:var(--f10-faint)}',
      '.f10-form-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px}',
      '.f10-field{display:flex;flex-direction:column;gap:4px;min-width:0}',
      '.f10-field--full{grid-column:1 / -1}',
      '.f10-field-label{font-size:11.5px;color:var(--f10-faint);display:flex;align-items:center;justify-content:space-between;gap:6px}',
      '.f10-input-group{display:flex;gap:6px;align-items:center}',
      '.f10-input-group input{flex:1 1 auto;min-width:0}',
      '.f10-editor{flex:1 1 auto;min-height:260px;width:100%;resize:none;border:1px solid var(--f10-code-line);border-radius:8px;background:var(--f10-code-bg);color:var(--f10-code-ink);padding:12px;font:12px/1.6 "Cascadia Code",Consolas,"Microsoft YaHei",monospace;font-variant-ligatures:none;font-feature-settings:"liga" 0,"calt" 0;tab-size:4}',
      '.f10-empty-panel{margin:auto;max-width:480px;border:1px solid var(--f10-line);border-radius:10px;background:var(--f10-raised);padding:18px;display:flex;flex-direction:column;gap:10px}',
      '.f10-ov-card{border:1px solid var(--f10-line);border-radius:8px;background:var(--f10-raised);padding:11px 13px;display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;transition:border-color .15s}',
      '.f10-ov-card:hover{border-color:color-mix(in srgb,var(--f10-accent) 48%,transparent)}',
      '.f10-ov-info{min-width:0;flex:1 1 260px;display:flex;flex-direction:column;gap:6px}',
      '.f10-ov-title{display:flex;align-items:center;gap:7px;flex-wrap:wrap}',
      '.f10-ov-name{border:0;background:transparent;color:var(--f10-ink);font:inherit;font-size:13.5px;font-weight:700;padding:0;cursor:pointer;text-align:left}',
      '.f10-ov-name:hover{color:var(--f10-accent);text-decoration:underline}',
      '.f10-ov-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap;flex:none}',
      '.f10-events-card{border:1px solid var(--f10-line);border-radius:8px;background:var(--f10-raised);overflow:hidden}',
      '.f10-events-head{padding:8px 12px;border-bottom:1px solid var(--f10-line);display:flex;align-items:center;justify-content:space-between;gap:8px}',
      '.f10-events-list{max-height:220px;overflow:auto;padding:8px 12px;display:flex;flex-direction:column;gap:5px;font:12px Consolas,"Microsoft YaHei",monospace}',
      '.f10-event-row{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;padding:3px 0;border-bottom:1px solid var(--f10-line)}',
      '.f10-event-row:last-child{border-bottom:0}',
      '.f10-toast{position:absolute;bottom:14px;right:16px;z-index:30;max-width:420px;border:1px solid var(--f10-accent);border-radius:8px;background:var(--f10-surface);box-shadow:var(--f10-shadow);padding:10px 12px;display:flex;flex-direction:column;gap:7px;font-size:12px}',
      '.f10-modal-backdrop{position:absolute;inset:0;z-index:40;background:var(--f10-backdrop);backdrop-filter:blur(2px);display:flex;align-items:center;justify-content:center;padding:16px}',
      '.f10-modal{width:100%;max-width:560px;max-height:85vh;display:flex;flex-direction:column;border:1px solid var(--f10-line);border-radius:10px;background:var(--f10-surface);box-shadow:var(--f10-shadow-lg);overflow:hidden}',
      '.f10-modal--wide{max-width:740px}',
      '.f10-env-hint{font:11px/1.4 Consolas,"Microsoft YaHei",monospace;color:var(--f10-faint);overflow-wrap:anywhere}',
      '.f10-env-hint--warn{color:var(--f10-warn)}',
      '.f10-env-hint--err{color:var(--f10-bad)}',
      '.f10-env-field--warn input,.f10-env-field--focus input{border-color:var(--f10-warn);box-shadow:0 0 0 1px color-mix(in srgb,var(--f10-warn) 35%,transparent)}',
      '.f10-env-alert{border:1px solid color-mix(in srgb,var(--f10-warn) 45%,transparent);border-radius:8px;background:color-mix(in srgb,var(--f10-warn) 9%,var(--f10-surface));padding:10px 12px;display:flex;flex-direction:column;gap:7px}',
      '.f10-env-alert-title{font-size:12.5px;font-weight:700;color:var(--f10-warn);display:flex;align-items:center;justify-content:space-between;gap:8px}',
      '.f10-env-alert-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12px;padding:4px 8px;border-radius:6px;border:1px solid var(--f10-line);background:var(--f10-surface)}',
      '.f10-modal-head{padding:11px 14px;border-bottom:1px solid var(--f10-line);display:flex;align-items:center;justify-content:space-between;gap:8px;flex:0 0 auto}',
      '.f10-modal-head h3{margin:0;font-size:14px;font-weight:700}',
      '.f10-modal-body{padding:14px;overflow:auto;display:flex;flex-direction:column;gap:12px;flex:1 1 auto;min-height:0}',
      '.f10-modal-foot{padding:10px 14px;border-top:1px solid var(--f10-line);display:flex;align-items:center;justify-content:flex-end;gap:8px;flex:0 0 auto}',
      '.f10-clean-list{border:1px solid var(--f10-line);border-radius:8px;overflow:hidden}',
      '.f10-side-subhead{padding:9px 10px 8px;border-bottom:1px solid var(--f10-line);display:flex;flex-direction:column;gap:7px;flex:0 0 auto;background:color-mix(in srgb,var(--f10-ink) 2.5%,transparent)}',
      '.f10-side-subback{display:flex;align-items:center;justify-content:space-between;gap:6px}',
      '.f10-dbg-topbar{padding:7px 12px;border-bottom:1px solid var(--f10-line);background:var(--f10-raised);display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;flex:0 0 auto}',
      '.f10-dbg-topbar-left{display:flex;align-items:center;gap:7px;min-width:0;flex:1 1 220px;flex-wrap:wrap}',
      '.f10-dbg-topbar-title{font-size:13.5px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.f10-dbg-wrap{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;gap:6px;padding:8px 10px;overflow:hidden;background:var(--f10-surface)}',
      '.f10-dbg-editor{flex:1 1 auto;min-height:160px;display:flex;flex-direction:column;min-width:0;border:1px solid var(--f10-line);border-radius:8px;background:var(--f10-raised);overflow:hidden}',
      '.f10-dbg-pane{display:flex;flex-direction:column;min-width:0;min-height:0;border:1px solid var(--f10-line);border-radius:8px;background:var(--f10-raised);overflow:hidden}',
      '.f10-dbg-pane-head{padding:6px 10px;border-bottom:1px solid var(--f10-line);display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;font-weight:700;flex:0 0 auto;background:color-mix(in srgb,var(--f10-ink) 2.5%,transparent)}',
      // 已打开文件标签栏（IDE 风格，横向可滚动）
      '.f10-filetabs{display:flex;align-items:stretch;gap:2px;padding:4px 6px 0;overflow-x:auto;overflow-y:hidden;flex:0 0 auto;border-bottom:1px solid var(--f10-line);background:var(--f10-raised);scrollbar-width:thin}',
      '.f10-filetabs::-webkit-scrollbar{height:4px}',
      '.f10-filetabs::-webkit-scrollbar-thumb{background:var(--f10-scroll-thumb);border-radius:2px}',
      '.f10-filetabs-item{display:flex;align-items:center;gap:5px;max-width:190px;min-width:0;padding:4px 6px 4px 8px;border-radius:6px 6px 0 0;border:1px solid transparent;border-bottom:0;color:var(--f10-faint);font-size:11.5px;cursor:pointer;flex:none;background:transparent;user-select:none}',
      '.f10-filetabs-item:hover{background:var(--f10-hover-bg);color:var(--f10-ink)}',
      '.f10-filetabs-item[data-active=true]{background:var(--f10-surface);border-color:var(--f10-line);color:var(--f10-ink);font-weight:600;box-shadow:inset 0 2px 0 var(--f10-accent)}',
      '.f10-filetabs-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}',
      '.f10-filetabs-close{border:0;background:transparent;color:inherit;padding:0;width:14px;height:14px;display:inline-flex;align-items:center;justify-content:center;border-radius:3px;cursor:pointer;opacity:.55;flex:none}',
      '.f10-filetabs-close:hover{opacity:1;background:color-mix(in srgb,var(--f10-ink) 12%,transparent)}',
      '.f10-filetabs-close svg{width:10px;height:10px}',
      '.f10-dbg-head-left{display:flex;align-items:center;gap:6px;min-width:0;flex:1 1 auto}',
      '.f10-dbg-crumb{display:flex;align-items:center;gap:5px;min-width:0;overflow:hidden;font-weight:600;color:var(--f10-faint);font-size:12px}',
      '.f10-dbg-crumb strong{color:var(--f10-ink);font-weight:700;white-space:nowrap}',
      '.f10-dbg-crumb span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.f10-dbg-find{display:flex;align-items:center;gap:4px;flex:none}',
      '.f10-dbg-find input{min-height:24px;height:24px;width:165px;padding:2px 7px;font-size:11.5px}',
      '.f10-dbg-tree{flex:1 1 auto;min-height:0;overflow:auto;padding:5px;display:flex;flex-direction:column;gap:1px;background:var(--f10-surface)}',
      '.f10-dbg-tree-row{border:0;border-radius:5px;background:transparent;color:var(--f10-ink);font:inherit;font-size:12px;padding:3.5px 6px;text-align:left;cursor:pointer;display:flex;align-items:center;gap:5px;min-width:100%;width:max-content;flex:none}',
      '.f10-dbg-tree-row:hover{background:var(--f10-hover-bg)}',
      '.f10-dbg-tree-more{flex:none;width:16px;text-align:center;line-height:1;color:var(--f10-faint);opacity:0;cursor:pointer;border-radius:4px;font-size:14px;transition:opacity .12s}',
      '.f10-dbg-tree-row:hover .f10-dbg-tree-more,.f10-dbg-tree-row:focus-visible .f10-dbg-tree-more{opacity:1}',
      '.f10-dbg-tree-more:hover{background:var(--f10-hover-bg);color:var(--f10-ink)}',
      '.f10-dbg-tree-row[data-selected=true]{background:color-mix(in srgb,var(--f10-accent) 14%,var(--f10-surface));color:var(--f10-ink);font-weight:600;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--f10-accent) 45%,transparent)}',
      '.f10-dbg-tree-row[data-empty=true]{opacity:.52}',
      '.f10-dbg-tree-caret{transition:transform .12s;color:var(--f10-faint)}',
      '.f10-dbg-tree-caret[data-open=true]{transform:rotate(90deg)}',
      '.f10-dbg-tree-group{margin-left:10px;padding-left:8px;border-left:1px solid var(--f10-line-strong);display:flex;flex-direction:column;gap:1px}',
      // 右键菜单：紧贴光标、阴影浮层，避免侧栏滚动裁切
      '.f10-ctx-menu{position:fixed;z-index:60;min-width:168px;padding:4px;border-radius:8px;background:var(--f10-surface);border:1px solid var(--f10-line-strong);box-shadow:0 10px 26px rgba(0,0,0,.22);display:flex;flex-direction:column;gap:1px}',
      '.f10-ctx-title{padding:4px 8px 5px;font-size:11px;font-weight:600;color:var(--f10-faint);border-bottom:1px solid var(--f10-line-strong);margin-bottom:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.f10-ctx-item{border:0;background:transparent;color:var(--f10-ink);font:inherit;font-size:12px;padding:6px 8px;border-radius:5px;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:12px;text-align:left;width:100%}',
      '.f10-ctx-item:hover{background:var(--f10-hover-bg)}',
      '.f10-ctx-hint{font-size:10.5px;color:var(--f10-faint);font-variant-numeric:tabular-nums}',
      // 内联重命名输入框：占满行宽，与树行同高
      '.f10-dbg-rename{flex:1 1 auto;min-width:0;border:1px solid var(--f10-accent);border-radius:4px;background:var(--f10-surface);color:var(--f10-ink);font:inherit;font-size:12px;padding:1px 4px;outline:none}',
      '.f10-dbg-tree-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:1 1 auto}',
      // 全包名节点：完整显示包名（超长时由树容器横向滚动，不再截断成 GSJ…）
      '.f10-dbg-tree-label--pkg{flex:0 0 auto;overflow:visible;text-overflow:clip}',
      '.f10-dbg-tree-sub{font:10.5px Consolas,monospace;color:var(--f10-faint);max-width:96px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:none}',
      // 预编译诊断条：位于编辑器顶部，错误行号可点击跳转
      '.f10-javadiag{flex:0 0 auto;padding:5px 10px;font-size:11.5px;border-bottom:1px solid var(--f10-line);display:flex;flex-direction:column;gap:3px;max-height:170px;overflow:auto}',
      '.f10-javadiag--checking{color:var(--f10-faint)}',
      '.f10-javadiag--warn{color:var(--f10-warn)}',
      '.f10-javadiag--error{background:color-mix(in srgb,var(--f10-bad) 9%,var(--f10-surface));color:var(--f10-bad)}',
      '.f10-javadiag-head{display:flex;align-items:center;justify-content:space-between;gap:8px;font-weight:700}',
      '.f10-javadiag-hint{font-weight:400;font-size:10.5px;color:var(--f10-muted)}',
      '.f10-javadiag-list{display:flex;flex-direction:column;gap:1px;min-height:0}',
      '.f10-javadiag-item{border:0;background:transparent;font:inherit;font-size:11.5px;color:inherit;padding:2px 4px;border-radius:4px;cursor:pointer;display:flex;gap:8px;align-items:baseline;text-align:left;width:100%;min-width:0}',
      '.f10-javadiag-item:hover{background:color-mix(in srgb,var(--f10-bad) 14%,transparent)}',
      '.f10-javadiag-line{flex:none;font:10.5px Consolas,monospace;opacity:.85;min-width:64px}',
      '.f10-javadiag-msg{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.f10-javadiag-more{font-size:10.5px;color:var(--f10-muted)}',
      '.f10-javadiag-note{font-size:10.5px;color:var(--f10-muted);line-height:1.5}',
      '.f10-dbg-tree-cnt{font:10.5px Consolas,monospace;color:var(--f10-faint);flex:none}',
      '.f10-dbg-tree-c{width:14px;height:14px;border-radius:50%;display:inline-grid;place-items:center;font:700 9.5px Consolas,monospace;background:color-mix(in srgb,var(--f10-info) 15%,transparent);color:var(--f10-info);border:1px solid color-mix(in srgb,var(--f10-info) 35%,transparent);flex:none}',
      '.f10-dbg-tree-bp{width:6px;height:6px;border-radius:50%;background:var(--f10-bad);flex:none}',
      // tab-size 必须与 edit 层 textarea 一致（都为 4）：textarea 的选区、光标位置都按它自己的
      // 制表宽度换算，两层的 tab 宽度不同时，Tab 缩进的文件框选会出现「高亮错位、只盖住缩进」的现象
      '.f10-dbg-code{flex:1 1 auto;min-height:0;overflow:auto;background:var(--f10-code-bg);color:var(--f10-code-ink);font:12.5px/1.6 "Cascadia Code",Consolas,"Microsoft YaHei",monospace;font-variant-ligatures:none;font-feature-settings:"liga" 0,"calt" 0;padding:6px 0;tab-size:4}',
      '.f10-dbg-line{display:flex;align-items:stretch;min-height:20px;padding:0 12px 0 0;border-left:3px solid transparent;min-width:max-content}',
      '.f10-dbg-line:hover{background:color-mix(in srgb,var(--f10-accent) 8%,transparent)}',
      '.f10-dbg-line--bp{background:color-mix(in srgb,var(--f10-bad) 11%,transparent)}',
      '.f10-dbg-line--paused{background:color-mix(in srgb,var(--f10-warn) 18%,transparent);border-left-color:var(--f10-warn)}',
      '.f10-dbg-line--find{background:color-mix(in srgb,var(--f10-accent) 13%,transparent)}',
      // 预编译错误行：整行淡红底 + 左侧红条，行号栏同步标红，悬停显示错误信息
      '.f10-dbg-line--err{background:color-mix(in srgb,var(--f10-bad) 14%,transparent);border-left-color:var(--f10-bad)}',
      '.f10-dbg-line--err .f10-dbg-src{text-decoration:underline wavy color-mix(in srgb,var(--f10-bad) 65%,transparent);text-underline-offset:3px}',
      '.f10-dbg-gutter-row--err{color:var(--f10-bad);font-weight:700;background:color-mix(in srgb,var(--f10-bad) 12%,transparent)}',
      '.f10-dbg-gutter{width:54px;flex:none;display:inline-flex;align-items:center;justify-content:flex-end;gap:5px;padding-right:8px;color:var(--f10-code-gutter-ink);user-select:none;cursor:pointer;border-right:1px solid var(--f10-code-line);position:sticky;left:0;background:var(--f10-code-gutter-bg)}',
      '.f10-dbg-gutter:hover{background:var(--f10-code-gutter-hover);color:var(--f10-ink)}',
      '.f10-dbg-code--edit{display:flex;flex-direction:row;align-items:stretch;padding:0;overflow:hidden}',
'.f10-dbg-gutter-col{width:54px;flex:none;overflow:hidden;position:relative;background:var(--f10-code-gutter-bg);border-right:1px solid var(--f10-code-line)}',
'.f10-dbg-gutter-inner{position:absolute;top:0;left:0;right:0;will-change:transform}',
'.f10-dbg-gutter-row{height:20px;display:flex;align-items:center;justify-content:flex-end;gap:4px;padding-right:8px;color:var(--f10-code-gutter-ink);font:12.5px/20px "Cascadia Code",Consolas,"Microsoft YaHei",monospace;font-variant-ligatures:none;font-feature-settings:"liga" 0,"calt" 0;cursor:pointer;user-select:none;flex:none}',
'.f10-dbg-gutter-row:hover{background:var(--f10-code-gutter-hover);color:var(--f10-ink)}',
'.f10-dbg-gutter-row--bp .f10-dbg-bp-dot{background:var(--f10-bad);box-shadow:0 0 0 2px color-mix(in srgb,var(--f10-bad) 25%,transparent)}',
'.f10-dbg-gutter-row--paused{color:var(--f10-log-wrn);font-weight:700}',
'.f10-dbg-code-main{flex:1 1 auto;position:relative;min-width:0;overflow:hidden}',
'.f10-dbg-highlight{position:absolute;top:0;left:0;min-width:100%;will-change:transform}',
'.f10-dbg-code--edit .f10-dbg-line{border-left:0;padding-right:14px}',
'.f10-dbg-code--edit .f10-dbg-line:hover{background:transparent}',
'.f10-dbg-edit{position:absolute;top:0;left:0;width:100%;height:100%;margin:0;resize:none;border:0;outline:none;background:transparent;color:transparent;caret-color:var(--f10-code-ink);font:12.5px/20px "Cascadia Code",Consolas,"Microsoft YaHei",monospace;font-variant-ligatures:none;font-feature-settings:"liga" 0,"calt" 0;padding:0 14px 0 12px;white-space:pre;tab-size:4;overflow:auto;z-index:2}',
'.f10-dbg-edit::selection{background:color-mix(in srgb,var(--f10-accent) 32%,transparent)}',
      // 隐藏 textarea 原生纵向滚动条（悬停会显示文本竖线光标），改用右侧可控的自定义轨道
      '.f10-dbg-edit::-webkit-scrollbar:vertical{width:0}',
      '.f10-dsb-vsbar{position:absolute;top:0;right:0;bottom:0;width:12px;cursor:default;z-index:3}',
      '.f10-dsb-vsbar-thumb{position:absolute;right:2px;width:8px;border-radius:4px;background:var(--f10-scroll-thumb);cursor:default}',
      '.f10-dsb-vsbar:hover .f10-dsb-vsbar-thumb,.f10-dsb-vsbar-thumb:hover{background:var(--f10-scroll-thumb-hover)}',
      // Epoint 运行视图激活时隐藏会话的 chat 宽度拖拽条（面板卸载后自动恢复）
      '[data-conversation-content]:has(.f10-panel) [data-width-handle]{display:none !important}',
      '.f10-dbg-line:hover .f10-dbg-gutter{background:var(--f10-code-gutter-hover)}',
      '.f10-dbg-line--paused .f10-dbg-gutter{background:var(--f10-code-gutter-paused);color:var(--f10-log-wrn);font-weight:700}',
      '.f10-dbg-bp-dot{width:8px;height:8px;border-radius:50%;background:transparent;flex:none}',
      '.f10-dbg-line--bp .f10-dbg-bp-dot{background:var(--f10-bad);box-shadow:0 0 0 2px color-mix(in srgb,var(--f10-bad) 25%,transparent)}',
      '.f10-dbg-src{flex:1 1 auto;padding-left:12px;white-space:pre;overflow-wrap:normal;tab-size:4}',
      '.f10-j-kw{color:var(--f10-j-kw);font-weight:600}',
      '.f10-j-ann{color:var(--f10-j-ann)}',
      '.f10-j-str{color:var(--f10-j-str)}',
      '.f10-j-com{color:var(--f10-j-com);font-style:italic}',
      '.f10-j-num{color:var(--f10-j-num)}',
      '.f10-dbg-mark{background:color-mix(in srgb,var(--f10-warn) 34%,transparent);color:var(--f10-ink);border-radius:2px;padding:0 1px}',
      '.f10-dbg-bottom{flex:0 0 220px;min-height:0;border:1px solid var(--f10-line);border-radius:8px;background:var(--f10-raised);display:flex;flex-direction:column;overflow:hidden}',
      '.f10-dbg-bottom--collapsed{flex:0 0 auto}',
      '.f10-dbg-toolhead{padding:5px 8px;border-bottom:1px solid var(--f10-line);display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;background:color-mix(in srgb,var(--f10-ink) 2.5%,transparent);flex:0 0 auto}',
      '.f10-dbg-bottom--collapsed .f10-dbg-toolhead{border-bottom:0}',
      '.f10-dbg-actions{display:flex;align-items:center;gap:5px;flex-wrap:wrap}',
      '.f10-dbg-subtabs{display:inline-flex;align-items:center;gap:3px;padding:2px;border-radius:6px;background:var(--f10-surface);border:1px solid var(--f10-line)}',
      '.f10-dbg-subtab{border:0;border-radius:4px;background:transparent;color:var(--f10-faint);font:inherit;font-size:11.5px;font-weight:600;padding:2px 8px;cursor:pointer;display:inline-flex;align-items:center;gap:5px;white-space:nowrap}',
      '.f10-dbg-subtab[aria-selected=true]{background:var(--f10-accent-soft);color:var(--f10-ink)}',
      '.f10-dbg-bottom-body{flex:1 1 auto;min-height:0;overflow:hidden;display:flex;flex-direction:column;background:var(--f10-surface)}',
      '.f10-dbg-split{flex:1 1 auto;min-height:0;display:grid;grid-template-columns:minmax(220px,38%) minmax(0,1fr);grid-template-rows:minmax(0,1fr);overflow:hidden}',
      '.f10-dbg-col{display:flex;flex-direction:column;min-width:0;min-height:0;overflow:hidden}',
      '.f10-dbg-col:first-child{border-right:1px solid var(--f10-line)}',
      '.f10-dbg-col-head{padding:5px 9px;border-bottom:1px solid var(--f10-line);font-size:11.5px;font-weight:700;color:var(--f10-faint);display:flex;align-items:center;justify-content:space-between;gap:8px;flex:0 0 auto;background:var(--f10-raised)}',
      '.f10-dbg-col-head span{white-space:nowrap}',
      '.f10-dbg-scroll{flex:1 1 auto;min-height:0;overflow:auto;padding:6px 8px;display:flex;flex-direction:column;gap:4px;font:11.5px/1.45 Consolas,"Microsoft YaHei",monospace}',
      '.f10-dbg-scroll--code{background:var(--f10-code-bg);color:var(--f10-code-ink);white-space:pre-wrap}',
      '.f10-dbg-eval-res{padding:4px 6px;border-radius:4px;background:var(--f10-accent-soft);border:1px solid color-mix(in srgb,var(--f10-accent) 35%,transparent);color:var(--f10-log-acc);word-break:break-all}',
      '.f10-dbg-row-btn{border:0;background:transparent;color:var(--f10-ink);font:inherit;text-align:left;padding:3px 6px;border-radius:4px;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:6px;width:100%}',
      '.f10-dbg-row-btn:hover{background:var(--f10-accent-soft)}',
      '.f10-dbg-kv{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;padding:2px 0;border-bottom:1px solid var(--f10-line);overflow-wrap:anywhere}',
      '.f10-dbg-kv:last-child{border-bottom:0}',
      '.f10-dbg-k{color:var(--f10-log-acc);font-weight:600;flex:none}',
      '.f10-dbg-v{color:var(--f10-ink);text-align:right;word-break:break-all}',
      '.f10-dbg-tree::-webkit-scrollbar,.f10-dbg-code::-webkit-scrollbar,.f10-dbg-scroll::-webkit-scrollbar{width:7px;height:7px}',
      '.f10-dbg-tree::-webkit-scrollbar-thumb,.f10-dbg-code::-webkit-scrollbar-thumb,.f10-dbg-scroll::-webkit-scrollbar-thumb{background:var(--f10-scroll-thumb);border-radius:4px}',
      '.f10-dbg-tree::-webkit-scrollbar-thumb:hover,.f10-dbg-code::-webkit-scrollbar-thumb:hover,.f10-dbg-scroll::-webkit-scrollbar-thumb:hover{background:var(--f10-scroll-thumb-hover)}',
      '@media (max-width:860px){.f10-dbg-split{grid-template-columns:1fr}.f10-dbg-col:first-child{border-right:0;border-bottom:1px solid var(--f10-line)}.f10-dbg-bottom{flex:0 0 260px}}',
      '.f10-clean-row{padding:8px 10px;border-bottom:1px solid var(--f10-line);display:flex;align-items:center;justify-content:space-between;gap:10px;background:var(--f10-surface)}',
      '.f10-clean-row:last-child{border-bottom:0}',
      '.f10-mobile-bar{display:none;padding:8px 12px;border-bottom:1px solid var(--f10-line);background:var(--f10-raised);align-items:center;justify-content:space-between;gap:8px;flex:0 0 auto}',
      '@media(max-width:860px){.f10-shell{grid-template-columns:minmax(0,1fr)}.f10-mobile-bar{display:flex}.f10-sidebar{display:none}.f10-sidebar[data-open=true]{display:flex;max-height:48vh;border-right:0;border-bottom:1px solid var(--f10-line)}.f10-head{padding:10px 12px}.f10-body{padding:10px 12px}.f10-tabs{padding:0 12px}}',
    ].join('\n')

    function icon(name) {
      const path = ICONS[name]
      return path ? h('svg', { viewBox: '0 0 24 24', 'aria-hidden': true }, h('path', { d: path })) : null
    }

    function readPrefs() {
      try {
        if (typeof localStorage === 'undefined') return {}
        return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') || {}
      } catch {
        return {}
      }
    }

    function writePrefs(patch) {
      try {
        if (typeof localStorage === 'undefined') return
        const next = { ...readPrefs(), ...patch }
        localStorage.setItem(PREFS_KEY, JSON.stringify(next))
      } catch {
        // ignore storage failures
      }
    }

    async function json(path, options) {
      const response = await fetch(API + path, options)
      const text = await response.text()
      let body = null
      try {
        body = text ? JSON.parse(text) : null
      } catch {
        const detail = text.trim().slice(0, 120) || '响应非 JSON'
        throw new Error(`接口请求失败（HTTP ${response.status}：${detail}），若刚更新插件请重启 DSH`)
      }
      if (!response.ok) throw new Error(body?.error || `请求失败（HTTP ${response.status}）`)
      return body
    }

    function createUpdateStore() {
      let update = null
      let snooze = readPrefs().updateSnooze
      const listeners = new Set()
      const notify = () => listeners.forEach(listener => listener())
      return {
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        snapshot() {
          return update && snooze?.version === update.latestVersion && snooze.until > Date.now() ? null : update
        },
        async refresh(signal) {
          try {
            const result = await json('/update', { signal })
            if (signal.aborted) return
            update = result?.update || null
            notify()
          } catch {
            // Update checks are independent of the running projects.
          }
        },
        dismiss(version) {
          snooze = { version, until: Date.now() + UPDATE_SNOOZE_MS }
          writePrefs({ updateSnooze: snooze })
          notify()
        },
      }
    }

    function SidebarIcon({ updates }) {
      const update = useSyncExternalStore(updates.subscribe, updates.snapshot)
      return h('span', { className: 'f10-sidebar-icon', title: update ? `Epoint 运行有新版 v${update.latestVersion}` : undefined },
        h('span', { 'aria-hidden': true }, 'EP'),
        update ? h('span', { className: 'f10-sidebar-update-dot', 'aria-hidden': true }) : null)
    }

    function UpdateNotice({ updates, hasRunningProjects }) {
      const update = useSyncExternalStore(updates.subscribe, updates.snapshot)
      if (!update) return null
      return h('div', { className: 'f10-notice f10-notice--info f10-update-notice' },
        h('div', { role: 'status' },
          h('strong', null, `有新版 v${update.latestVersion}`), `当前 v${update.currentVersion}`,
          hasRunningProjects ? h('div', null, '有工程正在运行，请先停止再更新。') : null),
        h('div', { className: 'f10-update-actions' },
          h('a', { className: 'f10-btn f10-btn--sm', href: update.releaseUrl, target: '_blank', rel: 'noopener noreferrer' },
            icon('external'), '查看更新与安装'),
          h('button', { type: 'button', className: 'f10-btn f10-btn--sm', onClick: () => updates.dismiss(update.latestVersion) }, '稍后')))
    }

    function isError(line) {
      return /\b(?:ERROR|FATAL|SEVERE|BUILD FAILED|BUILD FAILURE)\b|^Caused by:|\b\w+(?:Exception|Error):/i.test(line)
    }

    function normKey(dirPath) {
      return String(dirPath || '').trim().replace(/[\\/]+$/, '').toLowerCase()
    }

    function formatIsoTime(iso) {
      if (!iso) return ''
      try {
        const d = new Date(iso)
        return [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':')
      } catch {
        return ''
      }
    }

    function readF9Prefs(projectDir, targetProject = null) {
      const prefs = readPrefs()
      const defaults = prefs.f9Defaults || {}
      const proj = (projectDir && prefs.projectPrefs?.[projectDir]) || {}
      const jrebelJar = proj.jrebelJar ?? defaults.jrebelJar ?? ''
      const hasAnyRebelXml = Boolean(
        targetProject?.maven?.hasRebelXml || targetProject?.maven?.relatedModules?.some(m => m.hasRebelXml),
      )
      return {
        syncModules: proj.syncModules !== undefined ? Boolean(proj.syncModules) : true,
        // 默认勾选 JRebel 热加载：rebel.xml 已生成即默认开启（未保存偏好时）；Agent 路径缺失会在启动时明确提示
        jrebel: proj.jrebel !== undefined ? Boolean(proj.jrebel) : Boolean(hasAnyRebelXml),
        javaHome: proj.javaHome ?? defaults.javaHome ?? '',
        mavenBin: proj.mavenBin ?? defaults.mavenBin ?? '',
        mavenSettings: proj.mavenSettings ?? defaults.mavenSettings ?? '',
        jrebelJar,
      }
    }

    function resolveEffectiveUrl(app, runtime, customVisitPath) {
      if (!app) return ''
      const isFe = app.framework === 'frontend'
      const rawDefault = (isFe ? (runtime?.url || app.url) : app.url) || ''
      const custom = typeof customVisitPath === 'string' ? customVisitPath.trim() : ''
      if (!custom) return rawDefault
      if (/^https?:\/\//i.test(custom)) return custom
      let origin = ''
      try {
        if (rawDefault) origin = new URL(rawDefault).origin
      } catch {
        origin = ''
      }
      if (!origin && app.port) origin = 'http://localhost:' + app.port
      if (!origin) return rawDefault
      return origin + (custom.startsWith('/') ? custom : '/' + custom)
    }

    function frameworkBadgeClass(framework) {
      if (framework === 'f9') return 'f10-badge--f9'
      if (framework === 'frontend') return 'f10-badge--fe'
      return 'f10-badge--f10'
    }

    const JAVA_KEYWORDS = new Set([
      'package', 'import', 'public', 'private', 'protected', 'class', 'interface', 'enum', 'record',
      'extends', 'implements', 'static', 'final', 'abstract', 'synchronized', 'volatile', 'transient',
      'native', 'void', 'boolean', 'byte', 'short', 'int', 'long', 'char', 'float', 'double',
      'return', 'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default', 'break', 'continue',
      'try', 'catch', 'finally', 'throw', 'throws', 'new', 'this', 'super', 'instanceof', 'true', 'false', 'null',
    ])

    function highlightNeedle(text, needle, keyPrefix) {
      if (!needle || !text) return text
      const lower = text.toLowerCase()
      const idx = lower.indexOf(needle)
      if (idx < 0) return text
      const out = []
      let pos = 0
      let cur = idx
      let k = 0
      while (cur >= 0) {
        if (cur > pos) out.push(text.slice(pos, cur))
        out.push(h('mark', { key: `${keyPrefix}-m${k++}`, className: 'f10-dbg-mark' }, text.slice(cur, cur + needle.length)))
        pos = cur + needle.length
        cur = lower.indexOf(needle, pos)
      }
      if (pos < text.length) out.push(text.slice(pos))
      return out
    }

    // 行高亮结果缓存：同一「行文本 + 搜索词」直接复用已算好的节点，
    // 滚动、编辑、调试轮询时不再对整篇源码逐行重跑分词正则
    const JAVA_LINE_CACHE = new Map()
    const JAVA_LINE_CACHE_MAX = 8000

    function renderJavaLine(lineText, findNeedle = '') {
      const key = findNeedle ? `${findNeedle}\u0000${lineText}` : lineText
      const hit = JAVA_LINE_CACHE.get(key)
      if (hit !== undefined) return hit
      const value = renderJavaLineUncached(lineText, findNeedle)
      if (JAVA_LINE_CACHE.size >= JAVA_LINE_CACHE_MAX) JAVA_LINE_CACHE.clear()
      JAVA_LINE_CACHE.set(key, value)
      return value
    }

    function renderJavaLineUncached(lineText, findNeedle = '') {
      if (!lineText) return ' '
      const trimmed = lineText.trimStart()
      if (trimmed.startsWith('*') || trimmed.startsWith('/*') || trimmed.startsWith('//')) {
        return h('span', { className: 'f10-j-com' }, highlightNeedle(lineText, findNeedle, 'c'))
      }
      const tokenRe = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/.*$|\/\*.*?\*\/|@[A-Za-z_]\w*|\b[A-Za-z_]\w*\b|\b\d+(?:\.\d+)?[lLfFdD]?\b)/g
      const nodes = []
      let last = 0
      let match
      let idx = 0
      while ((match = tokenRe.exec(lineText)) !== null) {
        if (match.index > last) {
          nodes.push(highlightNeedle(lineText.slice(last, match.index), findNeedle, `t${idx++}`))
        }
        const tok = match[0]
        let cls = ''
        if (tok.startsWith('//') || tok.startsWith('/*')) cls = 'f10-j-com'
        else if (tok.startsWith('"') || tok.startsWith("'")) cls = 'f10-j-str'
        else if (tok.startsWith('@')) cls = 'f10-j-ann'
        else if (/^\d/.test(tok)) cls = 'f10-j-num'
        else if (JAVA_KEYWORDS.has(tok)) cls = 'f10-j-kw'
        const content = highlightNeedle(tok, findNeedle, `s${idx++}`)
        nodes.push(cls ? h('span', { key: `k${idx}`, className: cls }, content) : content)
        last = tokenRe.lastIndex
      }
      if (last < lineText.length) {
        nodes.push(highlightNeedle(lineText.slice(last), findNeedle, `e${idx}`))
      }
      return nodes.length ? nodes : ' '
    }

    function field(label, control, fullWidth = false) {
      return h('label', { className: 'f10-field' + (fullWidth ? ' f10-field--full' : '') },
        h('span', { className: 'f10-field-label' }, label), control)
    }

    function stateWeight(status) {
      if (status === 'running') return 0
      if (status === 'waiting-debugger' || status === 'starting' || status === 'stopping') return 1
      if (status === 'failed') return 2
      return 3
    }

    function parseRgbLuminance(color) {
      const m = /^rgba?\(\s*(\d+(?:\.\d+)?)\s*[,\s]\s*(\d+(?:\.\d+)?)\s*[,\s]\s*(\d+(?:\.\d+)?)(?:\s*[,/]\s*(\d+(?:\.\d+)?))?\s*\)$/i.exec(String(color || '').trim())
      if (!m) return null
      const alpha = m[4] == null ? 1 : Number(m[4])
      if (alpha < 0.2) return null
      return 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])
    }

    function readExplicitTheme(el) {
      if (!el) return ''
      const attr = el.getAttribute?.('data-theme') || el.getAttribute?.('data-color-mode')
      if (attr) return /dark/i.test(attr) ? 'dark' : /light/i.test(attr) ? 'light' : ''
      const cls = el.className && String(el.className)
      const hit = /(?:^|\s)(dark|light)(?:\s|$)/i.exec(cls || '')
      return hit ? hit[1].toLowerCase() : ''
    }

    function prefersDarkTheme(panelEl) {
      if (typeof document !== 'undefined') {
        const root = document.documentElement
        const body = document.body
        const hostEls = [panelEl?.parentElement, body, root].filter(Boolean)
        for (const el of hostEls) {
          const explicit = readExplicitTheme(el)
          if (explicit) return explicit === 'dark'
        }
        try {
          if (panelEl) {
            const panelStyle = getComputedStyle(panelEl)
            if (panelStyle.getPropertyValue('--dsw-alias-bg-layer-1').trim()) {
              const lum = parseRgbLuminance(panelStyle.backgroundColor)
              if (lum !== null) return lum < 128
            }
          }
          for (const el of hostEls) {
            const scheme = getComputedStyle(el).getPropertyValue('color-scheme').trim()
            if (/^dark(?:\s|$)/i.test(scheme)) return true
            if (/^light(?:\s|$)/i.test(scheme)) return false
          }
        } catch {
          // ignore computed style errors
        }
      }
      try {
        return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches)
      } catch {
        return false
      }
    }

    function Panel({ sessionId = '', embedded = false, updates, sidebarRight = null }) {
      // 嵌入会话的挂载也要恢复上次界面（工程选择、Tab、调试视图等），
      // 不再按 sessionId 隔离——每次切到「Epoint 运行」都回到上次离开的位置
      const initialPrefs = useMemo(() => readPrefs(), [])
      const [darkTheme, setDarkTheme] = useState(() => prefersDarkTheme(null))
      const [data, setData] = useState(null)
      const [workspace, setWorkspace] = useState(initialPrefs.workspace || '')
      const [viewMode, setViewMode] = useState(initialPrefs.viewMode || 'folder')
      const [selectedFolder, setSelectedFolder] = useState(initialPrefs.selectedFolder || '')
      const [selected, setSelected] = useState(initialPrefs.selected || '')
      const savedUi = initialPrefs.ui || {}
      const [expandedMap, setExpandedMap] = useState(savedUi.expandedMap || {})
      // null = 用户未手动选择筛选；此时若存在运行中的项目，面板默认切到「运行中」
      const [listFilter, setListFilter] = useState(savedUi.listFilter ?? null)
      const [listSearch, setListSearch] = useState('')
      const [mobileListOpen, setMobileListOpen] = useState(false)
      const [activeTab, setActiveTab] = useState('logs')
      const [profile, setProfile] = useState('')
      // 并发操作状态：按「工程目录 + 操作种类」记录，启动/停止 A 工程时不影响 B 工程的按钮
      const [busyKeys, setBusyKeys] = useState({})
      const busyKeyOf = (dir, kind = 'op') => `${String(dir || '').toLowerCase()}||${kind}`
      const setBusyKey = (key, on) => setBusyKeys(prev => {
        if (on) return prev[key] ? prev : { ...prev, [key]: true }
        if (!prev[key]) return prev
        const next = { ...prev }
        delete next[key]
        return next
      })
      const isDirBusy = dir => {
        const prefix = `${String(dir || '').toLowerCase()}||`
        return Object.keys(busyKeys).some(key => key.startsWith(prefix))
      }
      const isKeyBusy = key => Boolean(busyKeys[key])
      const [refreshNonce, setRefreshNonce] = useState(0)
      const [connectionError, setConnectionError] = useState('')
      const [actionError, setActionError] = useState('')
      const [search, setSearch] = useState('')
      const [errorsOnly, setErrorsOnly] = useState(Boolean(savedUi.errorsOnly))
      const [follow, setFollow] = useState(savedUi.follow === undefined ? true : Boolean(savedUi.follow))
      // 连续长异常栈折叠（默认开）：日志里 `at xx.yy(Zz.java:12)` 可点击跳源码
      const [collapseStacks, setCollapseStacks] = useState(savedUi.collapseStacks === undefined ? true : Boolean(savedUi.collapseStacks))
      // 工作区自动扫描间隔（毫秒，0 = 仅手动）：默认 5 分钟，扫描会遍历大量目录，间隔太长则新工程要手动刷新
      const [scanInterval, setScanInterval] = useState(Number.isFinite(Number(savedUi.scanInterval)) && Number(savedUi.scanInterval) >= 0
        ? Number(savedUi.scanInterval)
        : 300000)

      const [configProject, setConfigProject] = useState('')
      const [configData, setConfigData] = useState(null)
      const [configDraft, setConfigDraft] = useState(null)
      const [configDirty, setConfigDirty] = useState(false)
      const [configLoading, setConfigLoading] = useState(false)
      const [configSaving, setConfigSaving] = useState(false)
      const [configNotice, setConfigNotice] = useState(null)
      const [showPassword, setShowPassword] = useState(false)
      const [syncFrontendProxy, setSyncFrontendProxy] = useState(false)
      const [dbCheckState, setDbCheckState] = useState(null)

      const [rawFileId, setRawFileId] = useState('jdbc.properties')
      const [rawProject, setRawProject] = useState('')
      const [rawLoadedFile, setRawLoadedFile] = useState('')
      const [rawContent, setRawContent] = useState('')
      const [rawSavedContent, setRawSavedContent] = useState('')
      const [rawLoading, setRawLoading] = useState(false)
      const [rawSaving, setRawSaving] = useState(false)
      const [rawNotice, setRawNotice] = useState(null)

      const [debugEnabledInput, setDebugEnabledInput] = useState(true)
      const [debugPortInput, setDebugPortInput] = useState('5005')
      const [frontendPortInput, setFrontendPortInput] = useState('5173')
      const [customVisitInput, setCustomVisitInput] = useState('')
      const [syncModulesInput, setSyncModulesInput] = useState(true)
      // main 调试启动的完整同步开关：默认关闭（IDEA 式直接 java 启动，不 jar/install 模块）；
      // war 工程启动仍使用上面的同步模块（war 打包需要模块 jar 在本地仓库）
      const [mainSyncInput, setMainSyncInput] = useState(false)
      const [jrebelInput, setJrebelInput] = useState(false)
      const [javaHomeInput, setJavaHomeInput] = useState('')
      const [mavenBinInput, setMavenBinInput] = useState('')
      const [mavenSettingsInput, setMavenSettingsInput] = useState('')
      const [jrebelJarInput, setJrebelJarInput] = useState('')

      const [debugState, setDebugState] = useState(null)
      // 调试操作进行中标记按工程隔离：A 工程「Rebel Debug 启动中」不应把 B 工程的调试按钮一起置灰
      const [debugBusyKeys, setDebugBusyKeys] = useState({})
      const setDebugBusyFor = (dir, on) => setDebugBusyKeys(prev => {
        const key = String(dir || '').toLowerCase()
        if (on) return prev[key] ? prev : { ...prev, [key]: true }
        if (!prev[key]) return prev
        const next = { ...prev }
        delete next[key]
        return next
      })
      // 当前工程是否有调试操作在进行（按钮禁用条件的取值在 project 确定后再派生）
      const isDebugBusy = dir => Boolean(dir && debugBusyKeys[String(dir).toLowerCase()])
      const [debugError, setDebugError] = useState('')
      const [sidebarCollapsed, setSidebarCollapsed] = useState(Boolean(savedUi.sidebarCollapsed))
      // 运行日志来源筛选：runtime=容器/服务日志（默认），main=main 调试输出，all=两者按到达顺序拼接
      const [logSource, setLogSource] = useState(
        savedUi.logSource === 'main' || savedUi.logSource === 'all' ? savedUi.logSource : 'runtime')
      // 头部「main 调试中」下拉框展开状态
      const [mainDdOpen, setMainDdOpen] = useState(false)
      const [sourceQuery, setSourceQuery] = useState('')
      const [sourceFiles, setSourceFiles] = useState({ files: [], truncated: false, rootCount: 0 })
      const [sourceTree, setSourceTree] = useState({ rootCount: 0, modules: [], packagesByModule: {}, legacyFallback: false })
      const [sourceTreeExp, setSourceTreeExp] = useState({ modules: {}, pkgs: {} })
      // 调试侧栏树形态：dir = IDEA 式目录结构（默认）；class = 模块 → 包 → 类
      // 统一使用 IDEA 式目录形态（「类」视图入口已移除，避免两套树各半可用）
      const [dbgTreeKind] = useState('dir')
      const [fsRoots, setFsRoots] = useState([])
      const [fsChildren, setFsChildren] = useState({})
      const [fsExpanded, setFsExpanded] = useState({})
      // 目录加载状态按路径记录（定位时会同时展开并加载多层，单一字符串会把并发状态互相覆盖）
      const [fsLoadingPaths, setFsLoadingPaths] = useState({})
      const [fsRootsLoading, setFsRootsLoading] = useState(false)
      // 「最近修改」入口：按 mtime 倒序列出最近改过的 Java 文件，减少在树里翻目录
      const [recentFiles, setRecentFiles] = useState([])
      const [recentOpen, setRecentOpen] = useState(false)
      const [recentLoading, setRecentLoading] = useState(false)
      // 目录树右键菜单与内联重命名（IDEA 风格：菜单项「刷新 / 重命名 / 在资源管理器中打开」）
      const [fsMenu, setFsMenu] = useState(null)
      const [fsRenaming, setFsRenaming] = useState(null)
      const [fsRenameValue, setFsRenameValue] = useState('')
      const [fsRenameBusy, setFsRenameBusy] = useState(false)
      // Java 预编译检查结果：打开/保存 .java 时用 javac 做语法与符号校验，错误直接显示在编辑器上方
      const [javaCheck, setJavaCheck] = useState(null)
      // 预编译检查每跑一次都要起一个 javac 进程（首次还要起 Maven 解析 classpath），
      // 因此允许关闭自动检查，改用面板上的「预编译」按钮手动触发
      const [autoJavaCheck, setAutoJavaCheck] = useState(true)
      // 最近一次预编译检查结果（供 effect 判断「同一文件的结果还新鲜，无需重跑 javac」）
      const javaCheckRef = useRef(null)
      // 编辑区滚动用 requestAnimationFrame 合并：原来每个原生 scroll 事件都 setState 两次，
      // 导致整篇源码（含行号栏）每帧重渲染一次
      const srcScrollRafRef = useRef(0)
      const srcScrollPendingRef = useRef(null)
      // 日志行元素缓存：内容未变化的行直接复用同一 vnode，避免每次渲染重建上千个节点
      const logRowCacheRef = useRef(new Map())
      // 打开文件/搜索的请求令牌：丢弃先发后到的旧响应，避免覆盖用户当前查看的内容
      const openReqTokenRef = useRef(0)
      const fsSearchTokenRef = useRef(0)
      const configReqTokenRef = useRef(0)
      // 目录树当前对应的工程：同一工程再次进入调试页时保留展开状态，不再整树重扫
      const fsTreeProjectRef = useRef('')
      const fsActiveRef = useRef(null)
      const fsMenuRef = useRef(null)
      // 手动「定位当前文件」触发器：值变化时让 reveal 滚动 effect 重新执行
      const [treeRevealTick, setTreeRevealTick] = useState(0)
      // 菜单实测校正量：宿主页面若在祖先上带 transform/contain，fixed 会相对该祖先定位，需按实测偏移回推
      const [fsMenuShift, setFsMenuShift] = useState({ x: 0, y: 0 })
      // 已打开文件标签（最近打开的在最前），用于在之前打开的文件之间快速切换
      const [openTabs, setOpenTabs] = useState(() => (Array.isArray(initialPrefs.ui?.openTabs) ? initialPrefs.ui.openTabs : []))
      const OPEN_TAB_LIMIT = 12
      const [sourceTreeLoadingMod, setSourceTreeLoadingMod] = useState('')
      const [sourceFilesProject, setSourceFilesProject] = useState('')
      // 类树（模块 → 包 → 类）独立记录已加载工程，避免被搜索列表的加载状态误判为「已加载」
      const [sourceTreeProject, setSourceTreeProject] = useState('')
      // 目录树搜索结果（按需遍历文件系统得到，不要求目录已展开）
      const [fsSearch, setFsSearch] = useState({ query: '', loading: false, entries: [], truncated: false })
      const [sourceListLoading, setSourceListLoading] = useState(false)
      const [openSource, setOpenSource] = useState(null)
      const [srcDraft, setSrcDraft] = useState('')
      const [srcOriginal, setSrcOriginal] = useState('')
      const [srcSaving, setSrcSaving] = useState(false)
      const [srcScroll, setSrcScroll] = useState({ top: 0, left: 0 })
      // 代码区自定义纵向滚动条度量：textarea 是唯一真实滚动容器（原生纵向滚动条已隐藏）
      const [srcVsbar, setSrcVsbar] = useState({ top: 0, page: 0, total: 1, track: 0 })
      const editAreaRef = useRef(null)
      const dbgCodeRef = useRef(null)
      // 记录界面状态当前归属的工程目录：切换工程时重置并恢复该工程的上次界面
      const uiProjectRef = useRef('')
      // 已为「恢复展开状态」加载过包列表的模块，避免重复请求
      const restoredPkgModsRef = useRef(new Set())
      // 上一次持久化界面状态所属的工程；刚切换工程的那次渲染跳过写入，避免把旧工程状态写到新工程名下
      const persistProjectRef = useRef('')
      // 打开源码文件的持久化快照：恢复窗口期（openSource 尚未重新拉取完成）防止被写成 null 而丢失
      const openFileRef = useRef(null)
      // 用户点击 main 类名主动跳转时置位：「进入断点调试」恢复 effect 跳过一次，
      // 避免恢复的旧文件覆盖正在打开的目标文件
      const suppressRestoreOpenRef = useRef('')
      // 待在源码树中定位（reveal）的文件 id；打开/恢复文件时设置，定位成功或不可定位时清除
      const pendingRevealRef = useRef('')
      const dbgTreeRef = useRef(null)
      // 调试页底部「运行日志」跟随滚动
      const mainLogScrollRef = useRef(null)
      const srcDraftLines = useMemo(() => srcDraft.split('\n'), [srcDraft])
      const srcDirty = srcDraft !== srcOriginal
      const [sourceLoading, setSourceLoading] = useState(false)
      const [codeSearchOpen, setCodeSearchOpen] = useState(false)
      const [codeSearchQuery, setCodeSearchQuery] = useState('')
      const [codeMatchIdx, setCodeMatchIdx] = useState(0)
      const [dbgBottomOpen, setDbgBottomOpen] = useState(false)
      const [dbgBottomTab, setDbgBottomTab] = useState('debug')
      const [evalExprInput, setEvalExprInput] = useState('')
      const [evalResult, setEvalResult] = useState(null)
      const [inspectorLogTab, setInspectorLogTab] = useState('console')

      const [modalMode, setModalMode] = useState('') // '' | 'add' | 'clean' | 'settings' | 'ports'
      const [addPathInput, setAddPathInput] = useState('')
      const [modalError, setModalError] = useState('')
      const [modalBusy, setModalBusy] = useState(false)
      // 端口占用面板：每个端口一行的查询结果（pid / 进程名 / 是否在用）
      const [portRows, setPortRows] = useState([])
      const [cleanChecked, setCleanChecked] = useState({})
      const [envData, setEnvData] = useState(null)
      const [envDraft, setEnvDraft] = useState(null)
      const [envLoading, setEnvLoading] = useState(false)
      const [envSaving, setEnvSaving] = useState(false)
      const [envNotice, setEnvNotice] = useState(null)
      const [envFocusKey, setEnvFocusKey] = useState('')
      const [toast, setToast] = useState(null)

      const panelRef = useRef(null)
      const consoleRef = useRef(null)
      const codeViewRef = useRef(null)
      const codeFindInputRef = useRef(null)
      const envBodyRef = useRef(null)
      const lastPausedKeyRef = useRef('')
      const forceRefreshRef = useRef(false)
      // 连续 /state 失败计数：前 3 次失败视为会话/服务未就绪，不显示错误卡片
      const stateFailRef = useRef(0)
      // 模块包结构加载的自动重试标记：树刷新后只自动补载一次，避免刷新循环
      const moduleRetryRef = useRef(new Set())

      // 会话内进入「Epoint 运行」tab：若右侧栏（Files 等）已展开则自动收起，
      // 面板卸载（切回 Chat/Trajectory）时恢复之前的展开状态
      useEffect(() => {
        const api = sidebarRight
        if (!api || typeof api.isExpanded !== 'function' || typeof api.toggleExpanded !== 'function') return
        let weCollapsed = false
        try {
          if (api.isExpanded()) {
            api.toggleExpanded()
            weCollapsed = true
          }
        } catch {
          return
        }
        return () => {
          if (!weCollapsed) return
          try {
            // 用户在面板内自行展开过右侧栏时不强行收起
            if (!api.isExpanded()) api.toggleExpanded()
          } catch {
            // 恢复失败不影响面板
          }
        }
      }, [sidebarRight])

      // 嵌入会话视图时会话滚动口的内容高度是自适应的（激活视图 flex:1 0 auto）：
      // 面板若按内容自然高度展开（运行日志可达数万 px），滚动口就会出现外层滚动条，
      // 套住运行日志自身的滚动条。这里把面板高度精确钉为「滚动口可视高度 - 面板之外
      // 的上/下内容（会话头部、composer 等）」，恰好填满可视区，只保留日志区内部滚动
      useEffect(() => {
        const el = panelRef.current
        if (!el || typeof window === 'undefined') return
        let scroller = typeof el.closest === 'function' ? el.closest('[data-conversation-scroll]') : null
        if (!(scroller instanceof HTMLElement)) {
          for (let node = el.parentElement; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
            const oy = getComputedStyle(node).overflowY
            if (oy === 'auto' || oy === 'scroll') { scroller = node; break }
          }
        }
        if (!(scroller instanceof HTMLElement)) return
        const fit = () => {
          // composerSeat（稳定标记 data-composer-seat）是滚动口里面板之后的唯一常驻内容
          // （overlay 悬浮或 sticky 流内都占据底部），钉高 = 滚动口高度 - 上方内容 - 输入框高度。
          // 不能用 scrollHeight 差值：overlay 模式下宿主会把 viewArea 拉伸填满滚动口（flex:1 1 0），
          // 差值会把整块拉伸区误算成“下方内容”（实测 below=988 → 钉到 360 下限）
          const sRect = scroller.getBoundingClientRect()
          const pRect = el.getBoundingClientRect()
          const above = Math.max(0, Math.round(pRect.top - sRect.top + scroller.scrollTop))
          const seatEl = scroller.querySelector('[data-composer-seat]')
          const seatH = seatEl ? Math.max(0, Math.round(seatEl.getBoundingClientRect().height)) : 0
          const target = Math.round(Math.max(360, scroller.clientHeight - above - seatH))
          const next = target + 'px'
          if (el.style.height !== next) el.style.height = next
          el.style.maxHeight = 'none'
        }
        fit()
        let frame = 0
        const schedule = () => {
          if (frame) return
          frame = window.requestAnimationFrame(() => { frame = 0; fit() })
        }
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null
        try { ro?.observe(scroller) } catch { /* 忽略不支持的情况 */ }
        // 输入框高度随草稿行数变化（最高 336px），需要跟随重算
        try { ro?.observe(scroller.querySelector('[data-composer-seat]')) } catch { /* 无输入框时忽略 */ }
        window.addEventListener('resize', schedule)
        return () => {
          window.removeEventListener('resize', schedule)
          ro?.disconnect()
          if (frame) window.cancelAnimationFrame(frame)
          el.style.height = ''
          el.style.maxHeight = ''
        }
      }, [])

      const toastTimerRef = useRef(null)

      useEffect(() => {
        if (typeof document === 'undefined') return
        const syncTheme = () => {
          const next = prefersDarkTheme(panelRef.current)
          setDarkTheme(prev => (prev === next ? prev : next))
        }
        syncTheme()
        const mql = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-color-scheme: dark)') : null
        mql?.addEventListener?.('change', syncTheme)
        const observer = typeof MutationObserver !== 'undefined' ? new MutationObserver(syncTheme) : null
        if (observer) {
          const targets = new Set([document.documentElement, document.body, panelRef.current?.parentElement].filter(Boolean))
          for (const target of targets) {
            observer.observe(target, {
              attributes: true,
              attributeFilter: ['class', 'data-theme', 'data-color-mode', 'style'],
            })
          }
        }
        return () => {
          mql?.removeEventListener?.('change', syncTheme)
          observer?.disconnect()
        }
      }, [])

      useEffect(() => {
        let timer
        const controller = new AbortController()
        // 服务端内容指纹：和上次一样就跳过 setData，避免整个面板每 1.1 秒全量重渲染
        let lastRev = ''
        let failCount = 0
        const pageHidden = () => typeof document !== 'undefined' && document.hidden
        async function getState() {
          const force = forceRefreshRef.current
          forceRefreshRef.current = false
          try {
            const query = new URLSearchParams({ session: sessionId, workspace, project: selected })
            // 自动扫描间隔交给服务端做缓存 TTL：0 表示仅手动刷新
            query.set('scan', String(scanInterval))
            if (force) query.set('refresh', '1')
            const view = await json('/state?' + query, { signal: controller.signal })
            if (!controller.signal.aborted) {
              const rev = String(view?.rev || '')
              if (force || !rev || rev !== lastRev) {
                lastRev = rev
                setData({ ...view, loadedWorkspace: workspace })
              }
              stateFailRef.current = 0
              failCount = 0
              setConnectionError('')
            }
          } catch (error) {
            // 首次挂载时会话可能尚未就绪，前几次失败保持「正在扫描」提示，连续多次失败才报错
            if (!controller.signal.aborted) {
              stateFailRef.current += 1
              failCount += 1
              if (stateFailRef.current >= 4) setConnectionError(error.message)
            }
          } finally {
            if (!controller.signal.aborted) {
              // 切到后台时放缓轮询，失败时指数退避，避免持续空转
              const base = pageHidden() ? 5000 : 1100
              const delay = failCount ? Math.min(base * (2 ** Math.min(failCount, 4)), 20000) : base
              timer = setTimeout(getState, delay)
            }
          }
        }
        const onVisibility = () => {
          if (pageHidden()) return
          // 从后台切回来立刻强制刷新一次，补齐暂停期间的变更
          forceRefreshRef.current = true
          setRefreshNonce(value => value + 1)
        }
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility)
        void getState()
        return () => {
          controller.abort()
          clearTimeout(timer)
          if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility)
        }
      }, [sessionId, workspace, selected, refreshNonce, scanInterval])

      const envSummary = data?.envSummary || null
      const globalDefaultDebugPort = envSummary?.defaultDebugPort || 5005
      const projects = data?.projects || []
      const serverFolders = data?.folders || []
      const hiddenFolders = data?.hiddenFolders || []
      const hiddenApps = data?.hiddenApps || []
      const hiddenTotal = hiddenFolders.length + hiddenApps.length
      const activeRuns = data?.activeRuns || []
      // 渲染期只读一次 localStorage：原来每个工程行 / 总览卡片都各自 JSON.parse 一遍完整偏好，
      // 工程多时一帧内会解析几十次
      const prefsSnapshot = readPrefs()

      const projectByDir = useMemo(() => {
        const map = new Map()
        for (const p of projects) map.set(p.directory, p)
        return map
      }, [projects])

      const assembledFolders = useMemo(() => {
        if (serverFolders.length > 0) {
          return serverFolders.map(f => ({
            ...f,
            apps: (f.appDirs || []).map(dir => projectByDir.get(dir)).filter(Boolean),
          })).filter(f => f.apps.length > 0)
        }
        const map = new Map()
        for (const item of projects) {
          const gPath = item.groupPath || item.workspaceRoot || item.directory
          const key = normKey(gPath)
          let entry = map.get(key)
          if (!entry) {
            entry = {
              id: gPath,
              name: item.groupName || item.workspaceTitle || item.name,
              path: gPath,
              source: item.folderSource || 'scanned',
              apps: [],
              activeCount: 0,
              events: [],
            }
            map.set(key, entry)
          }
          entry.apps.push(item)
          if (appHasActiveRun(item)) entry.activeCount++
        }
        return [...map.values()]
      }, [serverFolders, projects, projectByDir])

      // 确定当前文件夹和当前应用（处理刷新/清理后的回退）
      const activeFolderObj = useMemo(() => {
        if (!assembledFolders.length) return null
        if (selectedFolder) {
          const hit = assembledFolders.find(f => normKey(f.path) === normKey(selectedFolder))
          if (hit) return hit
        }
        if (selected) {
          const hitByApp = assembledFolders.find(f => f.apps.some(a => a.directory === selected))
          if (hitByApp) return hitByApp
        }
        return assembledFolders[0]
      }, [assembledFolders, selectedFolder, selected])

      const project = useMemo(() => {
        if (!projects.length) return null
        if (selected && projectByDir.has(selected)) return projectByDir.get(selected)
        return activeFolderObj?.apps?.[0] || projects[0]
      }, [projects, projectByDir, selected, activeFolderObj])

      const effectiveViewMode = useMemo(() => {
        if (!activeFolderObj) return 'empty'
        if (viewMode === 'folder') return 'folder'
        return project ? 'app' : 'empty'
      }, [viewMode, activeFolderObj, project])

      const runtime = project
        ? (project.directory === data?.selected ? data?.runtime : project.runtime) || { status: 'idle', active: false, logs: [] }
        : null
      // 当前选中工程自身的操作中状态（其它工程是否忙不影响本工程之外的行；列表行用各自的目录判断）
      const busy = Boolean(project && isDirBusy(project.directory))
      const debugBusy = Boolean(project && isDebugBusy(project.directory))
      const appStatus = runtime?.status || 'idle'
      const appActive = Boolean(runtime?.active)
      const pendingSelection = Boolean(effectiveViewMode === 'app' && selected && project && selected !== project.directory)

      // 选中的工程已被移出列表/路径失效时自动回退到当前文件夹的第一个工程：
      // 否则 pendingSelection 恒为 true，启动/停止/保存配置按钮会永久置灰且没有任何提示
      useEffect(() => {
        if (effectiveViewMode !== 'app' || !projects.length) return
        if (!selected || projectByDir.has(selected)) return
        const fallback = activeFolderObj?.apps?.[0]?.directory || projects[0].directory
        if (!fallback || fallback === selected || !projectByDir.has(fallback)) return
        setSelected(fallback)
        writePrefs({ selected: fallback })
      }, [effectiveViewMode, projects, selected, projectByDir, activeFolderObj])

      // main 调试进程列表（每个主类独立一个进程，可同时运行）
      // 用 memo 固定引用：日志拼接/过滤都依赖它，否则每次渲染都会重算一遍日志数组
      const mainRunList = useMemo(() => (project
        ? ((project.directory === data?.selected
          ? (data?.mainRuns || [])
          : (data?.projects?.find(item => item.directory === project.directory)?.mainRuns) || []))
        : []), [project, data])
      const activeMainRuns = mainRunList.filter(item => item?.active)
      // 调试页底部「运行日志」：当前文件的 main 进程日志（与外层该 main 的运行日志同源）
      const thisMainRun = openSource?.fqcn
        ? mainRunList.find(item => item?.mainClass === openSource.fqcn)
        : mainRunList[0]
      const mainLogLines = thisMainRun?.logs || []
      const mainLogSignature = `${thisMainRun?.mainClass || ''}:${mainLogLines.length}:${mainLogLines.length ? mainLogLines[mainLogLines.length - 1].length : 0}`

      // 「运行日志」tab 展开或有新日志时跟随滚动到底部
      useEffect(() => {
        if (!dbgBottomOpen || dbgBottomTab !== 'mainlog') return
        const el = mainLogScrollRef.current
        if (el) el.scrollTop = el.scrollHeight
      }, [dbgBottomOpen, dbgBottomTab, mainLogSignature])
      // 「运行日志」来源：运行时（容器/服务）与 main 调试输出分开展示，避免调试输出把容器日志挤到看不见
      const runtimeLogLines = runtime?.logs || []
      const mainDebugBlocks = useMemo(() => mainRunList.flatMap(runItem => (runItem?.logs || []).length
        ? [`—— main 调试输出（${(runItem.mainClass || '').split('.').pop() || 'main'}）——`, ...runItem.logs]
        : []), [mainRunList])
      const logs = useMemo(() => (logSource === 'runtime'
        ? runtimeLogLines
        : logSource === 'main'
          ? mainDebugBlocks
          : [...runtimeLogLines, ...mainDebugBlocks]), [logSource, runtimeLogLines, mainDebugBlocks])
      const filterText = search.trim().toLowerCase()
      // 栈帧识别：`at com.x.Y.m(Y.java:123)` → 可点击跳到源码（Epoint 的异常栈很长，这条最省时间）
      const STACK_FRAME_RE = /^\s*at\s+([\w$]+(?:\.[\w$]+)*)\.([\w$<>]+)\(([^():]*\.java):(\d+)\)/
      function stackFrameOf(line) {
        const match = STACK_FRAME_RE.exec(line || '')
        if (!match) return null
        return { fqcn: match[1], method: match[2], file: match[3], line: Number(match[4]) || 0 }
      }
      // 过滤 + 逐行分类一次性算好：原来每次渲染都对 2000 行重跑一遍 filter 和 3 个正则
      const logRows = useMemo(() => {
        const makeRow = line => ({
          kind: 'line',
          text: line,
          frame: stackFrameOf(line),
          cls: isError(line) ? 'f10-log-error'
            : /\bWARN(?:ING)?\b/.test(line) ? 'f10-log-warn'
              : /^\[(?:F10|F9|前端)(?:\s[^\]]+)?\]/.test(line) ? 'f10-log-accent' : '',
        })
        const rows = []
        for (let index = 0; index < logs.length; index++) {
          const line = logs[index]
          if (errorsOnly && !isError(line)) continue
          if (filterText && !line.toLowerCase().includes(filterText)) continue
          // 连续长堆栈折叠：只留前 3 帧 + 折叠行，避免一个异常刷满整屏
          if (collapseStacks && stackFrameOf(line)) {
            let end = index
            while (end + 1 < logs.length && stackFrameOf(logs[end + 1])) end++
            const runLength = end - index + 1
            if (runLength >= 8) {
              for (let k = index; k < index + 3; k++) rows.push(makeRow(logs[k]))
              rows.push({ kind: 'summary', text: `… 已折叠 ${runLength - 3} 行堆栈`, count: runLength - 3 })
              index = end
              continue
            }
          }
          rows.push(makeRow(line))
        }
        return rows
      }, [logs, errorsOnly, filterText, collapseStacks])
      const visibleLogs = logRows
      // 复用未变化的行元素：日志只追加时，稳定行不会被重建（React 对同一 element 引用会跳过 diff）
      // 只在日志页可见时构建，其它 Tab 不为此付出遍历成本
      const logRowCache = logRowCacheRef.current
      if (logRowCache.size > 6000) logRowCache.clear()
      const logRowNodes = activeTab !== 'logs' ? [] : logRows.map((row, index) => {
        const key = `${index}:${row.kind}:${row.cls || ''}:${row.text}`
        let node = logRowCache.get(key)
        if (!node) {
          if (row.kind === 'summary') {
            node = h('div', { key, className: 'f10-log-line f10-log-collapsed', title: '关闭工具栏的「堆栈折叠」可查看完整栈' }, row.text)
          } else if (row.frame) {
            node = h('div', {
              key,
              className: 'f10-log-line ' + row.cls,
              style: { cursor: 'pointer' },
              title: `跳到源码：${row.frame.fqcn}.${row.frame.method}(${row.frame.file}:${row.frame.line})`,
              onClick: () => {
                if (project) void openSourceLocation(project, row.frame.fqcn, row.frame.file, row.frame.line)
              },
            }, row.text)
          } else {
            node = h('div', { key, className: 'f10-log-line ' + row.cls }, row.text)
          }
          logRowCache.set(key, node)
        }
        return node
      })

      useEffect(() => {
        if (follow && consoleRef.current) consoleRef.current.scrollTop = consoleRef.current.scrollHeight
      }, [logs.length, logs.at(-1), follow, search, errorsOnly, activeTab, effectiveViewMode])

      useEffect(() => {
        if (!project) return
        const prefs = readPrefs().projectPrefs?.[project.directory] || {}
        setDebugEnabledInput(prefs.debugEnabled !== undefined ? Boolean(prefs.debugEnabled) : true)
        setDebugPortInput(String(prefs.debugPort || runtime?.debugPort || globalDefaultDebugPort))
        setFrontendPortInput(String(prefs.frontendPort || project.port || 5173))
        setCustomVisitInput(prefs.customVisitPath || '')
        const dirChanged = uiProjectRef.current !== project.directory
        uiProjectRef.current = project.directory
        if (dirChanged) {
          // 切换工程（含首次载入）：重置调试视图，并恢复该工程上次离开时的界面状态
          const savedProjectUi = prefs.ui || {}
          setDebugState(null)
          setDebugError('')
          setOpenSource(null)
          setSourceFiles({ files: [], truncated: false, rootCount: 0 })
          setSourceTree({ rootCount: 0, modules: [], packagesByModule: {}, legacyFallback: false })
          setSourceTreeExp(savedProjectUi.sourceTreeExp && typeof savedProjectUi.sourceTreeExp === 'object'
            ? savedProjectUi.sourceTreeExp
            : { modules: {}, pkgs: {} })
          setSourceTreeLoadingMod('')
          setSourceFilesProject('')
          setSourceTreeProject('')
          setFsSearch({ query: '', loading: false, entries: [], truncated: false })
          setCodeSearchOpen(false)
          setCodeSearchQuery('')
          setCodeMatchIdx(0)
          setDbgBottomOpen(Boolean(savedProjectUi.dbgBottomOpen))
          setDbgBottomTab(savedProjectUi.dbgBottomTab || 'debug')
          setAutoJavaCheck(savedProjectUi.autoJavaCheck !== false)
          setJavaCheck(null)
          setEvalResult(null)
          lastPausedKeyRef.current = ''
          restoredPkgModsRef.current = new Set()
          openFileRef.current = savedProjectUi.openFile && savedProjectUi.openFile.relativePath
            ? savedProjectUi.openFile
            : null
          // 恢复该工程上次打开的文件标签列表（不自动打开，由下方恢复 effect 处理当前文件）
          setOpenTabs(Array.isArray(savedProjectUi.openTabs) ? savedProjectUi.openTabs.slice(0, 12) : [])
          pendingRevealRef.current = ''
          const savedTab = ['logs', 'debug', 'config', 'raw'].includes(savedProjectUi.activeTab)
            ? savedProjectUi.activeTab
            : ''
          const restoreTab = savedTab === 'debug' && project.framework === 'frontend' ? 'logs' : (savedTab || activeTab)
          if (restoreTab !== activeTab) {
            setActiveTab(restoreTab)
          }
          // 打开过的源码文件由下方「进入断点调试 Tab」的恢复 effect 统一处理
        }
        if (project.framework === 'frontend' && activeTab === 'debug') {
          setActiveTab('logs')
        }
        if (project.framework === 'f9') {
          const f9Prefs = readF9Prefs(project.directory, project)
          setSyncModulesInput(f9Prefs.syncModules)
          setJrebelInput(f9Prefs.jrebel)
          setJavaHomeInput(f9Prefs.javaHome)
          setMavenBinInput(f9Prefs.mavenBin)
          setMavenSettingsInput(f9Prefs.mavenSettings)
          setJrebelJarInput(f9Prefs.jrebelJar)
        }
        const serverFiles = data?.configFilesMap?.[project.framework]
        if (Array.isArray(serverFiles) && serverFiles.length > 0) {
          const savedRawId = (prefs.ui || {}).rawFileId || ''
          const validSavedRaw = savedRawId && serverFiles.some(f => f.id === savedRawId)
          if (!serverFiles.some(f => f.id === rawFileId)) {
            setRawFileId(validSavedRaw
              ? savedRawId
              : (project.framework === 'frontend' ? (project.web?.viteConfigFile || serverFiles[0].id) : serverFiles[0].id))
          } else if (validSavedRaw && rawFileId !== savedRawId && rawSavedContent === rawContent) {
            setRawFileId(savedRawId)
          }
        }
      }, [project?.directory, project?.framework, project?.port, project?.web?.viteConfigFile, globalDefaultDebugPort])

      useEffect(() => {
        writePrefs({
          workspace,
          viewMode: effectiveViewMode === 'folder' ? 'folder' : 'app',
          selectedFolder: activeFolderObj?.path || '',
          selected: selected || project?.directory || '',
        })
      }, [workspace, effectiveViewMode, activeFolderObj?.path, selected, project?.directory])

      // 持久化全局界面状态：侧栏文件夹展开、列表筛选、侧栏折叠、日志筛选与跟随滚动
      useEffect(() => {
        writePrefs({
          ui: {
            expandedMap,
            listFilter,
            sidebarCollapsed,
            errorsOnly,
            follow,
            dbgTreeKind,
            logSource,
            scanInterval,
            collapseStacks,
          },
        })
      }, [expandedMap, listFilter, sidebarCollapsed, errorsOnly, follow, dbgTreeKind, logSource, scanInterval, collapseStacks])

      // 「断点调试」源码树：恢复展开状态时，为已展开但尚未加载包数据的模块补一次加载
      useEffect(() => {
        if (effectiveViewMode !== 'app' || !project || project.framework === 'frontend' || activeTab !== 'debug') return
        const expModules = sourceTreeExp.modules || {}
        const missing = Object.keys(expModules).filter(
          mName => expModules[mName] && !sourceTree.packagesByModule[mName] && !restoredPkgModsRef.current.has(mName))
        for (const mName of missing) {
          restoredPkgModsRef.current.add(mName)
          void loadModulePackages(project, mName, false)
        }
      }, [effectiveViewMode, activeTab, project?.directory, project?.framework, sourceTree, sourceTreeExp])

      // 持久化当前工程的界面状态：Tab、调试底部抽屉、源码树展开、配置文件选择、打开中的源码文件
      useEffect(() => {
        if (!project) return
        if (persistProjectRef.current !== project.directory) {
          persistProjectRef.current = project.directory
          return
        }
        // 恢复窗口期 openSource 仍为 null，此时写快照值而不是 null，避免抹掉上次打开的文件
        const openFile = openFileRef.current
        saveProjectPref(project.directory, {
          ui: {
            activeTab,
            dbgBottomOpen,
            dbgBottomTab,
            sourceTreeExp,
            rawFileId,
            openFile,
            openTabs,
            autoJavaCheck,
          },
        })
      }, [sessionId, project?.directory, activeTab, dbgBottomOpen, dbgBottomTab, sourceTreeExp, rawFileId, openSource, openTabs, autoJavaCheck])

      // 进入「断点调试」时自动恢复上次打开的源码文件（树中选中高亮由 openSource 派生）：
      // 覆盖挂载后按持久化 Tab 恢复、切换工程后切回调试 Tab 等所有入口
      useEffect(() => {
        if (suppressRestoreOpenRef.current) {
          // 用户主动跳转打开的目标文件即将加载，本次跳过旧文件恢复
          suppressRestoreOpenRef.current = ''
          return
        }
        if (effectiveViewMode !== 'app' || !project || project.framework === 'frontend' || activeTab !== 'debug') return
        if (openSource || sourceLoading) return
        const savedOpen = openFileRef.current
          || (readPrefs().projectPrefs?.[project.directory]?.ui?.openFile || null)
        if (savedOpen && savedOpen.textOnly && savedOpen.fsPath) {
          // 上次打开的是前台/配置等文本文件：按绝对路径直接恢复（目录树未必已展开到该文件）
          void openFsPath(project, savedOpen.fsPath)
        } else if (savedOpen && savedOpen.relativePath) {
          void openSourceFile(project, savedOpen.moduleName || '', savedOpen.relativePath, 0)
        }
      }, [effectiveViewMode, activeTab, project?.directory, project?.framework, openSource, sourceLoading])

      // 打开/恢复源码文件后，在左侧树中滚动定位到该文件（不可见时才居中，模拟 IDE 的 reveal in tree）：
      // 类树按 data-file-id 匹配，目录树按 data-fs-path（绝对路径）匹配
      useEffect(() => {
        const want = pendingRevealRef.current
        if (!want || effectiveViewMode !== 'app' || activeTab !== 'debug') return
        if (!openSource || openSource.notFound || openSource.id !== want) return
        const container = dbgTreeRef.current
        if (!container) return
        const escAttr = value => String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
        let row = null
        try {
          row = container.querySelector(`[data-file-id="${escAttr(want)}"]`)
          if (!row && openSource.fsPath) {
            row = container.querySelector(`[data-fs-path="${escAttr(openSource.fsPath)}"]`)
          }
        } catch {
          row = null
        }
        if (!row) return
        const cRect = container.getBoundingClientRect()
        const rRect = row.getBoundingClientRect()
        if (rRect.top >= cRect.top && rRect.bottom <= cRect.bottom) {
          pendingRevealRef.current = ''
          return
        }
        container.scrollTop += (rRect.top - cRect.top) - (container.clientHeight - rRect.height) / 2
        pendingRevealRef.current = ''
      }, [openSource, sourceTree, sourceTreeExp, fsChildren, fsExpanded, fsRoots, dbgTreeKind, treeRevealTick, activeTab, effectiveViewMode, sidebarCollapsed])

      function showToast(nextToast) {
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
        setToast(nextToast)
        toastTimerRef.current = setTimeout(() => setToast(null), 6000)
      }

      function saveProjectPref(projectDir, patch) {
        const prefs = readPrefs()
        const current = prefs.projectPrefs || {}
        writePrefs({
          projectPrefs: {
            ...current,
            [projectDir]: { ...(current[projectDir] || {}), ...patch },
          },
        })
      }

      function saveF9Prefs(projectDir, patch, saveAsDefaults = false) {
        const prefs = readPrefs()
        const current = prefs.projectPrefs || {}
        const next = {
          projectPrefs: {
            ...current,
            [projectDir]: { ...(current[projectDir] || {}), ...patch },
          },
        }
        if (saveAsDefaults) {
          const { javaHome, mavenBin, mavenSettings, jrebelJar } = patch
          const defPatch = {}
          if (javaHome !== undefined) defPatch.javaHome = javaHome
          if (mavenBin !== undefined) defPatch.mavenBin = mavenBin
          if (mavenSettings !== undefined) defPatch.mavenSettings = mavenSettings
          if (jrebelJar !== undefined) defPatch.jrebelJar = jrebelJar
          if (Object.keys(defPatch).length) {
            next.f9Defaults = { ...(prefs.f9Defaults || {}), ...defPatch }
          }
        }
        writePrefs(next)
      }

      function getCustomVisitPath(projectDir) {
        if (project && project.directory === projectDir && activeTab === 'config') {
          return customVisitInput
        }
        return readPrefs().projectPrefs?.[projectDir]?.customVisitPath || ''
      }

      function findSiblingFrontendWithVar(backendProj) {
        if (!backendProj || backendProj.framework === 'frontend') return null
        const gKey = normKey(backendProj.groupPath)
        return projects.find(p => p.framework === 'frontend' && normKey(p.groupPath) === gKey && p.web?.hasBackendUrlVar) || null
      }

      function findSiblingBackendForFrontend(feProj) {
        if (!feProj || feProj.framework !== 'frontend') return null
        const gKey = normKey(feProj.groupPath)
        const backends = projects.filter(p => p.framework !== 'frontend' && normKey(p.groupPath) === gKey && p.port)
        if (backends.length === 1) return backends[0]
        if (backends.length > 1 && feProj.web?.matchedBackendPort) {
          return backends.find(b => b.port === feProj.web.matchedBackendPort) || backends[0]
        }
        return backends[0] || null
      }

      async function loadStructuredConfig(targetProject, force = false) {
        if (!targetProject) return
        if (!force && configProject === targetProject.directory && configData) return
        // 请求令牌：快速切换工程时，A 的响应晚到会把配置页错误地停在 A
        const token = ++configReqTokenRef.current
        setConfigLoading(true)
        setConfigNotice(null)
        try {
          const query = new URLSearchParams({
            session: sessionId,
            workspace,
            project: targetProject.directory,
          })
          const cfg = await json('/config?' + query)
          if (token !== configReqTokenRef.current) return
          setConfigProject(targetProject.directory)
          setConfigData(cfg)
          setConfigDraft(JSON.parse(JSON.stringify(cfg)))
          setConfigDirty(false)
          setDbCheckState(null)
          const sibFe = findSiblingFrontendWithVar(targetProject)
          setSyncFrontendProxy(Boolean(targetProject.frontend?.proxyMismatch || sibFe?.web?.proxyMismatch))
        } catch (error) {
          if (token !== configReqTokenRef.current) return
          setConfigNotice({ type: 'error', text: error.message })
        } finally {
          if (token === configReqTokenRef.current) setConfigLoading(false)
        }
      }

      async function loadRawFile(targetProject, fileId, force = false) {
        if (!targetProject || !fileId) return
        if (!force && rawProject === targetProject.directory && rawLoadedFile === fileId) return
        setRawLoading(true)
        setRawNotice(null)
        try {
          const query = new URLSearchParams({
            session: sessionId,
            workspace,
            project: targetProject.directory,
            file: fileId,
          })
          const res = await json('/config?' + query)
          setRawProject(targetProject.directory)
          setRawLoadedFile(fileId)
          setRawContent(res.content || '')
          setRawSavedContent(res.content || '')
        } catch (error) {
          setRawNotice({ type: 'error', text: error.message })
        } finally {
          setRawLoading(false)
        }
      }

      async function loadDebugState(targetProject, signal) {
        if (!targetProject || targetProject.framework === 'frontend') return
        const query = new URLSearchParams({
          session: sessionId,
          workspace,
          project: targetProject.directory,
        })
        const res = await json('/debug/state?' + query, { signal })
        if (signal?.aborted) return
        if (!res?.debug) {
          // 调试器已断开/进程退出：清空，避免界面继续显示上一次的调用栈和变量
          setDebugState(current => (current ? null : current))
          return
        }
        // 内容没变就不 setState：调试页每 750 毫秒全量重渲染同样会掉帧
        const next = res.debug
        setDebugState(current => (current && JSON.stringify(current) === JSON.stringify(next) ? current : next))
      }

      async function loadSourceList(targetProject, q = '') {
        if (!targetProject || targetProject.framework === 'frontend') return
        setSourceListLoading(true)
        try {
          const query = new URLSearchParams({
            session: sessionId,
            workspace,
            project: targetProject.directory,
          })
          if (q.trim()) query.set('q', q.trim())
          const res = await json('/debug/sources?' + query)
          setSourceFilesProject(targetProject.directory)
          setSourceFiles({
            files: res.files || [],
            truncated: Boolean(res.truncated),
            rootCount: res.rootCount || 0,
          })
        } catch (error) {
          setDebugError(error.message)
        } finally {
          setSourceListLoading(false)
        }
      }

      async function loadModulePackages(targetProject, moduleName, autoExpandPkg = true) {
        if (!targetProject || !moduleName) return null
        setSourceTreeLoadingMod(moduleName)
        try {
          const query = new URLSearchParams({
            session: sessionId,
            workspace,
            project: targetProject.directory,
            mode: 'tree',
            module: moduleName,
          })
          const res = await json('/debug/sources?' + query)
          const pkgs = res.packages || []
          const listed = (sourceTree.modules || []).find(m => m.moduleName === moduleName)
          // 模块列表里标记有源码，但这次扫描没找到/返回空包：
          // 是工程快照与树不一致的竞态——不缓存空结果（否则永远显示"暂无 Java 文件"），
          // 改为静默刷新整棵源码树（按当前工程对象重建模块列表），刷新后自动补载一次
          const retryKey = `${targetProject.directory}::${moduleName}`
          if (!pkgs.length && (res.moduleMissing || (listed ? listed.hasFiles !== false : false))) {
            if (!moduleRetryRef.current.has(retryKey)) {
              moduleRetryRef.current.add(retryKey)
              void loadSourceTree(targetProject).then(() => {
                // 稍等服务端扫描缓存稳定后自动补载一次；期间不再缓存空结果
                setTimeout(() => { void loadModulePackages(targetProject, moduleName, autoExpandPkg) }, 900)
              })
            } else {
              // 已自动重试过仍缺失：放行标记，允许用户下次手动展开再试
              moduleRetryRef.current.delete(retryKey)
            }
            return null
          }
          moduleRetryRef.current.delete(retryKey)
          setSourceTree(prev => ({
            ...prev,
            packagesByModule: {
              ...prev.packagesByModule,
              [moduleName]: { fileCount: res.fileCount || 0, packages: pkgs },
            },
          }))
          if (autoExpandPkg && pkgs.length > 0) {
            setSourceTreeExp(prev => {
              const nextPkgs = { ...prev.pkgs }
              const autoList = pkgs.length <= 4 ? pkgs : [pkgs[0]]
              for (const p of autoList) {
                const pKey = `${moduleName}::${p.packageName}`
                if (nextPkgs[pKey] === undefined) nextPkgs[pKey] = true
              }
              return { modules: { ...prev.modules, [moduleName]: true }, pkgs: nextPkgs }
            })
          }
          return res
        } catch (error) {
          setDebugError(error.message)
          return null
        } finally {
          setSourceTreeLoadingMod('')
        }
      }

      function buildTreeFromFlatFiles(files = []) {
        const modMap = new Map()
        for (const f of files) {
          const mName = f.moduleName || 'default'
          if (!modMap.has(mName)) modMap.set(mName, new Map())
          const pkgMap = modMap.get(mName)
          const pName = f.packageName || '(default)'
          if (!pkgMap.has(pName)) pkgMap.set(pName, [])
          pkgMap.get(pName).push(f)
        }
        const modules = []
        const packagesByModule = {}
        const expModules = {}
        const expPkgs = {}
        let first = true
        for (const [mName, pkgMap] of modMap.entries()) {
          modules.push({ moduleName: mName, hasFiles: true })
          const pkgs = [...pkgMap.entries()]
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([packageName, list]) => ({
              packageName,
              files: list.slice().sort((a, b) => a.className.localeCompare(b.className)),
            }))
          const fileCount = pkgs.reduce((s, p) => s + p.files.length, 0)
          packagesByModule[mName] = { fileCount, packages: pkgs }
          if (first) {
            first = false
            expModules[mName] = true
            for (const p of (pkgs.length <= 4 ? pkgs : pkgs.slice(0, 1))) {
              expPkgs[`${mName}::${p.packageName}`] = true
            }
          }
        }
        return { modules, packagesByModule, expModules, expPkgs }
      }

      async function loadSourceTree(targetProject) {
        if (!targetProject || targetProject.framework === 'frontend') return
        setSourceListLoading(true)
        try {
          const query = new URLSearchParams({
            session: sessionId,
            workspace,
            project: targetProject.directory,
            mode: 'tree',
          })
          const res = await json('/debug/sources?' + query)
          setSourceFilesProject(targetProject.directory)
          setSourceTreeProject(targetProject.directory)

          if (!Array.isArray(res.modules) && Array.isArray(res.files)) {
            const built = buildTreeFromFlatFiles(res.files)
            setSourceTree({
              rootCount: res.rootCount || built.modules.length,
              modules: built.modules,
              packagesByModule: built.packagesByModule,
              legacyFallback: Boolean(res.truncated),
            })
            setSourceTreeExp(prev => {
              // 合并而非覆盖：保留持久化恢复/打开文件自动补的展开键
              const modules = { ...prev.modules }
              const pkgs = { ...prev.pkgs }
              for (const [k, v] of Object.entries(built.expModules)) if (modules[k] === undefined) modules[k] = v
              for (const [k, v] of Object.entries(built.expPkgs)) if (pkgs[k] === undefined) pkgs[k] = v
              return { modules, pkgs }
            })
            return
          }

          const packagesByModule = {}
          const expModules = {}
          const expPkgs = {}
          if (res.initialModule?.moduleName) {
            const mName = res.initialModule.moduleName
            const pkgs = res.initialModule.packages || []
            packagesByModule[mName] = { fileCount: res.initialModule.fileCount || 0, packages: pkgs }
            expModules[mName] = true
            const autoList = pkgs.length <= 4 ? pkgs : pkgs.slice(0, 1)
            for (const p of autoList) expPkgs[`${mName}::${p.packageName}`] = true
          }
          setSourceTree(prev => ({
            rootCount: res.rootCount || 0,
            modules: res.modules || [],
            // 合并保留已加载的其他模块包结构：树请求与单模块懒加载并发完成时，
            // 整体替换会覆盖 loadModulePackages 刚写入的数据（表现为"只剩第一个模块有文件数"）
            packagesByModule: { ...prev.packagesByModule, ...packagesByModule },
            legacyFallback: false,
          }))
          setSourceTreeExp(prev => {
            // 合并而非覆盖：保留持久化恢复/打开文件自动补的展开键
            const modules = { ...prev.modules }
            const pkgs = { ...prev.pkgs }
            for (const [k, v] of Object.entries(expModules)) if (modules[k] === undefined) modules[k] = v
            for (const [k, v] of Object.entries(expPkgs)) if (pkgs[k] === undefined) pkgs[k] = v
            return { modules, pkgs }
          })
        } catch (error) {
          setDebugError(error.message)
        } finally {
          setSourceListLoading(false)
        }
      }

      // —— 目录树搜索：直接遍历文件系统，未点开的目录里的文件也能搜到 ——
      async function searchFsFiles(targetProject, keyword) {
        const q = String(keyword || '').trim()
        if (!targetProject || !q) {
          setFsSearch({ query: q, loading: false, entries: [], truncated: false })
          return
        }
        // 连续输入时只保留最后一次搜索的结果，避免旧响应覆盖新结果
        const token = ++fsSearchTokenRef.current
        setFsSearch(prev => ({ query: q, loading: true, entries: prev.query === q ? prev.entries : [], truncated: false }))
        try {
          const query = new URLSearchParams({
            session: sessionId,
            workspace,
            project: targetProject.directory,
            mode: 'fssearch',
            q,
          })
          const res = await json('/debug/sources?' + query)
          if (token !== fsSearchTokenRef.current) return
          setFsSearch({
            query: q,
            loading: false,
            entries: res.entries || [],
            truncated: Boolean(res.truncated),
          })
        } catch (error) {
          if (token !== fsSearchTokenRef.current) return
          setFsSearch({ query: q, loading: false, entries: [], truncated: false })
          setDebugError(error.message)
        }
      }

      // 搜索结果里的目录：清空搜索并展开到该目录（与 IDE 的「定位」一致）
      function revealFsDirResult(entry) {
        if (!project || !entry?.path) return
        setSourceQuery('')
        setFsSearch({ query: '', loading: false, entries: [], truncated: false })
        const roots = fsRoots || []
        const normPath = p => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
        const root = roots.find(r => {
          const rp = normPath(r.path)
          const ep = normPath(entry.path)
          return ep === rp || ep.startsWith(rp + '/')
        })
        if (!root) return
        const chain = []
        let cur = String(root.path)
        const rest = String(entry.path).slice(String(root.path).length).split(/[\\/]/).filter(Boolean)
        for (const seg of rest) {
          cur = cur.replace(/[\\/]+$/, '') + '\\' + seg
          chain.push(cur)
        }
        setFsExpanded(prev => {
          const next = { ...prev, [root.path]: true }
          for (const dir of chain) next[dir] = true
          return next
        })
        void loadFsDir(root.path)
        for (const dir of chain) void loadFsDir(dir)
      }

      // —— IDEA 式目录树（目录/前台/配置文件全可见，按目录懒加载） ——
      async function loadFsDir(dirPath = '') {
        if (!project) return
        const loadKey = dirPath || ''
        setFsLoadingPaths(prev => ({ ...prev, [loadKey]: true }))
        if (!dirPath) setFsRootsLoading(true)
        try {
          const query = new URLSearchParams({
            session: sessionId,
            workspace,
            project: project.directory,
            mode: 'fs',
          })
          if (dirPath) query.set('dir', dirPath)
          const res = await json('/debug/sources?' + query)
          const entries = res.entries || []
          if (dirPath) {
            setFsChildren(prev => ({ ...prev, [dirPath]: entries }))
          } else {
            setFsRoots(entries)
            // 与类视图一致：默认展开第一个根（war 工程）并预载其一层目录
            const first = entries.find(entry => entry.dir)
            if (first) {
              setFsExpanded(prev => (prev[first.path] === undefined ? { ...prev, [first.path]: true } : prev))
              void loadFsDir(first.path)
            }
          }
        } catch (error) {
          setDebugError(error.message)
        } finally {
          setFsLoadingPaths(prev => {
            if (!(loadKey in prev)) return prev
            const next = { ...prev }
            delete next[loadKey]
            return next
          })
          if (!dirPath) setFsRootsLoading(false)
        }
      }

      // 按绝对路径打开任意文本文件（java 命中源码根时同样走后端 mode=file 完整流程）
      async function openFsPath(targetProject, filePath) {
        if (!targetProject || !filePath) return
        // 请求令牌：快速点两个文件时，先发后到的旧响应不能覆盖新打开的文件
        const token = ++openReqTokenRef.current
        setSourceLoading(true)
        setDebugError('')
        try {
          const query = new URLSearchParams({
            session: sessionId,
            workspace,
            project: targetProject.directory,
            mode: 'file',
            path: filePath,
          })
          const res = await json('/debug/sources?' + query)
          if (token !== openReqTokenRef.current) return
          applyOpenedSource(targetProject, { ...res, fsPath: res.fsPath || filePath })
        } catch (error) {
          if (token !== openReqTokenRef.current) return
          setDebugError(error.message)
        } finally {
          if (token === openReqTokenRef.current) setSourceLoading(false)
        }
      }

      async function openFsFile(entry) {
        if (!project || !entry?.path || entry.dir) return
        await openFsPath(project, entry.path)
        setMobileListOpen(false)
      }

      // —— 目录树右键菜单：刷新 / 重命名 / 在资源管理器中打开 ——
      const fsParentOf = p => String(p || '').replace(/[\\/][^\\/]*$/, '')
      // Java 源码根（src/main/java）字面前缀：包节点是扁平列表的一员，刷新时要重载整个源码根
      const fsJavaRootOf = p => {
        const raw = String(p || '')
        const parts = raw.split(/[\\/]/)
        const sepChar = raw.includes('\\') ? '\\' : '/'
        for (let i = 0; i + 2 < parts.length; i++) {
          if (parts[i].toLowerCase() === 'src' && parts[i + 1].toLowerCase() === 'main' && parts[i + 2].toLowerCase() === 'java') {
            return { rootPath: parts.slice(0, i + 3).join(sepChar), pkg: parts.slice(i + 3).join('.') }
          }
        }
        return null
      }
      const fsPathIsUnder = (child, parent) => {
        const c = String(child || '').replace(/\\/g, '/').toLowerCase()
        const p = String(parent || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
        return c === p || c.startsWith(p + '/')
      }

      function openFsMenu(event, entry) {
        if (!entry?.path) return
        event.preventDefault()
        event.stopPropagation()
        fsActiveRef.current = entry
        const menuW = 176
        const menuH = 118
        setFsMenu({
          entry,
          x: Math.max(6, Math.min(event.clientX, window.innerWidth - menuW - 6)),
          y: Math.max(6, Math.min(event.clientY, window.innerHeight - menuH - 6)),
        })
      }

      // 刷新：目录重新拉一层；文件重新拉其父目录（缓存一并失效，重命名/外部改动后可见）
      // 包节点是扁平列表的一员，其父目录并不在树里，必须重载整个 java 源码根
      async function refreshFsEntry(entry) {
        if (!project || !entry?.path) return
        setFsMenu(null)
        const javaInfo = fsJavaRootOf(entry.path)
        const isFlatPackage = Boolean(javaInfo && javaInfo.pkg)
        const targetDir = isFlatPackage
          ? javaInfo.rootPath
          : (entry.dir ? entry.path : fsParentOf(entry.path))
        setFsChildren(prev => {
          const next = {}
          for (const [k, v] of Object.entries(prev)) {
            if (fsPathIsUnder(k, targetDir)) continue
            next[k] = v
          }
          return next
        })
        if (!targetDir) {
          await loadFsDir('')
          return
        }
        await loadFsDir(targetDir)
        if (entry.dir && !isFlatPackage) setFsExpanded(prev => ({ ...prev, [entry.path]: true }))
      }

      function startFsRename(entry) {
        if (!entry?.path) return
        setFsMenu(null)
        setFsRenaming(entry.path)
        setFsRenameValue(entry.name || '')
      }

      async function revealFsEntry(entry) {
        if (!project || !entry?.path) return
        setFsMenu(null)
        try {
          await json('/debug/action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
            body: JSON.stringify({
              action: 'reveal-path',
              session: sessionId,
              workspace,
              project: project.directory,
              path: entry.path,
            }),
          })
        } catch (error) {
          showToast({ type: 'error', title: '打开资源管理器失败', message: error.message })
        }
      }

      async function submitFsRename(entry) {
        if (!project || !entry?.path || fsRenameBusy) return
        const nextName = String(fsRenameValue || '').trim()
        setFsRenaming(null)
        if (!nextName || nextName === entry.name) return
        setFsRenameBusy(true)
        try {
          const res = await json('/debug/action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
            body: JSON.stringify({
              action: 'rename-path',
              session: sessionId,
              workspace,
              project: project.directory,
              path: entry.path,
              name: nextName,
            }),
          })
          const info = res?.renamed || {}
          const from = info.from || entry.path
          const to = info.to || entry.path
          if (!info.renamed) return

          // 缓存路径前缀重写：被改名目录的已加载子目录与展开状态一并迁移
          setFsChildren(prev => {
            const next = {}
            for (const [key, value] of Object.entries(prev)) {
              if (fsPathIsUnder(key, from)) continue
              next[key] = (value || []).map(child => (child.path === from
                ? { ...child, name: nextName, path: to }
                : child))
            }
            return next
          })
          setFsExpanded(prev => {
            const next = {}
            for (const [key, value] of Object.entries(prev)) {
              if (fsPathIsUnder(key, from)) continue
              next[key] = value
            }
            if (entry.dir && prev[from]) next[to] = true
            return next
          })
          // 已打开标签同步改名后的路径，避免标签指向旧路径
          setOpenTabs(prev => prev.map(tab => {
            if (!tab.fsPath || !fsPathIsUnder(tab.fsPath, from)) return tab
            const nextPath = String(tab.fsPath).toLowerCase() === String(from).toLowerCase()
              ? to
              : to + String(tab.fsPath).slice(String(from).length)
            const fileName = nextPath.split(/[\\/]/).filter(Boolean).at(-1) || tab.title
            return {
              ...tab,
              fsPath: nextPath,
              key: nextPath.toLowerCase(),
              title: entry.dir ? tab.title : fileName,
            }
          }))
          // 包节点属于扁平列表：改名后必须重载整个 java 源码根，否则行里还是旧包名
          const renamedJava = entry.pkg ? fsJavaRootOf(to) : null
          if (renamedJava && renamedJava.rootPath) {
            setFsChildren(prev => {
              const next = {}
              for (const [key, value] of Object.entries(prev)) {
                if (fsPathIsUnder(key, renamedJava.rootPath)) continue
                next[key] = value
              }
              return next
            })
            void loadFsDir(renamedJava.rootPath)
          } else if (entry.dir) {
            void loadFsDir(to)
          }

          // 已打开文件跟随改名（目录改名时同步改前缀），避免编辑器指向旧路径
          if (openSource?.fsPath && fsPathIsUnder(openSource.fsPath, from)) {
            const newPath = openSource.fsPath.toLowerCase() === String(from).toLowerCase()
              ? to
              : to + String(openSource.fsPath).slice(String(from).length)
            await openFsPath(project, newPath)
          }
          showToast({ type: 'ok', title: '已重命名', message: `${entry.name} → ${nextName}` })
        } catch (error) {
          showToast({ type: 'error', title: '重命名失败', message: error.message })
        } finally {
          setFsRenameBusy(false)
        }
      }

      // —— 已打开文件标签：记录最近打开的文件，可在标签栏直接切回 ——
      const tabKeyOf = source => {
        if (!source) return ''
        return source.fsPath
          ? String(source.fsPath).toLowerCase()
          : `${source.moduleName || ''}::${source.relativePath || ''}`
      }

      function rememberOpenTab(source) {
        if (!source || source.notFound) return
        const key = tabKeyOf(source)
        if (!key) return
        const segs = String(source.relativePath || '').split('/').filter(Boolean)
        const title = source.textOnly
          ? (source.fileName || segs.at(-1) || key)
          : `${source.className || segs.at(-1)?.replace(/\.java$/, '') || 'source'}.java`
        const entry = {
          key,
          title,
          fsPath: source.fsPath || '',
          moduleName: source.moduleName || '',
          relativePath: source.relativePath || '',
          textOnly: Boolean(source.textOnly),
        }
        setOpenTabs(prev => [entry, ...prev.filter(tab => tab.key !== key)].slice(0, OPEN_TAB_LIMIT))
      }

      function openTabEntry(tab) {
        if (!project || !tab) return
        if (tab.fsPath) void openFsPath(project, tab.fsPath)
        else if (tab.relativePath) void openSourceFile(project, tab.moduleName, tab.relativePath, 0)
      }

      function closeTabEntry(event, tab) {
        if (event) event.stopPropagation()
        const isActive = tabKeyOf(openSource) === tab.key
        const rest = openTabs.filter(item => item.key !== tab.key)
        setOpenTabs(rest)
        // 关闭当前文件时切到相邻标签，避免编辑器停在已关闭的文件上
        if (isActive && rest.length) openTabEntry(rest[0])
      }

      // 右键菜单：点击外部、Esc、滚动即关闭
      useEffect(() => {
        if (!fsMenu) return
        const close = () => setFsMenu(null)
        const onKey = event => { if (event.key === 'Escape') close() }
        window.addEventListener('mousedown', close)
        window.addEventListener('keydown', onKey)
        window.addEventListener('scroll', close, true)
        return () => {
          window.removeEventListener('mousedown', close)
          window.removeEventListener('keydown', onKey)
          window.removeEventListener('scroll', close, true)
        }
      }, [fsMenu])

      // 菜单定位校正：若实测位置与期望的视口坐标不一致（祖先 transform/contain 造成），回推偏移后再夹紧到视口内
      useEffect(() => {
        if (!fsMenu) {
          if (fsMenuShift.x !== 0 || fsMenuShift.y !== 0) setFsMenuShift({ x: 0, y: 0 })
          return
        }
        const el = fsMenuRef.current
        if (!el) return
        const rect = el.getBoundingClientRect()
        const expectX = fsMenu.x - fsMenuShift.x
        const expectY = fsMenu.y - fsMenuShift.y
        const dx = rect.left - expectX
        const dy = rect.top - expectY
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
          setFsMenuShift(prev => ({ x: prev.x + dx, y: prev.y + dy }))
          return
        }
        // 越界时夹回视口（菜单可能因靠近右/下边缘被遮挡）
        const maxX = Math.max(6, window.innerWidth - rect.width - 8)
        const maxY = Math.max(6, window.innerHeight - rect.height - 8)
        if (rect.left < 6 || rect.top < 6 || rect.left > maxX || rect.top > maxY) {
          const clampX = Math.min(maxX, Math.max(6, rect.left))
          const clampY = Math.min(maxY, Math.max(6, rect.top))
          setFsMenuShift(prev => ({ x: prev.x + (rect.left - clampX), y: prev.y + (rect.top - clampY) }))
        }
      }, [fsMenu, fsMenuShift])

      // 树内快捷键：F2 重命名、F5 刷新当前聚焦节点（与右键菜单提示一致）
      useEffect(() => {
        if (effectiveViewMode !== 'app' || activeTab !== 'debug' || dbgTreeKind !== 'dir') return
        const onKey = event => {
          if (event.key !== 'F2' && event.key !== 'F5') return
          const container = dbgTreeRef.current
          const entry = fsActiveRef.current
          if (!container || !entry?.path) return
          if (!container.contains(document.activeElement)) return
          event.preventDefault()
          if (event.key === 'F2') startFsRename(entry)
          else void refreshFsEntry(entry)
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [effectiveViewMode, activeTab, dbgTreeKind, dbgTreeRef.current])

      useEffect(() => {
        if (dbgTreeKind !== 'dir' || !project || project.framework === 'frontend') return
        // 只在调试页真正可见时才扫目录树：之前只是点一下工程列表就会多发起一次文件系统扫描
        if (effectiveViewMode !== 'app' || activeTab !== 'debug') return
        // 同一工程再次进入调试页：保留已有展开状态，只补加载还没取过的层级
        if (fsTreeProjectRef.current === project.directory) {
          if (fsChildren[''] === undefined) void loadFsDir('')
          return
        }
        fsTreeProjectRef.current = project.directory
        setFsChildren({})
        setFsExpanded({})
        void loadFsDir('')
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [dbgTreeKind, project?.directory, activeTab, effectiveViewMode])

      // 展开某文件的所有祖先目录（按字面绝对路径逐级匹配，含 Junction），并按需加载未缓存的层级
      function expandAncestorsOfPath(targetFsPath) {
        if (!targetFsPath || !fsRoots.length) return []
        const normP = p => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
        const target = normP(targetFsPath)
        const root = fsRoots.find(r => {
          const rp = normP(r.path)
          return target === rp || target.startsWith(rp + '/')
        })
        if (!root) return []
        const rootNorm = normP(root.path)
        const relSegs = String(targetFsPath).replace(/\\/g, '/').slice(rootNorm.length + 1).split('/').filter(Boolean)
        if (relSegs.length <= 1) return []
        relSegs.pop()
        let cur = String(root.path)
        const chain = []
        for (const seg of relSegs) {
          cur = /[\\/]$/.test(cur) ? cur + seg : cur + '\\' + seg
          chain.push(cur)
        }
        setFsExpanded(prev => {
          const next = { ...prev, [root.path]: true }
          let changed = prev[root.path] !== true
          for (const dir of chain) if (next[dir] !== true) { next[dir] = true; changed = true }
          return changed ? next : prev
        })
        for (const dir of [root.path, ...chain]) {
          if (fsChildren[dir] === undefined) void loadFsDir(dir)
        }
        return chain
      }

      // 「最近修改」：按文件修改时间列出最近改过的 Java 文件（服务端扫描并缓存 30 秒）
      async function loadRecentFiles(targetProject = project) {
        if (!targetProject) return
        setRecentLoading(true)
        try {
          const query = new URLSearchParams({
            session: sessionId,
            workspace,
            project: targetProject.directory,
            mode: 'recent',
            limit: '15',
          })
          const res = await json('/debug/sources?' + query)
          if (targetProject.directory !== project?.directory) return
          setRecentFiles(Array.isArray(res?.files) ? res.files : [])
        } catch {
          setRecentFiles([])
        } finally {
          setRecentLoading(false)
        }
      }

      // 树头「定位当前文件」：展开祖先并滚动到当前打开的文件（手动触发，可反复使用）
      async function revealCurrentFileInTree() {
        if (!openSource?.fsPath) return
        if (sourceQuery.trim()) setSourceQuery('')
        const chain = expandAncestorsOfPath(openSource.fsPath)
        // 等待最后一级目录内容加载完成后再滚动定位
        const parent = chain[chain.length - 1]
        if (parent && fsChildren[parent] === undefined) await loadFsDir(parent)
        pendingRevealRef.current = openSource.id || ''
        setTreeRevealTick(tick => tick + 1)
      }

      // 目录树 reveal：打开/恢复文件后自动展开其祖先目录
      useEffect(() => {
        if (dbgTreeKind !== 'dir' || !openSource || openSource.notFound) return
        expandAncestorsOfPath(openSource.fsPath)
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [dbgTreeKind, openSource?.fsPath, openSource?.notFound, fsRoots])

      // 已展开但尚未加载过内容的目录自动补一次请求：定位时一次展开多层也能逐层填满，
      // 否则渲染会把「未加载」误显示成「空目录」，文件永远定位不到
      useEffect(() => {
        if (dbgTreeKind !== 'dir' || !project) return
        const missing = Object.keys(fsExpanded).filter(dir => fsExpanded[dir]
          && fsChildren[dir] === undefined
          && !fsLoadingPaths[dir])
        for (const dir of missing) void loadFsDir(dir)
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [fsExpanded, fsChildren, fsLoadingPaths, dbgTreeKind, project?.directory])

      const DBG_LINE_HEIGHT = 20

      function jumpToLine(lineNumber) {
        const el = editAreaRef.current
        if (!el || !lineNumber) return
        el.scrollTop = Math.max(0, (lineNumber - 1) * DBG_LINE_HEIGHT - el.clientHeight / 2)
      }

      // —— 代码区滚动增强：自定义纵向滚动条（悬停光标不再是文本竖线）+ Ctrl+滚轮整页滚动 ——
      const VSBAR_MIN_THUMB = 32

      function measureVsbar() {
        const el = editAreaRef.current
        if (!el) return
        const page = el.clientHeight
        const total = Math.max(el.scrollHeight, page)
        setSrcVsbar(prev => (prev.top === el.scrollTop && prev.page === page && prev.total === total)
          ? prev
          : { top: el.scrollTop, page, total, track: page })
      }

      function vsbarThumbStyle() {
        const { top, page, total, track } = srcVsbar
        if (track <= 0 || total <= page) return { display: 'none' }
        const thumbH = Math.min(track, Math.max(VSBAR_MIN_THUMB, Math.round((page / Math.max(1, total)) * track)))
        const thumbTop = Math.round((top / Math.max(1, total - page)) * Math.max(0, track - thumbH))
        return { top: thumbTop + 'px', height: thumbH + 'px' }
      }

      // 容器尺寸变化时重算（打开新文件、底部抽屉展开收起、窗口缩放等）
      useEffect(() => {
        measureVsbar()
        const el = editAreaRef.current
        if (!el || typeof ResizeObserver === 'undefined') return
        const ro = new ResizeObserver(() => measureVsbar())
        ro.observe(el)
        return () => ro.disconnect()
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [openSource])

      // 编辑内容变化（增删行）会改变 scrollHeight，需要重新度量
      useEffect(() => {
        measureVsbar()
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [srcDraft])

      // 按住 Ctrl 滚动滚轮：每次翻一页，快速到达文件底部（同时拦截原生 Ctrl+滚轮缩放）
      useEffect(() => {
        const host = dbgCodeRef.current
        if (!host) return
        const onWheel = event => {
          if (!event.ctrlKey || event.deltaY === 0) return
          const el = editAreaRef.current
          if (!el) return
          event.preventDefault()
          const step = Math.max(120, el.clientHeight - 40)
          el.scrollTop += event.deltaY > 0 ? step : -step
        }
        host.addEventListener('wheel', onWheel, { passive: false })
        return () => host.removeEventListener('wheel', onWheel)
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [openSource])

      function onVsbarMouseDown(event) {
        const el = editAreaRef.current
        const track = event.currentTarget
        if (!el || !track || event.button !== 0) return
        event.preventDefault()
        event.stopPropagation()
        const rect = track.getBoundingClientRect()
        const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
        if (maxScroll <= 0 || rect.height <= 4) return
        const thumbH = Math.max(VSBAR_MIN_THUMB, Math.round((el.clientHeight / Math.max(1, el.scrollHeight)) * rect.height))
        const thumbTop = Math.round((el.scrollTop / maxScroll) * Math.max(0, rect.height - thumbH))
        let grabOffset = thumbH / 2
        if (event.target === track.firstChild) {
          // 拖动滑块：记录按下点相对滑块顶部的偏移
          grabOffset = event.clientY - (rect.top + thumbTop)
        } else {
          // 点击轨道：朝点击方向翻一页（与浏览器行为一致），按住可继续拖动
          const page = Math.max(120, el.clientHeight - 40)
          el.scrollTop += event.clientY >= rect.top + thumbTop + thumbH / 2 ? page : -page
        }
        const onMove = moveEvent => {
          const frac = Math.min(1, Math.max(0, (moveEvent.clientY - rect.top - grabOffset) / Math.max(1, rect.height - thumbH)))
          el.scrollTop = Math.round(frac * maxScroll)
        }
        const onUp = () => {
          window.removeEventListener('mousemove', onMove)
          window.removeEventListener('mouseup', onUp)
        }
        window.addEventListener('mousemove', onMove)
        window.addEventListener('mouseup', onUp)
      }

      function applyOpenedSource(targetProject, res, scrollLine = 0) {
        setOpenSource(res)
        rememberOpenTab(res)
        // 持久化快照：java 存模块+相对路径（恢复走源码定位），textOnly 存绝对路径（恢复按路径直接打开）
        openFileRef.current = !res || res.notFound
          ? null
          : res.textOnly
            ? (res.fsPath
              ? { textOnly: true, fsPath: res.fsPath, moduleName: res.moduleName || '', relativePath: res.relativePath || '' }
              : null)
            : (res.relativePath
              ? {
                  moduleName: res.moduleName || '',
                  packageName: res.packageName || '',
                  relativePath: res.relativePath,
                  fsPath: res.fsPath || '',
                }
              : null)
        pendingRevealRef.current = res && !res.notFound && res.id ? res.id : ''
        suppressRestoreOpenRef.current = ''
        const text = res && !res.notFound ? (res.lines || []).join('\n') : ''
        setSrcDraft(text)
        setSrcOriginal(text)
        setSrcScroll({ top: 0, left: 0 })
        setCodeMatchIdx(0)
        if (scrollLine > 0) {
          setTimeout(() => jumpToLine(scrollLine), 50)
        }
        if (res && !res.notFound && res.moduleName) {
          const mName = res.moduleName
          const pkgKey = `${mName}::${res.packageName || '(default)'}`
          setSourceTreeExp(prev => ({
            modules: { ...prev.modules, [mName]: true },
            pkgs: { ...prev.pkgs, [pkgKey]: true },
          }))
          if (!sourceTree.packagesByModule[mName]) {
            void loadModulePackages(targetProject, mName, false)
          }
        }
      }

      async function openSourceFile(targetProject, moduleName, relativePath, scrollLine = 0) {
        if (!targetProject || !relativePath) return
        const token = ++openReqTokenRef.current
        setSourceLoading(true)
        setDebugError('')
        try {
          const query = new URLSearchParams({
            session: sessionId,
            workspace,
            project: targetProject.directory,
            file: relativePath,
          })
          if (moduleName) query.set('module', moduleName)
          const res = await json('/debug/sources?' + query)
          if (token !== openReqTokenRef.current) return
          applyOpenedSource(targetProject, res, scrollLine)
        } catch (error) {
          if (token !== openReqTokenRef.current) return
          setDebugError(error.message)
        } finally {
          if (token === openReqTokenRef.current) setSourceLoading(false)
        }
      }

      async function openSourceLocation(targetProject, fqcn, fileHint = '', scrollLine = 0) {
        if (!targetProject || (!fqcn && !fileHint)) return
        const token = ++openReqTokenRef.current
        setSourceLoading(true)
        setDebugError('')
        try {
          const query = new URLSearchParams({
            session: sessionId,
            workspace,
            project: targetProject.directory,
            fqcn: fqcn || '',
          })
          if (fileHint) query.set('file', fileHint)
          const res = await json('/debug/sources?' + query)
          if (token !== openReqTokenRef.current) return
          if (res?.notFound) {
            setOpenSource(res)
            openFileRef.current = null
            return
          }
          applyOpenedSource(targetProject, res, scrollLine)
        } catch (error) {
          if (token !== openReqTokenRef.current) return
          setDebugError(error.message)
        } finally {
          if (token === openReqTokenRef.current) setSourceLoading(false)
        }
      }

      async function debugAct(action, extra = {}) {
        // 并发隔离：只有同一工程正在执行调试操作时才拦截，其它工程照常操作
        if (!project || project.framework === 'frontend' || isDebugBusy(project.directory)) return
        setDebugBusyFor(project.directory, true)
        setDebugError('')
        try {
          const payload = {
            action,
            session: sessionId,
            workspace,
            project: project.directory,
            ...extra,
          }
          if (project.framework === 'f9') {
            if (javaHomeInput.trim() && !payload.javaHome) payload.javaHome = javaHomeInput.trim()
            if (action === 'run-main') {
              if (mavenBinInput.trim() && !payload.mavenBin) payload.mavenBin = mavenBinInput.trim()
              if (mavenSettingsInput.trim() && !payload.mavenSettings) payload.mavenSettings = mavenSettingsInput.trim()
              if (jrebelJarInput.trim() && !payload.jrebelJar) payload.jrebelJar = jrebelJarInput.trim()
            }
          }
          // run-main 属于运行操作走 /action；其余调试操作走 /debug/action
          const endpoint = action === 'run-main' ? '/action' : '/debug/action'
          const res = await json(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
            body: JSON.stringify(payload),
          })
          if (res?.debug) setDebugState(res.debug)
          if (action === 'run-main') {
            showToast({
              type: 'ok',
              title: 'Rebel Debug 已启动',
              message: `正在以 Debug + JRebel 启动 ${(payload.mainClass || '').split('.').pop() || '主类'}（工作目录为分支根目录），输出见「运行日志」。`,
            })
          }
          if (action === 'eval') {
            setEvalResult({ expr: res.expr, result: res.result })
          } else if (action === 'thread-dump') {
            setInspectorLogTab('dump')
            showToast({ type: 'ok', title: '线程快照已采集', message: '已在右侧检验面板展示 jstack 输出。' })
          }
          return res
        } catch (error) {
          setDebugError(error.message)
        } finally {
          setDebugBusyFor(project.directory, false)
        }
      }

      // main 调试进程与 war 运行一样计入「运行中」状态（侧栏圆点/筛选/计数）
      function appHasActiveRun(item) {
        return Boolean(item?.runtime?.active || (item?.mainRuns || []).some(runItem => runItem?.active))
      }

      // main 调试进程与 war 运行一样计入「运行中」状态（侧栏圆点/筛选/计数）
      function appHasActiveRun(item) {
        return Boolean(item?.runtime?.active || (item?.mainRuns || []).some(runItem => runItem?.active))
      }

      // 「更新打包」弹窗：列出文件夹内 war 工程及其依赖模块，勾选后打包到 _docs/更新文档
      const [updatePkgFolder, setUpdatePkgFolder] = useState(null)
      const [updatePkgChecked, setUpdatePkgChecked] = useState({})
      const [updatePkgResult, setUpdatePkgResult] = useState('')
      // 打包失败时的构建输出：{ lines: 末尾若干行, file: 完整日志路径 }
      const [updatePkgLog, setUpdatePkgLog] = useState(null)
      // 打包进行中 / 上次成功打包的输出目录：独立于弹窗存在，弹窗关闭后仍保持
      const [pkgRunning, setPkgRunning] = useState(false)
      const [pkgLastOutput, setPkgLastOutput] = useState('')
      // 轮询后台打包进度失败时的提示（后台任务本身不受影响，避免用户以为打包停了）
      const [pkgPollError, setPkgPollError] = useState('')
      // 打包产物 diff：与同文件夹上一次成功打包对比（新增 / 变大变小 / 缺失）
      const [updatePkgDiff, setUpdatePkgDiff] = useState(null)

      async function openPortPanel() {
        if (!project) return
        const ports = [{ port: Number(project.port) || 0, label: '应用端口' }]
        if (project.framework !== 'frontend') {
          const dbgPort = Number(debugPortInput || globalDefaultDebugPort || 5005)
          if (dbgPort && dbgPort !== ports[0].port) ports.push({ port: dbgPort, label: '调试端口' })
        }
        const rows = ports.filter(item => item.port).map(item => ({ ...item, loading: true, inUse: false, pid: 0, name: '', error: '' }))
        setPortRows(rows)
        setModalMode('ports')
        for (const row of rows) void queryPortRow(row.port)
      }

      async function queryPortRow(port) {
        setPortRows(prev => prev.map(row => row.port === port ? { ...row, loading: true, error: '' } : row))
        try {
          const res = await json('/action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
            body: JSON.stringify({ action: 'port-usage', session: sessionId, workspace, port }),
          })
          const usage = res?.usage || {}
          setPortRows(prev => prev.map(row => row.port === port
            ? { ...row, loading: false, inUse: Boolean(usage.inUse), pid: Number(usage.pid) || 0, name: usage.name || '' }
            : row))
        } catch (error) {
          setPortRows(prev => prev.map(row => row.port === port ? { ...row, loading: false, error: error.message } : row))
        }
      }

      async function killPortRow(row) {
        if (!row?.pid) return
        const label = `${row.name || '未知进程'}（PID ${row.pid}）`
        if (typeof window !== 'undefined' && typeof window.confirm === 'function'
          && !window.confirm(`确定结束 ${label}？端口 :${row.port} 会被立即释放。`)) return
        try {
          await json('/action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
            body: JSON.stringify({ action: 'kill-port', session: sessionId, workspace, port: row.port, pid: row.pid }),
          })
          showToast({ type: 'ok', title: '已结束占用进程', message: `${label} 已结束，端口 :${row.port} 已释放` })
          void queryPortRow(row.port)
        } catch (error) {
          showToast({ type: 'error', title: '结束进程失败', message: error.message })
        }
      }


      async function openLocalFolder(dirPath) {

        if (!dirPath) return
        try {
          await json('/action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
            body: JSON.stringify({ action: 'open-folder', session: sessionId, workspace, path: dirPath }),
          })
          showToast({ type: 'ok', title: '已在资源管理器打开', message: dirPath })
        } catch (error) {
          showToast({ type: 'error', title: '打开目录失败', message: error.message })
        }
      }

      function openUpdatePackageModal(folderObj) {
        setUpdatePkgFolder(folderObj)
        setUpdatePkgChecked({})
        setUpdatePkgResult('')
        setUpdatePkgLog(null)
        setPkgPollError('')
        setUpdatePkgDiff(null)
        setModalError('')
        setModalMode('update-package')
        // 重新打开弹窗时按文件夹找回正在运行/刚完成的打包任务（任务在服务端后台运行，不随弹窗关闭而中断）
        const folderPath = folderObj?.path || ''
        if (!folderPath) return
        void (async () => {
          try {
            const res = await json('/action', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
              body: JSON.stringify({ action: 'package-status', session: sessionId, workspace, folderPath }),
            })
            const job = res?.job
            if (!job) return
            if (job.status === 'running') {
              void pollPackageJob(job.id)
            } else if (Date.now() - Number(job.finishedAt || 0) < 10 * 60 * 1000) {
              applyPackageJob(job)
            }
          } catch {
            // 恢复失败不影响正常打包
          }
        })()
      }

      function updatePkgItems() {
        // 直接以当前 /state 的 projects（启动/停止按钮同一数据源）按 groupPath 过滤，
        // 保证 directory 一定有效；不再依赖弹窗打开时捕获的快照
        const baseKey = normKey(updatePkgFolder?.path || '')
        const apps = projects.filter(p => normKey(p.groupPath || p.workspaceRoot || p.directory) === baseKey
          && p.framework === 'f9' && (p.maven?.relatedModules?.length > 0))
        return apps.map(app => ({
          app,
          modules: (app.maven.relatedModules || [])
            .filter(mod => mod.directory && mod.packaging !== 'pom')
            .map(mod => ({ mod, checked: updatePkgChecked[mod.directory] !== false })),
          configs: (app.exportableConfigs || [])
            .filter(configId => updatePkgChecked[`config:${app.directory}:${configId}`] === true),
        }))
      }

      const updatePkgSelectedCount = updatePkgItems()
        .reduce((sum, item) => sum + item.modules.filter(entry => entry.checked).length, 0)

      // 打包任务在服务端后台运行：前端只负责轮询，切换 Chat / 关闭弹窗都不会中断构建
      const pkgPollRef = useRef(null)
      const pkgJobIdRef = useRef('')

      function stopPkgPolling() {
        if (pkgPollRef.current) {
          clearTimeout(pkgPollRef.current)
          pkgPollRef.current = null
        }
      }

      // 把服务端任务结果映射到弹窗状态（成功/失败/进行中）
      function applyPackageJob(job) {
        if (!job) return
        if (job.status === 'running') {
          setPkgRunning(true)
          setModalBusy(true)
          setModalError('')
          return
        }
        setPkgRunning(false)
        setModalBusy(false)
        const results = job.results || []
        if (job.status === 'failed') {
          const failed = results.find(r => r.ok === false) || {}
          setUpdatePkgLog({ lines: job.logTail || failed.logTail || [], file: job.logFile || failed.logFile || '' })
          setUpdatePkgResult('')
          setModalError(`${failed.project ? failed.project + '：' : ''}${job.error || failed.error || '打包失败'}`)
          showToast({
            type: 'error',
            title: '更新打包失败',
            message: `${job.error || '打包失败'}${job.logFile ? '（构建输出已在弹窗内展开）' : ''}`,
          })
          triggerRefresh()
          return
        }
        setUpdatePkgLog(null)
        setUpdatePkgDiff(job.diff || null)
        const jarCount = results.reduce((sum, r) => sum + (r.jars || []).length, 0)
        const firstOutput = results[0]?.outputDir || ''
        setUpdatePkgResult(results.map(r => `${r.project} → ${r.outputDir}`).join('\n'))
        if (firstOutput) setPkgLastOutput(firstOutput)
        showToast({
          type: 'ok',
          title: '更新打包完成',
          message: `已输出 ${jarCount} 个模块 jar 到 ${firstOutput}（模块打包日志见对应工程「运行日志」）`,
        })
        triggerRefresh()
      }

      // 轮询后台任务直到结束；面板被卸载时轮询停止，但服务端任务继续，回到弹窗会按文件夹恢复
      async function pollPackageJob(jobId) {
        if (!jobId) return
        pkgJobIdRef.current = jobId
        stopPkgPolling()
        setPkgPollError('')
        let failures = 0
        const tick = async () => {
          if (pkgJobIdRef.current !== jobId) return
          try {
            const res = await json('/action', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
              body: JSON.stringify({ action: 'package-status', session: sessionId, workspace, jobId }),
            })
            const job = res?.job
            failures = 0
            setPkgPollError('')
            if (!job) {
              setPkgRunning(false)
              setModalBusy(false)
              return
            }
            applyPackageJob(job)
            if (job.status === 'running') {
              pkgPollRef.current = setTimeout(() => { void tick() }, 1000)
            } else {
              pkgJobIdRef.current = ''
            }
          } catch (error) {
            // 瞬时失败不终止任务，但指数退避并显示提示：无限 1.5 秒重试会让用户分不清
            // 「打包卡住」和「进度查不到」，也会在服务不可用时持续压满请求
            failures += 1
            if (failures >= 8) {
              setPkgPollError(`进度刷新连续失败 ${failures} 次（${error?.message || '网络异常'}）。后台打包仍在继续，可稍后点「更新打包」重新打开进度`)
              return
            }
            const delayMs = Math.min(1500 * 2 ** (failures - 1), 15000)
            setPkgPollError(`进度刷新失败（${error?.message || '网络异常'}），${Math.round(delayMs / 1000)} 秒后重试；后台打包不受影响`)
            pkgPollRef.current = setTimeout(() => { void tick() }, delayMs)
          }
        }
        await tick()
      }

      useEffect(() => () => stopPkgPolling(), [])

      async function submitUpdatePackage() {
        const items = updatePkgItems()
          .map(item => ({
            directory: item.app.directory,
            name: item.app.name,
            modules: item.modules.filter(entry => entry.checked)
              .map(entry => ({ directory: entry.mod.directory, name: entry.mod.name || entry.mod.artifactId, packaging: entry.mod.packaging })),
            configs: item.configs,
          }))
          .filter(item => item.modules.length || item.configs.length)
        if (!items.length) {
          setModalError('请至少勾选一个模块工程')
          return
        }
        setModalBusy(true)
        setPkgRunning(true)
        setModalError('')
        setUpdatePkgResult('')
        setUpdatePkgLog(null)
        setUpdatePkgDiff(null)
        try {
          const res = await json('/action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
            body: JSON.stringify({
              action: 'update-package',
              session: sessionId,
              workspace,
              folderPath: updatePkgFolder?.path || '',
              items,
            }),
          })
          if (!res?.jobId) throw new Error('打包任务启动失败（未返回任务号）')
          await pollPackageJob(res.jobId)
        } catch (error) {
          setModalBusy(false)
          setPkgRunning(false)
          setModalError(error.message)
          // 弹窗可能已被用户关闭：错误同时用 toast 提醒
          showToast({ type: 'error', title: '更新打包失败', message: error.message })
        }
      }

      async function stopMainRun(mainClassArg = '', targetProject = null) {
        const dir = targetProject?.directory || project?.directory
        if (!dir) return
        const busyKey = busyKeyOf(dir, 'main')
        if (isKeyBusy(busyKey)) return
        setBusyKey(busyKey, true)
        setActionError('')
        try {
          await json('/action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
            body: JSON.stringify({
              action: 'stop-main',
              session: sessionId,
              workspace,
              project: dir,
              mainClass: mainClassArg || '',
            }),
          })
          showToast({
            type: 'ok',
            title: 'main 调试进程已停止',
            message: (mainClassArg
              ? `已停止 ${(mainClassArg || '').split('.').pop() || mainClassArg}`
              : '已停止全部 main 调试进程') + '；war 工程不受影响。',
          })
        } catch (error) {
          setActionError(error.message)
        } finally {
          setBusyKey(busyKey, false)
          setMainDdOpen(false)
          triggerRefresh()
        }
      }

      // —— Java 预编译检查：javac 语法/符号校验（输出到临时目录，不影响 target/classes） ——
      const javaCheckKeyOf = source => `${source?.moduleName || ''}::${source?.relativePath || ''}`

      async function runJavaCheck(target) {
        if (!project || !target?.relativePath) return
        const key = javaCheckKeyOf(target)
        try {
          const res = await json('/debug/action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
            body: JSON.stringify({
              action: 'check-java',
              session: sessionId,
              workspace,
              project: project.directory,
              moduleName: target.moduleName || '',
              relativePath: target.relativePath,
            }),
          })
          const check = res?.check || {}
          setJavaCheck({
            key,
            loading: false,
            ok: check.ok !== false,
            diagnostics: Array.isArray(check.diagnostics) ? check.diagnostics : [],
            partial: check.partial === true,
            cached: check.cached === true,
            lines: Array.isArray(check.lines) ? check.lines.slice(-20) : [],
            encoding: check.encoding || '',
            error: '',
            ts: Date.now(),
          })
        } catch (error) {
          setJavaCheck({ key, loading: false, ok: true, diagnostics: [], lines: [], error: error.message, ts: Date.now() })
        }
      }

      /**
       * 切换「自动预编译检查」：关闭后打开/保存 .java 不再起 javac（首次还会起 Maven 解析依赖），
       * 需要时再点一次按钮手动检查。设置按工程持久化。
       */
      function toggleAutoJavaCheck() {
        const next = !autoJavaCheck
        setAutoJavaCheck(next)
        if (project) {
          const savedUi = readPrefs().projectPrefs?.[project.directory]?.ui || {}
          saveProjectPref(project.directory, { ui: { ...savedUi, autoJavaCheck: next } })
        }
        if (!next) {
          setJavaCheck(null)
          showToast({ type: 'ok', title: '已关闭自动预编译检查', message: '打开/保存 Java 文件不再调用 javac，可随时点「预编译 关」重新开启' })
          return
        }
        if (openSource && !openSource.notFound && !openSource.textOnly && openSource.relativePath) {
          void runJavaCheck({ moduleName: openSource.moduleName || '', relativePath: openSource.relativePath })
        }
      }

      // 打开 .java（或切换文件）后延迟预编译检查；打开期间不阻塞编辑
      useEffect(() => {
        if (effectiveViewMode !== 'app' || activeTab !== 'debug' || !project || project.framework === 'frontend') return
        if (!openSource || openSource.notFound || openSource.textOnly || !openSource.relativePath) {
          setJavaCheck(null)
          return
        }
        if (!autoJavaCheck) {
          // 关闭自动检查：清掉上一次结果，避免显示过期诊断
          setJavaCheck(current => (current ? null : current))
          return
        }
        const target = { moduleName: openSource.moduleName || '', relativePath: openSource.relativePath }
        const key = javaCheckKeyOf(target)
        // 切 Tab、切窗口回来不重复跑 javac：同一文件 2 分钟内的结果直接复用，
        // 手动保存/「预编译」按钮仍会强制刷新
        const prev = javaCheckRef.current
        if (prev && prev.key === key && !prev.loading && Date.now() - (prev.ts || 0) < 120000) return
        setJavaCheck({ key, loading: true, ok: true, diagnostics: [], lines: [], error: '', ts: Date.now() })
        const timer = setTimeout(() => { void runJavaCheck(target) }, 450)
        return () => clearTimeout(timer)
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [effectiveViewMode, activeTab, project?.directory, openSource?.relativePath, openSource?.moduleName, openSource?.notFound, openSource?.textOnly, autoJavaCheck])

      useEffect(() => { javaCheckRef.current = javaCheck }, [javaCheck])

      // 当前文件的编译错误行集合（编辑器行号与行背景标红用）
      function javaErrorLineMap() {
        if (!openSource || openSource.textOnly || openSource.notFound) return null
        if (!javaCheck || javaCheck.key !== javaCheckKeyOf(openSource)) return null
        const errors = (javaCheck.diagnostics || []).filter(item => item.level === 'error')
        if (!errors.length) return null
        const map = new Map()
        for (const item of errors) {
          if (!map.has(item.line)) map.set(item.line, [])
          map.get(item.line).push(item.message)
        }
        return map
      }

      // 编辑器上方的编译诊断条：行号可点击跳转，错误多时只列前 6 条
      function renderJavaDiag() {
        if (!openSource || openSource.textOnly || openSource.notFound) return null
        if (!javaCheck || javaCheck.key !== javaCheckKeyOf(openSource)) return null
        if (javaCheck.loading) {
          return h('div', { className: 'f10-javadiag f10-javadiag--checking' }, '预编译检查中…')
        }
        if (javaCheck.error) {
          return h('div', { className: 'f10-javadiag f10-javadiag--warn' }, `预编译检查不可用：${javaCheck.error}`)
        }
        const errors = (javaCheck.diagnostics || []).filter(item => item.level === 'error')
        if (!errors.length) return null
        return h('div', { className: 'f10-javadiag f10-javadiag--error' },
          h('div', { className: 'f10-javadiag-head' },
            h('span', null, `预编译发现 ${errors.length} 个错误${javaCheck.cached ? '（缓存结果）' : ''}`),
            h('span', { className: 'f10-javadiag-hint' }, '点击行号跳转到对应代码位置')),
          h('div', { className: 'f10-javadiag-list' },
            errors.map((item, index) => h('button', {
              type: 'button',
              key: `${item.line}:${index}`,
              className: 'f10-javadiag-item',
              title: `${item.file}:${item.line}`,
              onClick: () => jumpToLine(item.line),
            },
            h('span', { className: 'f10-javadiag-line' }, `第 ${item.line} 行`),
            h('span', { className: 'f10-javadiag-msg' }, item.message)))),
          javaCheck.partial
            ? h('div', { className: 'f10-javadiag-note' }, '存在语法错误时 javac 会跳过符号检查，其余位置的错误修好这条后会自动复查')
            : null)
      }

      function toggleLineBreakpoint(lineNumber) {
        if (!openSource || openSource.notFound || !openSource.fqcn) return
        const existing = (debugState?.breakpoints || []).find(
          bp => bp.className === openSource.fqcn && bp.line === lineNumber,
        )
        if (existing) {
          void debugAct('remove-breakpoint', { id: existing.id, className: existing.className, line: existing.line })
        } else {
          void debugAct('set-breakpoint', {
            className: openSource.fqcn,
            line: lineNumber,
            moduleName: openSource.moduleName || '',
            relativePath: openSource.relativePath || '',
          })
        }
      }

      async function saveEditedSource() {
        if (!project || !openSource || openSource.notFound || srcSaving) return
        if (srcDraft === srcOriginal) return
        setSrcSaving(true)
        try {
          if (openSource.textOnly) {
            // 非 java 文件（webapp/配置/pom 等）：save-file 写回；resources 下自动热部署到 target/classes
            const res = await json('/debug/action', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
              body: JSON.stringify({
                action: 'save-file',
                session: sessionId,
                workspace,
                project: project.directory,
                path: openSource.fsPath || '',
                content: srcDraft,
              }),
            })
            const saved = res?.savedFile || {}
            setSrcOriginal(srcDraft)
            const label = openSource.fileName || openSource.relativePath
            if (saved.syncedTo?.length) {
              showToast({
                type: 'ok',
                title: '配置文件已保存并热部署',
                message: `已写回 ${label}，并同步到 ${saved.syncedTo.length} 个 target/classes 输出目录，等待 JRebel 重载资源。`,
              })
            } else if (saved.warning) {
              showToast({ type: 'warn', title: '文件已保存（编码告警）', message: `${label}：${saved.warning}` })
            } else {
              const inWebapp = String(openSource.fsPath || '').replace(/\\/g, '/').toLowerCase().includes('/src/main/webapp/')
              showToast({
                type: 'ok',
                title: '文件已保存',
                message: `已写回 ${label}${inWebapp ? '（内嵌运行时 webapp 资源直接生效）' : ''}。`,
              })
            }
            return
          }
          await json('/debug/action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
            body: JSON.stringify({
              action: 'save-source',
              session: sessionId,
              workspace,
              project: project.directory,
              moduleName: openSource.moduleName || '',
              relativePath: openSource.relativePath,
              content: srcDraft,
            }),
          })
          showToast({ type: 'ok', title: '源码已保存', message: `已写回 ${openSource.relativePath}，正在自动编译当前文件…` })
          setSrcOriginal(srcDraft)
          // 保存后自动单文件热编译：javac 只编译当前 .java 到所属模块 target/classes，
          // 挂载 JRebel 时由 JRebel 检测目录变化即时热更新，无需整模块打包
          void debugAct('compile-file', {
            moduleName: openSource.moduleName || '',
            relativePath: openSource.relativePath,
          }).then(res => {
            const info = res?.compiled
            if (info?.skipped) {
              showToast({ type: 'ok', title: '上一次编译仍在进行', message: '已跳过本次自动编译，稍后可手动点「热编译」。' })
              return
            }
            showToast({
              type: 'ok',
              title: '当前文件已编译',
              message: `${info?.className || openSource.relativePath}（${info?.encoding || 'UTF-8'}，${info?.ms ?? '?'}ms）已输出到所属模块 target/classes${debugState?.connected ? '，JRebel 将自动热更新' : ''}。`,
            })
            triggerRefresh()
          }).catch(error => {
            showToast({ type: 'error', title: '单文件编译失败', message: error.message + '；可点「热编译」做整模块编译。' })
          })
          // 保存后重新拉取会卸载重挂编辑器（scrollTop 归零），先记住位置，拉取完成后还原
          const keepScroll = editAreaRef.current
            ? { top: editAreaRef.current.scrollTop, left: editAreaRef.current.scrollLeft }
            : null
          await openSourceFile(project, openSource.moduleName, openSource.relativePath, 0)
          // 保存后重新做一次预编译检查：改动引入的语法/符号错误立即显示在编辑器顶部
          void runJavaCheck({ moduleName: openSource.moduleName || '', relativePath: openSource.relativePath })
          if (keepScroll) {
            setTimeout(() => {
              const el = editAreaRef.current
              if (!el) return
              el.scrollTop = keepScroll.top
              el.scrollLeft = keepScroll.left
              setSrcScroll({ top: keepScroll.top, left: keepScroll.left })
            }, 50)
          }
        } catch (error) {
          showToast({ type: 'error', title: '源码保存失败', message: error.message })
        } finally {
          setSrcSaving(false)
        }
      }

      // 启动耗时瀑布：环境校验 → 前置构建/依赖同步 → 拉起进程 → 应用就绪，并与上次对比
      function renderStartPhases() {
        const phases = Array.isArray(runtime?.phases) ? runtime.phases : []
        const last = Array.isArray(runtime?.lastPhases) ? runtime.lastPhases : []
        const list = phases.length ? phases : last
        if (!list.length) return null
        const total = list[list.length - 1]?.ms || 0
        const previousTotal = phases.length && last.length ? (last[last.length - 1]?.ms || 0) : 0
        const delta = previousTotal ? total - previousTotal : 0
        return h('div', { className: 'f10-phases' },
          h('div', { className: 'f10-phases-head' },
            h('span', null, `启动耗时 ${(total / 1000).toFixed(1)}s${phases.length ? '' : '（上次）'}`),
            previousTotal
              ? h('span', { className: 'f10-phases-diff ' + (delta > 0 ? 'is-slow' : 'is-fast') },
                `上次 ${(previousTotal / 1000).toFixed(1)}s（${delta > 0 ? '+' : ''}${(delta / 1000).toFixed(1)}s）`)
              : null),
          h('div', { className: 'f10-phases-bars' },
            list.map((item, index) => {
              const from = index === 0 ? 0 : (list[index - 1].ms || 0)
              const width = total ? Math.max(2, Math.round(((item.ms - from) / total) * 100)) : 0
              return h('span', {
                key: `${item.name}:${index}`,
                className: 'f10-phase',
                title: `${item.name}：${((item.ms - from) / 1000).toFixed(2)}s（累计 ${(item.ms / 1000).toFixed(2)}s）`,
                style: { width: width + '%' },
              }, item.name)
            })))
      }

      async function copyDebugForAi() {
        if (!project) return
        const st = debugState || {}
        const loc = st.location
        const locFile = loc?.sourceFile?.relativePath || ''
        // 当前暂停点附近的源码片段：优先用编辑器里已打开的内容（未保存的改动也带上）
        const snippetSource = openSource && !openSource.notFound && !openSource.textOnly
          ? String(srcDraft || '')
          : ''
        const snippetLines = snippetSource ? snippetSource.split('\n') : []
        const centerLine = Number(loc?.line || 0)
        let snippet = ''
        if (snippetLines.length && centerLine > 0) {
          const from = Math.max(1, centerLine - 12)
          const to = Math.min(snippetLines.length, centerLine + 12)
          const width = String(to).length + 1
          const body = []
          for (let line = from; line <= to; line++) {
            const mark = line === centerLine ? '>' : ' '
            body.push(`${mark} ${String(line).padStart(width, ' ')}| ${snippetLines[line - 1] ?? ''}`)
          }
          snippet = body.join('\n')
        }
        const logTail = (runtimeLogLines || []).slice(-40).map(line => String(line).slice(0, 300))
        const lines = [
          '# DSH 调试现场（可直接贴给 AI）',
          '',
          '## 运行环境',
          `- 应用: ${project.name} (${frameworkLabels[project.framework] || project.framework})`,
          `- 目录: ${project.directory}`,
          `- 状态: ${runtime?.status || 'idle'}${runtime?.active ? `，端口 :${runtime.port || project.port}` : ''}`,
          runtime?.debug ? `- 调试端口: :${runtime.debugPort || '-'}（${runtime.debugSuspend === false ? '不阻塞启动' : '启动即暂停'}）` : '- 调试端口: 未开启',
          `- 调试器: ${st.connected ? (st.paused ? '已在断点暂停' : '已挂载运行中') : '未挂载'}`,
          st.thread ? `- 当前线程: ${st.thread}` : '',
          loc ? `- 暂停位置: ${loc.className}.${loc.method || ''}${locFile ? ` (${locFile}:${loc.line})` : ` (line ${loc.line})`}` : '',
          project.maven?.toolchain?.javaHome ? `- JDK: ${project.maven.toolchain.javaHome}` : '',
          '',
          `## 断点列表 (${(st.breakpoints || []).length})`,
          ...(st.breakpoints || []).map(bp => `- ${bp.className}:${bp.line} (${bp.error || (bp.verified ? 'verified' : bp.deferred ? 'deferred' : 'pending')})`),
          '',
          `## 调用栈 (where)`,
          ...(st.frames || []).map(f => `- [${f.index}] ${f.raw || `${f.className}.${f.method} (${f.file}:${f.line})`}`),
          '',
          `## 局部变量 (locals)`,
          ...(st.locals || []).map(v => `- (${v.group}) ${v.name} = ${v.value}`),
          st.localsWarning ? `- 提示: ${st.localsWarning}` : '',
          snippet ? `\n## 当前方法源码（第 ${centerLine} 行附近）\n\`\`\`java\n${snippet}\n\`\`\`` : '',
          evalResult ? `\n## 最近求值\n- ${evalResult.expr} => ${evalResult.result}` : '',
          logTail.length ? `\n## 最近运行日志（${logTail.length} 行）\n\`\`\`\n${logTail.join('\n')}\n\`\`\`` : '',
          st.lastThreadDump ? `\n## 最近线程快照 (${st.lastThreadDump.capturedAt || ''})\n\`\`\`\n${String(st.lastThreadDump.output || '').slice(0, 2000)}\n\`\`\`` : '',
        ].filter(x => x !== null && x !== undefined)
        const text = lines.join('\n')
        try {
          await navigator.clipboard.writeText(text)
          showToast({ type: 'ok', title: 'AI 上下文已复制', message: '包含调用栈、变量、源码片段与最近日志，可直接粘贴给 AI。' })
        } catch {
          setDebugError('剪贴板写入失败，请手动复制控制台内容')
        }
      }

      useEffect(() => {
        if (effectiveViewMode !== 'app' || !project) return
        if (activeTab === 'config' && configProject !== project.directory) {
          void loadStructuredConfig(project)
        } else if (activeTab === 'raw' && (rawProject !== project.directory || rawLoadedFile !== rawFileId)) {
          void loadRawFile(project, rawFileId)
        } else if (activeTab === 'debug' && project.framework !== 'frontend') {
          // 类树按自身加载标记判断，不能复用搜索列表的 sourceFilesProject（否则切到「类」会空白）
          if (sourceTreeProject !== project.directory) {
            void loadSourceTree(project)
          }
        }
      }, [effectiveViewMode, activeTab, project?.directory, rawFileId, sourceTreeProject])

      useEffect(() => {
        if (effectiveViewMode !== 'app' || !project || project.framework === 'frontend' || activeTab !== 'debug') return
        let timer
        let failures = 0
        const controller = new AbortController()
        const POLL_BASE_MS = 750
        const POLL_MAX_MS = 8000
        async function pollDebug() {
          let nextDelay = POLL_BASE_MS
          try {
            // 页面不可见时跳过这次轮询，后台不白白请求
            if (!(typeof document !== 'undefined' && document.hidden)) {
              await loadDebugState(project, controller.signal)
              if (failures > 0) {
                failures = 0
                // 只清掉自己写进去的轮询提示，别覆盖用户操作产生的真实错误
                setDebugError(prev => (prev.startsWith('调试状态刷新失败') ? '' : prev))
              }
            }
          } catch (error) {
            // 失败退避：固定 750ms 无限重试会在服务重启/端口不通时一直空转，且界面毫无反馈
            failures += 1
            nextDelay = Math.min(POLL_BASE_MS * 2 ** Math.min(failures, 4), POLL_MAX_MS)
            if (failures >= 3) {
              setDebugError(`调试状态刷新失败（${error?.message || '网络异常'}），${Math.round(nextDelay / 1000)} 秒后重试`)
            }
          } finally {
            if (!controller.signal.aborted) timer = setTimeout(pollDebug, nextDelay)
          }
        }
        void pollDebug()
        return () => {
          controller.abort()
          clearTimeout(timer)
        }
      }, [effectiveViewMode, activeTab, project?.directory, project?.framework, sessionId, workspace])

      useEffect(() => {
        if (effectiveViewMode !== 'app' || !project || project.framework === 'frontend' || activeTab !== 'debug') return
        const q = sourceQuery.trim()
        const timer = setTimeout(() => {
          if (q) {
            // 目录形态走文件系统搜索（可命中未展开的目录），类形态走按类名/包名检索
            if (dbgTreeKind === 'dir') void searchFsFiles(project, q)
            else void loadSourceList(project, q)
          } else {
            setFsSearch({ query: '', loading: false, entries: [], truncated: false })
            if (dbgTreeKind !== 'dir' && sourceTreeProject !== project.directory) void loadSourceTree(project)
          }
        }, 180)
        return () => clearTimeout(timer)
      }, [sourceQuery, dbgTreeKind, project?.directory])

      // 「类」视图首次进入（或切换工程后）必须主动加载类树，否则面板空白
      useEffect(() => {
        if (effectiveViewMode !== 'app' || !project || project.framework === 'frontend') return
        if (activeTab !== 'debug' || dbgTreeKind !== 'class') return
        if (sourceTreeProject === project.directory || sourceListLoading) return
        void loadSourceTree(project)
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [effectiveViewMode, activeTab, dbgTreeKind, project?.directory, sourceTreeProject, sourceListLoading])

      useEffect(() => {
        if (!project || project.framework === 'frontend' || !debugState?.paused || !debugState?.location?.className) {
          if (!debugState?.paused) lastPausedKeyRef.current = ''
          return
        }
        const loc = debugState.location
        const key = `${loc.className}:${loc.line}:${debugState.thread}`
        if (key === lastPausedKeyRef.current) return
        lastPausedKeyRef.current = key
        setDbgBottomOpen(true)
        setDbgBottomTab('debug')
        if (loc.sourceFile?.relativePath) {
          void openSourceFile(project, loc.sourceFile.moduleName || '', loc.sourceFile.relativePath, loc.line || 0)
        } else {
          void openSourceLocation(project, loc.className, debugState.frames?.[0]?.file || '', loc.line || 0)
        }
      }, [debugState?.paused, debugState?.location?.className, debugState?.location?.line, debugState?.location?.sourceFile?.relativePath, debugState?.thread, project?.directory])

      useEffect(() => {
        if (effectiveViewMode !== 'app' || !project || project.framework === 'frontend' || activeTab !== 'debug' || modalMode) return
        function onKeyDown(event) {
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
            if (openSource && !openSource.notFound) {
              event.preventDefault()
              setCodeSearchOpen(true)
              setTimeout(() => {
                codeFindInputRef.current?.focus()
                codeFindInputRef.current?.select()
              }, 20)
            }
            return
          }
          const tag = event.target?.tagName
          if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
          if (!debugState?.paused || debugBusy) return
          if (event.key === 'F8' && !event.shiftKey) { event.preventDefault(); void debugAct('next') }
          else if (event.key === 'F8' && event.shiftKey) { event.preventDefault(); void debugAct('step-up') }
          else if (event.key === 'F7') { event.preventDefault(); void debugAct('step') }
          else if (event.key === 'F9') { event.preventDefault(); void debugAct('cont') }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
      }, [effectiveViewMode, activeTab, project?.directory, project?.framework, modalMode, openSource, debugState?.paused, debugBusy])

      const activeAppCount = projects.filter(item => appHasActiveRun(item)).length
      const effectiveListFilter = listFilter ?? (activeAppCount > 0 ? 'active' : 'all')

      const visibleFolderEntries = useMemo(() => {
        const needle = listSearch.trim().toLowerCase()
        return assembledFolders
          .map(folder => {
            const apps = folder.apps.filter(item => {
              const isAct = appHasActiveRun(item)
              if (effectiveListFilter === 'active' && !isAct) return false
              if (!needle) return true
              const hay = [
                folder.name,
                item.subPath || '',
                frameworkLabels[item.framework] || item.framework,
                item.displayName || '',
                item.name,
                item.directory,
                item.port ? String(item.port) : '',
                item.dbSummary?.label || '',
                item.web?.packageManager || '',
              ].join(' ').toLowerCase()
              return hay.includes(needle)
            }).slice().sort((a, b) => {
              const aOrder = a.framework === 'frontend' ? 1 : 0
              const bOrder = b.framework === 'frontend' ? 1 : 0
              if (aOrder !== bOrder) return aOrder - bOrder
              const aAct = a.runtime?.active ? 0 : 1
              const bAct = b.runtime?.active ? 0 : 1
              if (aAct !== bAct) return aAct - bAct
              return `${a.subPath || ''} ${a.name}`.localeCompare(`${b.subPath || ''} ${b.name}`)
            })
            const totalActive = folder.apps.filter(a => appHasActiveRun(a)).length
            return { folder, apps, totalActive }
          })
          .filter(entry => entry.apps.length > 0)
          .sort((a, b) => {
            const aAct = a.totalActive > 0 ? 0 : 1
            const bAct = b.totalActive > 0 ? 0 : 1
            if (aAct !== bAct) return aAct - bAct
            if (a.folder.source !== b.folder.source) return a.folder.source === 'custom' ? -1 : 1
            const aWeight = Math.min(...a.apps.map(x => stateWeight(x.runtime?.status)))
            const bWeight = Math.min(...b.apps.map(x => stateWeight(x.runtime?.status)))
            if (aWeight !== bWeight) return aWeight - bWeight
            return a.folder.name.localeCompare(b.folder.name)
          })
      }, [assembledFolders, effectiveListFilter, listSearch])

      function selectFolderView(folderObj) {
        if (!folderObj) return
        setSelectedFolder(folderObj.path)
        setViewMode('folder')
        if (!folderObj.apps.some(a => a.directory === selected)) {
          setSelected(folderObj.apps[0]?.directory || '')
        }
        setActionError('')
        setMobileListOpen(false)
      }

      function selectApp(appObj, targetTab = null) {
        if (!appObj) return
        setSelected(appObj.directory)
        setSelectedFolder(appObj.groupPath || activeFolderObj?.path || '')
        setViewMode('app')
        if (targetTab) setActiveTab(targetTab)
        setProfile('')
        setActionError('')
        setConfigNotice(null)
        setRawNotice(null)
        setMobileListOpen(false)
      }

      function triggerRefresh() {
        forceRefreshRef.current = true
        setRefreshNonce(n => n + 1)
      }

      async function act(action, opts = {}) {
        const targetProject = opts.project || project
        const isFeApp = targetProject?.framework === 'frontend'
        const target = isFeApp ? 'frontend' : (opts.target || 'backend')
        const isBackgroundAction = action === 'hot-compile'
          || action === 'hot-deploy-jar'
          || action === 'sync-modules'
          || (target === 'frontend' && action === 'install')
        // 并发按工程隔离：A 工程正在启动/停止时，B 工程的按钮仍然可用
        const actBusyKey = busyKeyOf(targetProject?.directory, 'op')
        if (!targetProject || (!isBackgroundAction && isKeyBusy(actBusyKey)) || (!opts.project && pendingSelection)) return
        if (opts.openLogs) {
          if (targetProject.directory !== selected) {
            selectApp(targetProject, 'logs')
          } else {
            setViewMode('app')
            setActiveTab('logs')
            setMobileListOpen(false)
          }
        }
        if (!isBackgroundAction) setBusyKey(actBusyKey, true)
        setActionError('')
        try {
          const payload = {
            action,
            target,
            session: sessionId,
            workspace,
            project: targetProject.directory,
          }
          if (target === 'backend' && (action === 'start' || action === 'debug')) {
            payload.profile = opts.profile ?? (opts.project ? '' : profile)
            const projPref = readPrefs().projectPrefs?.[targetProject.directory] || {}
            const wantDebug = action === 'debug'
              || (typeof opts.debug === 'boolean' ? opts.debug : (opts.project ? projPref.debugEnabled !== false : debugEnabledInput))
            payload.debug = Boolean(wantDebug)
            payload.debugSuspend = typeof opts.debugSuspend === 'boolean' ? opts.debugSuspend : (action === 'debug')
            const dbgPortVal = opts.debugPort ?? (opts.project ? projPref.debugPort : Number(debugPortInput))
            if (payload.debug && Number.isInteger(Number(dbgPortVal)) && Number(dbgPortVal) >= 1 && Number(dbgPortVal) <= 65535) {
              payload.debugPort = Number(dbgPortVal)
              saveProjectPref(targetProject.directory, { debugPort: Number(dbgPortVal), debugEnabled: payload.debug })
            }
          }
          if (target === 'backend' && action === 'restart') {
            if (typeof opts.debug === 'boolean') payload.debug = opts.debug
            if (typeof opts.debugSuspend === 'boolean') payload.debugSuspend = opts.debugSuspend
            if (typeof opts.debugPort === 'number' && Number.isInteger(opts.debugPort)) payload.debugPort = opts.debugPort
          }
          if (target === 'backend' && targetProject.framework === 'f9'
            && (action === 'start' || action === 'debug' || action === 'restart' || action === 'hot-compile' || action === 'sync-modules')) {
            const f9Opts = opts.project
              ? readF9Prefs(targetProject.directory, targetProject)
              : {
                  syncModules: syncModulesInput,
                  jrebel: jrebelInput,
                  javaHome: javaHomeInput.trim(),
                  mavenBin: mavenBinInput.trim(),
                  mavenSettings: mavenSettingsInput.trim(),
                  jrebelJar: jrebelJarInput.trim(),
                }
            payload.syncModules = f9Opts.syncModules
            payload.jrebel = f9Opts.jrebel
            if (f9Opts.javaHome) payload.javaHome = f9Opts.javaHome
            if (f9Opts.mavenBin) payload.mavenBin = f9Opts.mavenBin
            if (f9Opts.mavenSettings) payload.mavenSettings = f9Opts.mavenSettings
            if (f9Opts.jrebelJar) payload.jrebelJar = f9Opts.jrebelJar
          }
          if (target === 'frontend' && (action === 'start' || action === 'restart')) {
            const fePortVal = opts.project
              ? (readPrefs().projectPrefs?.[targetProject.directory]?.frontendPort || targetProject.port)
              : Number(frontendPortInput)
            if (Number.isInteger(Number(fePortVal)) && Number(fePortVal) >= 1 && Number(fePortVal) <= 65535) {
              payload.port = Number(fePortVal)
              if (!opts.project) saveProjectPref(targetProject.directory, { frontendPort: Number(fePortVal) })
            }
          }
          const result = await json('/action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
            body: JSON.stringify(payload),
          })
          setData(previous => {
            if (!previous) return previous
            const updatedProjects = previous.projects.map(item => {
              if (item.directory !== targetProject.directory) return item
              const merged = result.project
                ? { ...result.project, workspaceId: item.workspaceId, workspaceTitle: item.workspaceTitle, groupName: item.groupName, groupPath: item.groupPath, subPath: item.subPath, folderSource: item.folderSource }
                : item
              return { ...merged, runtime: result.runtime }
            })
            return previous.selected === targetProject.directory
              ? { ...previous, projects: updatedProjects, runtime: result.runtime }
              : { ...previous, projects: updatedProjects }
          })
          if (target === 'frontend' && action === 'install') triggerRefresh()
        } catch (error) {
          setActionError(error.message)
        } finally {
          if (!isBackgroundAction) setBusyKey(actBusyKey, false)
        }
      }

      async function stopFolderApps(folderObj) {
        const folderBusyKey = busyKeyOf(`folder:${folderObj?.path || ''}`, 'stop')
        if (!folderObj || isKeyBusy(folderBusyKey)) return
        setBusyKey(folderBusyKey, true)
        setActionError('')
        try {
          await json('/action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
            body: JSON.stringify({
              action: 'stop-folder',
              session: sessionId,
              workspace,
              folderPath: folderObj.path,
            }),
          })
          triggerRefresh()
        } catch (error) {
          setActionError(error.message)
        } finally {
          setBusyKey(folderBusyKey, false)
        }
      }

      async function addFolder() {
        const pathVal = addPathInput.trim()
        if (!pathVal || modalBusy) return
        setModalBusy(true)
        setModalError('')
        try {
          const res = await json('/folders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
            body: JSON.stringify({ action: 'add', path: pathVal }),
          })
          setModalMode('')
          setAddPathInput('')
          if (workspace) setWorkspace('')
          setSelectedFolder(res.folderPath)
          setViewMode(res.appCount > 1 ? 'folder' : 'app')
          triggerRefresh()
          showToast({
            type: 'ok',
            title: res.restored ? `已恢复文件夹「${res.name}」` : `已添加文件夹「${res.name}」`,
            message: `扫描到 ${res.appCount} 个应用`,
          })
        } catch (error) {
          setModalError(error.message)
        } finally {
          setModalBusy(false)
        }
      }

      async function removeFolders(paths, folderLabel = '') {
        const list = Array.isArray(paths) ? paths : [paths]
        if (!list.length) return
        setModalBusy(true)
        setModalError('')
        try {
          const res = await json('/folders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
            body: JSON.stringify({ action: 'remove', session: sessionId, workspace, paths: list }),
          })
          setCleanChecked({})
          triggerRefresh()
          if (res.removed?.length === 1) {
            const item = res.removed[0]
            showToast({
              type: 'info',
              placement: 'sidebar',
              title: `已从列表移出文件夹「${folderLabel || item.path}」`,
              message: '未删除本地文件，可随时恢复。',
              undo: async () => {
                await json('/folders', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
                  body: JSON.stringify(
                    item.source === 'custom'
                      ? { action: 'add', path: item.path }
                      : { action: 'restore', path: item.path },
                  ),
                })
                setToast(null)
                triggerRefresh()
              },
            })
          }
        } catch (error) {
          if (modalMode) setModalError(error.message)
          else showToast({ type: 'error', title: '无法移出文件夹', message: error.message })
        } finally {
          setModalBusy(false)
        }
      }

      async function restoreFolders(target) {
        setModalBusy(true)
        setModalError('')
        try {
          await json('/folders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
            body: JSON.stringify(target === 'all' ? { action: 'restore', all: true } : { action: 'restore', path: target }),
          })
          triggerRefresh()
        } catch (error) {
          setModalError(error.message)
        } finally {
          setModalBusy(false)
        }
      }

      async function removeApps(paths, appLabel = '') {
        const list = Array.isArray(paths) ? paths : [paths]
        if (!list.length) return
        setModalBusy(true)
        setModalError('')
        try {
          const res = await json('/folders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
            body: JSON.stringify({ action: 'remove-app', session: sessionId, workspace, paths: list }),
          })
          triggerRefresh()
          if (res.removed?.length === 1) {
            const item = res.removed[0]
            showToast({
              type: 'info',
              placement: 'sidebar',
              title: `已从列表移出应用「${appLabel || item.name || item.path}」`,
              message: '未删除本地文件，可随时恢复。',
              undo: async () => {
                await json('/folders', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
                  body: JSON.stringify({ action: 'restore-app', path: item.path }),
                })
                setToast(null)
                triggerRefresh()
              },
            })
          }
        } catch (error) {
          if (modalMode) setModalError(error.message)
          else showToast({ type: 'error', title: '无法移出应用', message: error.message })
        } finally {
          setModalBusy(false)
        }
      }

      async function restoreApps(target) {
        setModalBusy(true)
        setModalError('')
        try {
          await json('/folders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
            body: JSON.stringify({ action: 'restore-app', path: target }),
          })
          triggerRefresh()
        } catch (error) {
          setModalError(error.message)
        } finally {
          setModalBusy(false)
        }
      }

      async function loadGlobalSettings(forceRefresh = false) {
        setEnvLoading(true)
        setEnvNotice(null)
        try {
          const res = await json('/settings' + (forceRefresh ? '?refresh=1' : ''))
          setEnvData(res)
          const base = JSON.parse(JSON.stringify(res.settings || {}))
          // 若历史曾把 F9 全局默认路径存在浏览器 localStorage 且服务端尚未填，自动带入草稿方便迁移
          const legacyDefaults = readPrefs().f9Defaults || {}
          if (base.f9) {
            for (const k of ['javaHome', 'mavenBin', 'mavenSettings', 'jrebelJar']) {
              if (!base.f9[k] && typeof legacyDefaults[k] === 'string' && legacyDefaults[k].trim()) {
                base.f9[k] = legacyDefaults[k].trim()
              }
            }
          }
          setEnvDraft(base)
        } catch (error) {
          setEnvNotice({ type: 'error', text: error.message })
        } finally {
          setEnvLoading(false)
        }
      }

      function focusEnvField(fullKey) {
        if (!fullKey) return
        setEnvFocusKey(fullKey)
        setTimeout(() => {
          const box = envBodyRef.current?.querySelector(`[data-env-key="${fullKey}"]`)
          if (box) {
            box.scrollIntoView({ block: 'center', behavior: 'smooth' })
            const inp = box.querySelector('input')
            if (inp) inp.focus()
          }
        }, 40)
      }

      function openSettingsModal(focusKey = '') {
        const autoFocusKey = focusKey || envSummary?.missingItems?.[0]?.key || ''
        setEnvFocusKey(autoFocusKey)
        setEnvNotice(null)
        setModalError('')
        setModalMode('settings')
        void loadGlobalSettings(false).then(() => {
          if (autoFocusKey) focusEnvField(autoFocusKey)
        })
      }

      function updateEnvDraft(section, key, value) {
        setEnvDraft(prev => {
          const base = prev || { f10: {}, f9: {}, frontend: {}, defaults: {} }
          if (key.includes('.')) {
            const [outer, inner] = key.split('.')
            return {
              ...base,
              [section]: {
                ...(base[section] || {}),
                [outer]: { ...((base[section] || {})[outer] || {}), [inner]: value },
              },
            }
          }
          return {
            ...base,
            [section]: { ...(base[section] || {}), [key]: value },
          }
        })
        setEnvNotice(null)
      }

      async function saveGlobalSettings() {
        if (!envDraft || envSaving) return
        setEnvSaving(true)
        setEnvNotice(null)
        try {
          const res = await json('/settings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
            body: JSON.stringify(envDraft),
          })
          setEnvData(res)
          setEnvDraft(JSON.parse(JSON.stringify(res.settings || {})))
          setEnvNotice({ type: 'ok', text: '全局环境配置已校验并保存生效。' })
          triggerRefresh()
        } catch (error) {
          setEnvNotice({ type: 'error', text: error.message })
        } finally {
          setEnvSaving(false)
        }
      }

      async function saveConfig() {
        if (!project || !configDraft || configSaving) return
        setConfigSaving(true)
        setConfigNotice(null)
        try {
          const parsedDebug = Number(debugPortInput)
          const parsedFe = Number(frontendPortInput)
          const prefPatch = { customVisitPath: customVisitInput.trim() }
          if (project.framework !== 'frontend') {
            if (Number.isInteger(parsedDebug) && parsedDebug >= 1 && parsedDebug <= 65535) prefPatch.debugPort = parsedDebug
          } else {
            if (Number.isInteger(parsedFe) && parsedFe >= 1 && parsedFe <= 65535) prefPatch.frontendPort = parsedFe
          }
          saveProjectPref(project.directory, prefPatch)

          if (project.framework === 'f9') {
            saveF9Prefs(project.directory, {
              syncModules: syncModulesInput,
              jrebel: jrebelInput,
              javaHome: javaHomeInput.trim(),
              mavenBin: mavenBinInput.trim(),
              mavenSettings: mavenSettingsInput.trim(),
              jrebelJar: jrebelJarInput.trim(),
            }, false)
          }

          const sibFe = project.framework !== 'frontend' ? findSiblingFrontendWithVar(project) : null
          const res = await json('/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
            body: JSON.stringify({
              session: sessionId,
              workspace,
              project: project.directory,
              ...configDraft,
              syncFrontendProxy: project.framework !== 'frontend' ? syncFrontendProxy : false,
              ...(sibFe ? { frontendDirectory: sibFe.directory } : {}),
            }),
          })
          setConfigData(res.config)
          setConfigDraft(JSON.parse(JSON.stringify(res.config)))
          setConfigDirty(false)
          setRawProject('')
          setConfigNotice({
            type: 'ok',
            text: appActive
              ? '配置已保存（端口/路径等工程配置修改需重启服务生效；自定义访问入口已立即生效）。'
              : '配置已保存。',
          })
          triggerRefresh()
        } catch (error) {
          setConfigNotice({ type: 'error', text: error.message })
        } finally {
          setConfigSaving(false)
        }
      }

      async function saveRawConfig() {
        if (!project || rawSaving) return
        setRawSaving(true)
        setRawNotice(null)
        try {
          const res = await json('/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
            body: JSON.stringify({
              mode: 'raw',
              session: sessionId,
              workspace,
              project: project.directory,
              file: rawFileId,
              content: rawContent,
            }),
          })
          setRawContent(res.content)
          setRawSavedContent(res.content)
          setConfigProject('')
          setRawNotice({
            type: 'ok',
            text: appActive ? `${rawFileId} 已保存，重启后生效。` : `${rawFileId} 已保存。`,
          })
          triggerRefresh()
        } catch (error) {
          setRawNotice({ type: 'error', text: error.message })
        } finally {
          setRawSaving(false)
        }
      }

      async function testDb() {
        if (!project || dbCheckState?.checking) return
        setDbCheckState({ checking: true })
        try {
          const res = await json('/check-db', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
            body: JSON.stringify({
              session: sessionId,
              workspace,
              project: project.directory,
              url: configDraft?.jdbc?.url || '',
            }),
          })
          setDbCheckState({ checking: false, ...res })
        } catch (error) {
          setDbCheckState({ checking: false, ok: false, message: error.message })
        }
      }

      function updateDraft(section, key, value) {
        setConfigDraft(prev => {
          if (!prev) return prev
          return { ...prev, [section]: { ...prev[section], [key]: value } }
        })
        setConfigDirty(true)
        setConfigNotice(null)
        if (section === 'application' && key === 'port') {
          setSyncFrontendProxy(Boolean(findSiblingFrontendWithVar(project) || project?.frontend))
        }
      }

      const rawDirty = rawLoadedFile === rawFileId && rawProject === project?.directory && rawContent !== rawSavedContent
      const showSidebar = !sessionId || assembledFolders.length > 1 || projects.length > 1

      const workspaceSelect = sessionId ? null : h('select', {
        'aria-label': '筛选工作区',
        value: workspace,
        onChange: event => {
          setWorkspace(event.target.value)
          setSelectedFolder('')
          setSelected('')
          setProfile('')
          setActionError('')
        },
      },
      h('option', { value: '' }, '全部工作区'),
      (data?.workspaces || []).map(item => h('option', { key: item.id, value: item.id, title: item.path }, item.title)))

      function renderAppRow(item, { folder = null } = {}) {
        const itemRuntime = item.runtime || { status: 'idle', active: false }
        const itemMainRuns = (item.mainRuns || []).filter(runItem => runItem?.active)
        const mainActive = itemMainRuns.length > 0
        const isSelected = effectiveViewMode === 'app' && project?.directory === item.directory
        const itemActive = Boolean(itemRuntime.active)
        const itemRunning = itemRuntime.status === 'running'
        const itemIsFe = item.framework === 'frontend'
        const customPath = prefsSnapshot.projectPrefs?.[item.directory]?.customVisitPath || ''
        const visitUrl = resolveEffectiveUrl(item, itemRuntime, customPath)
        const displayTitle = item.name
        const subHint = (item.subPath && item.subPath !== item.name) ? item.subPath : ''

        let subStateText = ''
        let subStateTone = ''
        if (itemRuntime.installing) {
          subStateText = '安装依赖中…'
          subStateTone = 'accent'
        } else if (itemRuntime.status === 'failed') {
          subStateText = '失败'
          subStateTone = 'bad'
        } else if (itemRuntime.status === 'starting' || itemRuntime.status === 'waiting-debugger' || itemRuntime.status === 'stopping') {
          subStateText = states[itemRuntime.status] || itemRuntime.status
          subStateTone = 'warn'
        } else if (itemRuntime.status === 'stopped') {
          subStateText = '已停止'
        } else if (itemIsFe && !item.web?.depsInstalled && itemRuntime.status === 'idle') {
          subStateText = '未安装依赖'
        }
        // 每个运行中的 main 进程独占一行，行尾跟自己的停止按钮；点击类名跳转调试窗口并打开该文件
        const mainSubNodes = itemMainRuns.map(runItem => h('div', {
          key: runItem.mainClass,
          className: 'f10-main-sub-row',
        },
        h('span', {
          className: 'f10-item-state f10-item-state--accent f10-main-jump',
          title: `${runItem.mainClass || ''} · 调试端口 :${runItem.debugPort || '?'} · 点击打开调试窗口并定位该文件`,
          onClick: event => {
            event.stopPropagation()
            suppressRestoreOpenRef.current = '1'
            selectApp(item, 'debug')
            void openSourceLocation(item, runItem.mainClass || '')
          },
        }, `main 调试中（${(runItem.mainClass || '').split('.').pop() || 'main'}）`),
        h('button', {
          type: 'button',
          className: 'f10-mini-btn f10-mini-btn--stop',
          disabled: isDirBusy(item.directory) || runItem.status === 'stopping',
          title: `停止 ${runItem.mainClass || ''}（war 工程不受影响）`,
          onClick: event => {
            event.stopPropagation()
            void stopMainRun(runItem.mainClass, item)
          },
        }, runItem.status === 'stopping' ? '停止中…' : '停止')))

        return h('div', {
          key: item.directory,
          role: 'button',
          tabIndex: 0,
          className: 'f10-item',
          'data-selected': isSelected ? 'true' : 'false',
          onClick: () => selectApp(item),
          onKeyDown: event => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              selectApp(item)
            }
          },
        },
        h('div', { className: 'f10-item-top' },
          h('div', { className: 'f10-item-title' },
            h('span', { className: 'f10-dot', 'data-state': mainActive && !itemActive ? 'running' : itemRuntime.status }),
            h('span', { className: 'f10-item-name', title: item.directory }, displayTitle),
            h('span', { className: 'f10-badge ' + frameworkBadgeClass(item.framework) }, frameworkLabels[item.framework] || 'F10')),
          h('div', { className: 'f10-item-right' },
            h('span', { className: 'f10-item-port' }, item.port ? `:${item.port}` : ':?'),
            itemRunning && visitUrl ? h('a', {
              className: 'f10-mini-btn f10-mini-btn--visit',
              href: visitUrl,
              target: '_blank',
              rel: 'noopener noreferrer',
              title: '打开访问：' + visitUrl,
              onClick: event => event.stopPropagation(),
            }, '↗') : null,
            h('button', {
              type: 'button',
              className: 'f10-mini-btn ' + (itemActive ? 'f10-mini-btn--stop' : 'f10-mini-btn--start'),
              disabled: isDirBusy(item.directory) || itemRuntime.status === 'stopping' || Boolean(itemRuntime.installing),
              onClick: event => {
                event.stopPropagation()
                void act(itemActive ? 'stop' : 'start', { project: item, profile: '', openLogs: !itemActive })
              },
            }, itemActive ? '停止' : '启动'),
            // 移出应用的入口保留在「清理」弹窗与文件夹总览的「移出列表」，列表行不再显示 ×
            null)),
        (subStateText || mainSubNodes.length || subHint) ? h('div', { className: 'f10-item-sub' },
          subStateText ? h('span', {
            className: 'f10-item-state' + (subStateTone ? ` f10-item-state--${subStateTone}` : ''),
            title: itemRuntime.error || undefined,
          }, subStateText) : null,
          mainSubNodes,
          subHint ? h('span', { className: 'f10-item-subpath', title: subHint }, subHint) : null) : null)
      }

      const allFoldersExpanded = visibleFolderEntries.length > 0 && visibleFolderEntries.every(({ folder, totalActive }) => {
        const manual = expandedMap[normKey(folder.path)]
        return manual !== undefined ? manual : Boolean(totalActive > 0)
      })

      function toggleAllFolders() {
        const nextOpen = !allFoldersExpanded
        const nextMap = { ...expandedMap }
        for (const { folder } of visibleFolderEntries) {
          nextMap[normKey(folder.path)] = nextOpen
        }
        setExpandedMap(nextMap)
      }

      const inDebugMode = Boolean(effectiveViewMode === 'app' && project && project.framework !== 'frontend' && activeTab === 'debug')
      const hasSidebar = inDebugMode || showSidebar
      const visibleSidebar = hasSidebar && !sidebarCollapsed

      const dbgStateView = debugState || {
        connected: false,
        attaching: false,
        paused: false,
        debugPort: runtime?.debugPort || null,
        thread: '',
        location: null,
        frames: [],
        locals: [],
        localsWarning: '',
        breakpoints: [],
        consoleLines: [],
        lastThreadDump: null,
        error: '',
      }
      const dbgBps = dbgStateView.breakpoints || []
      const bpCountByModule = new Map()
      const bpCountByFile = new Map()
      for (const bp of dbgBps) {
        if (bp.moduleName) bpCountByModule.set(bp.moduleName, (bpCountByModule.get(bp.moduleName) || 0) + 1)
        if (bp.moduleName && bp.relativePath) {
          const fKey = `${bp.moduleName}::${bp.relativePath}`
          bpCountByFile.set(fKey, (bpCountByFile.get(fKey) || 0) + 1)
        }
      }

      const renderDbgTreeLeaf = (file, showSub = false) => {
        const isCur = openSource && !openSource.notFound && openSource.id === file.id
        const fileBpCnt = bpCountByFile.get(file.id) || 0
        return h('button', {
          key: file.id,
          type: 'button',
          className: 'f10-dbg-tree-row',
          'data-selected': isCur ? 'true' : 'false',
          'data-file-id': file.id,
          title: `${file.moduleName} / ${file.relativePath}`,
          onClick: () => {
            void openSourceFile(project, file.moduleName, file.relativePath)
            setMobileListOpen(false)
          },
        },
        h('span', { className: 'f10-dbg-tree-c', 'aria-hidden': true }, 'C'),
        h('span', { className: 'f10-dbg-tree-label' }, `${file.className}.java`),
        showSub ? h('span', { className: 'f10-dbg-tree-sub', title: `${file.moduleName} · ${file.packageName}` }, file.packageName || file.moduleName) : null,
        fileBpCnt > 0 ? h('span', { className: 'f10-dbg-tree-bp', title: `${fileBpCnt} 个断点` }) : null,
        fileBpCnt > 1 ? h('span', { className: 'f10-dbg-tree-cnt' }, String(fileBpCnt)) : null)
      }

      // IDEA 式目录树渲染：根（war 工程 + 关联模块）→ 目录懒加载 → 文件点击打开
      function renderFsTree() {
        const q = sourceQuery.trim().toLowerCase()
        // 有搜索词时展示文件系统搜索结果（不必先展开目录才能搜到文件）
        if (q) {
          if (fsSearch.loading && fsSearch.query !== q) {
            return h('div', { style: { padding: '8px', fontSize: '12px', color: 'var(--f10-faint)' } }, '正在搜索文件名…')
          }
          if (fsSearch.query === q && fsSearch.loading) {
            return h('div', { style: { padding: '8px', fontSize: '12px', color: 'var(--f10-faint)' } }, `正在搜索「${q}」…`)
          }
          if (!fsSearch.entries.length) {
            return h('div', { style: { padding: '8px', fontSize: '12px', color: 'var(--f10-faint)' } }, `未找到名称包含「${q}」的文件或目录。`)
          }
          return h('div', { className: 'f10-fs-results' },
            fsSearch.entries.map(entry => {
              const isSelected = !entry.dir && openSource?.fsPath
                && String(openSource.fsPath).replace(/\\/g, '/').toLowerCase()
                  === String(entry.path).replace(/\\/g, '/').toLowerCase()
              return h('button', {
                type: 'button',
                key: entry.path,
                className: 'f10-dbg-tree-row',
                'data-selected': isSelected ? 'true' : 'false',
                title: entry.path,
                onContextMenu: event => openFsMenu(event, entry),
                onClick: () => {
                  fsActiveRef.current = entry
                  if (entry.dir) revealFsDirResult(entry)
                  else {
                    void openFsFile(entry)
                    setMobileListOpen(false)
                  }
                },
              },
              h('span', { className: 'f10-dbg-tree-caret', style: { visibility: 'hidden' } }, icon('chevron')),
              icon(entry.dir ? 'folder' : 'file'),
              h('span', { className: 'f10-dbg-tree-label' }, entry.name),
              h('span', { className: 'f10-dbg-tree-sub', title: `${entry.root}/${entry.rel}` }, `${entry.root}/${entry.rel}`))
            }),
            fsSearch.truncated
              ? h('div', { style: { padding: '6px 8px', fontSize: '11px', color: 'var(--f10-warn)' } }, `结果较多，仅显示前 ${fsSearch.entries.length} 项，请输入更精确的关键词。`)
              : null)
        }
        const filterChildren = children => children || []
        const renderNode = (entry, depth) => {
          const open = Boolean(fsExpanded[entry.path])
          const children = fsChildren[entry.path]
          // children === undefined 表示还没加载过：显示「加载目录…」，由补加载 effect 发起请求，
          // 不能当作空目录，否则定位时展开的层级会被误判成空
          const loading = Boolean(fsLoadingPaths[entry.path])
          const normFsPath = p => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
          const isSelected = !entry.dir && openSource?.fsPath
            && normFsPath(openSource.fsPath) === normFsPath(entry.path)
          const renaming = fsRenaming === entry.path
          return h('div', { key: entry.path },
            h('button', {
              type: 'button',
              className: 'f10-dbg-tree-row',
              'data-selected': isSelected ? 'true' : 'false',
              'data-fs-path': entry.dir ? undefined : entry.path,
              title: entry.path,
              onContextMenu: event => openFsMenu(event, entry),
              onClick: () => {
                if (renaming) return
                fsActiveRef.current = entry
                if (entry.dir) {
                  const nextOpen = !open
                  setFsExpanded(prev => ({ ...prev, [entry.path]: nextOpen }))
                  if (nextOpen && !fsChildren[entry.path]) void loadFsDir(entry.path)
                } else {
                  void openFsFile(entry)
                  setMobileListOpen(false)
                }
              },
            },
              h('span', {
                className: 'f10-dbg-tree-caret',
                'data-open': entry.dir && open ? 'true' : 'false',
                style: entry.dir ? null : { visibility: 'hidden' },
              }, icon('chevron')),
              icon(entry.dir ? 'folder' : 'file'),
              renaming
                ? h('input', {
                  className: 'f10-dbg-rename',                  value: fsRenameValue,
                  disabled: fsRenameBusy,
                  onMouseDown: event => event.stopPropagation(),
                  onClick: event => event.stopPropagation(),
                  onChange: event => setFsRenameValue(event.target.value),
                  onKeyDown: event => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      void submitFsRename(entry)
                    } else if (event.key === 'Escape') {
                      event.preventDefault()
                      setFsRenaming(null)
                    }
                  },
                  onBlur: () => setFsRenaming(null),
                  ref: el => {
                    if (!el || el.dataset.f10Focus === '1') return
                    el.dataset.f10Focus = '1'
                    el.focus()
                    // 默认只选中文件名主干（不含扩展名），与 IDEA 一致
                    const dot = el.value.lastIndexOf('.')
                    if (dot > 0 && !entry.dir) el.setSelectionRange(0, dot)
                    else el.select()
                  },
                })
                : h('span', {
                  className: 'f10-dbg-tree-label' + (entry.pkg ? ' f10-dbg-tree-label--pkg' : ''),
                  title: entry.pkg ? `${entry.pkg}（${entry.path}）` : undefined,
                }, entry.name),
              // 行尾「⋯」：右键被宿主吞掉时的备用入口，悬停/聚焦时出现
              h('span', {
                className: 'f10-dbg-tree-more',
                role: 'button',
                tabIndex: -1,
                title: '更多操作：刷新 / 重命名 / 在资源管理器中打开',
                onMouseDown: event => event.preventDefault(),
                onClick: event => {
                  event.stopPropagation()
                  const rect = event.currentTarget.getBoundingClientRect()
                  fsActiveRef.current = entry
                  setFsMenu({ entry, x: rect.left, y: rect.bottom + 4 })
                },
              }, '⋯')),
            open && entry.dir
              ? h('div', { className: 'f10-dbg-tree-group' },
                (loading || children === undefined)
                  ? h('div', { style: { padding: '4px 6px', fontSize: '11.5px', color: 'var(--f10-faint)' } }, '加载目录…')
                  : (filterChildren(children).length
                    ? filterChildren(children).map(child => renderNode(child, depth + 1))
                    : h('div', { style: { padding: '4px 6px', fontSize: '11.5px', color: 'var(--f10-faint)' } }, '空目录')))
              : null)
        }
        if (fsRootsLoading) {
          return h('div', { style: { padding: '8px', fontSize: '12px', color: 'var(--f10-faint)' } }, '正在扫描工程目录…')
        }
        if (!fsRoots.length) {
          return h('div', { style: { padding: '8px', fontSize: '12px', color: 'var(--f10-faint)' } }, '未扫描到工程目录。')
        }
        return fsRoots.map(rootEntry => renderNode(rootEntry, 0))
      }

      // 目录树右键菜单（fixed 定位，避免被树容器滚动裁切）
      function renderFsMenu() {
        if (!fsMenu) return null
        const entry = fsMenu.entry || {}
        const item = (key, label, hint, onPick) => h('button', {
          type: 'button',
          key,
          className: 'f10-ctx-item',
          onMouseDown: event => event.preventDefault(),
          onClick: event => {
            event.stopPropagation()
            onPick()
          },
        }, h('span', { className: 'f10-ctx-label' }, label), hint ? h('span', { className: 'f10-ctx-hint' }, hint) : null)
        return h('div', {
          className: 'f10-ctx-menu',
          ref: fsMenuRef,
          style: {
            left: (fsMenu.x - fsMenuShift.x) + 'px',
            top: (fsMenu.y - fsMenuShift.y) + 'px',
          },
          onMouseDown: event => event.stopPropagation(),
          onContextMenu: event => event.preventDefault(),
        },
        h('div', { className: 'f10-ctx-title', title: entry.path }, entry.name || ''),
        item('refresh', '刷新', 'F5', () => { void refreshFsEntry(entry) }),
        item('rename', '重命名', 'F2', () => startFsRename(entry)),
        item('reveal', '在资源管理器中打开', '', () => { void revealFsEntry(entry) }))
      }

      const debugSidebar = inDebugMode ? h('aside', {
        className: 'f10-sidebar',
        'data-open': mobileListOpen ? 'true' : 'false',
        'aria-label': '工程源码二级菜单',
      },
      h('div', { className: 'f10-side-subhead' },
        h('div', { className: 'f10-side-subback' },
          h('button', {
            type: 'button',
            className: 'f10-btn f10-btn--sm',
            title: '返回一级工程列表与运行日志',
            onClick: () => {
              setActiveTab('logs')
              setMobileListOpen(false)
            },
          }, icon('back'), '返回工程列表'),
          h('button', {
            type: 'button',
            className: 'f10-mini-btn f10-mini-btn--ghost',
            disabled: sourceListLoading,
            title: '重新扫描模块与源码',
            onClick: () => {
              if (dbgTreeKind === 'dir') {
                setFsChildren({})
                if (sourceQuery.trim()) void searchFsFiles(project, sourceQuery)
                else void loadFsDir('')
                return
              }
              if (sourceQuery.trim()) void loadSourceList(project, sourceQuery)
              else {
                setSourceTreeProject('')
                void loadSourceTree(project)
              }
            },
          }, icon('refresh')),
          h('button', {
            type: 'button',
            className: 'f10-mini-btn f10-mini-btn--ghost',
            title: '收起全部目录，回到根节点视图',
            onClick: () => setFsExpanded({}),
          }, icon('fold')),
          h('button', {
            type: 'button',
            className: 'f10-mini-btn f10-mini-btn--ghost',
            disabled: !openSource?.fsPath,
            title: '定位当前打开的文件（自动展开并滚动到该文件）',
            onClick: () => { void revealCurrentFileInTree() },
          }, icon('target'))),
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' } },
          h('span', {
            style: { fontSize: '12.5px', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
            title: project.directory,
          }, project.name || '工程源码'),
          h('span', { className: 'f10-badge' }, `${sourceTree.rootCount || sourceFiles.rootCount || 0} 模块`)),
        h('div', { className: 'f10-search' },
          icon('search'),
          h('input', {
            type: 'search',
            'aria-label': '搜类名、包名或模块',
            placeholder: '搜类名 / 包名 / 模块…',
            value: sourceQuery,
            onChange: event => setSourceQuery(event.target.value),
          }))),
      h('div', { className: 'f10-dbg-tree', ref: dbgTreeRef },
        h('div', { className: 'f10-recent' },
          h('button', {
            type: 'button',
            className: 'f10-dbg-tree-row',
            title: '按修改时间列出最近改过的 Java 文件（最多 15 个）',
            onClick: () => {
              const next = !recentOpen
              setRecentOpen(next)
              if (next) void loadRecentFiles()
            },
          },
          h('span', { className: 'f10-dbg-tree-caret', 'data-open': recentOpen ? 'true' : 'false' }, icon('chevron')),
          icon('file'),
          h('span', { className: 'f10-dbg-tree-label', style: { fontWeight: 700 } }, '最近修改'),
          recentOpen && recentFiles.length ? h('span', { className: 'f10-dbg-tree-cnt' }, String(recentFiles.length)) : null),
          recentOpen ? h('div', { className: 'f10-dbg-tree-group' },
            recentLoading
              ? h('div', { className: 'f10-recent-hint' }, '正在扫描…')
              : recentFiles.length
                ? recentFiles.map(file => h('button', {
                  key: file.id,
                  type: 'button',
                  className: 'f10-dbg-tree-row f10-recent-row',
                  title: `${file.moduleName}/${file.relativePath}`,
                  onClick: () => { void openSourceFile(project, file.moduleName, file.relativePath, 0) },
                },
                icon('file'),
                h('span', { className: 'f10-dbg-tree-label' }, file.className),
                h('span', { className: 'f10-dbg-tree-sub' },
                  new Date(file.mtimeMs).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }))))
                : h('div', { className: 'f10-recent-hint' }, '没有找到 Java 源文件')) : null),
        dbgTreeKind === 'dir'
          ? renderFsTree()
          : (sourceListLoading
          ? h('div', { style: { padding: '8px', fontSize: '12px', color: 'var(--f10-faint)' } }, '正在扫描源码…')
          : (sourceQuery.trim()
            ? (sourceFiles.files.length
              ? sourceFiles.files.map(file => renderDbgTreeLeaf(file, true))
              : h('div', { style: { padding: '8px', fontSize: '12px', color: 'var(--f10-faint)' } }, '未找到匹配的 Java 源码文件。'))
            : (sourceTree.modules.length
              ? sourceTree.modules.map(mod => {
                const modOpen = Boolean(sourceTreeExp.modules[mod.moduleName])
                const modData = sourceTree.packagesByModule[mod.moduleName]
                const modBpCnt = bpCountByModule.get(mod.moduleName) || 0
                return h('div', { key: mod.moduleName },
                  h('button', {
                    type: 'button',
                    className: 'f10-dbg-tree-row',
                    'data-empty': !mod.hasFiles ? 'true' : 'false',
                    title: mod.hasFiles ? `模块：${mod.moduleName}` : `${mod.moduleName}（无 .java 源码）`,
                    onClick: () => {
                      if (!mod.hasFiles) return
                      const nextOpen = !modOpen
                      setSourceTreeExp(prev => ({
                        ...prev,
                        modules: { ...prev.modules, [mod.moduleName]: nextOpen },
                      }))
                      if (nextOpen && (!modData || !(modData.packages || []).length)) void loadModulePackages(project, mod.moduleName)
                    },
                  },
                  h('span', { className: 'f10-dbg-tree-caret', 'data-open': modOpen ? 'true' : 'false' }, icon('chevron')),
                  icon('folder'),
                  h('span', { className: 'f10-dbg-tree-label', style: { fontWeight: 700 } }, mod.moduleName),
                  !mod.hasFiles ? h('span', { className: 'f10-dbg-tree-cnt' }, '空') : null,
                  modData ? h('span', { className: 'f10-dbg-tree-cnt' }, String(modData.fileCount)) : null,
                  modBpCnt > 0 ? h('span', { className: 'f10-dbg-tree-bp', title: `含 ${modBpCnt} 个断点` }) : null),
                  modOpen ? h('div', { className: 'f10-dbg-tree-group' },
                    sourceTreeLoadingMod === mod.moduleName && !modData
                      ? h('div', { style: { padding: '4px 6px', fontSize: '11.5px', color: 'var(--f10-faint)' } }, '加载包结构…')
                      : (modData?.packages?.length
                        ? modData.packages.map(pkg => {
                          const pKey = `${mod.moduleName}::${pkg.packageName}`
                          const pkgOpen = Boolean(sourceTreeExp.pkgs[pKey])
                          return h('div', { key: pKey },
                            h('button', {
                              type: 'button',
                              className: 'f10-dbg-tree-row',
                              title: pkg.packageName,
                              onClick: () => setSourceTreeExp(prev => ({
                                ...prev,
                                pkgs: { ...prev.pkgs, [pKey]: !pkgOpen },
                              })),
                            },
                            h('span', { className: 'f10-dbg-tree-caret', 'data-open': pkgOpen ? 'true' : 'false' }, icon('chevron')),
                            icon('pkg'),
                            h('span', { className: 'f10-dbg-tree-label' }, pkg.packageName),
                            h('span', { className: 'f10-dbg-tree-cnt' }, String(pkg.files.length))),
                            pkgOpen ? h('div', { className: 'f10-dbg-tree-group' },
                              pkg.files.map(file => renderDbgTreeLeaf(file, false))) : null)
                        })
                        : h('div', { style: { padding: '4px 6px', fontSize: '11.5px', color: 'var(--f10-faint)' } }, '该模块暂无 Java 文件'))) : null)
              })
              : h('div', { style: { padding: '8px', fontSize: '12px', color: 'var(--f10-faint)' } }, '未扫描到 Java 源码根目录。'))),
        (sourceQuery.trim() && sourceFiles.truncated) || sourceTree.legacyFallback
          ? h('div', { style: { padding: '6px 8px', fontSize: '11px', color: 'var(--f10-warn)' } },
            sourceTree.legacyFallback
              ? '当前按兼容模式聚合前 400 个类；重启 DSH 后支持按模块懒加载全工程源码。'
              : '匹配结果较多仅显示前 400 项，请输入更精确的关键字。') : null))) : null

      const appSidebar = showSidebar ? h('aside', { className: 'f10-sidebar', 'data-open': mobileListOpen ? 'true' : 'false', 'aria-label': 'Epoint 文件夹与项目列表' },
        h('div', { className: 'f10-side-head' },
          h('div', { className: 'f10-side-title-row' },
            h('div', { className: 'f10-brand' },
              h('span', { className: 'f10-mark', 'aria-hidden': true }, 'EP'),
              h('span', { className: 'f10-side-title' }, 'Epoint 运行'),
              data?.version ? h('span', { className: 'f10-badge', title: '服务端插件版本（重启 DSH 应用后更新）' }, 'v' + data.version) : null),
            h('span', { className: 'f10-badge ' + (activeAppCount ? 'f10-badge--ok' : '') },
              activeAppCount ? `${activeAppCount} 运行中` : `${assembledFolders.length} 组`)),
          h('div', { className: 'f10-side-tools' },
            !sessionId ? h('button', {
              type: 'button',
              className: 'f10-btn f10-btn--sm',
              title: '添加本地项目文件夹',
              onClick: () => { setModalError(''); setModalMode('add') },
            }, '+ 添加') : null,
            !sessionId ? h('button', {
              type: 'button',
              className: 'f10-btn f10-btn--sm',
              title: '清理与管理列表文件夹',
              onClick: () => { setModalError(''); setCleanChecked({}); setModalMode('clean') },
            }, '清理', hiddenTotal > 0 ? h('span', { className: 'f10-badge f10-badge--warn' }, String(hiddenTotal)) : null) : null,
            h('div', { className: 'f10-side-tools-right' },
              h('button', {
                type: 'button',
                className: 'f10-btn f10-btn--sm',
                title: '配置本机 JDK / Gradle / Maven / 前端运行环境（默认自动探测，探测不到可手动维护）',
                onClick: () => openSettingsModal(''),
              }, icon('settings'), '环境',
              (envSummary?.relevantMissingCount > 0)
                ? h('span', { className: 'f10-badge f10-badge--warn' }, String(envSummary.relevantMissingCount))
                : null),
              visibleFolderEntries.length > 0 ? h('button', {
                type: 'button',
                className: 'f10-btn f10-btn--sm',
                disabled: Boolean(listSearch.trim()),
                title: listSearch.trim() ? '搜索状态下默认全部展开' : (allFoldersExpanded ? '全部收起文件夹' : '全部展开文件夹'),
                onClick: toggleAllFolders,
              }, icon(allFoldersExpanded ? 'fold' : 'unfold')) : null,
              h('button', {
                type: 'button',
                className: 'f10-btn f10-btn--sm',
                title: '重新扫描工作区',
                onClick: triggerRefresh,
              }, icon('refresh')))),
          workspaceSelect,
          h('div', { className: 'f10-pills' },
            h('button', {
              type: 'button',
              className: 'f10-pill',
              'aria-pressed': effectiveListFilter === 'all' ? 'true' : 'false',
              onClick: () => setListFilter('all'),
            }, `全部 (${projects.length})`),
            h('button', {
              type: 'button',
              className: 'f10-pill',
              'aria-pressed': effectiveListFilter === 'active' ? 'true' : 'false',
              onClick: () => setListFilter('active'),
            }, `运行中 (${activeAppCount})`)),
          h('div', { className: 'f10-search' },
            icon('search'),
            h('input', {
              type: 'search',
              'aria-label': '搜索文件夹或应用',
              placeholder: '搜文件夹、F9/F10/前端、端口或库…',
              value: listSearch,
              onChange: event => setListSearch(event.target.value),
            }))),
        h('div', { className: 'f10-list' },
          visibleFolderEntries.length ? visibleFolderEntries.map(({ folder, apps, totalActive }) => {
            const fKey = normKey(folder.path)
            const isFolderSelected = effectiveViewMode === 'folder' && activeFolderObj && normKey(activeFolderObj.path) === fKey
            const manual = expandedMap[fKey]
            // 默认折叠：只有文件夹内有运行中的应用才自动展开；用户手动展开/收起过的优先
            const isExpanded = listSearch.trim()
              ? true
              : (manual !== undefined ? manual : Boolean(totalActive > 0))

            return h('div', {
              key: folder.path,
              className: 'f10-folder-box',
              'data-selected': isFolderSelected ? 'true' : 'false',
            },
            h('div', { className: 'f10-folder-head' },
              h('button', {
                type: 'button',
                className: 'f10-folder-caret',
                'data-open': isExpanded ? 'true' : 'false',
                'aria-label': isExpanded ? '收起子应用' : '展开子应用',
                onClick: event => {
                  event.stopPropagation()
                  setExpandedMap(prev => ({ ...prev, [fKey]: !isExpanded }))
                },
              }, icon('chevron')),
              h('button', {
                type: 'button',
                className: 'f10-folder-main',
                title: `查看「${folder.name}」全局总览 (${folder.path})`,
                onClick: () => selectFolderView(folder),
              },
              icon('folder'),
              h('span', { className: 'f10-folder-name' }, folder.name),
              h('span', { className: 'f10-folder-count' }, `${apps.length} 应用`),
              totalActive > 0 ? h('span', { className: 'f10-badge f10-badge--ok' }, `${totalActive} 运行`) : null),
              h('div', { className: 'f10-folder-actions' },
                totalActive > 0 ? h('button', {
                  type: 'button',
                  className: 'f10-mini-btn f10-mini-btn--stop',
                  disabled: isKeyBusy(busyKeyOf(`folder:${folder.path || ''}`, 'stop')),
                  title: '停止该文件夹下所有运行中服务',
                  onClick: event => {
                    event.stopPropagation()
                    void stopFolderApps(folder)
                  },
                }, '全停') : null,
                !sessionId ? h('button', {
                  type: 'button',
                  className: 'f10-mini-btn f10-mini-btn--ghost f10-hover-x',
                  title: '移出整个文件夹（不删除本地文件）',
                  onClick: event => {
                    event.stopPropagation()
                    void removeFolders(folder.path, folder.name)
                  },
                }, '×') : null)),
            isExpanded ? h('div', { className: 'f10-folder-apps' },
              apps.map(app => renderAppRow(app, { folder }))) : null)
          }) : h('div', { className: 'f10-empty', style: { padding: '14px 8px', textAlign: 'center' } },
            projects.length ? '没有匹配的文件夹或应用。' : (hiddenTotal ? '当前列表已清理，可点击上方「清理」恢复或「+ 添加」。' : '当前范围内未发现 F10、F9 或前端工程。'))),
        toast?.placement === 'sidebar' ? h('div', { className: 'f10-side-undo', role: 'status' },
          h('div', { className: 'f10-side-undo-text' },
            h('div', { className: 'f10-side-undo-title', title: toast.title }, toast.title),
            toast.message ? h('div', { className: 'f10-side-undo-sub' }, toast.message) : null),
          toast.undo ? h('button', {
            type: 'button',
            className: 'f10-btn f10-btn--sm f10-btn--primary',
            onClick: () => { void toast.undo() },
          }, '撤销') : null,
          h('button', {
            type: 'button',
            className: 'f10-mini-btn f10-mini-btn--ghost',
            title: '关闭提示',
            onClick: () => setToast(null),
          }, '×')) : null) : null

      const sidebar = inDebugMode ? debugSidebar : appSidebar

      let mainContent
      if (effectiveViewMode === 'empty') {
        let hint = '正在扫描 F10 / F9 / 前端工程…'
        if (connectionError) hint = '连接 DSH 服务失败'
        else if (data) hint = sessionId
          ? '当前会话目录及子目录未找到 F10 (Gradle)、F9 (Maven/Tomcat7) 或 Web 前端工程。'
          : (hiddenTotal ? '当前列表项目已全部清理移出。' : '已登记的工作区中暂未找到 F10、F9 或 Web 前端工程。')
        mainContent = h('div', { className: 'f10-main' },
          h('div', { className: 'f10-empty-panel' },
            h('div', { style: { fontSize: '15px', fontWeight: 700 } }, hint),
            !sessionId ? h('div', { style: { color: 'var(--f10-faint)', fontSize: '12px' } },
              hiddenTotal
                ? `有 ${hiddenTotal} 项已清理隐藏的文件夹或应用可随时恢复，也可通过「+ 添加」直接加入本地文件夹。`
                : '请在 DSH 侧栏登记工作区或点击左上角「+ 添加」选择本地项目文件夹后点击刷新。') : null,
            connectionError ? h('div', { className: 'f10-notice f10-notice--error', role: 'alert' }, connectionError) : null,
            h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
              !sessionId ? h('button', {
                type: 'button', className: 'f10-btn f10-btn--primary',
                onClick: () => { setModalError(''); setModalMode('add') },
              }, '+ 添加文件夹') : null,
              !sessionId && hiddenTotal > 0 ? h('button', {
                type: 'button', className: 'f10-btn',
                onClick: () => { setModalError(''); setCleanChecked({}); setModalMode('clean') },
              }, `恢复已清理 (${hiddenTotal})`) : null,
              h('button', { type: 'button', className: 'f10-btn', onClick: () => openSettingsModal('') }, icon('settings'), '环境配置'),
              h('button', { type: 'button', className: 'f10-btn', onClick: triggerRefresh }, icon('refresh'), '重新扫描'))))
      } else if (effectiveViewMode === 'folder' && activeFolderObj) {
        const folder = activeFolderObj
        const folderActiveApps = folder.apps.filter(a => a.runtime?.active)
        const folderEvents = folder.events || []
        const sortedFolderApps = folder.apps.slice().sort((a, b) => {
          const aOrder = a.framework === 'frontend' ? 1 : 0
          const bOrder = b.framework === 'frontend' ? 1 : 0
          if (aOrder !== bOrder) return aOrder - bOrder
          return `${a.subPath || ''} ${a.name}`.localeCompare(`${b.subPath || ''} ${b.name}`)
        })

        mainContent = h('div', { className: 'f10-main' },
          showSidebar ? h('div', { className: 'f10-mobile-bar' },
            h('button', {
              type: 'button', className: 'f10-btn f10-btn--sm',
              onClick: () => setMobileListOpen(open => !open),
            }, mobileListOpen ? '收起列表' : `切换文件夹 (${assembledFolders.length} · ${activeAppCount} 运行中)`),
            h('button', { type: 'button', className: 'f10-btn f10-btn--sm', onClick: triggerRefresh }, icon('refresh'), '刷新')) : null,

          h('header', { className: 'f10-head' },
            h('div', { className: 'f10-head-row' },
              h('div', { className: 'f10-head-info' },
                h('div', { className: 'f10-head-title' },
                  h('span', { className: 'f10-badge f10-badge--accent' }, icon('folder'), '项目全局总览'),
                  h('h2', null, folder.name),
                  h('span', { className: 'f10-badge' }, `共 ${folder.apps.length} 个应用`),
                  folderActiveApps.length > 0
                    ? h('span', { className: 'f10-badge f10-badge--ok' }, `${folderActiveApps.length} 个运行中`)
                    : h('span', { className: 'f10-badge' }, '全部未启动')),
                h('div', { className: 'f10-path', title: folder.path }, folder.path)),
              h('div', { className: 'f10-head-actions' },
                h('button', {
                  type: 'button', className: 'f10-btn', disabled: false,
                  title: '立即重新扫描工作区（不受自动扫描间隔限制）',
                  onClick: triggerRefresh,
                }, icon('refresh'), '刷新'),
                folder.apps.some(app => app.framework === 'f9' && (app.maven?.relatedModules?.length > 0))
                  ? h('button', {
                    type: 'button',
                    className: 'f10-btn' + (pkgRunning ? ' f10-btn--primary' : ''),
                    disabled: false,
                    title: pkgRunning
                      ? '正在打包，点击重新打开打包窗口'
                      : '打包勾选的依赖模块 jar 与前台资源到工作空间/_docs/更新文档 目录（war 工程本身不打包）',
                    onClick: () => {
                      // 打包中或已有结果：重开弹窗并保留当前进度/结果；否则全新打开
                      if (pkgRunning || updatePkgResult || updatePkgLog) {
                        setModalError('')
                        setModalMode('update-package')
                      } else {
                        openUpdatePackageModal(folder)
                      }
                    },
                  }, icon('download'), pkgRunning ? '打包中...' : '更新打包') : null,
                pkgLastOutput ? h('button', {
                  type: 'button',
                  className: 'f10-btn',
                  disabled: false,
                  title: '打开上次打包输出的更新文档日期目录',
                  onClick: () => { void openLocalFolder(pkgLastOutput) },
                }, icon('folder'), '打开目录') : null,
                folderActiveApps.length > 0 ? h('button', {
                  type: 'button',
                  className: 'f10-btn f10-btn--danger',
                  disabled: isKeyBusy(busyKeyOf(`folder:${folder.path || ''}`, 'stop')),
                  onClick: () => void stopFolderApps(folder),
                }, icon('stop'), '全部停止') : null,
                !sessionId ? h('button', {
                  type: 'button',
                  className: 'f10-btn',
                  disabled: false,
                  title: '从列表移出该文件夹（不删除本地文件）',
                  onClick: () => void removeFolders(folder.path, folder.name),
                }, '移出列表') : null)),
            h('div', { className: 'f10-notice f10-notice--info' },
              '按系统依赖顺序逐个启动下方应用；启动就绪后可直接点击「打开访问 ↗」，或点击应用名称查看详细日志与配置。'),
            (actionError || connectionError) ? h('div', { role: 'alert', className: 'f10-notice f10-notice--error' }, actionError || connectionError) : null),

          h('div', { className: 'f10-body f10-body--scroll' },
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
              sortedFolderApps.map((app, index) => {
                const rt = app.runtime || { status: 'idle', active: false }
                const appMainRuns = (app.mainRuns || []).filter(runItem => runItem?.active)
                const mainActive = appMainRuns.length > 0
                const isAct = Boolean(rt.active)
                const dotState = mainActive && !isAct ? 'running' : rt.status
                const isRun = rt.status === 'running'
                const isFe = app.framework === 'frontend'
                const needDeps = isFe && (!app.web?.depsInstalled || rt.missingDeps)
                const installing = Boolean(rt.installing)
                const customPath = prefsSnapshot.projectPrefs?.[app.directory]?.customVisitPath || ''
                const visitUrl = resolveEffectiveUrl(app, rt, customPath)
                const matchedSibPort = isFe ? app.web?.matchedBackendPort : null
                const proxyBad = isFe && app.web?.proxyMismatch && matchedSibPort

                return h('div', { key: app.directory, className: 'f10-ov-card' },
                  h('div', { className: 'f10-ov-info' },
                    h('div', { className: 'f10-ov-title' },
                      h('span', { style: { font: '12px Consolas,monospace', color: 'var(--f10-faint)' } }, `${index + 1}.`),
                      h('span', { className: 'f10-dot', 'data-state': dotState }),
                      h('button', {
                        type: 'button',
                        className: 'f10-ov-name',
                        onClick: () => selectApp(app, 'logs'),
                      }, app.name),
                      h('span', { className: 'f10-badge ' + frameworkBadgeClass(app.framework) }, frameworkLabels[app.framework] || 'F10'),
                      mainActive ? h('span', {
                        className: 'f10-badge',
                        title: appMainRuns.map(runItem => runItem.mainClass || '').join('、'),
                      }, appMainRuns.length > 1 ? `main 调试中（${appMainRuns.length}）` : 'main 调试中') : null,
                      app.subPath ? h('span', { className: 'f10-badge' }, app.subPath) : null,
                      h('span', { className: 'f10-status' }, states[rt.status] || rt.status)),
                    h('div', { className: 'f10-chips' },
                      h('span', { className: 'f10-chip' }, `:${app.port ?? '?'}`),
                      visitUrl ? h('span', { className: 'f10-chip' }, visitUrl + (customPath ? '（自定义）' : '')) : null,
                      !isFe && app.dbSummary?.label ? h('span', { className: 'f10-chip' }, icon('db'), app.dbSummary.label) : null,
                      app.framework === 'f9' && app.maven?.relatedModules?.length > 0
                        ? h('span', { className: 'f10-chip' }, `关联 ${app.maven.relatedModules.length} 模块`) : null,
                      isFe ? h('span', { className: 'f10-chip' }, `${app.web?.packageManager || 'pnpm'} · ${app.web?.bundler || 'vite'}`) : null,
                      needDeps && !isAct ? h('span', { className: 'f10-badge f10-badge--warn' }, '未安装依赖') : null,
                      proxyBad ? h('span', { className: 'f10-badge f10-badge--warn' }, `代理指向 ${app.web.backendServerUrl}（同组 :${matchedSibPort}）`) : null)),
                  h('div', { className: 'f10-ov-actions' },
                    isRun && visitUrl ? h('a', {
                      className: 'f10-btn f10-btn--sm f10-btn--success',
                      href: visitUrl,
                      target: '_blank',
                      rel: 'noopener noreferrer',
                    }, icon('external'), '打开访问 ↗') : null,
                    !isAct && needDeps ? h('button', {
                      type: 'button',
                      className: 'f10-btn f10-btn--sm f10-btn--primary',
                      disabled: isDirBusy(app.directory) || installing,
                      onClick: () => { void act('install', { project: app, openLogs: true }) },
                    }, icon('download'), installing ? '安装中…' : `安装依赖 (${app.web?.packageManager || 'pnpm'})`) : null,
                    !isAct ? h('button', {
                      type: 'button',
                      className: 'f10-btn f10-btn--sm' + (needDeps ? '' : ' f10-btn--primary'),
                      disabled: isDirBusy(app.directory) || installing,
                      onClick: () => { void act('start', { project: app, profile: '' }) },
                    }, icon('play'), '启动') : null,
                    isAct ? h('button', {
                      type: 'button',
                      className: 'f10-btn f10-btn--sm',
                      disabled: isDirBusy(app.directory) || rt.status === 'stopping',
                      onClick: () => { void act('restart', { project: app }) },
                    }, icon('restart'), '重启') : null,
                    isAct ? h('button', {
                      type: 'button',
                      className: 'f10-btn f10-btn--sm f10-btn--danger',
                      disabled: isDirBusy(app.directory) || rt.status === 'stopping',
                      onClick: () => { void act('stop', { project: app }) },
                    }, icon('stop'), '停止') : null,
                    mainActive ? h('button', {
                      type: 'button',
                      className: 'f10-btn f10-btn--sm f10-btn--danger',
                      disabled: isDirBusy(app.directory) || appMainRuns.every(runItem => runItem.status === 'stopping'),
                      title: `停止全部 main 调试进程（${appMainRuns.map(runItem => runItem.mainClass || '').join('、')}），war 工程不受影响`,
                      onClick: () => { void stopMainRun('', app) },
                    }, icon('stop'), '停止所有main') : null,
                    h('button', {
                      type: 'button',
                      className: 'f10-btn f10-btn--sm',
                      onClick: () => selectApp(app, 'logs'),
                    }, '日志/配置')))
              })),

            h('section', { className: 'f10-events-card' },
              h('div', { className: 'f10-events-head' },
                h('span', { className: 'f10-cfg-title' }, `本文件夹实时动态 (${folderEvents.length})`),
                h('span', { className: 'f10-cfg-sub' }, '最近运行与启停状态汇总')),
              h('div', { className: 'f10-events-list' },
                folderEvents.length ? folderEvents.map(ev => h('div', { key: ev.id, className: 'f10-event-row' },
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', minWidth: 0 } },
                    h('span', { style: { color: 'var(--f10-faint)' } }, formatIsoTime(ev.time)),
                    h('span', { className: 'f10-badge ' + frameworkBadgeClass(ev.framework) }, frameworkLabels[ev.framework] || 'F10'),
                    h('strong', null, ev.appName),
                    h('span', {
                      style: {
                        color: ev.level === 'error' ? 'var(--f10-bad)' : ev.level === 'ok' ? 'var(--f10-ok)' : ev.level === 'warn' ? 'var(--f10-warn)' : 'var(--f10-ink)',
                      },
                    }, ev.text)),
                  h('button', {
                    type: 'button',
                    className: 'f10-mini-btn f10-mini-btn--ghost',
                    onClick: () => {
                      const targetApp = folder.apps.find(a => a.directory === ev.appDir)
                      if (targetApp) selectApp(targetApp, 'logs')
                    },
                  }, '看日志'))) : h('span', { className: 'f10-empty' }, '在上方点击任意应用的「启动」后，此处会汇总实时状态动态。')))))
      } else {
        const isF9 = project.framework === 'f9'
        const isFe = project.framework === 'frontend'
        const f9Modules = project.maven?.relatedModules || []
        const detectedTc = project.maven?.toolchain || {}
        const effectiveJavaHome = javaHomeInput.trim() || detectedTc.javaHome || ''
        const effectiveMavenBin = mavenBinInput.trim() || detectedTc.mavenBin || ''
        const missingF9Toolchain = isF9 && (!effectiveJavaHome || !effectiveMavenBin)
        const f10Tc = project.f10?.toolchain || {}
        const missingF10Gradle = !isFe && !isF9 && !(f10Tc.gradleLauncher || envSummary?.f10?.gradleOk)
        const missingF10Java = !isFe && !isF9 && !(f10Tc.javaHome || envSummary?.f10?.javaOk)
        const fePm = isFe ? (project.web?.packageManager || 'pnpm') : (project.frontend?.packageManager || '')
        const missingFeLauncher = Boolean(fePm && envSummary?.frontend && !envSummary.frontend[fePm + 'Ok'])
        const needFrontendInstall = isFe && (!project.web?.depsInstalled || runtime?.missingDeps)
        const frontendInstalling = Boolean(runtime?.installing)

        const displayedProfile = appActive ? (runtime?.profile || '') : profile
        const btn = (label, action, disabled, className, glyph, title = '') => h('button', {
          type: 'button',
          title: title || undefined,
          className: 'f10-btn' + (className ? ' ' + className : ''),
          disabled: busy || pendingSelection || disabled,
          onClick: event => {
            event.stopPropagation()
            void act(action, { openLogs: action !== 'clear-logs' && action !== 'stop' })
          },
        }, icon(glyph), h('span', null, label))

        const fallbackConfigFiles = isFe
          ? [{ id: project.web?.viteConfigFile || 'package.json', label: '前端配置', sensitive: false }]
          : [{ id: 'jdbc.properties', label: '数据库配置', sensitive: true }]
        const configFiles = (configData?.framework === project.framework && configData?.files)
          ? configData.files
          : (data?.configFilesMap?.[project.framework] || fallbackConfigFiles)
        const currentRawMeta = configFiles.find(f => f.id === rawFileId)
        const activeCustomPath = prefsSnapshot.projectPrefs?.[project.directory]?.customVisitPath || ''
        const effectiveUrl = resolveEffectiveUrl(project, runtime, getCustomVisitPath(project.directory))
        const headVisitUrl = resolveEffectiveUrl(project, runtime, activeCustomPath)
        const siblingBackend = isFe ? findSiblingBackendForFrontend(project) : null
        const matchedSibPort = isFe ? (project.web?.matchedBackendPort || siblingBackend?.port) : null
        const proxyBad = isFe && project.web?.proxyMismatch && matchedSibPort
        const serverDebugSummary = project.directory === data?.selected ? data?.debugSummary : null
        const effectiveDebugSummary = debugState
          ? {
              connected: debugState.connected,
              attaching: debugState.attaching,
              paused: debugState.paused,
              breakpointCount: (debugState.breakpoints || []).length,
              location: debugState.location,
            }
          : serverDebugSummary

        if (inDebugMode) {
          const dbg = dbgStateView
          const bps = dbgBps
          const bpByClassLine = new Set(bps.map(bp => `${bp.className}:${bp.line}`))
          const pausedLoc = dbg.paused ? dbg.location : null
          const pausedMatchesOpen = Boolean(
            pausedLoc && openSource && !openSource.notFound
            && (openSource.fqcn === pausedLoc.className
              || String(pausedLoc.className || '').startsWith(openSource.fqcn + '$')
              || (pausedLoc.sourceFile?.relativePath && pausedLoc.sourceFile.relativePath === openSource.relativePath)),
          )
          const findNeedle = codeSearchOpen ? codeSearchQuery.trim().toLowerCase() : ''
          // 编译错误行（行号 → 消息），用于代码行与行号栏标红
          const errorLineMap = javaErrorLineMap()
          const matchingLineNos = []
          if (findNeedle && srcDraft) {
            const draftLines = srcDraft.split('\n')
            for (let i = 0; i < draftLines.length; i++) {
              if (draftLines[i].toLowerCase().includes(findNeedle)) matchingLineNos.push(i + 1)
            }
          }
          const safeMatchIdx = matchingLineNos.length ? ((codeMatchIdx % matchingLineNos.length) + matchingLineNos.length) % matchingLineNos.length : 0
          const activeFindLine = matchingLineNos.length ? matchingLineNos[safeMatchIdx] : 0

          function jumpToFindOffset(delta) {
            if (!matchingLineNos.length) return
            const nextIdx = ((safeMatchIdx + delta) % matchingLineNos.length + matchingLineNos.length) % matchingLineNos.length
            setCodeMatchIdx(nextIdx)
            const targetLine = matchingLineNos[nextIdx]
            setTimeout(() => jumpToLine(targetLine), 10)
          }

          mainContent = h('div', { className: 'f10-main' },
            hasSidebar ? h('div', { className: 'f10-mobile-bar' },
              h('button', {
                type: 'button',
                className: 'f10-btn f10-btn--sm',
                onClick: () => setMobileListOpen(open => !open),
              }, mobileListOpen ? '收起源码树' : `源码树 (${sourceTree.rootCount || sourceFiles.rootCount || 0} 模块)`),
              h('button', {
                type: 'button',
                className: 'f10-btn f10-btn--sm',
                onClick: () => setActiveTab('logs'),
              }, icon('back'), '退出调试')) : null,

            h('header', { className: 'f10-dbg-topbar' },
              h('div', { className: 'f10-dbg-topbar-left' },
                h('button', {
                  type: 'button',
                  className: 'f10-btn f10-btn--sm',
                  title: '退出调试模式，返回运行日志与常规面板',
                  onClick: () => { setActiveTab('logs'); setMobileListOpen(false) },
                }, icon('back'), '退出调试'),
                h('button', {
                  type: 'button',
                  className: 'f10-btn f10-btn--sm',
                  title: sidebarCollapsed ? '展开左侧工程源码树' : '收起左侧源码树，代码全屏显示',
                  onClick: () => setSidebarCollapsed(c => !c),
                }, icon('panelLeft'), sidebarCollapsed ? '展开源码树' : '收起树'),
                h('span', { className: 'f10-badge ' + frameworkBadgeClass(project.framework) }, frameworkLabels[project.framework] || 'F10'),
                project.framework === 'f9' && project.runMode === 'deploy' ? h('span', { className: 'f10-badge' }, '部署式') : null,
                h('span', { className: 'f10-dbg-topbar-title', title: project.directory }, project.name || project.displayName),
                data?.version ? h('span', { className: 'f10-badge', title: '服务端插件版本（重启 DSH 应用后更新）' }, 'v' + data.version) : null,
                h('span', { className: 'f10-status', role: 'status' },
                  h('span', { className: 'f10-dot', 'data-state': appStatus }),
                  dbg.paused ? `暂停 (${dbg.thread || 'thread'})`
                    : dbg.connected ? `已挂载 :${dbg.debugPort || runtime?.debugPort}`
                      : (states[appStatus] || appStatus))),

              h('div', { className: 'f10-dbg-actions' },
                !appActive ? h('button', {
                  type: 'button',
                  className: 'f10-btn f10-btn--sm f10-btn--primary',
                  disabled: busy || pendingSelection || Boolean(runtime?.installing),
                  title: '以开启 JDWP 调试端口的方式启动后端服务',
                  onClick: () => {
                    const portVal = Number(debugPortInput) || globalDefaultDebugPort
                    setDebugEnabledInput(true)
                    saveProjectPref(project.directory, { debugEnabled: true, debugPort: portVal })
                    void act('start', { openLogs: false, debug: true, debugSuspend: false, debugPort: portVal })
                  },
                }, icon('play'), '启动调试') : null,
                appActive && !runtime?.debug ? h('button', {
                  type: 'button',
                  className: 'f10-btn f10-btn--sm f10-btn--primary',
                  disabled: busy || appStatus === 'stopping',
                  onClick: () => {
                    const portVal = Number(debugPortInput) || globalDefaultDebugPort
                    setDebugEnabledInput(true)
                    saveProjectPref(project.directory, { debugEnabled: true, debugPort: portVal })
                    void act('restart', { debug: true, debugSuspend: false, debugPort: portVal })
                  },
                }, icon('restart'), `以调试重启 (:${debugPortInput || globalDefaultDebugPort})`) : null,
                appActive && runtime?.debug && !dbg.connected ? h('button', {
                  type: 'button',
                  className: 'f10-btn f10-btn--sm f10-btn--primary',
                  disabled: debugBusy || dbg.attaching,
                  onClick: () => { void debugAct('attach', { port: runtime.debugPort || Number(debugPortInput) || globalDefaultDebugPort }) },
                }, icon('debug'), dbg.attaching ? '连接中…' : `连接调试器 (:${runtime.debugPort || globalDefaultDebugPort})`) : null,
                dbg.connected ? h('div', { className: 'f10-dbg-actions' },
                  h('button', {
                    type: 'button', className: 'f10-btn f10-btn--sm f10-btn--primary',
                    disabled: debugBusy || !dbg.paused, onClick: () => { void debugAct('cont') },
                    title: '继续运行到下一个断点 (F9)',
                  }, icon('play'), '继续'),
                  h('button', {
                    type: 'button', className: 'f10-btn f10-btn--sm',
                    disabled: debugBusy || !dbg.paused, onClick: () => { void debugAct('next') },
                    title: '单步跳过当前行 (F8)',
                  }, icon('stepOver'), '跳过'),
                  h('button', {
                    type: 'button', className: 'f10-btn f10-btn--sm',
                    disabled: debugBusy || !dbg.paused, onClick: () => { void debugAct('step') },
                    title: '步入方法内部 (F7)',
                  }, icon('stepInto'), '步入'),
                  h('button', {
                    type: 'button', className: 'f10-btn f10-btn--sm',
                    disabled: debugBusy || !dbg.paused, onClick: () => { void debugAct('step-up') },
                    title: '跳出当前方法 (Shift+F8)',
                  }, icon('stepOut'), '跳出'),
                  h('button', {
                    type: 'button', className: 'f10-btn f10-btn--sm f10-btn--danger',
                    disabled: debugBusy, onClick: () => { void debugAct('detach') },
                    title: '放行已暂停线程并安全断开 jdb',
                  }, icon('close'), '断开')) : null,
                appActive && appStatus !== 'stopping' && (!isF9 || runtime?.jrebel)
                  ? btn(runtime?.compiling ? '编译中…' : '热编译', 'hot-compile', Boolean(runtime?.compiling), 'f10-btn--sm', 'bolt', '增量编译 class') : null,
                appActive ? btn('停止', 'stop', appStatus === 'stopping', 'f10-btn--sm f10-btn--danger', 'stop') : null)),

            h('div', { className: 'f10-dbg-wrap' },
              (actionError || connectionError || runtime?.error || debugError || dbg.error)
                ? h('div', { role: 'alert', className: 'f10-notice f10-notice--error' },
                  h('span', null, debugError || dbg.error || actionError || connectionError || runtime?.error)) : null,

              h('div', { className: 'f10-dbg-editor' },
                // 已打开文件标签栏：最近打开的在最前，点击切换、× 关闭
                openTabs.length ? h('div', { className: 'f10-filetabs', role: 'tablist', 'aria-label': '已打开文件' },
                  openTabs.map(tab => {
                    const activeKey = tabKeyOf(openSource)
                    const isActive = activeKey === tab.key
                    return h('div', {
                      key: tab.key,
                      className: 'f10-filetabs-item',
                      'data-active': isActive ? 'true' : 'false',
                      role: 'tab',
                      'aria-selected': isActive ? 'true' : 'false',
                      title: tab.fsPath || `${tab.moduleName}/${tab.relativePath}`,
                      onClick: () => { if (!isActive) openTabEntry(tab) },
                    },
                    icon(tab.textOnly ? 'file' : 'debug'),
                    h('span', { className: 'f10-filetabs-label' }, tab.title),
                    h('button', {
                      type: 'button',
                      className: 'f10-filetabs-close',
                      title: '关闭该文件标签',
                      'aria-label': `关闭 ${tab.title}`,
                      onClick: event => closeTabEntry(event, tab),
                    }, icon('close')))
                  })) : null,
                h('div', { className: 'f10-dbg-pane-head' },
                  h('div', { className: 'f10-dbg-head-left' },
                    openSource
                      ? (openSource.notFound
                        ? h('span', { style: { color: 'var(--f10-warn)' } }, `未定位本地源码：${openSource.fqcn}`)
                        : (openSource.textOnly
                          ? (() => {
                            // 前台/配置等文本文件：面包屑显示「模块 › 目录段 › 文件名」，避免出现 undefined.java
                            const segs = String(openSource.relativePath || '').split('/').filter(Boolean)
                            const name = openSource.fileName || segs.at(-1) || ''
                            const dirSegs = segs.slice(0, -1)
                            const shown = dirSegs.length > 3 ? [dirSegs[0], dirSegs[1], '…', dirSegs.at(-1)] : dirSegs
                            return h('div', {
                              className: 'f10-dbg-crumb',
                              title: openSource.fsPath || `${openSource.moduleName} / ${openSource.relativePath}`,
                            },
                            h('span', null, openSource.moduleName),
                            h('span', null, '›'),
                            shown.flatMap((seg, idx) => [
                              h('span', { key: `d${idx}` }, seg),
                              h('span', { key: `s${idx}` }, '›'),
                            ]),
                            h('strong', null, name))
                          })()
                          : h('div', { className: 'f10-dbg-crumb', title: `${openSource.moduleName} / ${openSource.relativePath}` },
                            h('span', null, openSource.moduleName),
                            h('span', null, '›'),
                            openSource.packageName ? h('span', null, openSource.packageName) : null,
                            openSource.packageName ? h('span', null, '›') : null,
                            h('strong', null, `${openSource.className}.java`))))
                      : h('span', { style: { color: 'var(--f10-faint)', fontWeight: 500 } }, '从左侧源码树选择 Java 类，点击代码行号设断点')),
                  h('div', { className: 'f10-dbg-find' },
                    openSource && !openSource.notFound && codeSearchOpen ? h('div', { className: 'f10-dbg-find' },
                      h('input', {
                        ref: codeFindInputRef,
                        type: 'search',
                        placeholder: '页内找方法/文本…',
                        value: codeSearchQuery,
                        onChange: event => { setCodeSearchQuery(event.target.value); setCodeMatchIdx(0) },
                        onKeyDown: event => {
                          if (event.key === 'Enter') {
                            event.preventDefault()
                            jumpToFindOffset(event.shiftKey ? -1 : 1)
                          } else if (event.key === 'Escape') {
                            setCodeSearchOpen(false)
                          }
                        },
                      }),
                      findNeedle ? h('span', { style: { fontSize: '11px', color: 'var(--f10-faint)', whiteSpace: 'nowrap' } },
                        matchingLineNos.length ? `${safeMatchIdx + 1}/${matchingLineNos.length}` : '0') : null,
                      h('button', {
                        type: 'button', className: 'f10-mini-btn f10-mini-btn--ghost',
                        disabled: !matchingLineNos.length, title: '上一处 (Shift+Enter)',
                        onClick: () => jumpToFindOffset(-1),
                      }, '↑'),
                      h('button', {
                        type: 'button', className: 'f10-mini-btn f10-mini-btn--ghost',
                        disabled: !matchingLineNos.length, title: '下一处 (Enter)',
                        onClick: () => jumpToFindOffset(1),
                      }, '↓'),
                      h('button', {
                        type: 'button', className: 'f10-mini-btn f10-mini-btn--ghost',
                        title: '关闭查找',
                        onClick: () => setCodeSearchOpen(false),
                      }, '×')) : null,
                    openSource && !openSource.notFound ? h('button', {
                      type: 'button',
                      className: 'f10-mini-btn' + (srcDirty ? ' f10-mini-btn--start' : ' f10-mini-btn--ghost'),
                      disabled: !srcDirty || srcSaving,
                      title: openSource.textOnly
                        ? '保存写回文件 (Ctrl+S)；resources 下的配置保存后自动热部署到 target/classes'
                        : (srcDirty ? '保存写回工程源码 (Ctrl+S)' : '内容未修改，直接在代码区编辑后保存'),
                      onClick: () => void saveEditedSource(),
                    }, srcSaving ? '保存中…' : '保存') : null,
                    openSource && !openSource.notFound && srcDirty ? h('button', {
                      type: 'button', className: 'f10-mini-btn f10-mini-btn--ghost',
                      disabled: srcSaving,
                      title: '放弃未保存的修改，还原为磁盘内容',
                      onClick: () => { setSrcDraft(srcOriginal); setCodeMatchIdx(0) },
                    }, '还原') : null,
                    openSource && !openSource.notFound && !openSource.textOnly ? (() => {
                      // 该文件的 main 已在调试运行时，按钮切换为「停止」
                      const thisMainRun = mainRunList.find(runItem => runItem?.active && runItem.mainClass === openSource.fqcn)
                      const hasMain = /\bpublic\s+static\s+void\s+main\s*\(/.test(srcDraft)
                      if (thisMainRun) {
                        return h('button', {
                          type: 'button', className: 'f10-mini-btn f10-mini-btn--stop',
                          title: '停止该 main 调试进程（war 工程与其他 main 不受影响）',
                          onClick: () => { void stopMainRun(openSource.fqcn, project) },
                        }, icon('stop'), '停止')
                      }
                      return h('button', {
                        type: 'button', className: 'f10-mini-btn f10-mini-btn--start',
                        disabled: srcSaving || !hasMain,
                        title: hasMain
                          ? '以 JRebel + Debug 模式独立启动该类 main 方法（可与其他 main 并行调试；不影响 war 工程启停）'
                          : '该类未找到 public static void main 方法，无法独立启动',
                        onClick: () => {
                          void debugAct('run-main', { mainClass: openSource.fqcn, syncModules: mainSyncInput }).then(() => triggerRefresh())
                        },
                      }, icon('play'), '调试')
                    })() : null,
                    openSource && !openSource.notFound && !codeSearchOpen ? h('button', {
                      type: 'button', className: 'f10-mini-btn f10-mini-btn--ghost',
                      title: '页内查找方法或文本 (Ctrl+F)',
                      onClick: () => {
                        setCodeSearchOpen(true)
                        setTimeout(() => codeFindInputRef.current?.focus(), 20)
                      },
                    }, icon('search'), '查找') : null,
                    openSource && !openSource.notFound && !openSource.textOnly ? h('button', {
                      type: 'button',
                      className: 'f10-mini-btn f10-mini-btn--ghost',
                      title: autoJavaCheck
                        ? '自动预编译检查已开启（打开/保存 Java 文件时用 javac 校验语法与符号，会启动 javac 进程）。点击可关闭以降低 CPU 占用'
                        : '自动预编译检查已关闭（不再自动起 javac）。点击可重新开启并立即检查当前文件',
                      'aria-pressed': autoJavaCheck ? 'true' : 'false',
                      onClick: toggleAutoJavaCheck,
                    }, '预编译 ', autoJavaCheck ? '开' : '关') : null,
                    pausedLoc && !pausedMatchesOpen ? h('button', {
                      type: 'button',
                      className: 'f10-mini-btn f10-mini-btn--start',
                      onClick: () => {
                        if (pausedLoc.sourceFile?.relativePath) {
                          void openSourceFile(project, pausedLoc.sourceFile.moduleName || '', pausedLoc.sourceFile.relativePath, pausedLoc.line || 0)
                        } else {
                          void openSourceLocation(project, pausedLoc.className, dbg.frames?.[0]?.file || '', pausedLoc.line || 0)
                        }
                      },
                    }, `跳回暂停行 (:${pausedLoc.line})`) : null)),
                renderJavaDiag(),
                sourceLoading ? h('div', { style: { padding: '16px', color: 'var(--f10-faint)' } }, '正在读取源码…')
                  : (!openSource ? h('div', { style: { padding: '24px 28px', color: 'var(--f10-faint)', fontSize: '12.5px', lineHeight: 1.9 } },
                    h('div', { style: { fontWeight: 700, color: 'var(--f10-ink)', marginBottom: '6px' } }, '二级沉浸式源码断点工作区：'),
                    h('div', null, '1. 左侧已切换为本工程源码树，可按「模块 → 包 → 类」展开，或直接输入类名全工程搜索；'),
                    h('div', null, '2. 点击代码左侧的行号栏打红点设断点（支持启动前预设；按 Ctrl+F 可快速页内定位方法）；代码区可直接编辑，修改后点「保存」写回，热编译后生效。'),
                    h('div', null, '3. 点顶部「启动调试」并访问接口触发断点后，下方调试抽屉自动展开；'),
                    h('div', null, '4. 暂停时可左右对照调用栈与变量、直接表达式求值，支持快捷键 F7(步入) / F8(跳过) / F9(继续)。'))
                    : (openSource.notFound ? h('div', { style: { padding: '18px', color: 'var(--f10-warn)', fontSize: '12.5px' } },
                      `当前暂停在 ${openSource.fqcn} (${openSource.file || ''})，未在本工程及其关联源码模块中找到对应 .java 文件（可能位于第三方 JAR 包中），请点击顶部「跳出 / 跳过」或展开下方调用栈选择本工程栈帧。`)
                      : h('div', { ref: dbgCodeRef, className: 'f10-dbg-code f10-dbg-code--edit' },
                        h('div', { className: 'f10-dbg-gutter-col' },
                          h('div', { className: 'f10-dbg-gutter-inner', style: { transform: `translateY(${-srcScroll.top}px)` } },
                          srcDraftLines.map((_, idx) => {
                            const lineNo = idx + 1
                            const hasBp = bpByClassLine.has(`${openSource.fqcn}:${lineNo}`)
                            const isPausedLine = pausedMatchesOpen && pausedLoc?.line === lineNo
                            const errMsgs = errorLineMap ? errorLineMap.get(lineNo) : null
                            return h('div', {
                              key: lineNo,
                              className: 'f10-dbg-gutter-row'
                                + (hasBp ? ' f10-dbg-gutter-row--bp' : '')
                                + (isPausedLine ? ' f10-dbg-gutter-row--paused' : '')
                                + (errMsgs ? ' f10-dbg-gutter-row--err' : ''),
                              title: errMsgs
                                ? `第 ${lineNo} 行编译错误：${errMsgs.join('；')}`
                                : (hasBp ? `点击取消第 ${lineNo} 行断点` : `点击在第 ${lineNo} 行设置断点`),
                              onClick: () => toggleLineBreakpoint(lineNo),
                            },
                            h('span', { className: 'f10-dbg-bp-dot' }),
                            isPausedLine ? '▶' : '',
                            String(lineNo))
                          }))),
                        h('div', { className: 'f10-dbg-code-main' },
                          h('div', {
                            className: 'f10-dbg-highlight',
                            style: { transform: `translate(${-srcScroll.left}px, ${-srcScroll.top}px)` },
                          },
                          srcDraftLines.map((lineText, idx) => {
                            const lineNo = idx + 1
                            const hasBp = bpByClassLine.has(`${openSource.fqcn}:${lineNo}`)
                            const isPausedLine = pausedMatchesOpen && pausedLoc?.line === lineNo
                            const isFindLine = Boolean(activeFindLine && activeFindLine === lineNo)
                            const errMsgs = errorLineMap ? errorLineMap.get(lineNo) : null
                            const cls = 'f10-dbg-line'
                              + (hasBp ? ' f10-dbg-line--bp' : '')
                              + (isPausedLine ? ' f10-dbg-line--paused' : '')
                              + (isFindLine ? ' f10-dbg-line--find' : '')
                              + (errMsgs ? ' f10-dbg-line--err' : '')
                            return h('div', {
                              key: lineNo,
                              'data-line': lineNo,
                              className: cls,
                              title: errMsgs ? errMsgs.join('\n') : undefined,
                            },
                              h('span', { className: 'f10-dbg-src' }, renderJavaLine(lineText, findNeedle)))
                          })),
                          srcVsbar.total > srcVsbar.page + 4 ? h('div', {
                            className: 'f10-dsb-vsbar',
                            role: 'scrollbar',
                            'aria-orientation': 'vertical',
                            title: '拖动滚动；点击轨道翻页；按住 Ctrl+滚轮整页滚动',
                            onMouseDown: onVsbarMouseDown,
                          }, h('div', { className: 'f10-dsb-vsbar-thumb', style: vsbarThumbStyle() })) : null,
                          h('textarea', {
                            className: 'f10-dbg-edit',
                            ref: editAreaRef,
                            wrap: 'off',
                            spellCheck: false,
                            value: srcDraft,
                            onChange: event => setSrcDraft(event.target.value),
                            onScroll: event => {
                              const target = event.target
                              srcScrollPendingRef.current = { top: target.scrollTop, left: target.scrollLeft }
                              if (srcScrollRafRef.current) return
                              srcScrollRafRef.current = window.requestAnimationFrame(() => {
                                srcScrollRafRef.current = 0
                                const next = srcScrollPendingRef.current
                                srcScrollPendingRef.current = null
                                if (!next) return
                                setSrcScroll(prev => (prev.top === next.top && prev.left === next.left ? prev : next))
                                measureVsbar()
                              })
                            },
                            onKeyDown: event => {
                              if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
                                event.preventDefault()
                                void saveEditedSource()
                              }
                            },
                          })))))),

              h('div', { className: 'f10-dbg-bottom' + (dbgBottomOpen ? '' : ' f10-dbg-bottom--collapsed') },
                h('div', { className: 'f10-dbg-toolhead' },
                  h('div', { className: 'f10-dbg-subtabs', role: 'tablist' },
                    h('button', {
                      type: 'button', role: 'tab', className: 'f10-dbg-subtab',
                      'aria-selected': (dbgBottomOpen && dbgBottomTab === 'debug') ? 'true' : 'false',
                      onClick: () => {
                        if (dbgBottomOpen && dbgBottomTab === 'debug') setDbgBottomOpen(false)
                        else { setDbgBottomTab('debug'); setDbgBottomOpen(true) }
                      },
                    }, '调试器', (dbg.frames || []).length ? h('span', { className: 'f10-badge' }, String(dbg.frames.length)) : null),
                    h('button', {
                      type: 'button', role: 'tab', className: 'f10-dbg-subtab',
                      'aria-selected': (dbgBottomOpen && dbgBottomTab === 'breakpoints') ? 'true' : 'false',
                      onClick: () => {
                        if (dbgBottomOpen && dbgBottomTab === 'breakpoints') setDbgBottomOpen(false)
                        else { setDbgBottomTab('breakpoints'); setDbgBottomOpen(true) }
                      },
                    }, `断点 (${bps.length})`),
                    h('button', {
                      type: 'button', role: 'tab', className: 'f10-dbg-subtab',
                      'aria-selected': (dbgBottomOpen && dbgBottomTab === 'console') ? 'true' : 'false',
                      onClick: () => {
                        if (dbgBottomOpen && dbgBottomTab === 'console') setDbgBottomOpen(false)
                        else { setDbgBottomTab('console'); setDbgBottomOpen(true) }
                      },
                    }, '控制台与快照'),
                    h('button', {
                      type: 'button', role: 'tab', className: 'f10-dbg-subtab',
                      'aria-selected': (dbgBottomOpen && dbgBottomTab === 'mainlog') ? 'true' : 'false',
                      onClick: () => {
                        if (dbgBottomOpen && dbgBottomTab === 'mainlog') setDbgBottomOpen(false)
                        else { setDbgBottomTab('mainlog'); setDbgBottomOpen(true) }
                      },
                      title: `当前 main 进程的运行日志（${thisMainRun?.mainClass || '尚未启动'}），与外层该进程的「运行日志」同源`,
                    }, `运行日志 (${mainLogLines.length})`)),
                  h('div', { className: 'f10-dbg-actions' },
                    appActive && runtime?.debug ? h('button', {
                      type: 'button', className: 'f10-btn f10-btn--sm',
                      disabled: debugBusy,
                      onClick: () => {
                        setDbgBottomOpen(true)
                        setDbgBottomTab('console')
                        setInspectorLogTab('dump')
                        void debugAct('thread-dump', { port: runtime.debugPort || 5005 })
                      },
                      title: '使用 JDK jstack 抓取当前应用所有线程栈快照',
                    }, icon('bolt'), '线程快照') : null,
                    bps.length > 0 ? h('button', {
                      type: 'button', className: 'f10-btn f10-btn--sm',
                      disabled: debugBusy,
                      onClick: () => { void debugAct('clear-breakpoints') },
                    }, icon('trash'), `清空断点 (${bps.length})`) : null,
                    h('button', {
                      type: 'button', className: 'f10-btn f10-btn--sm',
                      onClick: () => { void copyDebugForAi() },
                      title: '复制断点、调用栈、局部变量和线程快照给 AI',
                    }, icon('copy'), '复制现场给 AI'),
                    h('button', {
                      type: 'button', className: 'f10-btn f10-btn--sm',
                      title: dbgBottomOpen ? '收起调试面板，放大代码区域' : '展开调试面板',
                      onClick: () => setDbgBottomOpen(o => !o),
                    }, dbgBottomOpen ? '▼ 收起' : '▲ 展开'))),

                dbgBottomOpen ? h('div', { className: 'f10-dbg-bottom-body' },
                  dbgBottomTab === 'debug' ? h('div', { className: 'f10-dbg-split' },
                    h('div', { className: 'f10-dbg-col' },
                      h('div', { className: 'f10-dbg-col-head' },
                        h('span', null, `调用栈 Frames (${(dbg.frames || []).length})`),
                        dbg.thread ? h('span', null, dbg.thread) : null),
                      h('div', { className: 'f10-dbg-scroll' },
                        (dbg.frames || []).length ? dbg.frames.map((fr, idx) => h('button', {
                          key: idx,
                          type: 'button',
                          className: 'f10-dbg-row-btn',
                          onClick: () => { void openSourceLocation(project, fr.className, fr.file || '', fr.line || 0) },
                          title: `${fr.className}.${fr.method} (${fr.file}:${fr.line})`,
                        },
                        h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                          `[${fr.index}] ${fr.className.split('.').slice(-2).join('.')}.${fr.method}`),
                        h('span', { style: { color: 'var(--f10-faint)', flex: 'none' } }, `:${fr.line}`)))
                          : h('span', { style: { color: 'var(--f10-faint)' } }, dbg.connected ? '未暂停（命中断点后显示调用栈）。' : '尚未挂载调试器。'))),

                    h('div', { className: 'f10-dbg-col' },
                      h('div', { className: 'f10-dbg-col-head' },
                        h('span', null, `局部变量与参数 (${(dbg.locals || []).length})`),
                        h('div', { className: 'f10-input-group', style: { flex: '0 1 280px' } },
                          h('input', {
                            type: 'text',
                            style: { minHeight: '23px', height: '23px', fontSize: '11.5px' },
                            placeholder: dbg.paused ? '表达式求值 (print)，如 user.getId()' : '断点暂停后可求值…',
                            disabled: !dbg.paused || debugBusy,
                            value: evalExprInput,
                            onChange: event => setEvalExprInput(event.target.value),
                            onKeyDown: event => {
                              if (event.key === 'Enter' && evalExprInput.trim()) {
                                void debugAct('eval', { expr: evalExprInput.trim() })
                              }
                            },
                          }),
                          h('button', {
                            type: 'button',
                            className: 'f10-btn f10-btn--sm f10-btn--primary',
                            style: { minHeight: '23px', padding: '1px 10px', whiteSpace: 'nowrap', flex: 'none' },
                            disabled: !dbg.paused || debugBusy || !evalExprInput.trim(),
                            onClick: () => { void debugAct('eval', { expr: evalExprInput.trim() }) },
                          }, '求值'))),
                      h('div', { className: 'f10-dbg-scroll' },
                        evalResult ? h('div', { className: 'f10-dbg-eval-res' }, `${evalResult.expr} = ${evalResult.result}`) : null,
                        dbg.localsWarning ? h('span', { style: { color: 'var(--f10-warn)' } }, dbg.localsWarning) : null,
                        (dbg.locals || []).length ? dbg.locals.map((item, idx) => h('div', { key: idx, className: 'f10-dbg-kv' },
                          h('span', { className: 'f10-dbg-k' }, item.name),
                          h('span', { className: 'f10-dbg-v' }, item.value)))
                          : (!dbg.localsWarning ? h('span', { style: { color: 'var(--f10-faint)' } }, dbg.paused ? '当前栈帧无局部变量。' : '暂停在断点时在此对照显示参数与局部变量。') : null))))
                    : (dbgBottomTab === 'mainlog' ? h('div', { className: 'f10-dbg-scroll f10-dbg-scroll--code', ref: mainLogScrollRef },
                      mainLogLines.length ? mainLogLines.join('\n') : 'main 调试进程尚未启动或暂无日志；启动后这里与外层该进程的「运行日志」一致。')
                      : (dbgBottomTab === 'breakpoints' ? h('div', { className: 'f10-dbg-scroll' },
                      bps.length ? bps.map(bp => h('div', {
                        key: bp.id,
                        style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' },
                      },
                      h('button', {
                        type: 'button',
                        className: 'f10-dbg-row-btn',
                        onClick: () => {
                          if (bp.relativePath) void openSourceFile(project, bp.moduleName || '', bp.relativePath, bp.line)
                          else void openSourceLocation(project, bp.className, '', bp.line)
                        },
                        title: `${bp.className}:${bp.line}`,
                      },
                      h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                        `${bp.className}:${bp.line}`),
                      h('span', {
                        className: 'f10-badge ' + (bp.error ? 'f10-badge--warn' : bp.verified ? 'f10-badge--ok' : ''),
                        title: bp.error || '',
                      }, bp.error ? '失败' : bp.verified ? '已生效' : bp.deferred ? '待类加载' : '待连接')),
                      h('button', {
                        type: 'button',
                        className: 'f10-mini-btn f10-mini-btn--ghost',
                        title: '删除此断点',
                        onClick: () => { void debugAct('remove-breakpoint', { id: bp.id, className: bp.className, line: bp.line }) },
                      }, '×')))
                        : h('span', { style: { color: 'var(--f10-faint)' } }, '暂无断点，点击代码行号添加断点。'))
                      : h('div', { style: { display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 } },
                        h('div', { className: 'f10-dbg-col-head' },
                          h('div', { style: { display: 'flex', gap: '6px' } },
                            h('button', {
                              type: 'button',
                              className: 'f10-mini-btn ' + (inspectorLogTab === 'console' ? 'f10-mini-btn--start' : 'f10-mini-btn--ghost'),
                              onClick: () => setInspectorLogTab('console'),
                            }, 'JDB 输出'),
                            h('button', {
                              type: 'button',
                              className: 'f10-mini-btn ' + (inspectorLogTab === 'dump' ? 'f10-mini-btn--start' : 'f10-mini-btn--ghost'),
                              onClick: () => setInspectorLogTab('dump'),
                            }, '线程快照')),
                          inspectorLogTab === 'console' && (dbg.consoleLines || []).length > 0 ? h('button', {
                            type: 'button', className: 'f10-mini-btn f10-mini-btn--ghost',
                            onClick: () => { void debugAct('clear-console') },
                          }, '清空') : null),
                        h('div', { className: 'f10-dbg-scroll f10-dbg-scroll--code' },
                          inspectorLogTab === 'dump'
                            ? (dbg.lastThreadDump ? `${dbg.lastThreadDump.capturedAt || ''} (PID ${dbg.lastThreadDump.pid || '?'})\n${dbg.lastThreadDump.output || ''}` : '点击上方「线程快照」抓包。')
                            : ((dbg.consoleLines || []).length ? dbg.consoleLines.join('\n') : '等待调试器输出…')))))) : null)))
        } else {
          mainContent = h('div', { className: 'f10-main' },
            showSidebar ? h('div', { className: 'f10-mobile-bar' },
            h('button', {
              type: 'button',
              className: 'f10-btn f10-btn--sm',
              onClick: () => setMobileListOpen(open => !open),
            }, mobileListOpen ? '收起项目列表' : `切换项目 (${assembledFolders.length} · ${activeAppCount} 运行中)`),
            h('button', {
              type: 'button',
              className: 'f10-btn f10-btn--sm',
              onClick: triggerRefresh,
            }, icon('refresh'), '刷新')) : null,

          h('header', { className: 'f10-head' },
            h('div', { className: 'f10-head-row' },
              h('div', { className: 'f10-head-info' },
                h('div', { className: 'f10-head-title' },
                  activeFolderObj ? h('button', {
                    type: 'button',
                    className: 'f10-btn f10-btn--sm',
                    title: '返回所属文件夹全局总览',
                    onClick: () => setViewMode('folder'),
                  }, icon('back'), activeFolderObj.name) : null,
                  h('span', { className: 'f10-badge ' + frameworkBadgeClass(project.framework) }, frameworkLabels[project.framework] || 'F10'),
                  project.framework === 'f9' && project.runMode === 'deploy'
                    ? h('span', { className: 'f10-badge', title: 'war 工程未内置 tomcat7 插件：未启用/未配置外部容器时以内嵌 Tomcat 7 直跑（端口取 pom maven.tomcat.port）；只有开启开关并配置了「F9 外部容器」才打包部署到外部容器运行' }, '部署式')
                    : null,
                  h('h2', null, project.name || project.displayName),
                  project.subPath ? h('span', { className: 'f10-badge' }, project.subPath) : null,
                  h('span', { className: 'f10-status', role: 'status' },
                    h('span', { className: 'f10-dot', 'data-state': appStatus }),
                    states[appStatus] || appStatus),
                  // 访问地址不再展示在标题行（下方 chips 已有「入口」，运行中时右上角有「打开访问 ↗」）
                  null),
                h('div', { className: 'f10-path', title: project.directory }, project.directory)),
              h('div', { className: 'f10-head-actions' },
                appStatus === 'running' && headVisitUrl ? h('a', {
                  className: 'f10-btn f10-btn--success',
                  href: headVisitUrl,
                  target: '_blank',
                  rel: 'noopener noreferrer',
                  title: '在新标签页打开系统访问入口',
                }, icon('external'), '打开访问 ↗') : null,
                isFe && !appActive && (needFrontendInstall || frontendInstalling)
                  ? btn(frontendInstalling ? '安装中…' : `安装依赖 (${project.web?.packageManager || 'pnpm'})`, 'install', frontendInstalling, needFrontendInstall ? 'f10-btn--primary' : '', 'download', '安装前端依赖')
                  : null,
                activeMainRuns.length ? h('div', { className: 'f10-main-dd' },
                  mainDdOpen ? h('div', {
                    style: { position: 'fixed', inset: 0, zIndex: 35 },
                    onClick: () => setMainDdOpen(false),
                  }) : null,
                  h('button', {
                    type: 'button',
                    className: 'f10-btn f10-btn--sm',
                    disabled: busy,
                    title: '查看所有运行中的 main 调试进程',
                    onClick: () => setMainDdOpen(prev => !prev),
                  }, '▶ main 调试中（' + activeMainRuns.length + '）', icon('chevron')),
                  mainDdOpen ? h('div', { className: 'f10-main-dd-menu' },
                    activeMainRuns.map(runItem => h('div', { key: runItem.mainClass, className: 'f10-main-dd-row' },
                      h('span', {
                        className: 'f10-main-dd-name f10-main-jump',
                        title: `${runItem.mainClass || ''} · 点击打开调试窗口并定位该文件`,
                        onClick: () => {
                          suppressRestoreOpenRef.current = '1'
                          if (activeTab !== 'debug') setActiveTab('debug')
                          void openSourceLocation(project, runItem.mainClass || '')
                          setMainDdOpen(false)
                        },
                      },
                      (runItem.mainClass || '').split('.').pop() || 'main'),
                      h('span', { className: 'f10-main-dd-port', title: '调试端口' }, `:${runItem.debugPort || '?'}`),
                      h('button', {
                        type: 'button',
                        className: 'f10-btn f10-btn--sm f10-btn--danger',
                        disabled: runItem.status === 'stopping' || busy,
                        title: `停止 ${runItem.mainClass || ''}（war 工程不受影响）`,
                        onClick: () => void stopMainRun(runItem.mainClass),
                      }, runItem.status === 'stopping' ? '停止中…' : '停止'),
                    )),
                  ) : null,
                ) : null,
                activeMainRuns.length ? h('button', {
                  type: 'button',
                  className: 'f10-btn f10-btn--sm f10-btn--danger',
                  disabled: busy || activeMainRuns.every(runItem => runItem.status === 'stopping'),
                  title: '停止该工程全部 main 调试进程（war 工程不受影响）',
                  onClick: () => void stopMainRun(''),
                }, '停止所有main') : null,
                !appActive ? btn('启动', 'start', frontendInstalling, needFrontendInstall ? '' : 'f10-btn--primary', 'play', isFe ? '启动前端开发服务' : (debugEnabledInput ? '启动后端（已勾选开启断点调试端口，不阻塞启动）' : '启动后端服务')) : null,
                !isFe && !isF9 && appActive && appStatus !== 'stopping'
                  ? btn(runtime?.compiling ? '编译中…' : '热编译', 'hot-compile', Boolean(runtime?.compiling), 'f10-btn--primary', 'bolt', '增量编译后端工程及已引入源码工程的 class，免重启生效')
                  : null,
                !isFe && !isF9 && appActive && appStatus !== 'stopping'
                  && project.hotload?.jarWatchEnabled && project.hotload?.jarWatchPath
                  && (project.hotload?.includedBuilds?.length > 0)
                  ? btn('热部署 JAR', 'hot-deploy-jar', Boolean(runtime?.compiling), '', 'bolt')
                  : null,
                isF9 && appStatus !== 'stopping' && (appActive || activeMainRuns.length > 0) && (runtime?.jrebel || activeMainRuns.some(runItem => runItem.jrebel))
                  ? btn(runtime?.compiling ? '编译中…' : '热编译', 'hot-compile', Boolean(runtime?.compiling), 'f10-btn--primary', 'bolt', '增量编译 class 触发 JRebel 热加载（war 工程 main 调试进程均可）')
                  : null,
                isF9 && appStatus !== 'stopping' && f9Modules.length > 0
                  ? btn(runtime?.compiling ? '同步中…' : '同步模块', 'sync-modules', Boolean(runtime?.compiling), '', 'refresh', '按依赖顺序将关联源码模块 install 到本地 Maven 仓库')
                  : null,
                appActive ? btn('重启', 'restart', appStatus === 'stopping', '', 'restart') : null,
                appActive ? btn('停止', 'stop', appStatus === 'stopping', 'f10-btn--danger', 'stop') : null,
                h('button', {
                  type: 'button',
                  className: 'f10-btn',
                  title: '查看端口占用：谁在监听应用端口/调试端口，可一键结束占用进程',
                  onClick: () => void openPortPanel(),
                }, icon('db'), '端口'),
                !showSidebar ? h('button', {
                  type: 'button',
                  className: 'f10-btn',
                  title: '全局运行环境配置（默认先自动探测，探测不到可手动维护）',
                  onClick: () => openSettingsModal(''),
                }, icon('settings'), '环境',
                (envSummary?.relevantMissingCount > 0)
                  ? h('span', { className: 'f10-badge f10-badge--warn' }, String(envSummary.relevantMissingCount))
                  : null) : null,
                !sessionId ? h('button', {
                  type: 'button',
                  className: 'f10-btn',
                  disabled: busy,
                  title: '从列表移出此应用（不删除本地文件）',
                  onClick: () => void removeApps(project.directory, project.name),
                }, '移出此应用') : null)),

            h('div', { className: 'f10-subbar' },
              !isFe && (!isF9 || (project.profiles || []).length > 0) ? h('div', { className: 'f10-inline-field' },
                h('label', { htmlFor: 'f10-profile-select' }, isF9 ? 'Maven Profile' : '依赖配置'),
                h('select', {
                  id: 'f10-profile-select',
                  'aria-label': isF9 ? 'Maven Profile' : '打包依赖配置',
                  disabled: appActive || busy || pendingSelection,
                  value: displayedProfile,
                  onChange: event => setProfile(event.target.value),
                },
                h('option', { value: '' }, project.defaultProfile ? '默认 · ' + project.defaultProfile : '工程默认配置'),
                (project.profiles || []).map(value => h('option', { key: value, value }, value)))) : null,
              isF9 && f9Modules.length > 0 ? h('label', { className: 'f10-toggle', title: 'war 启动前按依赖拓扑顺序执行关联源码模块的 mvn install -DskipTests（war 打包需要模块 jar 在本地仓库）' },
                h('input', {
                  type: 'checkbox',
                  checked: syncModulesInput,
                  disabled: appActive || busy || pendingSelection,
                  onChange: event => {
                    const checked = event.target.checked
                    setSyncModulesInput(checked)
                    saveF9Prefs(project.directory, { syncModules: checked })
                  },
                }), '启动前同步模块') : null,
              isF9 && f9Modules.length > 0 ? h('label', { className: 'f10-toggle', title: 'main 调试默认直接以各工程 target/classes 启动（不打包）；勾选后改为先 install 模块 jar 到本地仓库再经 exec:java 启动（较慢，模块新增类时才需要）' },
                h('input', {
                  type: 'checkbox',
                  checked: mainSyncInput,
                  disabled: appActive || busy || pendingSelection,
                  onChange: event => {
                    const checked = event.target.checked
                    setMainSyncInput(checked)
                    saveF9Prefs(project.directory, { mainSyncModules: checked })
                  },
                }), 'main 完整同步(install)') : null,
              !isFe ? h('label', {
                className: 'f10-toggle',
                title: appActive
                  ? '已启动，如需切换调试端口开关请点击停止或重启'
                  : '启动时默认开放本地断点调试端口（非阻塞，不卡住启动）；端口被占用时会自动 +1 顺延（最多尝试 10 个），实际端口以启动后的「调试端口」徽章为准',
              },
                h('input', {
                  type: 'checkbox',
                  checked: debugEnabledInput,
                  disabled: appActive || busy || pendingSelection,
                  onChange: event => {
                    const checked = event.target.checked
                    setDebugEnabledInput(checked)
                    saveProjectPref(project.directory, { debugEnabled: checked })
                  },
                }), `开启断点调试 (:${debugPortInput || globalDefaultDebugPort}${appActive ? '' : '，被占用自动顺延'})`) : null,
              h('div', { className: 'f10-chips' },
                h('span', { className: 'f10-chip' }, `端口 :${project.port ?? '?'}`),
                headVisitUrl ? h('span', { className: 'f10-chip' },
                  '入口 ', headVisitUrl,
                  activeCustomPath ? h('span', { className: 'f10-badge f10-badge--accent' }, '自定义') : null) : null,
                !isFe && project.dbSummary?.label ? h('span', { className: 'f10-chip' }, icon('db'), project.dbSummary.label) : null,
                !isFe && !isF9 && project.hotload?.classfileEnabled
                  ? h('span', { className: 'f10-badge ' + (runtime?.hotloadReady ? 'f10-badge--ok' : 'f10-badge--accent') },
                    runtime?.hotloadReady
                      ? ('热加载就绪' + (runtime?.hotloadCount ? ` (${runtime.hotloadCount})` : ''))
                      : '已启用热加载')
                  : null,
                !isFe && !isF9 && (project.hotload?.includedBuilds?.length > 0)
                  ? h('span', {
                    className: 'f10-chip',
                    title: project.hotload.includedBuilds.map(item => item.directory).join('\n'),
                  }, `含 ${project.hotload.includedBuilds.length} 个源码工程 (${project.hotload.includedBuilds.map(item => item.name).join(', ')})`)
                  : null,
                isF9 && f9Modules.length > 0
                  ? h('span', {
                    className: 'f10-chip',
                    title: f9Modules.map((item, idx) => `${idx + 1}. ${item.artifactId} (${item.directory})`).join('\n'),
                  }, `含 ${f9Modules.length} 个源码模块 (${f9Modules.map(item => item.name).join(', ')})`)
                  : null,
                isF9 && (runtime?.jrebel || jrebelInput)
                  ? h('span', { className: 'f10-badge ' + (runtime?.hotloadReady ? 'f10-badge--ok' : 'f10-badge--accent') },
                    runtime?.hotloadReady
                      ? ('JRebel 就绪' + (runtime?.hotloadCount ? ` (${runtime.hotloadCount})` : ''))
                      : '已启用 JRebel')
                  : null,
                isFe ? h('span', { className: 'f10-chip' }, icon('web'), `${project.web?.packageManager || 'pnpm'} · ${project.web?.bundler || 'vite'}`) : null,
                isFe && project.web?.backendServerUrl
                  ? h('span', { className: 'f10-chip' }, `代理 ${project.web.backendServerUrl}`) : null,
                needFrontendInstall && !appActive ? h('span', { className: 'f10-badge f10-badge--warn' }, '未安装依赖') : null,
                proxyBad ? h('span', { className: 'f10-badge f10-badge--warn' }, `同组后端端口为 :${matchedSibPort}`) : null,
                missingF10Gradle ? h('span', { className: 'f10-badge f10-badge--warn' }, '待配置 Gradle') : null,
                missingF9Toolchain ? h('span', { className: 'f10-badge f10-badge--warn' }, '待配置 JDK8 / Maven') : null,
                missingFeLauncher ? h('span', { className: 'f10-badge f10-badge--warn' }, `待配置 ${fePm}`) : null,
                runtime?.debugAddress ? h('button', {
                  type: 'button',
                  className: 'f10-badge ' + (effectiveDebugSummary?.paused ? 'f10-badge--warn' : effectiveDebugSummary?.connected ? 'f10-badge--ok' : 'f10-badge--accent'),
                  style: { cursor: 'pointer' },
                  title: '点击切换到「断点调试」页签',
                  onClick: () => setActiveTab('debug'),
                }, icon('debug'), effectiveDebugSummary?.paused ? `已暂停 :${runtime.debugPort}` : effectiveDebugSummary?.connected ? `已挂载 :${runtime.debugPort}` : `调试端口 :${runtime.debugPort}`) : null)),
            renderStartPhases(),

            runtime?.compileState ? h('div', {
              className: 'f10-notice ' + (
                runtime.compileState.status === 'failed' ? 'f10-notice--error'
                  : runtime.compileState.status === 'ok' ? 'f10-notice--ok' : ''
              ),
            },
            h('span', null, runtime.compileState.message),
            !isFe && !isF9 && appActive && !project.hotload?.classfileEnabled && runtime.compileState.status === 'ok'
              ? h('span', { style: { color: 'var(--f10-warn)', fontSize: '11.5px' } },
                '提示：项目未开启 hotload.dev.classfile.enabled=1，热加载不会自动生效，可在项目配置中开启后重启。') : null) : null,
            runtime?.installState ? h('div', {
              className: 'f10-notice ' + (
                runtime.installState.status === 'failed' ? 'f10-notice--error'
                  : runtime.installState.status === 'ok' ? 'f10-notice--ok' : ''
              ),
            },
            h('span', null, runtime.installState.message),
            runtime.installState.status === 'ok' && !appActive
              ? btn('启动', 'start', false, 'f10-btn--sm f10-btn--primary', 'play') : null) : null,
            runtime?.debugAddress && appStatus === 'waiting-debugger' ? h('div', { className: 'f10-notice' },
              h('span', null, '调试端口正等待调试器连接 ' + runtime.debugAddress),
              h('button', {
                type: 'button',
                className: 'f10-btn f10-btn--sm f10-btn--primary',
                onClick: () => { setActiveTab('debug'); void debugAct('attach') },
              }, icon('debug'), '立即连接内置调试器')) : null,
            effectiveDebugSummary?.paused ? h('div', { className: 'f10-notice f10-notice--ok' },
              h('span', null, `断点已暂停：${effectiveDebugSummary.location?.className || ''}${effectiveDebugSummary.location?.method ? '.' + effectiveDebugSummary.location.method : ''}（第 ${effectiveDebugSummary.location?.line ?? '?'} 行）`),
              activeTab !== 'debug' ? h('button', {
                type: 'button',
                className: 'f10-btn f10-btn--sm f10-btn--primary',
                onClick: () => setActiveTab('debug'),
              }, icon('debug'), '查看变量与单步') : null) : null,
            !isFe && !isF9 && !project.hasBootRunJvmArgs && !appActive ? h('div', { className: 'f10-notice' },
              '工程脚本未识别到 bootRun 的 JVM 参数，请核对 F10 模板配置。') : null,
            missingF10Gradle && !appActive ? h('div', { className: 'f10-notice' },
              h('span', null, '未自动探测到 F10 Gradle 启动脚本（如 gradle21.cmd 或 gradle.bat），请手动维护后启动。'),
              h('button', {
                type: 'button',
                className: 'f10-btn f10-btn--sm f10-btn--primary',
                onClick: () => openSettingsModal('f10.gradleLauncher'),
              }, icon('settings'), '去配置运行环境 →')) : null,
            !missingF10Gradle && missingF10Java && !appActive ? h('div', { className: 'f10-notice' },
              h('span', null, '未探测到 F10 配套 JDK 21 目录（仅影响内置 jdb 断点调试与线程快照；启动不注入 JAVA_HOME）。'),
              h('button', {
                type: 'button',
                className: 'f10-btn f10-btn--sm',
                onClick: () => openSettingsModal('f10.javaHome'),
              }, icon('settings'), '补充 JDK 21')) : null,
            missingF9Toolchain && !appActive ? h('div', { className: 'f10-notice' },
              h('span', null, '未自动检测到完整的 JDK 8 或 Maven 路径，请在全局环境配置或「项目配置」填写后再启动。'),
              h('button', {
                type: 'button',
                className: 'f10-btn f10-btn--sm f10-btn--primary',
                onClick: () => openSettingsModal('f9.javaHome'),
              }, icon('settings'), '去配置运行环境 →')) : null,
            missingFeLauncher && !appActive ? h('div', { className: 'f10-notice' },
              h('span', null, `未在系统 PATH 中探测到前端命令 ${fePm}.cmd，请维护可执行路径。`),
              h('button', {
                type: 'button',
                className: 'f10-btn f10-btn--sm f10-btn--primary',
                onClick: () => openSettingsModal('frontend.' + fePm + 'Bin'),
              }, icon('settings'), '去配置运行环境 →')) : null,
            proxyBad ? h('div', { className: 'f10-notice' },
              h('span', null, `代理提示：当前前端代理指向 ${project.web.backendServerUrl}，同组后端端口为 :${matchedSibPort}，可在「项目配置」一键对齐。`)) : null,
            (actionError || connectionError)
              ? h('div', { role: 'alert', className: 'f10-notice f10-notice--error' },
                h('span', null, actionError || connectionError)) : null,
            runtime?.error
              ? h('div', { role: 'alert', className: 'f10-notice f10-notice--error' },
                h('span', null, '运行错误：' + runtime.error + (needFrontendInstall ? '（检测到缺少前端依赖）' : '')),
                h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } },
                  needFrontendInstall && !appActive
                    ? btn(frontendInstalling ? '安装中…' : '安装依赖', 'install', frontendInstalling, 'f10-btn--sm f10-btn--primary', 'download') : null,
                  activeTab !== 'logs' ? h('button', {
                    type: 'button', className: 'f10-btn f10-btn--sm',
                    onClick: () => setActiveTab('logs'),
                  }, '查看日志') : null)) : null),

          h('div', { className: 'f10-tabs' },
            h('div', { className: 'f10-tab-list', role: 'tablist', 'aria-label': '工作台视图' },
              h('button', {
                type: 'button', role: 'tab', className: 'f10-tab',
                'aria-selected': activeTab === 'logs' ? 'true' : 'false',
                onClick: () => setActiveTab('logs'),
              }, h('span', { className: 'f10-dot', 'data-state': appStatus }), '运行日志'),
              !isFe ? h('button', {
                type: 'button', role: 'tab', className: 'f10-tab',
                'aria-selected': activeTab === 'debug' ? 'true' : 'false',
                onClick: () => setActiveTab('debug'),
              },
              icon('debug'),
              '断点调试',
              effectiveDebugSummary?.paused
                ? h('span', { className: 'f10-badge f10-badge--warn' }, '已暂停')
                : effectiveDebugSummary?.connected
                  ? h('span', { className: 'f10-badge f10-badge--ok' }, '已挂载')
                  : (effectiveDebugSummary?.breakpointCount > 0
                    ? h('span', { className: 'f10-badge' }, String(effectiveDebugSummary.breakpointCount))
                    : null)) : null,
              h('button', {
                type: 'button', role: 'tab', className: 'f10-tab',
                'aria-selected': activeTab === 'config' ? 'true' : 'false',
                onClick: () => setActiveTab('config'),
              }, '项目配置', configDirty ? h('span', { className: 'f10-dirty-dot', title: '有未保存的修改' }) : null),
              h('button', {
                type: 'button', role: 'tab', className: 'f10-tab',
                'aria-selected': activeTab === 'raw' ? 'true' : 'false',
                onClick: () => setActiveTab('raw'),
              }, '配置文件', rawDirty ? h('span', { className: 'f10-dirty-dot', title: '有未保存的修改' }) : null)),
            showSidebar ? h('button', {
              type: 'button',
              className: 'f10-btn f10-btn--sm',
              title: sidebarCollapsed ? '展开左侧工程列表栏' : '收起左侧工程列表栏，给代码/日志更多空间',
              onClick: () => setSidebarCollapsed(c => !c),
            }, icon('panelLeft'), sidebarCollapsed ? '展开工程栏' : '收起工程栏') : null),

          activeTab === 'logs' ? h('div', { className: 'f10-body' },
            h('div', { className: 'f10-log-tools' },
              h('div', { className: 'f10-seg', role: 'group', 'aria-label': '日志来源' },
                [['runtime', `容器日志${runtimeLogLines.length ? ` (${runtimeLogLines.length})` : ''}`],
                  ['main', `main 调试${mainDebugBlocks.length ? ` (${mainDebugBlocks.length})` : ''}`],
                  ['all', '全部']].map(([kind, label]) => h('button', {
                  type: 'button',
                  key: kind,
                  className: 'f10-seg-item',
                  'aria-pressed': logSource === kind ? 'true' : 'false',
                  title: kind === 'runtime'
                    ? '只看运行时（Tomcat/Maven 容器、服务端）输出'
                    : kind === 'main'
                      ? '只看 main 调试进程（Rebel Debug 启动的主类）输出'
                      : '容器日志与 main 调试输出按到达顺序拼接',
                  onClick: () => setLogSource(kind),
                }, label))),
              h('div', { className: 'f10-search f10-log-search' },
                icon('search'),
                h('input', {
                  type: 'search', 'aria-label': '搜索日志', placeholder: '搜索运行日志…',
                  value: search, onChange: event => setSearch(event.target.value),
                })),
              h('label', { className: 'f10-toggle' },
                h('input', { type: 'checkbox', checked: errorsOnly, onChange: event => setErrorsOnly(event.target.checked) }), '只看错误'),
              h('label', { className: 'f10-toggle' },
                h('input', { type: 'checkbox', checked: follow, onChange: event => setFollow(event.target.checked) }), '跟随滚动'),
              h('label', {
                className: 'f10-toggle',
                title: '把连续超过 8 行的异常栈折叠成 3 行 + 汇总行；点击日志里的 at 行可直接跳到对应源码',
              },
                h('input', { type: 'checkbox', checked: collapseStacks, onChange: event => setCollapseStacks(event.target.checked) }), '堆栈折叠'),
              h('button', {
                type: 'button', className: 'f10-btn f10-btn--sm', disabled: !logs.length || busy,
                onClick: () => { void act('clear-logs', { target: isFe ? 'frontend' : 'backend' }) },
              }, icon('trash'), '清空'),
              h('button', {
                type: 'button', className: 'f10-btn f10-btn--sm', disabled: !visibleLogs.length,
                onClick: async () => {
                  try {
                    await navigator.clipboard.writeText(visibleLogs.filter(row => row.kind === 'line').map(row => row.text).join('\n'))
                  } catch { setActionError('无法写入剪贴板，可以选中日志手动复制。') }
                },
              }, icon('copy'), '复制'),
              h('span', { className: 'f10-count' }, `${visibleLogs.length} / ${logs.length} 行`)),
            h('div', { className: 'f10-console', ref: consoleRef, role: 'region', 'aria-label': '运行日志', tabIndex: 0 },
              visibleLogs.length ? logRowNodes : h('span', { className: 'f10-empty' }, logs.length ? '没有匹配的日志。' : '启动后，实时控制台输出会显示在这里。'))) : null,

          activeTab === 'config' ? h('div', { className: 'f10-body f10-body--scroll' },
            h('div', { className: 'f10-cfg-bar' },
              h('span', { style: { fontSize: '12px', color: 'var(--f10-faint)' } },
                configLoading ? '正在读取配置文件…' : (configDirty ? '有未保存的配置修改' : '工程配置按行原地写回源文件（保留原有注释）；访问入口偏好存在本地浏览器')),
              h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
                h('button', {
                  type: 'button', className: 'f10-btn f10-btn--sm', disabled: configLoading || configSaving,
                  onClick: () => { void loadStructuredConfig(project, true) },
                }, icon('refresh'), '重新加载'),
                h('button', {
                  type: 'button', className: 'f10-btn f10-btn--sm f10-btn--primary',
                  disabled: configLoading || configSaving || !configDraft,
                  onClick: () => { void saveConfig() },
                }, icon('save'), configSaving ? '保存中…' : '保存配置'))),

            configNotice ? h('div', {
              className: 'f10-notice ' + (configNotice.type === 'error' ? 'f10-notice--error' : 'f10-notice--ok'),
              role: configNotice.type === 'error' ? 'alert' : 'status',
            },
            h('span', null, configNotice.text),
            configNotice.type === 'ok' && appActive
              ? btn('重启生效', 'restart', appStatus === 'stopping', 'f10-btn--sm', 'restart') : null) : null,

            configDraft && configProject === project.directory ? (() => {
              const cfgIsFe = configDraft.framework === 'frontend'
              const cfgIsF9 = configDraft.framework === 'f9'
              const cards = [
                h('section', { key: 'visit', className: 'f10-cfg-card' },
                  h('div', { className: 'f10-cfg-card-head' },
                    h('span', { className: 'f10-cfg-title' }, icon('external'), '访问入口设置（打开访问 ↗）'),
                    h('span', { className: 'f10-cfg-sub' }, `自动识别：${project.url || '未知'}`)),
                  h('div', { className: 'f10-form-grid' },
                    field('自定义访问路径（留空走自动默认）', h('input', {
                      type: 'text',
                      value: customVisitInput,
                      placeholder: '如 /epoint-web/frame/login 或 http://localhost:8080/...',
                      onChange: event => { setCustomVisitInput(event.target.value); setConfigDirty(true) },
                    })),
                    field('最终跳转地址预览', h('div', { className: 'f10-chip', style: { minHeight: '29px' } }, effectiveUrl || '请先完善端口与上下文路径')))),
              ]

              if (cfgIsFe) {
                const feCfg = configDraft.frontend || {}
                cards.push(h('section', { key: 'fe', className: 'f10-cfg-card' },
                  h('div', { className: 'f10-cfg-card-head' },
                    h('span', { className: 'f10-cfg-title' }, icon('web'), `前端开发服务（${feCfg.packageManager || 'pnpm'} · ${feCfg.bundler || 'vite'}）`),
                    h('button', {
                      type: 'button',
                      className: 'f10-btn f10-btn--sm',
                      disabled: frontendInstalling || appActive,
                      onClick: () => { void act('install', { openLogs: true }) },
                    }, icon('download'), frontendInstalling ? '安装中…' : '重新安装依赖')),
                  h('div', { className: 'f10-form-grid' },
                    field('前端开发端口（本面板偏好）', h('input', {
                      type: 'number', min: 1, max: 65535, value: frontendPortInput,
                      onChange: event => { setFrontendPortInput(event.target.value); setConfigDirty(true) },
                    })),
                    field('启动脚本 / 构建器', h('div', { className: 'f10-chip', style: { minHeight: '29px' } },
                      `${feCfg.packageManager || 'pnpm'} run ${feCfg.devScript || 'dev'} (${feCfg.bundler || 'vite'})`)),
                    field('后端代理地址 (BACKEND_SERVER_URL)', h('div', { className: 'f10-input-group' },
                      h('input', {
                        type: 'text',
                        value: feCfg.backendServerUrl || '',
                        disabled: !feCfg.hasBackendUrlVar,
                        placeholder: feCfg.hasBackendUrlVar ? 'http://localhost:8380' : '未在 vite.config 中定义 BACKEND_SERVER_URL',
                        onChange: event => updateDraft('frontend', 'backendServerUrl', event.target.value),
                      }),
                      feCfg.hasBackendUrlVar && siblingBackend?.port ? h('button', {
                        type: 'button',
                        className: 'f10-btn f10-btn--sm',
                        onClick: () => updateDraft('frontend', 'backendServerUrl', 'http://localhost:' + siblingBackend.port),
                      }, `对齐 :${siblingBackend.port}`) : null), true),
                    field('依赖安装根目录', h('div', { className: 'f10-chip', style: { minHeight: '29px' } },
                      feCfg.installDirectory || project.directory), true))))
                return cards
              }

              const sibFeForBackend = findSiblingFrontendWithVar(project)
              const proxyPreviewUrl = project.frontend?.backendServerUrl || sibFeForBackend?.web?.backendServerUrl || '未设置'
              cards.push(
                h('section', { key: 'jdbc', className: 'f10-cfg-card' },
                  h('div', { className: 'f10-cfg-card-head' },
                    h('span', { className: 'f10-cfg-title' }, icon('db'), '数据库配置（JDBC）'),
                    h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
                      h('span', { className: 'f10-cfg-sub' }, 'src/main/resources/jdbc.properties'),
                      h('button', {
                        type: 'button', className: 'f10-btn f10-btn--sm', disabled: Boolean(dbCheckState?.checking),
                        onClick: () => { void testDb() },
                      }, dbCheckState?.checking ? '探测中…' : '测试连通性'))),
                  dbCheckState && !dbCheckState.checking ? h('div', {
                    className: 'f10-notice ' + (dbCheckState.ok ? 'f10-notice--ok' : 'f10-notice--error'),
                  }, dbCheckState.message + (dbCheckState.latencyMs != null ? `（耗时 ${dbCheckState.latencyMs}ms）` : '')) : null,
                  h('div', { className: 'f10-form-grid' },
                    field('JDBC URL (url)', h('input', {
                      type: 'text', value: configDraft.jdbc.url,
                      placeholder: 'jdbc:mysql://127.0.0.1:3306/f10?...',
                      onChange: event => updateDraft('jdbc', 'url', event.target.value),
                    }), true),
                    field('用户名 (username)', h('input', {
                      type: 'text', value: configDraft.jdbc.username,
                      onChange: event => updateDraft('jdbc', 'username', event.target.value),
                    })),
                    field('密码 (password)', h('div', { className: 'f10-input-group' },
                      h('input', {
                        type: showPassword ? 'text' : 'password',
                        value: configDraft.jdbc.password,
                        onChange: event => updateDraft('jdbc', 'password', event.target.value),
                      }),
                      h('button', {
                        type: 'button', className: 'f10-btn f10-btn--sm',
                        onClick: () => setShowPassword(value => !value),
                      }, icon('eye'), showPassword ? '隐藏' : '显示'))),
                    field('初始连接 (initialSize)', h('input', {
                      type: 'number', min: 0, value: configDraft.jdbc.initialSize,
                      onChange: event => updateDraft('jdbc', 'initialSize', event.target.value),
                    })),
                    field('最小空闲 (minIdle)', h('input', {
                      type: 'number', min: 0, value: configDraft.jdbc.minIdle,
                      onChange: event => updateDraft('jdbc', 'minIdle', event.target.value),
                    })),
                    field('最大连接 (maxActive)', h('input', {
                      type: 'number', min: 0, value: configDraft.jdbc.maxActive,
                      onChange: event => updateDraft('jdbc', 'maxActive', event.target.value),
                    })))),

                cfgIsF9 ? h('section', { key: 'app', className: 'f10-cfg-card' },
                  h('div', { className: 'f10-cfg-card-head' },
                    h('span', { className: 'f10-cfg-title' }, 'Tomcat 容器与应用配置'),
                    h('span', { className: 'f10-cfg-sub' },
                      configDraft.maven?.hasApplicationProps ? 'pom.xml / application.properties' : 'pom.xml (tomcat7-maven-plugin)')),
                  h('div', { className: 'f10-form-grid' },
                    field('Tomcat 端口 (' + (configDraft.maven?.tomcatPortSource === 'plugin' ? 'plugin <port>' : 'maven.tomcat.port') + ')', h('input', {
                      type: 'number', min: 1, max: 65535, value: configDraft.application.port,
                      onChange: event => updateDraft('application', 'port', event.target.value),
                    })),
                    field('访问路径 (' + (configDraft.maven?.tomcatPathSource === 'plugin' ? 'plugin <path>' : 'maven.tomcat.path') + ')', h('input', {
                      type: 'text', value: configDraft.application.contextPath, placeholder: '/epoint-web',
                      onChange: event => updateDraft('application', 'contextPath', event.target.value),
                    })),
                    configDraft.maven?.hasApplicationProps ? field('应用名称 (application.name)', h('input', {
                      type: 'text', value: configDraft.application.name ?? '',
                      onChange: event => updateDraft('application', 'name', event.target.value),
                    })) : null,
                    configDraft.maven?.hasApplicationProps ? field('扩展扫描包 (spring.component-scan.base-packages)', h('input', {
                      type: 'text', value: configDraft.application.scanPackages ?? '', placeholder: 'com.test,com.test2',
                      onChange: event => updateDraft('application', 'scanPackages', event.target.value),
                    })) : null),
                  (configDraft.frontend || sibFeForBackend) ? h('label', { className: 'f10-toggle', style: { marginTop: '2px', color: 'var(--f10-ink)' } },
                    h('input', {
                      type: 'checkbox', checked: syncFrontendProxy,
                      onChange: event => setSyncFrontendProxy(event.target.checked),
                    }),
                    `保存时同步更新同组前端 vite.config 的 BACKEND_SERVER_URL（当前：${proxyPreviewUrl}）`) : null)
                  : h('section', { key: 'app', className: 'f10-cfg-card' },
                    h('div', { className: 'f10-cfg-card-head' },
                      h('span', { className: 'f10-cfg-title' }, '应用与服务代理'),
                      h('span', { className: 'f10-cfg-sub' }, 'src/main/resources/application.properties')),
                    h('div', { className: 'f10-form-grid' },
                      field('服务端口 (server.port)', h('input', {
                        type: 'number', min: 1, max: 65535, value: configDraft.application.port,
                        onChange: event => updateDraft('application', 'port', event.target.value),
                      })),
                      field('访问路径 (context-path)', h('input', {
                        type: 'text', value: configDraft.application.contextPath, placeholder: '/epoint-web',
                        onChange: event => updateDraft('application', 'contextPath', event.target.value),
                      })),
                      field('应用名称 (spring.application.name)', h('input', {
                        type: 'text', value: configDraft.application.name,
                        onChange: event => updateDraft('application', 'name', event.target.value),
                      })),
                      field('Nacos 注册开关', h('select', {
                        value: configDraft.application.nacosEnabled,
                        onChange: event => updateDraft('application', 'nacosEnabled', event.target.value),
                      },
                      h('option', { value: 'false' }, 'false（普通模式）'),
                      h('option', { value: 'true' }, 'true（微服务模式）'),
                      h('option', { value: '' }, '留空'))),
                      field('Nacos 地址 (nacos.config.server)', h('input', {
                        type: 'text', value: configDraft.application.nacosServer, placeholder: '127.0.0.1:8848',
                        onChange: event => updateDraft('application', 'nacosServer', event.target.value),
                      })),
                      field('Nacos 命名空间', h('input', {
                        type: 'text', value: configDraft.application.nacosNamespace,
                        onChange: event => updateDraft('application', 'nacosNamespace', event.target.value),
                      }))),
                    (configDraft.frontend || sibFeForBackend) ? h('label', { className: 'f10-toggle', style: { marginTop: '2px', color: 'var(--f10-ink)' } },
                      h('input', {
                        type: 'checkbox', checked: syncFrontendProxy,
                        onChange: event => setSyncFrontendProxy(event.target.checked),
                      }),
                      `保存时同步更新同组前端 vite.config 的 BACKEND_SERVER_URL（当前：${proxyPreviewUrl}）`) : null),

                h('section', { key: 'frame', className: 'f10-cfg-card' },
                  h('div', { className: 'f10-cfg-card-head' },
                    h('span', { className: 'f10-cfg-title' }, '框架常用参数'),
                    h('span', { className: 'f10-cfg-sub' }, 'src/main/resources/epointframe.properties')),
                  h('div', { className: 'f10-form-grid' },
                    field('Redis 地址 (redisSetting)', h('input', {
                      type: 'text', value: configDraft.frame.redisSetting, placeholder: 'redis://127.0.0.1:6379',
                      onChange: event => updateDraft('frame', 'redisSetting', event.target.value),
                    })),
                    field('启动初始化屏蔽 (epointStartInit)', h('input', {
                      type: 'text', value: configDraft.frame.epointStartInit, placeholder: 'nocache;notask',
                      onChange: event => updateDraft('frame', 'epointStartInit', event.target.value),
                    })),
                    field('工作流缓存 (Workflow_Cache_Enable)', h('select', {
                      value: configDraft.frame.workflowCacheEnable,
                      onChange: event => updateDraft('frame', 'workflowCacheEnable', event.target.value),
                    },
                    h('option', { value: '0' }, '0（不缓存，开发推荐）'),
                    h('option', { value: '1' }, '1（开启缓存）'),
                    h('option', { value: '' }, '未设置'))),
                    !cfgIsF9 ? field('ClassFile 热加载', h('select', {
                      value: configDraft.frame.hotloadDevClassfile,
                      onChange: event => updateDraft('frame', 'hotloadDevClassfile', event.target.value),
                    },
                    h('option', { value: '1' }, '1（启用）'),
                    h('option', { value: '0' }, '0（禁用）'),
                    h('option', { value: '' }, '未设置'))) : null,
                    !cfgIsF9 ? field('JAR 自动监听 (jarhotload.watch.enabled)', h('select', {
                      value: configDraft.frame.jarHotloadEnabled ?? '',
                      onChange: event => updateDraft('frame', 'jarHotloadEnabled', event.target.value),
                    },
                    h('option', { value: '1' }, '1（启用）'),
                    h('option', { value: '0' }, '0（禁用）'),
                    h('option', { value: '' }, '未设置'))) : null,
                    !cfgIsF9 ? field('JAR 监听目录 (jarhotload.watch.path)', h('input', {
                      type: 'text', value: configDraft.frame.jarHotloadWatchPath ?? '', placeholder: '填写用于热部署的 JAR 目录',
                      onChange: event => updateDraft('frame', 'jarHotloadWatchPath', event.target.value),
                    })) : null,
                    field('SOA 服务端开关 (enableSoaFlag)', h('select', {
                      value: configDraft.frame.enableSoaFlag,
                      onChange: event => updateDraft('frame', 'enableSoaFlag', event.target.value),
                    },
                    h('option', { value: '1' }, '1（启用）'),
                    h('option', { value: '0' }, '0（关闭）'),
                    h('option', { value: '' }, '未设置'))),
                    field('SOA 地址 (SOAAddress)', h('input', {
                      type: 'text', value: configDraft.frame.soaAddress,
                      onChange: event => updateDraft('frame', 'soaAddress', event.target.value),
                    })))),

                cfgIsF9 ? h('section', { key: 'maven', className: 'f10-cfg-card' },
                  h('div', { className: 'f10-cfg-card-head' },
                    h('span', { className: 'f10-cfg-title' }, 'Maven / JDK 8 工具链与运行配置（单项目覆写）'),
                    h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
                      h('span', { className: 'f10-cfg-sub' }, '留空走全局环境配置或 .devflow/local.json'),
                      h('button', {
                        type: 'button', className: 'f10-btn f10-btn--sm',
                        onClick: () => openSettingsModal('f9.javaHome'),
                      }, icon('settings'), '全局环境配置'))),
                  h('div', { className: 'f10-form-grid' },
                    field('JDK 8 目录 (JAVA_HOME)', h('input', {
                      type: 'text',
                      value: javaHomeInput,
                      placeholder: configDraft.maven?.toolchain?.javaHome || '留空使用全局配置或自动探测',
                      onChange: event => { setJavaHomeInput(event.target.value); setConfigDirty(true) },
                    }), true),
                    field('Maven 可执行文件 (mvn.bat)', h('input', {
                      type: 'text',
                      value: mavenBinInput,
                      placeholder: configDraft.maven?.toolchain?.mavenBin || '留空使用全局配置或自动探测',
                      onChange: event => { setMavenBinInput(event.target.value); setConfigDirty(true) },
                    }), true),
                    field('Maven settings.xml（可选）', h('input', {
                      type: 'text',
                      value: mavenSettingsInput,
                      placeholder: configDraft.maven?.toolchain?.detectedSettings || '自动使用 Maven 默认 conf/settings.xml',
                      onChange: event => { setMavenSettingsInput(event.target.value); setConfigDirty(true) },
                    }), true),
                    field('后端调试端口（本面板偏好）', h('input', {
                      type: 'number', min: 1, max: 65535, value: debugPortInput,
                      onChange: event => { setDebugPortInput(event.target.value); setConfigDirty(true) },
                    })),
                    field('JRebel Agent 文件', h('input', {
                      type: 'text',
                      value: jrebelJarInput,
                      placeholder: configDraft.maven?.toolchain?.jrebelJar || '可填写匹配 JDK 的 DLL 或发行包中的 jrebel.jar',
                      onChange: event => { setJrebelJarInput(event.target.value); setConfigDirty(true) },
                    }))),
                  h('label', { className: 'f10-toggle', style: { marginTop: '2px', color: 'var(--f10-ink)' } },
                    h('input', {
                      type: 'checkbox',
                      checked: jrebelInput,
                      onChange: event => { setJrebelInput(event.target.checked); setConfigDirty(true) },
                    }),
                    `启动时挂载 JRebel 热加载（rebel.xml：${configDraft.maven?.hasRebelXml ? '已生成' : '未检测到'}）`,
                    jrebelInput && !(jrebelJarInput.trim() || configDraft.maven?.toolchain?.jrebelJar)
                      ? h('span', { className: 'f10-env-hint f10-env-hint--warn', style: { marginLeft: '8px' } },
                        '未填写 JRebel Agent 文件，启动会失败：请在上方填写匹配 JDK 的 DLL / jrebel.jar，或在「全局环境配置」维护')
                      : null))
                  : h('section', { key: 'gradle', className: 'f10-cfg-card' },
                    h('div', { className: 'f10-cfg-card-head' },
                      h('span', { className: 'f10-cfg-title' }, '构建与运行端口'),
                      h('span', { className: 'f10-cfg-sub' }, 'gradle.properties / 运行参数')),
                    h('div', { className: 'f10-form-grid' },
                      field('工程默认 packageProfile', h('select', {
                        value: configDraft.gradle.defaultProfile,
                        disabled: !(project.profiles || []).length,
                        onChange: event => updateDraft('gradle', 'defaultProfile', event.target.value),
                      },
                      h('option', { value: '' }, '未指定'),
                      (project.profiles || []).map(value => h('option', { key: value, value }, value)))),
                      field('复合构建白名单 (includeBuilds)', h('input', {
                        type: 'text', value: configDraft.gradle.includeBuilds, placeholder: '逗号分隔同级源码工程名，留空引入全部',
                        onChange: event => updateDraft('gradle', 'includeBuilds', event.target.value),
                      })),
                      field('后端调试端口（本面板偏好）', h('input', {
                        type: 'number', min: 1, max: 65535, value: debugPortInput,
                        onChange: event => { setDebugPortInput(event.target.value); setConfigDirty(true) },
                      })))),
              )
              return cards
            })() : null) : null,

          activeTab === 'raw' ? h('div', { className: 'f10-body', style: { gap: '8px' } },
            h('div', { className: 'f10-cfg-bar' },
              h('div', { className: 'f10-inline-field', style: { flex: '1 1 220px' } },
                h('label', { htmlFor: 'f10-raw-file' }, '配置文件'),
                h('select', {
                  id: 'f10-raw-file',
                  value: rawFileId,
                  disabled: rawLoading || rawSaving,
                  onChange: event => setRawFileId(event.target.value),
                }, configFiles.map(file => h('option', { key: file.id, value: file.id }, `${file.id} · ${file.label}`))),
                currentRawMeta?.sensitive ? h('span', { className: 'f10-badge f10-badge--warn' }, '含凭证') : null),
              h('div', { style: { display: 'flex', gap: '8px' } },
                h('button', {
                  type: 'button', className: 'f10-btn f10-btn--sm', disabled: rawLoading || rawSaving,
                  onClick: () => { void loadRawFile(project, rawFileId, true) },
                }, icon('refresh'), '重新加载'),
                h('button', {
                  type: 'button', className: 'f10-btn f10-btn--sm f10-btn--primary',
                  disabled: rawLoading || rawSaving,
                  onClick: () => { void saveRawConfig() },
                }, icon('save'), rawSaving ? '保存中…' : '保存文件'))),
            rawNotice ? h('div', {
              className: 'f10-notice ' + (rawNotice.type === 'error' ? 'f10-notice--error' : 'f10-notice--ok'),
            }, rawNotice.text) : null,
            h('textarea', {
              className: 'f10-editor',
              'aria-label': '配置文件内容',
              spellCheck: false,
              disabled: rawLoading,
              value: rawLoading ? '正在读取…' : rawContent,
              onChange: event => { setRawContent(event.target.value); setRawNotice(null) },
            })) : null)
        }
      }

      // 模态框渲染（添加文件夹 / 清理与恢复文件夹）
      let modalNode = null
      if (modalMode === 'add') {
        modalNode = h('div', {
          className: 'f10-modal-backdrop',
          onClick: event => { if (event.target === event.currentTarget) setModalMode('') },
        },
        h('div', { className: 'f10-modal', role: 'dialog', 'aria-label': '添加项目文件夹' },
          h('div', { className: 'f10-modal-head' },
            h('h3', null, '添加项目文件夹'),
            h('button', { type: 'button', className: 'f10-btn f10-btn--sm', onClick: () => setModalMode('') }, icon('close'), '关闭')),
          h('div', { className: 'f10-modal-body' },
            field('本地项目文件夹绝对路径', h('input', {
              type: 'text',
              value: addPathInput,
              placeholder: '填写项目文件夹的完整路径',
              onChange: event => { setAddPathInput(event.target.value); setModalError('') },
              onKeyDown: event => { if (event.key === 'Enter') void addFolder() },
            }), true),
            h('div', { style: { fontSize: '12px', color: 'var(--f10-faint)' } },
              '将自动扫描该目录下包含的 F10（Gradle）、F9（Maven/Tomcat7）及配套或独立的 Web 前端工程；若该路径曾被清理隐藏，将直接恢复展示。'),
            modalError ? h('div', { className: 'f10-notice f10-notice--error' }, modalError) : null),
          h('div', { className: 'f10-modal-foot' },
            h('button', { type: 'button', className: 'f10-btn', onClick: () => setModalMode('') }, '取消'),
            h('button', {
              type: 'button',
              className: 'f10-btn f10-btn--primary',
              disabled: modalBusy || !addPathInput.trim(),
              onClick: () => { void addFolder() },
            }, modalBusy ? '扫描中…' : '扫描并加入列表'))))
      } else if (modalMode === 'clean') {
        const selectedCleanPaths = assembledFolders
          .filter(f => f.activeCount === 0 && cleanChecked[normKey(f.path)])
          .map(f => f.path)
        modalNode = h('div', {
          className: 'f10-modal-backdrop',
          onClick: event => { if (event.target === event.currentTarget) setModalMode('') },
        },
        h('div', { className: 'f10-modal', role: 'dialog', 'aria-label': '清理与管理文件夹' },
          h('div', { className: 'f10-modal-head' },
            h('h3', null, '清理与管理文件夹'),
            h('button', { type: 'button', className: 'f10-btn f10-btn--sm', onClick: () => setModalMode('') }, icon('close'), '关闭')),
          h('div', { className: 'f10-modal-body' },
            h('div', { className: 'f10-notice f10-notice--info' },
              '安全提示：清理仅将文件夹移出插件展示列表，不会删除本地磁盘上的任何文件；手动添加的目录移出后直接移除记录。'),
            modalError ? h('div', { className: 'f10-notice f10-notice--error' }, modalError) : null,

            h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } },
              h('strong', { style: { fontSize: '12.5px' } }, `当前列表中的文件夹 (${assembledFolders.length})`),
              h('button', {
                type: 'button',
                className: 'f10-btn f10-btn--sm f10-btn--danger',
                disabled: modalBusy || !selectedCleanPaths.length,
                onClick: () => { void removeFolders(selectedCleanPaths) },
              }, `批量移出选中 (${selectedCleanPaths.length})`)),
            h('div', { className: 'f10-clean-list' },
              assembledFolders.length ? assembledFolders.map(f => {
                const key = normKey(f.path)
                const isAct = f.activeCount > 0
                return h('div', { key: f.path, className: 'f10-clean-row' },
                  h('label', {
                    style: {
                      display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flex: 1,
                      cursor: isAct ? 'not-allowed' : 'pointer', opacity: isAct ? 0.7 : 1,
                    },
                  },
                  h('input', {
                    type: 'checkbox',
                    disabled: isAct,
                    checked: Boolean(!isAct && cleanChecked[key]),
                    onChange: event => setCleanChecked(prev => ({ ...prev, [key]: event.target.checked })),
                  }),
                  h('div', { style: { minWidth: 0, flex: 1 } },
                    h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } },
                      h('strong', { style: { fontSize: '12.5px' } }, f.name),
                      h('span', { className: 'f10-badge' }, `${f.apps.length} 应用`),
                      f.source === 'custom' ? h('span', { className: 'f10-badge f10-badge--accent' }, '手动添加') : null,
                      isAct ? h('span', { className: 'f10-badge f10-badge--ok' }, '运行中 · 需先停止才可移出') : null),
                    h('div', { className: 'f10-path', title: f.path }, f.path))),
                  h('button', {
                    type: 'button',
                    className: 'f10-btn f10-btn--sm f10-btn--danger',
                    disabled: modalBusy || isAct,
                    onClick: () => { void removeFolders(f.path, f.name) },
                  }, '移出'))
              }) : h('div', { className: 'f10-clean-row', style: { color: 'var(--f10-faint)' } }, '当前列表为空。')),

            h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginTop: '4px' } },
              h('strong', { style: { fontSize: '12.5px' } }, `已清理 / 已隐藏的扫描文件夹 (${hiddenFolders.length})`),
              hiddenTotal > 0 ? h('button', {
                type: 'button',
                className: 'f10-btn f10-btn--sm',
                disabled: modalBusy,
                onClick: () => { void restoreFolders('all') },
              }, '全部恢复') : null),
            h('div', { className: 'f10-clean-list' },
              hiddenFolders.length ? hiddenFolders.map(hf => h('div', { key: hf.path, className: 'f10-clean-row' },
                h('div', { style: { minWidth: 0, flex: 1 } },
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } },
                    h('strong', { style: { fontSize: '12.5px' } }, hf.name),
                    h('span', { className: 'f10-badge' }, `${hf.appCount} 应用`)),
                  h('div', { className: 'f10-path', title: hf.path }, hf.path)),
                h('button', {
                  type: 'button',
                  className: 'f10-btn f10-btn--sm f10-btn--primary',
                  disabled: modalBusy,
                  onClick: () => { void restoreFolders(hf.path) },
                }, '恢复'))) : h('div', { className: 'f10-clean-row', style: { color: 'var(--f10-faint)' } }, '暂无已清理的扫描目录。')),

            h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginTop: '4px' } },
              h('strong', { style: { fontSize: '12.5px' } }, `已清理 / 已隐藏的单个应用 (${hiddenApps.length})`)),
            h('div', { className: 'f10-clean-list' },
              hiddenApps.length ? hiddenApps.map(ha => h('div', { key: ha.path, className: 'f10-clean-row' },
                h('div', { style: { minWidth: 0, flex: 1 } },
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } },
                    h('strong', { style: { fontSize: '12.5px' } }, ha.name),
                    h('span', { className: 'f10-badge ' + frameworkBadgeClass(ha.framework) }, frameworkLabels[ha.framework] || 'F10'),
                    ha.groupName ? h('span', { className: 'f10-badge' }, ha.groupName) : null,
                    ha.port ? h('span', { style: { font: '11px Consolas,monospace', color: 'var(--f10-faint)' } }, `:${ha.port}`) : null),
                  h('div', { className: 'f10-path', title: ha.path }, ha.path)),
                h('button', {
                  type: 'button',
                  className: 'f10-btn f10-btn--sm f10-btn--primary',
                  disabled: modalBusy,
                  onClick: () => { void restoreApps(ha.path) },
                }, '恢复'))) : h('div', { className: 'f10-clean-row', style: { color: 'var(--f10-faint)' } }, '暂无已隐藏的单个应用。')))))
      } else if (modalMode === 'ports') {
        modalNode = h('div', {
          className: 'f10-modal-backdrop',
          onClick: event => { if (event.target === event.currentTarget) setModalMode('') },
        },
        h('div', { className: 'f10-modal', role: 'dialog', 'aria-label': '端口占用' },
          h('div', { className: 'f10-modal-head' },
            h('h3', null, '端口占用'),
            h('button', { type: 'button', className: 'f10-btn f10-btn--sm', onClick: () => setModalMode('') }, icon('close'), '关闭')),
          h('div', { className: 'f10-modal-body' },
            portRows.length ? h('div', { className: 'f10-port-list' },
              portRows.map(row => h('div', { key: String(row.port), className: 'f10-port-row' },
                h('div', { className: 'f10-port-main' },
                  h('span', { className: 'f10-port-title' }, `${row.label} :${row.port}`),
                  row.loading
                    ? h('span', { className: 'f10-port-state' }, '查询中…')
                    : row.error
                      ? h('span', { className: 'f10-port-state is-bad' }, row.error)
                      : row.inUse
                        ? h('span', { className: 'f10-port-state is-bad' }, `被占用：${row.name || '未知进程'}（PID ${row.pid}）`)
                        : h('span', { className: 'f10-port-state is-ok' }, '空闲')),
                h('div', { className: 'f10-port-actions' },
                  h('button', {
                    type: 'button', className: 'f10-btn f10-btn--sm',
                    disabled: row.loading,
                    onClick: () => { void queryPortRow(row.port) },
                  }, icon('refresh'), '刷新'),
                  row.inUse && row.pid ? h('button', {
                    type: 'button', className: 'f10-btn f10-btn--sm f10-btn--danger',
                    title: '强制结束该进程（taskkill /T /F），端口会立即释放',
                    onClick: () => { void killPortRow(row) },
                  }, icon('stop'), '结束进程') : null))))
              : h('div', { className: 'f10-empty' }, '没有需要检查的端口'),
            h('div', { style: { fontSize: '12px', color: 'var(--f10-faint)', marginTop: '8px' } },
              '启动时如果端口被占用，插件会自动为调试端口顺延；应用端口被占用则需要先结束占用进程。')),
          h('div', { className: 'f10-modal-foot' },
            h('button', { type: 'button', className: 'f10-btn', onClick: () => setModalMode('') }, '关闭'))))
      } else if (modalMode === 'update-package') {
        const pkgItems = updatePkgItems()
        modalNode = h('div', {
          className: 'f10-modal-backdrop',
          // 打包过程中也允许关闭弹窗（后台打包继续进行，可从总览「打包中...」按钮重新打开）
          onClick: event => { if (event.target === event.currentTarget) setModalMode('') },
        },
        h('div', { className: 'f10-modal', role: 'dialog', 'aria-label': '更新打包' },
          h('div', { className: 'f10-modal-head' },
            h('h3', null, '更新打包（依赖模块 jar + 前台资源）'),
            h('button', { type: 'button', className: 'f10-btn f10-btn--sm', onClick: () => setModalMode('') }, icon('close'), '关闭')),
          h('div', { className: 'f10-modal-body' },
            h('div', { className: 'f10-notice f10-notice--info' },
              '勾选需要打包的依赖模块工程（jingjia_xx.action / jingjia_xx.bizlogic），war 工程本身不打包；',
              '打包完成后模块 jar 与模块自带的 src/main/webapp 前台资源会复制到工作空间的 ',
              h('strong', null, '_docs/更新文档/' + new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })), ' 目录。'),
            modalError ? h('div', { className: 'f10-notice f10-notice--error' }, modalError) : null,
            pkgItems.length ? pkgItems.map(item => h('div', { key: item.app.directory, style: { marginBottom: '10px' } },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' } },
                h('strong', { style: { fontSize: '12.5px' } }, item.app.name),
                h('span', { className: 'f10-badge' }, 'war 工程不打包'),
                h('span', { style: { flex: 1 } }),
                h('button', {
                  type: 'button',
                  className: 'f10-btn f10-btn--sm',
                  disabled: modalBusy,
                  onClick: () => setUpdatePkgChecked(prev => {
                    const next = { ...prev }
                    for (const entry of item.modules) next[entry.mod.directory] = !item.modules.every(e2 => e2.checked)
                    return next
                  }),
                }, item.modules.every(entry => entry.checked) ? '全不选' : '全选')),
              h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px', paddingLeft: '10px' } },
                item.modules.map(entry => h('label', {
                  key: entry.mod.directory,
                  style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', cursor: 'pointer', minWidth: 0 },
                },
                h('input', {
                  type: 'checkbox',
                  disabled: modalBusy,
                  checked: entry.checked,
                  onChange: event => setUpdatePkgChecked(prev => ({ ...prev, [entry.mod.directory]: event.target.checked })),
                }),
                h('span', {
                  style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 },
                  title: entry.mod.directory,
                }, `${entry.mod.name || entry.mod.artifactId}${entry.mod.hasWebapp ? '（含前台资源）' : ''}`))),
              // 可选工程配置文件：按 war 工程名分文件夹导出，避免同名配置覆盖
              (item.app.exportableConfigs || []).length ? h('div', { style: { marginTop: '6px', paddingLeft: '10px' } },
                h('div', { style: { fontSize: '11.5px', color: 'var(--f10-faint)', marginBottom: '2px' } },
                  `工程配置文件（可选，导出到 输出目录/${item.app.name}/）：`),
                h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
                  item.app.exportableConfigs.map(configId => h('label', {
                    key: configId,
                    style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', cursor: 'pointer', minWidth: 0 },
                  },
                  h('input', {
                    type: 'checkbox',
                    disabled: modalBusy,
                    checked: updatePkgChecked[`config:${item.app.directory}:${configId}`] === true,
                    onChange: event => setUpdatePkgChecked(prev => ({ ...prev, [`config:${item.app.directory}:${configId}`]: event.target.checked })),
                  }),
                  h('span', { style: { font: '12px Consolas,monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 } }, configId))))) : null)))
              : h('div', { style: { padding: '10px', color: 'var(--f10-faint)', fontSize: '12px' } },
                '当前文件夹没有带依赖模块的 F9 工程。'),
            pkgPollError ? h('div', { className: 'f10-notice', style: { whiteSpace: 'pre-wrap' } }, pkgPollError) : null,
            updatePkgDiff ? h('div', { className: 'f10-pkg-diff' },
              h('div', { className: 'f10-pkg-diff-head' },
                h('strong', null, `产物对比（本次 ${updatePkgDiff.total || 0} 个）`),
                updatePkgDiff.previousAt
                  ? h('span', { style: { color: 'var(--f10-faint)', fontWeight: 400 } },
                    `与 ${new Date(updatePkgDiff.previousAt).toLocaleString('zh-CN', { hour12: false })} 的上一次打包对比`)
                  : h('span', { style: { color: 'var(--f10-faint)', fontWeight: 400 } }, '首次打包，暂无可对比的历史')),
              (updatePkgDiff.added || []).length ? h('div', { className: 'f10-diff-add' },
                `新增 ${updatePkgDiff.added.length}：` + updatePkgDiff.added.map(item => item.name).join('、')) : null,
              (updatePkgDiff.changed || []).length ? h('div', { className: 'f10-diff-chg' },
                `大小变化 ${updatePkgDiff.changed.length}：` + updatePkgDiff.changed
                  .map(item => `${item.name}（${(item.before / 1024).toFixed(0)}K→${(item.after / 1024).toFixed(0)}K）`).join('、')) : null,
              (updatePkgDiff.removed || []).length ? h('div', { className: 'f10-diff-del' },
                `本次缺失 ${updatePkgDiff.removed.length}：` + updatePkgDiff.removed.map(item => item.name).join('、')) : null,
              !(updatePkgDiff.added || []).length && !(updatePkgDiff.changed || []).length && !(updatePkgDiff.removed || []).length
                ? h('div', { style: { color: 'var(--f10-faint)' } }, '产物列表与上次完全一致') : null) : null,
            updatePkgResult ? h('div', { className: 'f10-notice f10-notice--info', style: { whiteSpace: 'pre-wrap', display: 'flex', alignItems: 'center', gap: '10px', justifyContent: 'space-between', flexWrap: 'wrap' } },
              h('span', { style: { whiteSpace: 'pre-wrap', minWidth: 0 } }, '已完成：\n' + updatePkgResult),
              pkgLastOutput ? h('button', {
                type: 'button',
                className: 'f10-btn f10-btn--sm',
                onClick: () => { void openLocalFolder(pkgLastOutput) },
              }, icon('folder'), '打开目录') : null) : null,
            // 打包失败：直接展开本次 Maven 输出尾部，并提供日志文件路径与复制/打开入口
            updatePkgLog ? h('div', { className: 'f10-pkg-log' },
              h('div', { className: 'f10-pkg-log-head' },
                h('span', { className: 'f10-pkg-log-title' }, '构建输出（失败原因通常在这里）'),
                h('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } },
                  h('button', {
                    type: 'button',
                    className: 'f10-btn f10-btn--sm',
                    onClick: async () => {
                      try { await navigator.clipboard.writeText(updatePkgLog.lines.join('\n')) }
                      catch { setModalError('无法写入剪贴板，可选中文本手动复制。') }
                    },
                  }, icon('copy'), '复制'),
                  updatePkgLog.file ? h('button', {
                    type: 'button',
                    className: 'f10-btn f10-btn--sm',
                    title: updatePkgLog.file,
                    onClick: () => { void openLocalFolder(updatePkgLog.file.replace(/[\\/][^\\/]*$/, '')) },
                  }, icon('folder'), '打开日志目录') : null)),
              updatePkgLog.file
                ? h('div', { className: 'f10-pkg-log-path', title: updatePkgLog.file }, `完整日志：${updatePkgLog.file}`)
                : h('div', { className: 'f10-pkg-log-path' }, '完整日志已写入该工程「运行日志」'),
              h('pre', { className: 'f10-pkg-log-body' },
                updatePkgLog.lines.length ? updatePkgLog.lines.join('\n') : '（未捕获到构建输出，请查看对应工程的「运行日志」）')) : null),
          h('div', { className: 'f10-modal-foot' },
            h('button', { type: 'button', className: 'f10-btn', onClick: () => setModalMode('') }, '取消'),
            h('button', {
              type: 'button',
              className: 'f10-btn f10-btn--primary',
              disabled: modalBusy || !updatePkgSelectedCount,
              onClick: () => { void submitUpdatePackage() },
            }, modalBusy ? '打包中…（见运行日志）' : `打包（${updatePkgSelectedCount} 个模块）`))))
      } else if (modalMode === 'settings') {
        const resMap = envData?.resolved || {}
        const allMissingItems = envSummary?.missingItems || []
        // 旧版 settings.json 没有 enabled 字段，缺省视为启用（与原行为一致）
        const externalEnabled = envDraft?.f9?.external?.enabled !== false
        // 关闭外部容器时，草稿里就不再提示「缺容器目录」（不必等保存后刷新 /state）
        const missingItems = externalEnabled ? allMissingItems : allMissingItems.filter(item => !item.key.startsWith('f9.external.'))
        const missingByKey = new Map(missingItems.map(item => [item.key, item]))

        const renderEnvField = (section, key, label, placeholderHint, { fullWidth = true, required = true } = {}) => {
          const fullKey = `${section}.${key}`
          const keyPath = key.split('.')
          const info = keyPath.length > 1
            ? (resMap[section]?.[keyPath[0]]?.[keyPath[1]] || {})
            : (resMap[section]?.[key] || {})
          const missingEntry = missingByKey.get(fullKey) || null
          const isRelevantMissing = Boolean(missingEntry) && info.status !== 'manual' && info.status !== 'auto'
          const draftVal = keyPath.length > 1
            ? (envDraft?.[section]?.[keyPath[0]]?.[keyPath[1]] ?? '')
            : (envDraft?.[section]?.[key] ?? '')
          const status = info.status || (required || isRelevantMissing ? 'missing' : 'optional-empty')
          // 外部容器关闭时，下面保存的旧路径即使无效也不生效、不阻塞保存：不再显示成红色错误
          const dormantInvalid = status === 'invalid' && !externalEnabled && key.startsWith('external.')

          let badgeText = '未配置（可选）'
          let badgeCls = ''
          if (status === 'manual') {
            badgeText = '已手动指定' + (info.version ? ` · ${info.version}` : '')
            badgeCls = 'f10-badge--accent'
          } else if (status === 'auto') {
            badgeText = '已自动探测' + (info.version ? ` · ${info.version}` : '')
            badgeCls = 'f10-badge--ok'
          } else if (status === 'invalid') {
            badgeText = dormantInvalid ? '已关闭 · 暂不校验' : '路径无效'
            badgeCls = dormantInvalid ? '' : 'f10-badge--warn'
          } else if (isRelevantMissing) {
            badgeText = '当前工程需要 · 未探测到'
            badgeCls = 'f10-badge--warn'
          } else if (status === 'missing') {
            badgeText = required ? '未探测到，请维护' : '未探测到（可选）'
            badgeCls = required ? 'f10-badge--warn' : ''
          }

          const isFocus = envFocusKey === fullKey
          const placeholder = info.detected ? `自动探测：${info.detected}` : placeholderHint
          const appsText = missingEntry?.apps?.length ? missingEntry.apps.slice(0, 3).join('、') + (missingEntry.apps.length > 3 ? ` 等 ${missingEntry.apps.length} 个工程` : '') : ''

          return h('div', {
            key: fullKey,
            'data-env-key': fullKey,
            className: 'f10-field'
              + (fullWidth ? ' f10-field--full' : '')
              + ((isRelevantMissing || status === 'invalid') && !dormantInvalid ? ' f10-env-field--warn' : '')
              + (isFocus ? ' f10-env-field--focus' : ''),
          },
          h('div', { className: 'f10-field-label' },
            h('span', null, label),
            h('span', { className: 'f10-badge ' + badgeCls }, badgeText)),
          h('div', { className: 'f10-input-group' },
            h('input', {
              type: 'text',
              value: draftVal,
              disabled: envLoading || envSaving,
              placeholder,
              onChange: event => updateEnvDraft(section, key, event.target.value),
            }),
            draftVal ? h('button', {
              type: 'button',
              className: 'f10-btn f10-btn--sm',
              disabled: envLoading || envSaving,
              title: '清空手动配置并恢复自动探测',
              onClick: () => updateEnvDraft(section, key, ''),
            }, '恢复探测') : null),
          info.status === 'invalid' && info.message && !dormantInvalid
            ? h('div', { className: 'f10-env-hint f10-env-hint--err' }, info.message)
            : (dormantInvalid
              ? h('div', { className: 'f10-env-hint' }, '外部容器已关闭：该路径暂不校验、不生效，重新开启前请先修正')
              : (isRelevantMissing
                ? h('div', { className: 'f10-env-hint f10-env-hint--warn' },
                  appsText ? `影响工程：${appsText}（请填写可执行文件路径）` : (info.message || '当前工程需要此项，请手动维护'))
                : (draftVal && info.detected
                  ? h('div', { className: 'f10-env-hint' }, `自动探测备用路径：${info.detected}`)
                  : null))))
        }

        const sectionHasIssue = section => {
          if (missingItems.some(m => m.key.startsWith(section + '.'))) return true
          const map = resMap[section] || {}
          return Object.values(map).some(item => item?.status === 'invalid')
        }

        const envCards = [
          {
            id: 'f10',
            hasIssue: sectionHasIssue('f10'),
            node: h('section', {
              key: 'f10',
              className: 'f10-cfg-card' + (sectionHasIssue('f10') ? ' f10-cfg-card--warn' : ''),
            },
            h('div', { className: 'f10-cfg-card-head' },
              h('span', { className: 'f10-cfg-title' }, 'F10 运行与调试环境（Gradle / JDK 21）'),
              h('span', { className: 'f10-cfg-sub' }, '不注入 JAVA_HOME')),
            h('div', { className: 'f10-form-grid' },
              renderEnvField('f10', 'gradleLauncher', 'Gradle 启动脚本 / 命令', '填写脚本路径或 PATH 中的 Gradle 命令', { required: true }),
              renderEnvField('f10', 'javaHome', 'JDK 21 目录（用于内置 jdb / jstack 调试）', '填写包含 bin\\java.exe 的 JDK 21 目录', { required: false }))),
          },
          {
            id: 'f9',
            hasIssue: sectionHasIssue('f9'),
            node: h('section', {
              key: 'f9',
              className: 'f10-cfg-card' + (sectionHasIssue('f9') ? ' f10-cfg-card--warn' : ''),
            },
            h('div', { className: 'f10-cfg-card-head' },
              h('span', { className: 'f10-cfg-title' }, 'F9 运行环境（JDK 8 / Maven / JRebel）'),
              h('span', { className: 'f10-cfg-sub' }, '单项目可在「项目配置」单独覆写')),
            h('div', { className: 'f10-form-grid' },
              renderEnvField('f9', 'javaHome', 'JDK 8 目录 (JAVA_HOME)', '填写包含 bin\\java.exe 的 JDK 8 目录', { required: true }),
              renderEnvField('f9', 'mavenBin', 'Maven 可执行文件 (mvn.bat / mvn.cmd)', '填写脚本路径或 PATH 中的 Maven 命令', { required: true }),
              renderEnvField('f9', 'mavenSettings', '全局 Maven settings.xml（可选）', '留空自动使用 Maven conf/settings.xml', { required: false }),
              renderEnvField('f9', 'jrebelJar', 'JRebel Agent 文件（可选）', '填写匹配 JDK 的 DLL 或发行包中的 jrebel.jar', { required: false }))),
          },
          {
            id: 'f9-external',
            hasIssue: externalEnabled && (missingItems.some(m => m.key.startsWith('f9.external.')) || resMap.f9?.external?.containerHome?.status === 'invalid'),
            node: h('section', {
              key: 'f9-external',
              className: 'f10-cfg-card' + (externalEnabled && missingItems.some(m => m.key.startsWith('f9.external.')) ? ' f10-cfg-card--warn' : ''),
            },
            h('div', { className: 'f10-cfg-card-head' },
              h('span', { className: 'f10-cfg-title' }, 'F9 外部容器（部署式 war 工程）'),
              h('label', {
                className: 'f10-switch',
                title: '开启后：部署式 war 工程会打包并部署到下面配置的 Tomcat / TongWeb 外部容器运行。关闭后：即使下面配置了容器目录也不使用外部容器，改为内嵌 Tomcat 7 直跑，已填写的路径仍会保留。',
              },
                h('input', {
                  type: 'checkbox',
                  role: 'switch',
                  'aria-checked': externalEnabled ? 'true' : 'false',
                  'aria-label': '启用外部容器',
                  checked: externalEnabled,
                  disabled: envLoading || envSaving,
                  onChange: event => updateEnvDraft('f9', 'external.enabled', event.target.checked),
                }),
                h('span', { className: 'f10-switch-track', 'aria-hidden': 'true' }),
                h('span', null, externalEnabled ? '启用外部容器' : '已关闭外部容器'))),
            h('span', { className: 'f10-cfg-sub' },
              externalEnabled
                ? '已启用：填写 Tomcat / TongWeb 目录后，部署式工程打包 war 并部署到该容器运行；目录留空则以内嵌 Tomcat 7 直跑'
                : '已关闭：即使下面填写了容器目录也不使用外部容器，部署式工程改为内嵌 Tomcat 7 直跑；已填写的目录仍保留，未删除'),
            h('div', { className: 'f10-form-grid', style: externalEnabled ? undefined : { opacity: 0.6 } },
              renderEnvField('f9', 'external.containerType', '容器类型', 'tomcat 或 tongweb，留空按容器目录自动识别', { required: false }),
              renderEnvField('f9', 'external.containerHome', '容器安装目录', '填写 Tomcat / TongWeb 安装根目录（含 bin、conf）', { required: false }),
              renderEnvField('f9', 'external.startScript', '启动脚本（可选）', '留空 Tomcat 使用 bin\\catalina.bat；TongWeb 建议手填 start 脚本', { required: false }),
              renderEnvField('f9', 'external.deployDir', '部署目录（可选）', '留空 Tomcat 使用 webapps；TongWeb 使用 applications', { required: false }))),
          },
          {
            id: 'frontend',
            hasIssue: sectionHasIssue('frontend'),
            node: h('section', {
              key: 'frontend',
              className: 'f10-cfg-card' + (sectionHasIssue('frontend') ? ' f10-cfg-card--warn' : ''),
            },
            h('div', { className: 'f10-cfg-card-head' },
              h('span', { className: 'f10-cfg-title' }, 'Web 前端环境（Node 包管理器）'),
              h('span', { className: 'f10-cfg-sub' }, '留空优先自动查找系统 PATH')),
            h('div', { className: 'f10-form-grid' },
              renderEnvField('frontend', 'pnpmBin', 'pnpm 命令 (pnpm.cmd)', '留空从 PATH 探测 pnpm.cmd', { required: false }),
              renderEnvField('frontend', 'npmBin', 'npm 命令 (npm.cmd)', '留空从 PATH 探测 npm.cmd', { required: false }),
              renderEnvField('frontend', 'yarnBin', 'yarn 命令 (yarn.cmd)', '留空从 PATH 探测 yarn.cmd', { required: false }))),
          },
          {
            id: 'defaults',
            hasIssue: false,
            node: h('section', { key: 'defaults', className: 'f10-cfg-card' },
              h('div', { className: 'f10-cfg-card-head' },
                h('span', { className: 'f10-cfg-title' }, '通用默认偏好')),
              h('div', { className: 'f10-form-grid' },
                field('默认断点调试端口', h('input', {
                  type: 'number',
                  min: 1,
                  max: 65535,
                  disabled: envLoading || envSaving,
                  value: envDraft?.defaults?.debugPort ?? 5005,
                  onChange: event => updateEnvDraft('defaults', 'debugPort', event.target.value),
                })))),
          },
          {
            id: 'panel',
            hasIssue: false,
            node: h('section', { key: 'panel', className: 'f10-cfg-card' },
              h('div', { className: 'f10-cfg-card-head' },
                h('span', { className: 'f10-cfg-title' }, '面板行为（本机偏好）'),
                h('span', { className: 'f10-cfg-sub' }, '保存在本机浏览器，不写入工程文件')),
              h('div', { className: 'f10-form-grid' },
                field('工作区自动扫描间隔', h('select', {
                  value: String(scanInterval),
                  disabled: envLoading || envSaving,
                  onChange: event => setScanInterval(Number(event.target.value)),
                  style: {
                    font: 'inherit', fontSize: '12px', padding: '4px 6px', borderRadius: '6px',
                    border: '1px solid var(--f10-line-strong)', background: 'var(--f10-surface)', color: 'var(--f10-ink)',
                  },
                },
                [[60000, '1 分钟'], [300000, '5 分钟'], [600000, '10 分钟'], [0, '仅手动']]
                  .map(([value, label]) => h('option', { key: value, value: String(value) }, label)))),
                field('说明', h('div', { className: 'f10-chip', style: { minHeight: '29px' } },
                  '间隔越长越省 CPU 与磁盘（杀毒软件会扫描这些文件访问）；需要立刻发现新工程时点列表上方的「刷新」')))),
          },
        ]
        // 把当前存在缺失或错误的环境分组卡片置顶，点进弹窗第一眼即可见
        const orderedCards = [
          ...envCards.filter(c => c.hasIssue),
          ...envCards.filter(c => !c.hasIssue),
        ].map(c => c.node)

        modalNode = h('div', {
          className: 'f10-modal-backdrop',
          onClick: event => { if (event.target === event.currentTarget) setModalMode('') },
        },
        h('div', { className: 'f10-modal f10-modal--wide', role: 'dialog', 'aria-label': '全局环境配置' },
          h('div', { className: 'f10-modal-head' },
            h('h3', null, '全局环境配置（默认先探测，探测不到再维护）'),
            h('button', { type: 'button', className: 'f10-btn f10-btn--sm', onClick: () => setModalMode('') }, icon('close'), '关闭')),
          h('div', { className: 'f10-modal-body', ref: envBodyRef },
            missingItems.length > 0 ? h('div', { className: 'f10-env-alert', role: 'status' },
              h('div', { className: 'f10-env-alert-title' },
                h('span', null, `当前工作区有 ${missingItems.length} 项所需运行环境未探测到（已置顶标黄）：`)),
              missingItems.map(item => h('div', { key: item.key, className: 'f10-env-alert-row' },
                h('div', { style: { minWidth: 0, flex: 1 } },
                  h('strong', null, item.label),
                  item.apps?.length ? h('span', { style: { color: 'var(--f10-faint)', marginLeft: '6px' } },
                    `影响工程：${item.apps.slice(0, 3).join('、')}${item.apps.length > 3 ? ` 等 ${item.apps.length} 个` : ''}`) : null),
                h('button', {
                  type: 'button',
                  className: 'f10-btn f10-btn--sm f10-btn--primary',
                  onClick: () => focusEnvField(item.key),
                }, '定位填写'))))
              : (!envLoading && envData ? h('div', { className: 'f10-notice f10-notice--ok' },
                '当前工作区所需本机环境已全部自动探测就绪，留空即可自动使用；如需指定其它版本可在此覆写。') : null),
            h('div', { className: 'f10-notice f10-notice--info' },
              h('span', null, '规则：留空即走本机自动探测；F10 启动直接执行指定脚本，绝不修改或注入系统默认的 JDK 8 JAVA_HOME。' + (envData?.storePath ? ` 配置文件：${envData.storePath}` : ''))),
            envNotice ? h('div', {
              className: 'f10-notice ' + (envNotice.type === 'error' ? 'f10-notice--error' : 'f10-notice--ok'),
              role: envNotice.type === 'error' ? 'alert' : 'status',
            }, envNotice.text) : null,
            envLoading && !envDraft ? h('div', { style: { padding: '16px', color: 'var(--f10-faint)' } }, '正在探测本机环境…')
              : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } }, orderedCards)),
          h('div', { className: 'f10-modal-foot' },
            h('button', {
              type: 'button',
              className: 'f10-btn',
              disabled: envLoading || envSaving,
              onClick: () => { void loadGlobalSettings(true) },
            }, icon('refresh'), envLoading ? '探测中…' : '重新探测'),
            h('button', {
              type: 'button',
              className: 'f10-btn',
              onClick: () => setModalMode(''),
            }, '关闭'),
            h('button', {
              type: 'button',
              className: 'f10-btn f10-btn--primary',
              disabled: envLoading || envSaving || !envDraft,
              onClick: () => { void saveGlobalSettings() },
            }, icon('save'), envSaving ? '校验保存中…' : '保存并生效'))))
      }

      const toastNode = toast && (toast.placement !== 'sidebar' || !visibleSidebar || inDebugMode) ? h('div', { className: 'f10-toast', role: 'status' },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', fontWeight: 700 } },
          h('span', { style: { color: toast.type === 'error' ? 'var(--f10-bad)' : toast.type === 'ok' ? 'var(--f10-ok)' : 'var(--f10-ink)' } }, toast.title),
          h('button', { type: 'button', className: 'f10-mini-btn f10-mini-btn--ghost', onClick: () => setToast(null) }, '×')),
        toast.message ? h('div', { style: { color: 'var(--f10-faint)' } }, toast.message) : null,
        toast.undo ? h('div', { style: { display: 'flex', justifyContent: 'flex-end' } },
          h('button', {
            type: 'button',
            className: 'f10-btn f10-btn--sm f10-btn--primary',
            onClick: () => { void toast.undo() },
          }, '撤销移出')) : null) : null

      return h('section', {
        ref: panelRef,
        className: 'f10-panel' + (sessionId || embedded ? ' f10-panel--embedded' : ''),
        'data-theme': darkTheme ? 'dark' : 'light',
        'aria-label': 'Epoint 运行面板',
      },
        toastNode,
        modalNode,
        h(UpdateNotice, { updates, hasRunningProjects: activeRuns.length > 0 }),
        // 目录树右键菜单挂在面板根节点：脱离侧栏/树容器的 overflow 裁剪
        fsMenu ? renderFsMenu() : null,
        h('div', { className: 'f10-shell' + (visibleSidebar ? '' : ' f10-shell--single') },
          visibleSidebar ? sidebar : null,
          mainContent))
    }

    return {
      inject: ['slots', 'sidebarRight'],
      apply(ctx) {
        const style = document.createElement('style')
        style.textContent = css
        document.head.appendChild(style)
        ctx.effect(() => () => style.remove())

        const updates = createUpdateStore()
        const sidebarRight = ctx.sidebarRight || null
        ctx.effect(() => {
          const controller = new AbortController()
          const refresh = () => { void updates.refresh(controller.signal) }
          refresh()
          const timer = setInterval(refresh, UPDATE_POLL_MS)
          return () => {
            controller.abort()
            clearInterval(timer)
          }
        })

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: 'f10-runner', order: 45, label: () => 'Epoint 运行',
        }, () => h(SidebarIcon, { updates })))
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: 'f10-runner',
        }, () => h(Panel, { updates })))

        ctx.slots.inject('conversation.view', () => ctx.slots.register({
          name: 'conversation.view', id: 'f10-runner', order: 45, label: () => 'Epoint 运行',
        }, props => {
          const sessionId = props?.sessionId || props?.scope?.sessionId || ''
          return h(Panel, { key: sessionId, sessionId, embedded: true, updates, sidebarRight })
        }))
      },
    }
  },
})
