# 字段加密与盲索引

`frame/crypt.php` 与 `entity` / `dao` 配合提供**字段级加密**存储能力：实体声明 `public $encrypted` 后，写入 SQL（INSERT / UPDATE）时自动用 **AES-256-GCM** 加密，从数据库行还原实体时自动解密；**内存里始终是明文**，访问器、`jsonSerialize()` 与业务代码都不用改。

加密字段还可以按需声明两项派生能力：

- **盲索引**（blind index）：为加密字段生成 HMAC-SHA256 索引，支持等值查询（`find_by_blind_index()`）
- **末四位派生列**：按 UTF-8 字符取末尾 4 个字符存到派生列，支持后缀查询（`find_by_last4()`）

密钥配置在 `config/{env}/crypt.php`（见[配置](config.md)）。

## 实体声明

### $encrypted

```php
public $encrypted = [];
```

实体上的加密字段声明。支持三种写法：

```php
class user extends entity
{
    public $structs = [
        'id_card'         => '',
        'identity_number' => '',
    ];

    // 1. 只加密：字段名列表
    public $encrypted = ['id_card'];

    // 2. 映射写法：字段名 => 选项数组
    public $encrypted = [
        'identity_number' => [
            'blind_index' => 'identity_number_bidx',  // 盲索引列名；写 true 默认 {field}_blind_index
            'last4'       => true,                      // 末四位列名；写 true 默认 {field}_last4
        ],
        'id_card' => [
            'blind_index' => true,                      // 默认 id_card_blind_index
        ],
    ];

    // 3. 简写：字段名 => 字符串，等价于 ['blind_index' => 该字符串]
    // public $encrypted = ['id_card' => 'id_card_bidx'];
}
```

规则：

- 选项里 `blind_index` / `last4` 为 `false` 或 `null` 时不启用该派生列；`true` 用默认列名 `{field}_blind_index` / `{field}_last4`；字符串且非空时用该字符串作列名
- 列表写法与映射写法可以混用
- `null` 不加密（继续存 `NULL`，派生列也存 `NULL`），空字符串也会加密
- 盲索引 / 末四位派生列由框架在 INSERT / UPDATE 时自动写入、读取时自动从实体属性里剥离：**不要写进 `$structs` 当业务字段，也不要手动赋值**
- 加密字段列按**密文长度**定义（`text` / `mediumtext`），估算用 `crypt_ciphertext_length()`；盲索引列用 `varchar(64)`（HMAC-SHA256 hex）、末四位列用 `varchar(4)`，都要建索引

### encrypted_field_specs

```php
final public function encrypted_field_specs(): array
```

解析 `$encrypted` 声明，返回 `[字段名 => ['field' => 字段名, 'blind_index_column' => 盲索引列名|null, 'last4_column' => 末四位列名|null]]`。`$encrypted` 不是数组时返回空数组。

```php
$specs = $user->encrypted_field_specs();
// ['identity_number' => ['field' => 'identity_number', 'blind_index_column' => 'identity_number_bidx', 'last4_column' => 'identity_number_last4']]
```

### encrypted_fields

```php
final public function encrypted_fields(): array
```

返回声明的加密字段名列表。

```php
$fields = $user->encrypted_fields();   // ['id_card', 'identity_number']
```

### encrypted_derived_columns

```php
final public function encrypted_derived_columns(): array
```

返回全部派生列名（盲索引列 + 末四位列，去重）。

```php
$columns = $user->encrypted_derived_columns();   // ['identity_number_bidx', 'identity_number_last4']
```

### refresh_encrypted_fields

```php
final public function refresh_encrypted_fields(): void
```

标记：下次工作单元提交时按**当前密钥**重写该实体的全部加密字段密文并重算派生列（`just_updated()` 随之为真）。供密钥轮换与 `crypt:backfill` 回填命令使用；实体没有声明加密字段时无操作。

```php
$user->refresh_encrypted_fields();   // unit_of_work 提交时生成 UPDATE 重写密文
```

### just_encrypted_dirty

```php
final public function just_encrypted_dirty(): bool
```

该实体是否被 `refresh_encrypted_fields()` 标记为待重写密文。

## 查询

加密字段是随机密文，不能直接用于等值 / `IN` / `LIKE` 查询：

- `find_by_column()` / `find_all_by_column()` / 按列分页方法遇到加密字段的非 `null` 条件会抛 `CRYPT_QUERY_UNSUPPORTED`
- `is null` 条件放行（判断字段为空）
- 自定义 `find_by_condition()` / 原生 SQL 不会被自动拦截，需要自己避开加密字段

等值查询使用[DAO](dao.md)的盲索引方法，末四位查询使用末四位方法：

### find_by_blind_index / find_all_by_blind_index

```php
dao('user')->find_by_blind_index('identity_number', $value)
dao('user')->find_all_by_blind_index('identity_number', $value)
```

见 [DAO](dao.md#find_by_blind_index)。

### find_by_last4 / find_all_by_last4

```php
dao('user')->find_by_last4('identity_number', '1234')
dao('user')->find_all_by_last4('identity_number', '1234')
```

见 [DAO](dao.md#find_by_last4)。

## 加密函数

### crypt_config

```php
crypt_config(): array
```

读取并校验 `config('crypt')`：要求 `current_key_id` 与 `keys` 均非空，否则抛 `CRYPT_KEY_MISSING`。结果静态缓存。

### crypt_key

```php
crypt_key(string $key_id): string
```

按 key id 取 32 字节原始密钥。key id 只允许 `A-Z a-z 0-9 _ -`（否则抛 `CRYPT_KEY_INVALID`）；配置中没有该 key 抛 `CRYPT_KEY_MISSING`；密钥值可带 `base64:` 前缀，解码后必须为 32 字节，否则抛 `CRYPT_KEY_INVALID`。结果静态缓存。

### crypt_current_key_id

```php
crypt_current_key_id(): string
```

返回当前写入使用的 key id（`config('crypt')['current_key_id']`）。

### crypt_blind_index_key

```php
crypt_blind_index_key(string $key_id): string
```

从该 key id 的加密密钥经 `HKDF-SHA256`（info = `blind_index`）派生 32 字节盲索引 HMAC 密钥，与 AES 密钥分离、随 key id 一起轮换。

### crypt_encrypt

```php
crypt_encrypt($plaintext, string $aad = ''): string
```

用当前 key id 加密明文（`$plaintext` 必须为标量，否则抛 `CRYPT_ENCRYPT_FAILED`），返回密文信封：

```
enc:<key_id>:<base64(iv || tag || ciphertext)>
```

- `iv` 12 字节随机值，每次加密重新生成；`tag` 16 字节 GCM 认证标签；`ciphertext` 与明文等长
- `$aad` 建议传「表名.字段名」：框架在 Entity / DAO 边界固定传 `{$table_name}.{$field}`，把密文绑定到列上，换列拼接的密文无法通过认证

### crypt_decrypt

```php
crypt_decrypt($stored, string $aad = ''): string
```

解密 `crypt_encrypt()` 生成的密文信封，按信封里的 key id 取密钥（因此旧密钥加密的数据在新密钥启用后仍可解密）。格式不合法、密钥缺失、认证失败（篡改或 AAD 不对）均抛 `CRYPT_DECRYPT_FAILED`。

### crypt_blind_index_token

```php
crypt_blind_index_token($value, string $scope, ?string $key_id = null): string
```

为明文生成盲索引 token：`HMAC-SHA256(key, $scope . "\0" . $value)` 的 hex 字符串。`$scope` 传 `表名.字段名`，同一明文在不同列得到不同 token；`$key_id` 不传时用当前密钥。`$value` 非标量抛 `CRYPT_QUERY_VALUE_INVALID`。

```php
$token = crypt_blind_index_token('440101199001011234', 'user.identity_number');
```

### crypt_blind_index_tokens

```php
crypt_blind_index_tokens($value, string $scope): array
```

用 `config('crypt')['keys']` 里的**全部** key id 生成候选 token（去重），供查询使用——密钥轮换期间新旧密钥写入的数据都能查到。

```php
$tokens = crypt_blind_index_tokens('440101199001011234', 'user.identity_number');
```

### crypt_last4

```php
crypt_last4($value): string
```

取字符串末 4 个 UTF-8 字符；空串返回空串，不足 4 个字符返回原串。

```php
crypt_last4('440101199001011234');   // '1234'
```

### crypt_ciphertext_length

```php
crypt_ciphertext_length(int $plaintext_bytes, ?string $key_id = null): int
```

估算明文长度为 `$plaintext_bytes` 的字段加密后的密文长度（含 `enc:<key_id>:` 前缀与 base64 膨胀），用于迁移时定义加密列类型（`text` / `mediumtext`）。`$key_id` 不传时用当前 key id。

```php
crypt_ciphertext_length(18);   // 按当前密钥估算存储长度
```

## 密钥配置与轮换

密钥在 `config/{env}/crypt.php`：

```php
return [
    'current_key_id' => 'v1',
    'keys' => [
        'v1' => 'base64:<32 字节密钥的 base64>',
    ],
];
```

- `current_key_id`：新写入使用的 key id
- `keys`：key id => 32 字节密钥（base64，可带 `base64:` 前缀）
- 仓库的 `config/crypt.php` 保持空密钥；开发 / 测试环境各有本地密钥文件；生产环境必须自行配置 `config/production/crypt.php`（不入版本库），未配置时调用加密能力直接抛 `CRYPT_KEY_MISSING`

**轮换步骤**：

1. 在 `config/{env}/crypt.php` 的 `keys` 中新增 key id（如 `v2`），把 `current_key_id` 指向新值；**旧 key 保留**
2. 部署后新写入立即使用新密钥；旧数据解密按密文里的 key id 取旧密钥；盲索引查询遍历所有 key id，轮换期新旧数据都能查到
3. 跑回填命令用当前密钥重写历史数据：

```bash
php public/cli.php crypt:backfill --entity=user
php public/cli.php crypt:backfill --entity=user,order --batch=500   # 多实体、自定义批大小
```

4. 回填完成后从 `keys` 中删除旧 key

### crypt:backfill

```php
// command/crypt.php
php public/cli.php crypt:backfill --entity=实体名[,实体名...] [--batch=200]
```

用当前密钥重写指定实体的全部加密字段密文，并回填盲索引 / 末四位派生列（新增派生列后也用它）。参数：

- `--entity`（必填）：实体名，多个用逗号分隔
- `--batch`（可选，默认 200）：每批处理行数，必须大于 0

实现上每批在一个 `unit_of_work()` 内用 `dao($entity, true)->find_all_by_id_greater_than($last_id, $batch)` 按 id 游标取数，对每条实体调用 `refresh_encrypted_fields()` 标记重写，由工作单元提交阶段生成 UPDATE。非 entity 子类或未声明加密字段的实体会跳过并打印 `[skip]`；完成时输出 `{实体名}: {行数} rows rewritten, key_id={当前 key id}`。

## 错误码

| 错误码 | 触发条件 |
|------|------|
| `CRYPT_KEY_MISSING` | `config/crypt.php` 缺 `current_key_id` / `keys`，或引用的 key id 不在 `keys` 中 |
| `CRYPT_KEY_INVALID` | key id 含非法字符，或密钥不是 32 字节 / 派生失败 |
| `CRYPT_ENCRYPT_FAILED` | 明文非标量或加密失败 |
| `CRYPT_DECRYPT_FAILED` | 密文格式不合法、认证失败、解密失败 |
| `CRYPT_QUERY_UNSUPPORTED` | 加密字段直接作为等值 / `IN` / `LIKE` 查询条件（`is null` 除外） |
| `CRYPT_BLIND_INDEX_MISSING` | 对未声明 `blind_index` 的字段调用盲索引查询 |
| `CRYPT_LAST4_MISSING` | 对未声明 `last4` 的字段调用末四位查询 |
| `CRYPT_FIELD_NOT_ENCRYPTED` | 查询 / 刷新传入的字段未声明在 `$encrypted` 中 |
| `CRYPT_QUERY_VALUE_INVALID` | 盲索引 / 末四位查询值非标量 |

## 注意事项

- 加解密与派生列维护只发生在 **Entity / DAO 的 SQL 边界**：直接使用 `db_*` 系列、导入脚本或外部系统读写数据库**不经过加解密**，也不要手写维护派生列（见[数据库](database.md)）
- 已有明文数据要启用加密：先加列 / 改列类型并部署密钥，再在应用层一次性读取明文、经 Entity 改写并提交，完成密文回填
- 密钥不要提交进版本库；生产密钥必须与开发 / 测试密钥独立
