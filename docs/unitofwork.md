# 工作单元

工作单元（Unit of Work）把一次请求内的所有实体变更收集起来，**统一在请求结束前一次性持久化**，保证同一事务、同一时点提交。页面（`public/index.php`）与 API（`public/api.php`）入口的路由闭包默认被 `unit_of_work()` 包裹；`cli` / `sse` 入口不自动包裹。业务代码里没有 `save()`，也不要手动提交。

## 自动包裹

`public/index.php`、`public/api.php` 的 `if_verify(...)` 中，用 `unit_of_work()` 包裹了后续路由动作的执行：

```php
// public/index.php / public/api.php（节选）
if_verify(function ($action, $args) {
    return unit_of_work(function () use ($action, $args) {
        return call_user_func_array($action, $args);
    });
});
```

> 完整实现还包含重定向与响应格式处理，见[控制器](controller.md)。

因此路由闭包内创建/修改实体后：

```php
if_post('/user', function () {
    $user = user::create(input('name'));   // 只是标记「新建」
    $user->age = 18;                        // 标记「已修改」
    return $user;
    // 闭包结束 → unit_of_work 统一 INSERT
});
```

## 核心函数

### unit_of_work

```php
unit_of_work(Closure $action)
```

在单个工作单元中执行闭包：

1. 嵌套检测：同一进程内已处于工作单元中时直接抛 `UNITOFWORK_NESTED`（检测发生在清空本地缓存之前，外层已收集的实体不受影响）；通过后清空本地缓存、清理钩子
2. 执行闭包并收集期间产生的全部实体变更（闭包抛异常时清空缓存后原样重抛）
3. 闭包正常结束 → 依次检查每个实体的 DAO 配置键必须等于当前目标库（`unit_of_work_db_config_key()`），不一致直接抛 `UNITOFWORK_DB_CONFIG_MISMATCH`（整批不提交）；再逐个实体判定变更类型：新建 → INSERT、修改 / 软删除 / 恢复软删除 → UPDATE、物理删除 → DELETE；SQL 顺序即缓存条目顺序
4. 多条写入包在一个 `db_transaction` 中执行（单条则直接执行）；每条写入要求受影响行数为 1，否则抛 `UNITOFWORK_DEFAULT_ERROR`（消息 `data in unit of work is expired`）并整批回滚
5. 成功 → 调用 `if_unit_of_work_executed` 钩子；异常 → 调用 `if_unit_of_work_disturbed` 钩子后重抛

```php
$result = unit_of_work(function () {
    $order = order::create();
    $order->amount = 100;
    return $order;
});
```

> **不要嵌套调用**：同一进程内再次进入 `unit_of_work()` 会在入口直接抛 `UNITOFWORK_NESTED`——页面 / 接口入口已自动包裹，路由闭包及其调用链中不要手动再包；CLI / SSE / 队列任务只在最外层包一次。

### if_unit_of_work_executed

```php
if_unit_of_work_executed($action = null)
```

**成功钩子**的容器 getter / setter：注册一个在工作单元**执行完成且未抛异常**时自动调用的闭包（不要求产生了写入 SQL）。

- 传入闭包 → 注册并返回
- 传入空数组 → 重置为 `null`
- 无参调用 → 返回当前已注册的闭包（未注册返回 `null`）

框架在 `unit_of_work()` 中自动调用该闭包并清理。

```php
if_unit_of_work_executed(function () {
    log_notice('unit of work committed');
});
```

### if_unit_of_work_disturbed

```php
if_unit_of_work_disturbed($action = null)
```

**异常钩子**的容器 getter / setter：注册一个在工作单元**执行期间抛出异常**时调用的闭包（含业务闭包自身抛的异常，不限于提交阶段）。用法与 `if_unit_of_work_executed` 相同；触发时闭包收到一个参数（抛出的异常），随后框架重新抛出该异常。注意捕获范围是 PHP `Exception` 层级，`Error` 不会触发该钩子。

```php
if_unit_of_work_disturbed(function ($ex) {
    log_exception($ex);
});
```

### clean_unit_of_work_delegate

```php
clean_unit_of_work_delegate()
```

清空 `if_unit_of_work_executed` 与 `if_unit_of_work_disturbed` 两个钩子。框架在钩子触发后自动调用。

### unit_of_work_db_config_key

```php
unit_of_work_db_config_key(?string $config_key = null)
```

工作单元数据库配置键的 getter / setter。无参调用返回当前配置键（默认 `'entity'`，与 [DAO](dao.md) 的 `$db_config_key` 对齐）；传入 `$config_key` 设置并返回。

它决定**工作单元提交的目标库**：提交时每个实体的 DAO 配置键都必须与该值一致（`$dao->get_db_config_key() === $config_key`），混入其他库的实体直接抛 `UNITOFWORK_DB_CONFIG_MISMATCH`（消息含实体类名、实体所属库与当前目标库，整批不提交）；用于跨库场景下按库分组提交——把某个库的实体操作放进 `unit_of_work_db_config_key('order_db')` 切换后的工作单元里。

```php
unit_of_work_db_config_key('order_db');
```

## 乐观锁

实体写入 UPDATE 时，SQL 附带版本条件：

```sql
update `user` set `name` = ?, `version` = ?, `update_time` = ?, `delete_time` = ? where `id` = ? and `version` = ?
```

- `version` 写入实体当前值 `+ 1`（应用层算出绑定值）；`update_time` / `delete_time` 随每次 UPDATE 一并刷新
- WHERE 的 `version = :old_version` 确保只有版本未变时才更新；影响行数不为 1（版本被其他请求改过，或行已不存在）→ 抛 `UNITOFWORK_DEFAULT_ERROR`（消息 `data in unit of work is expired`），**本批变更整体回滚**（多条写入在同一事务中）
- 每次 UPDATE 都会递增 `version`，命中行的值必然发生变化，受影响行数校验不会因「新值与旧值相同」而误判为冲突
- 新建实体 INSERT 时版本号写为 `1`，之后的每次更新从该值继续递增；软删除 / 恢复软删除同样生成带 `version` 条件的 UPDATE
- 冲突以结构化错误返回（接口入口返回 `{code: "UNITOFWORK_DEFAULT_ERROR", ...}`），框架不自动重试——冲突方需重新读取最新数据再操作（重试）

因此**依赖乐观锁的业务必须先查出实体再修改**，不要跳过 `find_by_*` 直接更新：

```php
if_put('/user/*', function ($user_id) {
    $user = dao('user')->find_by_id($user_id);   // 带出当前 version
    $user->name = input('name');                  // 提交时 where version = 旧值
    return $user;
});
```

## ID 生成器

### generate_id

```php
generate_id($mark = 'idgenter')
```

基于 Redis 生成全局唯一、单调递增的 ID（ID 生成器，`orm_unitofwork.php`）。`entity::init()` 创建实体时自动调用，因此**主键不依赖 MySQL 自增**，天然支持分布式与提前获得主键。

- `$mark` 决定 Redis 键名（`{mark}_last_id`，走 `idgenter` 中间件），可在 `config/redis.php` 的 `midwares` 中配置不同的生成器实例
- 同一标记下生成的 ID 随 Redis 递增，跨请求唯一；`entity::generate_id()` 以实体类名为标记 → **每张表一套独立序列**；发号走 Redis 原子 `INCR`，多实例并发取号不重复
- `idgenter` 中间件默认与其他缓存共用 `local`，可在 `config/redis.php` 中把 `idgenter` 指向独立的 resource，隔离发号流量

```php
$id = generate_id();               // '7452960075132936193'
$id = user::generate_id();         // 以实体类名为标记，表级独立序列
```

### 分库分表与高并发场景

- **主键不依赖数据库自增**：多个分库 / 分表共用同一 `idgenter` 发号器，同一实体类对应的分片表共用 `{entity}_last_id` 序列，跨库跨表不发重号，也不需要为每个分片配置自增起点与步长
- **写库前已拿到主键**：`entity::init()` 在 SQL 执行前就完成发号，可以提前建立关联、批量写入，或按 ID 计算分片路由
- **顺序递增对写入友好**：ID 整体趋势递增，InnoDB 聚簇索引按主键顺序追加，减少页分裂与随机 I/O
- **存储容量**：主键列约定为 `bigint unsigned`（64 位，容量上限约 1.84×10^19）；Redis `INCR` 的发号上限为 64 位有符号整数（约 9.22×10^18）
- **游标对齐**：导入 / 外部系统直接写库后执行 `entity:restep-last-id`，把发号游标对齐到表内最大 `id`（见下文）

### entity:restep-last-id

**无参数**的 CLI 命令：扫描 `entity` 中间件的全部数据表（跳过迁移表），把每张表的 ID 生成器游标重置为当前表内最大 `id`——下一个生成的 ID 从 `max_id + 1` 开始；空表则删除游标。常用于导入 / 重建数据后让新 ID 不与旧数据冲突。执行时逐表打印表名与重置后的游标值：

```bash
php public/cli.php entity:restep-last-id
```

## 设计要点

- **不调用 save()**：实体修改只是标记，持久化统一由工作单元完成
- **多条写入包在一个 `db_transaction`**：提交阶段产生的多条 SQL 同进同退，单条则直接执行
- **`delete()` / `restore()` 只是标记**：软删除与恢复都不立即执行 SQL，提交时由工作单元生成 UPDATE（写入 / 清空 `delete_time`）
- **尚未提交的新实体**：`delete()` 后提交走的是 INSERT（`delete_time` 不落库，落库为 NULL）；`force_delete()` 不产生任何 SQL（本来就没落库）
- **不要嵌套**：同一进程内再次进入直接抛 `UNITOFWORK_NESTED`——页面 / 接口入口已自动包裹，路由闭包及其调用链中不要再手动包，CLI / SSE / 队列任务只在最外层包一次
- **跨库实体必须分组**：一个工作单元只提交 `unit_of_work_db_config_key()` 对应库的实体，混入其他库的实体直接抛 `UNITOFWORK_DB_CONFIG_MISMATCH`
