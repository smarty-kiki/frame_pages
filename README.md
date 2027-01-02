# frame_pages

`php-vibe-coding-frame`（[核心库](https://github.com/smarty-kiki/php-vibe-coding-frame)）的官方网站与在线文档源码，由 docsify 托管在 [php-frame.cn](https://php-frame.cn/)。

- `docs/index.html`：官网首页（产品介绍、核心优势、框架对比、架构与快速开始），样式在 `docs/landing.css`，脚本在 `docs/landing.js`
- `docs/docs.html`：文档中心（docsify 应用），读取 `docs/` 下的 Markdown 文档与 `docs/sidebar.md`

如果需要本地编程，请确保本地安装了 `node` 和 `npm`，在本地执行如下命令安装 `docsify`

```shell
npm i docsify-cli -g
```

安装完成后，在项目根目录下执行以下命令即可在 [本地](http://localhost:3000) 预览和调试本文档

```shell
docsify serve docs
```

- 官网首页：`http://localhost:3000/`
- 文档中心：`http://localhost:3000/docs.html#/intro`

新增或调整文档后，同步更新 `docs/sidebar.md`；文档中的链接使用相对路径（如 `entity.md`），docsify 会转换为站内路由。

## SEO 与文档预渲染

- `docs/robots.txt`、`docs/sitemap.xml`：抓取入口与站点地图
- `docs/pages/*.html`：由 `docs/*.md` 预渲染的静态文档页（每篇文档一个独立 URL，供搜索引擎收录；链接已由 `.md` 改写为 `.html`）
- 修改 `docs/*.md` 或 `docs/sidebar.md` 后，重新生成静态页与 sitemap：

```shell
npm install
npm run build:docs-seo
```

- 生产环境由 Caddy 静态托管 `docs/`（见 `config/frame_pages.Caddyfile`，推送后由 `tool/after_push.sh` 软链配置并 reload）；`docsify serve docs` 仅用于本地预览。文档中心依赖的 docsify、Prism 与插件已自托管在 `docs/vendor/`，不依赖外部 CDN。


## 维护者原则

为了协作时大家遵循统一的表达形式，特此在这里列举文档中的一些描述格式：

### 标题级别

* 每个文档自身的名字及说明为一级标题 #
* 文档中内容的大分类为二级标题 ##，视情况而定，如果文档中不需要大分类，请直接跳过二级标题使用更低级别的标题以确保与其他文档层次一致
* 文档中具体的方法标题为三级标题 ###
* 文档中方法的参数、返回值、示例等内容块标题使用五级标题 #####

示例:   

#### 查询
----
```php
array db_query($sql_template, array $binds = [], $config_key = 'default')
```
##### 参数
- sql_template:  
    sql 模版

- binds:  
    数据绑定

- config_key:  
    数据库对应的配置 key  

##### 返回值
返回查询结果的数组

##### 示例
```php
$customer_infos = db_query('select * from customer where age = :age', [
    ':age' => 20,
]);
```

### 描述文字中的中英文数字

描述文字中会涉及到中文英文数字等不同内容的混写，按以下协作规范来写:  

* 中英文数字之间需有英文空格来分割
* 描述文字中涉及到的程序相关的词，如路径、文件名、类名、函数名、变量名等，需用代码块来包裹，代码段需与文字在不同的行，用带语言声明的代码块来包裹

示例：  

领域类一般放在 `domain/entity/` 目录中，内容如:  
```php
class order extends entity
{
    ...
}
```