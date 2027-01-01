# 与 Laravel 的差异

本框架与 Laravel 走的是完全不同的两条路线：Laravel 是「全功能、约定、容器」的完整生态，本框架是「显式、轻量、纯函数」的单层 MVC。选择本框架意味着放弃 Laravel 的大部分组件，换取更低的启动开销、更直白的代码路径与对 Vibe Coding 更友好的心智模型。

## 关键差异对照

| | php-vibe-coding-frame | Laravel |
|------|------|------|
| 路由 | 闭包直接注册在 `controller/*.php` / `controller_api/*.php` | `routes/web.php` 指向 Controller 类方法 |
| 控制器 | 闭包即控制器 | Controller 类 + 方法 |
| DI | 无，依赖显式 `include` | 服务容器自动注入 |
| ORM | 自定义 ActiveRecord + UoW | Eloquent |
| 字段加密 | Entity `$encrypted` 声明，AES-256-GCM 自动加解密 + 盲索引 / 末四位派生列（`crypt:backfill` 支持密钥轮换回填） | `encrypted` cast（盲索引 / 派生列需自行实现） |
| 测试 | PHPUnit 基础设施（`phpunit.xml` + `tests/unit`）+ e2e 辅助入口 | 内置 PHPUnit / Pest 与完整的测试工具链 |
| 配置 | PHP 数组 + 各环境整份配置（存在即整份替换，不合并） | `.env` + `config/*.php` |
| 模板 | 自实现 Blade（输出 / 控制流 / 包含） | 完整 Blade + 组件系统 |
| 类加载 | class map（`spl_autoload_register`） | Composer PSR-4 |
| 启动方式 | Docker 一键启动 | `php artisan serve` / Sail |
| 适用场景 | 快速原型、API 服务、高并发 / 大数据量生产系统 | 各类全功能 Web 应用，需要成熟生态时优先 |
| 启动开销 | 仅 include ~12 个核心文件 | 启动数百个类，注册数十个 ServiceProvider |
| 内存占用 | 低（无容器、无绑定、无注解缓存） | 较高（容器绑定、facade、事件监听器常驻） |
| 请求延迟 | 毫秒级，无需路由/配置缓存预热 | 生产环境必须靠路由缓存 + 配置缓存 + Octane 优化 |
| 部署形态 | PHP-FPM 原生友好，无需常驻进程 | FPM 下性能一般，生产常需 Octane/Swoole 加持 |
| 分布式主键 | 内置 Redis 全局 ID 生成器 + `bigint unsigned` 主键，适配分库分表 | 默认自增，可换 UUID / ULID，全局有序发号需自行接入 |
| 并发写一致性 | 工作单元自动乐观锁：`version` 条件更新 + 受影响行数校验 + 整批回滚 | Eloquent 未内置乐观锁，需自行实现 `version` 字段与条件更新 |
| 读写分离 | 配置 `read` / `write` / `schema` 库位自动路由，事务强制走写库 | 连接配置原生支持 `read` / `write` 读写分离 |
| 分布式锁 | 内置 `singly_run()` 互斥 / `serially_run()` 排队串行，令牌校验 + TTL 自愈 | `Cache::lock` 原子锁，支持阻塞等待 |
| 异步队列 | Beanstalkd / Kafka 两套内置实现，函数同名切换；Kafka 支持消费组、死信与 lag 观测 | database / Redis / SQS 等驱动 + Horizon；Kafka 需扩展包 |
| 全链路追踪 | 内置 W3C Trace Context，日志 / SQL / Redis / 队列 / 出站 HTTP 同一条链路 | 需接入 OpenTelemetry 或第三方 APM（Telescope 偏开发调试） |
| 大数据分析 | 内置 ClickHouse `ch_*()` 查询 / 批量写入 / `clickhouse:*` 迁移 | 需接入扩展包 |

## 高并发与大数据量场景

轻量不等于只能做小项目。本框架在大型生产系统里同样适用的机制：

- **乐观锁**：每张表内置 `version`，UPDATE 自动附带版本条件，受影响行数不为 1 即抛错并整批回滚，避免并发写覆盖（见[工作单元](unitofwork.md)）
- **分布式 ID**：Redis `INCR` 全局发号，以实体类名为标记每张表独立序列；写库前拿到主键，多库多表不撞号，`bigint unsigned` 主键（64 位）
- **数据层**：`read` / `write` / `schema` 读写分离、原生预处理、只更新变更列、请求级 Identity Map、批量加载避免 N+1（见[数据库](database.md)、[DAO](dao.md)）
- **低开销**：每请求约 12 个核心文件、无 DI 容器 / 注解 / 反射 / Composer autoload，PHP-FPM 无状态水平扩展
- **生产设施**：Redis 原子操作与分布式锁、Beanstalkd / Kafka 队列、ClickHouse 分析库、W3C Trace Context 全链路追踪（见[锁](lock.md)、[队列](queue.md)、[ClickHouse](clickhouse.md)、[链路追踪](trace.md)）

## 对应关系

Laravel 的概念在本框架中的对应实现：

| Laravel | php-vibe-coding-frame |
|------|------|
| `Route::get()` | `if_get()` |
| Controller 方法 | 路由闭包 |
| `Request` 对象 | 全局函数 `input()` / `request_method()` / `uri()` |
| `Response` 对象 | 入口约定的返回值（字符串 → HTML、数组 → JSON） |
| Eloquent Model | `entity` 基类 + `dao` 基类 |
| 事务（DB::transaction） | `unit_of_work()` |
| 中间件 | `interceptor/` 校验函数 + 入口唯一的 `if_verify` 闭包（见[拦截器](interceptor.md)） |
| `.env` | `config/{env()}/{file}.php` 整份配置（存在即整份替换） |
| Composer autoload | `classmap.sh` 生成的 `autoload.php` |
| `php artisan` | `php public/cli.php` |
| Blade 布局继承（`@extends` / `@section` / `@yield`） | `@include('layout/header')` 组合 |
| `Cache` / `Redis` facade | `cache_*()` 函数族（见[缓存](cache.md)） |
| `Queue::push()` | `queue_push()` 投递 + `queue:worker` 消费（Beanstalkd / Kafka 两套，见[队列](queue.md)） |
| `php artisan migrate` | `migrate:*` 命令 + `command/migration/sql` 下的 SQL 文件（见[数据迁移](migrate.md)） |
| `Log::info()` | `log_notice()` / `log_module()`（JSON Lines，见[日志](log.md)） |
| `Cache::lock()` | `singly_run()` / `serially_run()`（见[锁](lock.md)） |
| 无直接对应（靠 Telescope / 第三方包） | 内置链路追踪 `trace_*`（W3C Trace Context，日志 / SQL / 队列 / 出站请求全链路，见[链路追踪](trace.md)） |
| `encrypted` cast（仅加密字段本身） | 字段级加密 + 盲索引 / 末四位派生列（见[字段加密与盲索引](crypt.md)） |
| 无直接对应 | 内置 SSE 流式推送（`sse_route()` + Generator，见[SSE](sse.md)） |
| 需第三方扩展 | 内置 ClickHouse 查询（`ch_*()`）与迁移（`clickhouse:*`，见[ClickHouse](clickhouse.md)） |

## 设计取舍

- **不要的组件**：ServiceProvider、Facade、事件系统、任务调度器、重量级消息系统（自带 Beanstalkd / Kafka 两套轻量队列）、验证器（用 `otherwise` 断言代替）、迁移生成器（用 SQL 文件代替）
- **换来什么**：一个请求只需 `include` 约 12 个核心文件，内存与延迟开销极低，代码路径全部可静态追踪
- **代价**：生态与第三方包很少，复杂场景（如权限、多租户、队列调度）需要自己封装，这正是**纯函数 + 静态方法**的用武之地

## 编码约定差异

```php
// Laravel：类方法 + 依赖注入
class UserController extends Controller
{
    public function show(Request $request, UserService $service)
    {
        return User::find($request->id);
    }
}
```

```php
// php-vibe-coding-frame：闭包 + 全局函数
if_get('/user/*', function ($user_id) {
    return dao('user')->find_by_id($user_id);
});
```

两种方式各有适用场景，本框架的定位是：**快速原型、API 服务，以及需要低请求开销、并发安全写入、分库分表友好主键的高并发 / 大数据量生产系统**——在这些场景下，闭包路由与纯函数能显著降低理解成本与上线时间，内建的并发与数据层机制也让系统上线后扛得住。
