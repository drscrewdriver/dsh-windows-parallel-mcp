/**
 * dsh-windows-parallel-mcp 浏览器半（ModuleLoader 工厂，id 必须等于 npm 包名）。
 *
 * 设置卡内容：能力说明 + enabled 只读回显。
 * 本插件是纯 host-side 工具（提供 MCP 并行注入能力），浏览器面仅做状态展示，
 * 不读写任何配置表单。双席位：settings.section（顶层导航）+ plugins.bundle.config（详情页）。
 */
window.__ModuleLoader__.load({
  id: 'dsh-windows-parallel-mcp',
  factory: function (require) {
    var React = require('react');
    var h = React.createElement;

    // ── 设置卡 ──────────────────────────────────────────────────────────────────
    var CARD_STYLE = '.wpm-card{font-size:13px;line-height:1.6;color:inherit}' +
      '.wpm-card h3{margin:0 0 6px;font-size:15px;font-weight:600}' +
      '.wpm-card-desc{opacity:.8;margin-bottom:10px}' +
      '.wpm-card-status{display:inline-flex;align-items:center;gap:6px;font-size:12px;padding:3px 10px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2,currentColor);opacity:.75}' +
      '.wpm-card-status .dot{width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-success,#4caf50)}';

    function injectStyle() {
      if (typeof document === 'undefined') return;
      if (document.getElementById('wpm-card-style')) return;
      var s = document.createElement('style');
      s.id = 'wpm-card-style';
      s.textContent = CARD_STYLE;
      document.head.appendChild(s);
    }

    function SettingsCard() {
      React.useEffect(function () { injectStyle(); }, []);
      return h('div', { className: 'wpm-card' },
        h('h3', null, 'Windows Parallel MCP'),
        h('p', { className: 'wpm-card-desc' },
          'Provides parallel keyboard/mouse injection and window control via a persistent PowerShell worker. ' +
          'Tools are registered automatically when the host detects a Windows environment.'
        ),
        h('span', { className: 'wpm-card-status' },
          h('span', { className: 'dot' }),
          'enabled (host-side, read-only)'
        )
      );
    }

    // ── 模块导出 ────────────────────────────────────────────────────────────────
    var module = { exports: {} };
    var exports = module.exports;
    exports.name = 'dsh-windows-parallel-mcp-client';
    exports.inject = ['slots'];
    exports.apply = function (ctx) {
      try {
        if (typeof ctx.slots.inject === 'function' && typeof ctx.slots.register === 'function') {
          // 顶层设置节
          ctx.slots.inject('settings.section', function () {
            return ctx.slots.register({
              name: 'settings.section',
              id: 'dsh-windows-parallel-mcp',
              order: 80,
              priority: 5,
              label: function () { return 'Windows Parallel MCP'; },
              inject: function () { return {}; },
            }, SettingsCard);
          });
          // bundle 详情页配置卡
          try {
            ctx.slots.inject('plugins.bundle.config', function () {
              return ctx.slots.register({
                name: 'plugins.bundle.config',
                key: 'dsh-windows-parallel-mcp',
                inject: function () { return {}; },
              }, SettingsCard);
            });
          } catch (_e) {
            console.warn('[dsh-windows-parallel-mcp] plugins.bundle.config 席位不可用：', _e);
          }
        }
      } catch (e) {
        console.warn('[dsh-windows-parallel-mcp] settings.section 注册失败：', e);
      }
    };
    return exports;
  },
});
