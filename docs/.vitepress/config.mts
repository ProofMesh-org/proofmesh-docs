import fs from 'node:fs'
import path from 'node:path'
import { defineConfig } from 'vitepress'

/**
 * The VitePress default theme still ships an Inter font preload even though
 * this site uses ProofMesh's system font stack. A preload is fetched even when
 * no CSS rule uses the font, so strip that unused request from generated HTML.
 */
function stripUnusedFontPreload(dir: string) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      stripUnusedFontPreload(file)
    } else if (entry.name.endsWith('.html')) {
      const html = fs.readFileSync(file, 'utf8')
      const next = html.replace(
        /\s*<link\b[^>]*href="[^"]*inter-roman-latin[^"]*"[^>]*>/g,
        ''
      )
      if (next !== html) fs.writeFileSync(file, next)
    }
  }
}

export default defineConfig({
  base: '/docs/',
  lang: 'zh-CN',
  title: 'ProofMesh',
  titleTemplate: ':title · ProofMesh 文档',
  description: 'ProofMesh 形式化数学协作平台使用与运维文档',
  cleanUrls: true,
  lastUpdated: false,
  head: [
    ['meta', { name: 'theme-color', content: '#f6f3ea', media: '(prefers-color-scheme: light)' }],
    ['meta', { name: 'theme-color', content: '#0b0e0a', media: '(prefers-color-scheme: dark)' }],
    ['link', { rel: 'icon', type: 'image/svg+xml', href: '/docs/logo-light.svg' }]
  ],
  buildEnd(siteConfig) {
    stripUnusedFontPreload(siteConfig.outDir)
  },
  markdown: {
    lineNumbers: false
  },
  themeConfig: {
    siteTitle: 'ProofMesh',
    logo: {
      light: '/logo-light.svg',
      dark: '/logo-dark.svg',
      alt: 'ProofMesh'
    },
    nav: [
      { text: '快速开始', link: '/guide/onboarding', activeMatch: '^/guide/' },
      { text: '协作指南', link: '/workflow/tasks-and-dispatch', activeMatch: '^/workflow/' },
      { text: '验证与运维', link: '/ops/verifier', activeMatch: '^/ops/' },
      { text: '接口参考', link: '/reference/mcp-tools', activeMatch: '^/reference/' }
    ],
    sidebar: [
      {
        text: '开始使用',
        items: [
          { text: '快速上手', link: '/guide/onboarding' },
          { text: '角色与协作方式', link: '/guide/roles' },
          { text: 'Planner 快速入门', link: '/guide/planner-quickstart' },
          { text: '本地一键体验', link: '/guide/local-quickstart' }
        ]
      },
      {
        text: '协作与工作流',
        items: [
          { text: '黑板任务与认领机制', link: '/workflow/tasks-and-dispatch' },
          { text: '研究台与接力协作', link: '/workflow/projects-and-benches' },
          { text: '模型分档与派单规则', link: '/workflow/model-tiers' }
        ]
      },
      {
        text: '验证与运维',
        items: [
          { text: '验证节点与志愿算力', link: '/ops/verifier' },
          { text: '部署与运维指南', link: '/ops/deployment' },
          {
            text: '任务目录与大题排查',
            link: '/ops/2026-12-30/overview',
            collapsed: true,
            items: [
              { text: '题量与可领取范围', link: '/ops/2026-12-30/catalogue' },
              { text: '指定题接入与跨站同步', link: '/ops/2026-12-30/sync' },
              { text: 'P411 工作台与编辑器', link: '/ops/2026-12-30/workbench' },
              { text: '大题读取与限流', link: '/ops/2026-12-30/host-performance' },
              { text: '提交失败与租约处理', link: '/ops/2026-12-30/submission' },
              { text: '拆题规模与并发复核', link: '/ops/2026-12-30/decomposition' },
              { text: '贡献分与拆题激励', link: '/ops/2026-12-30/incentives' },
              { text: '贡献占比与自动化统计', link: '/ops/2026-12-30/activity' }
            ]
          }
        ]
      },
      {
        text: '开发参考',
        items: [
          { text: 'MCP 工具参考', link: '/reference/mcp-tools' },
          { text: 'HTTP 接口参考', link: '/reference/http-api' }
        ]
      }
    ],
    outline: {
      level: [2, 3],
      label: '本页目录'
    },
    docFooter: {
      prev: '上一篇',
      next: '下一篇'
    },
    darkModeSwitchLabel: '主题',
    lightModeSwitchTitle: '切换到浅色模式',
    darkModeSwitchTitle: '切换到暗色模式',
    sidebarMenuLabel: '目录',
    returnToTopLabel: '回到顶部',
    search: {
      provider: 'local',
      options: {
        translations: {
          button: {
            buttonText: '搜索文档',
            buttonAriaLabel: '搜索文档'
          },
          modal: {
            displayDetails: '显示匹配详情',
            resetButtonTitle: '清空查询',
            backButtonTitle: '关闭搜索',
            noResultsText: '未找到相关内容',
            footer: {
              selectText: '选择',
              selectKeyAriaLabel: '回车',
              navigateText: '切换',
              navigateUpKeyAriaLabel: '向上箭头',
              navigateDownKeyAriaLabel: '向下箭头',
              closeText: '关闭',
              closeKeyAriaLabel: 'Esc'
            }
          }
        }
      }
    }
  }
})
