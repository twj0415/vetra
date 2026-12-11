# OpenAI Images

OpenAI Images 插件实现 JSON 文生图与 multipart 图像编辑请求，并解析 OpenAI Images 风格的 `data[]` 响应。无参考图时请求 `/v1/images/generations`；有参考图或蒙版时改走 `/v1/images/edits`。

## 接口与鉴权

{{OPERATIONS}}

```http
POST {channel_base_url}/v1/images/generations
Authorization: Bearer <API_KEY>
Content-Type: application/json
```

编辑接口为 `POST /v1/images/edits`、`multipart/form-data`：参考图以 `image` 文件部件上传，蒙版以 `mask` 文件部件上传，其余字段作为表单字段发送。

## 模型、尺寸与质量

模型、允许尺寸、质量枚举、单次张数和计费会随上游服务变化，插件不维护可能过期的白名单。渠道若是 OpenAI 兼容实现，必须分别验证它是否支持 `n`、`quality`、`background`、`output_format`、GIF 帧参数和 Base64 响应。

## 参数与字段映射

{{PARAMETERS}}

当前实现：

- `imageCount -> n`、`aspectRatio -> size`（`auto` 或空值不发送）、`quality -> quality`（1k/2k/4k 映射为 low/medium/high）。
- `background`：`providerOptions.openai-image.background` 优先；否则宿主在模型支持透明背景且用户开启时写入 `extra.transparentBackground`，插件发送 `transparent`。
- `output_format`：依次取 `providerOptions.openai-image.output_format`、宿主统一输出格式 `output.format`，缺省 `png`。宿主只在图片任务里用图片格式填写 `output.format`，不会沿用音频格式。
- `frame_count`、`frame_duration_ms`：只在最终格式为 `gif` 时发送，分别来自 `output.frameCount`、`output.frameDurationMs`；未设置时由上游取默认值。
- `output_compression`、`moderation`、`response_format`、`style`、`user` 只从 `providerOptions.openai-image` 透传。

## 动图 GIF

GPT Image 2.6（Flare、Sunburst）在 generations 与 edits 两个接口都支持 `output_format: "gif"`。官方约束：

| 字段 | 取值 | 默认 |
| --- | --- | --- |
| `frame_count` | 2–16 | 9 |
| `frame_duration_ms` | 20–2000 毫秒，上游按 10 毫秒取整 | 200 |
| `size` | `auto` 或宽高均为 16 倍数的单帧尺寸 | `auto` |

所有帧共用同一份像素预算，帧数、单帧尺寸和 `n` 超出模型上限时上游会拒绝。GIF 不支持流式、局部图、蒙版、自定义 `output_compression` 和透明背景；所选模型还需要开通 GIF 预览权限。

宿主侧约束：

- 任务配置字段为 `imageOutputFormat: "gif"`、`gifFrameCount`、`gifFrameDurationMs`。准入与执行前都会校验：模型能力 `animatedGif` 必须开启（未配置时只对 OpenAI Images 协议下名称以 `gpt-image-2.6` 开头的模型默认开启），尺寸必须为自动，不能同时使用蒙版或透明背景，帧参数必须在上表范围内，静态格式不能携带帧参数。
- 画布与创作页开启动图时固定发送自动尺寸，节点里保存的静态尺寸和透明背景设置保持不变。
- 插件未安装时，内置兜底路径直接拒绝 GIF 请求，不会改发静态 PNG。

```bash
curl "{channel_base_url}/v1/images/generations" \
  -H "Authorization: Bearer <API_KEY>" \
  -H "Content-Type: application/json" \
  -d '{
    "model":"gpt-image-2.6-flare",
    "prompt":"灯笼轻轻摇摆，最后回到起始位置，平滑循环",
    "output_format":"gif",
    "frame_count":9,
    "frame_duration_ms":200,
    "n":1
  }'
```

## 文生图请求

```bash
curl "{channel_base_url}/v1/images/generations" \
  -H "Authorization: Bearer <API_KEY>" \
  -H "Content-Type: application/json" \
  -d '{
    "model":"YOUR_IMAGE_MODEL",
    "prompt":"雨夜便利店门口，青绿色霓虹，电影剧照",
    "size":"1536x1024",
    "quality":"high",
    "n":1
  }'
```

URL 响应：

```json
{"created":1780000000,"data":[{"url":"https://cdn.example/generated.png"}]}
```

Base64 响应：

```json
{"created":1780000000,"output_format":"png","data":[{"b64_json":"iVBORw0KGgo..."}]}
```

解析器遍历 `data[]`，识别 `url` 与 `b64_json`。裸 Base64 按单项或顶层 `output_format` 转为对应类型的 data URL（`gif` 为 `data:image/gif;base64,...`），缺省为 PNG。宿主保存结果前再按文件头校正图片类型，网关漏写或写错 `output_format` 时，GIF、JPEG、WebP 仍以真实格式入库。

## 图像编辑请求

```bash
curl "{channel_base_url}/v1/images/edits" \
  -H "Authorization: Bearer <API_KEY>" \
  -F "model=YOUR_IMAGE_MODEL" \
  -F "image=@reference.png" \
  -F "prompt=保持人物一致，改成雨夜街道"
```

参考图数量、单图大小和蒙版支持以模型能力配置为准；蒙版编辑必须同时提供与蒙版同尺寸的源图片。

## 官方资料

- [OpenAI Image generation guide](https://developers.openai.com/api/docs/guides/image-generation)
- [OpenAI Images API reference](https://developers.openai.com/api/reference/resources/images)

{{CONTRACT}}
