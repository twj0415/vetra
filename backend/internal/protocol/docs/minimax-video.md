# MiniMax 视频生成

## 模型与画布配置

在渠道中保存 MiniMax Bearer 密钥，模型栏填写账户已开通的视频模型。画布可填写提示词与参考图，并从当前模型参数中选择时长、比例和分辨率。适配器默认时长为 6 秒。

## 接口与鉴权

{{OPERATIONS}}

## 参数与参考素材

{{PARAMETERS}}

## Vetra 如何交付视频

发起生成时，提示词写入顶层 `prompt` 和 `content` 的文本项。内置适配器将图片、视频和音频分别映射为 `image_url`、`video_url` 和 `audio_url` 项。可用的输入类型以已选模型能力为准。高级参数 `extra` 可以覆盖 `model`、`prompt`、`duration`、`content`、`resolution` 和 `aspect_ratio`。

创建任务后，任务列表根据上游 ID 查询状态。成功响应中的 `task.content.url` 是临时结果地址，Vetra 将视频保存到作品的资源存储后供画布读取。遇到结果取回失败时，可以在任务详情核对上游状态与下载阶段。

{{CONTRACT}}

## 官方资料

[MiniMax 创建视频任务](https://platform.minimaxi.com/docs/api-reference/video-generation-v2-create) · [MiniMax 查询任务](https://platform.minimaxi.com/docs/api-reference/video-generation-v2-query)
