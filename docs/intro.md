# 定位

一个专为 PHP-FPM 快速开发设计的单层 MVC PHP 框架。无 DI 容器、无注解、无 YAML 路由配置、无 Composer autoload——**路由即闭包，控制器即函数，写完即跑**。

### php-vibe-coding-frame 是什么

`php-vibe-coding-frame` 是一套用于构建 `php` 服务端的单层 MVC 框架，与其他大型框架不同的是，它被设计为扁平直接的代码：依赖通过 `include` 显式加载，配置是 `php` 数组，路由是闭包。不仅易于理解，还获得了很高的执行效率。

如果你已经是有经验的服务端开发者，想知道本框架与 `Laravel` 有哪些区别，请查看[与 Laravel 的差异](diff_other.md)。

## 为什么这个框架对 Vibe Coding 友好

Vibe Coding 的核心是**从想法到代码的路径最短**——没有仪式感，没有概念包袱，所见即所得。这个框架在每个关键路径上都为此设计：

- **零启动成本**：一行 `include` 注册路由，`classmap.sh` 自动生成类映射，Docker 一键启动开发环境。不需要理解 ServiceProvider、Facade、Container binding。
- **意图即结果**：页面入口返回字符串就是 HTML，接口入口返回数组或实体就是 JSON。不需要 `response()->json()`、不需要手动 `json_encode()`。AI 或人——看一眼代码就知道输出是什么。
- **没有魔法**：没有 `__call` 代理、没有 Facade 静态代理、没有注解解析。Ctrl+Click 能追到源码，grep 能找到所有引用。AI 工具的静态分析不会被框架的元编程绕晕。
- **一个文件就是一个功能**：路由、参数校验、业务调用全在一个闭包内，不需要在 Controller → Service → Repository 的调用链中跳转。修改一个功能，改一个文件就够。
- **自动持久化**：`unit_of_work()` 自动包裹页面与 API 入口的路由闭包，创建 Entity、赋属性即可，闭包结束自动写入数据库。不用记 `save()`、`flush()` 调用时机。心智负担趋近于零。
- **数据安全内建**：Entity 声明 `$encrypted` 即可对字段做 AES-256-GCM 加密存储，可同时启用盲索引（HMAC-SHA256）与末四位派生列，支持等值查询、末四位查询与密钥轮换回填（见[字段加密与盲索引](crypt.md)）。

简单说：**框架退后一步，让意图站到前面。**

## 高并发与大数据量生产场景

轻量的框架不等于只能做小项目。精简的是框架自身的复杂度，而大型系统最依赖的并发一致性、分布式主键与 I/O 效率，在这里是默认机制：

- **乐观锁自动生效**：每张表内置 `version` 字段，工作单元提交时自动生成带 `version` 条件的 UPDATE；受影响行数不为 1 即抛出 `UNITOFWORK_DEFAULT_ERROR` 并整批回滚，并发写不会悄悄覆盖。详见[工作单元](unitofwork.md)。
- **分布式 ID 默认适配分库分表**：`entity::init()` 在写库前通过 Redis `INCR` 生成全局唯一 ID，以实体类名为标记，每张表一套独立序列；主键不依赖 MySQL 自增，多库多表不撞号、可提前获知 ID，便于按 ID 规划分片路由。主键列统一为 `bigint unsigned`（64 位）。详见[工作单元](unitofwork.md)。
- **为吞吐设计的数据层**：`read` / `write` / `schema` 库位自动读写分离（事务期间强制走写库）、原生 PDO 预处理绑定、只更新变更列、请求级 Identity Map 与 `relationship_batch_load()` 避免重复查询。详见[数据库](database.md)。
- **低请求开销与水平扩展**：每个请求只加载约 12 个核心文件，无 DI 容器、注解、反射与 Composer autoload；PHP-FPM 进程隔离、无状态，随 worker 与机器水平扩容。
- **削峰、互斥与可观测**：Redis 原子操作与 `singly_run()` / `serially_run()` 分布式锁、Beanstalkd / Kafka 队列、ClickHouse 分析库、W3C Trace Context 全链路追踪与 JSON Lines 日志。见[锁](lock.md)、[队列](queue.md)、[ClickHouse](clickhouse.md)、[链路追踪](trace.md)。

## 设计原则

- **显式优于隐式**：依赖靠 `include`，配置靠 PHP 数组，路由靠闭包。没有"魔法"，所有行为可见。
- **约定优于配置**：Entity 类名即表名、DAO 命名即 `{entity}_dao`、返回数组即 JSON。默认行为覆盖 90% 场景。
- **简单优于灵活**：单一 MVC 层，无中间件栈、无服务容器、无 Provider。够用就好，不设可扩展点。
- **纯函数 + 静态方法**：无类实例化的 DI，无反射，无注解扫描。所有能力通过函数和静态方法暴露。

## 架构概览

本框架通过 `public/` 下的四个入口承接不同场景，**入口决定响应格式**：

```
页面 → web server（nginx / Caddy）/ → PHP-FPM → public/index.php → bootstrap.php（加载 frame/） → 注册错误处理
  → 注册 if_verify（unit_of_work 包裹） → 加载 controller/ → 路由匹配 → HTML 响应

api  → web server /api/* → PHP-FPM → public/api.php → bootstrap.php（加载 frame/）+ frame/php_fpm.php
  → 注册 if_verify（unit_of_work 包裹） → 加载 controller_api/ → 路由匹配 → JSON 响应

cli  → public/cli.php → bootstrap.php（加载 frame/） → 加载 command/ → 命令匹配

sse  → web server /sse/* → PHP-FPM → public/sse.php → bootstrap.php（加载 frame/）+ frame/sse.php
  → 加载 controller_sse/ → 每请求处理一个流
```

核心行为：

- **页面入口**（`controller/`）只出 HTML：闭包返回字符串 → HTML 响应；返回非字符串会被判为编程错误抛 500，提示迁移到 `controller_api/`
- **API 入口**（`controller_api/`）只出 JSON：任意返回值（数组/Entity/标量）统一包装成 `{code, msg, data}` JSON 响应
- **SSE 入口**（`controller_sse/`）流式输出：每个 `yield` 发一个 `data:` 事件，`yield true` 结束流
- **页面与 API 入口的控制器闭包默认包裹在 `unit_of_work()` 中**，实体变更自动提交并处理事务；`cli` / `sse` 入口不自动包裹，需手动调用
- **`$_SERVER['ENV']`** 控制环境（development / test / production），配置按环境整份切换（环境目录有同名文件就整份替换基础配置，不做合并）

## 10 秒看到 Hello World

```bash
git clone git@github.com:smarty-kiki/php-vibe-coding-frame.git my-project && cd my-project
sh project/tool/start_development_server.sh   # 需要 Docker
```

打开浏览器访问 `http://127.0.0.1/`，看到 "hello world" 页面。

> 默认映射 80（HTTP）、3306（MySQL）、12345（chrome_do_action）、12346（call-claude 服务端）端口，可用环境变量 `HTTP_PORT`、`MYSQL_PORT`、`CHROME_DO_ACTION_PORT`、`CHROME_CALL_YOUR_CLAUDE_CODE_PORT` 覆盖，传 `0` 表示不映射该端口（例如 `HTTP_PORT=8001 MYSQL_PORT=0 sh project/tool/start_development_server.sh`）；`HTTP_PORT` 同时以同名环境变量传入容器。

本机要跑自动化测试（Playwright / Chromium / 前端覆盖率）：

```bash
sh project/tool/start_test_server.sh   # 测试 harness 容器，8080 为测试观测口
```

> 容器内是开发配置（`ENV=development`），80、3306 与开发容器相同，两个容器不能同时启动。它只用于在本机跑自动化测试，与下面 `config/test` 的独立测试服务器不是一回事。

单元测试使用 PHPUnit：`phpunit.xml` 定义 `unit` 测试套件（`tests/unit/`），在装有 PHPUnit 的开发容器 / 测试 harness 里于项目根目录执行 `phpunit` 即可，详见[测试](testing.md)。

需要一套独立的测试环境（自己的库、日志目录与队列 worker）：测试环境是**独立服务器**（与生产同构，域名 + TLS），应用侧配置在 `config/test/`，部署侧配置与脚本在 `project/config/test/`、`project/tool/test/`；发布完成后调用 `project/tool/test/after_push.sh`。详见[环境](environment.md)。

## 目录结构

```
.
├── bootstrap.php            # 框架通用加载
├── public/                  # Web 根目录（nginx root）
│   ├── index.php            # 页面入口（HTML）
│   ├── api.php              # API 入口（JSON）
│   ├── cli.php              # CLI 入口
│   └── sse.php              # SSE 入口
├── frame/                   # 框架核心库（ORM、DB、Cache、锁、ClickHouse、Queue、Blade、SSE、日志、链路追踪、字段加密）
├── controller/              # 页面路由定义（闭包，只返回 HTML）
├── controller_api/          # API 路由定义（闭包，路由以 /api/ 开头，只返回 JSON）
├── controller_sse/          # SSE 流式业务逻辑
├── domain/                  # 领域层（Entity + DAO + Knowledge）
├── config/                  # PHP 配置数组 + 各环境整份配置（存在即整份替换，不合并）
├── command/                 # CLI 命令（migrate、clickhouse 迁移、queue、entity、crypt）
├── view/                    # Blade 模板
├── interceptor/             # 拦截器（请求前置/后置逻辑）
├── util/                    # 工具类（外部能力封装：支付、短信、OSS）
├── tests/                   # PHPUnit 单元测试（unit/）与黑盒测试辅助入口（e2e/）
└── project/                 # 部署配置与工具脚本
```

完整说明见[目录结构](directory.md)。
