# {{NAME}}

## 在 Vetra 配置工作流

在渠道中设置 AutoDL 令牌，选择 AutoDL 的 ComfyUI 令牌分组。模型栏填写工作流 ID，内置文生视频示例为 `minimax_h3_lightx2v_no_pic`。渠道地址填写服务地址，创建路径中的 `{model}` 由工作流 ID 填充。

{{OPERATIONS}}

## 提交和查看结果

工作流清单规定画布可配置的参数及默认值。内置示例接收 `prompt`、`duration` 和 `resolution`。选择分辨率时保留清单里的方向，例如 `768p竖` 或 `768p横`，插件负责请求值的大小写转换。

Vetra 从 `data.task_id` 取得任务 ID，随后读取 `data.status`。任务列表依次显示排队、处理、成功或失败，分别对应 `QUEUED`、`RUNNING`、`SUCCESS`、`FAILED`。成功后从 `data.results` 下载文件并保存到作品的资源存储。成功状态缺少可用媒体时，任务会显示交付错误。

{{CONTRACT}}

[AutoDL 工作流 API](https://autodl.art/docs/comfyui_api/) · [AutoDL 令牌管理](https://autodl.art/large-model/tokens)
