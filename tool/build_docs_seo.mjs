#!/usr/bin/env node
/**
 * 文档 SEO 预渲染：
 * 把 docs/*.md（以 docs/sidebar.md 为准）渲染为 docs/pages/<name>.html 静态页面，
 * 并生成 docs/sitemap.xml。
 *
 * 背景：docsify 文档中心是 hash 路由 + 运行时渲染（docs.html#/intro），
 * 搜索引擎无法把每篇文档当作独立 URL 收录。预渲染后的静态页面拥有独立 URL、
 * 独立 title/description/canonical，便于被百度/Google 收录。
 *
 * 用法（修改 docs/*.md 或 sidebar.md 后重新执行）：
 *   npm install
 *   npm run build:docs-seo
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { marked } from 'marked';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCS_DIR = path.join(ROOT, 'docs');
const OUT_DIR = path.join(DOCS_DIR, 'pages');
const SITE = 'https://php-frame.cn';
const SITE_NAME = 'php-vibe-coding-frame';
const TODAY = new Date().toISOString().slice(0, 10);
const BAIDU_HM = 'https://hm.baidu.com/hm.js?91c6f5927b87f6a6f6fd7a267d141f1c';

const esc = (s) => String(s)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

/** 解析 sidebar.md：- 分类 / '  - [标题](file.md)' */
function parseSidebar() {
  const src = fs.readFileSync(path.join(DOCS_DIR, 'sidebar.md'), 'utf8');
  const sections = [];
  let current = null;
  for (const line of src.split(/\r?\n/)) {
    const item = line.match(/^\s+-\s+\[([^\]]+)\]\(([^)]+\.md)\)/);
    if (item) {
      if (!current) {
        current = { title: '', items: [] };
        sections.push(current);
      }
      const name = item[2].replace(/\.md$/, '');
      current.items.push({ title: item[1].trim(), name });
      continue;
    }
    const section = line.match(/^-\s+(?!<a)(.+?)\s*$/);
    if (section) {
      current = { title: section[1].trim(), items: [] };
      sections.push(current);
    }
  }
  return sections.filter((s) => s.items.length);
}

function slugify(text) {
  return String(text)
    .replace(/<[^>]+>/g, "")
    .trim()
    .toLowerCase()
    .replace(/[\u2000-\u206F\u2E00-\u2E7F\\'!"#$%&()*+,./:;<=>?@[\]^`{|}~]/g, "")
    .replace(/\s/g, "-");
}

function addHeadingIds(html) {
  return html.replace(/<h([1-6])>([\s\S]*?)<\/h\1>/g, (m, level, inner) => {
    const id = slugify(inner.replace(/<[^>]+>/g, ''));
    return id ? `<h${level} id="${esc(id)}">${inner}</h${level}>` : m;
  });
}

/** 把 markdown 相对链接（xxx.md[#anchor]）改写为静态页链接（xxx.html[#anchor]） */
function rewriteLinks(html) {
  return html.replace(/(<a\s[^>]*?href=")([^"]+)(")/g, (m, pre, href, post) => {
    if (/^(https?:|mailto:|#|\/\/)/.test(href)) return m;
    if (href === 'index.html') return `${pre}../index.html${post}`;
    const md = href.match(/^([a-zA-Z0-9_-]+)\.md(#[^"]*)?$/);
    if (md) return `${pre}${md[1]}.html${md[2] || ''}${post}`;
    return m;
  });
}

function absoluteLinks(html, name) {
  // 顶部导航与页脚由模板生成；正文内没有站内绝对路径需要处理
  return html;
}

/** 取第一段正文做 description */
function makeDescription(md) {
  let inFence = false;
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('```')) { inFence = !inFence; continue; }
    if (inFence || !line) continue;
    if (/^(#|<|\||>|- |\* |\d+\.)/.test(line)) continue;
    const text = line
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*_]/g, '')
      .trim();
    if (text.length >= 10) {
      return text.length > 110 ? text.slice(0, 110) + '…' : text;
    }
  }
  return `${SITE_NAME} 文档`;
}

function sidebarHtml(sections, current) {
  const groups = sections.map((s) => {
    const items = s.items.map((it) => {
      const cur = it.name === current ? ' aria-current="page"' : '';
      return `<li><a href="${it.name}.html"${cur}>${esc(it.title)}</a></li>`;
    }).join('\n        ');
    return `<p class="nav-title">${esc(s.title)}</p>\n      <ul>\n        ${items}\n      </ul>`;
  }).join('\n      ');
  return `<nav class="doc-nav" aria-label="文档目录">
      <p class="nav-home"><a href="../index.html">← 返回官网首页</a></p>
      ${groups}
    </nav>`;
}

function renderPage({ name, title, description, bodyHtml, sections }) {
  const url = `${SITE}/pages/${name}.html`;
  const docsifyUrl = `../docs.html#/${name}`;
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'TechArticle',
    headline: title,
    description,
    inLanguage: 'zh-CN',
    url,
    mainEntityOfPage: url,
    isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: `${SITE}/` },
  };
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(title)} · ${SITE_NAME} 文档</title>
  <meta name="description" content="${esc(description)}">
  <link rel="canonical" href="${url}">
  <meta property="og:type" content="article">
  <meta property="og:title" content="${esc(title)} · ${SITE_NAME} 文档">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:url" content="${url}">
  <meta property="og:site_name" content="${SITE_NAME}">
  <meta property="og:image" content="${SITE}/og-image.png">
  <link rel="icon" href="../favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="seo-pages.css">
  <script type="application/ld+json">${JSON.stringify(ld)}</script>
  <!-- 百度统计 -->
  <script>
    var _hmt = _hmt || [];
    (function() {
      var hm = document.createElement("script");
      hm.src = "${BAIDU_HM}";
      var s = document.getElementsByTagName("script")[0];
      s.parentNode.insertBefore(hm, s);
    })();
  </script>
  <script src="../tongji.js"></script>
</head>
<body>
  <header class="doc-top">
    <div class="doc-top-inner">
      <a class="doc-brand" href="../index.html">php-vibe-coding-frame</a>
      <nav class="doc-top-links" aria-label="站点导航">
        <a href="../index.html">官网首页</a>
        <a href="${docsifyUrl}">文档中心</a>
        <a id="github-link" href="https://github.com/smarty-kiki/php-vibe-coding-frame" target="_blank" rel="noopener">GitHub</a>
      </nav>
    </div>
  </header>
  <div class="doc-layout">
    <aside class="doc-sidebar">
      ${sidebarHtml(sections, name)}
    </aside>
    <main class="markdown-section">
      ${bodyHtml}
    </main>
  </div>
  <footer class="doc-foot">
    <p>${SITE_NAME} 文档 · <a href="../index.html">返回官网首页</a> · <a href="${docsifyUrl}">在文档中心打开本页（带搜索）</a> · MIT License · <a href="https://beian.miit.gov.cn/#/Integrated/index" target="_blank" rel="noopener">粤ICP备18019973号</a></p>
  </footer>
</body>
</html>
`;
}

function main() {
  const sections = parseSidebar();
  const pages = sections.flatMap((s) => s.items);
  if (!pages.length) {
    console.error('sidebar.md 中没有解析到文档条目');
    process.exit(1);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const written = [];
  for (const { title: navTitle, name } of pages) {
    const mdPath = path.join(DOCS_DIR, `${name}.md`);
    if (!fs.existsSync(mdPath)) {
      console.warn(`跳过（文件不存在）：${name}.md`);
      continue;
    }
    const md = fs.readFileSync(mdPath, 'utf8');
    const h1 = (md.match(/^#\s+(.+)$/m) || [])[1];
    const title = h1 ? h1.replace(/[*`]/g, '').trim() : navTitle;
    const description = makeDescription(md);
    let bodyHtml = marked.parse(md, { gfm: true, pedantic: false });
    bodyHtml = addHeadingIds(bodyHtml);
    bodyHtml = rewriteLinks(bodyHtml);
    bodyHtml = absoluteLinks(bodyHtml, name);
    const html = renderPage({ name, title, description, bodyHtml, sections });
    fs.writeFileSync(path.join(OUT_DIR, `${name}.html`), html);
    written.push({ name, title });
  }

  // sitemap.xml
  const urls = [
    { loc: `${SITE}/`, priority: '1.0', changefreq: 'weekly' },
    { loc: `${SITE}/docs.html`, priority: '0.9', changefreq: 'weekly' },
    ...written.map((p) => ({ loc: `${SITE}/pages/${p.name}.html`, priority: '0.7', changefreq: 'monthly' })),
  ];
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url>
    <loc>${u.loc}</loc>
    <lastmod>${TODAY}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`).join('\n')}
</urlset>
`;
  fs.writeFileSync(path.join(DOCS_DIR, 'sitemap.xml'), sitemap);

  console.log(`已生成 ${written.length} 个静态文档页 → docs/pages/`);
  console.log(`已生成 docs/sitemap.xml（${urls.length} 条 URL）`);
}

main();
