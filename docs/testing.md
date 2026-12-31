# 测试

项目内置 PHPUnit 单元测试基础设施与黑盒测试辅助入口。单元测试覆盖框架核心行为（实体生命周期、DAO 查询口径、工作单元、字段加密、基础函数），黑盒测试辅助入口通过框架自身链路造数，供端到端测试使用。

## 目录与配置文件

```
phpunit.xml                # PHPUnit 配置：unit 测试套件
tests/
├── unit/                  # 单元测试
│   ├── bootstrap.php      # 测试引导
│   ├── DemoTestCase.php   # 测试基类（demo 造数与清理）
│   ├── DemoEntityLifecycleTest.php
│   ├── DemoDaoQueryTest.php
│   ├── UnitOfWorkBehaviourTest.php
│   ├── CryptTest.php
│   └── FrameworkFunctionsTest.php
└── e2e/
    └── entity_demo_write.php   # 黑盒测试辅助入口
```

### phpunit.xml

```xml
<phpunit bootstrap="tests/unit/bootstrap.php"
         colors="true"
         cacheDirectory=".phpunit.cache">
    <testsuites>
        <testsuite name="unit">
            <directory suffix="Test.php">tests/unit</directory>
        </testsuite>
    </testsuites>
</phpunit>
```

### tests/unit/bootstrap.php

单元测试引导：走与 CLI 入口相同的初始化路径（`include bootstrap.php`），但不加载 `command/` 的命令分发。`$_SERVER['ENV']` 取环境变量 `ENV`，未设置时默认 `development`；并显式引入测试基类 `DemoTestCase.php`。

## 运行单元测试

在装有 PHPUnit 的环境（开发容器 / 本机测试 harness）里，于项目根目录执行：

```bash
phpunit
```

`phpunit.xml` 已配置引导文件与 `tests/unit/*Test.php` 测试套件，不需要额外参数。`.phpunit.cache/` 为运行缓存目录（已在 `.gitignore` 中忽略）。

## 测试基类 DemoTestCase

`tests/unit/DemoTestCase.php` 为 demo 实体相关测试提供基类（继承 `PHPUnit\Framework\TestCase`）：

- `setUp()` 生成唯一名称前缀 `[unit-<uniqid>]`，避免用例间数据互相干扰
- `create_demo($suffix = '', $note = 'unit test note')`：在 `unit_of_work()` 内创建一条 demo 记录并登记 id
- `demo_name($suffix = '')`：生成带唯一前缀的测试名称
- `delete_demo($id)`：在 `unit_of_work()` 内对指定 demo 执行软删除
- `fetch_demo($id, $with_deleted = false)`：在空的工作单元里重新查询实体（进入时清空本地缓存，保证读到数据库里的最新值）
- `tearDown()`：在 `unit_of_work()` 内对每个登记 id 的实体执行 `force_delete()` 物理清理——**清理本身也走 entity + unit_of_work，不绕过框架直接写库**；即使没有要清理的数据也进一次 `unit_of_work()`，清掉上一条用例遗留的未提交实体

## 单元测试覆盖

| 测试文件 | 覆盖内容 |
|------|------|
| `DemoEntityLifecycleTest.php` | 实体创建与系统字段初始化、提交（`version = 1`）、更新自增版本、脏检测、软删除、已提交记录恢复、未提交删除的撤销（不产生 SQL）、对未删除实体恢复为空操作、物理删除、新实体 `force_delete` 不产生 SQL、未知字段读写抛错、`null_entity` 语义、JSON 序列化字段 |
| `DemoDaoQueryTest.php` | `find_by_column` 未命中返回 `null_entity`、`find_all_by_ids` 按输入顺序以 id 为键、`find_all_by_column` 软删除过滤、按列分页 count/list 一致、按条件分页排除软删除 |
| `UnitOfWorkBehaviourTest.php` | 嵌套 `unit_of_work` 抛 `UNITOFWORK_NESTED` 且不影响外层缓存、跨库实体不匹配抛 `UNITOFWORK_DB_CONFIG_MISMATCH` 且不提交、异常后嵌套深度恢复、成功后钩子、异常钩子与失败不提交、多实体同一工作单元提交、过期版本触发乐观锁冲突 |
| `CryptTest.php` | `$encrypted` 列表 / 选项 / 简写声明解析、加解密往返与 AAD 绑定、盲索引 token 确定性及 scope 绑定、末四位对短串 / ASCII / Unicode 的处理、INSERT 加密并回填派生列、UPDATE 加密变更字段与 `refresh_encrypted_fields()` 重写、读行解密并剥离派生列、加密字段条件查询被拒、盲索引 / 末四位查询使用派生列、未配置时的错误码 |
| `FrameworkFunctionsTest.php` | 环境与配置加载、`config_midware` 缺失映射报错、`datetime()` 毫秒精度、`array_get` 点分路径与默认值、`otherwise` 结构化错误解析、`otherwise_error_code` 占位符替换、trace 上下文沿用合法客户端 id、`json()` 中文不转义 |

## 黑盒测试辅助入口

`tests/e2e/entity_demo_write.php` 供端到端测试（如 Playwright 驱动的黑盒测试）造数与清理使用：放在项目目录内使黑盒覆盖率采集能计入执行到的 domain 代码，`tests/` 目录默认不进入业务覆盖率分母；写入与清理都通过 `entity + unit_of_work` 走框架链路。

```bash
# 创建一条 demo 记录，输出 {"id":"...","name":"[e2e-<tag>] entity-write"}
TEST_TAG=<轮次> php tests/e2e/entity_demo_write.php

# 按 id 物理删除，输出 {"deleted":1,"id":"..."}
php tests/e2e/entity_demo_write.php --delete=<id>
```

- `TEST_TAG` 不传时默认使用当前时间 `YmdHis`；名称固定为 `[e2e-<tag>] entity-write`，note 为 `entity-write-note`
- 入口内先 `chdir(getenv('PRJ_HOME') ?: getcwd())` 再 `include 'bootstrap.php'`，可在任意工作目录调用
