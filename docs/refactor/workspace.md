# 工作区身份与模型配置

Vetra 通过 [workspace.Service](../../backend/internal/workspace/service.go) 提供本地身份，通过 [ProviderConfig](../../backend/internal/workspace/provider_config.go) 管理工作区模型配置。组合根向 localapp 注入这两个端口。

## 配置读写

配置锁按 canonical 绝对目录共享。符号链接别名指向同一目录时使用同一锁，无关工作区互不阻塞；路径循环、权限或非目录错误应中止，只允许尚未创建的尾部路径继续解析。

写入使用 revision 比较，调用方不应再另建一套锁。读取只观察完整替换后的文档。主文件损坏、null 或非对象时拒绝写入，不通过备份恢复后悄悄覆盖主文件；读取可以从备份恢复展示，但这不表示保存成功。

含 ID 的数组按相同字符串 ID 继承脱敏密钥；无 ID 的历史数组才按位置对应。没有匹配对象的密钥占位符必须拒绝，避免把凭据放到另一个模型或渠道上。

## 身份与数据归属

本地 principal 由工作区记录投影：用户名 local、管理员角色及 active 状态，ID、展示名与时间来自 Workspace。该投影不是面向公网的账号登录系统。读取和写入仍需核对当前工作区资源归属。

身份端口与配置端口的具体接线见 [bootstrap](../../backend/internal/bootstrap/)；相关隔离、并发、加密与损坏文件用例位于 workspace 目录。

## 导入导出的所属模块

画布 ZIP 与素材传输使用前端现有入口：

- [canvas-export.ts](../../web/src/lib/canvas/canvas-export.ts)
- [画布列表](../../web/src/pages/canvas/index.tsx)
- [asset-transfer.ts](../../web/src/pages/assets/asset-transfer.ts)

不能把已无调用方的历史 tar.gz helper 当成现行备份能力，也不能以配置读写测试替代完整备份恢复验收。
