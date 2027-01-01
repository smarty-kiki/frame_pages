# 队列

本框架的队列是**先注册、后投递**：任务在进程启动时用 `queue_job()` 注册（声明处理闭包、重试策略、所在 tube），业务代码用 `queue_push()` 按**任务名**投递数据，投递到哪由注册信息决定。底层基于 Beanstalkd（纯 socket 协议实现，不依赖 PHP 扩展）。

## 核心概念

- **任务**（Job）：一段可序列化的数据（通常是 PHP 数组），带上任务名放入队列等待消费
- **Tube**：队列管道，任务按 tube 隔离，worker 监听指定 tube
- **Worker**：常驻进程，`queue:worker` 命令启动，取出任务、执行对应注册闭包、标记完成
- **失败去处**：重试用尽**埋藏**（bury，人工 kick / delete）

业务侧统一写 `tube_key`，真实名称在 `config/queue.php` 里映射——各环境放一份完整的 `config/queue.php` 即可换真实 tube，业务代码不用改。

## 配置

连接参数在 `config/beanstalk.php` 中配置，名称映射在 `config/queue.php`（见[配置](config.md)）：

```php
// config/queue.php
return [
    // tube_key → 真实 tube 名
    'tubes' => [
        'default' => 'default',
    ],
];
```

- `config/beanstalk.php` 配 `host` / `port` / `timeout`
- 连接配置是 `midwares → resources` 模式且固定取 `queue` 中间件，**不暴露 `$config_key` 参数**

### queue_tube

```php
queue_tube($tube_key)
```

`tube_key` → 真实 tube 名；未映射抛 `QUEUE_TUBE_NOT_FOUND`。

## 注册任务

在 `command/queue/queue_job/` 目录下注册任务处理函数，`load.php` 统一引入（`bootstrap.php` 启动时加载，web 与 cli 进程都会注册）。

```php
<?php
// command/queue/queue_job/demo.php

queue_job('demo', function ($data, $id) {
    sleep(1);
    log_module('queue', 'demo successful!');
    return true;
}, 10, [1, 1, 1], 'default');
```

### queue_job

```php
queue_job($job_name, closure $closure, $priority = 10, $retry = [], $tube_key = 'default')
```

**注册任务**：把处理闭包与投递参数存入容器。**不投递任何消息**，只在进程启动时声明；同名任务重复注册会覆盖。

- `$job_name` 任务名，`queue_push()` 按此名投递
- `$closure` 处理闭包，接收 `$data`（投递的数据）与 `$id`（任务 id），返回 `true` 表示成功；返回非真或抛异常视为失败
- `$retry` **重试策略**：延时秒数数组，任务失败时按已失败次数取对应延时后重试；次数超过数组长度后埋藏（bury）
- `$priority` 优先级（数值越小越先执行）
- `$tube_key` 所在 tube 的映射键

### queue_jobs

```php
queue_jobs(?array $jobs = null)
```

任务容器的 getter / setter。无参调用返回全部已注册任务；传入数组则整体替换。

```php
$all = queue_jobs();
// ['demo' => ['closure' => ..., 'retry' => ..., 'tube_key' => 'default']]
```

### queue_job_pickup

```php
queue_job_pickup($job_name)
```

按任务名取回注册信息（闭包、重试策略、映射键）；未注册返回 `null`。

## 投递任务

### queue_push

```php
queue_push($job_name, array $data = [], $delay = 0)
```

按任务名投递一条任务。tube、优先级、重试策略均来自该任务注册时的配置，**不需要（也不能）在此指定**。信封自动携带投递时的 trace 上下文，消费方据此接上同一条链路（见[链路追踪](trace.md)）。

- `$delay` 为延迟执行秒数；返回新建任务在队列中的 id

```php
queue_push('demo', ['to' => 'a@b.com', 'content' => '欢迎']);

// 60 秒后投递
queue_push('demo', ['mobile' => '138...'], 60);
```

## 消费任务

### queue_watch

```php
queue_watch($tube_key = 'default', $memory_limit = 1048576)
```

worker 主循环：无限取任务并执行对应注册闭包。**阻塞等待**，没有任务时在循环里等。

- 闭包返回 `true` → 成功：删除任务
- 返回非真或抛异常 → 失败：按 `retry` 数组取延时重试；次数用尽后埋藏
- 每轮循环前触发 `queue_finish_action` 钩子（用于回收连接资源）
- 内存占用超过 `$memory_limit`（字节）→ 抛 `queue_watch out of memory` 退出（由 supervisor 拉起）
- 收到 `SIGTERM` 信号 → 处理完当前任务后优雅退出
- 取出任务后按信封里的 trace 上下文恢复链路（老信封没有 trace 字段则新起），处理完清理——下一轮不带上一个任务的上下文

```php
queue_watch('default', 1048576 * 128);
```

### queue_job_touch

```php
queue_job_touch()
```

**延长当前任务的 TTR**（Time To Run，投递时固定为 60 秒）：防止长任务因执行超时被 Beanstalkd 重新置为 ready 状态。长任务处理中应定期调用。无参数，作用于当前 worker 正在执行的任务。

```php
queue_job('big_report', function ($data) {
    foreach ($chunks as $chunk) {
        queue_job_touch();   // 每处理一块续一次命
        // 处理...
    }
    return true;
});
```

### queue_finish_action

```php
queue_finish_action(?closure $action = null)
```

注册「每次 worker 循环取任务前」执行的钩子闭包，通常用于连接资源回收。`queue:worker` 命令注册的回调为 `local_cache_delete_all` + `beanstalk_close` + `cache_close` + `db_close`。

### queue_finish_action_trigger

```php
queue_finish_action_trigger()
```

触发该钩子。框架在 worker 每次循环前自动调用。

## 管理

### queue_status

```php
queue_status($tube_key = 'default')
```

返回指定 tube 的统计信息（`stats-tube` 原始输出）：ready / delayed / buried 任务数、total-jobs 等。

```php
$rows = queue_status('default');
```

### queue_pause

```php
queue_pause($tube_key = 'default', $delay = 3600)
```

暂停指定 tube：`$delay` 秒内不向 worker 派发任务。

```php
queue_pause('mail', 3600);   // 暂停邮件队列 1 小时
```

### beanstalk_close

```php
beanstalk_close()
```

关闭 Beanstalkd 连接，释放资源。

## CLI 命令

队列命令由 `public/cli.php` 加载 `command/queue/queue.php`：

```bash
php public/cli.php queue:worker --tube_key=mail --memory_limit=134217728
php public/cli.php queue:status --tube_key=mail
php public/cli.php queue:pause --tube_key=mail --delay=3600
php public/cli.php queue:peek-buried --tube_key=mail
php public/cli.php queue:ready-to-buried --tube_key=mail
php public/cli.php queue:buried-dump --tube_key=mail
php public/cli.php queue:dump-import --file_path=/tmp/queue_buried_flush_tube_mail_xxx.dump
```

- `queue:worker` 启动常驻 worker 消费指定 tube（`--tube_key` 默认 `default`；`--memory_limit` 内存上限字节数，默认 128MB，超过自动退出重启，防内存泄漏）
- `queue:status` 查看 tube 任务分布；`queue:pause` 暂停派发并阻塞等待 `--delay` 秒
- `queue:peek-buried` **交互式**处理 buried 任务：逐条打印任务内容，询问 `kick`（重新投递）或 `delete`（删除）
- `queue:ready-to-buried` 灾难恢复：确认后把 ready 任务持续转为 buried，除非 `ctrl+c` 停止
- `queue:buried-dump` 把 buried 任务逐条导出到 `/tmp/queue_buried_flush_tube_{tube}_{time}.dump`（每行一条 JSON）并从队列删除
- `queue:dump-import` 把 dump 文件逐行重新投递（`queue_push`，任务 id 重新生成）；解析失败的行记入 `{文件}.log`

生产环境由 supervisor 守护 worker：用 `php-vibe-coding-frame_queue_worker.conf`（模板见 `project/config/*/supervisor/`）。开发环境另有 `queue_job_watch`：监视任务注册文件，md5 变化后自动重启 worker。见[环境](environment.md)。
